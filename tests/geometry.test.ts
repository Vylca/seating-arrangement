import { describe, expect, it } from 'vitest';
import { neighborPairs, roomSeats, tableGroups, tableSeats } from '../src/lib/geometry';
import { computeSnap, snapRotation } from '../src/lib/snapping';
import { makeTable } from '../src/lib/templates';
import type { Room } from '../src/types';

const room = (tables = [] as Room['tables']): Room => ({ id: 'r', name: 'R', width: 1000, height: 800, tables });

describe('snapping', () => {
  it('snaps a desk flush against the side of another and aligns the ends', () => {
    const a = makeTable('double', 300, 300); // 130 x 50
    const b = makeTable('double', 300 + 130 + 6, 300 + 4); // 6cm gap, 4cm misaligned
    const r = computeSnap([b], [a], room([a, b]), { x: 0, y: 0 }, 10);
    expect(b.x + r.dx).toBeCloseTo(430, 6);
    expect(b.y + r.dy).toBeCloseTo(300, 6);
    expect(r.guides.length).toBeGreaterThan(0);
  });

  it('snaps rotated tables when edges are parallel', () => {
    const a = makeTable('group4', 400, 400);
    a.rotation = 30;
    const b = makeTable('group4', 0, 0);
    b.rotation = 30;
    // place b just beyond a's right edge along a's local x axis
    const rad = (30 * Math.PI) / 180;
    const along = 120 + 5; // width + 5cm gap
    b.x = a.x + Math.cos(rad) * along;
    b.y = a.y + Math.sin(rad) * along;
    const r = computeSnap([b], [a], room([a, b]), { x: 0, y: 0 }, 10);
    const nx = b.x + r.dx - a.x;
    const ny = b.y + r.dy - a.y;
    expect(Math.hypot(nx, ny)).toBeCloseTo(120, 4);
  });

  it('does not snap non-parallel edges', () => {
    const a = makeTable('double', 300, 300);
    const b = makeTable('double', 436, 300);
    b.rotation = 20;
    const r = computeSnap([b], [a], room([a, b]), { x: 0, y: 0 }, 5);
    expect(r.dx).toBe(0);
    expect(r.dy).toBe(0);
  });

  it('snaps to room walls', () => {
    const a = makeTable('double', 70, 30); // left edge at 5, top edge at 5
    const r = computeSnap([a], [], room([a]), { x: 0, y: 0 }, 10);
    expect(a.x + r.dx).toBeCloseTo(65, 6);
    expect(a.y + r.dy).toBeCloseTo(25, 6);
  });

  it('snaps rotation to 15° steps and to neighbour angles', () => {
    expect(snapRotation(44, [])).toBe(45);
    expect(snapRotation(37, [])).toBe(37);
    expect(snapRotation(37, [36])).toBe(36);
    expect(snapRotation(358, [])).toBe(0);
  });
});

describe('seats and groups', () => {
  it('places seats outside the table edge and rotates them', () => {
    const t = makeTable('double', 100, 100);
    const seats = tableSeats(t);
    expect(seats).toHaveLength(2);
    expect(seats.every((s) => s.y > 125)).toBe(true);
    t.rotation = 180;
    expect(tableSeats(t).every((s) => s.y < 75)).toBe(true);
  });

  it('groups touching tables and detects neighbours', () => {
    const a = makeTable('double', 200, 200);
    const b = makeTable('double', 330, 200); // touching
    const c = makeTable('double', 700, 200); // apart
    const r = room([a, b, c]);
    const g = tableGroups(r);
    expect(g.get(a.id)).toBe(g.get(b.id));
    expect(g.get(c.id)).not.toBe(g.get(a.id));
    const seats = roomSeats(r);
    const pairs = neighborPairs(seats, 100);
    // a0-a1, a1-b0, b0-b1, c0-c1
    expect(pairs).toHaveLength(4);
  });
});
