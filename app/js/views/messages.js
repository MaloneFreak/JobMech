// The studio's part for messages to the employer: asking for news, saying thank you after the interview, asking again.
import { h, ic, field, segmented, toast } from '../ui.js';
import { writeMessage } from '../ai/pipeline.js';
import { saveApp } from '../store.js';
import { app as hostApp } from '../host.js';
import { LANGS } from '../doclang.js';
import { isoDate, addDays, dayMonth } from '../util.js';
import { tr } from '../i18n.js';

const KINDS = [
  { id: 'news', label: tr('Ask for news'), hint: tr('You applied and have heard nothing yet.') },
  { id: 'thanks', label: tr('Thank you'), hint: tr('Best sent within a day after the interview.') },
  { id: 'after', label: tr('Ask again'), hint: tr('The interview has been, and the answer is late.') },
];

/** ui.message holds what was chosen and typed: { kind, channel, language, person, notes }. */
export function messagesPart(body, app, ui, { work, save, persist, left, renderInspector }) {
  const m = ui.message;
  const contact = (app.job && app.job.analysis && app.job.analysis.job && app.job.analysis.job.contactPerson) || '';
  if (!m.kind) m.kind = app.interviewAt || app.status === 'interview' ? 'thanks' : 'news';
  const all = app.messages || {};
  const have = all[m.kind] && all[m.kind].text ? all[m.kind] : null;
  const val = (key, fallback) => (m[key] != null ? m[key] : have ? have[key] : fallback);
  const kind = KINDS.find((k) => k.id === m.kind);
  // notes and the name belong to the talk with this employer, so every kind of message starts with them
  const said = Object.values(all).filter((x) => x.text).sort((a, b) => b.at.localeCompare(a.at))[0] || {};

  const channel = segmented([{ value: 'mail', label: tr('E-mail'), icon: 'mail' }, { value: 'chat', label: tr('Short message'), icon: 'message', title: tr('For LinkedIn or WhatsApp') }], val('channel', 'mail'), (v) => { m.channel = v; });
  const chosen = val('language', app.language);
  const lang = h('select.select.select-sm', [...LANGS.map((l) => h('option', { value: l.code, selected: l.code === chosen }, tr(l.name))),
    app.language === 'other' ? h('option', { value: 'other', selected: chosen === 'other' }, app.languageName || tr('Other')) : null]);
  lang.addEventListener('change', () => { m.language = lang.value; });
  const person = h('input.input.input-sm', { value: val('person', said.person || contact), placeholder: tr('Name, if you know it') });
  person.addEventListener('input', () => { m.person = person.value; });
  const notes = h('textarea.textarea', { rows: 3, placeholder: m.kind === 'news' ? tr('Optional: something new since you applied, or who told you what.') : tr('What was talked about, who was there, what comes next. Your notes are the only thing the AI knows about the interview.') });
  notes.value = val('notes', said.notes || '');
  notes.addEventListener('input', () => { m.notes = notes.value; });

  const go = h('button.btn' + (have ? '' : '.btn-primary'), { disabled: !!ui.working }, ic(have ? 'refresh' : 'sparkles', 15), have ? tr('Write it again') : tr('Write the message'));
  go.addEventListener('click', () => {
    if (m.kind === 'thanks' && notes.value.trim().length < 10 && !m.bare) {
      m.bare = true;
      toast(tr('A few words on what you talked about make the thank-you much better. Click again to write it without them.'), { type: 'info', ms: 7000 });
      notes.focus();
      return;
    }
    work(tr('Writing the message'), async (hooks) => {
      await writeMessage(app, { kind: m.kind, channel: val('channel', 'mail'), language: lang.value, person: person.value.trim(), notes: notes.value.trim() }, hooks);
      if (left()) return;
      ui.message = { kind: m.kind };
      await saveApp(app);
    });
  });

  body.appendChild(h('div.col.gap-12',
    segmented(KINDS.map((k) => ({ value: k.id, label: k.label })), m.kind, (v) => { ui.message = { kind: v }; renderInspector(); }),
    h('div.small.soft', kind.hint)));

  if (have) {
    const subject = h('input.input', { value: have.subject || '' });
    subject.addEventListener('input', () => { have.subject = subject.value; persist(); });
    const text = h('textarea.textarea', { rows: 13 });
    text.value = have.text;
    text.addEventListener('input', () => { have.text = text.value; persist(); });
    const copy = h('button.btn.btn-sm.btn-primary', ic('copy', 14), tr('Copy'));
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(text.value); toast(tr('Copied.')); }
      catch { toast(tr('Copying was not possible. Select the text here instead.'), { type: 'bad' }); }
    });
    const mail = h('button.btn.btn-sm', ic('external', 14), tr('Open in e-mail'));
    mail.addEventListener('click', () => hostApp.openExternal(`mailto:?subject=${encodeURIComponent(subject.value)}&body=${encodeURIComponent(text.value.replace(/\r?\n/g, '\r\n'))}`).catch((e) => toast(e.message, { type: 'bad' })));
    const sent = h('button.btn.btn-sm.btn-ghost', ic(have.sentAt ? 'check' : 'send', 14), have.sentAt ? tr`Sent ${dayMonth(have.sentAt)}` : tr('I sent it'));
    sent.disabled = !!have.sentAt;
    sent.addEventListener('click', async () => {
      have.sentAt = isoDate();
      app.followUpAt = addDays(have.sentAt, 7);
      await save();
      renderInspector();
      toast(tr`No answer by ${dayMonth(app.followUpAt)}? JobMech will remind you to ask.`, { type: 'info' });
    });
    body.appendChild(h('div.col.gap-8', have.channel === 'mail' ? field(tr('Subject'), subject) : null, text, h('div.row.wrap', copy, have.channel === 'mail' ? mail : null, sent),
      h('div.tiny.muted', tr('JobMech sends nothing by itself. Read it once more before you do.'))));
  }

  body.appendChild(h('div.col.gap-12',
    have ? h('hr.divider') : null,
    h('div', channel),
    h('div.grid-2', field(tr('To'), person), field(tr('Language'), lang)),
    field(m.kind === 'news' ? tr('Anything to mention?') : tr('Notes from the interview'), notes),
    h('div.row', go),
    h('div.tiny.muted', tr('The main point comes first, then the reason, then the next step. Only facts from your material and your notes are used.'))));
}
