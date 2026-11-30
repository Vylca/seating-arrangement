import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type { ColorBy, Mode, Project } from '../types';
import { DEFAULT_AUTOSORT, makeProject, type FurnitureDef } from '../lib/templates';
import { DEFAULT_GROUP_SETUP } from '../lib/groups';

const HISTORY_LIMIT = 150;
const AUTOSAVE_KEY = 'seating-planner:autosave:v1';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

export interface AppState {
  project: Project;
  past: Project[];
  future: Project[];
  /** Project reference at last save/open; dirty when it differs from `project`. */
  savedProject: Project | null;
  filePath: string | null;
  gestureBase: Project | null;

  mode: Mode;
  roomId: string;
  classId: string | null;
  /** Selected table ids (layout mode). */
  selection: string[];

  colorBy: ColorBy;
  showRelations: boolean;
  showNeighbors: boolean;
  gridSnap: boolean;
  edgeSnap: boolean;
  autoSortOpen: boolean;
  helpOpen: boolean;
  importOpen: { name: string; text: string } | null;
  toasts: Toast[];
  zoom: number;
  /** Table designer dialog (create or edit a custom table type). */
  designer: { def: FurnitureDef; isNew: boolean } | null;
  confirmState: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null;

  update: (recipe: (draft: Draft<Project>) => void) => void;
  beginGesture: () => void;
  updateTransient: (recipe: (draft: Draft<Project>) => void) => void;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;
  loadProject: (project: Project, filePath: string | null, dirty?: boolean) => void;
  markSaved: (filePath: string) => void;

  set: (partial: Partial<AppState>) => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

let toastId = 0;

const initial = makeProject();

export const useStore = create<AppState>((set, get) => ({
  project: initial,
  past: [],
  future: [],
  savedProject: initial,
  filePath: null,
  gestureBase: null,

  mode: 'layout',
  roomId: initial.rooms[0].id,
  classId: null,
  selection: [],

  colorBy: 'none',
  showRelations: true,
  showNeighbors: false,
  gridSnap: true,
  edgeSnap: true,
  autoSortOpen: false,
  helpOpen: false,
  importOpen: null,
  toasts: [],
  zoom: 1,
  designer: null,
  confirmState: null,

  update: (recipe) => {
    const { project, past, gestureBase } = get();
    const next = produce(project, recipe);
    if (next === project) return;
    if (gestureBase) {
      // Inside a gesture: history is recorded once when the gesture ends.
      set({ project: next });
      return;
    }
    set({ project: next, past: [...past, project].slice(-HISTORY_LIMIT), future: [] });
  },

  beginGesture: () => {
    if (!get().gestureBase) set({ gestureBase: get().project });
  },

  updateTransient: (recipe) => {
    const next = produce(get().project, recipe);
    if (next !== get().project) set({ project: next });
  },

  endGesture: () => {
    const { gestureBase, project, past } = get();
    if (!gestureBase) return;
    if (gestureBase === project) {
      set({ gestureBase: null });
      return;
    }
    set({ gestureBase: null, past: [...past, gestureBase].slice(-HISTORY_LIMIT), future: [] });
  },

  undo: () => {
    const { past, project, future } = get();
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future] });
    fixSelectionRefs();
  },

  redo: () => {
    const { past, project, future } = get();
    if (future.length === 0) return;
    const next = future[0];
    set({ project: next, past: [...past, project], future: future.slice(1) });
    fixSelectionRefs();
  },

  loadProject: (raw, filePath, dirty = false) => {
    const project = normalizeProject(raw);
    set({
      project,
      past: [],
      future: [],
      savedProject: dirty ? null : project,
      filePath,
      gestureBase: null,
      roomId: project.rooms[0].id,
      classId: project.classes[0]?.id ?? null,
      selection: [],
    });
  },

  markSaved: (filePath) => set({ savedProject: get().project, filePath }),

  set: (partial) => set(partial),

  confirm: (opts) =>
    new Promise<boolean>((resolve) => {
      set({
        confirmState: {
          ...opts,
          resolve: (ok) => {
            set({ confirmState: null });
            resolve(ok);
          },
        },
      });
    }),

  toast: (text, kind = 'info') => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === 'error' ? 6000 : 3200);
  },
}));

/** Keep current room/class/selection valid after undo, redo or deletions. */
export function fixSelectionRefs() {
  const s = useStore.getState();
  const { project } = s;
  const patch: Partial<AppState> = {};
  if (!project.rooms.some((r) => r.id === s.roomId)) patch.roomId = project.rooms[0].id;
  if (s.classId && !project.classes.some((c) => c.id === s.classId)) patch.classId = project.classes[0]?.id ?? null;
  if (!s.classId && project.classes[0]) patch.classId = project.classes[0].id;
  const room = project.rooms.find((r) => r.id === (patch.roomId ?? s.roomId));
  const ids = new Set(room?.tables.map((t) => t.id));
  const sel = s.selection.filter((id) => ids.has(id));
  if (sel.length !== s.selection.length) patch.selection = sel;
  if (Object.keys(patch).length) useStore.setState(patch);
}

export const isDirty = (s: AppState) => s.savedProject !== s.project;

/** Fill in defaults so older or hand-edited files load safely. */
export function normalizeProject(raw: unknown): Project {
  const p = (raw ?? {}) as Partial<Project>;
  if (!Array.isArray(p.rooms)) throw new Error('This file is not a Seating Planner project.');
  const base = makeProject();
  const rooms = p.rooms.length
    ? p.rooms.map((r) => ({
        id: String(r.id),
        name: String(r.name ?? 'Room'),
        width: Number(r.width) || 900,
        height: Number(r.height) || 750,
        tables: (r.tables ?? []).map((t) => ({
          id: String(t.id),
          shape: t.shape === 'round' ? ('round' as const) : ('rect' as const),
          role: t.role === 'teacher' || t.role === 'board' ? t.role : ('student' as const),
          x: Number(t.x) || 0,
          y: Number(t.y) || 0,
          w: Number(t.w) || 100,
          h: Number(t.h) || 50,
          rotation: Number(t.rotation) || 0,
          seats: {
            top: Number(t.seats?.top) || 0,
            bottom: Number(t.seats?.bottom) || 0,
            left: Number(t.seats?.left) || 0,
            right: Number(t.seats?.right) || 0,
          },
          roundSeats: Number(t.roundSeats) || 0,
          label: t.label,
        })),
      }))
    : base.rooms;
  return {
    version: 1,
    name: String(p.name ?? 'Untitled'),
    rooms,
    classes: (p.classes ?? []).map((c) => ({
      id: String(c.id),
      name: String(c.name ?? 'Class'),
      students: (c.students ?? []).map((s) => ({
        id: String(s.id),
        firstName: String(s.firstName ?? ''),
        lastName: String(s.lastName ?? ''),
        disruption: clampNum(s.disruption, 0, 5, 0),
        academic: clampNum(s.academic, 1, 5, 3),
        notes: s.notes ? String(s.notes) : undefined,
      })),
      relations: (c.relations ?? []).filter((r) => r && r.a && r.b && r.a !== r.b),
    })),
    plans: (p.plans ?? []).map((pl) => ({
      id: String(pl.id),
      classId: String(pl.classId),
      roomId: String(pl.roomId),
      seats: { ...(pl.seats ?? {}) },
      locked: [...(pl.locked ?? [])],
    })),
    groupPlans: (p.groupPlans ?? []).map((gp) => ({
      id: String(gp.id),
      classId: String(gp.classId),
      groups: (gp.groups ?? []).map((g, i) => ({
        id: String(g.id),
        name: String(g.name ?? `Group ${i + 1}`),
        capacity: Math.max(1, Number(g.capacity) || 4),
        members: (g.members ?? []).map(String),
      })),
      locked: [...(gp.locked ?? [])],
      setup: { ...DEFAULT_GROUP_SETUP, ...(gp.setup ?? {}) },
    })),
    autoSort: { ...DEFAULT_AUTOSORT, ...(p.autoSort ?? {}) },
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// ---------------------------------------------------------------------------
// Autosave (crash/close recovery). Saved files remain the source of truth.
// ---------------------------------------------------------------------------

export function restoreAutosave(): boolean {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw) as { project: Project; filePath: string | null; dirty: boolean };
    useStore.getState().loadProject(data.project, data.filePath, data.dirty);
    return true;
  } catch {
    return false;
  }
}

let autosaveTimer: ReturnType<typeof setTimeout> | undefined;
export function startAutosave() {
  useStore.subscribe((s, prev) => {
    if (s.project === prev.project && s.savedProject === prev.savedProject && s.filePath === prev.filePath) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      const st = useStore.getState();
      try {
        localStorage.setItem(
          AUTOSAVE_KEY,
          JSON.stringify({ project: st.project, filePath: st.filePath, dirty: isDirty(st) }),
        );
      } catch {
        /* storage full or unavailable */
      }
    }, 600);
  });
}
