import type { ClassGroup, Relation, Student } from '../types';
import { uid } from './ids';

// ---------------------------------------------------------------------------
// Decoding & parsing
// ---------------------------------------------------------------------------

/** Decode file bytes: UTF-8 (with or without BOM), UTF-16 (Excel "Unicode text"), else Windows-1252. */
export function decodeBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export type Delimiter = ',' | ';' | '\t';

export function detectDelimiter(text: string): Delimiter {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  const candidates: Delimiter[] = ['\t', ';', ','];
  let best: Delimiter = ',';
  let bestScore = -1;
  for (const d of candidates) {
    const counts = lines.map((l) => countOutsideQuotes(l, d));
    if (!counts.length || counts[0] === 0) continue;
    // Prefer delimiters that appear consistently across lines.
    const consistent = counts.filter((c) => c === counts[0]).length;
    const score = consistent * 100 + counts[0];
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function countOutsideQuotes(line: string, d: string): number {
  let n = 0;
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === d && !q) n++;
  }
  return n;
}

/** RFC 4180 parser (quoted fields, escaped quotes, newlines inside quotes). */
export function parseCsv(text: string, delimiter: Delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

// ---------------------------------------------------------------------------
// Column mapping
// ---------------------------------------------------------------------------

export type FieldKey =
  | 'ignore'
  | 'class'
  | 'firstName'
  | 'lastName'
  | 'fullName'
  | 'disruption'
  | 'academic'
  | 'compatible'
  | 'incompatible'
  | 'notes'
  | 'id';

export const FIELD_LABELS: Record<FieldKey, string> = {
  ignore: '— Ignore —',
  class: 'Class',
  firstName: 'First name',
  lastName: 'Last name',
  fullName: 'Full name',
  disruption: 'Disruption level',
  academic: 'Academic level',
  compatible: 'Compatible with',
  incompatible: 'Incompatible with',
  notes: 'Notes',
  id: 'Student ID',
};

export const simplify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const ALIASES: [FieldKey, string[]][] = [
  ['incompatible', ['incompatible', 'incompatibilities', 'incompatiblewith', 'avoid', 'separate', 'separatefrom', 'notwith', 'keepapart', 'apart', 'conflict', 'conflicts', 'eviter', 'separer', 'incompatibilites', 'pasavec']],
  ['compatible', ['compatible', 'compatibilities', 'compatiblewith', 'friends', 'workswellwith', 'goodwith', 'sitwith', 'pairwith', 'with', 'affinite', 'affinites', 'avec', 'compatibilites']],
  ['disruption', ['disruption', 'disruptive', 'disruptionlevel', 'behaviour', 'behavior', 'behaviourlevel', 'behaviorlevel', 'conduct', 'comportement', 'perturbation', 'agitation', 'discipline', 'bavardage']],
  ['academic', ['academic', 'academiclevel', 'level', 'ability', 'attainment', 'grade', 'grades', 'achievement', 'score', 'niveau', 'niveauscolaire', 'resultats', 'moyenne']],
  ['firstName', ['firstname', 'first', 'givenname', 'forename', 'prenom', 'firstnames']],
  ['lastName', ['lastname', 'last', 'surname', 'familyname', 'nomdefamille', 'nom']],
  ['fullName', ['name', 'student', 'studentname', 'fullname', 'pupil', 'eleve', 'nomcomplet', 'nometprenom', 'nomprenom']],
  ['class', ['class', 'classname', 'classe', 'group', 'groupe', 'form', 'section', 'period', 'homeroom', 'division', 'cours', 'set']],
  ['notes', ['notes', 'note', 'comment', 'comments', 'remarque', 'remarques', 'observations']],
  ['id', ['id', 'studentid', 'number', 'matricule', 'ine', 'code']],
];

export function guessMapping(headers: string[]): FieldKey[] {
  const used = new Set<FieldKey>();
  const result: FieldKey[] = headers.map(() => 'ignore');
  // Pass 1: exact alias matches. Pass 2: substring matches.
  for (const pass of [0, 1]) {
    headers.forEach((h, i) => {
      if (result[i] !== 'ignore') return;
      const key = simplify(h);
      if (!key) return;
      for (const [field, aliases] of ALIASES) {
        if (used.has(field)) continue;
        const hit = pass === 0 ? aliases.includes(key) : aliases.some((a) => a.length >= 4 && key.includes(a));
        if (hit) {
          result[i] = field;
          used.add(field);
          return;
        }
      }
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const WORDS_DISRUPTION: [string[], number][] = [
  [['none', 'no', 'aucun', 'aucune', 'non', 'nul'], 0],
  [['verylow', 'tresfaible', 'trescalme'], 1],
  [['low', 'faible', 'calm', 'calme', 'bas', 'basse', 'peu'], 1],
  [['medium', 'moderate', 'average', 'moyen', 'moyenne', 'modere', 'some'], 3],
  [['veryhigh', 'treseleve', 'tresfort'], 5],
  [['high', 'eleve', 'elevee', 'fort', 'forte', 'haut', 'haute', 'disruptive', 'agite'], 4],
];

const WORDS_ACADEMIC: [string[], number][] = [
  [['verylow', 'tresfaible', 'struggling', 'endifficulte', 'difficulte'], 1],
  [['low', 'weak', 'faible', 'fragile', 'bas', 'basse', 'belowaverage'], 2],
  [['medium', 'average', 'moyen', 'moyenne', 'ok', 'satisfaisant'], 3],
  [['high', 'good', 'strong', 'bon', 'bonne', 'fort', 'forte', 'eleve', 'aboveaverage'], 4],
  [['veryhigh', 'excellent', 'tresbon', 'tresbonne', 'advanced', 'gifted', 'tresfort'], 5],
];

const LETTER_GRADES: Record<string, number> = { a: 5, b: 4, c: 3, d: 2, e: 1, f: 1 };

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Parse a disruption value onto the 0–5 scale. */
export function parseDisruption(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const num = Number(s.replace(',', '.').replace(/\/.*$/, ''));
  if (Number.isFinite(num)) {
    const scale = scaleOf(s, num);
    return round1(Math.min(5, Math.max(0, (num / scale) * 5)));
  }
  const key = simplify(s);
  for (const [words, v] of WORDS_DISRUPTION) if (words.includes(key)) return v;
  return null;
}

/** Parse an academic value onto the 1–5 scale. */
export function parseAcademic(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const num = Number(s.replace(',', '.').replace(/\/.*$/, ''));
  if (Number.isFinite(num)) {
    const scale = scaleOf(s, num);
    if (scale === 5) return round1(Math.min(5, Math.max(1, num)));
    return round1(Math.min(5, Math.max(1, 1 + (num / scale) * 4)));
  }
  const key = simplify(s);
  if (key.length <= 2 && LETTER_GRADES[key[0]] !== undefined) {
    let v = LETTER_GRADES[key[0]];
    if (s.includes('+')) v += 0.3;
    if (s.includes('-')) v -= 0.3;
    return round1(Math.min(5, Math.max(1, v)));
  }
  for (const [words, v] of WORDS_ACADEMIC) if (words.includes(key)) return v;
  return null;
}

/** Infer the scale from "x/20" notation or the magnitude of the number. */
function scaleOf(raw: string, num: number): number {
  const m = raw.match(/\/\s*(\d+(?:[.,]\d+)?)/);
  if (m) return Number(m[1].replace(',', '.')) || 5;
  if (num <= 5) return 5;
  if (num <= 10) return 10;
  if (num <= 20) return 20;
  return 100;
}

export function splitNameList(raw: string): string[] {
  return raw
    .split(/[|;,/\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Split "MARTIN Emma", "Martin, Emma" or "Emma Martin" into first/last. */
export function splitFullName(raw: string): { firstName: string; lastName: string } {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (s.includes(',')) {
    const [last, first] = s.split(',', 2).map((x) => x.trim());
    return { firstName: first ?? '', lastName: last ?? '' };
  }
  const tokens = s.split(' ');
  if (tokens.length === 1) return { firstName: tokens[0], lastName: '' };
  const isUpper = (t: string) => t.length > 1 && t === t.toUpperCase() && t !== t.toLowerCase();
  const upperCount = tokens.findIndex((t) => !isUpper(t));
  if (upperCount > 0) {
    return { lastName: tokens.slice(0, upperCount).join(' '), firstName: tokens.slice(upperCount).join(' ') };
  }
  return { firstName: tokens[0], lastName: tokens.slice(1).join(' ') };
}

// ---------------------------------------------------------------------------
// Building classes
// ---------------------------------------------------------------------------

export interface ImportResult {
  classes: ClassGroup[];
  warnings: string[];
  studentCount: number;
  relationCount: number;
}

interface PendingRelations {
  studentId: string;
  type: Relation['type'];
  tokens: string[];
}

export function buildClasses(
  rows: string[][],
  mapping: FieldKey[],
  defaultClassName: string,
  hasHeader = true,
): ImportResult {
  const warnings: string[] = [];
  const data = hasHeader ? rows.slice(1) : rows;
  const col = (field: FieldKey) => mapping.indexOf(field);
  const iClass = col('class');
  const iFirst = col('firstName');
  const iLast = col('lastName');
  const iFull = col('fullName');
  const iDis = col('disruption');
  const iAca = col('academic');
  const iComp = col('compatible');
  const iInc = col('incompatible');
  const iNotes = col('notes');
  const iId = col('id');

  const classes = new Map<string, ClassGroup>();
  const pending = new Map<string, PendingRelations[]>();
  const externalIds = new Map<string, Map<string, string>>();

  if (iFirst < 0 && iLast < 0 && iFull < 0) {
    return { classes: [], warnings: ['No name column is mapped.'], studentCount: 0, relationCount: 0 };
  }

  data.forEach((row, rIdx) => {
    const cell = (i: number) => (i >= 0 ? (row[i] ?? '').trim() : '');
    let firstName = cell(iFirst);
    let lastName = cell(iLast);
    if (!firstName && !lastName && iFull >= 0) ({ firstName, lastName } = splitFullName(cell(iFull)));
    if (!firstName && !lastName) return;
    const className = cell(iClass) || defaultClassName;
    let cls = classes.get(className);
    if (!cls) {
      cls = { id: uid('c'), name: className, students: [], relations: [] };
      classes.set(className, cls);
      pending.set(className, []);
      externalIds.set(className, new Map());
    }
    const line = rIdx + (hasHeader ? 2 : 1);
    const disRaw = cell(iDis);
    const acaRaw = cell(iAca);
    const disruption = parseDisruption(disRaw);
    const academic = parseAcademic(acaRaw);
    if (disRaw && disruption === null) warnings.push(`Line ${line}: could not read disruption "${disRaw}", using 0.`);
    if (acaRaw && academic === null) warnings.push(`Line ${line}: could not read academic level "${acaRaw}", using 3.`);
    const st: Student = {
      id: uid('s'),
      firstName,
      lastName,
      disruption: disruption ?? 0,
      academic: academic ?? 3,
      notes: cell(iNotes) || undefined,
    };
    cls.students.push(st);
    const ext = cell(iId);
    if (ext) externalIds.get(className)!.set(simplify(ext), st.id);
    const comp = splitNameList(cell(iComp));
    const inc = splitNameList(cell(iInc));
    if (comp.length) pending.get(className)!.push({ studentId: st.id, type: 'compatible', tokens: comp });
    if (inc.length) pending.get(className)!.push({ studentId: st.id, type: 'incompatible', tokens: inc });
  });

  let relationCount = 0;
  for (const [name, cls] of classes) {
    const resolve = makeResolver(cls.students, externalIds.get(name)!);
    const rel = new Map<string, Relation>();
    for (const p of pending.get(name)!) {
      for (const token of p.tokens) {
        const r = resolve(token);
        if (r.kind === 'none') {
          warnings.push(`${name}: "${token}" (listed for ${studentLabel(cls, p.studentId)}) does not match any student.`);
          continue;
        }
        if (r.kind === 'ambiguous') {
          warnings.push(`${name}: "${token}" matches several students — skipped.`);
          continue;
        }
        if (r.id === p.studentId) continue;
        const key = [p.studentId, r.id].sort().join('|');
        const existing = rel.get(key);
        if (existing && existing.type !== p.type) {
          warnings.push(
            `${name}: ${studentLabel(cls, p.studentId)} and ${studentLabel(cls, r.id)} are listed as both compatible and incompatible — kept incompatible.`,
          );
          existing.type = 'incompatible';
          continue;
        }
        if (!existing) rel.set(key, { a: p.studentId, b: r.id, type: p.type });
      }
    }
    cls.relations = [...rel.values()];
    relationCount += cls.relations.length;
  }

  const list = [...classes.values()];
  return {
    classes: list,
    warnings,
    studentCount: list.reduce((n, c) => n + c.students.length, 0),
    relationCount,
  };
}

function studentLabel(cls: ClassGroup, id: string) {
  const s = cls.students.find((x) => x.id === id);
  return s ? `${s.firstName} ${s.lastName}`.trim() : id;
}

type Resolution = { kind: 'ok'; id: string } | { kind: 'none' } | { kind: 'ambiguous' };

function makeResolver(students: Student[], ext: Map<string, string>) {
  const index = (fn: (s: Student) => string) => {
    const m = new Map<string, string[]>();
    for (const s of students) {
      const k = simplify(fn(s));
      if (!k) continue;
      m.set(k, [...(m.get(k) ?? []), s.id]);
    }
    return m;
  };
  const indices = [
    index((s) => `${s.firstName} ${s.lastName}`),
    index((s) => `${s.lastName} ${s.firstName}`),
    index((s) => `${s.firstName} ${s.lastName.slice(0, 1)}`),
    index((s) => `${s.lastName.slice(0, 1)} ${s.firstName}`),
    index((s) => s.firstName),
    index((s) => s.lastName),
  ];
  return (token: string): Resolution => {
    const k = simplify(token);
    if (!k) return { kind: 'none' };
    const byExt = ext.get(k);
    if (byExt) return { kind: 'ok', id: byExt };
    for (const idx of indices) {
      const hit = idx.get(k);
      if (!hit) continue;
      if (hit.length === 1) return { kind: 'ok', id: hit[0] };
      return { kind: 'ambiguous' };
    }
    return { kind: 'none' };
  };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export function toCsv(rows: (string | number)[][], delimiter = ','): string {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /["\n\r,;\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so Excel opens UTF-8 (accents) correctly.
  return '﻿' + rows.map((r) => r.map(esc).join(delimiter)).join('\r\n') + '\r\n';
}

export const CSV_TEMPLATE = toCsv([
  ['Class', 'First name', 'Last name', 'Disruption (0-5)', 'Academic (1-5)', 'Compatible with', 'Incompatible with', 'Notes'],
  ['5A', 'Emma', 'Martin', 1, 4, 'Lucas Bernard', 'Hugo Petit', ''],
  ['5A', 'Lucas', 'Bernard', 2, 3, 'Emma Martin', '', ''],
  ['5A', 'Hugo', 'Petit', 4, 2, '', 'Emma Martin | Léa Dubois', 'Needs to sit near the front'],
  ['5A', 'Léa', 'Dubois', 0, 5, '', 'Hugo Petit', ''],
  ['5B', 'Noah', 'Thomas', 3, 3, 'Chloé Robert', '', ''],
  ['5B', 'Chloé', 'Robert', 1, 4, 'Noah Thomas', '', ''],
]);
