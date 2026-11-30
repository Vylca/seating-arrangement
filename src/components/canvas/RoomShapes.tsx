import { memo } from 'react';
import type { Room, Table } from '../../types';
import { CHAIR_D, CHAIR_W, seatLocalPositions } from '../../lib/geometry';
import { C, FONT } from '../../lib/theme';

/** Graph-paper background, room floor and walls. Grid is hidden in exports. */
export function RoomFloor({ room, showGrid = true }: { room: Room; showGrid?: boolean }) {
  return (
    <g>
      <defs>
        <pattern id="grid-minor" width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M 10 0 L 0 0 0 10" fill="none" stroke={C.grid} strokeWidth="0.5" />
        </pattern>
        <pattern id="grid-major" width="50" height="50" patternUnits="userSpaceOnUse">
          <rect width="50" height="50" fill="url(#grid-minor)" />
          <path d="M 50 0 L 0 0 0 50" fill="none" stroke={C.gridMajor} strokeWidth="0.8" />
        </pattern>
      </defs>
      <rect x={0} y={0} width={room.width} height={room.height} fill={C.floor} />
      {showGrid && (
        <rect data-export="hide" x={0} y={0} width={room.width} height={room.height} fill="url(#grid-major)" opacity={0.9} />
      )}
      <rect
        x={-4}
        y={-4}
        width={room.width + 8}
        height={room.height + 8}
        fill="none"
        stroke={C.wall}
        strokeWidth={8}
        strokeLinejoin="miter"
      />
    </g>
  );
}

interface TableProps {
  table: Table;
  selected?: boolean;
  overlapping?: boolean;
  /** Draw chairs (layout mode). In seating mode chairs are drawn as drop targets elsewhere. */
  chairs?: boolean;
  number?: number;
  dimmed?: boolean;
}

/** A table drawn in its local coordinate frame. */
export const TableShape = memo(function TableShape({ table: t, selected, overlapping, chairs = true, number, dimmed }: TableProps) {
  const fill = t.role === 'teacher' ? C.teacher : t.role === 'board' ? C.board : C.wood;
  const edge = t.role === 'teacher' ? C.teacherEdge : t.role === 'board' ? C.board : C.woodEdge;
  const seats = chairs ? seatLocalPositions(t) : [];
  const label = t.label ?? (number !== undefined ? String(number) : '');
  const labelColor = t.role === 'board' ? '#E8F0EC' : t.role === 'teacher' ? C.ink : C.woodText;
  const fontSize = t.role === 'board' ? 9 : Math.min(18, Math.max(10, Math.min(t.w, t.h) * 0.32));
  return (
    <g transform={`translate(${t.x} ${t.y}) rotate(${t.rotation})`} opacity={dimmed ? 0.55 : 1}>
      {seats.map((s) => (
        <rect
          key={s.id}
          x={-CHAIR_W / 2}
          y={-CHAIR_D / 2}
          width={CHAIR_W}
          height={CHAIR_D}
          rx={9}
          transform={`translate(${s.x} ${s.y}) rotate(${s.angle})`}
          fill={C.chair}
          stroke={C.chairEdge}
          strokeWidth={1.2}
        />
      ))}
      {t.shape === 'round' ? (
        <circle r={t.w / 2} fill={fill} stroke={edge} strokeWidth={1.6} />
      ) : (
        <rect x={-t.w / 2} y={-t.h / 2} width={t.w} height={t.h} rx={t.role === 'board' ? 2 : 4} fill={fill} stroke={edge} strokeWidth={1.6} />
      )}
      {label && (
        <text
          x={0}
          y={0}
          transform={`rotate(${-t.rotation})`}
          textAnchor="middle"
          dominantBaseline="central"
          fontFamily={FONT}
          fontSize={fontSize}
          fontWeight={600}
          fill={labelColor}
          style={{ pointerEvents: 'none', userSelect: 'none' }}
        >
          {label}
        </text>
      )}
      {(selected || overlapping) &&
        (t.shape === 'round' ? (
          <circle
            data-export="hide"
            r={t.w / 2 + 5}
            fill="none"
            stroke={selected ? C.accent : C.bad}
            strokeWidth={selected ? 2.5 : 2}
            strokeDasharray={overlapping && !selected ? '6 4' : undefined}
            vectorEffect="non-scaling-stroke"
          />
        ) : (
          <rect
            data-export="hide"
            x={-t.w / 2 - 5}
            y={-t.h / 2 - 5}
            width={t.w + 10}
            height={t.h + 10}
            rx={7}
            fill="none"
            stroke={selected ? C.accent : C.bad}
            strokeWidth={selected ? 2.5 : 2}
            strokeDasharray={overlapping && !selected ? '6 4' : undefined}
            vectorEffect="non-scaling-stroke"
          />
        ))}
    </g>
  );
});
