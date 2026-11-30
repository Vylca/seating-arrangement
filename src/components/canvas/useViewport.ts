import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Room } from '../../types';
import { bus } from '../../lib/bus';
import type { Vec } from '../../lib/geometry';

export interface View {
  scale: number;
  tx: number;
  ty: number;
}

/** World-space centre of the visible layout canvas (used to place new furniture). */
export const viewportCenter: { current: Vec | null } = { current: null };

const MIN_SCALE = 0.15;
const MAX_SCALE = 4;

/** Pan / zoom state for an SVG canvas showing a room. World units are centimetres. */
export function useViewport(room: Room, active: boolean) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [view, setView] = useState<View>({ scale: 0.8, tx: 40, ty: 40 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [spaceDown, setSpaceDown] = useState(false);
  const panRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  /** Keep re-fitting on resize until the user pans or zooms. */
  const autoFit = useRef(true);

  const toWorld = useCallback((clientX: number, clientY: number): Vec => {
    const rect = svgRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    if (!rect) return { x: 0, y: 0 };
    return { x: (clientX - rect.left - v.tx) / v.scale, y: (clientY - rect.top - v.ty) / v.scale };
  }, []);

  const fit = useCallback(() => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    autoFit.current = true;
    const margin = 48;
    const scale = Math.min((rect.width - margin * 2) / room.width, (rect.height - margin * 2) / room.height, MAX_SCALE);
    setView({
      scale,
      tx: (rect.width - room.width * scale) / 2,
      ty: (rect.height - room.height * scale) / 2,
    });
  }, [room.width, room.height]);

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = clientX ?? rect.left + rect.width / 2;
    const cy = clientY ?? rect.top + rect.height / 2;
    autoFit.current = false;
    setView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
      const k = scale / v.scale;
      const px = cx - rect.left;
      const py = cy - rect.top;
      return { scale, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k };
    });
  }, []);

  // Fit when the room changes or the canvas first appears.
  useLayoutEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (autoFit.current) fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  // Trackpad: pinch (ctrlKey) zooms, two-finger scroll pans. Mouse: Cmd/Ctrl + wheel zooms.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      } else {
        autoFit.current = false;
        setView((v) => ({ ...v, tx: v.tx - e.deltaX, ty: v.ty - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Commands from the menu / status bar.
  useEffect(() => {
    if (!active) return;
    const offs = [
      bus.on('zoomIn', () => zoomAt(1.2)),
      bus.on('zoomOut', () => zoomAt(1 / 1.2)),
      bus.on('zoomFit', () => fit()),
    ];
    return () => offs.forEach((o) => o());
  }, [active, zoomAt, fit]);

  // Space bar: temporary pan tool.
  useEffect(() => {
    if (!active) return;
    const isTyping = () => {
      const a = document.activeElement as HTMLElement | null;
      return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping()) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [active]);

  /** Start panning; returns true if the pointer event was consumed. */
  const startPan = useCallback((e: React.PointerEvent, force = false) => {
    if (!(force || spaceDown || e.button === 1)) return false;
    e.preventDefault();
    autoFit.current = false;
    panRef.current = { x: e.clientX, y: e.clientY, tx: viewRef.current.tx, ty: viewRef.current.ty };
    const move = (ev: PointerEvent) => {
      const p = panRef.current;
      if (!p) return;
      setView((v) => ({ ...v, tx: p.tx + ev.clientX - p.x, ty: p.ty + ev.clientY - p.y }));
    };
    const up = () => {
      panRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return true;
  }, [spaceDown]);

  return { svgRef, view, toWorld, fit, zoomAt, startPan, spaceDown };
}
