// Thin abstraction over the Electron preload API, with browser fallbacks so the
// renderer can also run in a normal browser during development.

interface DesktopApi {
  platform: string;
  rendererReady: () => Promise<string | null>;
  openProject: () => Promise<{ path: string; content: string } | null>;
  readProject: (path: string) => Promise<{ path: string; content: string }>;
  saveProject: (args: { path: string | null; content: string; saveAs: boolean; suggestedName: string }) => Promise<string | null>;
  openCsv: () => Promise<{ name: string; data: Uint8Array } | null>;
  saveFile: (args: { data: string | Uint8Array; suggestedName: string; filters?: { name: string; extensions: string[] }[] }) => Promise<string | null>;
  savePdf: (args: { suggestedName: string; landscape: boolean; pageSize: string }) => Promise<string | null>;
  setDirty: (dirty: boolean) => void;
  setTitle: (title: string, filePath: string | null) => void;
  closeConfirmed: () => void;
  cancelClose: () => void;
  onMenu: (cb: (action: string) => void) => () => void;
  onOpenFile: (cb: (path: string) => void) => () => void;
}

declare global {
  interface Window {
    api?: DesktopApi;
  }
}

const api = typeof window !== 'undefined' ? window.api : undefined;

export const isDesktop = !!api;
export const isMac = api ? api.platform === 'darwin' : typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
export const modKey = isMac ? '⌘' : 'Ctrl+';

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

function download(data: string | Uint8Array, name: string, mime: string) {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const platform = {
  async rendererReady(): Promise<string | null> {
    return api ? api.rendererReady() : null;
  },

  async openProject(): Promise<{ path: string | null; content: string } | null> {
    if (api) return api.openProject();
    const file = await pickFile('.seatplan,application/json');
    if (!file) return null;
    return { path: null, content: await file.text() };
  },

  async readProject(path: string) {
    if (!api) throw new Error('Not available');
    return api.readProject(path);
  },

  /** Returns the saved path (desktop), 'downloaded' (browser) or null if cancelled. */
  async saveProject(content: string, path: string | null, saveAs: boolean, suggestedName: string): Promise<string | null> {
    if (api) return api.saveProject({ path, content, saveAs, suggestedName });
    download(content, `${suggestedName}.seatplan`, 'application/json');
    return 'downloaded';
  },

  async openCsv(): Promise<{ name: string; data: Uint8Array } | null> {
    if (api) return api.openCsv();
    const file = await pickFile('.csv,.tsv,.txt,text/csv');
    if (!file) return null;
    return { name: file.name, data: new Uint8Array(await file.arrayBuffer()) };
  },

  async saveFile(data: string | Uint8Array, suggestedName: string, mime: string, extensions: string[]): Promise<string | null> {
    if (api) return api.saveFile({ data, suggestedName, filters: [{ name: extensions[0].toUpperCase(), extensions }] });
    download(data, suggestedName, mime);
    return suggestedName;
  },

  /**
   * Save the current print view as a PDF. Desktop: native save dialog. Browser: the print
   * dialog (choose "Save as PDF"). Returns the path, 'printed' or null if cancelled.
   */
  async savePdf(suggestedName: string, landscape: boolean, pageSize: string): Promise<string | null> {
    if (api) return api.savePdf({ suggestedName, landscape, pageSize });
    window.print();
    return 'printed';
  },

  setDirty(dirty: boolean) {
    api?.setDirty(dirty);
  },

  setTitle(title: string, filePath: string | null) {
    if (api) api.setTitle(title, filePath);
    else document.title = title;
  },

  closeConfirmed() {
    api?.closeConfirmed();
  },

  cancelClose() {
    api?.cancelClose();
  },

  onMenu(cb: (action: string) => void): () => void {
    return api ? api.onMenu(cb) : () => {};
  },

  onOpenFile(cb: (path: string) => void): () => void {
    return api ? api.onOpenFile(cb) : () => {};
  },
};

export function baseName(path: string | null): string | null {
  if (!path) return null;
  const name = path.split(/[\\/]/).pop() ?? path;
  return name.replace(/\.seatplan$/i, '');
}
