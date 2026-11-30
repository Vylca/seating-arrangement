import type { Room, Table } from '../types';
import { add, dist, dot, len, mul, norm, sub, tableEdges, wallEdges, type Edge, type Vec } from './geometry';

export interface SnapGuide {
  a: Vec;
  b: Vec;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

interface Shape {
  round: boolean;
  c: Vec;
  r: number;
  edges: Edge[];
  reach: number;
}

interface Candidate {
  kind: 'normal' | 'align';
  /** Translation to apply to the moving tables. */
  corr: Vec;
  /** Unit axis of the correction (used to combine two perpendicular snaps). */
  axis: Vec;
  guide: SnapGuide;
}

const ANTIPARALLEL = -Math.cos((1.5 * Math.PI) / 180);

function shapeOf(t: Table, offset: Vec = { x: 0, y: 0 }): Shape {
  const moved = { ...t, x: t.x + offset.x, y: t.y + offset.y };
  return {
    round: t.shape === 'round',
    c: { x: moved.x, y: moved.y },
    r: t.w / 2,
    edges: tableEdges(moved),
    reach: Math.hypot(t.w, t.h) / 2,
  };
}

function interval(e: Edge, t: Vec): [number, number] {
  const u0 = dot(e.a, t);
  const u1 = dot(e.b, t);
  return u0 < u1 ? [u0, u1] : [u1, u0];
}

/** Snap candidates between a moving rect edge and a stationary edge (table or wall). */
function edgeEdge(e1: Edge, e2: Edge, thr: number, out: Candidate[], alignWithEnds: boolean) {
  if (dot(e1.n, e2.n) > ANTIPARALLEL) return;
  const gap = dot(sub(e1.a, e2.a), e2.n);
  if (Math.abs(gap) > thr) return;
  const t = norm(sub(e2.b, e2.a));
  const [a0, a1] = interval(e1, t);
  const [b0, b1] = interval(e2, t);
  const overlap = Math.min(a1, b1) - Math.max(a0, b0);
  if (overlap < -thr * 0.5) return;
  const normalCorr = mul(e2.n, -gap);
  out.push({ kind: 'normal', corr: normalCorr, axis: e2.n, guide: { a: e2.a, b: e2.b } });
  // Tangential alignment (corners / centres), expressed relative to the post-normal position.
  const shifts = [b0 - a0, b1 - a1, (b0 + b1) / 2 - (a0 + a1) / 2];
  if (!alignWithEnds) shifts.length = 0;
  for (const s of shifts) {
    if (Math.abs(s) > thr) continue;
    out.push({ kind: 'align', corr: add(normalCorr, mul(t, s)), axis: t, guide: { a: e2.a, b: e2.b } });
  }
}

function candidatesBetween(m: Shape, s: Shape, thr: number, out: Candidate[]) {
  if (dist(m.c, s.c) > m.reach + s.reach + thr * 2) return;
  if (!m.round && !s.round) {
    for (const e1 of m.edges) for (const e2 of s.edges) edgeEdge(e1, e2, thr, out, true);
    return;
  }
  if (m.round && s.round) {
    const v = sub(m.c, s.c);
    const d = len(v);
    if (d < 1e-6) return;
    const axis = mul(v, 1 / d);
    const gap = d - (m.r + s.r);
    if (Math.abs(gap) > thr) return;
    const p = add(s.c, mul(axis, s.r));
    const tan = { x: -axis.y, y: axis.x };
    out.push({ kind: 'normal', corr: mul(axis, -gap), axis, guide: { a: add(p, mul(tan, -20)), b: add(p, mul(tan, 20)) } });
    return;
  }
  if (m.round) {
    for (const e2 of s.edges) roundToEdge(m, e2, thr, out);
    return;
  }
  // Moving rect, stationary round: snap the rect's edge onto the circle.
  for (const e1 of m.edges) {
    const gap = dot(sub(s.c, e1.a), e1.n) - s.r;
    if (Math.abs(gap) > thr) continue;
    const t = norm(sub(e1.b, e1.a));
    const [a0, a1] = interval(e1, t);
    const u = dot(s.c, t);
    if (u < a0 || u > a1) continue;
    const p = sub(s.c, mul(e1.n, s.r));
    out.push({
      kind: 'normal',
      corr: mul(e1.n, gap),
      axis: e1.n,
      guide: { a: add(p, mul(t, -20)), b: add(p, mul(t, 20)) },
    });
  }
}

function roundToEdge(m: Shape, e2: Edge, thr: number, out: Candidate[]) {
  const gap = dot(sub(m.c, e2.a), e2.n) - m.r;
  if (Math.abs(gap) > thr) return;
  const t = norm(sub(e2.b, e2.a));
  const [b0, b1] = interval(e2, t);
  const u = dot(m.c, t);
  if (u < b0 - m.r * 0.25 || u > b1 + m.r * 0.25) return;
  const normalCorr = mul(e2.n, -gap);
  out.push({ kind: 'normal', corr: normalCorr, axis: e2.n, guide: { a: e2.a, b: e2.b } });
  const mid = (b0 + b1) / 2;
  if (Math.abs(mid - u) <= thr) {
    out.push({ kind: 'align', corr: add(normalCorr, mul(t, mid - u)), axis: t, guide: { a: e2.a, b: e2.b } });
  }
}

function collect(moving: Table[], stationary: Table[], room: Room, offset: Vec, thr: number): Candidate[] {
  const out: Candidate[] = [];
  const walls = wallEdges(room);
  const still = stationary.map((t) => shapeOf(t));
  for (const t of moving) {
    const m = shapeOf(t, offset);
    for (const s of still) candidatesBetween(m, s, thr, out);
    if (m.round) {
      for (const w of walls) roundToEdge(m, w, thr, out);
    } else {
      for (const e1 of m.edges) for (const w of walls) edgeEdge(e1, w, thr, out, true);
    }
  }
  return out;
}

/**
 * Edge snapping for a set of moving tables that have been translated by `offset`.
 * Returns the extra translation to apply. Combines up to two perpendicular snaps so a
 * table can lock into a corner (e.g. flush against a neighbour and aligned with its end).
 */
export function computeSnap(
  moving: Table[],
  stationary: Table[],
  room: Room,
  offset: Vec,
  threshold: number,
): SnapResult {
  const first = collect(moving, stationary, room, offset, threshold);
  if (first.length === 0) return { dx: 0, dy: 0, guides: [] };

  // Primary snap: the pure normal correction with the smallest magnitude.
  let best: Candidate | null = null;
  for (const c of first) {
    if (c.kind !== 'normal') continue;
    if (!best || len(c.corr) < len(best.corr)) best = c;
  }
  if (!best) return { dx: 0, dy: 0, guides: [] };

  const afterFirst = add(offset, best.corr);
  const perp = { x: -best.axis.y, y: best.axis.x };

  // Secondary snap along the perpendicular axis.
  const second = collect(moving, stationary, room, afterFirst, threshold);
  let bestSecond: { shift: number; guide: SnapGuide } | null = null;
  for (const c of second) {
    if (Math.abs(dot(c.axis, perp)) < 0.99) continue; // not perpendicular to the first snap
    const across = dot(c.corr, best.axis);
    if (Math.abs(across) > 0.01) continue; // would break the first snap
    const along = dot(c.corr, perp);
    if (!bestSecond || Math.abs(along) < Math.abs(bestSecond.shift)) bestSecond = { shift: along, guide: c.guide };
  }

  const total = add(best.corr, bestSecond ? mul(perp, bestSecond.shift) : { x: 0, y: 0 });
  const guides = [best.guide];
  if (bestSecond && !sameGuide(bestSecond.guide, best.guide)) guides.push(bestSecond.guide);
  return { dx: total.x, dy: total.y, guides };
}

function sameGuide(a: SnapGuide, b: SnapGuide) {
  return dist(a.a, b.a) < 0.01 && dist(a.b, b.b) < 0.01;
}

/** Snap a rotation to 15° steps or to the orientation of nearby tables. */
export function snapRotation(angle: number, otherAngles: number[], tolerance = 4): number {
  const candidates: number[] = [];
  for (let k = 0; k < 24; k++) candidates.push(k * 15);
  for (const o of otherAngles) for (let k = 0; k < 4; k++) candidates.push(o + k * 90);
  let best = angle;
  let bestDiff = tolerance;
  for (const c of candidates) {
    const diff = Math.abs(((angle - c + 540) % 360) - 180);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return ((best % 360) + 360) % 360;
}
