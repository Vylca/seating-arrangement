import type { AutoSortSettings, Project, RectSeats, Room, Table, TableRole, TableShape } from '../types';
import { uid } from './ids';


export type FurnitureSection = 'groups' | 'desks' | 'front' | 'custom';

/** A furniture type shown in the palette. Built-in types are fixed; custom ones live in the user's library. */
export interface FurnitureDef {
  key: string;
  name: string;
  section: FurnitureSection;
  shape: TableShape;
  role: TableRole;
  /** Width (or diameter for round tables) and depth, in cm. */
  w: number;
  h: number;
  seats: RectSeats;
  roundSeats: number;
  label?: string;
}

const none = { top: 0, bottom: 0, left: 0, right: 0 };

const rect = (key: string, name: string, section: FurnitureSection, w: number, h: number, seats: Partial<RectSeats>): FurnitureDef => ({
  key,
  name,
  section,
  shape: 'rect',
  role: 'student',
  w,
  h,
  seats: { ...none, ...seats },
  roundSeats: 0,
});

const round = (key: string, name: string, d: number, n: number): FurnitureDef => ({
  key,
  name,
  section: 'groups',
  shape: 'round',
  role: 'student',
  w: d,
  h: d,
  seats: { ...none },
  roundSeats: n,
});

export const BUILT_IN_FURNITURE: FurnitureDef[] = [
  rect('group3', 'Group of 3', 'groups', 120, 70, { bottom: 2, top: 1 }),
  rect('group4', 'Group of 4', 'groups', 120, 80, { top: 2, bottom: 2 }),
  rect('group5', 'Group of 5', 'groups', 150, 80, { top: 2, bottom: 2, right: 1 }),
  rect('group6', 'Group of 6', 'groups', 180, 80, { top: 3, bottom: 3 }),
  round('round4', 'Round, 4', 100, 4),
  round('round6', 'Round, 6', 130, 6),
  rect('single', 'Single desk', 'desks', 70, 50, { bottom: 1 }),
  rect('double', 'Double desk', 'desks', 130, 50, { bottom: 2 }),
  rect('triple', 'Bench desk', 'desks', 180, 50, { bottom: 3 }),
  { ...rect('teacher', 'Teacher desk', 'front', 140, 70, {}), role: 'teacher', label: 'Teacher' },
  { ...rect('board', 'Board', 'front', 300, 12, {}), role: 'board', label: 'Board' },
];

export const SECTION_NAMES: Record<FurnitureSection, string> = {
  groups: 'Group tables',
  desks: 'Desks',
  front: 'Front of room',
  custom: 'My tables',
};

export function defSeatCount(d: Pick<FurnitureDef, 'role' | 'shape' | 'seats' | 'roundSeats'>): number {
  if (d.role !== 'student') return 0;
  if (d.shape === 'round') return d.roundSeats;
  return d.seats.top + d.seats.bottom + d.seats.left + d.seats.right;
}

export function defHint(d: FurnitureDef): string {
  if (d.role !== 'student') return 'Front of room';
  const n = defSeatCount(d);
  return `${n} ${n === 1 ? 'seat' : 'seats'}`;
}

export function tableFromDef(def: FurnitureDef, x: number, y: number): Table {
  return {
    id: uid('t'),
    x,
    y,
    shape: def.shape,
    role: def.role,
    w: def.w,
    h: def.shape === 'round' ? def.w : def.h,
    rotation: 0,
    seats: { ...def.seats },
    roundSeats: def.roundSeats,
    label: def.label,
  };
}

/** Furniture type describing an existing table (used by "Save as table type"). */
export function defFromTable(t: Table, name: string): FurnitureDef {
  return {
    key: uid('f'),
    name,
    section: 'custom',
    shape: t.shape,
    role: 'student',
    w: t.w,
    h: t.shape === 'round' ? t.w : t.h,
    seats: { ...t.seats },
    roundSeats: t.roundSeats,
  };
}

export function makeTable(key: string, x: number, y: number, extra: FurnitureDef[] = []): Table {
  const def = BUILT_IN_FURNITURE.find((d) => d.key === key) ?? extra.find((d) => d.key === key) ?? BUILT_IN_FURNITURE[1];
  return tableFromDef(def, x, y);
}

export const DEFAULT_AUTOSORT: AutoSortSettings = {
  neighborDistance: 100,
  incompatibleWeight: 8,
  incompatibleHard: true,
  incompatibleSeparateGroups: true,
  compatibleWeight: 4,
  disruptionSpreadWeight: 6,
  disruptionFrontWeight: 3,
  academicMode: 'balanced',
  academicWeight: 4,
  fillFrontWeight: 2,
  avoidIsolatedWeight: 5,
  stabilityWeight: 0,
  effort: 'normal',
  startFresh: true,
};

// ---------------------------------------------------------------------------
// Starter layouts
// ---------------------------------------------------------------------------

export type RoomPreset = 'empty' | 'rows' | 'groups' | 'ushape';

export const ROOM_PRESETS: { key: RoomPreset; name: string }[] = [
  { key: 'rows', name: 'Rows of double desks' },
  { key: 'groups', name: 'Groups of four' },
  { key: 'ushape', name: 'U-shape' },
  { key: 'empty', name: 'Empty room' },
];

function front(W: number): Table[] {
  return [makeTable('board', W / 2, 6), makeTable('teacher', W / 2, 95)];
}

export function makeRoom(name: string, preset: RoomPreset = 'rows', W = 900, H = 750): Room {
  const tables: Table[] = [];
  if (preset !== 'empty') tables.push(...front(W));

  if (preset === 'rows') {
    // 3 columns x 5 rows of double desks.
    const cols = 3;
    const rows = 5;
    const deskW = 130;
    const aisle = (W - cols * deskW) / (cols + 1);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        tables.push(makeTable('double', aisle + deskW / 2 + c * (deskW + aisle), 215 + r * 115));
      }
    }
  } else if (preset === 'groups') {
    // Pairs of double desks pushed together face to face (4 per group).
    const xs = [170, 450, 730];
    const ys = [270, 520];
    for (const y of ys) {
      for (const x of xs) {
        const a = makeTable('double', x, y - 25);
        a.rotation = 180; // seats on the far side, facing the partner desk
        const b = makeTable('double', x, y + 25);
        tables.push(a, b);
      }
    }
  } else if (preset === 'ushape') {
    // Single desks along three sides, students facing the centre.
    const left = 110;
    const right = W - 110;
    const top = 230;
    const bottom = H - 90;
    const side = 6;
    for (let i = 0; i < side; i++) {
      const y = top + 35 + i * 70;
      const l = makeTable('single', left, y);
      l.rotation = 90; // seat on the outside (west), facing east
      const r = makeTable('single', right, y);
      r.rotation = 270;
      tables.push(l, r);
    }
    const span = right - left - 50 - 70;
    const n = Math.floor(span / 70);
    const start = (W - n * 70) / 2 + 35;
    for (let i = 0; i < n; i++) {
      const b = makeTable('single', start + i * 70, bottom);
      tables.push(b);
    }
  }
  return { id: uid('r'), name, width: W, height: H, tables };
}

export function makeProject(): Project {
  return {
    version: 1,
    name: 'Untitled',
    rooms: [makeRoom('Room 1', 'rows')],
    classes: [],
    plans: [],
    groupPlans: [],
    autoSort: { ...DEFAULT_AUTOSORT },
  };
}
