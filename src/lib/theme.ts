// Colours used inside the SVG canvas. Kept as literal values (not CSS variables) so that
// exported PNG / printed plans render identically outside the app.

export const C = {
  paper: '#E9EEF3',
  grid: '#D9E1E9',
  gridMajor: '#C9D4DF',
  floor: '#FFFFFF',
  wall: '#5B6676',
  wood: '#E6D3AE',
  woodEdge: '#B79C6E',
  woodText: '#6E5A38',
  teacher: '#CBD5E1',
  teacherEdge: '#8392A6',
  board: '#2F4A3F',
  chair: '#F3F5F8',
  chairEdge: '#A9B4C2',
  chairEmpty: '#FFFFFF',
  ink: '#1D2330',
  inkSoft: '#5D6878',
  accent: '#2F55D4',
  accentSoft: 'rgba(47, 85, 212, 0.12)',
  snap: '#E8408C',
  bad: '#D13B3B',
  good: '#2E9A5A',
  chip: '#FFFFFF',
  chipEdge: '#9AA6B6',
};

export const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif';

/** Disruption 0..5: calm (pale) to hot. */
const DISRUPTION = ['#F4F7F5', '#E3F1E6', '#FBF0C9', '#FADBB0', '#F6B892', '#EE8F7A'];
/** Academic 1..5: light to deep blue. */
const ACADEMIC = ['#F1ECF7', '#DCE4F7', '#BFD3F5', '#94B6EE', '#6A93E2'];

export function disruptionColor(v: number): string {
  return DISRUPTION[Math.max(0, Math.min(5, Math.round(v)))];
}

export function academicColor(v: number): string {
  return ACADEMIC[Math.max(0, Math.min(4, Math.round(v) - 1))];
}

export const DISRUPTION_LEGEND = DISRUPTION.map((c, i) => ({ color: c, label: String(i) }));
export const ACADEMIC_LEGEND = ACADEMIC.map((c, i) => ({ color: c, label: String(i + 1) }));
