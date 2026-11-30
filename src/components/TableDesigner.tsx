import { useMemo, useState } from 'react';
import type { TableShape as Shape } from '../types';
import { useStore } from '../store/store';
import { useLibrary } from '../store/library';
import { CHAIR_OFFSET, boundsOf, tablePolygon, tableSeats } from '../lib/geometry';
import { defSeatCount, tableFromDef, type FurnitureDef } from '../lib/templates';
import { C, FONT } from '../lib/theme';
import { TableShape } from './canvas/RoomShapes';
import { Button, Modal, NumberField, Segmented, Stepper } from './ui';

/** Minimum comfortable width per student, in cm. */
const MIN_SEAT_WIDTH = 50;

export function TableDesigner({ initial, isNew }: { initial: FurnitureDef; isNew: boolean }) {
  const [d, setD] = useState<FurnitureDef>(initial);
  const close = () => useStore.setState({ designer: null });
  const set = (patch: Partial<FurnitureDef>) => setD((cur) => ({ ...cur, ...patch }));
  const seats = defSeatCount(d);
  const name = d.name.trim();

  const setShape = (shape: Shape) => {
    if (shape === d.shape) return;
    if (shape === 'round') {
      const n = Math.max(3, defSeatCount(d) || 4);
      const w = Math.min(300, Math.max(80, Math.round(Math.max(d.w, d.h) / 10) * 10));
      set({ shape, roundSeats: n, w, h: w });
    } else {
      const n = d.roundSeats || 4;
      set({ shape, w: Math.max(d.w, 120), h: 80, seats: { top: Math.ceil(n / 2), bottom: Math.floor(n / 2), left: 0, right: 0 } });
    }
  };

  const tight = useMemo(() => {
    if (d.shape === 'round') {
      const circumference = Math.PI * (d.w + CHAIR_OFFSET * 2);
      return d.roundSeats > 0 && circumference / d.roundSeats < MIN_SEAT_WIDTH;
    }
    const along = (len: number, n: number) => n > 0 && len / n < MIN_SEAT_WIDTH;
    return along(d.w, d.seats.top) || along(d.w, d.seats.bottom) || along(d.h, d.seats.left) || along(d.h, d.seats.right);
  }, [d]);

  const save = () => {
    const def = { ...d, name: name || `Table for ${seats}` };
    useLibrary.getState().upsert(def);
    close();
    useStore.getState().toast(isNew ? `Added “${def.name}” to My tables.` : `Saved “${def.name}”.`, 'success');
  };

  return (
    <Modal
      title={isNew ? 'New table' : `Edit “${initial.name}”`}
      onClose={close}
      width={680}
      footer={
        <>
          <span className="foot-summary">
            {seats} {seats === 1 ? 'seat' : 'seats'}
          </span>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={seats === 0}>
            {isNew ? 'Add to My tables' : 'Save changes'}
          </Button>
        </>
      }
    >
      <div className="designer">
        <div className="designer-form">
          <div className="form-row">
            <label className="field-label" htmlFor="designer-name">
              Name
            </label>
            <input
              id="designer-name"
              className="field"
              autoFocus
              placeholder={`Table for ${seats}`}
              value={d.name}
              onChange={(e) => set({ name: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && seats > 0) save();
              }}
            />
          </div>
          <div className="form-row">
            <label className="field-label">Shape</label>
            <Segmented<Shape>
              value={d.shape}
              onChange={setShape}
              options={[
                { value: 'rect', label: 'Rectangle' },
                { value: 'round', label: 'Round' },
              ]}
            />
          </div>
          {d.shape === 'round' ? (
            <div className="form-grid">
              <NumberField label="Diameter" suffix="cm" min={50} max={300} value={d.w} onCommit={(v) => set({ w: v, h: v })} />
            </div>
          ) : (
            <div className="form-grid">
              <NumberField label="Width" suffix="cm" min={30} max={600} value={d.w} onCommit={(v) => set({ w: v })} />
              <NumberField label="Depth" suffix="cm" min={30} max={300} value={d.h} onCommit={(v) => set({ h: v })} />
            </div>
          )}
          <h4 className="sub-title">Seats</h4>
          {d.shape === 'round' ? (
            <Stepper label="Around the table" value={d.roundSeats} min={1} max={16} onChange={(v) => set({ roundSeats: v })} />
          ) : (
            <div className="seat-steppers">
              <Stepper label="Top side" value={d.seats.top} max={12} onChange={(v) => set({ seats: { ...d.seats, top: v } })} />
              <Stepper label="Bottom side" value={d.seats.bottom} max={12} onChange={(v) => set({ seats: { ...d.seats, bottom: v } })} />
              <Stepper label="Left end" value={d.seats.left} max={6} onChange={(v) => set({ seats: { ...d.seats, left: v } })} />
              <Stepper label="Right end" value={d.seats.right} max={6} onChange={(v) => set({ seats: { ...d.seats, right: v } })} />
            </div>
          )}
          {tight && <p className="hint hint-warn">Seats are closer than {MIN_SEAT_WIDTH} cm apart. Make the table larger or use fewer seats.</p>}
          {!isNew && <p className="hint">Tables you already placed keep their current size and seats.</p>}
        </div>
        <TablePreview def={d} />
      </div>
    </Modal>
  );
}

function TablePreview({ def }: { def: FurnitureDef }) {
  const t = tableFromDef(def, 0, 0);
  const pts = [...tablePolygon(t), ...tableSeats(t).flatMap((s) => [{ x: s.x - 24, y: s.y - 24 }, { x: s.x + 24, y: s.y + 24 }])];
  const b = boundsOf(pts);
  const pad = 34;
  const vb = { x: b.minX - pad, y: b.minY - pad, w: b.maxX - b.minX + pad * 2, h: b.maxY - b.minY + pad * 2 };
  const k = Math.max(vb.w, vb.h) / 260; // keep text a constant size on screen
  const dim = def.shape === 'round' ? `⌀ ${def.w} cm` : `${def.w} × ${def.h} cm`;
  return (
    <div className="designer-preview">
      <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} preserveAspectRatio="xMidYMid meet">
        <TableShape table={{ ...t, label: undefined }} />
        <text x={0} y={0} textAnchor="middle" dominantBaseline="central" fontFamily={FONT} fontSize={11 * k} fill={C.woodText} fontWeight={600}>
          {dim}
        </text>
      </svg>
    </div>
  );
}
