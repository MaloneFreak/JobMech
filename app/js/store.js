// Data layer. Everything lives in plain files inside the data folder:
//   settings.json      preferences and the chosen AI engine (API keys are NOT here; the host encrypts them)
//   profile.json       personal details
//   photo.jpg          portrait
//   memory.md          career story, verified facts and known gaps (human readable, the AI reads it too)
//   story-draft.json   what was typed as "Your background" and not saved to memory yet
//   writing-sample.md  a text the user wrote, so that the documents can follow their way of writing
//   applications/*.json one file per application + index.json
//   trash/*.json       deleted applications, kept for 30 days
//   unfinished/*.json  what the AI had already written when a run broke off
import { store as disk, secrets, app as hostApp, keepCopy } from './host.js';
import { uid, isoDate, addDays } from './util.js';
import { normalizeLang } from './doclang.js';
import { PROVIDERS } from './ai/providers.js';
import { styleStats } from './style.js';
import { tr } from './i18n.js';

export const state = {
  info: { version: '', dev: false, dataDir: '', downloadsDir: '' },
  settings: null,
  profile: null,
  photo: '',
  memory: { story: '', facts: [], gaps: [] },
  sample: '',
  apps: [],
  unreadable: [],          // files in applications\ that could not be read
  writing: false,          // the AI is writing documents right now
  migrated: null,
};

const subs = new Set();
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const emit = (what) => { for (const fn of [...subs]) { try { fn(what); } catch (e) { console.error(e); } } };

export function defaultSettings() {
  return {
    version: 2,
    onboarded: false,
    theme: 'system',
    uiLanguage: '',          // '' follows Windows (i18n.js)
    ai: { provider: '', models: {}, endpoints: { ollama: 'http://127.0.0.1:11434', custom: 'http://127.0.0.1:1234/v1' }, humanize: true, factCheck: true, matchStyle: true, backups: {} },
    docs: { palette: 'navy', font: 'calibri', density: 'normal', enDash: false },
    memory: { autoSave: true },
    export: { lastDir: '' },
    updates: { check: true, lastCheck: '', latest: '', url: '' },
    backup: { daily: true },
    background: { on: false, told: false },                 // told: the user knows that closing the window does not end JobMech
    notify: { jobs: true, reminders: true },
    followUp: { days: 7 },                                    // after applying, remind to ask for news. 0: never
  };
}

export function defaultProfile() {
  return { fullName: '', headline: '', email: '', phone: '', street: '', postalCity: '', location: '', nationality: '', workPermit: '', birthDate: '', linkedin: '', website: '', languages: '' };
}

function merge(base, over) {
  if (!over || typeof over !== 'object') return base;
  for (const [k, v] of Object.entries(over)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') merge(base[k], v);
    else base[k] = v;
  }
  return base;
}

// ---------------------------------------------------------------------------------- start-up

export async function init() {
  state.info = await hostApp.info();
  const hasSettings = await disk.exists('settings.json');
  if (!hasSettings) {
    const fromV1 = (p) => p && ('setupCompleted' in p || 'aiProvider' in p || 'title' in p);
    const legacy = await disk.readJson('profile.json', null);
    if (fromV1(legacy)) state.migrated = await migrateV1(legacy);
    else {
      // settings.json is written last: when it is missing but the backup is there, the move broke off halfway
      const backup = await disk.readJson('backup-v1/profile.json', null);
      if (fromV1(backup)) state.migrated = await migrateV1(backup, { resumed: true });
    }
  }
  state.settings = merge(defaultSettings(), await disk.readJson('settings.json', {}));
  state.profile = merge(defaultProfile(), await disk.readJson('profile.json', {}));
  const pb = await disk.readBinary('photo.jpg');
  state.photo = pb ? 'data:image/jpeg;base64,' + pb : '';
  await reloadMemory();
  await reloadSample();
  await loadIndex();
}

export async function saveSettings() {
  await disk.writeJson('settings.json', state.settings);
  emit('settings');
}

export async function saveProfile() {
  await disk.writeJson('profile.json', state.profile);
  await saveMemory();
  emit('profile');
}

export async function setPhoto(dataUrl) {
  state.photo = dataUrl || '';
  if (dataUrl) await disk.writeBinary('photo.jpg', dataUrl.slice(dataUrl.indexOf(',') + 1));
  else await disk.remove('photo.jpg');
  emit('photo');
}

// ---------------------------------------------------------------------------------- memory.md

const SECTION = { profile: 'Profile', story: 'Career story', facts: 'Verified facts', gaps: 'Known gaps' };
const LEGACY_SECTION = {
  'personal & contact information': 'profile',
  'base cv & natural language career story': 'story',
  'verified career facts & q&a discoveries': 'facts',
};
let lastMemoryText = null;

function sectionKey(title) {
  const t = title.trim().toLowerCase();
  for (const [k, v] of Object.entries(SECTION)) if (t === v.toLowerCase()) return k;
  return LEGACY_SECTION[t] || null;
}

export function parseMemory(md) {
  const out = { story: '', facts: [], gaps: [] };
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const buckets = { profile: [], story: [], facts: [], gaps: [] };
  let cur = null;
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    const key = m ? sectionKey(m[1]) : null;
    if (key) { cur = key; continue; }
    if (cur) buckets[cur].push(line);
  }
  out.story = buckets.story.join('\n').trim();

  let group = { label: '', date: '' };
  let item = null;
  const flush = () => {
    if (!item) return;
    const f = parseFactItem(item.raw);
    if (f.fact || f.q || f.a) out.facts.push({ id: uid('f'), label: group.label, date: group.date, n: item.n, ...f });
    item = null;
  };
  for (const line of buckets.facts) {
    const hm = /^###\s+(.+?)\s*$/.exec(line);
    if (hm) {
      flush();
      let label = hm[1].replace(/^Added from Application:\s*/i, '').replace(/^Added on\s*/i, '');
      let date = '';
      const dm = /\(?(\d{4}-\d{2}-\d{2})\)?\s*$/.exec(label);
      if (dm) { date = dm[1]; label = label.slice(0, dm.index).trim(); }
      group = { label: label.replace(/[\s·-]+$/, ''), date };
      continue;
    }
    const im = /^\s*(?:[-*]|(\d+)\.)\s+(.*)$/.exec(line);
    if (im && !/^\s{2,}/.test(line)) {
      flush();
      item = { raw: im[2], n: im[1] ? +im[1] : 0 };
      continue;
    }
    if (item && line.trim()) item.raw += '\n' + line.trim();
    else if (!item && line.trim() && !line.trim().startsWith('>')) item = { raw: line.trim(), n: 0 };
  }
  flush();

  for (const line of buckets.gaps) {
    const g = line.replace(/^\s*[-*]\s+/, '').trim();
    if (g && !g.startsWith('>')) out.gaps.push(g);
  }
  return out;
}

function parseFactItem(raw) {
  const parts = String(raw).split(/\*\*(Fact|Q|A|Context|Answer|Note|Additional Note):\*\*/i);
  const o = { fact: '', q: '', a: '' };
  if (parts.length === 1) { o.fact = raw.trim(); return o; }
  for (let i = 1; i < parts.length; i += 2) {
    const tag = parts[i].toLowerCase();
    const val = (parts[i + 1] || '').replace(/\s*\n\s*/g, ' ').trim();
    if (!val) continue;
    if (tag === 'q' || tag === 'context') o.q = val;
    else if (tag === 'a' || tag === 'answer') o.a = val;
    else o.fact = o.fact ? o.fact + ' ' + val : val;
  }
  return o;
}

/**
 * The headings a text for memory.md would need and does not have: without its heading, everything below it is lost.
 * A part that holds nothing at present may be missing.
 */
export function missingHeadings(md) {
  const found = new Set(String(md || '').split(/\r?\n/).map((line) => { const m = /^##\s+(.+?)\s*$/.exec(line); return m ? sectionKey(m[1]) : null; }));
  const { story, facts, gaps } = state.memory;
  return [['story', story.trim()], ['facts', facts.length], ['gaps', gaps.length]].filter(([key, has]) => has && !found.has(key)).map(([key]) => '## ' + SECTION[key]);
}

/** Text that belongs to no part, or stands in the profile block, which is written anew at every save. */
function strayText(md) {
  let part = null;
  return String(md || '').split(/\r?\n/).some((line) => {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m && sectionKey(m[1])) { part = sectionKey(m[1]); return false; }
    if (part && part !== 'profile') return false;
    return !!line.trim() && !/^(?:#|>|\s*[-*] [^:]{1,40}:)/.test(line);
  });
}

export function serializeMemory() {
  const p = state.profile || {};
  const row = (k, v) => (v ? `- ${k}: ${v}\n` : '');
  let md = '# JobMech memory\n\n';
  md += tr('> JobMech reads this file for every application, so you never have to explain yourself twice.\n');
  md += tr('> You can edit it here or inside the app (Memory). Keep the "##" headings as they are.\n\n');
  md += `## ${SECTION.profile}\n`;
  md += row('Name', p.fullName) + row('Headline', p.headline) + row('Email', p.email) + row('Phone', p.phone)
    + row('Address', [p.street, p.postalCity].filter(Boolean).join(', ')) + row('Location', p.location)
    + row('Nationality', p.nationality) + row('Work permit', p.workPermit) + row('Date of birth', p.birthDate)
    + row('LinkedIn', p.linkedin) + row('Website', p.website) + row('Languages', p.languages);
  md += '\n';
  const story = (state.memory.story || '').trim()
    .replace(/^##(\s+(?:Profile|Career story|Verified facts|Known gaps)\s*)$/gim, '###$1');
  md += `## ${SECTION.story}\n${story}\n\n`;
  md += `## ${SECTION.facts}\n`;
  let lastKey = null;
  for (const f of state.memory.facts) {
    const key = (f.label || 'Notes') + '|' + (f.date || '');
    if (key !== lastKey) {
      md += `\n### ${f.label || 'Notes'}${f.date ? ' (' + f.date + ')' : ''}\n`;
      lastKey = key;
    }
    const one = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
    if (f.q || f.a) {
      const bits = [];
      if (f.fact) bits.push(`**Fact:** ${one(f.fact)}`);
      if (f.q) bits.push(`**Q:** ${one(f.q)}`);
      if (f.a) bits.push(`**A:** ${one(f.a)}`);
      md += '- ' + bits.join('\n  ') + '\n';
    } else {
      md += `- ${one(f.fact)}\n`;
    }
  }
  md += `\n## ${SECTION.gaps}\n`;
  for (const g of state.memory.gaps) md += `- ${String(g).replace(/\s*\n\s*/g, ' ').trim()}\n`;
  return md;
}

export async function reloadMemory() {
  const md = await disk.read('memory.md');
  if (md == null) { state.memory = { story: '', facts: [], gaps: [] }; lastMemoryText = null; return false; }
  if (md === lastMemoryText) return false;
  // Edited in another program, and a heading went missing on the way: the next save would drop the text below it.
  if (missingHeadings(md).length || strayText(md)) await keepCopy('memory.md', md).catch(() => {});
  state.memory = parseMemory(md);
  lastMemoryText = md;
  emit('memory');
  return true;
}

export async function saveMemory() {
  const md = serializeMemory();
  lastMemoryText = md;
  await disk.write('memory.md', md);
  emit('memory');
}

export async function saveRawMemory(md) {
  await disk.write('memory.md', md);
  lastMemoryText = null;
  await reloadMemory();
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** items: [{ fact, q, a }] - skips entries that are already stored. Returns how many were added. */
export function addFacts(label, items) {
  let added = 0;
  const date = isoDate();
  for (const it of items || []) {
    const fact = String(it.fact || '').trim();
    const q = String(it.q || '').trim();
    const a = String(it.a || '').trim();
    if (!fact && !a) continue;
    const key = norm(fact || a);
    if (state.memory.facts.some((f) => norm(f.fact || f.a) === key)) continue;
    state.memory.facts.push({ id: uid('f'), label, date, fact, q, a });
    added++;
  }
  return added;
}

export function addGaps(items) {
  let added = 0;
  for (const g of items || []) {
    const t = String(g || '').trim();
    if (!t) continue;
    if (state.memory.gaps.some((x) => norm(x) === norm(t))) continue;
    state.memory.gaps.push(t);
    added++;
  }
  return added;
}

/** The candidate's whole background as plain text for the AI. */
export function memoryForAi() {
  const p = state.profile;
  const lines = [];
  lines.push('PERSONAL DETAILS');
  const add = (k, v) => { if (v) lines.push(`${k}: ${v}`); };
  add('Name', p.fullName); add('Current headline', p.headline); add('Email', p.email); add('Phone', p.phone);
  add('Street address', p.street); add('Postal code and city', p.postalCity); add('Location', p.location);
  add('Nationality', p.nationality); add('Work permit / visa', p.workPermit); add('Date of birth', p.birthDate);
  add('LinkedIn', p.linkedin); add('Website', p.website); add('Languages', p.languages);
  lines.push('', 'CAREER STORY AND EARLIER DOCUMENTS (raw material; may contain old applications addressed to other employers)');
  lines.push(state.memory.story.trim() || '(empty)');
  if (state.memory.facts.length) {
    lines.push('', 'VERIFIED FACTS THE CANDIDATE CONFIRMED IN EARLIER APPLICATIONS');
    for (const f of state.memory.facts) {
      if (f.fact) lines.push('- ' + f.fact);
      else lines.push(`- Asked: "${f.q}" Candidate answered: "${f.a}"`);
    }
  }
  if (state.memory.gaps.length) {
    lines.push('', 'KNOWN GAPS (the candidate does NOT have these; never claim them and do not ask about them again)');
    for (const g of state.memory.gaps) lines.push('- ' + g);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------- writing sample
// Kept apart from memory.md on purpose: it shows how the user writes and is never a source of facts.

export async function reloadSample() {
  state.sample = ((await disk.read('writing-sample.md')) || '').replace(/\r\n?/g, '\n').trim();
}

export async function saveSample(text) {
  state.sample = String(text || '').trim();
  if (state.sample) await disk.write('writing-sample.md', state.sample + '\n');
  else await disk.remove('writing-sample.md');
  emit('sample');
}

/** The sample if the documents should follow it: switched on, and long enough to show a style. Otherwise ''. */
export function activeSample() {
  if (!state.sample || state.settings.ai.matchStyle === false) return '';
  return styleStats(state.sample).enough ? state.sample : '';
}

// ---------------------------------------------------------------------------------- applications

export const STATUSES = [
  { id: 'draft', label: tr('Draft'), dot: '' },
  { id: 'ready', label: tr('Ready to send'), dot: 'accent' },
  { id: 'applied', label: tr('Applied'), dot: 'info' },
  { id: 'interview', label: tr('Interview'), dot: 'warn' },
  { id: 'offer', label: tr('Offer'), dot: 'ok' },
  { id: 'rejected', label: tr('Rejected'), dot: 'bad' },
];
export const statusOf = (id) => STATUSES.find((s) => s.id === id) || STATUSES[0];

// How far an application can have got. 'rejected' is an answer as well, but no step on the way.
const STEPS = ['draft', 'ready', 'applied', 'interview', 'offer'];

/**
 * Changes the status and keeps the trail of what was reached: the response rate counts an interview also after the
 * rejection that followed it. Going back takes later steps out again, so that a wrong click leaves nothing behind.
 */
export function moveTo(app, status, day = isoDate()) {
  const before = trailOf(app);
  const trail = before.filter((t) => t.status !== status && t.status !== 'rejected' && (status === 'rejected' || STEPS.indexOf(t.status) < STEPS.indexOf(status)));
  if (status !== 'draft' && status !== 'ready') trail.push(before.find((t) => t.status === status) || { status, at: day });
  app.status = status;
  app.trail = trail;
  if (status === 'applied') {
    if (!app.appliedAt) app.appliedAt = day;
    const { days } = state.settings.followUp;
    if (!app.followUpAt && days > 0) app.followUpAt = addDays(day, days);
  } else if (status !== 'interview') app.followUpAt = '';         // nothing left to ask for
}

/** The steps an application has reached. Those from before there was a trail have at least their present status. */
function trailOf(a) {
  const trail = Array.isArray(a.trail) ? a.trail.filter((t) => t && t.status) : [];
  if (a.status && a.status !== 'draft' && a.status !== 'ready' && !trail.some((t) => t.status === a.status)) {
    trail.push({ status: a.status, at: a.status === 'applied' ? a.appliedAt || '' : '' });
  }
  return trail;
}

const SUMMARY = 2;            // raised when a summary gets new fields: an older index is then written again

export function summarize(a) {
  return {
    v: SUMMARY, id: a.id, title: a.title || tr('Untitled application'), company: a.company || '', location: a.location || '',
    country: a.country || 'XX', language: a.language || 'en', languageName: a.languageName || '',
    status: a.status || 'draft', createdAt: a.createdAt, updatedAt: a.updatedAt || a.createdAt,
    appliedAt: a.appliedAt || '', legacy: !!a.legacy, hasDocs: !!(a.cv && a.letter),
    followUpAt: a.followUpAt || '', interviewAt: a.interviewAt || '', jobType: a.jobType || '', url: a.url || '',
    contract: (a.job && a.job.analysis && a.job.analysis.job && a.job.analysis.job.contract) || '',
    trail: trailOf(a), thanked: !!(a.messages && a.messages.thanks),
  };
}

async function writeIndex() {
  state.apps.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
  await disk.writeJson('applications/index.json', state.apps);
}

async function loadIndex() {
  const all = await disk.list('applications');
  const files = all.filter((f) => /^app_.+\.json$/.test(f.name));
  const saved = all.find((f) => f.name === 'index.json');
  const idx = await disk.readJson('applications/index.json', null).catch(() => null);
  const ids = new Set(files.map((f) => f.name.replace(/\.json$/, '')));
  // The index is written after the application it describes, so a newer application means that it missed something.
  const current = saved && files.every((f) => String(f.modified) <= String(saved.modified));
  state.unreadable = [];
  if (current && Array.isArray(idx) && idx.length === ids.size && idx.every((s) => ids.has(s.id) && s.v === SUMMARY)) {
    state.apps = idx;
  } else {
    const list = [];
    for (const { name } of files) {
      const a = await disk.readJson('applications/' + name, null).catch(() => null);        // one file that another program holds must not stop the start
      if (a && a.id) list.push(summarize(a)); else state.unreadable.push(name);
    }
    state.apps = list;
    await writeIndex().catch((e) => hostApp.log('WARN', 'The list of applications could not be saved: ' + e.message));      // it is made again at the next start
  }
  state.apps.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
}

export const getApp = (id) => disk.readJson(`applications/${id}.json`, null);

export async function saveApp(app, { touch = true } = {}) {
  if (touch) app.updatedAt = new Date().toISOString();
  await disk.writeJson(`applications/${app.id}.json`, app);
  const s = summarize(app);
  const i = state.apps.findIndex((x) => x.id === app.id);
  if (i >= 0) state.apps[i] = s; else state.apps.unshift(s);
  await writeIndex();
  emit('apps');
}

// ---- the trash: a deleted application can be brought back for 30 days

export const TRASH_DAYS = 30;
const trashFile = (id) => `trash/${id}.json`;

/** Moves an application to the trash. `extra` is kept with it. */
export async function removeApp(id, extra = {}) {
  const app = await getApp(id);
  if (app && app.id === id) await disk.writeJson(trashFile(id), { deletedAt: new Date().toISOString(), extra, app });
  await disk.remove(`applications/${id}.json`);
  await dropUnfinished(id);
  state.apps = state.apps.filter((x) => x.id !== id);
  await writeIndex();
  emit('apps');
}

/** What is in the trash, the latest first: [{ id, title, company, deletedAt }]. Things older than 30 days leave it here. */
export async function listTrash() {
  const out = [];
  for (const { name } of await disk.list('trash')) {
    if (!/^app_.+\.json$/.test(name)) continue;
    const t = await disk.readJson('trash/' + name, null);
    if (!t || !t.app || !t.app.id) continue;
    const age = (Date.now() - Date.parse(t.deletedAt)) / 86400000;
    if (age > TRASH_DAYS) { await disk.remove('trash/' + name); continue; }
    out.push({ id: t.app.id, title: t.app.title || tr('Untitled application'), company: t.app.company || '', deletedAt: t.deletedAt, daysLeft: Math.max(1, Math.ceil(TRASH_DAYS - age)) });
  }
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

/** Brings an application back as it was. Returns what was kept with it, or null when it is not in the trash. */
export async function restoreApp(id) {
  const t = await disk.readJson(trashFile(id), null);
  if (!t || !t.app) return null;
  await saveApp(t.app, { touch: false });
  await disk.remove(trashFile(id));
  return t.extra || {};
}

/** Deletes from the trash for good: one application, or everything. */
export async function emptyTrash(id = '') {
  if (id) { await disk.remove(trashFile(id)); return; }
  for (const { name } of await disk.list('trash')) if (/^app_.+\.json$/.test(name)) await disk.remove('trash/' + name);
}

// ---- parts of the documents that were finished when a run broke off (ai/pipeline.js)

const unfinishedFile = (id) => `unfinished/${id}.json`;
export const loadUnfinished = (id) => disk.readJson(unfinishedFile(id), null);
export const saveUnfinished = (id, parts) => disk.writeJson(unfinishedFile(id), parts);
export const dropUnfinished = (id) => disk.remove(unfinishedFile(id)).catch(() => {});

export function newApp() {
  const now = new Date().toISOString();
  return {
    id: uid('app'), v: 2, createdAt: now, updatedAt: now,
    title: '', company: '', location: '', country: 'XX', language: 'en', languageName: '',
    status: 'draft', appliedAt: '', followUpAt: '', interviewAt: '', trail: [], jobType: '', notes: '', url: '',
    job: { text: '', analysis: null },
    answers: [], extraNotes: '',
    design: { palette: state.settings.docs.palette, font: state.settings.docs.font, density: state.settings.docs.density, photo: false, signature: true },
    cv: null, letter: null, labels: null, quality: null, history: [], exports: [],
  };
}

// The composer's unfinished work survives closing the window.
export const loadDraft = () => disk.readJson('draft.json', null);
export const saveDraft = (d) => disk.writeJson('draft.json', d);
export const clearDraft = () => disk.remove('draft.json');

// The same for the background next to it, as long as it is not in memory: { story, base }, base being the story in memory
// that the typing started from.
export const loadStoryDraft = () => disk.readJson('story-draft.json', null);
export const saveStoryDraft = (d) => disk.writeJson('story-draft.json', d);
export const clearStoryDraft = () => disk.remove('story-draft.json');

// ---------------------------------------------------------------------------------- JobMech 1 -> 2

function splitLanguages(s) {
  return String(s || '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = /^(.*?)\s*[(:\-]\s*([^()]+?)\)?$/.exec(x);
    return m ? { name: m[1].trim(), level: m[2].trim() } : { name: x, level: '' };
  });
}

function convertApp(o, profile, fallbackId) {
  const lang = normalizeLang(o.docLanguage);
  const name = String(o.name || '');
  const at = name.lastIndexOf(' @ ');
  const created = /^\d{4}-\d{2}-\d{2}$/.test(o.createdAt || '') ? o.createdAt + 'T12:00:00.000Z' : new Date().toISOString();
  const cv = o.cv || {};
  const cl = o.coverLetter || {};
  const answers = [];
  const log = String(o.gapAnswers || '');
  (o.gapQuestions || []).forEach((q, i) => {
    const m = new RegExp(`A${i + 1}:\\s*([\\s\\S]*?)(?=\\n\\nQ\\d+:|\\n\\nAdditional Notes:|$)`).exec(log);
    let a = m ? m[1].trim() : '';
    const skipped = /\[Skipped/i.test(a) || !a;
    a = a.replace(/\s*\[Skipped[^\]]*\]\s*/gi, '').trim();
    answers.push({ id: 'q' + (i + 1), q, why: '', a, state: skipped ? (a ? 'none' : 'skipped') : 'answered' });
  });
  const recipient = String(cl.recipientBlock || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return {
    id: o.id || fallbackId, v: 2, legacy: true, createdAt: created, updatedAt: created,
    title: (o.role || (at > 0 ? name.slice(0, at) : name) || 'Application').trim(),
    company: (o.company || (at > 0 ? name.slice(at + 3) : '')).trim(),
    location: '', country: o.countryCode || 'XX', language: lang.code, languageName: lang.code === 'other' ? lang.name : '',
    status: 'ready', appliedAt: '', notes: '', url: '',
    job: { text: o.jobPosting || '', analysis: null },
    answers, extraNotes: '',
    design: { palette: o.palette || 'navy', font: 'calibri', density: 'normal', photo: !!o.includePhoto, signature: true },
    cv: {
      headline: cv.headline || '', summary: cv.summary || '',
      experience: (cv.experience || []).map((e) => ({ role: e.role || '', company: e.company || '', location: e.location || '', period: e.period || '', bullets: (e.bullets || []).filter(Boolean) })),
      education: (cv.education || []).map((e) => ({ degree: e.degree || '', institution: e.institution || '', location: '', period: e.period || '', details: e.details ? [e.details] : [] })),
      skills: (cv.skills || []).length ? [{ label: '', items: (cv.skills || []).join(', ') }] : [],
      languages: splitLanguages(profile.languages),
      certifications: [], projects: [],
      extras: cv.additionalInfo ? [{ label: '', text: cv.additionalInfo }] : [],
    },
    letter: {
      recipient, subject: cl.subjectLine || '', salutation: cl.salutation || '',
      paragraphs: (cl.paragraphs || []).filter(Boolean), closing: String(cl.signOff || '').replace(/,\s*$/, ''), enclosures: '',
    },
    labels: null, quality: null, history: [], exports: [],
  };
}

/**
 * Every step can be repeated: old files are only removed after everything new is written, and settings.json, which ends
 * the move, is written last. So a move that breaks off (power cut, full disk) is simply done again on the next start.
 */
async function migrateV1(old, { resumed = false } = {}) {
  const report = { apps: 0, facts: 0, key: false, photo: false };
  // keep the originals (without the API key) before touching anything
  const scrubbed = Object.assign({}, old, { apiKey: '' });
  if (!resumed) await disk.writeJson('backup-v1/profile.json', scrubbed);
  for (const f of ['memory.md', 'applications.json', 'photo.txt']) {
    const t = await disk.read(f);
    if (t != null && !(resumed && await disk.exists('backup-v1/' + f))) await disk.write('backup-v1/' + f, t);
  }

  // settings + API key (moves into the encrypted store)
  const s = defaultSettings();
  s.onboarded = !!old.setupCompleted;
  s.memory.autoSave = old.autoSaveMemory !== false;
  if (old.preferredPalette) s.docs.palette = old.preferredPalette;
  let prov = String(old.aiProvider || '').toLowerCase();
  if (prov === 'lmstudio') prov = 'custom';
  if (PROVIDERS[prov]) {
    s.ai.provider = prov;
    if (old.aiModel) s.ai.models[prov] = old.aiModel;
    if (old.customEndpoint && prov === 'ollama') s.ai.endpoints.ollama = String(old.customEndpoint).replace(/\/+$/, '');
    if (old.apiKey && PROVIDERS[prov].host) {
      await secrets.set(prov, old.apiKey, PROVIDERS[prov].host);
      report.key = true;
    } else if (resumed) report.key = (await secrets.info(prov)).exists;
  }

  // profile
  const p = defaultProfile();
  p.fullName = old.fullName || ''; p.headline = old.title || ''; p.email = old.email || ''; p.phone = old.phone || '';
  p.location = old.location || ''; p.linkedin = old.linkedin || ''; p.website = old.portfolio || '';
  p.languages = old.languages || ''; p.birthDate = old.birthDate || '';
  const nat = String(old.nationality || '');
  const cut = nat.indexOf('/');
  if (cut > 0) { p.nationality = nat.slice(0, cut).trim(); p.workPermit = nat.slice(cut + 1).trim(); } else p.nationality = nat.trim();
  state.profile = p;

  // photo: data URL in a text file -> real image file
  const photoTxt = await disk.read('photo.txt');
  if (photoTxt && photoTxt.includes('base64,')) {
    await disk.writeBinary('photo.jpg', photoTxt.slice(photoTxt.indexOf('base64,') + 7).trim());
    report.photo = true;
  }

  // applications
  const oldApps = (await disk.readJson('applications.json', [])) || [];
  const converted = [];
  for (const [i, o] of oldApps.entries()) {
    try {
      const a = convertApp(o, p, 'app_v1_' + (i + 1));
      await disk.writeJson(`applications/${a.id}.json`, a);
      converted.push(a);
    } catch (e) { console.error('Could not convert application', e); }
  }
  report.apps = converted.length;

  // memory: same content, new layout; orphan answers get their question back from the old applications
  const md = await disk.read('memory.md');
  const mem = parseMemory(md || '');
  for (const f of mem.facts) {
    if (!f.q && f.n > 0) {
      const src = oldApps.find((o) => String(o.name || '').trim() === String(f.label || '').trim());
      const q = src && Array.isArray(src.gapQuestions) ? src.gapQuestions[f.n - 1] : '';
      if (q) { f.q = q; f.a = f.fact; f.fact = ''; }
    }
    delete f.n;
  }
  state.memory = mem;
  report.facts = mem.facts.length;
  await disk.write('memory.md', serializeMemory());

  await disk.writeJson('profile.json', p);
  await disk.writeJson('settings.json', s);
  for (const f of ['photo.txt', 'applications.json', '.port']) await disk.remove(f);
  return report;
}
