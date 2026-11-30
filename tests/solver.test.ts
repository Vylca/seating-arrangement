import { describe, expect, it } from 'vitest';
import { SeatSolver, buildSolverInput, type SolverInput } from '../src/lib/solver';
import { DEFAULT_AUTOSORT, makeRoom } from '../src/lib/templates';
import type { AutoSortSettings, ClassGroup, Student } from '../src/types';

function makeClass(n: number, seed = 1): ClassGroup {
  let x = seed;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  const students: Student[] = Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    firstName: `F${i}`,
    lastName: `L${i}`,
    disruption: Math.round(rnd() * 5),
    academic: 1 + Math.round(rnd() * 4),
  }));
  return { id: 'c1', name: 'Test', students, relations: [] };
}

function settings(p: Partial<AutoSortSettings> = {}): AutoSortSettings {
  return { ...DEFAULT_AUTOSORT, effort: 'quick', ...p };
}

describe('SeatSolver', () => {
  it('incremental delta matches full recomputation for random swaps', () => {
    const room = makeRoom('R', 'groups');
    const cls = makeClass(20);
    cls.relations = [
      { a: 's0', b: 's1', type: 'incompatible' },
      { a: 's2', b: 's3', type: 'compatible' },
      { a: 's4', b: 's5', type: 'incompatible' },
      { a: 's6', b: 's7', type: 'compatible' },
    ];
    for (const mode of ['balanced', 'mixed', 'similar'] as const) {
      const input = buildSolverInput(room, cls, {}, [], settings({ academicMode: mode, stabilityWeight: 2 }), 42);
      const solver = new SeatSolver(input);
      solver.randomize();
      for (let k = 0; k < 400; k++) {
        const pair = solver.randomPairForTest();
        if (!pair) break;
        const before = solver.fullCost().total;
        const delta = solver.deltaSwap(pair[0], pair[1]);
        // apply the swap through load() so the check is independent of swap()
        const snap = solver.snapshot();
        [snap[pair[0]], snap[pair[1]]] = [snap[pair[1]], snap[pair[0]]];
        solver.load(snap);
        const after = solver.fullCost().total;
        expect(after - before).toBeCloseTo(delta, 6);
      }
    }
  });

  it('seats every student when there are enough seats', () => {
    const room = makeRoom('R', 'rows'); // 30 seats
    const cls = makeClass(24);
    const res = new SeatSolver(buildSolverInput(room, cls, {}, [], settings(), 7)).runSync();
    expect(Object.keys(res.seats)).toHaveLength(24);
    expect(new Set(Object.values(res.seats)).size).toBe(24);
    expect(res.unseated).toHaveLength(0);
  });

  it('reports unseated students when there are not enough seats', () => {
    const room = makeRoom('R', 'rows'); // 30 seats
    const cls = makeClass(33);
    const res = new SeatSolver(buildSolverInput(room, cls, {}, [], settings(), 3)).runSync();
    expect(Object.keys(res.seats)).toHaveLength(30);
    expect(res.unseated).toHaveLength(3);
    expect(res.issues.filter((i) => i.kind === 'unseated')).toHaveLength(3);
  });

  it('keeps incompatible students apart and compatible students together', () => {
    const room = makeRoom('R', 'rows');
    const cls = makeClass(30, 5);
    cls.relations = [
      { a: 's0', b: 's1', type: 'incompatible' },
      { a: 's2', b: 's3', type: 'incompatible' },
      { a: 's4', b: 's5', type: 'compatible' },
      { a: 's6', b: 's7', type: 'compatible' },
    ];
    const res = new SeatSolver(buildSolverInput(room, cls, {}, [], settings({ effort: 'normal' }), 11)).runSync();
    expect(res.issues.filter((i) => i.kind === 'incompatible-neighbors')).toHaveLength(0);
    expect(res.issues.filter((i) => i.kind === 'compatible-apart')).toHaveLength(0);
  });

  it('never moves locked students', () => {
    const room = makeRoom('R', 'rows');
    const cls = makeClass(20);
    const seats = buildSolverInput(room, cls, {}, [], settings()).seats;
    const current = { [seats[0].id]: 's0', [seats[5].id]: 's1' };
    const input: SolverInput = buildSolverInput(room, cls, current, ['s0', 's1'], settings(), 9);
    const res = new SeatSolver(input).runSync();
    expect(res.seats[seats[0].id]).toBe('s0');
    expect(res.seats[seats[5].id]).toBe('s1');
  });

  it('spreads disruptive students compared with a random arrangement', () => {
    const room = makeRoom('R', 'rows');
    const cls = makeClass(30, 13);
    cls.students.forEach((s, i) => (s.disruption = i < 8 ? 5 : 0));
    const input = buildSolverInput(room, cls, {}, [], settings({ effort: 'normal', academicMode: 'off' }), 21);
    const res = new SeatSolver(input).runSync();
    expect(res.issues.filter((i) => i.kind === 'disruptive-neighbors')).toHaveLength(0);
  });

  it('is deterministic for a fixed seed', () => {
    const room = makeRoom('R', 'groups');
    const cls = makeClass(22);
    const a = new SeatSolver(buildSolverInput(room, cls, {}, [], settings(), 99)).runSync();
    const b = new SeatSolver(buildSolverInput(room, cls, {}, [], settings(), 99)).runSync();
    expect(a.seats).toEqual(b.seats);
  });
});
