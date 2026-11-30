import type { AutoSortSettings, Project, Room, Table } from '../types';
import { uid } from './ids';

export interface TableTemplate {
  key: string;
  name: string;
  hint: string;
  make: () => Omit<Table, 'id' | 'x' | 'y'>;
}

const none = { top: 0, bottom: 0, left: 0, right: 0 };

export const TABLE_TEMPLATES: TableTemplate[] = [
  {
    key: 'single',
    name: 'Single desk',
    hint: '1 seat',
    make: () => ({ shape: 'rect', role: 'student', w: 70, h: 50, rotation: 0, seats: { ...none, bottom: 1 }, roundSeats: 0 }),
  },
  {
    key: 'double',
    name: 'Double desk',
    hint: '2 seats',
    make: () => ({ shape: 'rect', role: 'student', w: 130, h: 50, rotation: 0, seats: { ...none, bottom: 2 }, roundSeats: 0 }),
  },
  {
    key: 'triple',
    name: 'Bench desk',
    hint: '3 seats',
    make: () => ({ shape: 'rect', role: 'student', w: 180, h: 50, rotation: 0, seats: { ...none, bottom: 3 }, roundSeats: 0 }),
  },
  {
    key: 'group4',
    name: 'Group table',
    hint: '4 seats',
    make: () => ({ shape: 'rect', role: 'student', w: 120, h: 80, rotation: 0, seats: { ...none, top: 2, bottom: 2 }, roundSeats: 0 }),
  },
  {
    key: 'group6',
    name: 'Long table',
    hint: '6 seats',
    make: () => ({ shape: 'rect', role: 'student', w: 180, h: 80, rotation: 0, seats: { ...none, top: 3, bottom: 3 }, roundSeats: 0 }),
  },
  {
    key: 'round4',
    name: 'Round table',
    hint: '4 seats',
    make: () => ({ shape: 'round', role: 'student', w: 100, h: 100, rotation: 0, seats: { ...none }, roundSeats: 4 }),
  },
  {
    key: 'round6',
    name: 'Large round',
    hint: '6 seats',
    make: () => ({ shape: 'round', role: 'student', w: 130, h: 130, rotation: 0, seats: { ...none }, roundSeats: 6 }),
  },
  {
    key: 'teacher',
    name: 'Teacher desk',
    hint: 'Front of room',
    make: () => ({ shape: 'rect', role: 'teacher', w: 140, h: 70, rotation: 0, seats: { ...none }, roundSeats: 0, label: 'Teacher' }),
  },
  {
    key: 'board',
    name: 'Board',
    hint: 'Front of room',
    make: () => ({ shape: 'rect', role: 'board', w: 300, h: 12, rotation: 0, seats: { ...none }, roundSeats: 0, label: 'Board' }),
  },
];

export function makeTable(templateKey: string, x: number, y: number): Table {
  const tpl = TABLE_TEMPLATES.find((t) => t.key === templateKey) ?? TABLE_TEMPLATES[1];
  return { id: uid('t'), x, y, ...tpl.make() };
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
    autoSort: { ...DEFAULT_AUTOSORT },
  };
}
