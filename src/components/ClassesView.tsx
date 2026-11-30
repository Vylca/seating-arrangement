import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClassGroup, RelationType, Student } from '../types';
import { useStore } from '../store/store';
import {
  addClass,
  addStudent,
  currentClass,
  deleteClass,
  deleteStudents,
  fullName,
  renameClass,
  setRelation,
  updateStudent,
} from '../store/actions';
import { academicColor, disruptionColor } from '../lib/theme';
import { fold, rankStudents } from '../lib/search';
import { commands } from '../commands';
import { Button, IconButton, Pips, TextField } from './ui';
import { IconClose, IconDownload, IconPlus, IconSearch, IconTrash, IconUpload } from './icons';

export function ClassesView() {
  const cls = useStore((s) => currentClass(s.project, s.classId));
  return (
    <div className="workspace workspace-two">
      <aside className="sidebar sidebar-left">
        <ClassList />
      </aside>
      <main className="table-wrap">{cls ? <StudentTable cls={cls} /> : <NoClass />}</main>
    </div>
  );
}

function NoClass() {
  return (
    <div className="empty-state">
      <h2>Add your classes</h2>
      <p>
        Import a CSV with one row per student. Columns can include class, first and last name, disruption level, academic level, and who
        each student works well with or should be kept apart from.
      </p>
      <div className="button-row">
        <Button variant="primary" onClick={() => commands.importCsv()}>
          <IconUpload /> Import CSV…
        </Button>
        <Button onClick={() => addClass('New class')}>
          <IconPlus /> Create a class
        </Button>
      </div>
      <Button variant="ghost" onClick={() => commands.csvTemplate()}>
        <IconDownload /> Save a CSV template
      </Button>
    </div>
  );
}

function ClassList() {
  const classes = useStore((s) => s.project.classes);
  const classId = useStore((s) => s.classId);
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <section className="panel panel-grow">
      <div className="panel-head">
        <h3 className="panel-title">Classes</h3>
        <Button size="sm" variant="ghost" onClick={() => setRenaming(addClass(`Class ${classes.length + 1}`))}>
          <IconPlus /> New
        </Button>
      </div>
      <ul className="list">
        {classes.map((c) => (
          <li
            key={c.id}
            className={`list-item ${c.id === classId ? 'is-active' : ''}`}
            onClick={() => useStore.setState({ classId: c.id })}
            onDoubleClick={() => setRenaming(c.id)}
          >
            {renaming === c.id ? (
              <TextField
                value={c.name}
                autoFocus
                selectOnFocus
                onCommit={(v) => {
                  if (v.trim()) renameClass(c.id, v.trim());
                  setRenaming(null);
                }}
                onBlur={() => setRenaming(null)}
              />
            ) : (
              <>
                <span className="list-name">{c.name}</span>
                <span className="list-meta">{c.students.length}</span>
              </>
            )}
          </li>
        ))}
        {classes.length === 0 && <li className="empty-note">No classes yet.</li>}
      </ul>
      <div className="panel-foot">
        <Button onClick={() => commands.importCsv()}>
          <IconUpload /> Import CSV…
        </Button>
        <Button variant="ghost" size="sm" onClick={() => commands.csvTemplate()}>
          <IconDownload /> CSV template
        </Button>
      </div>
    </section>
  );
}

type SortKey = 'last' | 'first' | 'disruption' | 'academic';

function StudentTable({ cls }: { cls: ClassGroup }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('last');
  const [newId, setNewId] = useState<string | null>(null);
  const students = useMemo(() => {
    const list = cls.students.filter((s) => !q || fullName(s).toLowerCase().includes(q.toLowerCase()));
    const by: Record<SortKey, (a: Student, b: Student) => number> = {
      last: (a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName),
      first: (a, b) => a.firstName.localeCompare(b.firstName) || a.lastName.localeCompare(b.lastName),
      disruption: (a, b) => b.disruption - a.disruption,
      academic: (a, b) => b.academic - a.academic,
    };
    // Keep a just-added student at the bottom so it does not jump while being named.
    return [...list].sort((a, b) => (a.id === newId ? 1 : b.id === newId ? -1 : by[sort](a, b)));
  }, [cls.students, q, sort, newId]);

  const counts = useMemo(() => {
    const c = cls.relations.filter((r) => r.type === 'compatible').length;
    return { compatible: c, incompatible: cls.relations.length - c };
  }, [cls.relations]);

  const header = (key: SortKey, label: string) => (
    <th>
      <button type="button" className={`th-sort ${sort === key ? 'is-on' : ''}`} onClick={() => setSort(key)}>
        {label}
      </button>
    </th>
  );

  return (
    <div className="class-sheet">
      <header className="class-head">
        <TextField className="class-title" value={cls.name} onCommit={(v) => v.trim() && renameClass(cls.id, v.trim())} aria-label="Class name" />
        <p className="stat-line">
          {cls.students.length} students, {counts.compatible} compatible and {counts.incompatible} incompatible pairs
        </p>
        <div className="class-actions">
          <div className="search">
            <IconSearch />
            <input className="field" placeholder="Find a student" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </div>
          <Button
            variant="primary"
            onClick={() => {
              const id = addStudent(cls.id, { firstName: '', lastName: '' });
              setNewId(id);
            }}
          >
            <IconPlus /> Add student
          </Button>
          <Button
            variant="ghost"
            onClick={async () => {
              const ok = await useStore.getState().confirm({
                title: `Delete “${cls.name}”?`,
                message: `${cls.students.length} students and every seating plan for this class will be deleted.`,
                confirmLabel: 'Delete class',
                danger: true,
              });
              if (ok) deleteClass(cls.id);
            }}
          >
            <IconTrash /> Delete class
          </Button>
        </div>
      </header>
      <div className="sheet-scroll">
        <table className="sheet">
          <thead>
            <tr>
              {header('first', 'First name')}
              {header('last', 'Last name')}
              {header('disruption', 'Disruption')}
              {header('academic', 'Academic')}
              <th>Works well with</th>
              <th>Keep apart from</th>
              <th>Notes</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {students.map((s) => (
              <StudentRow key={s.id} cls={cls} s={s} autoFocus={s.id === newId} />
            ))}
          </tbody>
        </table>
        {cls.students.length === 0 && (
          <div className="empty-state compact">
            <p>This class has no students yet. Add them one by one or import a CSV.</p>
            <Button onClick={() => commands.importCsv()}>
              <IconUpload /> Import CSV…
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function StudentRow({ cls, s, autoFocus }: { cls: ClassGroup; s: Student; autoFocus: boolean }) {
  const up = (patch: Partial<Student>) => updateStudent(cls.id, s.id, patch);
  return (
    <tr>
      <td>
        <TextField value={s.firstName} placeholder="First name" autoFocus={autoFocus} onCommit={(v) => up({ firstName: v.trim() })} />
      </td>
      <td>
        <TextField value={s.lastName} placeholder="Last name" onCommit={(v) => up({ lastName: v.trim() })} />
      </td>
      <td>
        <Pips label="Disruption" value={s.disruption} min={0} max={5} color={disruptionColor} onChange={(v) => up({ disruption: v })} />
      </td>
      <td>
        <Pips label="Academic level" value={s.academic} min={1} max={5} color={academicColor} onChange={(v) => up({ academic: v })} />
      </td>
      <td>
        <RelationCell cls={cls} s={s} type="compatible" />
      </td>
      <td>
        <RelationCell cls={cls} s={s} type="incompatible" />
      </td>
      <td>
        <TextField value={s.notes ?? ''} placeholder="—" onCommit={(v) => up({ notes: v.trim() || undefined })} />
      </td>
      <td>
        <IconButton label={`Delete ${fullName(s) || 'student'}`} onClick={() => deleteStudents(cls.id, [s.id])}>
          <IconTrash size={14} />
        </IconButton>
      </td>
    </tr>
  );
}

function RelationCell({ cls, s, type }: { cls: ClassGroup; s: Student; type: RelationType }) {
  const [open, setOpen] = useState(false);
  const ids = cls.relations
    .filter((r) => r.type === type && (r.a === s.id || r.b === s.id))
    .map((r) => (r.a === s.id ? r.b : r.a));
  const byId = new Map(cls.students.map((x) => [x.id, x]));
  return (
    <div className="rel-cell">
      {ids.map((id) => {
        const o = byId.get(id);
        if (!o) return null;
        return (
          <span key={id} className={`tag tag-${type}`}>
            {fullName(o)}
            <button type="button" aria-label={`Remove ${fullName(o)}`} onClick={() => setRelation(cls.id, s.id, id, null)}>
              <IconClose size={10} />
            </button>
          </span>
        );
      })}
      <div className="menu-anchor">
        <button type="button" className="tag-add" onClick={() => setOpen((o) => !o)} aria-label={type === 'compatible' ? 'Add a student who works well with them' : 'Add a student to keep apart'}>
          <IconPlus size={12} />
        </button>
        {open && <RelationPicker cls={cls} s={s} type={type} onClose={() => setOpen(false)} />}
      </div>
    </div>
  );
}

function RelationPicker({ cls, s, type, onClose }: { cls: ClassGroup; s: Student; type: RelationType; onClose: () => void }) {
  /** What the teacher typed. */
  const [q, setQ] = useState('');
  /** Highlighted match. */
  const [active, setActive] = useState(0);
  /** True once Tab / ↓ has filled the field with the highlighted name. */
  const [completed, setCompleted] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [onClose]);
  const relOf = (id: string) => cls.relations.find((r) => (r.a === s.id && r.b === id) || (r.b === s.id && r.a === id))?.type;
  const matches = rankStudents(
    cls.students.filter((o) => o.id !== s.id),
    q,
  );
  const current = matches[Math.min(active, matches.length - 1)];
  const shown = completed && current ? fullName(current) : q;
  // Inline suggestion: the rest of the highlighted name, when it continues what was typed.
  const ghost = !completed && q && current && fold(fullName(current)).startsWith(fold(q)) ? fullName(current).slice(q.length) : '';

  useEffect(() => {
    listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [active, q]);

  const toggle = (o: Student) => {
    setRelation(cls.id, s.id, o.id, relOf(o.id) === type ? null : type);
    setQ('');
    setActive(0);
    setCompleted(false);
  };

  const step = (dir: 1 | -1) => {
    if (!matches.length) return;
    if (!completed) {
      setCompleted(true);
      if (dir === -1) setActive((a) => (a - 1 + matches.length) % matches.length);
      return;
    }
    setActive((a) => (a + dir + matches.length) % matches.length);
  };

  return (
    <div className="menu menu-left picker" ref={ref}>
      <div className="autocomplete">
        <span className="autocomplete-ghost" aria-hidden="true">
          <span className="autocomplete-typed">{shown}</span>
          {ghost}
        </span>
        <input
          className="field"
          autoFocus
          placeholder="Type a name"
          value={shown}
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="inline"
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setCompleted(false);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') onClose();
            else if (e.key === 'Tab' || e.key === 'ArrowDown') {
              e.preventDefault();
              step(e.key === 'Tab' && e.shiftKey ? -1 : 1);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              step(-1);
            } else if (e.key === 'Enter' && current) {
              e.preventDefault();
              toggle(current);
            }
          }}
        />
      </div>
      <div className="picker-list" ref={listRef} role="listbox">
        {matches.map((o, i) => {
          const rel = relOf(o.id);
          const isActive = current?.id === o.id && (q !== '' || completed);
          return (
            <button
              type="button"
              key={o.id}
              role="option"
              aria-selected={isActive}
              className={`menu-item ${rel === type ? 'is-checked' : ''} ${isActive ? 'is-active' : ''}`}
              onPointerEnter={() => setActive(i)}
              onClick={() => toggle(o)}
            >
              <span className="picker-check">{rel === type ? '✓' : ''}</span>
              {fullName(o)}
              {rel && rel !== type && <span className={`picker-other tag-${rel}`}>{rel === 'compatible' ? 'works well' : 'keep apart'}</span>}
            </button>
          );
        })}
        {matches.length === 0 && <p className="empty-note">No match.</p>}
      </div>
      <p className="picker-hint">Tab or ↓ completes the name, Enter adds it.</p>
    </div>
  );
}
