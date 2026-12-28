// Radar: the list of adverts that fit the search, each with its score, the reasons and the words of the ad behind them.
import { state, statusOf, loadDraft, saveDraft } from '../store.js';
import { h, ic, mount, clear, toast, menu, confirmDialog, segmented, switchEl } from '../ui.js';
import { app as hostApp } from '../host.js';
import { relTime } from '../util.js';
import * as engine from '../radar/engine.js';
import { SOURCES, jsearchQuestions, jsearchRound } from '../radar/sources.js';
import { typeLabel } from '../radar/profile.js';
import { COUNTRIES, CODES, countryOf } from '../radar/countries.js';
import { STRONG } from '../radar/match.js';
import { fold } from '../radar/text.js';
import { setupView, editView } from './radar-setup.js';
import { tr, locale } from '../i18n.js';

const { radar } = engine;
const PAGE = 40;
/** plural(3, '{0} new match', '{0} new matches'): both forms are texts of their own, because not every language adds an s. */
const nameOf = (id) => (SOURCES[id] ? SOURCES[id].name : id);
const plural = (n, one, many) => tr(n === 1 ? one : many, n.toLocaleString(locale()));

export async function mount$(root, params, shell) {
  if (!radar.ready) await engine.load();
  await engine.syncApps(new Set(state.apps.map((a) => a.id)));
  if (params.country) await engine.switchCountry(params.country);
  const land = countryOf(radar.country);
  if (!radar.profile.on) return setupView(root, shell);
  if (params.edit) return editView(root, shell, params.to);

  const ui = { tab: 'open', weak: false, shown: PAGE, open: new Set(), report: false };
  const since = radar.profile.run.visited;          // what came after the last visit is new
  let closed = false;

  // ------------------------------------------------------------------ actions
  async function create(j) {
    if (j.appId) { const a = state.apps.find((x) => x.id === j.appId); if (a) { shell.navigate(a.hasDocs ? 'studio' : 'compose', { id: a.id }); return; } }
    const d = await loadDraft();
    if (d && d.radarId !== j.id && (d.jobText || '').trim().length > 40) {
      const ok = await confirmDialog(tr('Replace the unfinished posting?'), tr('New application still holds a posting you have not analyzed yet. It will be replaced by this one.'), { ok: tr('Replace||posting') });
      if (!ok) return;
    }
    await saveDraft({ jobText: engine.postingText(j), country: land.market, language: 'auto', url: j.url, radarId: j.id, excerpt: !!j.excerpt });
    if (j.status === 'new') await engine.setStatus(j.id, 'saved');
    shell.navigate('compose');
  }

  async function hide(j) {
    const before = j.status;
    await engine.setStatus(j.id, 'hidden');
    toast(tr('Hidden. It will not come back.'), { type: 'info', action: { label: tr('Undo'), fn: () => engine.setStatus(j.id, before) } });
  }

  async function neverCompany(j) {
    const ok = await confirmDialog(tr`Never show ${j.company} again?`, tr('Its ads leave the list now and in every later search. You can undo this under Edit search.'), { ok: tr('Never show') });
    if (ok) await engine.hideCompany(j.company);
  }

  async function runSearch() {
    try {
      const r = await engine.search();
      if (closed) return;
      const failed = r.sources.filter((s) => s.error).length;
      if (failed === r.sources.length) toast(tr('No source answered. Check your internet connection.'), { type: 'bad' });
      else toast(r.added ? `${plural(r.added, '{0} new match', '{0} new matches')}.` : tr('No new matches this time.'), { type: r.added ? 'ok' : 'info' });
    } catch (e) {
      if (!(e && e.name === 'AbortError') && !closed) toast(e.message || String(e), { type: 'bad' });
    }
  }

  async function forget() {
    const last = engine.active().length < 2;
    const ok = await confirmDialog(last ? tr('Delete the Radar\'s data?') : tr`Delete the search ${land.in}?`,
      last ? tr('The search, everything it found and the keys of the job sources are removed from this computer. Applications you already made stay.') : tr('The search and everything it found are removed from this computer. Applications you already made stay.'), { ok: tr('Delete'), danger: true });
    if (!ok) return;
    await engine.remove();
    shell.navigate('radar');
  }

  // ------------------------------------------------------------------ one advert
  const mark = { good: ['check', 'met'], warn: ['alert', 'partial'], bad: ['x', 'missing'], info: ['info', 'open'] };
  const linkBtn = (source, url) => h('button.linklike', { onclick: () => hostApp.openExternal(url) }, nameOf(source));
  const MODES = { remote: tr('Remote'), hybrid: tr('Hybrid'), onsite: tr('On site') };

  function card(j) {
    const v = j.verdict;
    const app = j.appId ? state.apps.find((a) => a.id === j.appId) : null;
    const isOpen = ui.open.has(j.id);
    const more = h('button.btn.btn-icon.btn-sm.btn-ghost', { title: tr('More') }, ic('more', 16));
    more.addEventListener('click', () => menu(more, [
      j.text ? { label: isOpen ? tr('Close the ad text') : tr('Read the ad here'), icon: 'fileText', onclick: () => toggle(j) } : null,
      j.company ? { label: tr('Never show this employer'), icon: 'ban', onclick: () => neverCompany(j) } : null,
    ], { align: 'right' }));
    const toggle = (x) => { if (ui.open.has(x.id)) ui.open.delete(x.id); else ui.open.add(x.id); draw(); };
    const facts = [j.company || tr('Employer not named'), (j.place || '').replace(/\s*\|\s*/g, ', ')].filter(Boolean).join(' · ');
    const kinds = v.kinds.length > 3 ? v.kinds.slice(0, 3) : v.kinds;

    return h('article.card.job', { dataset: { id: j.id } },
      h('div.score.' + v.band, { title: tr('How well the ad fits your search, out of 100') }, String(v.score)),
      h('div.grow',
        h('div.row-top',
          h('div.grow',
            h('div.h2.selectable', j.title),
            h('div.small.soft.mt-4.selectable', facts),
            v.is ? h('div.readby.small.mt-4', { title: tr`What the work is, as ${v.by} read it` }, ic('sparkles', 13), h('span.selectable', v.is)) : null),
          since && j.foundAt > since ? h('span.chip.chip-accent', tr('New')) : null,
          app ? h('span.chip.chip-ok', tr`Application: ${statusOf(app.status).label.toLowerCase()}`) : null,
          j.closed ? h('span.chip.chip-bad', tr('No longer online')) : engine.maybeClosed(j) ? h('span.chip.chip-warn', tr('May be closed')) : null),
        h('div.row.wrap.mt-8.gap-4',
          v.near && !(j.place || '').includes(v.near.replace(/ - [A-Z]{2}$/, '')) ? h('span.chip', ic('pin', 12), v.near) : null,
          v.mode && !fold(j.place).includes(fold(MODES[v.mode])) ? h('span.chip', MODES[v.mode]) : null,
          kinds.map((k) => h('span.chip', typeLabel(k, land.code))),
          j.salary ? h('span.chip', j.salary) : null,
          j.posted ? h('span.chip', ic('clock', 12), relTime(j.posted)) : null,
          j.until && !j.closed ? h('span.chip', tr`Apply by ${new Date(j.until).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}`) : null),
        h('div.mt-8', v.reasons.map((r) => h('div.req.' + mark[r.kind][1], h('div.st', ic(mark[r.kind][0], 11)),
          h('div', h('span', r.text), r.quote ? h('div.ev.selectable', `“${r.quote}”`) : null)))),
        isOpen && j.text ? h('div.passages.small.selectable', j.text) : null,
        h('div.row.wrap.mt-12',
          h('button.btn.btn-sm.' + (app ? 'btn-primary' : 'btn-accent'), { onclick: () => create(j) }, ic(app ? 'fileText' : 'compose', 14), app ? tr('Open application') : tr('Create application')),
          j.url ? h('button.btn.btn-sm', { onclick: () => hostApp.openExternal(j.url) }, ic('external', 14), tr('Open ad')) : null,
          j.status === 'hidden' ? h('button.btn.btn-sm.btn-ghost', { onclick: () => engine.setStatus(j.id, 'new') }, ic('undo', 14), tr('Show again'))
            : [!app ? h('button.btn.btn-sm.btn-ghost', { onclick: () => engine.setStatus(j.id, j.status === 'saved' ? 'new' : 'saved') }, ic(j.status === 'saved' ? 'check' : 'save', 14), j.status === 'saved' ? tr('Saved||ad') : tr('Save')) : null,
              h('button.btn.btn-sm.btn-ghost', { onclick: () => hide(j) }, ic('eye', 14), tr('Hide'))],
          h('div.grow'),
          j.source === 'adzuna'
            ? h('button.adzuna', { onclick: () => hostApp.openExternal(land.adzuna), title: tr`Open ${land.adzuna.replace('https://www.', '')}` }, tr('Jobs by Adzuna'))
            : h('span.tiny.muted', tr('From '), j.url ? linkBtn(j.source, j.url) : nameOf(j.source)),
          (j.more || []).filter((m) => m.url).slice(0, 2).map((m) => h('span.tiny.muted', tr('also on '), linkBtn(m.source, m.url))),
          more)));
  }

  // ------------------------------------------------------------------ status line and report
  const status = h('div.card.radar-status');
  let keyHint = null;          // sources that only lack a key

  /** What the AI engine made of the ads, or why it could not read them. null when there is nothing to tell. */
  function readLine(x) {
    const settings = h('button.linklike', { onclick: () => shell.navigate('settings', { tab: 'ai' }) }, tr('Open Settings'));
    if (x.lack) return h('div.small.soft.mt-8', { id: 'radar-read' }, `${x.lack} `, tr('Until then, fixed rules alone decide the order. '), settings);
    if (!x.n && !x.error && !x.left) return null;
    return h('div.small.soft.mt-8', { id: 'radar-read' },
      x.n ? tr`${x.by} read ${plural(x.n, '{0} ad', '{0} ads')} and set the order: ${x.strong} fit well, ${x.maybe} in part, ${x.weak} hardly.` + ' ' : '',
      x.error ? h('b', (x.n ? tr`${x.by} could not read the others, so fixed rules decide their place. ${x.error}` : tr`${x.by} could not read the ads, so fixed rules alone decide the order. ${x.error}`) + ' ') : null,
      !x.left || x.error ? null : x.full ? tr`${x.by} reads no more than ${x.full} ads a day. The rest follow tomorrow.` : plural(x.left, '{0} more ad waits for the next search.', '{0} more ads wait for the next search.'));
  }

  /** JSearch answers so few questions a day that the names of a search take turns: when each of them was last asked. */
  function turnsOf(p) {
    const all = jsearchQuestions(p).map((q) => ({ ...q, at: p.run.asked[q.text] || '' })).sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0));
    const rows = new Map();
    for (const q of all) { const when = q.at ? relTime(q.at) : tr('Not yet'); if (!rows.has(when)) rows.set(when, []); rows.get(when).push(q); }
    const places = new Set(all.map((q) => q.place)).size;
    const names = (qs) => [...new Set(qs.map((q) => q.term))].map((term) => {
      const at = qs.filter((q) => q.term === term);
      return at.length < places ? `${term} (${at.map((q) => q.place).join(', ')})` : term;
    });
    const days = jsearchRound(p, engine.sharing('jsearch'));
    return h('div.mt-12', { id: 'radar-turns' },
      h('table.table.small', h('thead', h('tr', h('th.nowrap', tr('Asked at JSearch')), h('th', tr('Job names')))),
        h('tbody', [...rows].map(([when, qs]) => h('tr.still', h('td.nowrap', when), h('td', names(qs).join(', ')))))),
      h('div.small.soft.mt-8', tr('The free plan of JSearch covers about six questions a day, so your job names take turns: the jobs you want first and most often, then their other names.'),
        days > 1 ? ' ' + tr`Once through the list takes about ${days} days.` : '', days > 4 ? ' ' + tr('Fewer places or other names make it faster.') : ''));
  }

  function drawStatus() {
    const p = radar.profile;
    const elsewhere = radar.running && radar.running.country !== land.code;
    if (radar.running && !elsewhere) {
      mount(status, h('span.spinner'), h('div.grow.small', { role: 'status' }, radar.progress || tr('Starting the search')), h('button.btn.btn-sm', { onclick: () => engine.stopSearch() }, ic('stop', 14), tr('Stop')));
      return;
    }
    const r = p.run.report;
    const lines = [];
    if (r) {
      const known = r.sources.filter((s) => SOURCES[s.id]);          // a source of another version of JobMech has no name here
      const failed = known.filter((s) => s.error);
      const okCount = known.length - failed.length;
      lines.push(h('div.row',
        ic(failed.length ? 'alert' : 'check', 16),
        h('div.grow.small', tr`Last search ${relTime(r.at)}: ${plural(okCount, '{0} source answered', '{0} sources answered')}, ${plural(r.added, '{0} new match', '{0} new matches')}.`,
          failed.length ? h('b', tr` No answer from ${failed.map((s) => SOURCES[s.id].name).join(', ')}.`) : null),
        h('button.linklike.small', { onclick: () => { ui.report = !ui.report; drawStatus(); } }, ui.report ? tr('Close') : tr('Details'))));
      if (ui.report) {
        const left = engine.leftText(r.left);
        lines.push(h('table.table.small.mt-8', h('thead', h('tr', [tr('Source'), tr('Ads read'), tr('New matches'), ''].map((t) => h('th', t)))),
          h('tbody', known.map((s) => h('tr.still', h('td', SOURCES[s.id].name), h('td', String(s.found)), h('td', String(s.kept)), h('td.muted', s.error || s.note || ''))))));
        lines.push(h('div.small.soft.mt-8', left.length ? tr`Left out: ${left.join(', ')}.` : tr('Nothing was left out.'),
          r.unread ? ' ' + plural(r.unread, '{0} more ad waits for the next search.', '{0} more ads wait for the next search.') : ''));
        if (known.some((s) => s.id === 'jsearch')) lines.push(turnsOf(p));
      }
      if (p.reader && r.reader) lines.push(readLine(r.reader));
    } else lines.push(h('div.row', ic('info', 16), h('div.small', tr('No search has run yet.'))));
    if (keyHint && keyHint.length) {
      lines.push(h('div.small.soft.mt-8', keyHint.length === 1 ? tr`${SOURCES[keyHint[0].id].name} would find more ads and needs a free key. ` : tr`${keyHint.map((s) => SOURCES[s.id].name).join(tr(' and '))} would find more ads and need a free key. `,
        h('button.linklike', { onclick: () => shell.navigate('radar', { edit: true, to: 'sources' }) }, tr('Add a key'))));
    }
    const lacking = [!p.languages.length ? tr('languages') : '', !p.skills.length ? tr('skills') : ''].filter(Boolean);
    if (lacking.length) {
      lines.push(h('div.small.soft.mt-8', tr`Your search names no ${lacking.join(tr(' and no '))}, so the scores rest on the job title and the place alone. `,
        h('button.linklike', { onclick: () => shell.navigate('radar', { edit: true, to: 'you' }) }, tr('Add them'))));
    }
    if (elsewhere) lines.push(h('div.small.soft.mt-8', tr`A search ${countryOf(radar.running.country).in} is running. A search here can start when it is done.`));
    mount(status, h('div.grow', lines));
  }

  // ------------------------------------------------------------------ the list
  const listEl = h('div.col.gap-12');
  const tabs = h('div');
  const lands = h('div');
  const sub = h('div.small.muted.mt-4.ellipsis');
  const searchBtn = h('button.btn.btn-accent', { onclick: runSearch }, ic('refresh', 16), tr('Search now'));
  const scroller = h('div.scroll', h('div.page.col.gap-12', lands, status, tabs, listEl));

  function empty() {
    if (radar.running && radar.running.country === land.code) return h('div.empty', h('div.ico', ic('search', 22)), h('div.h2', tr('Looking for jobs')), h('p.mt-8', tr('The first search reads the ads of the last weeks. It takes a minute or two.')));
    if (ui.tab === 'saved') return h('div.empty', h('div.ico', ic('save', 22)), h('div.h2', tr('Nothing saved yet')), h('p.mt-8', tr('Saved ads stay here, also after the employer takes them offline.')));
    if (ui.tab === 'hidden') return h('div.empty', tr('You have not hidden any ads.'));
    if (!radar.profile.run.report) return h('div.empty', h('div.ico', ic('target', 22)), h('div.h2', tr('Ready to search')), h('p.mt-8', tr('Click Search now to read the job boards.')));
    return h('div.empty', h('div.ico', ic('target', 22)), h('div.h2', tr('No matches at the moment')),
      h('p.mt-8', radar.profile.anywhere ? tr('More names for the same job or another kind of job usually help.') : tr`A wider radius, ${land.all}, more names for the same job or another kind of job usually help.`),
      h('div.mt-16', h('button.btn', { onclick: () => shell.navigate('radar', { edit: true }) }, ic('sliders', 16), tr('Edit search'))));
  }

  function draw() {
    if (closed) return;
    const p = radar.profile;
    const where = [...p.places.map((x) => `${x.name} (${x.km} km)`), p.anywhere ? tr`anywhere ${land.in}` : '', p.remote ? tr('remote') : ''].filter(Boolean).join(', ');
    sub.textContent = [p.titles.join(', '), where].filter(Boolean).join(' · ');
    searchBtn.disabled = !!radar.running;
    const top = scroller.scrollTop;
    const open = engine.listJobs('open');
    const weak = engine.listJobs('weak');
    mount(lands, segmented(CODES.map((c) => { const fresh = c === land.code ? 0 : engine.unseen(c); return { value: c, label: tr(COUNTRIES[c].name) + (fresh ? tr` ${fresh} new` : '') }; }), land.code, (c) => shell.navigate('radar', { country: c })));
    const n = { open: open.length, saved: engine.listJobs('saved').length, hidden: engine.listJobs('hidden').length };
    mount(tabs, h('div.row.wrap',
      segmented([{ value: 'open', label: tr`Matches ${n.open}` }, { value: 'saved', label: tr`Saved ${n.saved}||tab` }, { value: 'hidden', label: tr`Hidden ${n.hidden}` }], ui.tab, (t) => { ui.tab = t; ui.shown = PAGE; draw(); }),
      h('div.grow'),
      ui.tab === 'open' && weak.length ? switchEl(ui.weak, (v) => { ui.weak = v; draw(); }, plural(weak.length, 'Show {0} weaker match', 'Show {0} weaker matches')) : null));
    const list = ui.tab === 'open' ? (ui.weak ? [...open, ...weak] : open) : engine.listJobs(ui.tab);
    mount(listEl, list.length ? list.slice(0, ui.shown).map(card) : empty(),
      list.length > ui.shown ? h('button.btn', { onclick: () => { ui.shown += PAGE; draw(); } }, tr`Show ${Math.min(PAGE, list.length - ui.shown)} more`) : null,
      ui.tab === 'open' && list.length ? h('div.tiny.muted.center', list.some((j) => j.verdict.by)
        ? tr`Where your AI engine has read the ad, the score rests on what it found, otherwise on fixed rules. ${STRONG} or more is a strong match.`
        : tr`Scores are calculated on this computer from your search. ${STRONG} or more is a strong match.`) : null);
    scroller.scrollTop = top;
  }

  const moreBtn = h('button.btn.btn-icon.btn-ghost', { title: tr('More') }, ic('more', 18));
  moreBtn.addEventListener('click', () => menu(moreBtn, [{ label: engine.active().length < 2 ? tr('Delete the Radar\'s data') : tr`Delete the search ${land.in}`, icon: 'trash', danger: true, onclick: forget }], { align: 'right' }));

  mount(root,
    h('div.topbar', h('div.title.grow', h('div.display', 'Radar'), sub),
      h('button.btn', { onclick: () => shell.navigate('radar', { edit: true }) }, ic('sliders', 16), tr('Edit search')), searchBtn, moreBtn),
    scroller);
  drawStatus();
  draw();
  engine.activeSources().then((l) => { keyHint = l.filter((s) => s.reason === 'key'); if (!closed && !radar.running) drawStatus(); }).catch(() => {});

  const stop = engine.subscribe((what) => {
    if (closed) return;
    if (what === 'progress') { drawStatus(); return; }
    if (what === 'visited') return;
    drawStatus();
    draw();
    if (what === 'jobs') engine.markVisited().catch(() => {});
  });
  await engine.markVisited().catch(() => {});
  if (params.search) runSearch();

  return () => { closed = true; stop(); clear(root); };
}

export { mount$ as mount };
