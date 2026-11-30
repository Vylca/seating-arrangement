import { create } from 'zustand';
import { BUILT_IN_FURNITURE, type FurnitureDef } from '../lib/templates';

// The user's own table types. Stored with the app (not in project files) so they are
// available in every project and survive updates.

const KEY = 'seating-planner:furniture:v1';

function load(): FurnitureDef[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as FurnitureDef[];
    return Array.isArray(list) ? list.filter((d) => d && d.key && d.name).map((d) => ({ ...d, section: 'custom', role: 'student' })) : [];
  } catch {
    return [];
  }
}

function save(list: FurnitureDef[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

interface LibraryState {
  custom: FurnitureDef[];
  upsert: (def: FurnitureDef) => void;
  remove: (key: string) => void;
}

export const useLibrary = create<LibraryState>((set, get) => ({
  custom: typeof localStorage === 'undefined' ? [] : load(),
  upsert: (def) => {
    const clean: FurnitureDef = { ...def, section: 'custom', role: 'student' };
    const list = get().custom.some((d) => d.key === def.key)
      ? get().custom.map((d) => (d.key === def.key ? clean : d))
      : [...get().custom, clean];
    save(list);
    set({ custom: list });
  },
  remove: (key) => {
    const list = get().custom.filter((d) => d.key !== key);
    save(list);
    set({ custom: list });
  },
}));

export function findFurniture(key: string): FurnitureDef | undefined {
  return BUILT_IN_FURNITURE.find((d) => d.key === key) ?? useLibrary.getState().custom.find((d) => d.key === key);
}
