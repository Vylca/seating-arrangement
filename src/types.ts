// Core data model. All world coordinates are in centimetres.

export type TableShape = 'rect' | 'round';
/** student: has seats. teacher / board: landmarks used as the "front" of the room. */
export type TableRole = 'student' | 'teacher' | 'board';

export interface RectSeats {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Table {
  id: string;
  shape: TableShape;
  role: TableRole;
  /** Centre position. */
  x: number;
  y: number;
  /** Width along local X, depth along local Y. Round tables use w as diameter. */
  w: number;
  h: number;
  /** Degrees, clockwise. */
  rotation: number;
  /** Seat counts per side for rect tables. */
  seats: RectSeats;
  /** Seat count for round tables. */
  roundSeats: number;
  label?: string;
}

export interface Room {
  id: string;
  name: string;
  width: number;
  height: number;
  tables: Table[];
}

export interface Student {
  id: string;
  firstName: string;
  lastName: string;
  /** 0 (calm) .. 5 (very disruptive) */
  disruption: number;
  /** 1 (struggling) .. 5 (advanced) */
  academic: number;
  notes?: string;
}

export type RelationType = 'compatible' | 'incompatible';

export interface Relation {
  a: string;
  b: string;
  type: RelationType;
}

export interface ClassGroup {
  id: string;
  name: string;
  students: Student[];
  relations: Relation[];
}

/** A seating plan: one class placed in one room. */
export interface Plan {
  id: string;
  classId: string;
  roomId: string;
  /** seatId -> studentId */
  seats: Record<string, string>;
  /** Students pinned in their current seat (auto sort will not move them). */
  locked: string[];
}

/** A group in a grouping (groups mode: no room, just lists of students). */
export interface Group {
  id: string;
  name: string;
  /** How many students fit in the group. */
  capacity: number;
  members: string[];
}

/** How the "suggest groups" panel describes the groups available. */
export interface GroupSetup {
  source: 'uniform' | 'room';
  count: number;
  size: number;
  roomId?: string;
  ideal: number;
}

/** The groups for one class. */
export interface GroupPlan {
  id: string;
  classId: string;
  groups: Group[];
  /** Students pinned to their current group (auto sort will not move them). */
  locked: string[];
  setup: GroupSetup;
}

export type AcademicMode = 'off' | 'balanced' | 'mixed' | 'similar';
export type Effort = 'quick' | 'normal' | 'thorough';

export interface AutoSortSettings {
  /** Seats closer than this (cm) count as neighbours. */
  neighborDistance: number;
  incompatibleWeight: number;
  incompatibleHard: boolean;
  /** Also keep incompatible students off the same table group. */
  incompatibleSeparateGroups: boolean;
  compatibleWeight: number;
  disruptionSpreadWeight: number;
  disruptionFrontWeight: number;
  academicMode: AcademicMode;
  academicWeight: number;
  /** When there are spare seats, prefer seats near the front. */
  fillFrontWeight: number;
  /** When there are spare seats, avoid students sitting with no neighbour. */
  avoidIsolatedWeight: number;
  /** Prefer keeping students where they are. */
  stabilityWeight: number;
  effort: Effort;
  /** Start from a random arrangement instead of the current one. */
  startFresh: boolean;
}

export interface Project {
  version: 1;
  name: string;
  rooms: Room[];
  classes: ClassGroup[];
  plans: Plan[];
  groupPlans: GroupPlan[];
  autoSort: AutoSortSettings;
}

export type Mode = 'layout' | 'classes' | 'seating' | 'groups';

export type ColorBy = 'none' | 'disruption' | 'academic';
