// What JobMech has found out about single models: how much they can read, and which optional parts of a request they
// refuse. Kept in a small file, so that a model does not have to refuse the same thing before every answer.
import { store as disk } from '../host.js';

const FILE = 'ai-models.json';
const KEEP_DAYS = 30;                                        // providers change their models all the time
const idOf = (cfg) => (cfg && cfg.id && cfg.model ? `${cfg.id}:${cfg.model}` : '');
let notes = null;

export async function loadNotes() {
  if (notes) return;
  const saved = await disk.readJson(FILE).catch(() => null);
  if (notes) return;
  notes = {};
  for (const [k, n] of Object.entries((saved && saved.models) || {})) if (n && Date.now() - Date.parse(n.at) < KEEP_DAYS * 86400000) notes[k] = n;
}

/** { no, ctx }. no: the optional parts it refuses. ctx: the tokens it can read and write in one go. Empty when nothing is known. */
export const noteOf = (cfg) => (notes && notes[idOf(cfg)]) || {};

export async function note(cfg, found) {
  const k = idOf(cfg);
  if (!k) return;
  await loadNotes();
  notes[k] = { at: new Date().toISOString(), ...notes[k], ...found };
  await disk.writeJson(FILE, { v: 1, models: notes }).catch(() => {});            // only saves time, so it may fail
}

export async function forgetNotes() { notes = {}; await disk.writeJson(FILE, { v: 1, models: notes }).catch(() => {}); }
