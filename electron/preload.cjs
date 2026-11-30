// Preload: exposes a small, typed-by-convention API to the renderer.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  rendererReady: () => ipcRenderer.invoke('renderer-ready'),
  openProject: () => ipcRenderer.invoke('project:open'),
  readProject: (filePath) => ipcRenderer.invoke('project:read', filePath),
  saveProject: (args) => ipcRenderer.invoke('project:save', args),
  openCsv: () => ipcRenderer.invoke('csv:open'),
  saveFile: (args) => ipcRenderer.invoke('file:save', args),
  savePdf: (args) => ipcRenderer.invoke('pdf:save', args),
  setDirty: (dirty) => ipcRenderer.send('window:set-dirty', dirty),
  setTitle: (title, filePath) => ipcRenderer.send('window:set-title', { title, filePath }),
  closeConfirmed: () => ipcRenderer.send('window:close-confirmed'),
  cancelClose: () => ipcRenderer.send('window:cancel-close'),
  onMenu: (cb) => {
    const listener = (_e, action) => cb(action);
    ipcRenderer.on('menu', listener);
    return () => ipcRenderer.removeListener('menu', listener);
  },
  onOpenFile: (cb) => {
    const listener = (_e, filePath) => cb(filePath);
    ipcRenderer.on('open-file', listener);
    return () => ipcRenderer.removeListener('open-file', listener);
  },
});
