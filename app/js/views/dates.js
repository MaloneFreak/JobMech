// The dates of an application: when to ask for news and when the interview is. Used by the list and by the studio.
import { state, getApp, saveApp, moveTo } from '../store.js';
import { h, ic, modal, field, toast } from '../ui.js';
import { isoDate, addDays, dayMonth } from '../util.js';
import { tr } from '../i18n.js';

/** Reads the application, lets `change` work on it and saves it. Returns the application, or null after a message. */
export async function editApp(id, change) {
  const app = await getApp(id);
  if (!app) { toast(tr('This application could not be opened: its file is missing or damaged.'), { type: 'bad' }); return null; }
  change(app);
  try { await saveApp(app); } catch (e) { toast(e.message, { type: 'bad' }); return null; }
  return app;
}

/** An interview date makes an application that was only sent one with an interview. */
export function setInterview(app, at) {
  app.interviewAt = at;
  if (at && ['draft', 'ready', 'applied'].includes(app.status)) moveTo(app, 'interview');
}

/** Says when JobMech will remind of a follow-up. Shown when an application has just been marked as sent. */
export function tellFollowUp(app, change) {
  if (!app.followUpAt) return;
  toast(tr`No answer by ${dayMonth(app.followUpAt)}? JobMech will remind you to ask.`, { type: 'info', ms: 8000, action: { label: tr('Change'), fn: change } });
}

/** Asks for both dates. Resolves to { followUpAt, interviewAt } or null. */
export async function askDates({ title, followUpAt = '', interviewAt = '' }) {
  const news = h('input.input', { type: 'date', value: followUpAt });
  const talk = h('input.input', { type: 'datetime-local', value: interviewAt.length === 10 ? interviewAt + 'T09:00' : interviewAt });
  const quick = (label, day) => h('button.btn.btn-sm.btn-ghost', { type: 'button', onclick: () => { news.value = day; } }, label);
  const today = isoDate();
  return modal({
    title,
    body: h('div.col.gap-16',
      field(tr('Interview'), talk),
      h('div', field(tr('Ask for news on'), news),
        h('div.row.wrap.mt-4.gap-4', quick(tr('In 3 days'), addDays(today, 3)), quick(tr('In a week'), addDays(today, 7)), quick(tr('In 2 weeks'), addDays(today, 14)), quick(tr('No reminder'), ''))),
      h('div.notice', ic('clock', 16), h('div', state.settings.notify.reminders
        ? tr('The dates show in the list. While JobMech is open or runs in the background, Windows also tells you.')
        : tr('The dates show in the list. Windows notifications are switched off in Settings.')))),
    actions: [{ label: tr('Cancel'), value: null }, { label: tr('Save'), primary: true, value: () => ({ followUpAt: news.value, interviewAt: talk.value }) }],
  });
}
