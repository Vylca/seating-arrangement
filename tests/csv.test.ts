import { describe, expect, it } from 'vitest';
import {
  CSV_TEMPLATE,
  buildClasses,
  decodeBytes,
  detectDelimiter,
  guessMapping,
  parseAcademic,
  parseCsv,
  parseDisruption,
  splitFullName,
} from '../src/lib/csv';

describe('csv parsing', () => {
  it('detects delimiters', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(detectDelimiter('Nom;Prénom;Avec\nMartin;Emma;"Lucas, Hugo"')).toBe(';');
  });

  it('parses quoted fields', () => {
    const rows = parseCsv('a,b\n"x, y","he said ""hi"""\n', ',');
    expect(rows).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
    ]);
  });

  it('decodes UTF-8 with BOM and Windows-1252', () => {
    const utf8 = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Léa')]);
    expect(decodeBytes(utf8)).toBe('Léa');
    const cp1252 = new Uint8Array([0x4c, 0xe9, 0x61]); // "Léa" in Windows-1252
    expect(decodeBytes(cp1252)).toBe('Léa');
  });

  it('guesses column mapping in English and French', () => {
    expect(guessMapping(['Class', 'First name', 'Last name', 'Disruption', 'Academic level', 'Compatible with', 'Incompatible with'])).toEqual([
      'class',
      'firstName',
      'lastName',
      'disruption',
      'academic',
      'compatible',
      'incompatible',
    ]);
    expect(guessMapping(['Classe', 'Prénom', 'Nom', 'Comportement', 'Niveau', 'Affinités', 'À éviter'])).toEqual([
      'class',
      'firstName',
      'lastName',
      'disruption',
      'academic',
      'compatible',
      'incompatible',
    ]);
  });

  it('parses levels on different scales', () => {
    expect(parseDisruption('3')).toBe(3);
    expect(parseDisruption('8')).toBe(4); // out of 10
    expect(parseDisruption('high')).toBe(4);
    expect(parseDisruption('')).toBeNull();
    expect(parseAcademic('4')).toBe(4);
    expect(parseAcademic('15/20')).toBe(4);
    expect(parseAcademic('B')).toBe(4);
    expect(parseAcademic('moyen')).toBe(3);
  });

  it('splits full names', () => {
    expect(splitFullName('MARTIN Emma')).toEqual({ firstName: 'Emma', lastName: 'MARTIN' });
    expect(splitFullName('Martin, Emma')).toEqual({ firstName: 'Emma', lastName: 'Martin' });
    expect(splitFullName('Emma Martin')).toEqual({ firstName: 'Emma', lastName: 'Martin' });
  });

  it('builds classes and symmetric relations from the template', () => {
    const rows = parseCsv(CSV_TEMPLATE.replace(/^﻿/, ''));
    const mapping = guessMapping(rows[0]);
    const res = buildClasses(rows, mapping, 'Imported');
    expect(res.classes.map((c) => c.name)).toEqual(['5A', '5B']);
    expect(res.studentCount).toBe(6);
    const a = res.classes[0];
    const id = (first: string) => a.students.find((s) => s.firstName === first)!.id;
    const has = (x: string, y: string, type: string) =>
      a.relations.some((r) => r.type === type && ((r.a === id(x) && r.b === id(y)) || (r.a === id(y) && r.b === id(x))));
    expect(has('Emma', 'Lucas', 'compatible')).toBe(true);
    expect(has('Emma', 'Hugo', 'incompatible')).toBe(true);
    expect(has('Hugo', 'Léa', 'incompatible')).toBe(true);
    // Emma/Lucas listed twice (both directions) but stored once.
    expect(a.relations.filter((r) => r.type === 'compatible')).toHaveLength(1);
    expect(res.warnings).toHaveLength(0);
  });

  it('warns about unknown names and conflicting relations', () => {
    const csv = 'Name,Friends,Avoid\nAnna Smith,Ben Jones,\nBen Jones,,Anna Smith\nCara Lee,Nobody Here,\n';
    const rows = parseCsv(csv);
    const res = buildClasses(rows, guessMapping(rows[0]), 'My class');
    expect(res.classes[0].name).toBe('My class');
    expect(res.classes[0].relations).toHaveLength(1);
    expect(res.classes[0].relations[0].type).toBe('incompatible');
    expect(res.warnings.some((w) => w.includes('Nobody Here'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('both compatible and incompatible'))).toBe(true);
  });
});
