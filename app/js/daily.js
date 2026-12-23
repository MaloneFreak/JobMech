// What JobMech does by itself while it is open or runs next to the clock: a backup a day, and a word when a step of an
// application is due or the Radar has found something. main.js starts it, but never in developer mode: the tests call
// the functions themselves.
import { store as disk, data, app as hostApp } from './host.js';
import { state, saveSettings, listTrash } from './store.js';
import { nextStep } from './tracker.js';
import { toast } from './ui.js';
import { isoDate, flushPending } from './util.js';
import { cleanTitle } from './radar/text.js';
import { tr, fromHost } from './i18n.js';

// ---------------------------------------------------------------------------------- backup

/** Today's backup, and its copy in the second folder if there is one. Resolves to { made, copy } or null when it is off. */
export async function dailyBackup() {
  if (!state.settings.backup.daily) return null;
  await flushPending();
  const made = await data.autoBackup();
  const copy = await data.copyBackup();
  if (copy.problem) copy.problem = fromHost(copy.problem);
  return { ...made, copy };
}

// ---------------------------------------------------------------------------------- reminders

const TOLD_FILE = 'reminders.json';        // which reminders were already given: key -> day

/**
 * The reminders that are due at this moment: [{ key, title, text, route }]. An interview is announced the day before and
 * again two hours ahead, a follow-up on its day.
 */
export function dueReminders(apps, now = new Date()) {
  const out = [];
  for (const a of apps) {
    const step = nextStep(a, now);
    if (!step) continue;
    const who = a.company ? tr`${a.title} at ${a.company}` : a.title;
    const route = 'app:' + a.id;
    if (step.kind === 'interview') {
      const minutes = step.at.length > 10 ? (new Date(step.at) - now) / 60000 : Infinity;
      if (minutes <= 120) out.push({ key: `soon:${a.id}:${step.at}`, title: tr`Interview today at ${step.at.slice(11, 16)}`, text: who, route });
      else if (step.days <= 1) out.push({ key: `day:${a.id}:${step.at}`, title: step.text, text: who, route });
    } else if (step.kind === 'thanks') out.push({ key: `thanks:${a.id}:${step.at}`, title: step.text, text: who, route });
    else if (step.due) out.push({ key: `news:${a.id}:${step.at}`, title: tr('Time to ask for news'), text: tr`${who}: no answer yet.`, route });
  }
  return out;
}

/** Gives the reminders that were not given before. Returns them. */
export async function remind(now = new Date()) {
  if (!state.settings.notify.reminders) return [];
  const told = await disk.readJson(TOLD_FILE, {}) || {};
  const fresh = dueReminders(state.apps, now).filter((r) => !told[r.key]);
  if (!fresh.length) return [];
  const day = isoDate(now);
  const old = isoDate(new Date(now.getTime() - 60 * 86400000));
  const next = Object.fromEntries(Object.entries(told).filter(([, d]) => d > old));
  for (const r of fresh) next[r.key] = day;
  await disk.writeJson(TOLD_FILE, next);
  if (fresh.length === 1) await announce(fresh[0]);
  else await announce({ title: tr`${fresh.length} reminders`, text: fresh.map((r) => `${r.title}: ${r.text}`).join('\n'), route: 'applications' });
  return fresh;
}

// ---------------------------------------------------------------------------------- saying it

let goTo = () => {};
/** How "Show" in a reminder finds its way: main.js gives its own goTo. */
export function showWith(fn) { goTo = fn; }

/** A Windows notification, or a line inside the window when the user is looking at it. */
async function announce({ title, text, route }) {
  if (document.hasFocus()) toast(`${title}: ${text}`, { type: 'info', ms: 12000, action: { label: tr('Show'), fn: () => goTo(route) } });
  else await hostApp.notify(title, text, route);
}

/** What a search that ran by itself has brought: best match first. Says nothing while the user is looking at JobMech. */
export async function announceJobs(country, jobs) {
  if (!jobs.length || !state.settings.notify.jobs || document.hasFocus()) return false;
  const best = jobs[0];
  const name = [cleanTitle(best.title), best.company].filter(Boolean).join(', ');
  await hostApp.notify(jobs.length === 1 ? tr('The Radar found a new job') : tr`The Radar found ${jobs.length} new jobs`, jobs.length === 1 ? name : tr`At the top: ${name}`, 'radar:' + country);
  return true;
}

/** Closing the window left JobMech running: said once, so that nobody wonders. */
export async function tellBackground() {
  if (state.settings.background.told) return;
  state.settings.background.told = true;
  await saveSettings();
  await hostApp.notify(tr('JobMech keeps running'), tr('It looks for jobs and reminds you from here, next to the clock. To end it, right-click the icon and choose Quit.'));
}

// ---------------------------------------------------------------------------------- the clock

let timer = null;
let failedOn = '';

export function startDaily() {
  if (timer) return;
  const tick = async () => {
    try { await dailyBackup(); } catch (e) {
      hostApp.log('WARN', 'Daily backup: ' + (e && e.message ? e.message : e));
      if (failedOn !== isoDate()) { failedOn = isoDate(); toast(e.message || String(e), { type: 'bad' }); }
    }
    await remind().catch((e) => hostApp.log('WARN', 'Reminders: ' + (e && e.message ? e.message : e)));
    await listTrash().catch(() => {});                       // also throws out what has been in there for a month
  };
  setTimeout(tick, 20000);
  timer = setInterval(tick, 10 * 60000);
}
