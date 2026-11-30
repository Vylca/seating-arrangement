// Electron main process for Seating Planner.
// Plain CommonJS so it runs without a separate build step.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const isMac = process.platform === 'darwin';
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const PROJECT_EXT = 'seatplan';

/** @type {BrowserWindow | null} */
let mainWindow = null;
let isDirty = false;
let forceClose = false;
let isQuitting = false;
/** File requested before the renderer was ready (Finder double-click, CLI arg). */
let pendingOpenPath = null;
let rendererReady = false;

function projectPathFromArgv(argv) {
  return argv.find((a) => typeof a === 'string' && a.toLowerCase().endsWith(`.${PROJECT_EXT}`)) || null;
}

function sendMenu(action) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('menu', action);
}

function requestOpen(filePath) {
  if (!filePath) return;
  if (mainWindow && rendererReady) {
    mainWindow.webContents.send('open-file', filePath);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    pendingOpenPath = filePath;
    if (!mainWindow && app.isReady()) createWindow();
  }
}

function createWindow() {
  rendererReady = false;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Seating Planner',
    backgroundColor: '#f4f2ee',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 16, y: 18 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow && mainWindow.show());

  if (DEV_URL) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // Open external links in the default browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (DEV_URL && url.startsWith(DEV_URL)) return;
    event.preventDefault();
  });

  mainWindow.on('close', async (event) => {
    if (forceClose || !isDirty) return;
    event.preventDefault();
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Save', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: 'Do you want to save the changes you made?',
      detail: "Your changes will be lost if you don't save them.",
    });
    if (response === 0) {
      sendMenu('save-and-close');
    } else if (response === 1) {
      forceClose = true;
      mainWindow.close();
    } else {
      isQuitting = false;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    forceClose = false;
    isDirty = false;
  });
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------
function buildMenu() {
  const item = (label, action, accelerator) => ({ label, accelerator, click: () => sendMenu(action) });

  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [];

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    });
  }

  template.push({
    label: 'File',
    submenu: [
      item('New Project', 'new', 'CmdOrCtrl+N'),
      item('Open…', 'open', 'CmdOrCtrl+O'),
      ...(isMac ? [{ role: 'recentDocuments', submenu: [{ role: 'clearRecentDocuments' }] }] : []),
      { type: 'separator' },
      item('Save', 'save', 'CmdOrCtrl+S'),
      item('Save As…', 'saveAs', 'Shift+CmdOrCtrl+S'),
      { type: 'separator' },
      item('Import Classes from CSV…', 'importCsv', 'CmdOrCtrl+I'),
      item('Save CSV Template…', 'csvTemplate'),
      { type: 'separator' },
      item('Export as PDF…', 'exportPdf', 'CmdOrCtrl+E'),
      item('Export as PNG…', 'exportPng', 'Shift+CmdOrCtrl+E'),
      item('Export as CSV…', 'exportCsv'),
      item('Print…', 'print', 'CmdOrCtrl+P'),
      { type: 'separator' },
      isMac ? { role: 'close' } : { role: 'quit' },
    ],
  });

  template.push({
    label: 'Edit',
    submenu: [
      item('Undo', 'undo', 'CmdOrCtrl+Z'),
      item('Redo', 'redo', isMac ? 'Shift+Cmd+Z' : 'Ctrl+Y'),
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      item('Duplicate', 'duplicate', 'CmdOrCtrl+D'),
      item('Select All', 'selectAll', 'CmdOrCtrl+A'),
    ],
  });

  template.push({
    label: 'View',
    submenu: [
      item('Room Layout', 'mode:layout', 'CmdOrCtrl+1'),
      item('Classes', 'mode:classes', 'CmdOrCtrl+2'),
      item('Seating Plan', 'mode:seating', 'CmdOrCtrl+3'),
      item('Groups', 'mode:groups', 'CmdOrCtrl+4'),
      { type: 'separator' },
      item('Zoom In', 'zoomIn', 'CmdOrCtrl+='),
      item('Zoom Out', 'zoomOut', 'CmdOrCtrl+-'),
      item('Zoom to Fit', 'zoomFit', 'CmdOrCtrl+0'),
      { type: 'separator' },
      { role: 'togglefullscreen' },
      ...(DEV_URL || !app.isPackaged ? [{ role: 'toggleDevTools' }, { role: 'reload' }] : []),
    ],
  });

  template.push({
    label: 'Arrange',
    submenu: [item('Auto Sort…', 'autoSort', 'CmdOrCtrl+K'), item('Clear', 'clearSeating')],
  });

  template.push({ role: 'windowMenu' });

  template.push({
    role: 'help',
    submenu: [item('Keyboard Shortcuts', 'help', 'CmdOrCtrl+/')],
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
const projectFilters = [{ name: 'Seating Plan Project', extensions: [PROJECT_EXT] }];

async function readProject(filePath) {
  const content = await fs.readFile(filePath, 'utf8');
  app.addRecentDocument(filePath);
  return { path: filePath, content };
}

function registerIpc() {
  ipcMain.handle('renderer-ready', () => {
    rendererReady = true;
    const p = pendingOpenPath;
    pendingOpenPath = null;
    return p;
  });

  ipcMain.handle('project:open', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: projectFilters,
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return readProject(res.filePaths[0]);
  });

  ipcMain.handle('project:read', async (_e, filePath) => readProject(filePath));

  ipcMain.handle('project:save', async (_e, { path: target, content, saveAs, suggestedName }) => {
    let filePath = target;
    if (!filePath || saveAs) {
      const res = await dialog.showSaveDialog(mainWindow, {
        defaultPath: filePath || `${suggestedName || 'Seating Plan'}.${PROJECT_EXT}`,
        filters: projectFilters,
      });
      if (res.canceled || !res.filePath) return null;
      filePath = res.filePath;
      if (!filePath.toLowerCase().endsWith(`.${PROJECT_EXT}`)) filePath += `.${PROJECT_EXT}`;
    }
    const tmp = `${filePath}.tmp`;
    await fs.writeFile(tmp, content, 'utf8');
    await fs.rename(tmp, filePath);
    app.addRecentDocument(filePath);
    return filePath;
  });

  ipcMain.handle('csv:open', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        { name: 'CSV / Text', extensions: ['csv', 'tsv', 'txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const filePath = res.filePaths[0];
    const data = await fs.readFile(filePath);
    return { name: path.basename(filePath), data: new Uint8Array(data) };
  });

  ipcMain.handle('file:save', async (_e, { data, suggestedName, filters }) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      defaultPath: suggestedName,
      filters: filters || [],
    });
    if (res.canceled || !res.filePath) return null;
    const buf = typeof data === 'string' ? data : Buffer.from(data);
    await fs.writeFile(res.filePath, buf);
    return res.filePath;
  });

  // The renderer switches to its print view before calling this, so the PDF contains
  // exactly what would be printed.
  ipcMain.handle('pdf:save', async (_e, { suggestedName, landscape, pageSize }) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      defaultPath: suggestedName,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const data = await mainWindow.webContents.printToPDF({
      landscape: !!landscape,
      pageSize: pageSize || 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
    await fs.writeFile(res.filePath, data);
    return res.filePath;
  });

  ipcMain.on('window:set-dirty', (_e, dirty) => {
    isDirty = !!dirty;
    if (mainWindow && isMac) mainWindow.setDocumentEdited(isDirty);
  });

  ipcMain.on('window:set-title', (_e, { title, filePath }) => {
    if (!mainWindow) return;
    mainWindow.setTitle(title || 'Seating Planner');
    if (isMac) mainWindow.setRepresentedFilename(filePath || '');
  });

  ipcMain.on('window:close-confirmed', () => {
    if (!mainWindow) return;
    forceClose = true;
    mainWindow.close();
    if (isQuitting) app.quit();
  });

  ipcMain.on('window:cancel-close', () => {
    isQuitting = false;
  });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  pendingOpenPath = projectPathFromArgv(process.argv);

  app.on('second-instance', (_event, argv) => {
    const p = projectPathFromArgv(argv);
    if (p) requestOpen(p);
    else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  // macOS: Finder double-click / Dock drop / Open Recent.
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    requestOpen(filePath);
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.whenReady().then(() => {
    app.setName('Seating Planner');
    registerIpc();
    buildMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac || isQuitting) app.quit();
  });
}
