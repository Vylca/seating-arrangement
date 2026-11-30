import { describe, expect, it } from 'vitest';
import { BUILT_IN_FURNITURE, defFromTable, defSeatCount, makeTable, tableFromDef } from '../src/lib/templates';
import { neighborPairs, polygonsOverlap, tablePolygon, tableSeats } from '../src/lib/geometry';

describe('furniture types', () => {
  it('includes group tables for 3, 4 and 5 students', () => {
    for (const [key, n] of [
      ['group3', 3],
      ['group4', 4],
      ['group5', 5],
    ] as const) {
      const def = BUILT_IN_FURNITURE.find((d) => d.key === key)!;
      expect(defSeatCount(def)).toBe(n);
      expect(tableSeats(makeTable(key, 0, 0))).toHaveLength(n);
    }
  });

  it('places chairs of built-in tables without overlapping each other', () => {
    for (const def of BUILT_IN_FURNITURE) {
      const seats = tableSeats(tableFromDef(def, 0, 0));
      // 40 x 34 cm chairs: centres must be at least ~34 cm apart.
      for (const [i, j] of neighborPairs(seats, 34)) throw new Error(`${def.key}: chairs ${i} and ${j} overlap`);
    }
  });

  it('round-trips a placed table into a custom type', () => {
    const t = makeTable('group5', 100, 100);
    t.w = 170;
    const def = defFromTable(t, 'My five');
    expect(def.section).toBe('custom');
    const copy = tableFromDef(def, 0, 0);
    expect(copy.w).toBe(170);
    expect(tableSeats(copy)).toHaveLength(5);
    expect(copy.id).not.toBe(t.id);
  });

  it('custom round tables keep width and depth equal', () => {
    const def = { ...defFromTable(makeTable('round6', 0, 0), 'R'), w: 150, h: 90 };
    const t = tableFromDef(def, 0, 0);
    expect(t.h).toBe(150);
    expect(polygonsOverlap(tablePolygon(t), tablePolygon({ ...t, x: 151 }))).toBe(false);
  });
});
