import { useStore, isDirty, normalizeProject, fixSelectionRefs } from './store/store';
import { clearSeating, currentClass, currentRoom, duplicateTables, fullName, validAssignments } from './store/actions';
import { CSV_TEMPLATE, decodeBytes, toCsv } from './lib/csv';
import { makeProject } from './lib/templates';
import { baseName, platform } from './lib/platform';
import { bus } from './lib/bus';
import { buildSeatingSvg, groupsSheetHtml, paperSize, printHtml, svgToPng, withPrintView, type Orientation } from './lib/exporter';
import { clearGroups, findGroupPlan } from './store/actions';
import { groupsForExport } from './components/GroupsView';
import { validGroups } from './lib/groups';
import { roomSeats, tableNumbers } from './lib/geometry';
import { isTypingTarget } from './components/ui';

const S = () => useStore.getState();

function projectName(): string {
  return baseName(S().filePath) ?? S().project.name ?? 'Seating Plan';
}

/** Ask to save unsaved changes. Resolves false if the user cancels. */
async function confirmDiscard(): Promise<boolean> {
  if (!isDirty(S())) return true;
  return S().confirm({
    title: 'Discard unsaved changes?',
    message: `Changes to “${projectName()}” have not been saved.`,
    confirmLabel: 'Discard changes',
    danger: true,
  });
}

async function save(saveAs = false): Promise<boolean> {
  const st = S();
  const content = JSON.stringify(st.project, null, 1);
  try {
    const path = await platform.saveProject(content, st.filePath, saveAs, projectName());
    if (!path) return false;
    if (path === 'downloaded') {
      useStore.setState({ savedProject: st.project });
      st.toast('Project downloaded.', 'success');
      return true;
    }
    S().markSaved(path);
    S().toast('Saved.', 'success');
    return true;
  } catch (e) {
    st.toast(`Could not save: ${(e as Error).message}`, 'error');
    return false;
  }
}

function loadContent(content: string, path: string | null) {
  try {
    const project = normalizeProject(JSON.parse(content));
    S().loadProject(project, path);
    fixSelectionRefs();
    useStore.setState({ mode: project.classes.length ? 'seating' : 'layout' });
  } catch (e) {
    S().toast(`Could not open the file: ${(e as Error).message}`, 'error');
  }
}

function ensureSeatingContext(): { title: string; subtitle: string } | null {
  const st = S();
  const cls = currentClass();
  const room = currentRoom();
  if (!cls) {
    st.toast('Choose a class first. Seating plans are exported per class.', 'error');
    return null;
  }
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  return { title: cls.name, subtitle: `${room.name}, ${date}` };
}

/** Make sure the seating canvas is mounted (it is the source for export/print). */
async function withSeatingCanvas<T>(fn: () => T | Promise<T>): Promise<T> {
  if (S().mode !== 'seating') {
    useStore.setState({ mode: 'seating' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  return fn();
}

function today() {
  return new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

/** Printable HTML for the current view (groups sheet or seating plan). */
async function printable(): Promise<{ html: string; orientation: Orientation; name: string } | null> {
  const st = S();
  const cls = currentClass();
  if (!cls) {
    st.toast('Choose a class first.', 'error');
    return null;
  }
  if (st.mode === 'groups') {
    const groups = groupsForExport(findGroupPlan(st.project, cls.id), cls);
    if (!groups.length) {
      st.toast('Make some groups first.', 'error');
      return null;
    }
    const subtitle = `${groups.length} ${groups.length === 1 ? 'group' : 'groups'}, ${today()}`;
    return { html: groupsSheetHtml(`${cls.name} groups`, subtitle, groups), orientation: 'portrait', name: `${cls.name} - groups` };
  }
  const ctx = ensureSeatingContext();
  if (!ctx) return null;
  return withSeatingCanvas(() => {
    const room = currentRoom();
    const built = buildSeatingSvg(ctx.title, ctx.subtitle, room.width, room.height);
    return built ? { html: built.svg, orientation: 'landscape' as const, name: `${ctx.title} - ${room.name}` } : null;
  });
}

export const commands = {
  async newProject() {
    if (!(await confirmDiscard())) return;
    const p = makeProject();
    S().loadProject(p, null);
    useStore.setState({ mode: 'layout' });
  },

  async open() {
    if (!(await confirmDiscard())) return;
    try {
      const res = await platform.openProject();
      if (res) loadContent(res.content, res.path);
    } catch (e) {
      S().toast(`Could not open the file: ${(e as Error).message}`, 'error');
    }
  },

  async openPath(path: string) {
    if (!(await confirmDiscard())) return;
    try {
      const res = await platform.readProject(path);
      loadContent(res.content, res.path);
    } catch (e) {
      S().toast(`Could not open the file: ${(e as Error).message}`, 'error');
    }
  },

  save: () => save(false),
  saveAs: () => save(true),

  async saveAndClose() {
    const ok = await save(false);
    if (ok) platform.closeConfirmed();
    else platform.cancelClose();
  },

  async importCsv() {
    try {
      const file = await platform.openCsv();
      if (!file) return;
      const text = decodeBytes(file.data);
      if (!text.trim()) {
        S().toast('That file is empty.', 'error');
        return;
      }
      useStore.setState({ importOpen: { name: file.name, text } });
    } catch (e) {
      S().toast(`Could not read the file: ${(e as Error).message}`, 'error');
    }
  },

  async csvTemplate() {
    await platform.saveFile(CSV_TEMPLATE, 'classes-template.csv', 'text/csv', ['csv']);
  },

  async exportPng() {
    if (S().mode === 'groups') {
      S().toast('Groups export as PDF or CSV.', 'info');
      return;
    }
    const ctx = ensureSeatingContext();
    if (!ctx) return;
    await withSeatingCanvas(async () => {
      const room = currentRoom();
      const built = buildSeatingSvg(ctx.title, ctx.subtitle, room.width, room.height);
      if (!built) return;
      try {
        const png = await svgToPng(built.svg, built.width, built.height, 2);
        const path = await platform.saveFile(png, `${ctx.title} - ${room.name}.png`, 'image/png', ['png']);
        if (path) S().toast('Seating plan exported.', 'success');
      } catch (e) {
        S().toast((e as Error).message, 'error');
      }
    });
  },

  async exportCsv() {
    const cls = currentClass();
    const room = currentRoom();
    if (!cls) {
      S().toast('Choose a class first.', 'error');
      return;
    }
    if (S().mode === 'groups') {
      const byId = new Map(cls.students.map((s) => [s.id, s]));
      const groups = validGroups(findGroupPlan(S().project, cls.id), cls);
      const rows: (string | number)[][] = [['Group', 'First name', 'Last name']];
      for (const g of groups) for (const m of g.members) rows.push([g.name, byId.get(m)!.firstName, byId.get(m)!.lastName]);
      const grouped = new Set(groups.flatMap((g) => g.members));
      for (const s of cls.students) if (!grouped.has(s.id)) rows.push(['Not in a group', s.firstName, s.lastName]);
      await platform.saveFile(toCsv(rows), `${cls.name} - groups.csv`, 'text/csv', ['csv']);
      return;
    }
    const plan = validAssignments(S().project, cls.id, room.id);
    const seats = roomSeats(room);
    const numbers = tableNumbers(room);
    const seatOf = new Map(Object.entries(plan).map(([seat, st]) => [st, seat]));
    const seatLabel = new Map<string, string>();
    const perTable = new Map<string, number>();
    for (const s of seats) {
      const n = (perTable.get(s.tableId) ?? 0) + 1;
      perTable.set(s.tableId, n);
      seatLabel.set(s.id, `${numbers.get(s.tableId) ?? '?'}-${n}`);
    }
    const rows: (string | number)[][] = [['Table', 'Seat', 'First name', 'Last name', 'Disruption', 'Academic']];
    const sorted = [...cls.students].sort((a, b) => {
      const la = seatOf.has(a.id) ? seatLabel.get(seatOf.get(a.id)!)! : '~';
      const lb = seatOf.has(b.id) ? seatLabel.get(seatOf.get(b.id)!)! : '~';
      return la.localeCompare(lb, undefined, { numeric: true }) || fullName(a).localeCompare(fullName(b));
    });
    for (const s of sorted) {
      const seat = seatOf.get(s.id);
      const label = seat ? seatLabel.get(seat)! : '';
      rows.push([label ? label.split('-')[0] : 'Not seated', label, s.firstName, s.lastName, s.disruption, s.academic]);
    }
    await platform.saveFile(toCsv(rows), `${cls.name} - ${room.name}.csv`, 'text/csv', ['csv']);
  },

  async print() {
    const p = await printable();
    if (p) await printHtml(p.html, p.orientation);
  },

  async exportPdf() {
    const p = await printable();
    if (!p) return;
    try {
      const path = await withPrintView(p.html, p.orientation, () => platform.savePdf(`${p.name}.pdf`, p.orientation === 'landscape', paperSize()));
      if (path && path !== 'printed') S().toast('PDF saved.', 'success');
    } catch (e) {
      S().toast(`Could not save the PDF: ${(e as Error).message}`, 'error');
    }
  },

  undo() {
    if (isTypingTarget(document.activeElement)) document.execCommand('undo');
    else S().undo();
  },

  redo() {
    if (isTypingTarget(document.activeElement)) document.execCommand('redo');
    else S().redo();
  },

  duplicate() {
    if (S().mode === 'layout' && S().selection.length) duplicateTables(S().selection);
  },

  selectAll() {
    if (isTypingTarget(document.activeElement)) {
      (document.activeElement as HTMLInputElement).select?.();
      return;
    }
    if (S().mode === 'layout') useStore.setState({ selection: currentRoom().tables.map((t) => t.id) });
  },

  autoSort() {
    if (S().mode === 'groups') bus.emit('groups:sort');
    else useStore.setState({ mode: 'seating', autoSortOpen: true });
  },

  async clearSeating() {
    const cls = currentClass();
    if (!cls) return;
    if (S().mode === 'groups') clearGroups(cls.id);
    else clearSeating(cls.id, currentRoom().id);
  },
};

export function runMenuAction(action: string) {
  switch (action) {
    case 'new':
      return commands.newProject();
    case 'open':
      return commands.open();
    case 'save':
      return commands.save();
    case 'saveAs':
      return commands.saveAs();
    case 'save-and-close':
      return commands.saveAndClose();
    case 'importCsv':
      return commands.importCsv();
    case 'csvTemplate':
      return commands.csvTemplate();
    case 'exportPng':
      return commands.exportPng();
    case 'exportCsv':
      return commands.exportCsv();
    case 'print':
      return commands.print();
    case 'exportPdf':
      return commands.exportPdf();
    case 'undo':
      return commands.undo();
    case 'redo':
      return commands.redo();
    case 'duplicate':
      return commands.duplicate();
    case 'selectAll':
      return commands.selectAll();
    case 'mode:layout':
      return useStore.setState({ mode: 'layout' });
    case 'mode:classes':
      return useStore.setState({ mode: 'classes' });
    case 'mode:seating':
      return useStore.setState({ mode: 'seating' });
    case 'mode:groups':
      return useStore.setState({ mode: 'groups' });
    case 'zoomIn':
    case 'zoomOut':
    case 'zoomFit':
      return bus.emit(action);
    case 'autoSort':
      return commands.autoSort();
    case 'clearSeating':
      return commands.clearSeating();
    case 'help':
      return useStore.setState({ helpOpen: true });
  }
}

/** Keyboard shortcuts for the browser build (the desktop app uses native menu accelerators). */
export function browserShortcut(e: KeyboardEvent): string | null {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) return null;
  const k = e.key.toLowerCase();
  if (k === 's') return e.shiftKey ? 'saveAs' : 'save';
  if (k === 'o') return 'open';
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y') return 'redo';
  if (k === 'd') return 'duplicate';
  if (k === 'a') return isTypingTarget(document.activeElement) ? null : 'selectAll';
  if (k === 'i') return 'importCsv';
  if (k === 'p') return 'print';
  if (k === 'k') return 'autoSort';
  if (k === '1') return 'mode:layout';
  if (k === '2') return 'mode:classes';
  if (k === '3') return 'mode:seating';
  if (k === '4') return 'mode:groups';
  if (k === 'e') return e.shiftKey ? 'exportPng' : 'exportPdf';
  if (k === '=' || k === '+') return 'zoomIn';
  if (k === '-') return 'zoomOut';
  if (k === '0') return 'zoomFit';
  if (k === '/') return 'help';
  return null;
}
