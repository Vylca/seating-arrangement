import type { Student } from '../types';

const fullName = (s: Pick<Student, 'firstName' | 'lastName'>) => `${s.firstName} ${s.lastName}`.trim();

/** Lower-case without accents, for name matching. */
export const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Students matching a typed name: whole-name prefix first, then first/last name prefix, then anywhere. */
export function rankStudents(students: Student[], query: string): Student[] {
  const q = fold(query);
  const byName = (a: Student, b: Student) => a.firstName.localeCompare(b.firstName) || a.lastName.localeCompare(b.lastName);
  if (!q) return [...students].sort(byName);
  const rank = (st: Student) => {
    const full = fold(fullName(st));
    const reversed = fold(`${st.lastName} ${st.firstName}`);
    if (full.startsWith(q)) return 0;
    if (reversed.startsWith(q)) return 1;
    if (full.split(/[\s-]+/).some((w) => w.startsWith(q))) return 2;
    if (full.includes(q)) return 3;
    return -1;
  };
  return students
    .map((st) => ({ st, r: rank(st) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || byName(a.st, b.st))
    .map((x) => x.st);
}

