import type { Room, Table } from '../types';

export interface Vec {
  x: number;
  y: number;
}

/** Distance from a table edge to the centre of its chair. */
export const CHAIR_OFFSET = 22;
export const CHAIR_W = 40;
export const CHAIR_D = 34;

const DEG = Math.PI / 180;

export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
export const len = (a: Vec): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a: Vec): Vec => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};

/** Rotate a vector clockwise (screen coordinates, y down) by `deg`. */
export function rotate(v: Vec, deg: number): Vec {
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

export function rotateAround(p: Vec, center: Vec, deg: number): Vec {
  return add(center, rotate(sub(p, center), deg));
}

export function normalizeAngle(deg: number): number {
  let a = deg % 360;
  if (a < 0) a += 360;
  // Avoid -0 / 359.9999 noise.
  if (Math.abs(a - 360) < 1e-6) a = 0;
  return Math.round(a * 1000) / 1000;
}

export function localToWorld(t: Pick<Table, 'x' | 'y' | 'rotation'>, p: Vec): Vec {
  return add({ x: t.x, y: t.y }, rotate(p, t.rotation));
}

// ---------------------------------------------------------------------------
// Polygons and edges
// ---------------------------------------------------------------------------

const ROUND_SEGMENTS = 32;

/** World-space outline of a table (round tables are approximated). */
export function tablePolygon(t: Table): Vec[] {
  if (t.shape === 'round') {
    const r = t.w / 2;
    const pts: Vec[] = [];
    for (let i = 0; i < ROUND_SEGMENTS; i++) {
      const a = (i / ROUND_SEGMENTS) * Math.PI * 2;
      pts.push({ x: t.x + Math.cos(a) * r, y: t.y + Math.sin(a) * r });
    }
    return pts;
  }
  const hw = t.w / 2;
  const hh = t.h / 2;
  return [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ].map((p) => localToWorld(t, p));
}

export interface Edge {
  a: Vec;
  b: Vec;
  /** Outward unit normal. */
  n: Vec;
}

/** Straight edges of a rect table, clockwise, with outward normals. */
export function tableEdges(t: Table): Edge[] {
  if (t.shape === 'round') return [];
  const p = tablePolygon(t);
  const edges: Edge[] = [];
  for (let i = 0; i < 4; i++) {
    const a = p[i];
    const b = p[(i + 1) % 4];
    const d = norm(sub(b, a));
    // Clockwise winding in y-down space: outward normal is (d.y, -d.x).
    edges.push({ a, b, n: { x: d.y, y: -d.x } });
  }
  return edges;
}

/** Room walls as edges whose normals point into the room. */
export function wallEdges(room: Pick<Room, 'width' | 'height'>): Edge[] {
  const W = room.width;
  const H = room.height;
  return [
    { a: { x: W, y: 0 }, b: { x: 0, y: 0 }, n: { x: 0, y: 1 } },
    { a: { x: W, y: H }, b: { x: W, y: 0 }, n: { x: -1, y: 0 } },
    { a: { x: 0, y: H }, b: { x: W, y: H }, n: { x: 0, y: -1 } },
    { a: { x: 0, y: 0 }, b: { x: 0, y: H }, n: { x: 1, y: 0 } },
  ];
}

function projectPolygon(poly: Vec[], axis: Vec): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const v = dot(p, axis);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

function polygonAxes(poly: Vec[]): Vec[] {
  const axes: Vec[] = [];
  for (let i = 0; i < poly.length; i++) {
    const d = sub(poly[(i + 1) % poly.length], poly[i]);
    axes.push(norm({ x: -d.y, y: d.x }));
  }
  return axes;
}

/** True when two convex polygons overlap by more than `eps` (touching is not overlapping). */
export function polygonsOverlap(p: Vec[], q: Vec[], eps = 0.5): boolean {
  for (const axis of [...polygonAxes(p), ...polygonAxes(q)]) {
    const [a0, a1] = projectPolygon(p, axis);
    const [b0, b1] = projectPolygon(q, axis);
    if (Math.min(a1, b1) - Math.max(a0, b0) <= eps) return false;
  }
  return true;
}

export function pointSegmentDistance(p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return dist(p, add(a, mul(ab, t)));
}

export function pointInPolygon(p: Vec, poly: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Minimum distance between two convex polygons (0 if they overlap). */
export function polygonDistance(p: Vec[], q: Vec[]): number {
  if (polygonsOverlap(p, q, 0)) return 0;
  let best = Infinity;
  for (let i = 0; i < p.length; i++) {
    for (let j = 0; j < q.length; j++) {
      best = Math.min(best, pointSegmentDistance(p[i], q[j], q[(j + 1) % q.length]));
      best = Math.min(best, pointSegmentDistance(q[j], p[i], p[(i + 1) % p.length]));
    }
  }
  return best;
}

export function pointPolygonDistance(p: Vec, poly: Vec[]): number {
  if (pointInPolygon(p, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, pointSegmentDistance(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOf(points: Vec[]): Bounds {
  const b: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of points) {
    b.minX = Math.min(b.minX, p.x);
    b.minY = Math.min(b.minY, p.y);
    b.maxX = Math.max(b.maxX, p.x);
    b.maxY = Math.max(b.maxY, p.y);
  }
  return b;
}

// ---------------------------------------------------------------------------
// Seats
// ---------------------------------------------------------------------------

export interface SeatLocal {
  id: string;
  /** Local position of the chair centre. */
  x: number;
  y: number;
  /** Local rotation of the chair (degrees) so it faces the table. */
  angle: number;
}

export interface Seat {
  id: string;
  tableId: string;
  x: number;
  y: number;
  /** World rotation of the chair. */
  angle: number;
}

export function seatLocalPositions(t: Table): SeatLocal[] {
  if (t.role !== 'student') return [];
  const out: SeatLocal[] = [];
  if (t.shape === 'round') {
    const n = Math.max(0, Math.floor(t.roundSeats));
    const r = t.w / 2 + CHAIR_OFFSET;
    for (let i = 0; i < n; i++) {
      const deg = (i / n) * 360 - 90;
      out.push({
        id: `${t.id}.c${i}`,
        x: Math.cos(deg * DEG) * r,
        y: Math.sin(deg * DEG) * r,
        angle: deg + 90,
      });
    }
    return out;
  }
  const hw = t.w / 2;
  const hh = t.h / 2;
  const { top, bottom, left, right } = t.seats;
  for (let i = 0; i < top; i++) {
    out.push({ id: `${t.id}.t${i}`, x: -hw + ((i + 0.5) * t.w) / top, y: -hh - CHAIR_OFFSET, angle: 0 });
  }
  for (let i = 0; i < right; i++) {
    out.push({ id: `${t.id}.r${i}`, x: hw + CHAIR_OFFSET, y: -hh + ((i + 0.5) * t.h) / right, angle: 90 });
  }
  for (let i = 0; i < bottom; i++) {
    out.push({ id: `${t.id}.b${i}`, x: -hw + ((i + 0.5) * t.w) / bottom, y: hh + CHAIR_OFFSET, angle: 180 });
  }
  for (let i = 0; i < left; i++) {
    out.push({ id: `${t.id}.l${i}`, x: -hw - CHAIR_OFFSET, y: -hh + ((i + 0.5) * t.h) / left, angle: 270 });
  }
  return out;
}

export function tableSeats(t: Table): Seat[] {
  return seatLocalPositions(t).map((s) => {
    const w = localToWorld(t, s);
    return { id: s.id, tableId: t.id, x: w.x, y: w.y, angle: t.rotation + s.angle };
  });
}

export function roomSeats(room: Room): Seat[] {
  return room.tables.flatMap(tableSeats);
}

export function seatCount(t: Table): number {
  if (t.role !== 'student') return 0;
  if (t.shape === 'round') return t.roundSeats;
  return t.seats.top + t.seats.bottom + t.seats.left + t.seats.right;
}

// ---------------------------------------------------------------------------
// Neighbours and table groups
// ---------------------------------------------------------------------------

/** Tables closer than this (cm) are considered joined into one group. */
export const TOUCH_TOLERANCE = 3;

/** Connected components of touching student tables. Returns tableId -> group index. */
export function tableGroups(room: Room): Map<string, number> {
  const tables = room.tables.filter((t) => t.role === 'student');
  const polys = tables.map(tablePolygon);
  const parent = tables.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < tables.length; i++) {
    for (let j = i + 1; j < tables.length; j++) {
      // Quick reject on centre distance.
      const reach = Math.hypot(tables[i].w, tables[i].h) / 2 + Math.hypot(tables[j].w, tables[j].h) / 2 + TOUCH_TOLERANCE;
      if (dist(tables[i], tables[j]) > reach) continue;
      if (polygonDistance(polys[i], polys[j]) <= TOUCH_TOLERANCE) parent[find(i)] = find(j);
    }
  }
  const ids = new Map<number, number>();
  const out = new Map<string, number>();
  tables.forEach((t, i) => {
    const r = find(i);
    if (!ids.has(r)) ids.set(r, ids.size);
    out.set(t.id, ids.get(r)!);
  });
  return out;
}

/** Ids of all tables in the same touching group as `tableId`. */
export function tablesInGroupOf(room: Room, tableId: string): string[] {
  const groups = tableGroups(room);
  const g = groups.get(tableId);
  if (g === undefined) return [tableId];
  return [...groups.entries()].filter(([, v]) => v === g).map(([k]) => k);
}

export function neighborPairs(seats: Seat[], maxDistance: number): [number, number][] {
  const pairs: [number, number][] = [];
  for (let i = 0; i < seats.length; i++) {
    for (let j = i + 1; j < seats.length; j++) {
      if (dist(seats[i], seats[j]) <= maxDistance) pairs.push([i, j]);
    }
  }
  return pairs;
}

/** Distance from a point to the "front" of the room (teacher desk / board, else the top wall). */
export function frontDistanceFn(room: Room): (p: Vec) => number {
  const fronts = room.tables.filter((t) => t.role !== 'student').map(tablePolygon);
  if (fronts.length === 0) return (p) => Math.max(0, p.y);
  return (p) => Math.min(...fronts.map((poly) => pointPolygonDistance(p, poly)));
}

/** Ids of tables that overlap another table. */
export function overlappingTables(room: Room): Set<string> {
  const out = new Set<string>();
  const polys = room.tables.map(tablePolygon);
  for (let i = 0; i < room.tables.length; i++) {
    for (let j = i + 1; j < room.tables.length; j++) {
      const a = room.tables[i];
      const b = room.tables[j];
      const reach = Math.hypot(a.w, a.h) / 2 + Math.hypot(b.w, b.h) / 2;
      if (dist(a, b) > reach) continue;
      if (polygonsOverlap(polys[i], polys[j], 1)) {
        out.add(a.id);
        out.add(b.id);
      }
    }
  }
  return out;
}

/** Reading-order numbers for student tables: rows from the top of the plan, then left to right. */
export function tableNumbers(room: Room): Map<string, number> {
  const tables = room.tables.filter((t) => t.role === 'student' && seatCount(t) > 0).sort((a, b) => a.y - b.y);
  const rows: Table[][] = [];
  for (const t of tables) {
    const row = rows[rows.length - 1];
    if (row && t.y - row[0].y < 45) row.push(t);
    else rows.push([t]);
  }
  const ordered = rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
  return new Map(ordered.map((t, i) => [t.id, i + 1]));
}
