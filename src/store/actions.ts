import type { Draft } from 'immer';
import type { ClassGroup, GroupPlan, GroupSetup, Plan, Project, RelationType, Room, Student, Table } from '../types';
import { useStore, fixSelectionRefs } from './store';
import { uid } from '../lib/ids';
import { makeRoom, tableFromDef, type FurnitureDef, type RoomPreset } from '../lib/templates';
import { DEFAULT_GROUP_SETUP } from '../lib/groups';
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
    d.groupPlans = d.groupPlans.filter((p) => p.classId !== classId);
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
    for (const gp of d.groupPlans) {
      if (gp.classId !== classId) continue;
      for (const g of gp.groups) g.members = g.members.filter((m) => !set.has(m));
      gp.locked = gp.locked.filter((x) => !set.has(x));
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
        for (const gp of d.groupPlans) {
          if (gp.classId !== existing.id) continue;
          for (const g of gp.groups) g.members = g.members.filter((m) => valid.has(m));
          gp.locked = gp.locked.filter((x) => valid.has(x));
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

// ---------------------------------------------------------------------------
// Groups (no room: lists of students)
// ---------------------------------------------------------------------------

export function findGroupPlan(p: Project, classId: string): GroupPlan | undefined {
  return p.groupPlans.find((g) => g.classId === classId);
}

function ensureGroupPlan(d: Draft<Project>, classId: string): Draft<GroupPlan> {
  let gp = d.groupPlans.find((g) => g.classId === classId);
  if (!gp) {
    d.groupPlans.push({ id: uid('gp'), classId, groups: [], locked: [], setup: { ...DEFAULT_GROUP_SETUP } });
    gp = d.groupPlans[d.groupPlans.length - 1];
  }
  return gp;
}

function nextGroupName(gp: Draft<GroupPlan>): string {
  let n = gp.groups.length + 1;
  while (gp.groups.some((g) => g.name === `Group ${n}`)) n++;
  return `Group ${n}`;
}

/** Replace all groups with empty groups of the given sizes. */
export function createGroups(classId: string, sizes: number[]) {
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    gp.groups = sizes.map((capacity, i) => ({ id: uid('g'), name: `Group ${i + 1}`, capacity, members: [] }));
    gp.locked = [];
  });
}

export function addGroup(classId: string, capacity = 4) {
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    gp.groups.push({ id: uid('g'), name: nextGroupName(gp), capacity, members: [] });
  });
}

/** Rename or resize a group. Students beyond a smaller size go back to the list. */
export function updateGroup(classId: string, groupId: string, patch: { name?: string; capacity?: number }) {
  S().update((d) => {
    const g = ensureGroupPlan(d, classId).groups.find((x) => x.id === groupId);
    if (!g) return;
    if (patch.name !== undefined) g.name = patch.name;
    if (patch.capacity !== undefined) {
      g.capacity = Math.max(1, Math.min(40, patch.capacity));
      if (g.members.length > g.capacity) g.members = g.members.slice(0, g.capacity);
    }
  });
}

export function deleteGroup(classId: string, groupId: string) {
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    gp.groups = gp.groups.filter((g) => g.id !== groupId);
  });
}

/**
 * Put a student in a group (or back in the list with groupId = null). Dropping onto another
 * student (`swapWith`) swaps them. Returns false if the group is full.
 */
export function moveToGroup(classId: string, studentId: string, groupId: string | null, swapWith?: string): boolean {
  const gp0 = findGroupPlan(S().project, classId);
  const target = gp0?.groups.find((g) => g.id === groupId);
  const from = gp0?.groups.find((g) => g.members.includes(studentId));
  if (target && !swapWith && from?.id !== target.id && target.members.length >= target.capacity) return false;
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    const src = gp.groups.find((g) => g.members.includes(studentId));
    const dst = gp.groups.find((g) => g.id === groupId);
    if (swapWith && dst && dst.members.includes(swapWith)) {
      if (src === dst) return;
      const i = dst.members.indexOf(swapWith);
      dst.members[i] = studentId;
      if (src) src.members[src.members.indexOf(studentId)] = swapWith;
      return;
    }
    if (src === dst) return;
    if (src) src.members = src.members.filter((m) => m !== studentId);
    if (dst) dst.members.push(studentId);
  });
  return true;
}

export function toggleGroupLock(classId: string, studentId: string) {
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    if (gp.locked.includes(studentId)) gp.locked = gp.locked.filter((x) => x !== studentId);
    else gp.locked.push(studentId);
  });
}

/** Empty every group (locked students stay). */
export function clearGroups(classId: string) {
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    const locked = new Set(gp.locked);
    for (const g of gp.groups) g.members = g.members.filter((m) => locked.has(m));
  });
}

export function applyGroupMembers(classId: string, members: Record<string, string[]>) {
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    for (const g of gp.groups) if (members[g.id]) g.members = [...members[g.id]];
  });
}

/** Setup inputs are remembered per class but are not undo steps. */
export function setGroupSetup(classId: string, patch: Partial<GroupSetup>) {
  S().updateTransient((d) => {
    const gp = ensureGroupPlan(d, classId);
    gp.setup = { ...gp.setup, ...patch };
  });
}

/**
 * Swap the positions of two groups. Groups still called "Group N" are renumbered by
 * position, so swapping Group 1 and Group 3 swaps which students are Group 1 and Group 3.
 */
export function swapGroups(classId: string, aId: string, bId: string) {
  if (aId === bId) return;
  S().update((d) => {
    const gp = ensureGroupPlan(d, classId);
    const i = gp.groups.findIndex((g) => g.id === aId);
    const j = gp.groups.findIndex((g) => g.id === bId);
    if (i < 0 || j < 0) return;
    const a = gp.groups[i];
    gp.groups[i] = gp.groups[j];
    gp.groups[j] = a;
    const isDefault = (name: string) => /^Group \d+$/.test(name);
    gp.groups.forEach((g, k) => {
      if (isDefault(g.name)) g.name = `Group ${k + 1}`;
    });
  });
}

/** Replace the class's seating plan in a room (used to seat groups at tables). */
export function replaceSeating(classId: string, roomId: string, seats: Record<string, string>) {
  S().update((d) => {
    const plan = ensurePlan(d, classId, roomId);
    plan.seats = { ...seats };
    plan.locked = [];
  });
}
