import type { AutoSortSettings, ClassGroup, Group, GroupPlan, GroupSetup, Room } from '../types';
import { roomSeats, tableGroups } from './geometry';
import type { SolverInput } from './solver';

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
