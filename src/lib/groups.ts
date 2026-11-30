import type { AutoSortSettings, ClassGroup, Group, GroupPlan, GroupSetup, Room } from '../types';
import { frontDistanceFn, neighborPairs, roomSeats, tableGroups, tableNumbers, type Seat } from './geometry';
import { SeatSolver, type SolverInput } from './solver';

// ---------------------------------------------------------------------------
// Suggesting group sizes
// ---------------------------------------------------------------------------

export interface GroupOption {
  /** Group sizes, largest first. */
  sizes: number[];
  /** Plain-language description, e.g. "3 groups of 4 and 2 groups of 3". */
  label: string;
}

/** Smallest group the suggestions will create. */
export const MIN_GROUP_SIZE = 2;

export function describeSizes(sizes: number[]): string {
  const counts = new Map<number, number>();
  for (const s of sizes) counts.set(s, (counts.get(s) ?? 0) + 1);
  const parts = [...counts.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([size, n]) => `${n} ${n === 1 ? 'group' : 'groups'} of ${size}`);
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * Ways to split `students` into evenly sized groups (sizes differ by at most one) that fit the
 * available groups. `capacities` is the size of each available group or table.
 */
export function suggestGroupings(students: number, capacities: number[], minSize = MIN_GROUP_SIZE): GroupOption[] {
  const caps = capacities.filter((c) => c > 0).sort((a, b) => b - a);
  const out: GroupOption[] = [];
  if (students <= 0) return out;
  for (let g = 1; g <= caps.length; g++) {
    const base = Math.floor(students / g);
    const rem = students % g;
    if (base < Math.min(minSize, students)) break;
    const sizes = Array.from({ length: g }, (_, i) => base + (i < rem ? 1 : 0));
    // Largest groups go to the largest tables.
    if (sizes.every((s, i) => s <= caps[i])) out.push({ sizes, label: describeSizes(sizes) });
  }
  return out;
}

/** The option whose average group size is closest to the ideal (ties: fewer groups). */
export function recommendedOption(options: GroupOption[], ideal: number): GroupOption | undefined {
  let best: GroupOption | undefined;
  let bestDiff = Infinity;
  for (const o of options) {
    const avg = o.sizes.reduce((a, b) => a + b, 0) / o.sizes.length;
    const diff = Math.abs(avg - ideal);
    if (diff < bestDiff - 1e-9) {
      best = o;
      bestDiff = diff;
    }
  }
  return best;
}

/** Seats per table group in a room (tables pushed together count as one group). */
export function capacitiesFromRoom(room: Room): number[] {
  const groups = tableGroups(room);
  const counts = new Map<number, number>();
  for (const seat of roomSeats(room)) {
    const g = groups.get(seat.tableId);
    if (g === undefined) continue;
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return [...counts.values()].sort((a, b) => b - a);
}

export function capacitiesFromSetup(setup: GroupSetup, rooms: Room[]): number[] {
  if (setup.source === 'room') {
    const room = rooms.find((r) => r.id === setup.roomId) ?? rooms[0];
    return room ? capacitiesFromRoom(room) : [];
  }
  return Array.from({ length: Math.max(0, setup.count) }, () => Math.max(0, setup.size));
}

export const DEFAULT_GROUP_SETUP: GroupSetup = { source: 'uniform', count: 6, size: 5, ideal: 4 };

// ---------------------------------------------------------------------------
// Auto sort into groups (reuses the seat solver: every place in a group is a
// "seat" and everyone in the same group counts as a neighbour)
// ---------------------------------------------------------------------------

const seatId = (g: Group, i: number) => `${g.id}#${i}`;

/** Members restricted to students that still exist, each student in at most one group. */
export function validGroups(plan: GroupPlan | undefined, cls: ClassGroup): Group[] {
  if (!plan) return [];
  const ids = new Set(cls.students.map((s) => s.id));
  const used = new Set<string>();
  return plan.groups.map((g) => ({
    ...g,
    members: g.members.filter((m) => {
      if (!ids.has(m) || used.has(m)) return false;
      used.add(m);
      return true;
    }),
  }));
}

export function buildGroupSolverInput(
  groups: Group[],
  cls: ClassGroup,
  locked: string[],
  settings: AutoSortSettings,
  seed?: number,
): SolverInput {
  const seats: SolverInput['seats'] = [];
  const neighbors: [number, number][] = [];
  const current: Record<string, string> = {};
  const lockedMap: Record<string, string> = {};
  const lockedSet = new Set(locked);
  groups.forEach((g, gi) => {
    const start = seats.length;
    const size = Math.max(g.capacity, g.members.length);
    for (let i = 0; i < size; i++) seats.push({ id: seatId(g, i), group: gi, front: 0 });
    for (let a = start; a < seats.length; a++) for (let b = a + 1; b < seats.length; b++) neighbors.push([a, b]);
    g.members.forEach((m, i) => {
      current[seatId(g, i)] = m;
      if (lockedSet.has(m)) lockedMap[m] = seatId(g, i);
    });
  });
  return {
    seats,
    neighbors,
    students: cls.students.map((s) => ({ id: s.id, disruption: s.disruption, academic: s.academic })),
    relations: cls.relations,
    locked: lockedMap,
    current,
    // Room-related settings do not apply to groups.
    settings: { ...settings, fillFrontWeight: 0, disruptionFrontWeight: 0, incompatibleSeparateGroups: false },
    seed,
    groupSizeWeight: 2,
  };
}

/** Current members as a seat assignment for the group solver input. */
export function groupAssignment(groups: Group[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of groups) g.members.forEach((m, i) => (out[seatId(g, i)] = m));
  return out;
}

/** Convert solver seats back to group members (keeping the order of places). */
export function membersFromSeats(groups: Group[], seats: Record<string, string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const g of groups) {
    const size = Math.max(g.capacity, g.members.length);
    const list: string[] = [];
    for (let i = 0; i < size; i++) {
      const sid = seats[seatId(g, i)];
      if (sid) list.push(sid);
    }
    out[g.id] = list;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Seating groups at a room's tables
// ---------------------------------------------------------------------------

export interface TableGroupSlot {
  /** Seats of the tables that touch each other, in seat order. */
  seats: Seat[];
  /** Table numbers (as shown on the seating plan) in this table group. */
  numbers: number[];
}

/** Table groups of a room in reading order (front row first, left to right). */
export function roomTableGroups(room: Room): TableGroupSlot[] {
  const groups = tableGroups(room);
  const numbers = tableNumbers(room);
  const byGroup = new Map<number, TableGroupSlot>();
  for (const seat of roomSeats(room)) {
    const g = groups.get(seat.tableId);
    if (g === undefined) continue;
    if (!byGroup.has(g)) byGroup.set(g, { seats: [], numbers: [] });
    const slot = byGroup.get(g)!;
    slot.seats.push(seat);
    const n = numbers.get(seat.tableId);
    if (n !== undefined && !slot.numbers.includes(n)) slot.numbers.push(n);
  }
  const slots = [...byGroup.values()];
  slots.forEach((s) => s.numbers.sort((a, b) => a - b));
  return slots.sort((a, b) => (a.numbers[0] ?? 0) - (b.numbers[0] ?? 0));
}

export type TableMatch = { ok: true; slots: number[] } | { ok: false; reason: string };

/**
 * Give each group its own table group with enough seats. Keeps group order where possible
 * (Group 1 at the first table group that fits, and so on), otherwise fits the largest
 * groups first.
 */
export function matchGroupsToTables(groups: { name: string; size: number }[], slots: { seats: unknown[] }[]): TableMatch {
  if (groups.length === 0) return { ok: false, reason: 'There are no groups yet.' };
  if (groups.length > slots.length) {
    return {
      ok: false,
      reason: `${groups.length} groups but only ${slots.length} table ${slots.length === 1 ? 'group' : 'groups'} in this room.`,
    };
  }
  const cap = slots.map((s) => s.seats.length);
  // 1. In order.
  const used = new Set<number>();
  const inOrder: number[] = [];
  for (const g of groups) {
    const i = cap.findIndex((c, k) => !used.has(k) && c >= g.size);
    if (i < 0) break;
    used.add(i);
    inOrder.push(i);
  }
  if (inOrder.length === groups.length) return { ok: true, slots: inOrder };
  // 2. Largest groups first, each to the smallest table group that fits.
  const order = groups.map((_, i) => i).sort((a, b) => groups[b].size - groups[a].size);
  const taken = new Set<number>();
  const out = new Array<number>(groups.length);
  for (const gi of order) {
    let best = -1;
    for (let k = 0; k < cap.length; k++) {
      if (taken.has(k) || cap[k] < groups[gi].size) continue;
      if (best < 0 || cap[k] < cap[best]) best = k;
    }
    if (best < 0) {
      const biggest = Math.max(...cap);
      return {
        ok: false,
        reason:
          groups[gi].size > biggest
            ? `${groups[gi].name} has ${groups[gi].size} students but the largest table group seats ${biggest}.`
            : `Not enough table groups are large enough for all the groups.`,
      };
    }
    taken.add(best);
    out[gi] = best;
  }
  return { ok: true, slots: out };
}

/**
 * Seat each group at its table group. Within a table the seat optimiser still applies
 * (compatible neighbours, disruptive students apart, near the front...).
 */
export function seatGroupsInRoom(
  room: Room,
  cls: ClassGroup,
  groups: Group[],
  slots: TableGroupSlot[],
  match: number[],
  settings: AutoSortSettings,
  seed = 1,
): Record<string, string> {
  const front = frontDistanceFn(room);
  const all = roomSeats(room).map((s) => front(s));
  const minF = Math.min(...all);
  const span = Math.max(...all) - minF || 1;
  const out: Record<string, string> = {};
  groups.forEach((g, gi) => {
    const slot = slots[match[gi]];
    if (!slot || g.members.length === 0) return;
    const members = new Set(g.members);
    const input: SolverInput = {
      seats: slot.seats.map((s) => ({ id: s.id, group: 0, front: (front(s) - minF) / span })),
      neighbors: neighborPairs(slot.seats, settings.neighborDistance),
      students: cls.students.filter((s) => members.has(s.id)).map((s) => ({ id: s.id, disruption: s.disruption, academic: s.academic })),
      relations: cls.relations.filter((r) => members.has(r.a) && members.has(r.b)),
      locked: {},
      current: {},
      settings: { ...settings, effort: 'quick', startFresh: true, stabilityWeight: 0 },
      seed: seed + gi,
    };
    Object.assign(out, new SeatSolver(input).runSync().seats);
  });
  return out;
}
