// What the list of applications can tell: the next step of each one, how many employers answer, and the list as a table
// for Excel. Everything here is worked out from the summaries in index.json and changes nothing.
import { isoDate, daysUntil, dayToDate, dayMonth } from './util.js';
import { country } from './countries.js';
import { langName } from './doclang.js';
import { statusOf } from './store.js';
import { tr, locale } from './i18n.js';

// ---------------------------------------------------------------------------------- next steps

const THANKS_DAYS = 2;            // after that a thank-you message comes too late
const clock = (at) => (at.length > 10 ? at.slice(11, 16) : '');

/** "today", "tomorrow", "Thursday" or a date. */
export function dayText(day, from = isoDate()) {
  const n = daysUntil(day, from);
  if (n === 0) return tr('today');
  if (n === 1) return tr('tomorrow');
  if (n === -1) return tr('yesterday');
  if (n > 1 && n < 7) return dayToDate(day).toLocaleDateString(locale(), { weekday: 'long' });
  return dayMonth(day);
}

/**
 * The next thing to do for an application, or null: { kind, at, days, due, text }. kind is 'interview', 'thanks' (the
 * interview has just been) or 'followup' (ask for news). days: from today, negative when it is overdue.
 */
export function nextStep(a, now = new Date()) {
  const today = isoDate(now);
  const running = a.status !== 'rejected' && a.status !== 'offer';
  if (running && a.interviewAt) {
    const days = daysUntil(a.interviewAt, today);
    const time = clock(a.interviewAt);
    const over = days < 0 || (days === 0 && !!time && time < now.toTimeString().slice(0, 5));
    if (!over) return { kind: 'interview', at: a.interviewAt, days, due: days <= 1, text: time ? tr`Interview ${dayText(a.interviewAt, today)}, ${time}` : tr`Interview ${dayText(a.interviewAt, today)}` };
    if (-days <= THANKS_DAYS && !a.thanked) return { kind: 'thanks', at: a.interviewAt, days: 0, due: true, text: tr('Say thank you for the interview') };
  }
  if (running && a.followUpAt) {
    const days = daysUntil(a.followUpAt, today);
    return { kind: 'followup', at: a.followUpAt, days, due: days <= 0, text: days < 0 ? tr`Ask for news (since ${dayText(a.followUpAt, today)})` : tr`Ask for news ${dayText(a.followUpAt, today)}` };
  }
  return null;
}

/** Everything that needs attention now or within a week, the most urgent first: [{ app, step }]. */
export function comingUp(apps, now = new Date()) {
  return apps.map((app) => ({ app, step: nextStep(app, now) }))
    .filter(({ step }) => step && (step.due || (step.kind === 'interview' && step.days <= 7)))
    .sort((a, b) => a.step.days - b.step.days || a.step.at.localeCompare(b.step.at));
}
export const dueCount = (apps, now = new Date()) => apps.filter((a) => { const s = nextStep(a, now); return s && s.due; }).length;

// ---------------------------------------------------------------------------------- kinds of jobs

export const JOB_TYPES = [
  { id: 'full', label: tr('Full-time (CLT in Brazil)') }, { id: 'part', label: tr('Part-time') }, { id: 'student', label: tr('Working student') },
  { id: 'intern', label: tr('Internship') }, { id: 'trainee', label: tr('Trainee') }, { id: 'apprentice', label: tr('Apprenticeship') },
  { id: 'temp', label: tr('Temporary') }, { id: 'pj', label: tr('Contractor (PJ, freelance)') }, { id: 'mini', label: tr('Mini-job') },
];
export const jobTypeLabel = (id) => (JOB_TYPES.find((t) => t.id === id) || { label: tr('Not stated||kind of job') }).label;

// The first one that fits wins: "Praktikum in Vollzeit" is an internship, "Voll- oder Teilzeit" a full-time job.
const TYPE_WORDS = [
  ['student', /werkstudent|working student/i], ['intern', /praktik|\bintern(ship)?\b|\best[aá]gi/i], ['trainee', /\btrainee/i],
  ['apprentice', /ausbildung|\bazubi|aprendiz|apprentice/i], ['mini', /mini-?\s?job|geringf[üu]gig/i], ['temp', /tempor[aá]ri|\btemporary|aushilfe/i],
  ['pj', /\bpj\b|freelanc|pessoa jur[ií]dica|freiberuf|contractor/i], ['full', /vollzeit|voll- (und|oder)|full[- ]?time|\bclt\b|efetiv|permanent|unbefristet|festanstellung|per[ií]odo integral|tempo integral/i],
  ['part', /teilzeit|part[- ]?time|meio per[ií]odo|tempo parcial/i],
];
/** What the user chose, else what the contract line of the posting or the title says, else ''. */
export function jobTypeOf(a) {
  if (a.jobType) return a.jobType;
  const text = `${a.contract || ''} ${a.title || ''}`;
  const hit = TYPE_WORDS.find(([, re]) => re.test(text));
  return hit ? hit[0] : '';
}

// ---------------------------------------------------------------------------------- how many answer

const reached = (a, ...ids) => (a.trail || []).some((t) => ids.includes(t.status));
export const wasSent = (a) => reached(a, 'applied', 'interview', 'offer', 'rejected');
/** An interview, an offer and a rejection are answers. */
export const wasAnswered = (a) => reached(a, 'interview', 'offer', 'rejected');

function replyDays(a) {
  const sent = a.appliedAt;
  const first = (a.trail || []).filter((t) => t.status !== 'applied' && t.at).map((t) => t.at).sort()[0];
  const n = sent && first ? daysUntil(first, sent) : -1;
  return n >= 0 ? n : null;
}
const median = (list) => { if (!list.length) return null; const s = [...list].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/** One line of the statistics for a list of applications. rate: answers per 100 sent, null when nothing was sent. */
export function tally(apps) {
  const sent = apps.filter(wasSent);
  const answered = sent.filter(wasAnswered);
  return {
    sent: sent.length, answered: answered.length, rate: sent.length ? Math.round((answered.length / sent.length) * 100) : null,
    interviews: sent.filter((a) => reached(a, 'interview', 'offer')).length, offers: sent.filter((a) => reached(a, 'offer')).length,
    days: median(sent.map(replyDays).filter((n) => n != null)),
  };
}

/** The statistics by 'country' or 'type', the group with the most applications first: [{ id, label, ...tally }]. */
export function responseRates(apps, by) {
  const groups = new Map();
  for (const a of apps.filter(wasSent)) {
    const id = by === 'type' ? jobTypeOf(a) : a.country || 'XX';
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(a);
  }
  return [...groups].map(([id, list]) => ({ id, label: by === 'type' ? jobTypeLabel(id) : tr(country(id).name), ...tally(list) }))
    .sort((a, b) => b.sent - a.sent || a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------------------------- the table for Excel

/** A cell of a CSV file. Text that Excel would take for a formula gets an apostrophe in front: postings come from strangers. */
function cell(value, sep) {
  let s = String(value == null ? '' : value).replace(/\r\n?/g, '\n').trim();
  if (/^[=+\-@\t]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s;
  return /["\n]/.test(s) || s.includes(sep) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** All applications as CSV text. `notes`: id -> notes, because the summaries do not hold them. */
export function toCsv(apps, { sep = ';', notes = {} } = {}) {
  const at = (a, ...ids) => ((a.trail || []).filter((t) => ids.includes(t.status) && t.at).map((t) => t.at).sort()[0]) || '';
  const head = [tr('Position'), tr('Company'), tr('Place'), tr('Country'), tr('Language'), tr('Kind of job'), tr('Status'), tr('Created'), tr('Applied on'), tr('Follow up on'), tr('Interview on'), tr('Answer on'), tr('Link'), tr('Notes')];
  const rows = apps.map((a) => [a.title, a.company, a.location, tr(country(a.country).name), a.language === 'other' ? a.languageName : tr(langName(a.language)), jobTypeOf(a) ? jobTypeLabel(jobTypeOf(a)) : '', statusOf(a.status).label,
    a.createdAt ? isoDate(new Date(a.createdAt)) : '', a.appliedAt, a.followUpAt, (a.interviewAt || '').replace('T', ' '), at(a, 'interview', 'offer', 'rejected'), a.url, notes[a.id] || '']);
  return [head, ...rows].map((r) => r.map((c) => cell(c, sep)).join(sep)).join('\r\n') + '\r\n';
}
