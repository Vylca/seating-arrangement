import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClassGroup, Group, GroupPlan, GroupSetup, Student } from '../types';
import { useStore } from '../store/store';
import {
  addGroup,
  applyGroupMembers,
  clearGroups,
  createGroups,
  currentClass,
  deleteGroup,
  findGroupPlan,
  fullName,
  moveToGroup,
  setAutoSortSettings,
  findPlan,
  replaceSeating,
  setGroupSetup,
  swapGroups,
  toggleGroupLock,
  updateGroup,
} from '../store/actions';
import {
  DEFAULT_GROUP_SETUP,
  buildGroupSolverInput,
  capacitiesFromSetup,
  groupAssignment,
  matchGroupsToTables,
  membersFromSeats,
  roomTableGroups,
  seatGroupsInRoom,
  recommendedOption,
  suggestGroupings,
  validGroups,
  type GroupOption,
} from '../lib/groups';
import { SeatSolver, evaluatePlan, type Issue, type IssueKind } from '../lib/solver';
import { DEFAULT_AUTOSORT } from '../lib/templates';
import { bus } from '../lib/bus';
import { DisplayOptions, chipFill } from './SeatingView';
import { Button, IconButton, NumberField, Segmented, Slider, Stepper, TextField, Toggle } from './ui';
import { IconBroom, IconChair, IconGrip, IconLock, IconPlus, IconSearch, IconSparkle, IconTrash, IconUnlock, IconWarning } from './icons';
import type { AcademicMode, Effort } from '../types';

interface CardDrag {
  groupId: string;
  name: string;
  x: number;
  y: number;
  overGroup: string | null;
}

interface DragState {
  studentId: string;
  x: number;
  y: number;
  overGroup: string | null;
  overMember: string | null;
  overBench: boolean;
}

class Cancelled extends Error {}

const GROUP_ACADEMIC_MODES: { value: AcademicMode; label: string; hint?: string }[] = [
  { value: 'off', label: 'Ignore' },
  { value: 'balanced', label: 'Balance groups', hint: 'Each group gets a similar average level.' },
  { value: 'mixed', label: 'Mix levels', hint: 'Stronger students work with students who need support.' },
  { value: 'similar', label: 'Group similar levels', hint: 'Students with close levels work together.' },
];

const GROUP_ISSUES: Partial<Record<IssueKind, { title: string; tone: 'bad' | 'warn' | 'info' }>> = {
  'incompatible-neighbors': { title: 'Incompatible students in the same group', tone: 'bad' },
  'disruptive-neighbors': { title: 'Disruptive students in the same group', tone: 'warn' },
  'compatible-apart': { title: 'Compatible students in different groups', tone: 'info' },
  isolated: { title: 'Students alone in a group', tone: 'warn' },
};

/** Everything the groups screen needs for the current class. */
function useGroupData(cls: ClassGroup | undefined) {
  const project = useStore((s) => s.project);
  return useMemo(() => {
    const plan = cls ? findGroupPlan(project, cls.id) : undefined;
    const groups = cls ? validGroups(plan, cls) : [];
    const locked = new Set(plan?.locked ?? []);
    const groupOf = new Map<string, string>();
    for (const g of groups) for (const m of g.members) groupOf.set(m, g.id);
    const byId = new Map((cls?.students ?? []).map((s) => [s.id, s]));
    const input = cls ? buildGroupSolverInput(groups, cls, [...locked], project.autoSort) : null;
    const issues = input ? evaluatePlan(input, groupAssignment(groups)) : [];
    return { plan, groups, locked, groupOf, byId, issues, setup: plan?.setup ?? DEFAULT_GROUP_SETUP };
  }, [project, cls]);
}

type GroupData = ReturnType<typeof useGroupData>;

/** Runs auto sort into the class's current groups. */
function useGroupSorter(cls: ClassGroup | undefined) {
  const [progress, setProgress] = useState<number | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const cancelRef = useRef(false);
  useEffect(() => setSummary(null), [cls?.id]);

  const run = async () => {
    if (!cls || progress !== null) return;
    const st = useStore.getState();
    const freshCls = st.project.classes.find((c) => c.id === cls.id);
    if (!freshCls) return;
    const plan = findGroupPlan(st.project, cls.id);
    const groups = validGroups(plan, freshCls);
    if (!groups.length) {
      st.toast('Make some groups first.', 'error');
      return;
    }
    cancelRef.current = false;
    setProgress(0);
    setSummary(null);
    const input = buildGroupSolverInput(groups, freshCls, plan?.locked ?? [], st.project.autoSort, (Date.now() & 0x7fffffff) ^ 0x2545f491);
    let last = performance.now();
    try {
      const res = await new SeatSolver(input).run(async (f) => {
        if (cancelRef.current) throw new Cancelled();
        const now = performance.now();
        if (now - last > 30) {
          setProgress(f);
          last = now;
          await new Promise((r) => setTimeout(r, 0));
        }
      });
      applyGroupMembers(cls.id, membersFromSeats(groups, res.seats));
      const placed = Object.keys(res.seats).length;
      const bad = res.issues.filter((i) => i.kind === 'incompatible-neighbors').length;
      setSummary(
        `Placed ${placed} of ${freshCls.students.length} students in ${groups.length} groups.` +
          (freshCls.relations.some((r) => r.type === 'incompatible')
            ? bad
              ? ` ${bad} incompatible ${bad === 1 ? 'pair is' : 'pairs are'} still together.`
              : ' No incompatible students share a group.'
            : ''),
      );
    } catch (e) {
      if (!(e instanceof Cancelled)) useStore.getState().toast(`Auto sort failed: ${(e as Error).message}`, 'error');
    } finally {
      setProgress(null);
    }
  };
  return { run, progress, summary, cancel: () => (cancelRef.current = true) };
}

export function GroupsView() {
  const cls = useStore((s) => currentClass(s.project, s.classId));
  const data = useGroupData(cls);
  const sorter = useGroupSorter(cls);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string[]>([]);

  useEffect(() => bus.on('groups:sort', () => void sorter.run()), [sorter]);

  const startDrag = (e: React.PointerEvent, studentId: string) => {
    if (e.button !== 0 || !cls) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    let started = false;
    const move = (ev: PointerEvent) => {
      if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      started = true;
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const member = el?.closest('[data-member-id]')?.getAttribute('data-member-id') ?? null;
      setDrag({
        studentId,
        x: ev.clientX,
        y: ev.clientY,
        overMember: member && member !== studentId ? member : null,
        overGroup: el?.closest('[data-group-id]')?.getAttribute('data-group-id') ?? null,
        overBench: !!el?.closest('[data-bench]'),
      });
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      setDrag((d) => {
        if (commit && d) {
          if (d.overGroup) {
            const ok = moveToGroup(cls.id, studentId, d.overGroup, d.overMember ?? undefined);
            if (!ok) {
              const g = data.groups.find((x) => x.id === d.overGroup);
              useStore.getState().toast(`${g?.name ?? 'That group'} is full. Drop onto a student to swap, or add a place.`, 'error');
            }
          } else if (d.overBench) moveToGroup(cls.id, studentId, null);
        }
        return null;
      });
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => ev.key === 'Escape' && finish(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
  };

  /** Dragging a whole group card to swap its position with another. */
  const [cardDrag, setCardDrag] = useState<CardDrag | null>(null);
  const startCardDrag = (e: React.PointerEvent, groupId: string) => {
    if (e.button !== 0 || !cls) return;
    e.preventDefault();
    e.stopPropagation();
    const name = data.groups.find((g) => g.id === groupId)?.name ?? '';
    const move = (ev: PointerEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const over = el?.closest('[data-group-id]')?.getAttribute('data-group-id') ?? null;
      setCardDrag({ groupId, name, x: ev.clientX, y: ev.clientY, overGroup: over && over !== groupId ? over : null });
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      setCardDrag((d) => {
        if (commit && d?.overGroup) swapGroups(cls.id, d.groupId, d.overGroup);
        return null;
      });
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => ev.key === 'Escape' && finish(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
  };

  const dragStudent = drag ? data.byId.get(drag.studentId) : undefined;
  const colorBy = useStore((s) => s.colorBy);
  const focus = drag?.studentId ?? hover;

  return (
    <div className={`workspace ${drag || cardDrag ? 'is-dragging' : ''}`}>
      <aside className="sidebar sidebar-left">
        <ClassPicker />
        {cls ? (
          <GroupBench cls={cls} data={data} onStartDrag={startDrag} dragOver={!!drag?.overBench} onHover={setHover} />
        ) : (
          <section className="panel">
            <p className="empty-note">Add a class in the Classes tab, or import one from a CSV file, to make groups.</p>
            <Button variant="primary" onClick={() => useStore.setState({ mode: 'classes' })}>
              Go to Classes
            </Button>
          </section>
        )}
        <DisplayOptions groups />
      </aside>
      <main className="groups-wrap">
        {cls && (
          <GroupsBoard
            cls={cls}
            data={data}
            drag={drag}
            cardDrag={cardDrag}
            focus={focus}
            highlight={highlight}
            onStartDrag={startDrag}
            onStartCardDrag={startCardDrag}
            onHover={setHover}
          />
        )}
      </main>
      <aside className="sidebar sidebar-right">
        {cls && (
          <>
            <GroupSetupPanel cls={cls} data={data} onCreated={() => void sorter.run()} />
            <GroupSortPanel cls={cls} data={data} sorter={sorter} />
            <SeatInRoomPanel cls={cls} data={data} />
            <GroupChecks cls={cls} issues={data.issues} onHighlight={setHighlight} />
          </>
        )}
      </aside>
      {drag && dragStudent && (
        <div className="drag-ghost" style={{ left: drag.x, top: drag.y, background: chipFill(dragStudent, colorBy) }}>
          {fullName(dragStudent)}
        </div>
      )}
      {cardDrag && (
        <div className="drag-ghost drag-ghost-card" style={{ left: cardDrag.x, top: cardDrag.y }}>
          {cardDrag.overGroup ? `Swap with ${data.groups.find((g) => g.id === cardDrag.overGroup)?.name ?? ''}` : cardDrag.name}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Left sidebar
// ---------------------------------------------------------------------------

function ClassPicker() {
  const classes = useStore((s) => s.project.classes);
  const classId = useStore((s) => s.classId);
  return (
    <section className="panel">
      <div className="form-row">
        <label className="field-label" htmlFor="groups-class">
          Class
        </label>
        <select id="groups-class" className="field" value={classId ?? ''} onChange={(e) => useStore.setState({ classId: e.target.value })} disabled={!classes.length}>
          {classes.length === 0 && <option value="">No classes yet</option>}
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.students.length})
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}

function GroupBench({
  cls,
  data,
  onStartDrag,
  dragOver,
  onHover,
}: {
  cls: ClassGroup;
  data: GroupData;
  onStartDrag: (e: React.PointerEvent, id: string) => void;
  dragOver: boolean;
  onHover: (id: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const colorBy = useStore((s) => s.colorBy);
  const waiting = cls.students
    .filter((s) => !data.groupOf.has(s.id))
    .filter((s) => !q || fullName(s).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  const placed = data.groupOf.size;
  const total = cls.students.length;
  const places = data.groups.reduce((n, g) => n + g.capacity, 0);
  return (
    <section className={`panel panel-grow bench ${dragOver ? 'is-drop-target' : ''}`} data-bench>
      <div className="panel-head">
        <h3 className="panel-title">Not in a group</h3>
        <span className="count-pill">{total - placed}</span>
      </div>
      <p className="stat-line">
        {placed} of {total} placed, {places} {places === 1 ? 'place' : 'places'} in {data.groups.length} {data.groups.length === 1 ? 'group' : 'groups'}
      </p>
      <div className="button-row">
        <Button onClick={() => clearGroups(cls.id)} disabled={!placed} title="Empty every group (locked students stay)">
          <IconBroom /> Empty groups
        </Button>
      </div>
      {total - placed > 6 && (
        <div className="search">
          <IconSearch />
          <input className="field" placeholder="Find a student" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        </div>
      )}
      <ul className="bench-list">
        {waiting.map((s) => (
          <li
            key={s.id}
            className="bench-chip"
            style={{ background: chipFill(s, colorBy) }}
            onPointerDown={(e) => onStartDrag(e, s.id)}
            onPointerEnter={() => onHover(s.id)}
            onPointerLeave={() => onHover(null)}
          >
            <span className="bench-name">{fullName(s)}</span>
            <span className="bench-meta">
              <span title="Disruption (0–5)">D{s.disruption}</span>
              <span title="Academic level (1–5)">A{s.academic}</span>
            </span>
          </li>
        ))}
        {total > 0 && waiting.length === 0 && !q && <li className="empty-note">Everyone is in a group. Drag a student here to take them out.</li>}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------

function GroupsBoard({
  cls,
  data,
  drag,
  cardDrag,
  focus,
  highlight,
  onStartDrag,
  onStartCardDrag,
  onHover,
}: {
  cls: ClassGroup;
  data: GroupData;
  drag: DragState | null;
  cardDrag: CardDrag | null;
  focus: string | null;
  highlight: string[];
  onStartDrag: (e: React.PointerEvent, id: string) => void;
  onStartCardDrag: (e: React.PointerEvent, groupId: string) => void;
  onHover: (id: string | null) => void;
}) {
  const related = useMemo(() => {
    const m = new Map<string, 'compatible' | 'incompatible'>();
    if (!focus) return m;
    for (const r of cls.relations) {
      if (r.a === focus) m.set(r.b, r.type);
      else if (r.b === focus) m.set(r.a, r.type);
    }
    return m;
  }, [cls.relations, focus]);

  if (data.groups.length === 0) {
    return (
      <div className="empty-state">
        <h2>Make groups for {cls.name}</h2>
        <p>
          Tell the app which groups you have in the panel on the right. It suggests how to split your {cls.students.length} students and sorts them
          into groups. You can also add groups one by one and drag students in.
        </p>
        <Button onClick={() => addGroup(cls.id)}>
          <IconPlus /> Add a group
        </Button>
      </div>
    );
  }

  return (
    <div className="groups-board">
      <div className="groups-grid">
        {data.groups.map((g) => (
          <GroupCard
            key={g.id}
            cls={cls}
            group={g}
            data={data}
            drag={drag}
            related={related}
            focus={focus}
            highlight={highlight}
            onStartDrag={onStartDrag}
            onStartCardDrag={onStartCardDrag}
            cardDrag={cardDrag}
            onHover={onHover}
          />
        ))}
        <button type="button" className="group-add" onClick={() => addGroup(cls.id, data.groups[data.groups.length - 1]?.capacity ?? 4)}>
          <IconPlus size={18} />
          Add a group
        </button>
      </div>
    </div>
  );
}

function GroupCard({
  cls,
  group: g,
  data,
  drag,
  cardDrag,
  related,
  focus,
  highlight,
  onStartDrag,
  onStartCardDrag,
  onHover,
}: {
  cls: ClassGroup;
  group: Group;
  data: GroupData;
  drag: DragState | null;
  cardDrag: CardDrag | null;
  related: Map<string, 'compatible' | 'incompatible'>;
  focus: string | null;
  highlight: string[];
  onStartDrag: (e: React.PointerEvent, id: string) => void;
  onStartCardDrag: (e: React.PointerEvent, groupId: string) => void;
  onHover: (id: string | null) => void;
}) {
  const colorBy = useStore((s) => s.colorBy);
  const showRelations = useStore((s) => s.showRelations);
  const over = drag?.overGroup === g.id;
  const full = g.members.length >= g.capacity;
  const fromHere = drag ? g.members.includes(drag.studentId) : false;
  const blocked = over && full && !drag?.overMember && !fromHere;
  const empty = Math.max(0, g.capacity - g.members.length);

  const relFlag = (sid: string): 'incompatible' | 'compatible' | null => {
    if (!showRelations) return null;
    let flag: 'incompatible' | 'compatible' | null = null;
    for (const r of cls.relations) {
      const other = r.a === sid ? r.b : r.b === sid ? r.a : null;
      if (!other || !g.members.includes(other)) continue;
      if (r.type === 'incompatible') return 'incompatible';
      flag = 'compatible';
    }
    return flag;
  };

  return (
    <section
      className={`group-card ${over ? (blocked ? 'is-blocked' : 'is-drop-target') : ''} ${cardDrag?.overGroup === g.id ? 'is-swap-target' : ''} ${cardDrag?.groupId === g.id ? 'is-card-dragged' : ''}`}
      data-group-id={g.id}
    >
      <header className="group-head">
        <button
          type="button"
          className="group-grip"
          aria-label={`Move ${g.name}: drag onto another group to swap their places`}
          title="Drag onto another group to swap their places"
          onPointerDown={(e) => onStartCardDrag(e, g.id)}
        >
          <IconGrip size={14} />
        </button>
        <TextField className="group-name" value={g.name} onCommit={(v) => v.trim() && updateGroup(cls.id, g.id, { name: v.trim() })} aria-label="Group name" />
        <span className={`group-count ${full ? 'is-full' : ''}`} title="Students / places">
          {g.members.length}/{g.capacity}
        </span>
        <IconButton label={`Delete ${g.name}`} className="group-delete" onClick={() => deleteGroup(cls.id, g.id)}>
          <IconTrash size={14} />
        </IconButton>
      </header>
      <ul className="group-members">
        {g.members.map((sid) => {
          const s = data.byId.get(sid) as Student;
          const locked = data.locked.has(sid);
          const flag = relFlag(sid);
          const rel = related.get(sid);
          const ring = focus === sid ? 'is-focus' : rel ? `is-${rel}` : highlight.includes(sid) ? 'is-highlight' : '';
          const isSwapTarget = drag?.overMember === sid;
          return (
            <li
              key={sid}
              className={`member ${ring} ${isSwapTarget ? 'is-swap' : ''} ${drag?.studentId === sid ? 'is-dragged' : ''}`}
              data-member-id={sid}
              style={{ background: chipFill(s, colorBy) }}
              onPointerDown={(e) => onStartDrag(e, sid)}
              onPointerEnter={() => onHover(sid)}
              onPointerLeave={() => onHover(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                toggleGroupLock(cls.id, sid);
              }}
              title={`${fullName(s)}: disruption ${s.disruption}, academic ${s.academic}`}
            >
              {flag && <span className={`member-flag flag-${flag}`} title={flag === 'incompatible' ? 'Incompatible with someone in this group' : 'Works well with someone in this group'} />}
              <span className="member-name">{fullName(s)}</span>
              <button
                type="button"
                className={`member-lock ${locked ? 'is-locked' : ''}`}
                aria-label={locked ? `Unlock ${fullName(s)}` : `Keep ${fullName(s)} in this group`}
                title={locked ? 'Locked: auto sort keeps this student here' : 'Lock in this group'}
                onClick={() => toggleGroupLock(cls.id, sid)}
              >
                {locked ? <IconLock size={12} /> : <IconUnlock size={12} />}
              </button>
            </li>
          );
        })}
        {Array.from({ length: empty }, (_, i) => (
          <li key={`empty${i}`} className="member-empty" aria-hidden="true" />
        ))}
      </ul>
      <footer className="group-foot">
        <span>Places</span>
        <div className="stepper-box">
          <button type="button" aria-label={`Fewer places in ${g.name}`} disabled={g.capacity <= 1} onClick={() => updateGroup(cls.id, g.id, { capacity: g.capacity - 1 })}>
            −
          </button>
          <span className="stepper-value">{g.capacity}</span>
          <button type="button" aria-label={`More places in ${g.name}`} onClick={() => updateGroup(cls.id, g.id, { capacity: g.capacity + 1 })}>
            +
          </button>
        </div>
      </footer>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Right sidebar
// ---------------------------------------------------------------------------

function GroupSetupPanel({ cls, data, onCreated }: { cls: ClassGroup; data: GroupData; onCreated: () => void }) {
  const rooms = useStore((s) => s.project.rooms);
  const setup = data.setup;
  const set = (patch: Partial<GroupSetup>) => setGroupSetup(cls.id, patch);
  const caps = capacitiesFromSetup(setup, rooms);
  const total = caps.reduce((a, b) => a + b, 0);
  const n = cls.students.length;
  const options = suggestGroupings(n, caps);
  const rec = recommendedOption(options, setup.ideal);

  const choose = async (o: GroupOption) => {
    const hasMembers = data.groups.some((g) => g.members.length > 0);
    if (hasMembers) {
      const ok = await useStore.getState().confirm({
        title: 'Replace your groups?',
        message: `Your current groups are replaced by ${o.label}, and students are sorted into them. You can undo this.`,
        confirmLabel: 'Replace groups',
      });
      if (!ok) return;
    }
    createGroups(cls.id, o.sizes);
    onCreated();
  };

  return (
    <section className="panel">
      <h3 className="panel-title">Make groups</h3>
      <p className="stat-line">
        {n} {n === 1 ? 'student' : 'students'} in {cls.name}
      </p>
      <div className="form-row">
        <label className="field-label">Groups you have</label>
        <Segmented<GroupSetup['source']>
          size="sm"
          value={setup.source}
          onChange={(v) => set({ source: v, roomId: setup.roomId ?? rooms[0]?.id })}
          options={[
            { value: 'uniform', label: 'All the same size' },
            { value: 'room', label: 'Tables in a room' },
          ]}
        />
      </div>
      {setup.source === 'uniform' ? (
        <div className="form-grid">
          <NumberField label="Groups" min={1} max={40} value={setup.count} onCommit={(v) => set({ count: Math.round(v) })} />
          <NumberField label="Places in each" min={1} max={30} value={setup.size} onCommit={(v) => set({ size: Math.round(v) })} />
        </div>
      ) : (
        <div className="form-row">
          <select className="field" value={setup.roomId ?? rooms[0]?.id} onChange={(e) => set({ roomId: e.target.value })} aria-label="Room">
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <span className="hint">
            {caps.length
              ? `${caps.length} table ${caps.length === 1 ? 'group' : 'groups'}: ${caps.join(', ')} places. Tables pushed together count as one group.`
              : 'This room has no seats yet.'}
          </span>
        </div>
      )}
      <Stepper label="Ideal group size" value={setup.ideal} min={2} max={12} onChange={(v) => set({ ideal: v })} />

      {n === 0 ? (
        <p className="hint">Add students to this class first.</p>
      ) : total < n ? (
        <p className="hint hint-warn">
          {total} places for {n} students. Add groups or places.
        </p>
      ) : options.length === 0 ? (
        <p className="hint hint-warn">These groups can't be filled evenly without someone working alone. Try fewer or smaller groups.</p>
      ) : (
        <div className="options">
          <span className="field-label">You can arrange {n} students as</span>
          {options.map((o) => {
            const isRec = o === rec;
            return (
              <button key={o.sizes.join('-')} type="button" className={`option ${isRec ? 'is-recommended' : ''}`} onClick={() => choose(o)}>
                <span className="option-title">
                  {o.sizes.length} {o.sizes.length === 1 ? 'group' : 'groups'}
                  {isRec && <span className="option-badge">Closest to {setup.ideal}</span>}
                </span>
                <span className="option-detail">{o.label}</span>
              </button>
            );
          })}
          <span className="hint">Choosing one makes the groups and sorts students into them.</span>
        </div>
      )}
    </section>
  );
}

function GroupSortPanel({ cls, data, sorter }: { cls: ClassGroup; data: GroupData; sorter: ReturnType<typeof useGroupSorter> }) {
  const st = useStore((s) => s.project.autoSort);
  const set = setAutoSortSettings;
  const lockedCount = [...data.locked].filter((id) => data.groupOf.has(id)).length;
  return (
    <section className="panel">
      <h3 className="panel-title">Sort into groups</h3>
      <Segmented<'fresh' | 'improve'>
        value={st.startFresh ? 'fresh' : 'improve'}
        onChange={(v) => set({ startFresh: v === 'fresh' })}
        options={[
          { value: 'fresh', label: 'New groups' },
          { value: 'improve', label: 'Improve current' },
        ]}
      />
      {sorter.progress !== null ? (
        <div className="progress-wrap">
          <div className="progress">
            <div className="progress-bar" style={{ width: `${Math.round(sorter.progress * 100)}%` }} />
          </div>
          <Button size="sm" onClick={sorter.cancel}>
            Stop
          </Button>
        </div>
      ) : (
        <Button variant="primary" className="btn-block" onClick={() => void sorter.run()} disabled={!data.groups.length || !cls.students.length}>
          <IconSparkle /> {sorter.summary ? 'Try other groups' : 'Sort students'}
        </Button>
      )}
      {sorter.summary && (
        <div className="result">
          <p>{sorter.summary}</p>
          <Button size="sm" variant="ghost" onClick={() => useStore.getState().undo()}>
            Undo
          </Button>
        </div>
      )}
      {lockedCount > 0 && <p className="hint">{lockedCount} locked {lockedCount === 1 ? 'student stays' : 'students stay'} in their group.</p>}

      <h4 className="sub-title">Relationships</h4>
      <Slider label="Keep incompatible students apart" value={st.incompatibleWeight} onChange={(v) => set({ incompatibleWeight: v })} disabled={st.incompatibleHard} format={(v) => (st.incompatibleHard ? 'Always' : v === 0 ? 'Off' : String(v))} />
      <Toggle checked={st.incompatibleHard} onChange={(v) => set({ incompatibleHard: v })} label="Never put them in the same group" />
      <Slider label="Put compatible students together" value={st.compatibleWeight} onChange={(v) => set({ compatibleWeight: v })} />
      <h4 className="sub-title">Disruption</h4>
      <Slider label="Spread disruptive students across groups" value={st.disruptionSpreadWeight} onChange={(v) => set({ disruptionSpreadWeight: v })} />
      <h4 className="sub-title">Academic level</h4>
      <div className="choice-list" role="radiogroup" aria-label="Academic level">
        {GROUP_ACADEMIC_MODES.map((m) => (
          <label key={m.value} className={`choice ${st.academicMode === m.value ? 'is-on' : ''}`}>
            <input type="radio" name="group-academic-mode" checked={st.academicMode === m.value} onChange={() => set({ academicMode: m.value })} />
            <span className="choice-text">
              <span className="choice-title">{m.label}</span>
              {m.hint && <span className="choice-hint">{m.hint}</span>}
            </span>
          </label>
        ))}
      </div>
      <Slider label="Strength" value={st.academicWeight} onChange={(v) => set({ academicWeight: v })} disabled={st.academicMode === 'off'} />
      <h4 className="sub-title">Other</h4>
      <Slider label="Avoid students working alone" value={st.avoidIsolatedWeight} onChange={(v) => set({ avoidIsolatedWeight: v })} />
      <Slider label="Keep students in their current group" value={st.stabilityWeight} onChange={(v) => set({ stabilityWeight: v })} />
      <div className="form-row">
        <label className="field-label">Effort</label>
        <Segmented<Effort>
          size="sm"
          value={st.effort}
          onChange={(v) => set({ effort: v })}
          options={[
            { value: 'quick', label: 'Quick' },
            { value: 'normal', label: 'Normal' },
            { value: 'thorough', label: 'Thorough' },
          ]}
        />
      </div>
      <Button size="sm" variant="ghost" onClick={() => set({ ...DEFAULT_AUTOSORT })}>
        Reset to defaults
      </Button>
    </section>
  );
}

function SeatInRoomPanel({ cls, data }: { cls: ClassGroup; data: GroupData }) {
  const rooms = useStore((s) => s.project.rooms);
  const project = useStore((s) => s.project);
  const defaultRoom = data.setup.source === 'room' && data.setup.roomId ? data.setup.roomId : useStore.getState().roomId;
  const [roomId, setRoomId] = useState(defaultRoom);
  const room = rooms.find((r) => r.id === roomId) ?? rooms[0];
  const filled = data.groups.filter((g) => g.members.length > 0);
  const slots = useMemo(() => roomTableGroups(room), [room]);
  const match = matchGroupsToTables(
    filled.map((g) => ({ name: g.name, size: g.members.length })),
    slots,
  );
  const outside = cls.students.length - data.groupOf.size;

  const seat = async () => {
    if (!match.ok) return;
    const existing = findPlan(project, cls.id, room.id);
    if (existing && Object.keys(existing.seats).length > 0) {
      const ok = await useStore.getState().confirm({
        title: `Replace the seating plan for ${cls.name} in ${room.name}?`,
        message: 'Each group gets its own table group. You can undo this.',
        confirmLabel: 'Replace seating plan',
      });
      if (!ok) return;
    }
    const seats = seatGroupsInRoom(room, cls, filled, slots, match.slots, project.autoSort, Date.now() & 0xffff);
    replaceSeating(cls.id, room.id, seats);
    useStore.setState({ mode: 'seating', roomId: room.id, autoSortOpen: false });
    useStore.getState().toast(`Seated ${filled.length} groups in ${room.name}.`, 'success');
  };

  return (
    <section className="panel">
      <h3 className="panel-title">Seat groups in a room</h3>
      <select className="field" value={room?.id} onChange={(e) => setRoomId(e.target.value)} aria-label="Room">
        {rooms.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      {filled.length === 0 ? (
        <p className="hint">Put students in groups first.</p>
      ) : match.ok ? (
        <>
          <ul className="table-match">
            {filled.map((g, i) => {
              const nums = slots[match.slots[i]].numbers;
              return (
                <li key={g.id}>
                  <span>{g.name}</span>
                  <span>
                    {nums.length === 1 ? 'Table' : 'Tables'} {nums.join(', ')}
                  </span>
                </li>
              );
            })}
          </ul>
          {outside > 0 && (
            <p className="hint">
              {outside} {outside === 1 ? 'student is' : 'students are'} not in a group and will not get a seat.
            </p>
          )}
          <Button variant="primary" className="btn-block" onClick={seat}>
            <IconChair /> Seat groups in {room.name}
          </Button>
        </>
      ) : (
        <p className="hint hint-warn">{match.reason}</p>
      )}
    </section>
  );
}

const GROUP_ISSUE_ORDER: IssueKind[] = ['incompatible-neighbors', 'disruptive-neighbors', 'isolated', 'compatible-apart'];

function GroupChecks({ cls, issues, onHighlight }: { cls: ClassGroup; issues: Issue[]; onHighlight: (ids: string[]) => void }) {
  const byId = new Map(cls.students.map((s) => [s.id, s]));
  const groups = GROUP_ISSUE_ORDER.map((k) => ({ kind: k, items: issues.filter((i) => i.kind === k) })).filter((g) => g.items.length);
  const [open, setOpen] = useState<IssueKind | null>(null);
  return (
    <section className="panel panel-grow">
      <h3 className="panel-title">Group check</h3>
      {groups.length === 0 ? (
        <p className="empty-note">
          <span className="ok-dot" /> No conflicts in these groups.
        </p>
      ) : (
        <ul className="checks">
          {groups.map((g) => {
            const meta = GROUP_ISSUES[g.kind]!;
            const isOpen = open === g.kind;
            return (
              <li key={g.kind} className={`check check-${meta.tone}`}>
                <button type="button" className="check-head" onClick={() => setOpen(isOpen ? null : g.kind)} aria-expanded={isOpen}>
                  {meta.tone !== 'info' && <IconWarning size={14} />}
                  <span className="check-title">{meta.title}</span>
                  <span className="count-pill">{g.items.length}</span>
                </button>
                {isOpen && (
                  <ul className="check-items">
                    {g.items.map((it, i) => (
                      <li key={i} onPointerEnter={() => onHighlight(it.students)} onPointerLeave={() => onHighlight([])}>
                        {it.students.map((id) => (byId.get(id) ? fullName(byId.get(id)!) : '?')).join(' & ')}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="hint">Right-click a student, or use the lock, to keep them in their group when sorting.</p>
    </section>
  );
}

/** Group plan for the printable sheet. */
export function groupsForExport(plan: GroupPlan | undefined, cls: ClassGroup) {
  const byId = new Map(cls.students.map((s) => [s.id, s]));
  return validGroups(plan, cls).map((g) => ({ name: g.name, members: g.members.map((m) => fullName(byId.get(m)!)) }));
}
