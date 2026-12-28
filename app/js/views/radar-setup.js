// Radar set-up: three steps the first time (CV, wishes, review), and one form with everything later on.
import { state, saveMemory } from '../store.js';
import { h, ic, mount, clear, toast, field, switchEl, busy, confirmDialog } from '../ui.js';
import { app as hostApp } from '../host.js';
import { debounce, unsaved } from '../util.js';
import { storyEditor, typedStory } from './parts.js';
import * as engine from '../radar/engine.js';
import { readBackground } from '../radar/fill.js';
import { SOURCES, aboutSource } from '../radar/sources.js';
import { boardFromUrl } from '../radar/companies.js';
import { townNames } from '../radar/places.js';
import { COUNTRIES, CODES, EDUCATION, countryOf } from '../radar/countries.js';
import { GRADES } from '../radar/grades.js';
import { PER_BATCH, PER_SEARCH, PER_DAY } from '../radar/reader.js';
import { typesOf, LANGUAGES, LEVELS, normalizeProfile, fromDetails, whatChanged, missing, saveKey, removeKey, keyInfo, loadSetup, saveSetup, clearSetup } from '../radar/profile.js';
import { tr } from '../i18n.js';

const { radar } = engine;

// ---------------------------------------------------------------------------------- small editors

/** A list of short entries. Enter or a comma adds one; what is still in the field counts as entered. */
export function chipsEditor(values, { placeholder = '', max = 30, label = '', check = null } = {}) {
  const items = [...values];
  const box = h('div.gapchips');
  const input = h('input.input', { type: 'text', placeholder, spellcheck: 'false', 'aria-label': label || placeholder });
  const draw = () => mount(box, items.map((t, i) => h('span.gapchip', t, h('button', { title: tr`Remove ${t}`, onclick: () => { items.splice(i, 1); draw(); } }, ic('x', 12)))));
  const typed = () => input.value.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  const put = (list, t) => { if (list.length < max && !list.some((x) => x.toLowerCase() === t.toLowerCase())) list.push(t); };
  const add = () => {
    for (const t of typed()) {
      const problem = check ? check(t) : '';
      if (problem) { toast(problem, { type: 'bad' }); return false; }
      put(items, t);
    }
    input.value = '';
    draw();
    return true;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || (e.key === ',' && !check)) { e.preventDefault(); add(); }
    if (e.key === 'Backspace' && !input.value && items.length) { items.pop(); draw(); }
  });
  input.addEventListener('blur', () => { if (input.value.trim()) add(); });
  draw();
  return { el: h('div.col', box, input), input, get: () => { const all = [...items]; for (const t of typed()) if (!check || !check(t)) put(all, t); return all; } };
}

/** Buttons that can each be on or off, from a list of { id, label }. */
function picksEditor(values, TYPES) {
  const on = new Set(values);
  const el = h('div.row.wrap');
  const draw = () => mount(el, TYPES.map((t) => h('button.pick' + (on.has(t.id) ? '.on' : ''), { type: 'button', 'aria-pressed': String(on.has(t.id)), onclick: () => { if (on.has(t.id)) on.delete(t.id); else on.add(t.id); draw(); } }, on.has(t.id) ? ic('check', 13) : null, t.label)));
  draw();
  return { el, get: () => TYPES.map((t) => t.id).filter((id) => on.has(id)) };
}

function placesEditor(values, country) {
  const rows = (values.length ? values : [{ name: '', km: 30 }]).map((x) => ({ ...x }));
  const el = h('div.col');
  const names = h('datalist', { id: 'radar-towns' }, townNames(400, country).map((n) => h('option', { value: n })));
  const draw = () => mount(el, names, rows.map((r, i) => {
    const name = h('input.input', { type: 'text', value: r.name, placeholder: countryOf(country).ui.place, list: 'radar-towns', spellcheck: 'false', 'aria-label': tr('Place') });
    name.addEventListener('input', () => { r.name = name.value; delete r.lat; delete r.lon; });
    const km = h('select.select', { style: { width: '150px' }, 'aria-label': tr('Distance') }, [...new Set([5, 10, 20, 30, 50, 75, 100, 200, r.km])].sort((a, b) => a - b).map((n) => h('option', { value: n, selected: n === r.km }, tr`up to ${n} km`)));
    km.addEventListener('change', () => { r.km = Number(km.value); });
    return h('div.row', h('div.grow', name), km, rows.length > 1 ? h('button.btn.btn-icon.btn-ghost', { title: tr('Remove this place'), onclick: () => { rows.splice(i, 1); draw(); } }, ic('x', 16)) : null);
  }), rows.length < 4 ? h('div', h('button.btn.btn-sm.btn-ghost', { onclick: () => { rows.push({ name: '', km: 30 }); draw(); } }, ic('plus', 14), tr('Another place'))) : null);
  draw();
  return { el, get: () => rows.filter((r) => r.name.trim()).map((r) => ({ ...r, name: r.name.trim() })) };
}

/** Where to look: places with a radius, the whole country, remote jobs. */
function whereEditor(p) {
  const places = placesEditor(p.places, p.country);
  let { anywhere, remote } = p;
  return {
    el: h('div.col.gap-16',
      field(tr('Place'), places.el),
      h('div', switchEl(anywhere, (v) => { anywhere = v; }, tr`Anywhere ${countryOf(p.country).in}: I would move for the right job`),
        h('div.small.muted.mt-4', tr('Jobs near the places above rank higher. You can also leave the place empty.'))),
      switchEl(remote, (v) => { remote = v; }, tr('Remote jobs too'))),
    get: () => ({ places: places.get(), anywhere, remote }),
  };
}

function languagesEditor(values) {
  const rows = values.map((x) => ({ ...x }));
  const el = h('div.col');
  const draw = () => mount(el, rows.map((r, i) => {
    const lang = h('select.select', { 'aria-label': tr('Language') }, LANGUAGES.filter(([c]) => c === r.code || !rows.some((x) => x.code === c)).map(([c, n]) => h('option', { value: c, selected: c === r.code }, tr(n))));
    lang.addEventListener('change', () => { r.code = lang.value; draw(); });
    const level = h('select.select', { style: { width: '150px' }, 'aria-label': tr('Level') }, h('option', { value: '', selected: !r.level }, tr('Level?')), LEVELS.map((l) => h('option', { value: l, selected: l === r.level }, l === 'native' ? tr('Native') : l)));
    level.addEventListener('change', () => { r.level = level.value; });
    return h('div.row', h('div.grow', lang), level, h('button.btn.btn-icon.btn-ghost', { title: tr('Remove this language'), onclick: () => { rows.splice(i, 1); draw(); } }, ic('x', 16)));
  }), rows.length < LANGUAGES.length ? h('div', h('button.btn.btn-sm.btn-ghost', { onclick: () => { rows.push({ code: LANGUAGES.find(([c]) => !rows.some((x) => x.code === c))[0], level: '' }); draw(); } }, ic('plus', 14), tr('Add a language'))) : null);
  draw();
  return { el, get: () => rows.map((r) => ({ ...r })) };
}

const numberInput = (value, placeholder, max) => h('input.input', { type: 'number', min: 0, max, value: value == null ? '' : value, placeholder });

/** Key of one job source: saved encrypted by the host and bound to that source's address. */
function keyRow(id, { onChange = () => {} } = {}) {
  const row = h('div');
  const draw = (info) => {
    if (info.exists) {
      mount(row, h('div.row', h('span.chip.chip-ok', ic('lock', 12), tr('Key saved')), h('span.mono.small.muted', info.hint || ''), h('div.grow'),
        h('button.btn.btn-sm.btn-ghost', { onclick: () => draw({ exists: false }) }, tr('Replace')),
        h('button.btn.btn-sm.btn-ghost.btn-danger', { onclick: async () => { await removeKey(id); draw({ exists: false }); onChange(); } }, tr('Remove'))));
      return;
    }
    const inp = h('input.input', { type: 'password', placeholder: id === 'adzuna' ? tr('Application key') : tr('RapidAPI key'), autocomplete: 'off', spellcheck: 'false' });
    const save = h('button.btn', tr('Save key'));
    const doSave = async () => {
      const v = inp.value.trim();
      if (!v) { inp.focus(); return; }
      try { await saveKey(id, v); inp.value = ''; draw(await keyInfo(id)); toast(tr('Key saved. It is stored encrypted for your Windows account and never shown again.')); onChange(); } catch (e) { toast(e.message || String(e), { type: 'bad' }); }
    };
    save.addEventListener('click', doSave);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); });
    mount(row, h('div.row', h('div.grow', inp), save));
  };
  keyInfo(id).then(draw).catch(() => draw({ exists: false }));
  return row;
}

function sourcesEditor(profile) {
  const src = { ...profile.sources };
  const follow = chipsEditor(profile.follow, {
    placeholder: 'https://jobs.lever.co/company', max: 40, label: tr('Career page'),
    check: (t) => (boardFromUrl(t) ? '' : tr('JobMech can read career pages run by Greenhouse, Lever, Ashby, SmartRecruiters, Personio or Recruitee. This address is not one of them.')),
  });
  const appId = h('input.input', { type: 'text', value: src.adzunaId, placeholder: tr('Application ID'), spellcheck: 'false', autocomplete: 'off', 'aria-label': tr('Adzuna application ID') });
  appId.addEventListener('input', () => { src.adzunaId = appId.value.trim(); });
  const extra = {
    companies: () => field(tr('Follow more employers'), follow.el, tr('Paste the address of their career page and press Enter.')),
    adzuna: () => h('div.grid-2', field(tr('Application ID'), appId), field(tr('Application key'), keyRow('adzuna'))),
    jsearch: () => field(tr('Key'), keyRow('jsearch')),
  };
  const el = h('div.col.gap-12', countryOf(profile.country).sources.map((id) => {
    const s = SOURCES[id];
    const more = h('div.mt-8' + (src[id] && extra[id] ? '' : '.hidden'), extra[id] ? extra[id]() : null);
    return h('div.source',
      h('div.row', switchEl(src[id], (v) => { src[id] = v; more.classList.toggle('hidden', !v || !extra[id]); }, s.name), id === 'adzuna' ? h('span.chip.chip-ok', tr('Recommended')) : null, h('div.grow'),
        s.signup ? h('a.small.row.gap-4', { onclick: () => hostApp.openExternal(s.signup) }, tr('Get a free key'), ic('external', 12)) : null),
      h('div.small.muted', aboutSource(id, profile.country)), more);
  }));
  return { el, get: () => ({ sources: { ...src }, follow: follow.get() }) };
}

// ---------------------------------------------------------------------------------- the full form

/** Every setting of a search. `get()` returns the profile as edited. */
function searchForm(p) {
  const land = countryOf(p.country);
  const titles = chipsEditor(p.titles, { placeholder: land.ui.titles, max: 6, label: tr('Jobs you want') });
  const also = chipsEditor(p.also, { placeholder: land.ui.also, max: 12, label: tr('Other names') });
  const levels = picksEditor(p.levels, GRADES);
  const types = picksEditor(p.types, typesOf(land.code));
  const where = whereEditor(p);
  const langs = languagesEditor(p.languages);
  const skills = chipsEditor(p.skills, { placeholder: tr('For example: Excel, wound care, forklift licence'), max: 30, label: tr('Skills') });
  const years = numberInput(p.years, tr('Not stated'), 50);
  const hours = numberInput(p.maxHours, tr('No limit'), 60);
  let visa = p.needsVisa;
  let { pcd } = p;
  const education = h('select.select', { 'aria-label': tr('Education') }, h('option', { value: '', selected: !p.education }, tr('Not stated')), EDUCATION.map((e) => h('option', { value: e.id, selected: e.id === p.education }, e.label)));
  const course = h('input.input', { type: 'text', value: p.course, placeholder: land.ui.course, maxlength: 80, spellcheck: 'false', 'aria-label': tr('Course') });
  const lacks = chipsEditor(p.lacks, { placeholder: land.ui.lacks, max: 12, label: tr('What you do not have') });
  let { reader } = p;
  let agencies = p.never.agencies;
  const words = chipsEditor(p.never.words, { placeholder: land.ui.never, max: 30, label: tr('Words to avoid') });
  const companies = chipsEditor(p.never.companies, { placeholder: tr('Name of the employer'), max: 100, label: tr('Employers to avoid') });
  const sources = sourcesEditor(p);
  let auto = p.auto;
  const section = (title, id, ...kids) => h('section.card.card-pad.col.gap-16', { id: 'radar-' + id }, h('div.h2', title), kids);

  const el = h('div.col.gap-16',
    section(tr('The job'), 'job',
      field(tr('Jobs you want'), titles.el, tr('Short job titles find the most. Enter adds one.')),
      field(tr('Other names for these jobs'), also.el, land.ui.alsoHint),
      field(tr('Career level'), levels.el, tr('An ad that names another level is left out. Choose none to see all levels.')),
      field(tr('Kind of job'), types.el, tr('Choose none to see all kinds.'))),
    section(tr`Where ${land.in}`, 'where', where.el),
    section(tr('You'), 'you',
      field(tr('Languages'), langs.el, land.assumed ? tr('Ads that ask for more than you have go to the weaker matches. Portuguese only needs an entry if it is not your first language.') : tr('Ads that ask for more than you have go to the weaker matches.')),
      field(tr('Skills'), skills.el, tr('Tools, methods and licences an ad would name. Each one found in an ad raises its score.')),
      field(tr('What you do not have'), lacks.el, tr('Ads that insist on one of these go to the weaker matches.')),
      h('div.grid-2', field(tr('Years of experience in these jobs'), years), field(tr('Most hours per week'), hours)),
      land.education ? h('div.grid-2', field(tr('Education'), education, tr('Ads that insist on more go to the weaker matches.')), field(tr('Course'), course, tr('Internships for other courses only are left out.'))) : null,
      land.visa ? switchEl(visa, (v) => { visa = v; }, tr('I need an employer who helps with a visa or work permit')) : null,
      land.education ? switchEl(pcd, (v) => { pcd = v; }, tr('Include jobs reserved for people with disabilities (PcD)')) : null),
    section(tr('What you do not want'), 'never',
      field(tr('Words to avoid'), words.el, tr('An ad with one of them in its title is left out. If only the text shows that the work is about that, it goes to the weaker matches.')), field(tr('Employers'), companies.el),
      switchEl(agencies, (v) => { agencies = v; }, tr('Leave out staffing agencies'))),
    section(tr('A second look by your AI engine'), 'reader',
      h('div', switchEl(reader, (v) => { reader = v; }, tr('Let my AI engine read the ads that look best')),
        h('div.small.muted.mt-4', tr('It knows your wishes, your CV and the memory, tells what the work really is and what speaks against it, and puts the ads in order. Without it, fixed rules do that alone.')),
        h('div.small.muted.mt-4', tr`One request covers up to ${PER_BATCH} ads. At most ${PER_SEARCH} are read per search and ${PER_DAY} a day; ${PER_SEARCH} of them take about as much as writing one application.`))),
    section(tr('Where to look'), 'sources', sources.el,
      h('div', switchEl(auto, (v) => { auto = v; }, tr`Search by itself every ${engine.EVERY_HOURS} hours while JobMech is open`),
        h('div.small.muted.mt-4', tr('It can also search with the window closed and tell you about new jobs: Settings, Background and reminders.')))));

  const num = (i) => (i.value.trim() === '' ? null : Number(i.value));
  return {
    el,
    get: () => normalizeProfile({
      ...p, on: true, auto, titles: titles.get(), also: also.get(), levels: levels.get(), types: types.get(), ...where.get(), languages: langs.get(), skills: skills.get(), lacks: lacks.get(), education: education.value, course: course.value, pcd, reader,
      years: num(years), maxHours: num(hours), needsVisa: visa, never: { words: words.get(), companies: companies.get(), agencies }, ...sources.get(),
    }),
  };
}

/**
 * A card that fills in a search from the CV and the memory, says what changed, and takes it back on request.
 *   get, set   read the search from the screen and put another one there
 *   note       a field for the user's own words, when the screen has none of its own
 *   done       what has just been filled in: { before, after, why, lack, setup }
 *   onFill     gets the same after every run, and null after Undo
 */
function fillCard({ land, get, set, shell, note = null, done = null, onFill = () => {} }) {
  let ctrl = null;
  const status = h('div.small.muted.grow.ellipsis', { role: 'status' });
  const result = h('div');
  const buttons = h('div.row.wrap');
  const rule = h('div.tiny.muted', tr('What you entered stays. "Propose everything anew" replaces jobs, levels, skills and experience, but not the place, the words to avoid and the job boards.'));
  const report = ({ before, after, why = '', lack = '', setup = false }) => {
    const { added, gone } = whatChanged(before, after);
    const undo = h('button.btn.btn-sm', { onclick: () => { set(before); onFill(null); clear(result); draw(); } }, ic('undo', 14), tr('Undo'));
    const news = added.length || gone.length;
    mount(result, h('div.notice' + (lack ? '.warn' : news ? '.ok' : ''), { id: 'radar-filled' }, ic(lack ? 'alert' : news ? 'check' : 'info', 16), h('div.col.gap-4.grow',
      lack ? h('div', tr`${lack} You can fill in the search by hand.`, news ? ' ' + tr('Only your personal details were used.') : '') : h('b', news ? tr('Filled in. Check it before you save.') : tr('Nothing to add: the search already covers what your CV and memory show.')),
      why && news ? h('div.why', why) : null,
      added.map((x) => h('div', h('b', x.label + ': '), x.items.join(', '))),
      gone.length ? h('div', h('b', tr('Taken out: ')), gone.join(', ')) : null,
      h('div.row.mt-4', news ? undo : null, setup ? h('button.btn.btn-sm', { onclick: () => shell.navigate('settings', { tab: 'ai' }) }, tr('Open Settings')) : null))));
  };
  const run = async (btn, redo) => {
    const mine = new AbortController();
    ctrl = mine;
    clear(result);
    busy(btn, true, tr(' Reading your background'));
    for (const b of buttons.children) if (b !== btn) b.disabled = true;
    buttons.appendChild(h('button.btn.btn-ghost', { onclick: () => mine.abort() }, tr('Cancel')));
    try {
      const fill = await readBackground(get(), { redo, signal: mine.signal, onStatus: (m) => { status.textContent = m === 'thinking' ? tr('The model is thinking') : m; } });
      if (mine.signal.aborted) return;
      const before = get();                                    // with what was typed while the AI was reading
      const what = { before, after: fill.onto(before), why: fill.why, lack: fill.lack, setup: fill.setup };
      set(what.after);
      report(what);
      onFill(what);
    } catch (e) {
      if (!mine.signal.aborted) toast(tr`The AI could not read your background: ${e.message || e} You can fill in the search by hand.`, { type: 'bad' });
    } finally {
      if (ctrl === mine) ctrl = null;
      status.textContent = '';
      draw();
    }
  };
  function draw() {
    const some = get().titles.length > 0;
    const button = (cls, icon, label, redo) => { const b = h('button.btn' + cls, ic(icon, 16), label); b.addEventListener('click', () => run(b, redo)); return b; };
    mount(buttons, button('', 'sparkles', some ? tr('Fill in what is missing') : tr('Fill in the search'), false), some ? button('.btn-ghost', 'refresh', tr('Propose everything anew'), true) : null);
    rule.classList.toggle('hidden', !some);
  }
  draw();
  if (done) report(done);
  const el = h('section.card.card-pad.col.gap-12', { id: 'radar-fill' },
    h('div', h('div.h2', tr('Fill in from your CV and memory')),
      h('div.small.muted.mt-4', tr('Your AI engine reads your CV, the facts in the memory and the jobs you applied for or saved, and completes the search. That takes one request.'))),
    note ? field(tr('Anything else that matters?'), note, wishHint(land)) : null,
    h('div.row', buttons, status), result, rule);
  return { el, stop: () => { if (ctrl) ctrl.abort(); } };
}

const wishHint = (land) => (land.visa ? tr('Your own words, in any language: pay, hours, visa, what you do not want. The AI engine goes by them when it reads the ads.') : tr('Your own words, in any language: pay, hours, studies, what you do not want. The AI engine goes by them when it reads the ads.'));
const wishField = (land, value) => { const t = h('textarea.textarea.selectable', { rows: 3, placeholder: land.ui.wishes, 'aria-label': tr('Anything else that matters?') }); t.value = value; return t; };

/** The full form with that card above it. `ask`: with a field for the user's own words. */
function liveForm(p, { ask = false, done = null, onFill, shell }) {
  const land = countryOf(p.country);
  const place = h('div');
  let form = null;
  const note = ask ? wishField(land, p.wishes) : null;
  const get = () => normalizeProfile({ ...form.get(), ...(note ? { wishes: note.value } : {}) });
  const set = (next) => { form = searchForm(next); mount(place, form.el); if (note) note.value = next.wishes; };
  set(p);
  const card = fillCard({ land, get, set, shell, note, done, onFill });
  return { el: h('div.col.gap-16', card.el, place), get, set, stop: card.stop };
}

/** Saves the form. Returns false, with a message on the screen, when something is missing. */
async function store(form, btn) {
  const next = form.get();
  const lack = missing(next);
  if (lack) { toast(lack, { type: 'bad' }); return false; }
  busy(btn, true, tr(' Saving'));
  try { await engine.updateProfile(next); return true; } catch (e) { toast(e.message || String(e), { type: 'bad' }); return false; } finally { busy(btn, false); }
}

// ---------------------------------------------------------------------------------- edit

export async function editView(root, shell, to = '') {
  const { country } = radar;
  const kept = await loadSetup(country);                      // changes that could not be saved last time
  const form = liveForm(radar.profile, { ask: true, shell });
  const now = () => { const { run, ...said } = form.get(); return JSON.stringify(said); };       // a search that runs meanwhile changes `run`
  let was = now();
  if (kept && kept.edit) form.set(kept.p);
  const save = h('button.btn.btn-accent', ic('search', 16), tr('Save and search'));
  save.addEventListener('click', async () => { if (await store(form, save)) { was = now(); shell.navigate('radar', { search: true }); } });
  const cancel = h('button.btn.btn-ghost', tr('Cancel'));
  cancel.addEventListener('click', async () => { was = now(); await clearSetup(country).catch(() => {}); shell.navigate('radar'); });
  // Only the button saves this form: whoever leaves with changes in it is asked.
  const ask = async () => {
    if (now() === was) return;
    if (!(await confirmDialog(tr`Save your changes to the search ${countryOf(country).in}?`, tr('You changed what the Radar looks for and have not saved it.'), { ok: tr('Save'), cancel: tr('Discard'), must: true }))) await clearSetup(country).catch(() => {});
    else if (!(await store(form, save))) {
      const p = form.get();
      await saveSetup(country, { edit: true, p });
      toast(tr('Your changes are not part of the search yet. They are kept under Edit search until you complete them.'), { type: 'info', ms: 12000, action: { label: tr('Edit search'), fn: () => shell.navigate('radar', { country, edit: true }) } });
    }
    was = now();
  };
  unsaved.add(ask);
  mount(root,
    h('div.topbar', h('div.title.grow', h('div.display', tr`Edit search ${countryOf(radar.country).in}`), h('div.small.muted.mt-4', tr('Ads you already have are judged again when you save.')))),
    h('div.scroll', h('div.page.col.gap-16', { style: { maxWidth: '760px' } }, kept && kept.edit ? h('div.notice.warn', ic('alert', 16), h('div', tr('These changes are not saved yet.'))) : null, form.el)),
    h('div.actionbar', cancel, h('div.grow'), save));
  const target = to && root.querySelector('#radar-' + to);
  if (target) target.scrollIntoView({ block: 'start' });
  return async () => { form.stop(); unsaved.delete(ask); await ask(); clear(root); };
}

// ---------------------------------------------------------------------------------- first time, in three steps

export async function setupView(root, shell) {
  const { country } = radar;
  const kept = await loadSetup(country);                       // where the user left off
  const old = kept && !kept.edit ? kept : { step: 0, p: null };
  let step = [0, 1, 2].includes(old.step) ? old.step : 0;
  let p = old.p || engine.starter(country);
  if (!step) {
    const own = fromDetails(p.country, state.profile);
    if (!p.languages.length) p.languages = own.languages;
    if (!p.places.length && !p.anywhere && !p.remote) p.places = own.places;
  }
  const { before, after } = old.filled || {};
  let filled = before && after ? { ...old.filled, before: normalizeProfile(before), after: normalizeProfile(after) } : null;       // what the AI has put into the search, for the last step
  let asked = String(old.asked || '');                         // the jobs and wishes it was asked for: the same ones need no second request
  const background = await typedStory();
  const wants = () => JSON.stringify([p.titles, p.wishes]);
  let form = null;
  let busyCtrl = null;
  let closed = false;
  const names = [tr('Your CV'), tr('What you want'), tr('Check')];

  // From the second step on, what is on the screen is kept until the search is saved.
  let now = () => p;
  let begun = !!old.p;
  const keep = debounce(() => (closed || !begun ? null : saveSetup(country, { step, p: { ...now(), on: false }, filled, asked }).catch(() => {})), 500);
  const HEARD = ['input', 'change', 'click'];
  for (const what of HEARD) root.addEventListener(what, keep);

  const dots = () => { const el = h('div.steps'); names.forEach((n, i) => { if (i) el.appendChild(h('span.bar')); el.appendChild(h('div.step' + (i === step ? '.on' : i < step ? '.done' : ''), h('span.n', i < step ? ic('check', 11) : String(i + 1)), n)); }); return el; };
  const frame = (title, text, body, ...actions) => mount(root,
    h('div.topbar', h('div.title.grow', h('div.display', title), h('div.small.muted.mt-4', text)), dots()),
    h('div.scroll', h('div.page', { style: { maxWidth: '760px' } }, body)),
    h('div.actionbar', actions));
  const back = (n, leave) => h('button.btn.btn-ghost', { onclick: () => { if (busyCtrl) busyCtrl.abort(); leave(); go(n); } }, ic('arrowLeft', 16), tr('Back'));
  const others = () => engine.active().filter((c) => c !== radar.country);
  const go = (n) => { if (form) form.stop(); form = null; step = n; begun = begun || n > 0; now = () => p; [cv, wishes, check][n](); };

  function cv() {
    const known = (state.memory.story || '').trim().length >= 80;
    const story = storyEditor({ value: background.text, onInput: (text) => background.type(text) });
    const remember = async () => { state.memory.story = story.value.trim(); await saveMemory(); await background.saved(); };
    background.offer((text) => { if (story.textarea.isConnected) { story.value = text; background.type(text); } });
    story.textarea.style.minHeight = '280px';
    const next = h('button.btn.btn-accent', tr('Continue'), ic('arrowRight', 16));
    next.addEventListener('click', async () => {
      if (state.memory.story !== story.value.trim()) asked = '';                 // there is more to read now
      await remember();
      go(1);
      keep();
    });
    const lands = h('div.row.wrap', { id: 'radar-country' }, CODES.map((c) => h('button.pick' + (c === radar.country ? '.on' : ''), {
      type: 'button', 'aria-pressed': String(c === radar.country),
      onclick: async () => {
        if (c === radar.country) return;
        await remember();
        shell.navigate('radar', { country: c });
      },
    }, c === radar.country ? ic('check', 13) : null, tr(COUNTRIES[c].name))));
    frame(tr('Find jobs with the Radar'), tr('The Radar reads job boards and career pages for you and shows the ads that fit.'),
      h('div.col', field(tr('Where do you want to work?'), lands, tr('Each country has a search of its own. You can add the other one later.')), known ? h('div.notice.ok', ic('check', 16), h('div', tr('JobMech already knows your background. Update it here if something is missing.'))) : null,
        story.textarea, story.zone, story.chips, story.input,
        h('div.tiny.muted', tr('Only your own AI engine reads your background. Job boards never see it: they are only asked for job titles, places, kinds of job and, for internships in Brazil, your course.'))),
      others().length ? h('button.btn.btn-ghost', { onclick: () => shell.navigate('radar', { country: others()[0] }) }, ic('arrowLeft', 16), tr`Back to ${tr(COUNTRIES[others()[0]].name)}`) : null, h('div.grow'), next);
  }

  function wishes() {
    const land = countryOf(p.country);
    const body = h('div');
    let read = null;
    const set = (next) => {
      p = next;
      const titles = chipsEditor(p.titles, { placeholder: land.ui.titles, max: 6, label: tr('Jobs you want') });
      const levels = picksEditor(p.levels, GRADES);
      const types = picksEditor(p.types, typesOf(land.code));
      const where = whereEditor(p);
      const note = wishField(land, p.wishes);
      read = () => ({ titles: titles.get(), levels: levels.get(), types: types.get(), ...where.get(), wishes: note.value });
      mount(body, h('div.card.card-pad.col.gap-16',
        field(tr('Jobs you want'), titles.el, tr('Leave this empty to get proposals from your CV.')),
        field(tr('Career level'), levels.el, tr('An ad that names another level is left out. Choose none to see all levels.')),
        field(tr('Kind of job'), types.el, tr('Choose none to see all kinds.')),
        where.el,
        field(tr('Anything else that matters?'), note, wishHint(land))));
    };
    set(p);
    now = () => {
      const said = read();
      // other names belong to their jobs: for other jobs they are proposed anew
      const same = said.titles.join('\n').toLowerCase() === p.titles.join('\n').toLowerCase();
      return normalizeProfile({ ...p, ...said, also: same || !asked ? p.also : [] });
    };
    const collect = () => { p = now(); return p; };
    const card = fillCard({ land, get: collect, set, shell, done: filled, onFill: (what) => { filled = what; asked = what && !what.lack ? wants() : ''; keep(); } });
    form = card;
    const status = h('div.small.muted.grow.ellipsis', { role: 'status' });
    const next = h('button.btn.btn-accent', tr('Continue'), ic('arrowRight', 16));
    const skip = h('button.btn.btn-ghost.hidden', tr('Continue without AI'));
    const onward = () => { if (filled) filled = { ...filled, after: p }; go(2); keep(); };
    skip.addEventListener('click', () => { if (busyCtrl) busyCtrl.abort(); collect(); filled = null; go(2); keep(); });
    next.addEventListener('click', async () => {
      card.stop();
      collect();
      if (asked && asked === wants()) { onward(); return; }
      const ctrl = new AbortController();
      busyCtrl = ctrl;
      busy(next, true, tr(' Reading your background'));
      skip.classList.remove('hidden');
      try {
        const fill = await readBackground(p, { signal: ctrl.signal, onStatus: (m) => { status.textContent = m === 'thinking' ? tr('The model is thinking') : m; } });
        if (closed || ctrl.signal.aborted) return;
        const before = filled ? filled.before : p;
        p = fill.onto(collect());
        asked = fill.lack ? '' : wants();
        filled = { before, after: p, why: fill.why, lack: fill.lack, setup: fill.setup };
        go(2);
        keep();
      } catch (e) {
        if (closed || ctrl.signal.aborted) return;
        toast(tr`The AI could not read your background: ${e.message || e} You can fill in the search by hand.`, { type: 'bad' });
        go(2);
      } finally { busyCtrl = null; }
    });
    frame(tr('What are you looking for?'), tr('Fill in what you know. Your AI engine completes the rest from your CV, and you check it next.'),
      h('div.col.gap-16', card.el, body),
      back(0, collect), status, skip, next);
  }

  function check() {
    form = liveForm(p, { done: filled, shell, onFill: (what) => { filled = what; asked = what && !what.lack ? 'yes' : ''; keep(); } });
    now = form.get;
    const start = h('button.btn.btn-accent', ic('target', 16), tr('Start the Radar'));
    start.addEventListener('click', async () => {
      closed = true;                                           // saving clears what was kept
      closed = await store(form, start);
      if (closed) shell.navigate('radar', { search: true }); else keep();
    });
    frame(tr('Is this right?'), tr('This is what the Radar will look for. Change anything; you can also do it later.'), form.el,
      h('button.btn.btn-ghost', { onclick: () => { p = form.get(); p.on = false; filled = null; if (asked) asked = wants(); go(1); } }, ic('arrowLeft', 16), tr('Back')), h('div.grow'), start);
  }

  go(step);
  return async () => {
    if (busyCtrl) busyCtrl.abort();
    for (const what of HEARD) root.removeEventListener(what, keep);
    await keep.flush();
    await background.flush();
    closed = true;
    if (form) form.stop();
    clear(root);
  };
}
