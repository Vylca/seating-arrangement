import { useEffect } from 'react';
import type { Mode } from './types';
import { useStore, isDirty } from './store/store';
import { currentClass, currentRoom } from './store/actions';
import { baseName, isDesktop, isMac, modKey, platform } from './lib/platform';
import { bus } from './lib/bus';
import { browserShortcut, commands, runMenuAction } from './commands';
import { roomSeats } from './lib/geometry';
import { LayoutEditor } from './components/LayoutEditor';
import { ClassesView } from './components/ClassesView';
import { SeatingView } from './components/SeatingView';
import { GroupsView } from './components/GroupsView';
import { ImportDialog } from './components/ImportDialog';
import { TableDesigner } from './components/TableDesigner';
import { Button, IconButton, Menu, MenuItem, Modal, Segmented, isTypingTarget } from './components/ui';
import {
  IconDownload,
  IconFit,
  IconGrid,
  IconHelp,
  IconMagnet,
  IconMinus,
  IconPlus,
  IconPrint,
  IconRedo,
  IconUndo,
} from './components/icons';

export default function App() {
  const mode = useStore((s) => s.mode);
  const importOpen = useStore((s) => s.importOpen);
  const helpOpen = useStore((s) => s.helpOpen);
  const designer = useStore((s) => s.designer);

  // Native menu, Finder "open with", and files passed at launch.
  useEffect(() => {
    const offMenu = platform.onMenu((a) => void runMenuAction(a));
    const offOpen = platform.onOpenFile((p) => void commands.openPath(p));
    platform.rendererReady().then((p) => {
      if (p) void commands.openPath(p);
    });
    return () => {
      offMenu();
      offOpen();
    };
  }, []);

  // Browser build: keyboard shortcuts that the desktop menu would otherwise provide.
  useEffect(() => {
    if (isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      const action = browserShortcut(e);
      if (!action) return;
      if ((action === 'undo' || action === 'redo') && isTypingTarget(document.activeElement)) return;
      e.preventDefault();
      void runMenuAction(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Window title and "edited" dot.
  const dirty = useStore(isDirty);
  const filePath = useStore((s) => s.filePath);
  useEffect(() => {
    const name = baseName(filePath) ?? 'Untitled';
    platform.setTitle(isDesktop && isMac ? name : `${name}${dirty ? ' (edited)' : ''} – Seating Planner`, filePath);
    platform.setDirty(dirty);
  }, [dirty, filePath]);

  useEffect(() => {
    if (isDesktop) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (isDirty(useStore.getState())) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  return (
    <div className={`app ${isMac ? 'is-mac' : ''} ${isDesktop ? 'is-desktop' : ''}`}>
      <TopBar />
      <div className="main">
        {mode === 'layout' && <LayoutEditor />}
        {mode === 'classes' && <ClassesView />}
        {mode === 'seating' && <SeatingView />}
        {mode === 'groups' && <GroupsView />}
      </div>
      <StatusBar />
      {importOpen && <ImportDialog name={importOpen.name} text={importOpen.text} />}
      {helpOpen && <HelpDialog />}
      {designer && <TableDesigner key={designer.def.key} initial={designer.def} isNew={designer.isNew} />}
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}

function TopBar() {
  const mode = useStore((s) => s.mode);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const dirty = useStore(isDirty);
  const filePath = useStore((s) => s.filePath);
  const name = baseName(filePath) ?? 'Untitled';
  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="doc-name" title={filePath ?? 'Not saved yet'}>
          {name}
          {dirty && <span className="doc-edited">Edited</span>}
        </span>
      </div>
      <Segmented<Mode>
        className="mode-switch"
        value={mode}
        onChange={(m) => useStore.setState({ mode: m })}
        options={[
          { value: 'layout', label: 'Room layout', title: `${modKey}1` },
          { value: 'classes', label: 'Classes', title: `${modKey}2` },
          { value: 'seating', label: 'Seating plan', title: `${modKey}3` },
          { value: 'groups', label: 'Groups', title: `${modKey}4` },
        ]}
      />
      <div className="topbar-right">
        <IconButton label={`Undo (${modKey}Z)`} disabled={!canUndo} onClick={() => commands.undo()}>
          <IconUndo />
        </IconButton>
        <IconButton label={`Redo (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})`} disabled={!canRedo} onClick={() => commands.redo()}>
          <IconRedo />
        </IconButton>
        {(mode === 'seating' || mode === 'groups') && (
          <>
            <IconButton label={`Print (${modKey}P)`} onClick={() => commands.print()}>
              <IconPrint />
            </IconButton>
            <Menu
              align="right"
              trigger={(toggle) => (
                <IconButton label="Export" onClick={toggle}>
                  <IconDownload />
                </IconButton>
              )}
            >
              {(close) => (
                <>
                  <MenuItem
                    onClick={() => {
                      close();
                      void commands.exportPdf();
                    }}
                  >
                    Export as PDF…
                  </MenuItem>
                  {mode === 'seating' && (
                    <MenuItem
                      onClick={() => {
                        close();
                        void commands.exportPng();
                      }}
                    >
                      Export as PNG…
                    </MenuItem>
                  )}
                  <MenuItem
                    onClick={() => {
                      close();
                      void commands.exportCsv();
                    }}
                  >
                    Export as CSV…
                  </MenuItem>
                </>
              )}
            </Menu>
          </>
        )}
        <IconButton label={`Keyboard shortcuts (${modKey}/)`} onClick={() => useStore.setState({ helpOpen: true })}>
          <IconHelp />
        </IconButton>
        {!isDesktop && (
          <Button size="sm" onClick={() => commands.open()}>
            Open
          </Button>
        )}
        <Button size="sm" variant={dirty ? 'primary' : 'default'} onClick={() => commands.save()} title={`${modKey}S`}>
          Save
        </Button>
      </div>
    </header>
  );
}

function StatusBar() {
  const mode = useStore((s) => s.mode);
  const zoom = useStore((s) => s.zoom);
  const gridSnap = useStore((s) => s.gridSnap);
  const edgeSnap = useStore((s) => s.edgeSnap);
  const room = useStore((s) => currentRoom(s.project, s.roomId));
  const cls = useStore((s) => currentClass(s.project, s.classId));
  const selection = useStore((s) => s.selection);
  const seats = roomSeats(room).length;
  const showCanvas = mode === 'layout' || mode === 'seating';
  return (
    <footer className="statusbar">
      <div className="status-left">
        {mode === 'layout' && (
          <>
            <button type="button" className={`status-toggle ${edgeSnap ? 'is-on' : ''}`} onClick={() => useStore.setState({ edgeSnap: !edgeSnap })} aria-pressed={edgeSnap}>
              <IconMagnet size={14} /> Snap to edges
            </button>
            <button type="button" className={`status-toggle ${gridSnap ? 'is-on' : ''}`} onClick={() => useStore.setState({ gridSnap: !gridSnap })} aria-pressed={gridSnap}>
              <IconGrid size={14} /> Grid 5 cm
            </button>
            <span className="status-text">
              {room.name}: {room.tables.length} items, {seats} seats
              {selection.length > 0 && `, ${selection.length} selected`}
            </span>
          </>
        )}
        {mode === 'seating' && (
          <span className="status-text">
            {cls ? `${cls.name} in ${room.name}` : room.name}: {seats} seats
          </span>
        )}
        {mode === 'classes' && cls && <span className="status-text">{cls.name}: {cls.students.length} students</span>}
        {mode === 'groups' && cls && <span className="status-text">{cls.name}: {cls.students.length} students</span>}
      </div>
      {showCanvas && (
        <div className="status-right">
          <IconButton label="Zoom out" onClick={() => bus.emit('zoomOut')}>
            <IconMinus size={14} />
          </IconButton>
          <span className="zoom-value">{Math.round(zoom * 100)}%</span>
          <IconButton label="Zoom in" onClick={() => bus.emit('zoomIn')}>
            <IconPlus size={14} />
          </IconButton>
          <IconButton label={`Zoom to fit (${modKey}0)`} onClick={() => bus.emit('zoomFit')}>
            <IconFit size={14} />
          </IconButton>
        </div>
      )}
    </footer>
  );
}

function ConfirmDialog() {
  const c = useStore((s) => s.confirmState);
  if (!c) return null;
  return (
    <Modal
      title={c.title}
      width={420}
      onClose={() => c.resolve(false)}
      footer={
        <>
          <Button onClick={() => c.resolve(false)}>{c.cancelLabel ?? 'Cancel'}</Button>
          <Button variant={c.danger ? 'danger' : 'primary'} onClick={() => c.resolve(true)} autoFocus>
            {c.confirmLabel ?? 'OK'}
          </Button>
        </>
      }
    >
      {c.message && <p>{c.message}</p>}
    </Modal>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

const SHORTCUTS: [string, [string, string][]][] = [
  [
    'Room layout',
    [
      ['Move a table', 'Drag it; edges snap together'],
      ['Place freely', `Hold ${isMac ? '⌥ Option' : 'Alt'} while dragging`],
      ['Pivot', 'Drag the round handle, or R / ⇧R for 90°, [ and ] for 15°'],
      ['Nudge', 'Arrow keys, with ⇧ for 10 cm'],
      ['Select several', `Drag a box on the floor, or ⇧-click`],
      ['Select joined tables', 'Double-click a table'],
      ['Duplicate', `${modKey}D`],
      ['Delete', '⌫'],
    ],
  ],
  [
    'Seating plan',
    [
      ['Seat a student', 'Drag from the list onto a seat'],
      ['Swap two students', 'Drag one onto the other'],
      ['Unseat', 'Drag back to the list, or select and press ⌫'],
      ['Lock a seat', 'Right-click a student, or select and press L'],
      ['Auto sort', `${modKey}K`],
    ],
  ],
  [
    'Classes',
    [['Add a relationship', 'Type part of a name, Tab or ↓ to complete, Enter to add']],
  ],
  [
    'Groups',
    [
      ['Suggest groups', 'Enter the groups you have, then pick one of the suggestions'],
      ['Move a student', 'Drag into another group, or onto a student to swap'],
      ['Swap two groups', 'Drag a group by its handle onto another group'],
      ['Seat groups at tables', 'Seat groups in a room, in the right-hand panel'],
      ['Lock in a group', 'Right-click a student, or click the lock'],
      ['Sort again', `${modKey}K`],
      ['Save as PDF', `${modKey}E`],
    ],
  ],
  [
    'Canvas',
    [
      ['Pan', 'Two-finger scroll, or hold Space and drag'],
      ['Zoom', `Pinch, or ${modKey}+ / ${modKey}−, ${modKey}0 to fit`],
    ],
  ],
];

function HelpDialog() {
  return (
    <Modal title="Shortcuts" onClose={() => useStore.setState({ helpOpen: false })} width={620}>
      <div className="shortcuts">
        {SHORTCUTS.map(([group, items]) => (
          <section key={group}>
            <h4 className="sub-title">{group}</h4>
            <dl>
              {items.map(([k, v]) => (
                <div key={k} className="shortcut-row">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
