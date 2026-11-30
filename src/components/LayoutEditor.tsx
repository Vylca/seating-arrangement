import { useEffect, useMemo, useState } from 'react';
import type { Table } from '../types';
import { useStore } from '../store/store';
import {
  addRoom,
  addTable,
  currentRoom,
  deleteRoom,
  deleteTables,
  duplicateRoom,
  duplicateTables,
  nudgeTables,
  rotateTables,
  updateRoom,
  updateTable,
} from '../store/actions';
import {
  CHAIR_D,
  CHAIR_OFFSET,
  boundsOf,
  dist,
  normalizeAngle,
  overlappingTables,
  roomSeats,
  seatCount,
  tablePolygon,
  tablesInGroupOf,
  tableSeats,
} from '../lib/geometry';
import { computeSnap, snapRotation, type SnapGuide } from '../lib/snapping';
import {
  BUILT_IN_FURNITURE,
  ROOM_PRESETS,
  SECTION_NAMES,
  defFromTable,
  defHint,
  tableFromDef,
  type FurnitureDef,
  type FurnitureSection,
} from '../lib/templates';
import { findFurniture, useLibrary } from '../store/library';
import { uid } from '../lib/ids';
import { C, FONT } from '../lib/theme';
import { isMac, modKey } from '../lib/platform';
import { useViewport, viewportCenter } from './canvas/useViewport';
import { RoomFloor, TableShape } from './canvas/RoomShapes';
import { Button, IconButton, Menu, MenuItem, NumberField, Stepper, TextField, isTypingTarget } from './ui';
import {
  IconChevronDown,
  IconCopy,
  IconPencil,
  IconPlus,
  IconRotateLeft,
  IconRotateRight,
  IconSelectGroup,
  IconTrash,
} from './icons';

const GRID = 5;
const SNAP_PX = 12;

function trackPointer(onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void) {
  const move = (e: PointerEvent) => onMove(e);
  const up = (e: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    onUp(e);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function LayoutEditor() {
  const room = useStore((s) => currentRoom(s.project, s.roomId));
  const selection = useStore((s) => s.selection);

  // Keyboard shortcuts for the layout canvas.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement) || document.querySelector('.modal-backdrop')) return;
      const sel = useStore.getState().selection;
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Escape') useStore.setState({ selection: [] });
      if (!sel.length || mod) return;
      const step = e.shiftKey ? 10 : 1;
      switch (e.key) {
        case 'Backspace':
        case 'Delete':
          e.preventDefault();
          deleteTables(sel);
          break;
        case 'ArrowLeft':
          e.preventDefault();
          nudgeTables(sel, -step, 0);
          break;
        case 'ArrowRight':
          e.preventDefault();
          nudgeTables(sel, step, 0);
          break;
        case 'ArrowUp':
          e.preventDefault();
          nudgeTables(sel, 0, -step);
          break;
        case 'ArrowDown':
          e.preventDefault();
          nudgeTables(sel, 0, step);
          break;
        case 'r':
        case 'R':
          rotateTables(sel, e.shiftKey ? -90 : 90);
          break;
        case '[':
          rotateTables(sel, -15);
          break;
        case ']':
          rotateTables(sel, 15);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="workspace">
      <aside className="sidebar sidebar-left">
        <FurniturePalette />
        <RoomList />
      </aside>
      <main className="canvas-wrap">
        <LayoutCanvas />
      </main>
      <aside className="sidebar sidebar-right">
        <Inspector key={selection.join(',')} roomId={room.id} />
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

function LayoutCanvas() {
  const room = useStore((s) => currentRoom(s.project, s.roomId));
  const selection = useStore((s) => s.selection);
  const gridSnap = useStore((s) => s.gridSnap);
  const edgeSnap = useStore((s) => s.edgeSnap);
  const { svgRef, view, toWorld, startPan, spaceDown } = useViewport(room, true);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [rotating, setRotating] = useState<{ id: string; angle: number } | null>(null);
  const [dropHint, setDropHint] = useState(false);
  const overlaps = useMemo(() => overlappingTables(room), [room]);
  const selSet = useMemo(() => new Set(selection), [selection]);

  useEffect(() => {
    useStore.setState({ zoom: view.scale });
    const rect = svgRef.current?.getBoundingClientRect();
    if (rect) viewportCenter.current = { x: (rect.width / 2 - view.tx) / view.scale, y: (rect.height / 2 - view.ty) / view.scale };
  }, [view, svgRef]);

  const onTablePointerDown = (e: React.PointerEvent, t: Table) => {
    if (startPan(e)) return;
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = useStore.getState();
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const wasSelected = st.selection.includes(t.id);
    let sel = st.selection;
    if (additive) {
      sel = wasSelected ? sel.filter((id) => id !== t.id) : [...sel, t.id];
      useStore.setState({ selection: sel });
      if (wasSelected) return;
    } else if (!wasSelected) {
      sel = [t.id];
      useStore.setState({ selection: sel });
    }

    const start = toWorld(e.clientX, e.clientY);
    const snapshot = currentRoom();
    const ids = new Set(sel);
    const moving = snapshot.tables.filter((x) => ids.has(x.id));
    const stationary = snapshot.tables.filter((x) => !ids.has(x.id));
    const orig = new Map(moving.map((m) => [m.id, { x: m.x, y: m.y }]));
    const primary = snapshot.tables.find((x) => x.id === t.id)!;
    const threshold = SNAP_PX / view.scale;
    let moved = false;

    trackPointer(
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
        if (!moved) {
          moved = true;
          useStore.getState().beginGesture();
        }
        const p = toWorld(ev.clientX, ev.clientY);
        const off = { x: p.x - start.x, y: p.y - start.y };
        const free = ev.altKey;
        if (gridSnap && !free) {
          off.x = Math.round((primary.x + off.x) / GRID) * GRID - primary.x;
          off.y = Math.round((primary.y + off.y) / GRID) * GRID - primary.y;
        }
        let g: SnapGuide[] = [];
        if (edgeSnap && !free) {
          const r = computeSnap(moving, stationary, snapshot, off, threshold);
          off.x += r.dx;
          off.y += r.dy;
          g = r.guides;
        }
        setGuides(g);
        useStore.getState().updateTransient((d) => {
          const r = d.rooms.find((x) => x.id === snapshot.id);
          if (!r) return;
          for (const tb of r.tables) {
            const o = orig.get(tb.id);
            if (!o) continue;
            tb.x = round2(o.x + off.x);
            tb.y = round2(o.y + off.y);
          }
        });
      },
      () => {
        setGuides([]);
        if (moved) useStore.getState().endGesture();
        else if (!additive && wasSelected && sel.length > 1) useStore.setState({ selection: [t.id] });
      },
    );
  };

  const onRotatePointerDown = (e: React.PointerEvent, t: Table) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    useStore.getState().beginGesture();
    const roomId = room.id;
    const others = room.tables.filter((o) => o.id !== t.id && dist(o, t) < 600 && o.shape === 'rect').map((o) => o.rotation);
    trackPointer(
      (ev) => {
        const p = toWorld(ev.clientX, ev.clientY);
        let a = normalizeAngle((Math.atan2(p.y - t.y, p.x - t.x) * 180) / Math.PI + 90);
        if (!ev.altKey) a = snapRotation(a, others);
        a = Math.round(a * 10) / 10;
        setRotating({ id: t.id, angle: a });
        useStore.getState().updateTransient((d) => {
          const tb = d.rooms.find((r) => r.id === roomId)?.tables.find((x) => x.id === t.id);
          if (tb) tb.rotation = normalizeAngle(a);
        });
      },
      () => {
        setRotating(null);
        useStore.getState().endGesture();
      },
    );
  };

  const onBackgroundPointerDown = (e: React.PointerEvent) => {
    if (startPan(e)) return;
    if (e.button !== 0) return;
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const before = additive ? useStore.getState().selection : [];
    if (!additive) useStore.setState({ selection: [] });
    const s = toWorld(e.clientX, e.clientY);
    let moved = false;
    trackPointer(
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
        moved = true;
        const p = toWorld(ev.clientX, ev.clientY);
        const m = { x0: Math.min(s.x, p.x), y0: Math.min(s.y, p.y), x1: Math.max(s.x, p.x), y1: Math.max(s.y, p.y) };
        setMarquee(m);
        const inside = currentRoom()
          .tables.filter((t) => {
            const b = boundsOf(tablePolygon(t));
            return b.minX < m.x1 && b.maxX > m.x0 && b.minY < m.y1 && b.maxY > m.y0;
          })
          .map((t) => t.id);
        useStore.setState({ selection: [...new Set([...before, ...inside])] });
      },
      () => setMarquee(null),
    );
  };

  const onDoubleClick = (t: Table) => {
    useStore.setState({ selection: tablesInGroupOf(currentRoom(), t.id) });
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDropHint(false);
    const key = e.dataTransfer.getData('application/x-seating-template');
    const def = key ? findFurniture(key) : undefined;
    if (!def) return;
    const p = toWorld(e.clientX, e.clientY);
    const at = { x: Math.round(p.x / GRID) * GRID, y: Math.round(p.y / GRID) * GRID };
    // Snap the new table against the existing layout before inserting it.
    const probe = tableFromDef(def, at.x, at.y);
    const r = currentRoom();
    if (edgeSnap) {
      const snap = computeSnap([probe], r.tables, r, { x: 0, y: 0 }, SNAP_PX / view.scale);
      at.x += snap.dx;
      at.y += snap.dy;
    }
    addTable(def, at);
  };

  const single = selection.length === 1 ? room.tables.find((t) => t.id === selection[0]) : undefined;
  const handleDist = (t: Table) => (t.shape === 'round' ? t.w / 2 : t.h / 2) + CHAIR_OFFSET + CHAIR_D / 2 + Math.max(18, 26 / view.scale);
  const s = view.scale;

  return (
    <div
      className={`canvas ${spaceDown ? 'is-panning' : ''} ${dropHint ? 'is-drop-target' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-seating-template')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDropHint(true);
        }
      }}
      onDragLeave={() => setDropHint(false)}
      onDrop={onDrop}
    >
      <svg ref={svgRef} className="canvas-svg" data-canvas="layout" onPointerDown={onBackgroundPointerDown}>
        <rect x={0} y={0} width="100%" height="100%" fill={C.paper} />
        <g transform={`translate(${view.tx} ${view.ty}) scale(${s})`}>
          <RoomFloor room={room} />
          {room.tables.map((t) => (
            <g
              key={t.id}
              className="table-hit"
              onPointerDown={(e) => onTablePointerDown(e, t)}
              onDoubleClick={() => onDoubleClick(t)}
            >
              <TableShape table={t} selected={selSet.has(t.id)} overlapping={overlaps.has(t.id)} />
            </g>
          ))}
          {guides.map((g, i) => (
            <line
              key={i}
              x1={g.a.x}
              y1={g.a.y}
              x2={g.b.x}
              y2={g.b.y}
              stroke={C.snap}
              strokeWidth={3 / s}
              strokeLinecap="round"
            />
          ))}
          {single && (
            <g transform={`translate(${single.x} ${single.y}) rotate(${single.rotation})`}>
              <line x1={0} y1={-(single.shape === 'round' ? single.w / 2 : single.h / 2) - 4} x2={0} y2={-handleDist(single)} stroke={C.accent} strokeWidth={1.2 / s} />
              <circle
                className="rotate-handle"
                cx={0}
                cy={-handleDist(single)}
                r={7 / s}
                fill="#fff"
                stroke={C.accent}
                strokeWidth={2 / s}
                onPointerDown={(e) => onRotatePointerDown(e, single)}
              >
                <title>Drag to pivot (hold {isMac ? 'Option' : 'Alt'} for free rotation)</title>
              </circle>
            </g>
          )}
          {rotating && single && (
            <g transform={`translate(${single.x} ${single.y})`}>
              <rect x={-26 / s} y={-11 / s} width={52 / s} height={22 / s} rx={6 / s} fill={C.ink} opacity={0.88} />
              <text textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize={12 / s} fontFamily={FONT} fontWeight={600}>
                {Math.round(rotating.angle * 10) / 10}°
              </text>
            </g>
          )}
          {marquee && (
            <rect
              x={marquee.x0}
              y={marquee.y0}
              width={marquee.x1 - marquee.x0}
              height={marquee.y1 - marquee.y0}
              fill={C.accentSoft}
              stroke={C.accent}
              strokeWidth={1 / s}
            />
          )}
        </g>
      </svg>
      {room.tables.length === 0 && (
        <div className="canvas-empty">
          <p>Drag furniture from the left onto the room, or click an item to add it.</p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

function TemplateIcon({ def }: { def: FurnitureDef }) {
  const t = useMemo(() => tableFromDef(def, 0, 0), [def]);
  const pts = [...tablePolygon(t), ...tableSeats(t).flatMap((s) => [{ x: s.x - 22, y: s.y - 22 }, { x: s.x + 22, y: s.y + 22 }])];
  const b = boundsOf(pts);
  const pad = 6;
  return (
    <svg viewBox={`${b.minX - pad} ${b.minY - pad} ${b.maxX - b.minX + pad * 2} ${b.maxY - b.minY + pad * 2}`} className="template-icon">
      <TableShape table={{ ...t, label: t.role === 'student' ? undefined : t.label }} />
    </svg>
  );
}

const NEW_TABLE: Omit<FurnitureDef, 'key'> = {
  name: '',
  section: 'custom',
  shape: 'rect',
  role: 'student',
  w: 120,
  h: 80,
  seats: { top: 2, bottom: 2, left: 0, right: 0 },
  roundSeats: 0,
};

function addAtCenter(def: FurnitureDef) {
  const r = currentRoom();
  const c = viewportCenter.current;
  const at = c ? { ...c } : { x: r.width / 2, y: r.height / 2 };
  at.x = Math.min(r.width - 60, Math.max(60, at.x));
  at.y = Math.min(r.height - 60, Math.max(60, at.y));
  // Nudge so repeated clicks do not stack exactly.
  const taken = (x: number, y: number) => r.tables.some((t) => Math.abs(t.x - x) < 10 && Math.abs(t.y - y) < 10);
  while (taken(at.x, at.y)) {
    at.x += 30;
    at.y += 30;
  }
  addTable(def, { x: Math.round(at.x / GRID) * GRID, y: Math.round(at.y / GRID) * GRID });
}

function PaletteItem({ def, children }: { def: FurnitureDef; children?: React.ReactNode }) {
  return (
    <div className="palette-cell">
      <button
        type="button"
        className="palette-item"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-seating-template', def.key);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={() => addAtCenter(def)}
        title={`Add ${def.name} (click, or drag onto the room)`}
      >
        <TemplateIcon def={def} />
        <span className="palette-name">{def.name}</span>
        <span className="palette-hint">{defHint(def)}</span>
      </button>
      {children}
    </div>
  );
}

function FurniturePalette() {
  const custom = useLibrary((s) => s.custom);
  const sections: FurnitureSection[] = ['groups', 'desks', 'front'];
  return (
    <section className="panel">
      <h3 className="panel-title">Furniture</h3>
      <div className="palette-section">
        <div className="palette-section-head">
          <h4 className="sub-title">{SECTION_NAMES.custom}</h4>
        </div>
        <div className="palette">
          {custom.map((def) => (
            <PaletteItem key={def.key} def={def}>
              <span className="palette-actions">
                <IconButton label={`Edit ${def.name}`} onClick={() => useStore.setState({ designer: { def, isNew: false } })}>
                  <IconPencil size={13} />
                </IconButton>
                <IconButton
                  label={`Delete ${def.name}`}
                  onClick={async () => {
                    const ok = await useStore.getState().confirm({
                      title: `Delete “${def.name}”?`,
                      message: 'Tables of this type already placed in your rooms stay where they are.',
                      confirmLabel: 'Delete table type',
                      danger: true,
                    });
                    if (ok) useLibrary.getState().remove(def.key);
                  }}
                >
                  <IconTrash size={13} />
                </IconButton>
              </span>
            </PaletteItem>
          ))}
          <button
            type="button"
            className="palette-item palette-new"
            onClick={() => useStore.setState({ designer: { def: { ...NEW_TABLE, key: uid('f') }, isNew: true } })}
          >
            <IconPlus size={20} />
            <span className="palette-name">New table</span>
            <span className="palette-hint">Your size and seats</span>
          </button>
        </div>
      </div>
      {sections.map((sec) => (
        <div className="palette-section" key={sec}>
          <h4 className="sub-title">{SECTION_NAMES[sec]}</h4>
          <div className="palette">
            {BUILT_IN_FURNITURE.filter((d) => d.section === sec).map((def) => (
              <PaletteItem key={def.key} def={def} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

function RoomList() {
  const rooms = useStore((s) => s.project.rooms);
  const roomId = useStore((s) => s.roomId);
  const [renaming, setRenaming] = useState<string | null>(null);

  return (
    <section className="panel panel-grow">
      <div className="panel-head">
        <h3 className="panel-title">Rooms</h3>
        <Menu
          align="right"
          trigger={(toggle) => (
            <Button size="sm" variant="ghost" onClick={toggle}>
              <IconPlus /> New room <IconChevronDown size={12} />
            </Button>
          )}
        >
          {(close) =>
            ROOM_PRESETS.map((p) => (
              <MenuItem
                key={p.key}
                onClick={() => {
                  addRoom(`Room ${rooms.length + 1}`, p.key);
                  close();
                }}
              >
                {p.name}
              </MenuItem>
            ))
          }
        </Menu>
      </div>
      <ul className="list">
        {rooms.map((r) => (
          <li
            key={r.id}
            className={`list-item ${r.id === roomId ? 'is-active' : ''}`}
            onClick={() => useStore.setState({ roomId: r.id, selection: [] })}
            onDoubleClick={() => setRenaming(r.id)}
          >
            {renaming === r.id ? (
              <TextField
                value={r.name}
                autoFocus
                selectOnFocus
                onCommit={(v) => {
                  if (v.trim()) updateRoom(r.id, { name: v.trim() });
                  setRenaming(null);
                }}
                onBlur={() => setRenaming(null)}
              />
            ) : (
              <>
                <span className="list-name">{r.name}</span>
                <span className="list-meta">{roomSeats(r).length} seats</span>
                <span className="list-actions">
                  <IconButton
                    label="Duplicate room"
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateRoom(r.id);
                    }}
                  >
                    <IconCopy size={14} />
                  </IconButton>
                  <IconButton
                    label="Delete room"
                    disabled={rooms.length <= 1}
                    onClick={async (e) => {
                      e.stopPropagation();
                      const ok = await useStore.getState().confirm({
                        title: `Delete “${r.name}”?`,
                        message: 'Seating plans made for this room are deleted too.',
                        confirmLabel: 'Delete room',
                        danger: true,
                      });
                      if (ok) deleteRoom(r.id);
                    }}
                  >
                    <IconTrash size={14} />
                  </IconButton>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Inspector
// ---------------------------------------------------------------------------

function Inspector({ roomId }: { roomId: string }) {
  const room = useStore((s) => s.project.rooms.find((r) => r.id === roomId)!);
  const selection = useStore((s) => s.selection);
  const selected = room.tables.filter((t) => selection.includes(t.id));

  if (selected.length === 0) {
    const seats = roomSeats(room).length;
    const studentTables = room.tables.filter((t) => t.role === 'student').length;
    return (
      <>
        <section className="panel">
          <h3 className="panel-title">Room</h3>
          <div className="form-row">
            <label className="field-label">Name</label>
            <TextField value={room.name} onCommit={(v) => v.trim() && updateRoom(room.id, { name: v.trim() })} />
          </div>
          <div className="form-grid">
            <NumberField label="Width" suffix="m" decimals={2} step={0.1} min={2} max={50} value={room.width / 100} onCommit={(v) => updateRoom(room.id, { width: Math.round(v * 100) })} />
            <NumberField label="Depth" suffix="m" decimals={2} step={0.1} min={2} max={50} value={room.height / 100} onCommit={(v) => updateRoom(room.id, { height: Math.round(v * 100) })} />
          </div>
          <p className="stat-line">
            {studentTables} {studentTables === 1 ? 'table' : 'tables'}, {seats} {seats === 1 ? 'seat' : 'seats'}
          </p>
        </section>
        <section className="panel">
          <h3 className="panel-title">Arranging tables</h3>
          <ul className="tips">
            <li>Tables snap together when their edges meet. Hold <kbd>{isMac ? '⌥ Option' : 'Alt'}</kbd> while dragging to place freely.</li>
            <li>Drag the round handle above a table to pivot it. It snaps to 15° steps and to nearby tables.</li>
            <li>Double-click a table to select every table joined to it.</li>
            <li>
              <kbd>R</kbd> rotates 90°, <kbd>[</kbd> <kbd>]</kbd> rotate 15°, arrow keys nudge, <kbd>{modKey}D</kbd> duplicates.
            </li>
            <li>Teacher desk and board mark the front of the room for auto sort.</li>
          </ul>
        </section>
      </>
    );
  }

  if (selected.length > 1) {
    const seats = selected.reduce((n, t) => n + seatCount(t), 0);
    return (
      <section className="panel">
        <h3 className="panel-title">{selected.length} tables selected</h3>
        <p className="stat-line">{seats} seats</p>
        <RotateButtons ids={selection} />
        <div className="button-row">
          <Button onClick={() => useStore.setState({ selection: [...new Set(selection.flatMap((id) => tablesInGroupOf(room, id)))] })}>
            <IconSelectGroup /> Select joined
          </Button>
        </div>
        <div className="button-row">
          <Button onClick={() => duplicateTables(selection)}>
            <IconCopy /> Duplicate
          </Button>
          <Button variant="danger" onClick={() => deleteTables(selection)}>
            <IconTrash /> Delete
          </Button>
        </div>
      </section>
    );
  }

  const t = selected[0];
  const kind = t.role === 'teacher' ? 'Teacher desk' : t.role === 'board' ? 'Board' : t.shape === 'round' ? 'Round table' : 'Table';
  return (
    <section className="panel">
      <h3 className="panel-title">{kind}</h3>
      <div className="form-row">
        <label className="field-label">Label</label>
        <TextField
          value={t.label ?? ''}
          placeholder={t.role === 'student' ? 'Optional' : ''}
          onCommit={(v) => updateTable(t.id, { label: v.trim() || undefined })}
        />
      </div>
      {t.shape === 'round' ? (
        <div className="form-grid">
          <NumberField label="Diameter" suffix="cm" min={40} max={400} value={t.w} onCommit={(v) => updateTable(t.id, { w: v, h: v })} />
        </div>
      ) : (
        <div className="form-grid">
          <NumberField label="Width" suffix="cm" min={10} max={800} value={t.w} onCommit={(v) => updateTable(t.id, { w: v })} />
          <NumberField label="Depth" suffix="cm" min={5} max={400} value={t.h} onCommit={(v) => updateTable(t.id, { h: v })} />
        </div>
      )}
      <div className="form-grid">
        <NumberField label="Rotation" suffix="°" min={-360} max={720} decimals={1} value={t.rotation} onCommit={(v) => updateTable(t.id, { rotation: normalizeAngle(v) })} />
      </div>
      <RotateButtons ids={[t.id]} />

      {t.role === 'student' && (
        <>
          <h4 className="sub-title">Seats</h4>
          {t.shape === 'round' ? (
            <Stepper label="Around" value={t.roundSeats} min={1} max={16} onChange={(v) => updateTable(t.id, { roundSeats: v })} />
          ) : (
            <div className="seat-sides">
              <SeatSidesDiagram table={t} />
              <div className="seat-steppers">
                <Stepper label="Top" value={t.seats.top} max={12} onChange={(v) => updateTable(t.id, { seats: { ...t.seats, top: v } })} />
                <Stepper label="Bottom" value={t.seats.bottom} max={12} onChange={(v) => updateTable(t.id, { seats: { ...t.seats, bottom: v } })} />
                <Stepper label="Left" value={t.seats.left} max={6} onChange={(v) => updateTable(t.id, { seats: { ...t.seats, left: v } })} />
                <Stepper label="Right" value={t.seats.right} max={6} onChange={(v) => updateTable(t.id, { seats: { ...t.seats, right: v } })} />
              </div>
            </div>
          )}
        </>
      )}

      {t.role === 'student' && (
        <div className="button-row">
          <Button
            onClick={() => {
              const n = seatCount(t);
              useStore.setState({ designer: { def: defFromTable(t, `Table for ${n}`), isNew: true } });
            }}
            title="Add a table like this one to My tables"
          >
            <IconPlus /> Save to My tables…
          </Button>
        </div>
      )}
      <div className="button-row">
        <Button onClick={() => useStore.setState({ selection: tablesInGroupOf(room, t.id) })}>
          <IconSelectGroup /> Select joined
        </Button>
      </div>
      <div className="button-row">
        <Button onClick={() => duplicateTables([t.id])}>
          <IconCopy /> Duplicate
        </Button>
        <Button variant="danger" onClick={() => deleteTables([t.id])}>
          <IconTrash /> Delete
        </Button>
      </div>
    </section>
  );
}

function SeatSidesDiagram({ table }: { table: Table }) {
  const t = { ...table, x: 0, y: 0, rotation: 0, label: undefined };
  const pts = [...tablePolygon(t), ...tableSeats(t).flatMap((s) => [{ x: s.x - 22, y: s.y - 22 }, { x: s.x + 22, y: s.y + 22 }])];
  const b = boundsOf(pts);
  const pad = 8;
  return (
    <svg className="seat-diagram" viewBox={`${b.minX - pad} ${b.minY - pad} ${b.maxX - b.minX + pad * 2} ${b.maxY - b.minY + pad * 2}`}>
      <TableShape table={t} />
    </svg>
  );
}

function RotateButtons({ ids }: { ids: string[] }) {
  return (
    <div className="rotate-row">
      <span className="field-label">Pivot</span>
      <div className="rotate-buttons">
        <IconButton label="Rotate 90° left" onClick={() => rotateTables(ids, -90)}>
          <IconRotateLeft />
          <span className="icon-btn-text">90</span>
        </IconButton>
        <IconButton label="Rotate 15° left" onClick={() => rotateTables(ids, -15)}>
          <IconRotateLeft />
          <span className="icon-btn-text">15</span>
        </IconButton>
        <IconButton label="Rotate 15° right" onClick={() => rotateTables(ids, 15)}>
          <IconRotateRight />
          <span className="icon-btn-text">15</span>
        </IconButton>
        <IconButton label="Rotate 90° right" onClick={() => rotateTables(ids, 90)}>
          <IconRotateRight />
          <span className="icon-btn-text">90</span>
        </IconButton>
      </div>
    </div>
  );
}

