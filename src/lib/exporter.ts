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

export type Orientation = 'portrait' | 'landscape';

/** US/Canada/Mexico use Letter paper, everyone else A4. */
export function paperSize(): 'A4' | 'Letter' {
  const lang = typeof navigator !== 'undefined' ? navigator.language : 'en-GB';
  return /^(en-US|en-CA|es-MX|fr-CA)$/i.test(lang) ? 'Letter' : 'A4';
}

/**
 * Show `html` as the printable page while `fn` runs (print dialog or PDF rendering),
 * then restore the normal screen.
 */
export async function withPrintView<T>(html: string, orientation: Orientation, fn: () => Promise<T> | T): Promise<T> {
  const root = document.getElementById('print-root');
  if (!root) throw new Error('Print area missing');
  const style = document.createElement('style');
  style.id = 'page-style';
  style.textContent = `@page { size: ${paperSize()} ${orientation}; margin: 12mm; }`;
  document.getElementById('page-style')?.remove();
  document.head.appendChild(style);
  root.innerHTML = html;
  root.dataset.orientation = orientation;
  document.body.classList.add('printing');
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  try {
    return await fn();
  } finally {
    document.body.classList.remove('printing');
    root.innerHTML = '';
    style.remove();
  }
}

/** Open the system print dialog for `html` (macOS offers "Save as PDF" there too). */
export function printHtml(html: string, orientation: Orientation) {
  return withPrintView(html, orientation, () => {
    window.print();
  });
}

export function printSvg(svg: string) {
  return printHtml(svg, 'landscape');
}

/** A printable sheet of group boxes. */
export function groupsSheetHtml(title: string, subtitle: string, groups: { name: string; members: string[] }[]): string {
  const boxes = groups
    .map(
      (g) => `<section class="sheet-group">
        <h2><span>${escapeXml(g.name)}</span><small>${g.members.length}</small></h2>
        <ol>${g.members.map((m) => `<li>${escapeXml(m)}</li>`).join('') || '<li class="empty">No students</li>'}</ol>
      </section>`,
    )
    .join('');
  return `<div class="sheet">
    <header class="sheet-head"><h1>${escapeXml(title)}</h1><p>${escapeXml(subtitle)}</p></header>
    <div class="sheet-groups">${boxes}</div>
  </div>`;
}
