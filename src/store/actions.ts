import type { Draft } from 'immer';
import type { ClassGroup, Plan, Project, RelationType, Room, Student, Table } from '../types';
import { useStore, fixSelectionRefs } from './store';
import { uid } from '../lib/ids';
import { makeRoom, tableFromDef, type FurnitureDef, type RoomPreset } from '../lib/templates';
import { normalizeAngle, rotateAround, roomSeats, type Vec } from '../lib/geometry';

const S = () => useStore.getState();

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export function currentRoom(p: Project = S().project, roomId = S().roomId): Room {
  return p.rooms.find((r) => r.id === roomId) ?? p.rooms[0];
}

export function currentClass(p: Project = S().project, classId = S().classId): ClassGroup | undefined {
  return p.classes.find((c) => c.id === classId);
}

export function findPlan(p: Project, classId: string, roomId: string): Plan | undefined {
  return p.plans.find((pl) => pl.classId === classId && pl.roomId === roomId);
}

function draftRoom(d: Draft<Project>, roomId: string) {
  return d.rooms.find((r) => r.id === roomId);
}

function ensurePlan(d: Draft<Project>, classId: string, roomId: string): Draft<Plan> {
  let plan = d.plans.find((pl) => pl.classId === classId && pl.roomId === roomId);
  if (!plan) {
    plan = { id: uid('p'), classId, roomId, seats: {}, locked: [] };
    d.plans.push(plan);
    plan = d.plans[d.plans.length - 1];
  }
  return plan;
}

/** Seat assignments restricted to seats and students that still exist. */
export function validAssignments(p: Project, classId: string, roomId: string): Record<string, string> {
  const plan = findPlan(p, classId, roomId);
  if (!plan) return {};
  const room = p.rooms.find((r) => r.id === roomId);
  const cls = p.classes.find((c) => c.id === classId);
  if (!room || !cls) return {};
  const seatIds = new Set(roomSeats(room).map((s) => s.id));
  const studentIds = new Set(cls.students.map((s) => s.id));
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const [seat, student] of Object.entries(plan.seats)) {
    if (seatIds.has(seat) && studentIds.has(student) && !used.has(student)) {
      out[seat] = student;
      used.add(student);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rooms & tables
// ---------------------------------------------------------------------------

export function addRoom(name: string, preset: RoomPreset) {
  const room = makeRoom(name, preset);
  S().update((d) => {
    d.rooms.push(room);
  });
  useStore.setState({ roomId: room.id, selection: [] });
}

export function duplicateRoom(roomId: string) {
  const src = S().project.rooms.find((r) => r.id === roomId);
  if (!src) return;
  const copy: Room = {
    ...structuredClone(src),
    id: uid('r'),
    name: `${src.name} copy`,
    tables: src.tables.map((t) => ({ ...structuredClone(t), id: uid('t') })),
  };
  S().update((d) => {
    d.rooms.push(copy);
  });
  useStore.setState({ roomId: copy.id, selection: [] });
}

export function deleteRoom(roomId: string) {
  if (S().project.rooms.length <= 1) {
    S().toast('A project needs at least one room.', 'error');
    return;
  }
  S().update((d) => {
    d.rooms = d.rooms.filter((r) => r.id !== roomId);
    d.plans = d.plans.filter((p) => p.roomId !== roomId);
  });
  fixSelectionRefs();
}

export function updateRoom(roomId: string, patch: Partial<Pick<Room, 'name' | 'width' | 'height'>>) {
  S().update((d) => {
    const r = draftRoom(d, roomId);
    if (r) Object.assign(r, patch);
  });
}

export function addTable(def: FurnitureDef, at: Vec): Table {
  const t = tableFromDef(def, Math.round(at.x), Math.round(at.y));
  const roomId = S().roomId;
  S().update((d) => {
    draftRoom(d, roomId)?.tables.push(t);
  });
  useStore.setState({ selection: [t.id] });
  return t;
}

export function updateTable(tableId: string, patch: Partial<Table>) {
  const roomId = S().roomId;
  S().update((d) => {
    const t = draftRoom(d, roomId)?.tables.find((x) => x.id === tableId);
    if (t) Object.assign(t, patch);
  });
}

export function deleteTables(ids: string[]) {
  if (!ids.length) return;
  const roomId = S().roomId;
  const set = new Set(ids);
  S().update((d) => {
    const r = draftRoom(d, roomId);
    if (r) r.tables = r.tables.filter((t) => !set.has(t.id));
  });
  useStore.setState({ selection: [] });
}

export function duplicateTables(ids: string[]) {
  if (!ids.length) return;
  const room = currentRoom();
  const copies = room.tables
    .filter((t) => ids.includes(t.id))
    .map((t) => ({ ...structuredClone(t), id: uid('t'), x: t.x + 30, y: t.y + 30 }));
  S().update((d) => {
    draftRoom(d, room.id)?.tables.push(...copies);
  });
  useStore.setState({ selection: copies.map((c) => c.id) });
}

/** Rotate the given tables by `deg` around their common centre (or their own centre if alone). */
export function rotateTables(ids: string[], deg: number) {
  if (!ids.length) return;
  const room = currentRoom();
  const tables = room.tables.filter((t) => ids.includes(t.id));
  const center =
    tables.length === 1
      ? { x: tables[0].x, y: tables[0].y }
      : {
          x: tables.reduce((s, t) => s + t.x, 0) / tables.length,
          y: tables.reduce((s, t) => s + t.y, 0) / tables.length,
        };
  S().update((d) => {
    const r = draftRoom(d, room.id);
    if (!r) return;
    for (const t of r.tables) {
      if (!ids.includes(t.id)) continue;
      const p = rotateAround(t, center, deg);
      t.x = Math.round(p.x * 100) / 100;
      t.y = Math.round(p.y * 100) / 100;
      t.rotation = normalizeAngle(t.rotation + deg);
    }
  });
}

export function nudgeTables(ids: string[], dx: number, dy: number) {
  const roomId = S().roomId;
  S().update((d) => {
    for (const t of draftRoom(d, roomId)?.tables ?? []) {
      if (ids.includes(t.id)) {
        t.x += dx;
        t.y += dy;
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Classes & students
// ---------------------------------------------------------------------------

export function addClass(name: string): string {
  const cls: ClassGroup = { id: uid('c'), name, students: [], relations: [] };
  S().update((d) => {
    d.classes.push(cls);
  });
  useStore.setState({ classId: cls.id });
  return cls.id;
}

export function renameClass(classId: string, name: string) {
  S().update((d) => {
    const c = d.classes.find((x) => x.id === classId);
    if (c) c.name = name;
  });
}

export function deleteClass(classId: string) {
  S().update((d) => {
    d.classes = d.classes.filter((c) => c.id !== classId);
    d.plans = d.plans.filter((p) => p.classId !== classId);
  });
  fixSelectionRefs();
}

export function addStudent(classId: string, partial: Partial<Student> = {}): string {
  const st: Student = { id: uid('s'), firstName: 'New', lastName: 'Student', disruption: 0, academic: 3, ...partial };
  S().update((d) => {
    d.classes.find((c) => c.id === classId)?.students.push(st);
  });
  return st.id;
}

export function updateStudent(classId: string, studentId: string, patch: Partial<Student>) {
  S().update((d) => {
    const st = d.classes.find((c) => c.id === classId)?.students.find((s) => s.id === studentId);
    if (st) Object.assign(st, patch);
  });
}

export function deleteStudents(classId: string, ids: string[]) {
  const set = new Set(ids);
  S().update((d) => {
    const c = d.classes.find((x) => x.id === classId);
    if (!c) return;
    c.students = c.students.filter((s) => !set.has(s.id));
    c.relations = c.relations.filter((r) => !set.has(r.a) && !set.has(r.b));
    for (const p of d.plans) {
      if (p.classId !== classId) continue;
      for (const [seat, sid] of Object.entries(p.seats)) if (set.has(sid)) delete p.seats[seat];
      p.locked = p.locked.filter((x) => !set.has(x));
    }
  });
}

/** Set (or clear with `null`) the relation between two students. Relations are symmetric. */
export function setRelation(classId: string, a: string, b: string, type: RelationType | null) {
  if (a === b) return;
  S().update((d) => {
    const c = d.classes.find((x) => x.id === classId);
    if (!c) return;
    c.relations = c.relations.filter((r) => !((r.a === a && r.b === b) || (r.a === b && r.b === a)));
    if (type) c.relations.push({ a, b, type });
  });
}

export function relationBetween(cls: ClassGroup, a: string, b: string): RelationType | null {
  const r = cls.relations.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  return r ? r.type : null;
}

/** Merge imported classes into the project (classes with the same name are replaced or merged). */
export function importClasses(classes: ClassGroup[], strategy: 'merge' | 'replace' | 'new') {
  S().update((d) => {
    for (const incoming of classes) {
      const existing = d.classes.find((c) => c.name.trim().toLowerCase() === incoming.name.trim().toLowerCase());
      if (!existing || strategy === 'new') {
        let name = incoming.name;
        if (existing) {
          let n = 2;
          while (d.classes.some((c) => c.name === `${incoming.name} (${n})`)) n++;
          name = `${incoming.name} (${n})`;
        }
        d.classes.push({ ...incoming, name });
        continue;
      }
      if (strategy === 'replace') {
        const keepIds = new Map(existing.students.map((s) => [fullName(s).toLowerCase(), s.id]));
        // Reuse ids for students with the same name so existing seating plans keep working.
        const idMap = new Map<string, string>();
        const students = incoming.students.map((s) => {
          const id = keepIds.get(fullName(s).toLowerCase()) ?? s.id;
          idMap.set(s.id, id);
          return { ...s, id };
        });
        existing.students = students;
        existing.relations = incoming.relations.map((r) => ({ ...r, a: idMap.get(r.a)!, b: idMap.get(r.b)! }));
        const valid = new Set(students.map((s) => s.id));
        for (const p of d.plans) {
          if (p.classId !== existing.id) continue;
          for (const [seat, sid] of Object.entries(p.seats)) if (!valid.has(sid)) delete p.seats[seat];
          p.locked = p.locked.filter((x) => valid.has(x));
        }
      } else {
        // merge: update matching students, add new ones, add relations.
        const byName = new Map(existing.students.map((s) => [fullName(s).toLowerCase(), s]));
        const idMap = new Map<string, string>();
        for (const s of incoming.students) {
          const match = byName.get(fullName(s).toLowerCase());
          if (match) {
            match.disruption = s.disruption;
            match.academic = s.academic;
            if (s.notes) match.notes = s.notes;
            idMap.set(s.id, match.id);
          } else {
            existing.students.push(s);
            idMap.set(s.id, s.id);
          }
        }
        for (const r of incoming.relations) {
          const a = idMap.get(r.a)!;
          const b = idMap.get(r.b)!;
          existing.relations = existing.relations.filter(
            (x) => !((x.a === a && x.b === b) || (x.a === b && x.b === a)),
          );
          existing.relations.push({ a, b, type: r.type });
        }
      }
    }
  });
  if (!S().classId) fixSelectionRefs();
}

export const fullName = (s: Pick<Student, 'firstName' | 'lastName'>) => `${s.firstName} ${s.lastName}`.trim();

// ---------------------------------------------------------------------------
// Seating
// ---------------------------------------------------------------------------

/** Move a student to a seat (or to the bench with seatId = null). Swaps when the seat is taken. */
export function placeStudent(classId: string, roomId: string, studentId: string, seatId: string | null) {
  S().update((d) => {
    const plan = ensurePlan(d, classId, roomId);
    const fromSeat = Object.keys(plan.seats).find((k) => plan.seats[k] === studentId) ?? null;
    if (fromSeat === seatId) return;
    if (seatId === null) {
      if (fromSeat) delete plan.seats[fromSeat];
      return;
    }
    const occupant = plan.seats[seatId];
    if (fromSeat) delete plan.seats[fromSeat];
    plan.seats[seatId] = studentId;
    if (occupant && occupant !== studentId) {
      if (fromSeat) plan.seats[fromSeat] = occupant;
    }
  });
}

export function toggleLock(classId: string, roomId: string, studentId: string) {
  S().update((d) => {
    const plan = ensurePlan(d, classId, roomId);
    if (plan.locked.includes(studentId)) plan.locked = plan.locked.filter((x) => x !== studentId);
    else plan.locked.push(studentId);
  });
}

export function clearSeating(classId: string, roomId: string, keepLocked = true) {
  S().update((d) => {
    const plan = ensurePlan(d, classId, roomId);
    const locked = new Set(keepLocked ? plan.locked : []);
    for (const [seat, sid] of Object.entries(plan.seats)) if (!locked.has(sid)) delete plan.seats[seat];
    if (!keepLocked) plan.locked = [];
  });
}

export function applyAssignments(classId: string, roomId: string, seats: Record<string, string>) {
  S().update((d) => {
    const plan = ensurePlan(d, classId, roomId);
    plan.seats = { ...seats };
  });
}

/** Settings changes are not recorded as separate undo steps. */
export function setAutoSortSettings(patch: Partial<Project['autoSort']>) {
  S().updateTransient((d) => {
    Object.assign(d.autoSort, patch);
  });
}
