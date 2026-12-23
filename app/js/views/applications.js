// Applications: the tracker. Every application with its status and its next step, searchable, one click from its documents.
import { state, STATUSES, statusOf, getApp, moveTo, removeApp, restoreApp, listTrash, emptyTrash, TRASH_DAYS } from '../store.js';
import { h, ic, mount, clear, menu, confirmDialog, segmented, toast, pressable, modal } from '../ui.js';
import { country } from '../countries.js';
import { langName } from '../doclang.js';
import { relTime, shortDate, dayMonth, isoDate, addDays, utf8, bytesToBase64 } from '../util.js';
import { nextStep, comingUp, responseRates, tally, toCsv } from '../tracker.js';
import { editApp, askDates, setInterview, tellFollowUp } from './dates.js';
import { linkApp, jobOf } from '../radar/engine.js';
import { dialog, fs } from '../host.js';
import { tr } from '../i18n.js';

const STEP_ICON = { interview: 'message', thanks: 'mail', followup: 'clock' };
const MESSAGE = { followup: 'news', thanks: 'thanks', interview: 'after' };

/** Takes an application off the list and offers to undo it. */
export async function trashApp(id, title, after = () => {}) {
  await removeApp(id, { jobId: jobOf(id) });
  toast(title ? tr`"${title}" is in the trash.` : tr('Application moved to the trash.'), { ms: 9000, action: { label: tr('Undo'), fn: () => bringBack(id).then(after) } });
}

/** Restores an application from the trash, with its place in the Radar. */
async function bringBack(id) {
  try {
    const extra = await restoreApp(id);
    if (!extra) { toast(tr('This application is no longer in the trash.'), { type: 'bad' }); return; }
    if (extra.jobId) await linkApp(extra.jobId, id).catch(() => {});
  } catch (e) { toast(e.message, { type: 'bad' }); }
}

export async function mount$(root, params, shell) {
  const ui = { q: '', status: 'all', rates: false, by: 'country' };
  let left = false;
  const stats = h('div.stats');
  const soon = h('div.slot');
  const rates = h('div.slot');
  const tableWrap = h('div.card', { style: { overflow: 'hidden' } });

  const open = (a, extra = {}) => (a.hasDocs ? shell.navigate('studio', { id: a.id, ...extra }) : shell.navigate('compose', { id: a.id }));

  async function setStatus(summary, id) {
    const app = await editApp(summary.id, (a) => moveTo(a, id));
    if (!app) return;
    draw();
    if (id === 'applied') tellFollowUp(app, () => dates(state.apps.find((a) => a.id === app.id)));
    if (id === 'interview' && !app.interview && app.cv && app.letter) {
      toast(tr('An interview coming up? JobMech can prepare you for it.'), { type: 'info', ms: 9000, action: { label: tr('Prepare'), fn: () => shell.navigate('studio', { id: app.id, tab: 'interview' }) } });
    }
  }

  async function dates(a) {
    if (!a) return;
    const r = await askDates({ title: a.company ? tr`${a.title} at ${a.company}` : a.title, followUpAt: a.followUpAt, interviewAt: a.interviewAt });
    if (!r) return;
    await editApp(a.id, (app) => { app.followUpAt = r.followUpAt; if (r.interviewAt !== (app.interviewAt || '')) setInterview(app, r.interviewAt); });
    draw();
  }
  const remindOn = async (a, day) => { await editApp(a.id, (app) => { app.followUpAt = day; }); draw(); };

  async function del(a) {
    const ok = await confirmDialog(tr('Delete this application?'), tr`"${a.title}" and its documents go to the trash and can be brought back for ${TRASH_DAYS} days. Files you already saved elsewhere stay where they are.`, { ok: tr('Delete'), danger: true });
    if (!ok) return;
    try { await trashApp(a.id, a.title, () => { if (!left) draw(); }); } catch (e) { toast(e.message, { type: 'bad' }); return; }
    draw();
  }

  /** What can be done about the next step of an application. */
  function stepMenu(anchor, a) {
    const step = nextStep(a);
    const today = isoDate();
    menu(anchor, [
      a.hasDocs ? { label: tr('Write the message'), icon: 'mail', onclick: () => open(a, { tab: 'interview', part: 'messages', kind: MESSAGE[step ? step.kind : a.interviewAt ? 'interview' : 'followup'] }) } : null,
      step && step.kind === 'interview' && a.hasDocs ? { label: tr('Prepare the interview'), icon: 'sparkles', onclick: () => open(a, { tab: 'interview' }) } : null,
      step && step.kind === 'followup' ? { label: tr('Done, no reminder'), icon: 'check', onclick: () => remindOn(a, '') } : null,
      step && step.kind === 'thanks' ? { label: tr('Done: remind me in a week'), icon: 'check', onclick: () => editApp(a.id, (app) => { app.messages = { ...(app.messages || {}), thanks: (app.messages || {}).thanks || { done: today } }; app.followUpAt = addDays(today, 7); }).then(draw) } : null,
      step && step.kind === 'followup' && step.due ? { label: tr('Remind me in 3 days'), icon: 'clock', onclick: () => remindOn(a, addDays(today, 3)) } : null,
      step && step.kind === 'followup' && step.due ? { label: tr('Remind me in a week'), icon: 'clock', onclick: () => remindOn(a, addDays(today, 7)) } : null,
      { separator: true },
      { label: tr('Set the dates'), icon: 'edit', onclick: () => dates(a) },
    ]);
  }

  function stepButton(a) {
    const step = nextStep(a);
    if (!step && !['applied', 'interview'].includes(a.status)) return null;
    const b = h('button.step-pill' + (step ? '.' + step.kind + (step.due ? '.due' : '') : ''), { title: step ? step.text : tr('Set a reminder or the date of the interview') },
      ic(step ? STEP_ICON[step.kind] : 'plus', 13), h('span.ellipsis', step ? step.text : tr('Set a date')));
    b.addEventListener('click', (e) => { e.stopPropagation(); if (step) stepMenu(b, a); else dates(a); });
    return b;
  }

  function drawSoon() {
    const list = comingUp(state.apps);
    if (!list.length) { clear(soon); return; }
    mount(soon, h('div.card.soon', h('div.card-head', h('div.h3', tr('What is coming up')), h('span.tiny.muted', list.length > 5 ? tr`${list.length} in total` : '')),
      list.slice(0, 5).map(({ app: a, step }) => {
        const act = h('button.btn.btn-sm', step.kind === 'interview' ? tr('Details') : tr('Write the message'));
        act.addEventListener('click', () => { if (step.kind === 'interview' || !a.hasDocs) stepMenu(act, a); else open(a, { tab: 'interview', part: 'messages', kind: MESSAGE[step.kind] }); });
        const more = h('button.btn.btn-icon.btn-sm.btn-ghost', { title: tr('More') }, ic('more', 16));
        more.addEventListener('click', () => stepMenu(more, a));
        return h('div.soon-row' + (step.due ? '.due' : ''), ic(STEP_ICON[step.kind], 16),
          h('div.grow', h('div', { style: { fontWeight: 600 } }, step.text), h('div.small.muted.ellipsis', a.company ? tr`${a.title} at ${a.company}` : a.title)), act, more);
      })));
  }

  // ---- how many employers answer
  function drawRates() {
    if (!ui.rates) { clear(rates); return; }
    const all = tally(state.apps);
    const lines = responseRates(state.apps, ui.by);
    const num = (n) => (n == null ? '' : String(n));
    const row = (l, cls = '') => h('tr.still' + cls, h('td', l.label), h('td', num(l.sent)), h('td', num(l.answered)),
      h('td', h('div.rate', h('div.progress', h('i', { style: { width: (l.rate || 0) + '%' } })), h('span', l.rate == null ? '' : l.rate + ' %'))),
      h('td', num(l.interviews)), h('td', num(l.offers)), h('td.muted', l.days == null ? '' : l.days === 1 ? tr`${l.days} day` : tr`${l.days} days`));
    mount(rates, h('div.card', { style: { overflow: 'hidden' } },
      h('div.card-head', h('div.h3', tr('How many employers answer')), segmented([{ value: 'country', label: tr('By country') }, { value: 'type', label: tr('By kind of job') }], ui.by, (v) => { ui.by = v; drawRates(); }),
        h('button.btn.btn-icon.btn-sm.btn-ghost', { title: tr('Close'), onclick: () => { ui.rates = false; drawRates(); } }, ic('x', 16))),
      all.sent
        ? [h('table.table.rates', h('thead', h('tr', [ui.by === 'type' ? tr('Kind of job') : tr('Country'), tr('Sent||count'), tr('Answers'), tr('Response rate'), tr('Interviews'), tr('Offers'), tr('Answer after')].map((t) => h('th', t)))),
          h('tbody', lines.map((l) => row(l)), lines.length > 1 ? row({ label: tr('All'), ...all }, '.sum') : null)),
        h('div.tiny.muted', { style: { padding: '10px 14px' } }, tr('Counted are applications marked as applied. An interview, an offer and a rejection count as an answer. "Answer after" is the middle value. With fewer than ten applications a rate says little.'))]
        : h('div.empty', tr('Nothing to count yet. Mark an application as "Applied" once you have sent it.'))));
  }

  // ---- a table for Excel
  async function exportCsv() {
    const r = await dialog.save({ title: tr('Save the list as a table'), defaultName: tr('JobMech applications') + ` ${isoDate()}.csv`, ext: 'csv', filterName: tr('Table (CSV)'), dir: state.info.documentsDir });
    if (r.cancelled) return;
    const notes = {};
    for (const a of state.apps) { const app = await getApp(a.id); if (app && app.notes) notes[a.id] = app.notes; }
    // The mark at the start tells Excel that the file is UTF-8; without it "São Paulo" arrives broken.
    await fs.write(r.path, bytesToBase64(utf8('\ufeff' + toCsv(state.apps, { sep: state.info.listSeparator || ';', notes }))));
    toast(state.apps.length === 1 ? tr`${state.apps.length} application saved as a table.` : tr`${state.apps.length} applications saved as a table.`, { ms: 8000, action: { label: tr('Show in folder'), fn: () => fs.reveal(r.path).catch(() => {}) } });
  }

  // ---- the trash
  async function trash() {
    const box = h('div.col.gap-8');
    const paint = async () => {
      const list = await listTrash();
      mount(box, list.length ? list.map((t) => h('div.soon-row', ic('briefcase', 16),
        h('div.grow', h('div.ellipsis', { style: { fontWeight: 600 } }, t.title), h('div.small.muted.ellipsis', [t.company, tr`deleted ${relTime(t.deletedAt)}`, t.daysLeft === 1 ? tr`${t.daysLeft} day left` : tr`${t.daysLeft} days left`].filter(Boolean).join(' · '))),
        h('button.btn.btn-sm', { onclick: async () => { await bringBack(t.id); if (!left) draw(); await paint(); } }, ic('undo', 14), tr('Restore')),
        h('button.btn.btn-icon.btn-sm.btn-ghost', { title: tr('Delete for good'), onclick: async () => {
          if (!(await confirmDialog(tr('Delete for good?'), tr`"${t.title}" cannot be brought back afterwards.`, { ok: tr('Delete for good'), danger: true }))) return;
          await emptyTrash(t.id); await paint();
        } }, ic('trash', 15))))
        : h('div.empty', tr`The trash is empty. A deleted application stays here for ${TRASH_DAYS} days.`));
      return list.length;
    };
    const n = await paint();
    await modal({ title: tr('Trash'), body: box, wide: true, actions: [
      n > 1 ? { label: tr('Empty the trash'), onclick: async () => {
        if (await confirmDialog(tr('Empty the trash?'), tr('Everything in it is deleted for good.'), { ok: tr('Empty the trash'), danger: true })) { await emptyTrash(); await paint(); }
        return false;
      } } : null,
      { label: tr('Close'), value: null, primary: true }].filter(Boolean) });
  }

  function draw() {
    if (left) return;
    const apps = state.apps;
    const count = (id) => apps.filter((a) => a.status === id).length;
    mount(stats,
      [[tr('All'), apps.length], [tr('Ready to send||count'), count('ready')], [tr('Applied||count'), count('applied')], [tr('Interviews'), count('interview')], [tr('Offers'), count('offer')]]
        .map(([k, v]) => h('div.card.stat', h('div.eyebrow', k), h('div.v', String(v)))));
    drawSoon();
    drawRates();

    const q = ui.q.trim().toLowerCase();
    const list = apps.filter((a) => (ui.status === 'all' || a.status === ui.status) && (!q || (a.title + ' ' + a.company + ' ' + tr(country(a.country).name)).toLowerCase().includes(q)));
    if (!apps.length) {
      mount(tableWrap, h('div.empty', h('div.ico', ic('briefcase', 22)), h('div.h2', tr('No applications yet')),
        h('p.mt-8', tr('Paste a job posting and JobMech writes the CV and cover letter for it.')),
        h('div.mt-16', h('button.btn.btn-accent', { onclick: () => shell.navigate('compose', { fresh: true }) }, ic('plus', 16), tr('New application')))));
      return;
    }
    if (!list.length) { mount(tableWrap, h('div.empty', tr('Nothing matches this filter.'))); return; }

    const rows = list.map((a) => {
      const st = statusOf(a.status);
      const pill = h('button.status-pill', h('span.dot' + (st.dot ? '.' + st.dot : '')), st.label, ic('chevronDown', 12));
      pill.addEventListener('click', (e) => { e.stopPropagation(); menu(pill, STATUSES.map((s) => ({ label: s.label, icon: s.id === a.status ? 'check' : 'dots', onclick: () => setStatus(a, s.id) }))); });
      const more = h('button.btn.btn-icon.btn-sm.btn-ghost', { title: tr('More') }, ic('more', 16));
      more.addEventListener('click', (e) => { e.stopPropagation(); menu(more, [
        { label: a.hasDocs ? tr('Open documents') : tr('Continue'), icon: 'fileText', onclick: () => open(a) },
        { label: tr('Interview and reminder'), icon: 'clock', onclick: () => dates(a) },
        a.hasDocs ? { label: tr('Write a message'), icon: 'mail', onclick: () => open(a, { tab: 'interview', part: 'messages' }) } : null,
        { separator: true },
        { label: tr('Delete'), icon: 'trash', danger: true, onclick: () => del(a) },
      ], { align: 'right' }); });
      return pressable(h('tr', { onclick: () => open(a) },
        h('td', h('div', { style: { fontWeight: 600 } }, a.title), h('div.small.muted', a.company || '')),
        h('td.nowrap', h('span.code-badge', a.country === 'XX' ? 'INT' : a.country), h('span.small.muted', { style: { marginLeft: '8px' } }, a.language === 'other' ? a.languageName : tr(langName(a.language)))),
        h('td', pill),
        h('td', stepButton(a)),
        h('td.small.muted', { title: tr`Created ${shortDate(a.createdAt)}` }, a.status === 'applied' && a.appliedAt ? tr`Applied ${dayMonth(a.appliedAt)}` : relTime(a.updatedAt)),
        h('td', { style: { width: '40px' } }, more)), null);
    });
    mount(tableWrap, h('table.table', h('thead', h('tr', [tr('Position'), tr('Market'), tr('Status'), tr('Next step'), tr('Last change'), ''].map((t) => h('th', t)))), h('tbody', rows)));
  }

  const search = h('input.input', { type: 'search', placeholder: tr('Search position or company'), style: { width: '260px' } });
  search.addEventListener('input', () => { ui.q = search.value; draw(); });
  const filter = segmented([{ value: 'all', label: tr('All') }, ...STATUSES.map((s) => ({ value: s.id, label: s.label }))], 'all', (v) => { ui.status = v; draw(); });
  const tool = (icon, label, fn) => h('button.btn.btn-ghost', { onclick: () => Promise.resolve(fn()).catch((e) => toast(e.message || String(e), { type: 'bad' })) }, ic(icon, 16), label);

  mount(root,
    h('div.topbar', h('div.title.grow', h('div.display', tr('Applications'))),
      tool('columns', tr('Response rate'), () => { ui.rates = !ui.rates; drawRates(); if (ui.rates) rates.scrollIntoView({ block: 'nearest' }); }),
      tool('download', tr('Export CSV'), exportCsv),
      tool('trash', tr('Trash'), trash),
      h('button.btn.btn-accent', { onclick: () => shell.navigate('compose', { fresh: true }) }, ic('plus', 16), tr('New application'))),
    h('div.scroll', h('div.page.col.gap-16', stats, rates, soon, h('div.row.wrap', search, h('div.grow'), filter), tableWrap)));
  draw();
  return () => { left = true; };
}

export { mount$ as mount };
