// Bridge to the native host (JobMech.exe). Every capability outside the page goes through here:
// files, API keys, network, dialogs and PDF printing.
import { tr, fromHost } from './i18n.js';
import { crc32, utf8 } from './util.js';

const wv = window.chrome && window.chrome.webview;
export const hosted = !!wv;

// Starts anywhere: after a reload, a late answer to the page before must not pass for an answer to this one.
let seq = Math.floor(Math.random() * 1e9);
const pending = new Map();
const listeners = new Map();

if (wv) {
  wv.addEventListener('message', (e) => {
    const m = e.data;
    if (!m) return;
    if (m.ev) {
      const fns = listeners.get(m.ev);
      if (fns) for (const fn of [...fns]) { try { fn(m.d); } catch (err) { console.error(err); } }
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.r); else p.reject(Object.assign(new Error(fromHost(m.e) || tr('Host error')), { raw: m.e }));     // raw: the program's own words, for code that looks into them
  });
}

export function call(method, params = {}) {
  if (!wv) return Promise.reject(new Error(tr('JobMech must be opened through JobMech.exe.')));
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    wv.postMessage({ id, m: method, p: params });
  });
}

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}

// ---- storage inside the data folder -------------------------------------------------------

/** Files that could not be read since the start: path -> where a copy was put. */
export const damaged = new Map();

/**
 * A damaged file reads as if it were missing, and the next save would write over it. So a copy goes to backups\damaged
 * first. The name carries a checksum: the same damage is copied once, not at every start.
 */
export async function keepCopy(path, text) {
  const sum = crc32(utf8(text)).toString(16).padStart(8, '0');
  const [, name, ext] = /^(.*?)(\.\w+)?$/s.exec(path.replace(/[\\/]+/g, '-'));
  const copy = 'backups/damaged/' + name + '-' + sum + (ext || '');
  damaged.set(path, copy);
  if (!(await store.exists(copy))) await store.write(copy, text);
}

export const store = {
  async read(path) { const r = await call('store.read', { path }); return r.exists ? r.text : null; },
  async readJson(path, fallback = null) {
    const t = await store.read(path);
    if (t == null || !t.trim()) return fallback;
    try { return JSON.parse(t); } catch { /* below */ }
    await keepCopy(path, t).catch(() => {});
    return fallback;
  },
  write(path, text) { return call('store.write', { path, text }); },
  writeJson(path, value) { return call('store.write', { path, text: JSON.stringify(value, null, 1) }); },
  async readBinary(path) { const r = await call('store.readBinary', { path }); return r.exists ? r.base64 : null; },
  writeBinary(path, base64) { return call('store.writeBinary', { path, base64 }); },
  remove(path) { return call('store.delete', { path }); },
  list(path) { return call('store.list', { path }); },
  exists(path) { return call('store.exists', { path }); },
};

export const secrets = {
  set(name, value, host) { return call('secrets.set', { name, value, host }); },
  info(name) { return call('secrets.info', { name }); },
  remove(name) { return call('secrets.delete', { name }); },
};

// ---- network: streamed text arrives through onChunk, the promise resolves at the end -----
let httpSeq = 0;
export async function http({ url, method = 'GET', headers = {}, body = null, secret = '', stream = false, timeoutMs = 240000, signal = null }, onChunk = null) {
  const reqId = 'r' + (++httpSeq) + '_' + Date.now().toString(36);
  let off = null;
  if (stream && onChunk) off = on('http.chunk', (d) => { if (d.reqId === reqId) onChunk(d.text); });
  const abort = () => { call('http.abort', { reqId }).catch(() => {}); };
  if (signal) {
    if (signal.aborted) { if (off) off(); const e = new Error(tr('Cancelled')); e.name = 'AbortError'; throw e; }
    signal.addEventListener('abort', abort, { once: true });
  }
  try {
    const r = await call('http.request', { reqId, url, method, headers, body, secret, stream, timeoutMs });
    if (r.aborted) { const e = new Error(tr('Cancelled')); e.name = 'AbortError'; throw e; }
    return r;
  } finally {
    if (off) off();
    if (signal) signal.removeEventListener('abort', abort);
  }
}

export const dialog = {
  save(opts) { return call('dialog.save', opts); },
  open(opts) { return call('dialog.open', opts); },
  folder(opts) { return call('dialog.folder', opts); },
};

// ---- the data folder as a whole: one backup file out, a backup file or another data folder in
export const data = {
  exportBackup(path) { return call('data.export', { path }); },
  importFrom(path) { return call('data.import', { path }); },
  /** Today's backup in backups\\, unless there is one or nothing changed: { made, path, files }. */
  autoBackup() { return call('data.autoBackup'); },
  /** The backups that can be restored from a list, newest first: [{ name, path, daily, size, modified }]. */
  backups() { return call('data.backups'); },
  /** The folder for a second copy of every daily backup. action: '' reads it, 'choose' asks for one, 'clear' forgets it. */
  backupFolder(action = '', opts = {}) { return call('data.backupFolder', { action, ...opts }); },
  /** Puts the newest daily backup into that folder: { folder, copied, problem }. */
  copyBackup() { return call('data.copyBackup'); },
};

export const fs = {
  write(path, base64) { return call('fs.write', { path, base64 }); },
  exists(path) { return call('fs.exists', { path }); },
  reveal(path) { return call('fs.reveal', { path }); },
  open(path) { return call('fs.open', { path }); },
};

export const app = {
  info: () => call('app.info'),
  quit: () => call('app.quit'),
  /**
   * The answer to the event 'app.closing': everything is saved and the window may close, or it has to stay open. With
   * `hide` it only goes away and JobMech keeps running next to the clock.
   */
  closeAnswer: (stay, hide = false) => call('app.closeAnswer', { stay: !!stay, hide: !!hide }),
  /** Whether JobMech may keep running without its window, with an icon next to the clock. */
  background: (on) => call('app.background', { on: !!on, open: tr('Open JobMech'), quit: tr('Quit') }),
  /** A Windows notification. A click opens the window and sends the event 'app.notified' with `route`. */
  notify: (title, text, route = '') => call('app.notify', { title, text, route }),
  /** Starting with Windows: reads it, or changes it when `on` is given. Returns { on, current }. */
  autostart: (on) => call('app.autostart', on == null ? {} : { on: !!on }),
  openExternal: (url) => call('shell.open', { url }),
  theme: (dark, bg, fg) => call('window.theme', { dark, bg, fg }),
  hardware: () => call('sys.hardware'),
  printPdf: (path, widthIn, heightIn, scale = 1) => call('pdf.print', { path, widthIn, heightIn, scale }),
  log: (level, text) => call('log.write', { level, text: String(text).slice(0, 4000) }).catch(() => {}),
  ollamaLaunch: () => call('ollama.launch'),
  ollamaInstall: () => call('ollama.install'),
};
