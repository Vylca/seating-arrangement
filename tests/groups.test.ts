import { describe, expect, it } from 'vitest';
import {
  buildGroupSolverInput,
  capacitiesFromRoom,
  describeSizes,
  membersFromSeats,
  recommendedOption,
  suggestGroupings,
} from '../src/lib/groups';
import { SeatSolver, evaluatePlan } from '../src/lib/solver';
import { DEFAULT_AUTOSORT, makeRoom, makeTable } from '../src/lib/templates';
import type { ClassGroup, Group } from '../src/types';

const cls = (n: number): ClassGroup => ({
  id: 'c',
  name: 'C',
  students: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, firstName: `F${i}`, lastName: 'L', disruption: i % 6, academic: 1 + (i % 5) })),
  relations: [],
});

describe('group suggestions', () => {
  it('splits 18 students into even groups that fit 6 groups of 5', () => {
    const opts = suggestGroupings(18, [5, 5, 5, 5, 5, 5]);
    expect(opts.map((o) => o.label)).toEqual(['2 groups of 5 and 2 groups of 4', '3 groups of 4 and 2 groups of 3', '6 groups of 3']);
    expect(recommendedOption(opts, 4)?.label).toBe('3 groups of 4 and 2 groups of 3');
    expect(recommendedOption(opts, 4.5)?.label).toBe('2 groups of 5 and 2 groups of 4');
  });

  it('respects mixed table sizes and never makes groups of one', () => {
    const opts = suggestGroupings(9, [5, 4, 3, 3]);
    expect(opts.map((o) => o.sizes)).toEqual([[5, 4], [3, 3, 3], [3, 2, 2, 2]]);
    expect(suggestGroupings(5, [5, 5, 5, 5, 5]).every((o) => Math.min(...o.sizes) >= 2)).toBe(true);
    expect(suggestGroupings(31, [5, 5, 5, 5, 5, 5])).toEqual([]);
  });

  it('describes sizes', () => {
    expect(describeSizes([4])).toBe('1 group of 4');
    expect(describeSizes([5, 4, 3])).toBe('1 group of 5, 1 group of 4 and 1 group of 3');
  });

  it('reads group capacities from a room', () => {
    const room = makeRoom('R', 'groups'); // 6 groups of two double desks pushed together
    expect(capacitiesFromRoom(room)).toEqual([4, 4, 4, 4, 4, 4]);
    room.tables.push(makeTable('group5', 100, 650));
    expect(capacitiesFromRoom(room)[0]).toBe(5);
  });
});

describe('auto sort into groups', () => {
  it('fills groups, keeps incompatible students apart and compatible ones together', () => {
    const c = cls(18);
    c.relations = [
      { a: 's0', b: 's1', type: 'incompatible' },
      { a: 's2', b: 's3', type: 'incompatible' },
      { a: 's4', b: 's5', type: 'compatible' },
    ];
    const groups: Group[] = [4, 4, 4, 3, 3].map((cap, i) => ({ id: `g${i}`, name: `Group ${i + 1}`, capacity: cap, members: [] }));
    const input = buildGroupSolverInput(groups, c, [], { ...DEFAULT_AUTOSORT, effort: 'quick' }, 5);
    const res = new SeatSolver(input).runSync();
    const members = membersFromSeats(groups, res.seats);
    expect(Object.values(members).map((m) => m.length)).toEqual([4, 4, 4, 3, 3]);
    const groupOf = (s: string) => Object.entries(members).find(([, m]) => m.includes(s))![0];
    expect(groupOf('s0')).not.toBe(groupOf('s1'));
    expect(groupOf('s2')).not.toBe(groupOf('s3'));
    expect(groupOf('s4')).toBe(groupOf('s5'));
    const issues = evaluatePlan(input, res.seats);
    expect(issues.filter((i) => i.kind === 'incompatible-neighbors')).toHaveLength(0);
  });

  it('balances group sizes when there are spare places and keeps locked students', () => {
    const c = cls(12);
    const groups: Group[] = Array.from({ length: 4 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, capacity: 5, members: i === 0 ? ['s7'] : [] }));
    const input = buildGroupSolverInput(groups, c, ['s7'], { ...DEFAULT_AUTOSORT, effort: 'quick' }, 3);
    const res = new SeatSolver(input).runSync();
    const members = membersFromSeats(groups, res.seats);
    expect(Object.values(members).map((m) => m.length)).toEqual([3, 3, 3, 3]);
    expect(members.g0).toContain('s7');
  });
});
