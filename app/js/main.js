// JobMech 2 - application shell: start-up, theme, sidebar and navigation between views.
import * as store from './store.js';
import { state, statusOf } from './store.js';
import { h, ic, mount, toast, clear, pressable, confirmDialog, afterPress, keepFocus } from './ui.js';
import { app as hostApp, on, damaged } from './host.js';
import { showWith, startDaily, announceJobs, tellBackground } from './daily.js';
import { dueCount } from './tracker.js';
import { activeConfig, readiness } from './ai/client.js';
import { country } from './countries.js';
import { flushPending, unsaved } from './util.js';
import { checkForUpdate, available } from './update.js';
import * as radar from './radar/engine.js';
import { tr } from './i18n.js';

const views = {
  compose: () => import('./views/compose.js'),
  studio: () => import('./views/studio.js'),
  radar: () => import('./views/radar.js'),
  applications: () => import('./views/applications.js'),
  memory: () => import('./views/memory.js'),
  settings: () => import('./views/settings.js'),
};

const shell = { route: { name: 'compose' }, cleanup: null, query: '', aiOk: null };
const $side = document.getElementById('side');
const $view = document.getElementById('view');
const $app = document.getElementById('app');

// ---------------------------------------------------------------------------------- theme

export function applyTheme() {
  const pref = (state.settings && state.settings.theme) || 'system';
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('jm-theme', pref); } catch { /* private mode */ }
  const cs = getComputedStyle(document.documentElement);
  const hex = (v) => cs.getPropertyValue(v).trim();
  hostApp.theme(dark, hex('--surface-2'), hex('--ink')).catch(() => {});
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

// ---------------------------------------------------------------------------------- navigation

// One screen at a time: a click that comes while another screen is still opening waits for it.
let opening = Promise.resolve();
export function navigate(name, params = {}) {
  const next = opening.then(() => open(name, params));
  opening = next.catch(() => {});
  return next;
}

async function open(name, params) {
  if (shell.cleanup) {
    const cleanup = shell.cleanup;
    shell.cleanup = null;
    try { await cleanup(); } catch (e) { console.error(e); toast(tr('The last change could not be saved: ') + (e && e.message ? e.message : e), { type: 'bad' }); }
  }
  shell.route = { name, ...params };
  $app.classList.toggle('rail', name === 'studio');
  renderSide();
  clear($view);
  $view.style.animation = 'none';
  void $view.offsetWidth;
  $view.style.animation = '';
  try {
    const mod = await views[name]();
    shell.cleanup = (await mod.mount($view, params, { navigate, refreshAi, refreshSide: renderSide })) || null;
  } catch (e) {
    console.error(e);
    hostApp.log('ERROR', `View ${name} failed: ${e && e.stack ? e.stack : e}`);
    mount($view, h('div.empty', h('div.ico', ic('alert', 22)), h('div.h2', tr('This screen could not be opened')), h('p.mt-8', String(e && e.message ? e.message : e))));
  }
}

export async function refreshAi() {
  try { shell.aiOk = await readiness(); } catch { shell.aiOk = { ok: false, reason: '' }; }
  renderSide();
  return shell.aiOk;
}

export function openApp(id, params = {}) {
  const s = state.apps.find((a) => a.id === id);
  if (!s) return;
  if (s.hasDocs) navigate('studio', { id, ...params });
  else navigate('compose', { id });
}

// ---------------------------------------------------------------------------------- sidebar

function renderSide() {
  const top = ($side.querySelector('.app-list') || {}).scrollTop || 0;
  keepFocus($side, drawSide);
  $side.querySelector('.app-list').scrollTop = top;
}

function drawSide() {
  const r = shell.route;
  const cfg = activeConfig();
  const navBtn = (name, icon, label, count, due = 0) => h('button' + (r.name === name ? '.on' : ''), { onclick: () => navigate(name), title: due ? label + ' · ' + (due === 1 ? tr`${due} step is due` : tr`${due} steps are due`) : label },
    ic(icon, 17), h('span', label), count != null ? h('span.count' + (due ? '.due' : ''), String(count)) : null);

  const q = shell.query.trim().toLowerCase();
  const list = state.apps.filter((a) => !q || (a.title + ' ' + a.company).toLowerCase().includes(q));
  const items = list.map((a) => {
    const st = statusOf(a.status);
    return pressable(h('div.app-item' + (r.id === a.id ? '.on' : ''), { onclick: () => openApp(a.id), title: a.company ? tr`${a.title} at ${a.company}` : a.title },
      h('span.dot' + (st.dot ? '.' + st.dot : '')),
      h('div.grow',
        h('div.t', a.title),
        h('div.s', h('span.ellipsis', a.company || tr(country(a.country).name)), h('span.code-badge', a.country === 'XX' ? 'INT' : a.country)))));
  });

  const search = h('input.input.input-sm', { type: 'search', placeholder: tr('Search'), value: shell.query });
  search.addEventListener('input', () => { shell.query = search.value; renderSide(); });

  const aiLabel = cfg.p ? cfg.p.name : tr('AI not set up');
  const aiSub = cfg.p ? (cfg.model || tr('no model chosen')) : tr('Click to choose an engine');
  const aiDot = shell.aiOk && shell.aiOk.ok ? 'ok' : 'warn';
  const up = available();

  mount($side,
    h('div.brand', h('img', { src: 'assets/icon-256.png', alt: '' }), h('div.txt', h('div.name', 'JobMech'), h('div.ver', 'v' + (state.info.version || '2')))),
    h('div.side-pad', h('button.btn.btn-accent.btn-block.new-btn', { onclick: () => navigate('compose', { fresh: true }), title: tr('New application') }, ic('plus', 16), h('span', tr('New application')))),
    h('nav.nav',
      navBtn('radar', 'target', 'Radar', radar.unseen() || null),
      navBtn('applications', 'list', tr('Applications'), dueCount(state.apps) || state.apps.length || null, dueCount(state.apps)),
      navBtn('memory', 'database', tr('Memory')),
      navBtn('settings', 'sliders', tr('Settings'))),
    h('div.side-label', h('span.eyebrow', tr('Recent'))),
    state.apps.length > 6 ? h('div.side-search', search) : null,
    h('div.app-list', items.length ? items : h('div.empty-list', state.apps.length ? tr('No match.') : tr('Your applications will appear here.'))),
    h('div.side-foot',
      up ? h('button.update-chip', { onclick: () => hostApp.openExternal(up.url), title: tr`JobMech ${up.version} is available. Click to open the download page.` },
        ic('download', 15), h('div.txt.grow', h('div.a.ellipsis', tr`Version ${up.version} is available`), h('div.b.ellipsis', tr('Open the download page')))) : null,
      h('button.ai-chip', { onclick: () => navigate('settings', { tab: 'ai' }), title: shell.aiOk && !shell.aiOk.ok ? shell.aiOk.reason : tr('AI engine') },
        h('span.dot.' + aiDot),
        h('div.txt.grow', h('div.a.ellipsis', aiLabel), h('div.b.ellipsis', aiSub)))));
}

// ---------------------------------------------------------------------------------- the end of the program

// JobMech.exe asks before it closes the window: what was typed a moment ago still has to reach the disk.
// `quit`: the program is to end. Otherwise only the window was closed, and with "keep running" that just hides it.
let asking = false;
on('app.closing', async (d) => {
  if (asking) { hostApp.closeAnswer(true).catch(() => {}); return; }
  asking = true;
  let stay = false;
  const hide = !(d && d.quit) && !!(state.settings && state.settings.background.on);
  try {
    if (state.writing && !hide) {
      hostApp.closeAnswer(true).catch(() => {});                    // stop waiting, the user decides
      stay = !(await confirmDialog(tr('Close JobMech now?'), tr('The AI is still writing your documents. The part it is working on would be lost; finished parts are kept for the next attempt.'), { ok: tr('Close anyway'), cancel: tr('Keep writing'), danger: true }));
    }
    if (!stay && !hide && unsaved.size) {
      hostApp.closeAnswer(true).catch(() => {});
      for (const ask of [...unsaved]) await ask();
    }
    if (!stay) {
      const el = document.activeElement;
      if (el && el.isContentEditable) el.blur();                    // text on the page counts once it is left
      await flushPending();
      if (hide) await tellBackground().catch(() => {});
    }
  } finally { asking = false; hostApp.closeAnswer(stay, hide).catch(() => {}); }
});

// ---------------------------------------------------------------------------------- notifications

/** Opens what a notification was about: 'radar:br', 'app:<id>' or 'applications'. */
export async function goTo(route) {
  if (state.writing || !state.settings.onboarded) return;
  const [name, id] = String(route || '').split(':');
  if (name === 'radar') await navigate('radar', id ? { country: id } : {});
  else if (name === 'app' && state.apps.some((a) => a.id === id)) openApp(id, { tab: 'job' });
  else if (name) await navigate('applications');
}
on('app.notified', (d) => { goTo(d && d.route).catch(() => {}); });

/** Names the files that could not be read. A copy of each is in backups\damaged, so nothing is lost for good. */
export function reportDamage() {
  const shown = (list) => list.slice(0, 5).map((n) => n.replace(/\//g, '\\')).join(', ');
  const names = [...damaged.keys()];
  const closed = state.unreadable.map((n) => 'applications/' + n).filter((n) => !damaged.has(n));
  if (closed.length) toast(tr`These files could not be opened: ${shown(closed)}. Another program may be using them. Start JobMech again to try once more.`, { type: 'bad', ms: 20000 });
  if (!names.length) return;
  toast(tr`These files are damaged and could not be read: ${shown(names)}. Copies are in the folder backups\\damaged. If you have a backup, you can restore it under Settings, Data and about.`, { type: 'bad', ms: 20000 });
}

// ---------------------------------------------------------------------------------- start-up

window.addEventListener('error', (e) => hostApp.log('JS', `${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  if (r && r.name === 'AbortError') return;
  hostApp.log('JS', 'Unhandled: ' + (r && r.stack ? r.stack : r));
});
// a file dropped outside a drop zone must never replace the app
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

async function boot() {
  const bootEl = document.getElementById('boot');
  try {
    await store.init();
    applyTheme();
    store.subscribe((what) => { if (what === 'apps' || what === 'settings') afterPress(renderSide); });
    window.addEventListener('focus', () => { const n = damaged.size; store.reloadMemory().then(() => { if (damaged.size > n) reportDamage(); }).catch(() => {}); });
    hostApp.background(state.settings.background.on).catch(() => {});
    await radar.load().catch((e) => hostApp.log('ERROR', 'Radar: ' + (e && e.message ? e.message : e)));
    radar.subscribe((what) => { if (what !== 'progress') afterPress(renderSide); });
    await refreshAi();

    if (state.migrated) {
      const m = state.migrated;
      setTimeout(() => toast(tr`Welcome to JobMech 2. Your ${[m.apps === 1 ? tr`${m.apps} application` : tr`${m.apps} applications`, tr('memory'), m.photo ? tr('photo') : ''].filter(Boolean).join(', ')}${m.key ? tr(' and API key') : ''} were carried over.`, { ms: 9000 }), 600);
    }

    setTimeout(reportDamage, 600);

    if (!state.settings.onboarded) {
      const onb = await import('./views/onboarding.js');
      bootEl.remove();
      await onb.run({ refreshAi });
    } else {
      bootEl.remove();
    }
    await navigate('compose');
    window.__jobmechReady = true;
    showWith(goTo);
    // Quietly, at most once a day, and never in developer mode (the tests stay offline).
    const lookForUpdate = () => checkForUpdate().then(() => afterPress(renderSide)).catch(() => {});
    if (!state.info.dev) { lookForUpdate(); setInterval(lookForUpdate, 3 * 3600000); radar.startAuto(announceJobs); startDaily(); keepAutostart(); }
  } catch (e) {
    console.error(e);
    hostApp.log('FATAL', 'Boot failed: ' + (e && e.stack ? e.stack : e));
    const msg = document.getElementById('boot-msg');
    if (msg) { msg.textContent = tr('JobMech could not start: ') + (e && e.message ? e.message : e); msg.style.color = 'var(--bad)'; msg.after(h('button.btn.btn-sm.mt-12', { onclick: () => location.reload() }, ic('refresh', 14), tr('Try again'))); }
    window.__jobmechReady = 'error';
    hostApp.background(false).catch(() => {});               // started without a window: this has to be seen
  }
}

/** After an update in a new folder, "start with Windows" has to start the new copy. */
async function keepAutostart() {
  const a = await hostApp.autostart().catch(() => null);
  if (a && a.on && !a.current) await hostApp.autostart(true).catch(() => {});
}

boot();
