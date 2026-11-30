import { C, FONT } from './theme';

const HEADER = 70;
const MARGIN = 40;

function escapeXml(s: string) {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

/**
 * Build a standalone SVG of the seating canvas currently on screen, framed on the room
 * with a title. Interactive-only elements (grid, highlights) are removed.
 */
export function buildSeatingSvg(title: string, subtitle: string, roomW: number, roomH: number): { svg: string; width: number; height: number } | null {
  const live = document.querySelector('svg[data-canvas="seating"]');
  if (!live) return null;
  const clone = live.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('[data-export="hide"]').forEach((n) => n.remove());
  clone.querySelectorAll('title').forEach((n) => n.remove());
  const world = clone.querySelector('[data-world]');
  if (!world) return null;
  const width = roomW + MARGIN * 2;
  const height = roomH + MARGIN * 2 + HEADER;
  world.setAttribute('transform', `translate(${MARGIN} ${MARGIN + HEADER})`);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  clone.removeAttribute('class');
  clone.removeAttribute('style');
  const header = `
    <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>
    <text x="${MARGIN}" y="${MARGIN + 18}" font-family='${FONT}' font-size="26" font-weight="700" fill="${C.ink}">${escapeXml(title)}</text>
    <text x="${MARGIN}" y="${MARGIN + 46}" font-family='${FONT}' font-size="14" fill="${C.inkSoft}">${escapeXml(subtitle)}</text>`;
  const body = clone.innerHTML;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${header}${body}</svg>`;
  return { svg, width, height };
}

export async function svgToPng(svg: string, width: number, height: number, scale = 2): Promise<Uint8Array> {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render the plan image.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    const out: Blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
    return new Uint8Array(await out.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Print an SVG using the system print dialog (macOS offers "Save as PDF" there). */
export function printSvg(svg: string) {
  const root = document.getElementById('print-root');
  if (!root) return;
  root.innerHTML = svg;
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    root.innerHTML = '';
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  // Give the browser a frame to lay out the print view.
  requestAnimationFrame(() => {
    window.print();
    setTimeout(done, 500);
  });
}
