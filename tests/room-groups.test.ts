import { describe, expect, it } from 'vitest';
import { matchGroupsToTables, roomTableGroups, seatGroupsInRoom } from '../src/lib/groups';
import { rankStudents } from '../src/lib/search';
import { DEFAULT_AUTOSORT, makeRoom, makeTable } from '../src/lib/templates';
import { roomSeats } from '../src/lib/geometry';
import type { ClassGroup, Group, Room, Student } from '../src/types';

function groupRoom(): Room {
  // Five tables of 5 and one of 3, laid out in two rows.
  const tables = [
    makeTable('group5', 150, 150),
    makeTable('group5', 450, 150),
    makeTable('group5', 750, 150),
    makeTable('group5', 150, 450),
    makeTable('group3', 450, 450),
    makeTable('group5', 750, 450),
  ];
  return { id: 'r', name: 'Lab', width: 900, height: 600, tables };
}

const student = (id: string, first: string, last: string): Student => ({ id, firstName: first, lastName: last, disruption: 0, academic: 3 });

describe('seating groups in a room', () => {
  it('lists table groups in reading order', () => {
    const slots = roomTableGroups(groupRoom());
    expect(slots.map((s) => s.seats.length)).toEqual([5, 5, 5, 5, 3, 5]);
    expect(slots.map((s) => s.numbers[0])).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('treats tables pushed together as one table group', () => {
    const room = makeRoom('R', 'groups');
    const slots = roomTableGroups(room);
    expect(slots).toHaveLength(6);
    expect(slots.every((s) => s.seats.length === 4 && s.numbers.length === 2)).toBe(true);
  });

  it('keeps group order when the sizes fit, otherwise fits the largest groups first', () => {
    const slots = roomTableGroups(groupRoom());
    const sizes = (xs: number[]) => xs.map((size, i) => ({ name: `Group ${i + 1}`, size }));
    expect(matchGroupsToTables(sizes([4, 4, 4, 3, 3]), slots)).toEqual({ ok: true, slots: [0, 1, 2, 3, 4] });
    // Group 5 has 4 students: it skips the 3-seat table.
    expect(matchGroupsToTables(sizes([5, 5, 5, 5, 4]), slots)).toEqual({ ok: true, slots: [0, 1, 2, 3, 5] });
    const tooMany = matchGroupsToTables(sizes([4, 4, 4, 4, 4, 4, 4]), slots);
    expect(tooMany.ok).toBe(false);
    const tooBig = matchGroupsToTables(sizes([6]), slots);
    expect(tooBig.ok === false && tooBig.reason).toContain('largest table group seats 5');
  });

  it('seats every group member at their own table group', () => {
    const room = groupRoom();
    const students = Array.from({ length: 18 }, (_, i) => student(`s${i}`, `F${i}`, 'L'));
    const cls: ClassGroup = { id: 'c', name: 'C', students, relations: [] };
    const sizes = [4, 4, 4, 3, 3];
    let k = 0;
    const groups: Group[] = sizes.map((n, i) => ({ id: `g${i}`, name: `Group ${i + 1}`, capacity: n, members: students.slice(k, (k += n)).map((s) => s.id) }));
    const slots = roomTableGroups(room);
    const m = matchGroupsToTables(groups.map((g) => ({ name: g.name, size: g.members.length })), slots);
    if (!m.ok) throw new Error(m.reason);
    const seats = seatGroupsInRoom(room, cls, groups, slots, m.slots, DEFAULT_AUTOSORT);
    expect(Object.keys(seats)).toHaveLength(18);
    const tableOf = new Map(roomSeats(room).map((s) => [s.id, s.tableId]));
    groups.forEach((g, i) => {
      const tables = new Set(Object.entries(seats).filter(([, sid]) => g.members.includes(sid)).map(([seat]) => tableOf.get(seat)));
      expect(tables.size).toBe(1);
      expect([...tables][0]).toBe(room.tables[m.slots[i]].id);
    });
  });
});

describe('name autocomplete ranking', () => {
  const list = [student('1', 'Emma', 'Martin'), student('2', 'Emmanuel', 'Dupont'), student('3', 'Léa', 'Emery'), student('4', 'Hugo', 'Martinez')];
  it('ranks whole-name prefixes first, ignoring case and accents', () => {
    expect(rankStudents(list, 'em').map((s) => s.id)).toEqual(['1', '2', '3']);
    expect(rankStudents(list, 'lea').map((s) => s.id)).toEqual(['3']);
    expect(rankStudents(list, 'mart').map((s) => s.id)).toEqual(['1', '4']);
    expect(rankStudents(list, 'Emma M').map((s) => s.id)).toEqual(['1']);
    expect(rankStudents(list, '')).toHaveLength(4);
  });
});
