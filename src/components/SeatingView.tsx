import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClassGroup, Room, Student } from '../types';
import { useStore } from '../store/store';
import {
  applyAssignments,
  clearSeating,
  currentClass,
  currentRoom,
  findPlan,
  fullName,
  placeStudent,
  relationBetween,
  setAutoSortSettings,
  toggleLock,
  updateStudent,
  validAssignments,
} from '../store/actions';
import { CHAIR_D, CHAIR_W, roomSeats, tableNumbers, type Seat } from '../lib/geometry';
import { ISSUE_TEXT, SeatSolver, buildSolverInput, evaluatePlan, type Issue, type IssueKind, type SolverResult } from '../lib/solver';
import { DEFAULT_AUTOSORT } from '../lib/templates';
import { ACADEMIC_LEGEND, C, DISRUPTION_LEGEND, FONT, academicColor, disruptionColor } from '../lib/theme';
import { useViewport } from './canvas/useViewport';
import { RoomFloor, TableShape } from './canvas/RoomShapes';
import { Button, IconButton, Pips, Segmented, Slider, Toggle, isTypingTarget } from './ui';
import { IconBroom, IconClose, IconLock, IconSearch, IconSparkle, IconUnlock, IconWarning } from './icons';
import type { AcademicMode, ColorBy, Effort } from '../types';

const CHIP_W = 58;
const CHIP_H = 32;
const CHIP_TEXT_W = 50;

/** Squeeze long names to fit the chip instead of cutting them off. */
function fitProps(text: string, fontSize: number, max = CHIP_TEXT_W) {
  const est = text.length * fontSize * 0.57;
  return est > max ? { textLength: max, lengthAdjust: 'spacingAndGlyphs' as const } : {};
}

export function shortName(s: Student) {
  const last = s.lastName ? ` ${s.lastName.slice(0, 1)}.` : '';
  return `${s.firstName}${last}`.trim() || '—';
}

export function chipFill(s: Student, colorBy: ColorBy) {
  if (colorBy === 'disruption') return disruptionColor(s.disruption);
  if (colorBy === 'academic') return academicColor(s.academic);
  return C.chip;
}

interface DragState {
  studentId: string;
  x: number;
  y: number;
  overSeat: string | null;
  overBench: boolean;
}

/** Everything the seating canvas and panels need about the current class + room. */
function usePlan(room: Room, cls: ClassGroup | undefined) {
  const project = useStore((s) => s.project);
  const settings = project.autoSort;
  return useMemo(() => {
    const seats = roomSeats(room);
    const assignments = cls ? validAssignments(project, cls.id, room.id) : {};
    const plan = cls ? findPlan(project, cls.id, room.id) : undefined;
    const locked = new Set(plan?.locked ?? []);
    const seatOfStudent = new Map(Object.entries(assignments).map(([seat, st]) => [st, seat]));
    const byId = new Map((cls?.students ?? []).map((s) => [s.id, s]));
    const input = cls ? buildSolverInput(room, cls, assignments, [...locked], settings) : null;
    const issues = input ? evaluatePlan(input, assignments) : [];
    const numbers = tableNumbers(room);
    return { seats, assignments, locked, seatOfStudent, byId, input, issues, numbers };
  }, [project, room, cls, settings]);
}

export function SeatingView() {
  const room = useStore((s) => currentRoom(s.project, s.roomId));
  const cls = useStore((s) => currentClass(s.project, s.classId));
  const autoSortOpen = useStore((s) => s.autoSortOpen);
  const data = usePlan(room, cls);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverStudent, setHoverStudent] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<string | null>(null);

  useEffect(() => setSelectedStudent(null), [cls?.id, room.id]);

  const startDrag = (e: React.PointerEvent, studentId: string) => {
    if (e.button !== 0 || !cls) return;
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    let started = false;
    const move = (ev: PointerEvent) => {
      if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      started = true;
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const seatEl = el?.closest('[data-seat-id]');
      const benchEl = el?.closest('[data-bench]');
      setDrag({
        studentId,
        x: ev.clientX,
        y: ev.clientY,
        overSeat: seatEl?.getAttribute('data-seat-id') ?? null,
        overBench: !!benchEl,
      });
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      setDrag((d) => {
        if (commit && d) {
          if (d.overSeat) placeStudent(cls.id, room.id, studentId, d.overSeat);
          else if (d.overBench) placeStudent(cls.id, room.id, studentId, null);
        }
        return null;
      });
      if (!started && commit) setSelectedStudent((cur) => (cur === studentId ? null : studentId));
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => ev.key === 'Escape' && finish(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
  };

  // Delete / Backspace sends the selected student back to the bench; L toggles the lock.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selectedStudent || !cls || isTypingTarget(document.activeElement)) return;
      if (e.key === 'Backspace' || e.key === 'Delete') placeStudent(cls.id, room.id, selectedStudent, null);
      if (e.key === 'l' || e.key === 'L') toggleLock(cls.id, room.id, selectedStudent);
      if (e.key === 'Escape') setSelectedStudent(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedStudent, cls, room.id]);

  const dragStudent = drag ? data.byId.get(drag.studentId) : undefined;
  const colorBy = useStore((s) => s.colorBy);

  return (
    <div className={`workspace ${drag ? 'is-dragging' : ''}`}>
      <aside className="sidebar sidebar-left">
        <PlanPicker />
        {cls ? (
          <Bench cls={cls} data={data} onStartDrag={startDrag} dragOver={!!drag?.overBench} onHover={setHoverStudent} />
        ) : (
          <section className="panel">
            <p className="empty-note">Add a class in the Classes tab, or import one from a CSV file, to start seating students.</p>
            <Button variant="primary" onClick={() => useStore.setState({ mode: 'classes' })}>
              Go to Classes
            </Button>
          </section>
        )}
        <DisplayOptions />
      </aside>
      <main className="canvas-wrap">
        <SeatingCanvas
          room={room}
          cls={cls}
          data={data}
          drag={drag}
          onStartDrag={startDrag}
          hoverStudent={hoverStudent}
          onHover={setHoverStudent}
          highlight={highlight}
          selectedStudent={selectedStudent}
        />
      </main>
      <aside className="sidebar sidebar-right">
        {autoSortOpen && cls ? (
          <AutoSortPanel room={room} cls={cls} data={data} />
        ) : (
          <>
            {cls && selectedStudent && data.byId.get(selectedStudent) && (
              <StudentCard cls={cls} room={room} student={data.byId.get(selectedStudent)!} data={data} onClose={() => setSelectedStudent(null)} />
            )}
            {cls && <ChecksPanel cls={cls} issues={data.issues} onHighlight={setHighlight} />}
          </>
        )}
      </aside>
      {drag && dragStudent && (
        <div className="drag-ghost" style={{ left: drag.x, top: drag.y, background: chipFill(dragStudent, colorBy) }}>
          {fullName(dragStudent)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Left sidebar
// ---------------------------------------------------------------------------

function PlanPicker() {
  const classes = useStore((s) => s.project.classes);
  const rooms = useStore((s) => s.project.rooms);
  const classId = useStore((s) => s.classId);
  const roomId = useStore((s) => s.roomId);
  return (
    <section className="panel">
      <div className="form-row">
        <label className="field-label" htmlFor="pick-class">
          Class
        </label>
        <select id="pick-class" className="field" value={classId ?? ''} onChange={(e) => useStore.setState({ classId: e.target.value })} disabled={!classes.length}>
          {classes.length === 0 && <option value="">No classes yet</option>}
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.students.length})
            </option>
          ))}
        </select>
      </div>
      <div className="form-row">
        <label className="field-label" htmlFor="pick-room">
          Room
        </label>
        <select id="pick-room" className="field" value={roomId} onChange={(e) => useStore.setState({ roomId: e.target.value })}>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({roomSeats(r).length} seats)
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}

function Bench({
  cls,
  data,
  onStartDrag,
  dragOver,
  onHover,
}: {
  cls: ClassGroup;
  data: ReturnType<typeof usePlan>;
  onStartDrag: (e: React.PointerEvent, id: string) => void;
  dragOver: boolean;
  onHover: (id: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const colorBy = useStore((s) => s.colorBy);
  const roomId = useStore((s) => s.roomId);
  const unseated = cls.students
    .filter((s) => !data.seatOfStudent.has(s.id))
    .filter((s) => !q || fullName(s).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  const seated = data.seatOfStudent.size;
  const total = cls.students.length;
  const seatCount = data.seats.length;

  return (
    <section className={`panel panel-grow bench ${dragOver ? 'is-drop-target' : ''}`} data-bench>
      <div className="panel-head">
        <h3 className="panel-title">Not seated</h3>
        <span className="count-pill">{total - seated}</span>
      </div>
      <p className="stat-line">
        {seated} of {total} seated, {seatCount} seats
        {total > seatCount && <span className="text-bad"> ({total - seatCount} too few)</span>}
      </p>
      <div className="button-row">
        <Button variant="primary" onClick={() => useStore.setState({ autoSortOpen: true })} disabled={!total}>
          <IconSparkle /> Auto sort…
        </Button>
        <Button
          onClick={() => clearSeating(cls.id, roomId)}
          disabled={!seated}
          title="Send everyone back here (locked students stay)"
        >
          <IconBroom /> Clear
        </Button>
      </div>
      {total - seated > 6 && (
        <div className="search">
          <IconSearch />
          <input className="field" placeholder="Find a student" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        </div>
      )}
      <ul className="bench-list">
        {unseated.map((s) => (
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
        {total > 0 && unseated.length === 0 && !q && <li className="empty-note">Everyone has a seat. Drag a student here to unseat them.</li>}
      </ul>
    </section>
  );
}

export function DisplayOptions({ groups = false }: { groups?: boolean }) {
  const colorBy = useStore((s) => s.colorBy);
  const showRelations = useStore((s) => s.showRelations);
  const showNeighbors = useStore((s) => s.showNeighbors);
  const legend = colorBy === 'disruption' ? DISRUPTION_LEGEND : colorBy === 'academic' ? ACADEMIC_LEGEND : null;
  return (
    <section className="panel">
      <h3 className="panel-title">Display</h3>
      <div className="form-row">
        <label className="field-label">Colour students by</label>
        <Segmented<ColorBy>
          size="sm"
          value={colorBy}
          onChange={(v) => useStore.setState({ colorBy: v })}
          options={[
            { value: 'none', label: 'None' },
            { value: 'disruption', label: 'Disruption' },
            { value: 'academic', label: 'Academic' },
          ]}
        />
      </div>
      {legend && (
        <div className="legend">
          <span>{colorBy === 'disruption' ? 'Calm' : 'Support'}</span>
          {legend.map((l) => (
            <span key={l.label} className="legend-swatch" style={{ background: l.color }} title={l.label}>
              {l.label}
            </span>
          ))}
          <span>{colorBy === 'disruption' ? 'Disruptive' : 'Advanced'}</span>
        </div>
      )}
      {groups ? (
        <Toggle checked={showRelations} onChange={(v) => useStore.setState({ showRelations: v })} label="Show relationships" hint="Marks students who are compatible (green) or incompatible (red) with someone in their group." />
      ) : (
        <>
          <Toggle checked={showRelations} onChange={(v) => useStore.setState({ showRelations: v })} label="Show relationships" hint="Marks compatible (green) and incompatible (red) neighbours." />
          <Toggle checked={showNeighbors} onChange={(v) => useStore.setState({ showNeighbors: v })} label="Show who counts as a neighbour" />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

function SeatingCanvas({
  room,
  cls,
  data,
  drag,
  onStartDrag,
  hoverStudent,
  onHover,
  highlight,
  selectedStudent,
}: {
  room: Room;
  cls: ClassGroup | undefined;
  data: ReturnType<typeof usePlan>;
  drag: DragState | null;
  onStartDrag: (e: React.PointerEvent, id: string) => void;
  hoverStudent: string | null;
  onHover: (id: string | null) => void;
  highlight: string[];
  selectedStudent: string | null;
}) {
  const { svgRef, view, startPan, spaceDown } = useViewport(room, true);
  const colorBy = useStore((s) => s.colorBy);
  const showRelations = useStore((s) => s.showRelations);
  const showNeighbors = useStore((s) => s.showNeighbors);
  const s = view.scale;

  useEffect(() => {
    useStore.setState({ zoom: view.scale });
  }, [view.scale]);

  const seatById = useMemo(() => new Map(data.seats.map((x) => [x.id, x])), [data.seats]);
  const neighborLines = data.input?.neighbors ?? [];
  const focus = drag?.studentId ?? hoverStudent ?? selectedStudent;
  const highlightSet = new Set(highlight);

  // Relationship lines between seated neighbours.
  const relationLines: { a: Seat; b: Seat; type: 'compatible' | 'incompatible' }[] = [];
  if (cls && showRelations && data.input) {
    for (const [i, j] of neighborLines) {
      const sa = data.assignments[data.seats[i].id];
      const sb = data.assignments[data.seats[j].id];
      if (!sa || !sb) continue;
      const rel = relationBetween(cls, sa, sb);
      if (rel) relationLines.push({ a: data.seats[i], b: data.seats[j], type: rel });
    }
  }

  // Lines from the focused student to everyone they have a relation with.
  const focusLines: { a: Seat; b: Seat; type: 'compatible' | 'incompatible' }[] = [];
  const related = new Map<string, 'compatible' | 'incompatible'>();
  if (cls && focus) {
    for (const r of cls.relations) {
      const other = r.a === focus ? r.b : r.b === focus ? r.a : null;
      if (!other) continue;
      related.set(other, r.type);
      const sa = data.seatOfStudent.get(focus);
      const sb = data.seatOfStudent.get(other);
      if (sa && sb) focusLines.push({ a: seatById.get(sa)!, b: seatById.get(sb)!, type: r.type });
    }
  }

  return (
    <div className={`canvas ${spaceDown ? 'is-panning' : ''}`}>
      <svg
        ref={svgRef}
        className="canvas-svg"
        data-canvas="seating"
        onPointerDown={(e) => startPan(e, true)}
      >
        <rect data-export="hide" x={0} y={0} width="100%" height="100%" fill={C.paper} />
        <g data-world transform={`translate(${view.tx} ${view.ty}) scale(${s})`}>
          <RoomFloor room={room} />
          {room.tables.map((t) => (
            <TableShape key={t.id} table={t} chairs={false} number={data.numbers.get(t.id)} />
          ))}

          {showNeighbors &&
            neighborLines.map(([i, j]) => (
              <line
                key={`n${i}-${j}`}
                data-export="hide"
                x1={data.seats[i].x}
                y1={data.seats[i].y}
                x2={data.seats[j].x}
                y2={data.seats[j].y}
                stroke={C.accent}
                strokeOpacity={0.35}
                strokeWidth={2 / s}
                strokeDasharray={`${4 / s} ${3 / s}`}
              />
            ))}

          {/* Seats (drop targets) */}
          {data.seats.map((seat) => {
            const over = drag?.overSeat === seat.id;
            const occupied = !!data.assignments[seat.id];
            return (
              <rect
                key={seat.id}
                data-seat-id={seat.id}
                x={-CHAIR_W / 2}
                y={-CHAIR_D / 2}
                width={CHAIR_W}
                height={CHAIR_D}
                rx={9}
                transform={`translate(${seat.x} ${seat.y}) rotate(${seat.angle})`}
                fill={over ? C.accentSoft : occupied ? C.chair : C.chairEmpty}
                stroke={over ? C.accent : C.chairEdge}
                strokeWidth={over ? 2.5 : 1.2}
                strokeDasharray={occupied || over ? undefined : '4 3'}
              />
            );
          })}

          {/* Students */}
          {cls &&
            data.seats.map((seat) => {
              const sid = data.assignments[seat.id];
              if (!sid) return null;
              const st = data.byId.get(sid);
              if (!st) return null;
              const isDragged = drag?.studentId === sid;
              const rel = related.get(sid);
              const isLocked = data.locked.has(sid);
              const isFocus = focus === sid;
              const isHighlighted = highlightSet.has(sid);
              const ring = isFocus ? C.accent : rel === 'incompatible' ? C.bad : rel === 'compatible' ? C.good : isHighlighted ? C.snap : null;
              return (
                <g
                  key={sid}
                  className="chip"
                  data-seat-id={seat.id}
                  transform={`translate(${seat.x} ${seat.y})`}
                  opacity={isDragged ? 0.35 : 1}
                  onPointerDown={(e) => onStartDrag(e, sid)}
                  onPointerEnter={() => onHover(sid)}
                  onPointerLeave={() => onHover(null)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    toggleLock(cls.id, room.id, sid);
                  }}
                >
                  <title>
                    {fullName(st)}: disruption {st.disruption}, academic {st.academic}
                    {isLocked ? ' (locked)' : ''}
                  </title>
                  {ring && (
                    <rect
                      data-export="hide"
                      x={-CHIP_W / 2 - 4}
                      y={-CHIP_H / 2 - 4}
                      width={CHIP_W + 8}
                      height={CHIP_H + 8}
                      rx={9}
                      fill="none"
                      stroke={ring}
                      strokeWidth={3}
                    />
                  )}
                  <rect
                    x={-CHIP_W / 2}
                    y={-CHIP_H / 2}
                    width={CHIP_W}
                    height={CHIP_H}
                    rx={6}
                    fill={chipFill(st, colorBy)}
                    stroke={isLocked ? C.ink : C.chipEdge}
                    strokeWidth={isLocked ? 1.8 : 1}
                  />
                  <text
                    x={0}
                    y={st.lastName ? -4.5 : 0.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontFamily={FONT}
                    fontSize={11.5}
                    fontWeight={600}
                    fill={C.ink}
                    style={{ pointerEvents: 'none', userSelect: 'none' }}
                    {...fitProps(st.firstName || st.lastName, 11.5, isLocked ? CHIP_TEXT_W - 10 : CHIP_TEXT_W)}
                  >
                    {st.firstName || st.lastName}
                  </text>
                  {st.lastName && st.firstName && (
                    <text
                      x={0}
                      y={8}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontFamily={FONT}
                      fontSize={8.5}
                      fill={C.ink}
                      fillOpacity={0.68}
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                      {...fitProps(st.lastName, 8.5)}
                    >
                      {st.lastName}
                    </text>
                  )}
                  {isLocked && (
                    <g transform={`translate(${CHIP_W / 2 - 6} ${-8})`} style={{ pointerEvents: 'none' }}>
                      <rect x={-3.5} y={0} width={7} height={5.5} rx={1} fill={C.ink} />
                      <path d="M -2 0 V -1.8 A 2 2 0 0 1 2 -1.8 V 0" fill="none" stroke={C.ink} strokeWidth={1.1} />
                    </g>
                  )}
                </g>
              );
            })}

          {relationLines.map((l, i) => {
            const mx = (l.a.x + l.b.x) / 2;
            const my = (l.a.y + l.b.y) / 2;
            const bad = l.type === 'incompatible';
            return (
              <g key={`r${i}`} data-export="hide" transform={`translate(${mx} ${my})`} style={{ pointerEvents: 'none' }}>
                <title>{bad ? 'Incompatible neighbours' : 'Compatible neighbours'}</title>
                <circle r={7.5} fill={bad ? C.bad : C.good} stroke="#fff" strokeWidth={1.5} />
                {bad ? (
                  <path d="M -2.8 -2.8 L 2.8 2.8 M 2.8 -2.8 L -2.8 2.8" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" />
                ) : (
                  <path d="M -3.2 0.2 L -1 2.6 L 3.4 -2.4" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
                )}
              </g>
            );
          })}

          {focusLines.map((l, i) => (
            <line
              key={`f${i}`}
              data-export="hide"
              x1={l.a.x}
              y1={l.a.y}
              x2={l.b.x}
              y2={l.b.y}
              stroke={l.type === 'incompatible' ? C.bad : C.good}
              strokeWidth={2 / s}
              strokeDasharray={`${6 / s} ${4 / s}`}
              style={{ pointerEvents: 'none' }}
            />
          ))}
        </g>
      </svg>
      {data.seats.length === 0 && (
        <div className="canvas-empty">
          <p>This room has no seats yet. Add tables in Room layout.</p>
          <Button onClick={() => useStore.setState({ mode: 'layout' })}>Open Room layout</Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Right sidebar
// ---------------------------------------------------------------------------

function StudentCard({
  cls,
  room,
  student,
  data,
  onClose,
}: {
  cls: ClassGroup;
  room: Room;
  student: Student;
  data: ReturnType<typeof usePlan>;
  onClose: () => void;
}) {
  const locked = data.locked.has(student.id);
  const seatId = data.seatOfStudent.get(student.id);
  const seat = seatId ? data.seats.find((x) => x.id === seatId) : undefined;
  const tableNo = seat ? data.numbers.get(seat.tableId) : undefined;
  const rels = cls.relations
    .filter((r) => r.a === student.id || r.b === student.id)
    .map((r) => ({ other: data.byId.get(r.a === student.id ? r.b : r.a), type: r.type }))
    .filter((x) => x.other);
  return (
    <section className="panel student-card">
      <div className="panel-head">
        <h3 className="panel-title">{fullName(student)}</h3>
        <IconButton label="Close" onClick={onClose}>
          <IconClose />
        </IconButton>
      </div>
      <p className="stat-line">{seat ? `Table ${tableNo ?? '–'}` : 'Not seated'}</p>
      <div className="form-row">
        <label className="field-label">Disruption</label>
        <Pips label="Disruption" value={student.disruption} min={0} max={5} color={disruptionColor} onChange={(v) => updateStudent(cls.id, student.id, { disruption: v })} />
      </div>
      <div className="form-row">
        <label className="field-label">Academic level</label>
        <Pips label="Academic level" value={student.academic} min={1} max={5} color={academicColor} onChange={(v) => updateStudent(cls.id, student.id, { academic: v })} />
      </div>
      {rels.length > 0 && (
        <ul className="rel-list">
          {rels.map((r) => (
            <li key={r.other!.id} className={`rel rel-${r.type}`}>
              {r.type === 'compatible' ? 'Works well with' : 'Keep apart from'} {fullName(r.other!)}
            </li>
          ))}
        </ul>
      )}
      {student.notes && <p className="note">{student.notes}</p>}
      <div className="button-row">
        <Button onClick={() => toggleLock(cls.id, room.id, student.id)} disabled={!seat} title="Locked students stay put when you auto sort (L)">
          {locked ? <IconUnlock /> : <IconLock />} {locked ? 'Unlock seat' : 'Lock seat'}
        </Button>
        <Button onClick={() => placeStudent(cls.id, room.id, student.id, null)} disabled={!seat}>
          Unseat
        </Button>
      </div>
    </section>
  );
}

const ISSUE_ORDER: IssueKind[] = ['unseated', 'incompatible-neighbors', 'incompatible-group', 'disruptive-neighbors', 'compatible-apart', 'isolated'];

function ChecksPanel({ cls, issues, onHighlight }: { cls: ClassGroup; issues: Issue[]; onHighlight: (ids: string[]) => void }) {
  const byId = new Map(cls.students.map((s) => [s.id, s]));
  const groups = ISSUE_ORDER.map((k) => ({ kind: k, items: issues.filter((i) => i.kind === k) })).filter((g) => g.items.length);
  const [open, setOpen] = useState<IssueKind | null>(null);
  return (
    <section className="panel panel-grow">
      <h3 className="panel-title">Plan check</h3>
      {groups.length === 0 ? (
        <p className="empty-note">
          <span className="ok-dot" /> No conflicts in this arrangement.
        </p>
      ) : (
        <ul className="checks">
          {groups.map((g) => {
            const meta = ISSUE_TEXT[g.kind];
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
      <p className="hint">Click a student to see their details. Right-click a student to lock their seat.</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Auto sort
// ---------------------------------------------------------------------------

class Cancelled extends Error {}

export const ACADEMIC_MODES: { value: AcademicMode; label: string; hint?: string }[] = [
  { value: 'off', label: 'Ignore' },
  { value: 'balanced', label: 'Balance table groups', hint: 'Each group gets a similar average level.' },
  { value: 'mixed', label: 'Mix levels', hint: 'Stronger students next to students who need support.' },
  { value: 'similar', label: 'Seat similar levels together', hint: 'Neighbours have close levels.' },
];

function AutoSortPanel({ room, cls, data }: { room: Room; cls: ClassGroup; data: ReturnType<typeof usePlan> }) {
  const st = useStore((s) => s.project.autoSort);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<SolverResult | null>(null);
  const cancelRef = useRef(false);
  const set = setAutoSortSettings;
  const lockedCount = [...data.locked].filter((id) => data.seatOfStudent.has(id)).length;
  const relCount = cls.relations.length;
  const hasIncompat = cls.relations.some((r) => r.type === 'incompatible');
  const hasCompat = cls.relations.some((r) => r.type === 'compatible');

  useEffect(() => setResult(null), [cls.id, room.id]);

  const run = async () => {
    if (progress !== null) return;
    cancelRef.current = false;
    setProgress(0);
    setResult(null);
    const input = buildSolverInput(room, cls, data.assignments, [...data.locked], st, (Date.now() & 0x7fffffff) ^ 0x5bd1e995);
    const solver = new SeatSolver(input);
    let last = performance.now();
    try {
      const res = await solver.run(async (f) => {
        if (cancelRef.current) throw new Cancelled();
        const now = performance.now();
        if (now - last > 30) {
          setProgress(f);
          last = now;
          await new Promise((r) => setTimeout(r, 0));
        }
      });
      applyAssignments(cls.id, room.id, res.seats);
      setResult(res);
    } catch (e) {
      if (!(e instanceof Cancelled)) useStore.getState().toast(`Auto sort failed: ${(e as Error).message}`, 'error');
    } finally {
      setProgress(null);
    }
  };

  const issueCount = (k: IssueKind) => result?.issues.filter((i) => i.kind === k).length ?? 0;

  return (
    <div className="autosort">
      <section className="panel">
        <div className="panel-head">
          <h3 className="panel-title">Auto sort</h3>
          <IconButton label="Close auto sort" onClick={() => useStore.setState({ autoSortOpen: false })}>
            <IconClose />
          </IconButton>
        </div>
        <p className="stat-line">
          {cls.students.length} students, {data.seats.length} seats, {relCount} {relCount === 1 ? 'relationship' : 'relationships'}
          {lockedCount > 0 && `, ${lockedCount} locked`}
        </p>
        <div className="form-row">
          <Segmented<'fresh' | 'improve'>
            value={st.startFresh ? 'fresh' : 'improve'}
            onChange={(v) => set({ startFresh: v === 'fresh' })}
            options={[
              { value: 'fresh', label: 'New arrangement' },
              { value: 'improve', label: 'Improve current' },
            ]}
          />
        </div>
        {progress !== null ? (
          <div className="progress-wrap">
            <div className="progress">
              <div className="progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <Button size="sm" onClick={() => (cancelRef.current = true)}>
              Stop
            </Button>
          </div>
        ) : (
          <Button variant="primary" className="btn-block" onClick={run} disabled={!cls.students.length || !data.seats.length}>
            <IconSparkle /> {result ? 'Try another arrangement' : 'Sort students'}
          </Button>
        )}
        {result && (
          <div className="result">
            <p>
              Seated {Object.keys(result.seats).length} of {cls.students.length} students.
              {lockedCount > 0 && ` ${lockedCount} locked ${lockedCount === 1 ? 'student' : 'students'} kept in place.`}
            </p>
            <ul className="result-list">
              {hasIncompat && (
                <li className={issueCount('incompatible-neighbors') ? 'text-bad' : 'text-good'}>
                  {issueCount('incompatible-neighbors') === 0 ? 'No incompatible neighbours' : `${issueCount('incompatible-neighbors')} incompatible pairs still side by side`}
                </li>
              )}
              {hasCompat && (
                <li>
                  {cls.relations.filter((r) => r.type === 'compatible').length - issueCount('compatible-apart')} of {cls.relations.filter((r) => r.type === 'compatible').length} compatible pairs together
                </li>
              )}
              {issueCount('disruptive-neighbors') > 0 && <li>{issueCount('disruptive-neighbors')} pairs of disruptive students side by side</li>}
              {issueCount('unseated') > 0 && <li className="text-bad">{issueCount('unseated')} students without a seat</li>}
            </ul>
            <Button size="sm" variant="ghost" onClick={() => useStore.getState().undo()}>
              Undo auto sort
            </Button>
          </div>
        )}
      </section>

      <section className="panel">
        <h4 className="sub-title">Relationships</h4>
        <Slider label="Keep incompatible students apart" value={st.incompatibleWeight} onChange={(v) => set({ incompatibleWeight: v })} disabled={st.incompatibleHard} format={(v) => (st.incompatibleHard ? 'Always' : v === 0 ? 'Off' : String(v))} />
        <Toggle checked={st.incompatibleHard} onChange={(v) => set({ incompatibleHard: v })} label="Never seat them as neighbours" />
        <Toggle checked={st.incompatibleSeparateGroups} onChange={(v) => set({ incompatibleSeparateGroups: v })} label="Keep them off the same table group" hint="Tables pushed together count as one group." />
        <Slider label="Seat compatible students together" value={st.compatibleWeight} onChange={(v) => set({ compatibleWeight: v })} />
      </section>

      <section className="panel">
        <h4 className="sub-title">Disruption</h4>
        <Slider label="Spread disruptive students out" value={st.disruptionSpreadWeight} onChange={(v) => set({ disruptionSpreadWeight: v })} />
        <Slider label="Seat disruptive students near the front" value={st.disruptionFrontWeight} onChange={(v) => set({ disruptionFrontWeight: v })} hint="The front is the teacher desk or board, otherwise the top wall." />
      </section>

      <section className="panel">
        <h4 className="sub-title">Academic level</h4>
        <div className="choice-list" role="radiogroup" aria-label="Academic level">
          {ACADEMIC_MODES.map((m) => (
            <label key={m.value} className={`choice ${st.academicMode === m.value ? 'is-on' : ''}`}>
              <input type="radio" name="academic-mode" checked={st.academicMode === m.value} onChange={() => set({ academicMode: m.value })} />
              <span className="choice-text">
                <span className="choice-title">{m.label}</span>
                {m.hint && <span className="choice-hint">{m.hint}</span>}
              </span>
            </label>
          ))}
        </div>
        <Slider label="Strength" value={st.academicWeight} onChange={(v) => set({ academicWeight: v })} disabled={st.academicMode === 'off'} />
      </section>

      <section className="panel">
        <h4 className="sub-title">Seats and placement</h4>
        <Slider label="Fill the front first" value={st.fillFrontWeight} onChange={(v) => set({ fillFrontWeight: v })} hint="Used when there are more seats than students." />
        <Slider label="Avoid students sitting alone" value={st.avoidIsolatedWeight} onChange={(v) => set({ avoidIsolatedWeight: v })} />
        <Slider label="Keep students in their current seats" value={st.stabilityWeight} onChange={(v) => set({ stabilityWeight: v })} />
        <Slider
          label="Neighbour distance"
          min={50}
          max={250}
          step={5}
          value={st.neighborDistance}
          onChange={(v) => set({ neighborDistance: v })}
          format={(v) => `${v} cm`}
          hint="Seats closer than this count as neighbours. Turn on “Show who counts as a neighbour” to check."
        />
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
    </div>
  );
}
