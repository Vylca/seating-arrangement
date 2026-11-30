import type { AutoSortSettings, ClassGroup, Relation, Room } from '../types';
import { frontDistanceFn, neighborPairs, roomSeats, tableGroups } from './geometry';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface SolverSeat {
  id: string;
  /** Table group index (tables that touch share a group). */
  group: number;
  /** 0 = closest to the front of the room, 1 = furthest. */
  front: number;
}

export interface SolverStudent {
  id: string;
  /** 0..5 */
  disruption: number;
  /** 1..5 */
  academic: number;
}

export interface SolverInput {
  seats: SolverSeat[];
  /** Pairs of seat indices that are neighbours. */
  neighbors: [number, number][];
  students: SolverStudent[];
  relations: Relation[];
  /** studentId -> seatId for students that must not move. */
  locked: Record<string, string>;
  /** Current seatId -> studentId (used as start point and for stability). */
  current: Record<string, string>;
  settings: AutoSortSettings;
  seed?: number;
  /** Groups mode: pushes towards evenly sized groups when there are spare places. */
  groupSizeWeight?: number;
}

/** Build solver input from a room, a class and the current plan. */
export function buildSolverInput(
  room: Room,
  cls: ClassGroup,
  current: Record<string, string>,
  locked: string[],
  settings: AutoSortSettings,
  seed?: number,
): SolverInput {
  const seats = roomSeats(room);
  const groups = tableGroups(room);
  const frontDist = frontDistanceFn(room);
  const fd = seats.map((s) => frontDist(s));
  const minF = Math.min(...fd, Infinity);
  const maxF = Math.max(...fd, -Infinity);
  const span = maxF - minF || 1;
  const seatOf: Record<string, string> = {};
  for (const [seat, st] of Object.entries(current)) seatOf[st] = seat;
  const seatIds = new Set(seats.map((s) => s.id));
  const lockedMap: Record<string, string> = {};
  for (const sid of locked) {
    const seat = seatOf[sid];
    if (seat && seatIds.has(seat)) lockedMap[sid] = seat;
  }
  return {
    seats: seats.map((s, i) => ({ id: s.id, group: groups.get(s.tableId) ?? -1, front: (fd[i] - minF) / span })),
    neighbors: neighborPairs(seats, settings.neighborDistance),
    students: cls.students.map((s) => ({ id: s.id, disruption: s.disruption, academic: s.academic })),
    relations: cls.relations,
    locked: lockedMap,
    current,
    settings,
    seed,
  };
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export type IssueKind =
  | 'incompatible-neighbors'
  | 'incompatible-group'
  | 'compatible-apart'
  | 'disruptive-neighbors'
  | 'isolated'
  | 'unseated';

export interface Issue {
  kind: IssueKind;
  students: string[];
}

export interface CostBreakdown {
  incompatible: number;
  compatible: number;
  disruption: number;
  academic: number;
  front: number;
  isolation: number;
  stability: number;
  balance: number;
}

export interface SolverResult {
  seats: Record<string, string>;
  unseated: string[];
  cost: number;
  breakdown: CostBreakdown;
  issues: Issue[];
  iterations: number;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Weights {
  inc: number;
  incGroup: number;
  comp: number;
  compGroup: number;
  disN: number;
  disG: number;
  disF: number;
  acaPair: number;
  acaGroup: number;
  fill: number;
  iso: number;
  stab: number;
  size: number;
}

export function weightsFor(s: AutoSortSettings): Weights {
  const incBase = s.incompatibleHard ? Math.max(s.incompatibleWeight, 5) : s.incompatibleWeight;
  return {
    inc: s.incompatibleHard ? 1000 : s.incompatibleWeight * 10,
    incGroup: s.incompatibleSeparateGroups ? incBase * 3 : 0,
    comp: s.compatibleWeight * 3,
    compGroup: s.compatibleWeight * 1,
    disN: s.disruptionSpreadWeight * 4,
    disG: s.disruptionSpreadWeight * 1,
    disF: s.disruptionFrontWeight * 3,
    acaPair: s.academicMode === 'mixed' || s.academicMode === 'similar' ? s.academicWeight * 2 : 0,
    acaGroup: s.academicMode === 'balanced' ? s.academicWeight * 20 : 0,
    fill: s.fillFrontWeight * 1,
    iso: s.avoidIsolatedWeight * 2,
    stab: s.stabilityWeight * 1,
    size: 0,
  };
}

const EFFORT = {
  quick: { iterations: 15000, restarts: 1 },
  normal: { iterations: 60000, restarts: 3 },
  thorough: { iterations: 200000, restarts: 6 },
} as const;

/**
 * Simulated-annealing seat optimiser. Seats beyond the real ones are "virtual" overflow
 * seats used only when there are more students than seats.
 */
export class SeatSolver {
  readonly N: number; // real seats
  readonly M: number; // real + virtual seats
  readonly S: number; // students
  private A: Int32Array; // seat -> student (-1 empty)
  private pos: Int32Array; // student -> seat
  private nb: Int32Array[];
  private adj: Uint8Array;
  private group: Int32Array;
  private G: number;
  private gCnt: Float64Array;
  private gA: Float64Array;
  private gD: Float64Array;
  private gD2: Float64Array;
  private d: Float64Array;
  private a: Float64Array;
  private meanA: number;
  private front: Float64Array;
  private prev: Int32Array;
  private rel: { other: number; type: 0 | 1 }[][]; // 0 compatible, 1 incompatible
  private relPairs: { s: number; t: number; type: 0 | 1 }[];
  private movable: Int32Array;
  private w: Weights;
  private mode: AutoSortSettings['academicMode'];
  private rand: () => number;
  private stamp: Int32Array;
  private stampId = 0;
  readonly input: SolverInput;

  constructor(input: SolverInput) {
    this.input = input;
    const { seats, students, settings } = input;
    this.N = seats.length;
    this.S = students.length;
    this.M = Math.max(this.N, this.S);
    this.w = weightsFor(settings);
    this.w.size = input.groupSizeWeight ?? 0;
    this.mode = settings.academicMode;
    this.rand = mulberry32(input.seed ?? (Date.now() ^ 0x9e3779b9));

    const seatIndex = new Map(seats.map((s, i) => [s.id, i]));
    const studentIndex = new Map(students.map((s, i) => [s.id, i]));

    // Neighbours
    const lists: number[][] = Array.from({ length: this.M }, () => []);
    this.adj = new Uint8Array(this.N * this.N);
    for (const [i, j] of input.neighbors) {
      if (i >= this.N || j >= this.N || i === j) continue;
      if (this.adj[i * this.N + j]) continue;
      this.adj[i * this.N + j] = 1;
      this.adj[j * this.N + i] = 1;
      lists[i].push(j);
      lists[j].push(i);
    }
    this.nb = lists.map((l) => Int32Array.from(l));

    // Groups
    this.group = new Int32Array(this.M).fill(-1);
    let G = 0;
    seats.forEach((s, i) => {
      this.group[i] = s.group;
      G = Math.max(G, s.group + 1);
    });
    this.G = G;
    this.gCnt = new Float64Array(G);
    this.gA = new Float64Array(G);
    this.gD = new Float64Array(G);
    this.gD2 = new Float64Array(G);

    // Attributes (normalised to 0..1)
    this.d = Float64Array.from(students, (s) => Math.min(1, Math.max(0, s.disruption / 5)));
    this.a = Float64Array.from(students, (s) => Math.min(1, Math.max(0, (s.academic - 1) / 4)));
    this.meanA = this.S ? this.a.reduce((x, y) => x + y, 0) / this.S : 0;
    this.front = new Float64Array(this.M);
    seats.forEach((s, i) => (this.front[i] = s.front));

    // Relations
    this.rel = Array.from({ length: this.S }, () => []);
    this.relPairs = [];
    const seen = new Set<string>();
    for (const r of input.relations) {
      const s = studentIndex.get(r.a);
      const t = studentIndex.get(r.b);
      if (s === undefined || t === undefined || s === t) continue;
      const key = s < t ? `${s}|${t}` : `${t}|${s}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const type = r.type === 'incompatible' ? 1 : 0;
      this.rel[s].push({ other: t, type });
      this.rel[t].push({ other: s, type });
      this.relPairs.push({ s, t, type });
    }

    // Previous positions
    this.prev = new Int32Array(this.S).fill(-1);
    for (const [seatId, sid] of Object.entries(input.current)) {
      const si = studentIndex.get(sid);
      const pi = seatIndex.get(seatId);
      if (si !== undefined && pi !== undefined) this.prev[si] = pi;
    }

    this.A = new Int32Array(this.M).fill(-1);
    this.pos = new Int32Array(this.S).fill(-1);
    this.stamp = new Int32Array(this.M);

    // Locked seats are fixed; everything else can move.
    const lockedSeats = new Set<number>();
    for (const [sid, seatId] of Object.entries(input.locked)) {
      const si = studentIndex.get(sid);
      const pi = seatIndex.get(seatId);
      if (si === undefined || pi === undefined || lockedSeats.has(pi)) continue;
      lockedSeats.add(pi);
      this.A[pi] = si;
      this.pos[si] = pi;
    }
    const mov: number[] = [];
    for (let i = 0; i < this.M; i++) if (!lockedSeats.has(i)) mov.push(i);
    this.movable = Int32Array.from(mov);
    this.lockedSeats = lockedSeats;
  }

  private lockedSeats: Set<number>;

  // ----- state setup ------------------------------------------------------

  private shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /** Random arrangement: students shuffled across real seats first, overflow into virtual seats. */
  randomize() {
    for (const i of this.movable) this.A[i] = -1;
    for (let s = 0; s < this.S; s++) if (!this.lockedSeats.has(this.pos[s])) this.pos[s] = -1;
    const real = this.shuffle(Array.from(this.movable).filter((i) => i < this.N));
    const virt = Array.from(this.movable).filter((i) => i >= this.N);
    const seatsOrder = [...real, ...virt];
    const students = this.shuffle([...Array(this.S).keys()].filter((s) => this.pos[s] < 0));
    students.forEach((s, k) => {
      const seat = seatsOrder[k];
      this.A[seat] = s;
      this.pos[s] = seat;
    });
    this.rebuildGroups();
  }

  /** Start from the current plan; unassigned students fill random free seats. */
  fromCurrent() {
    for (const i of this.movable) this.A[i] = -1;
    for (let s = 0; s < this.S; s++) if (!this.lockedSeats.has(this.pos[s])) this.pos[s] = -1;
    const movableSet = new Set(this.movable);
    for (let s = 0; s < this.S; s++) {
      const p = this.prev[s];
      if (this.pos[s] >= 0 || p < 0 || !movableSet.has(p) || this.A[p] >= 0) continue;
      this.A[p] = s;
      this.pos[s] = p;
    }
    const free = this.shuffle(Array.from(this.movable).filter((i) => this.A[i] < 0 && i < this.N));
    const virt = Array.from(this.movable).filter((i) => this.A[i] < 0 && i >= this.N);
    const seatsOrder = [...free, ...virt];
    let k = 0;
    for (const s of this.shuffle([...Array(this.S).keys()])) {
      if (this.pos[s] >= 0) continue;
      const seat = seatsOrder[k++];
      this.A[seat] = s;
      this.pos[s] = seat;
    }
    this.rebuildGroups();
  }

  private rebuildGroups() {
    this.gCnt.fill(0);
    this.gA.fill(0);
    this.gD.fill(0);
    this.gD2.fill(0);
    for (let i = 0; i < this.N; i++) {
      const s = this.A[i];
      const g = this.group[i];
      if (s < 0 || g < 0) continue;
      this.gCnt[g] += 1;
      this.gA[g] += this.a[s];
      this.gD[g] += this.d[s];
      this.gD2[g] += this.d[s] * this.d[s];
    }
  }

  // ----- cost terms ---------------------------------------------------------

  private seatCost(s: number, seat: number): number {
    let c = 0;
    if (seat < this.N) c += this.front[seat] * (this.w.fill + this.w.disF * this.d[s]);
    const p = this.prev[s];
    if (p >= 0 && p !== seat) c += this.w.stab;
    return c;
  }

  private pairCost(s: number, t: number): number {
    let c = this.w.disN * this.d[s] * this.d[t];
    if (this.w.acaPair) {
      const diff = Math.abs(this.a[s] - this.a[t]);
      c += this.w.acaPair * (this.mode === 'mixed' ? 1 - diff : diff);
    }
    return c;
  }

  private relCost(type: 0 | 1, ps: number, pt: number): number {
    const virtual = ps >= this.N || pt >= this.N;
    if (type === 1) {
      if (virtual) return 0;
      if (this.adj[ps * this.N + pt]) return this.w.inc;
      if (this.group[ps] >= 0 && this.group[ps] === this.group[pt]) return this.w.incGroup;
      return 0;
    }
    if (virtual) return this.w.comp;
    if (this.adj[ps * this.N + pt]) return 0;
    if (this.group[ps] >= 0 && this.group[ps] === this.group[pt]) return this.w.compGroup;
    return this.w.comp;
  }

  private groupCost(g: number): number {
    const cnt = this.gCnt[g];
    if (cnt === 0) return 0;
    let c = (this.w.disG * (this.gD[g] * this.gD[g] - this.gD2[g])) / 2 + this.w.size * cnt * cnt;
    if (this.w.acaGroup) {
      const dev = this.gA[g] / cnt - this.meanA;
      c += this.w.acaGroup * cnt * dev * dev;
    }
    return c;
  }

  private isoCost(seat: number): number {
    if (!this.w.iso || seat >= this.N || this.A[seat] < 0) return 0;
    const list = this.nb[seat];
    if (list.length === 0) return 0;
    for (let k = 0; k < list.length; k++) if (this.A[list[k]] >= 0) return 0;
    return this.w.iso;
  }

  /** Sum of every cost term touched by seats p and q. */
  private localCost(p: number, q: number): number {
    const A = this.A;
    const sp = A[p];
    const sq = A[q];
    let c = 0;
    if (sp >= 0) c += this.seatCost(sp, p);
    if (sq >= 0) c += this.seatCost(sq, q);

    if (sp >= 0) {
      const l = this.nb[p];
      for (let k = 0; k < l.length; k++) {
        const t = A[l[k]];
        if (t >= 0) c += this.pairCost(sp, t);
      }
    }
    if (sq >= 0) {
      const l = this.nb[q];
      for (let k = 0; k < l.length; k++) {
        if (l[k] === p) continue;
        const t = A[l[k]];
        if (t >= 0) c += this.pairCost(sq, t);
      }
    }

    if (sp >= 0) {
      for (const r of this.rel[sp]) c += this.relCost(r.type, p, this.pos[r.other]);
    }
    if (sq >= 0) {
      for (const r of this.rel[sq]) {
        if (r.other === sp) continue;
        c += this.relCost(r.type, q, this.pos[r.other]);
      }
    }

    const gp = this.group[p];
    const gq = this.group[q];
    if (gp >= 0) c += this.groupCost(gp);
    if (gq >= 0 && gq !== gp) c += this.groupCost(gq);

    if (this.w.iso) {
      const id = ++this.stampId;
      const visit = (y: number) => {
        if (this.stamp[y] === id) return;
        this.stamp[y] = id;
        c += this.isoCost(y);
      };
      visit(p);
      visit(q);
      const lp = this.nb[p];
      for (let k = 0; k < lp.length; k++) visit(lp[k]);
      const lq = this.nb[q];
      for (let k = 0; k < lq.length; k++) visit(lq[k]);
    }
    return c;
  }

  private groupMove(s: number, from: number, to: number) {
    const gf = from < this.N ? this.group[from] : -1;
    const gt = to < this.N ? this.group[to] : -1;
    if (gf === gt) return;
    const a = this.a[s];
    const d = this.d[s];
    if (gf >= 0) {
      this.gCnt[gf] -= 1;
      this.gA[gf] -= a;
      this.gD[gf] -= d;
      this.gD2[gf] -= d * d;
    }
    if (gt >= 0) {
      this.gCnt[gt] += 1;
      this.gA[gt] += a;
      this.gD[gt] += d;
      this.gD2[gt] += d * d;
    }
  }

  private swap(p: number, q: number) {
    const sp = this.A[p];
    const sq = this.A[q];
    this.A[p] = sq;
    this.A[q] = sp;
    if (sp >= 0) {
      this.pos[sp] = q;
      this.groupMove(sp, p, q);
    }
    if (sq >= 0) {
      this.pos[sq] = p;
      this.groupMove(sq, q, p);
    }
  }

  /** Cost change if seats p and q swapped contents. */
  deltaSwap(p: number, q: number): number {
    const before = this.localCost(p, q);
    this.swap(p, q);
    const after = this.localCost(p, q);
    this.swap(p, q);
    return after - before;
  }

  /** Full cost, recomputed from scratch, with a per-category breakdown. */
  fullCost(): { total: number; breakdown: CostBreakdown } {
    const b: CostBreakdown = { incompatible: 0, compatible: 0, disruption: 0, academic: 0, front: 0, isolation: 0, stability: 0, balance: 0 };
    const A = this.A;
    for (let i = 0; i < this.M; i++) {
      const s = A[i];
      if (s < 0) continue;
      if (i < this.N) {
        b.front += this.front[i] * this.w.fill;
        b.disruption += this.front[i] * this.w.disF * this.d[s];
      }
      if (this.prev[s] >= 0 && this.prev[s] !== i) b.stability += this.w.stab;
      b.isolation += this.isoCost(i);
    }
    for (let i = 0; i < this.N; i++) {
      const s = A[i];
      if (s < 0) continue;
      for (const j of this.nb[i]) {
        if (j <= i) continue;
        const t = A[j];
        if (t < 0) continue;
        b.disruption += this.w.disN * this.d[s] * this.d[t];
        if (this.w.acaPair) {
          const diff = Math.abs(this.a[s] - this.a[t]);
          b.academic += this.w.acaPair * (this.mode === 'mixed' ? 1 - diff : diff);
        }
      }
    }
    for (const r of this.relPairs) {
      const c = this.relCost(r.type, this.pos[r.s], this.pos[r.t]);
      if (r.type === 1) b.incompatible += c;
      else b.compatible += c;
    }
    for (let g = 0; g < this.G; g++) {
      const cnt = this.gCnt[g];
      if (!cnt) continue;
      b.disruption += (this.w.disG * (this.gD[g] * this.gD[g] - this.gD2[g])) / 2;
      b.balance += this.w.size * cnt * cnt;
      if (this.w.acaGroup) {
        const dev = this.gA[g] / cnt - this.meanA;
        b.academic += this.w.acaGroup * cnt * dev * dev;
      }
    }
    const total = Object.values(b).reduce((x, y) => x + y, 0);
    return { total, breakdown: b };
  }

  // ----- optimisation -------------------------------------------------------

  private pickPair(): [number, number] | null {
    const n = this.movable.length;
    if (n < 2) return null;
    for (let tries = 0; tries < 8; tries++) {
      const p = this.movable[Math.floor(this.rand() * n)];
      const q = this.movable[Math.floor(this.rand() * n)];
      if (p === q) continue;
      if (this.A[p] < 0 && this.A[q] < 0) continue;
      return [p, q];
    }
    return null;
  }

  private estimateT0(): number {
    let sum = 0;
    let n = 0;
    for (let k = 0; k < 300; k++) {
      const pq = this.pickPair();
      if (!pq) break;
      const d = this.deltaSwap(pq[0], pq[1]);
      if (d > 0) {
        sum += d;
        n++;
      }
    }
    return n ? sum / n / Math.LN2 : 1;
  }

  /** Greedy pass: apply any improving swap until none is left (bounded). */
  private polish(maxPasses = 6) {
    const mov = this.movable;
    for (let pass = 0; pass < maxPasses; pass++) {
      let improved = false;
      for (let x = 0; x < mov.length; x++) {
        for (let y = x + 1; y < mov.length; y++) {
          const p = mov[x];
          const q = mov[y];
          if (this.A[p] < 0 && this.A[q] < 0) continue;
          if (this.deltaSwap(p, q) < -1e-9) {
            this.swap(p, q);
            improved = true;
          }
        }
      }
      if (!improved) break;
    }
  }

  /** Core loop as a generator: yields progress (0..1) every few thousand iterations. */
  private *iterate(): Generator<number, SolverResult> {
    const { effort, startFresh } = this.input.settings;
    const plan = EFFORT[effort] ?? EFFORT.normal;
    const scale = Math.max(1, this.movable.length / 30);
    const iterations = Math.round(plan.iterations * scale);
    const restarts = plan.restarts;

    let bestA: Int32Array | null = null;
    let bestCost = Infinity;
    let totalIter = 0;
    const CHUNK = 4000;

    for (let r = 0; r < restarts; r++) {
      if (r === 0 && !startFresh) this.fromCurrent();
      else this.randomize();

      let cost = this.fullCost().total;
      let localBest = cost;
      let localBestA = this.A.slice();
      const T0 = Math.max(this.estimateT0(), 1e-3);
      const Tend = T0 * 1e-3;

      for (let i = 0; i < iterations; i++) {
        const T = T0 * Math.pow(Tend / T0, i / iterations);
        const pq = this.pickPair();
        if (!pq) break;
        const [p, q] = pq;
        const delta = this.deltaSwap(p, q);
        if (delta <= 0 || this.rand() < Math.exp(-delta / T)) {
          this.swap(p, q);
          cost += delta;
          if (cost < localBest - 1e-9) {
            localBest = cost;
            localBestA = this.A.slice();
          }
        }
        totalIter++;
        if (totalIter % CHUNK === 0) yield (r + i / iterations) / restarts;
      }

      this.load(localBestA);
      this.polish();
      const final = this.fullCost().total;
      if (final < bestCost - 1e-9) {
        bestCost = final;
        bestA = this.A.slice();
      }
    }

    if (bestA) this.load(bestA);
    return this.result(totalIter);
  }

  /** Run the optimiser, awaiting `onProgress` between chunks so the UI stays responsive. */
  async run(onProgress?: (fraction: number) => void | Promise<void>): Promise<SolverResult> {
    const it = this.iterate();
    let r = it.next();
    while (!r.done) {
      if (onProgress) await onProgress(r.value);
      r = it.next();
    }
    if (onProgress) await onProgress(1);
    return r.value;
  }

  /** Synchronous run (tests, small problems). */
  runSync(): SolverResult {
    const it = this.iterate();
    let r = it.next();
    while (!r.done) r = it.next();
    return r.value;
  }

  load(A: Int32Array) {
    this.A.set(A);
    this.pos.fill(-1);
    for (let i = 0; i < this.M; i++) if (this.A[i] >= 0) this.pos[this.A[i]] = i;
    this.rebuildGroups();
  }

  result(iterations = 0): SolverResult {
    const { seats, students } = this.input;
    const out: Record<string, string> = {};
    const unseated: string[] = [];
    for (let s = 0; s < this.S; s++) {
      const p = this.pos[s];
      if (p >= 0 && p < this.N) out[seats[p].id] = students[s].id;
      else unseated.push(students[s].id);
    }
    const { total, breakdown } = this.fullCost();
    return { seats: out, unseated, cost: total, breakdown, issues: this.issues(), iterations };
  }

  private issues(): Issue[] {
    const { students } = this.input;
    const id = (s: number) => students[s].id;
    const issues: Issue[] = [];
    for (const r of this.relPairs) {
      const ps = this.pos[r.s];
      const pt = this.pos[r.t];
      const virtual = ps >= this.N || pt >= this.N;
      const adj = !virtual && this.adj[ps * this.N + pt] === 1;
      const same = !virtual && this.group[ps] >= 0 && this.group[ps] === this.group[pt];
      if (r.type === 1 && adj) issues.push({ kind: 'incompatible-neighbors', students: [id(r.s), id(r.t)] });
      else if (r.type === 1 && same && this.input.settings.incompatibleSeparateGroups)
        issues.push({ kind: 'incompatible-group', students: [id(r.s), id(r.t)] });
      else if (r.type === 0 && !adj && !virtual) issues.push({ kind: 'compatible-apart', students: [id(r.s), id(r.t)] });
    }
    for (let i = 0; i < this.N; i++) {
      const s = this.A[i];
      if (s < 0) continue;
      for (const j of this.nb[i]) {
        if (j <= i) continue;
        const t = this.A[j];
        if (t >= 0 && students[s].disruption >= 3 && students[t].disruption >= 3)
          issues.push({ kind: 'disruptive-neighbors', students: [id(s), id(t)] });
      }
      if (this.nb[i].length > 0 && this.nb[i].every((j) => this.A[j] < 0)) issues.push({ kind: 'isolated', students: [id(s)] });
    }
    for (let s = 0; s < this.S; s++) if (this.pos[s] >= this.N) issues.push({ kind: 'unseated', students: [id(s)] });
    return issues;
  }

  /** Test hook: current assignment. */
  snapshot(): Int32Array {
    return this.A.slice();
  }

  /** Test hook: random swap among movable seats; returns the pair or null. */
  randomSwapForTest(): [number, number] | null {
    const pq = this.pickPair();
    if (pq) this.swap(pq[0], pq[1]);
    return pq;
  }

  /** Test hook: random pair without swapping. */
  randomPairForTest(): [number, number] | null {
    return this.pickPair();
  }
}

/** Convenience wrapper used by the UI. */
export async function autoSort(input: SolverInput, onProgress?: (f: number) => void | Promise<void>) {
  return new SeatSolver(input).run(onProgress);
}

// ---------------------------------------------------------------------------
// Checking an existing (possibly manual) arrangement
// ---------------------------------------------------------------------------

/** Issues for a given arrangement without optimising it. */
export function evaluatePlan(input: SolverInput, assignment: Record<string, string>): Issue[] {
  const seatIndex = new Map(input.seats.map((s, i) => [s.id, i]));
  const pos = new Map<string, number>();
  for (const [seat, sid] of Object.entries(assignment)) {
    const i = seatIndex.get(seat);
    if (i !== undefined) pos.set(sid, i);
  }
  const N = input.seats.length;
  const adj = new Set<number>();
  const nb: number[][] = Array.from({ length: N }, () => []);
  for (const [i, j] of input.neighbors) {
    adj.add(i * N + j);
    adj.add(j * N + i);
    nb[i].push(j);
    nb[j].push(i);
  }
  const occupied = new Array<string | undefined>(N);
  for (const [sid, i] of pos) occupied[i] = sid;
  const byId = new Map(input.students.map((s) => [s.id, s]));
  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (const r of input.relations) {
    const key = [r.a, r.b].sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const pa = pos.get(r.a);
    const pb = pos.get(r.b);
    if (pa === undefined || pb === undefined) continue;
    const isAdj = adj.has(pa * N + pb);
    const ga = input.seats[pa].group;
    const same = ga >= 0 && ga === input.seats[pb].group;
    if (r.type === 'incompatible' && isAdj) issues.push({ kind: 'incompatible-neighbors', students: [r.a, r.b] });
    else if (r.type === 'incompatible' && same && input.settings.incompatibleSeparateGroups)
      issues.push({ kind: 'incompatible-group', students: [r.a, r.b] });
    else if (r.type === 'compatible' && !isAdj) issues.push({ kind: 'compatible-apart', students: [r.a, r.b] });
  }
  for (let i = 0; i < N; i++) {
    const s = occupied[i];
    if (!s) continue;
    for (const j of nb[i]) {
      if (j <= i) continue;
      const t = occupied[j];
      if (t && (byId.get(s)?.disruption ?? 0) >= 3 && (byId.get(t)?.disruption ?? 0) >= 3)
        issues.push({ kind: 'disruptive-neighbors', students: [s, t] });
    }
    if (nb[i].length > 0 && nb[i].every((j) => !occupied[j])) issues.push({ kind: 'isolated', students: [s] });
  }
  return issues;
}

export const ISSUE_TEXT: Record<IssueKind, { title: string; tone: 'bad' | 'warn' | 'info' }> = {
  'incompatible-neighbors': { title: 'Incompatible students sitting together', tone: 'bad' },
  'incompatible-group': { title: 'Incompatible students at the same table group', tone: 'warn' },
  'compatible-apart': { title: 'Compatible students not sitting together', tone: 'info' },
  'disruptive-neighbors': { title: 'Disruptive students side by side', tone: 'warn' },
  isolated: { title: 'Students sitting alone', tone: 'info' },
  unseated: { title: 'Students without a seat', tone: 'bad' },
};
