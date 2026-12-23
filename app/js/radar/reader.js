// The second look. Fixed rules have put the adverts in order; now the user's own AI engine reads the best ones the way
// somebody would who knows the person: what the work is, how close it is to what they want, and what rules it out. That
// decides where an advert stands on the list. What the AI says about an advert has to stand in the advert: a reason
// whose quote is not there is dropped. The points are counted here, not by the AI.
import { readiness, activeConfig, learnedLimitFor, learnModel, FIX_IN_SETTINGS } from '../ai/client.js';
import { budgetFor, hashText } from '../ai/context.js';
import { matchAds } from '../ai/pipeline.js';
import { state } from '../store.js';
import { countsSales } from './conditions.js';
import { countryOf, EDUCATION } from './countries.js';
import { gradeLabel } from './grades.js';
import { judge, bandOf, STRONG, MAYBE } from './match.js';
import { payFit } from './pay.js';
import { typeLabel, languageName } from './profile.js';
import { pool } from './sources.js';
import { fold, cleanTitle } from './text.js';
import { tr, uiLang } from '../i18n.js';

/** Goes up when the question to the AI changes: adverts are then read again. */
const VERSION = 1;
/** The most adverts in one request, in one search and on one day. Fewer where requests are scarce. */
export const PER_BATCH = 5;
export const PER_SEARCH = 24;
export const PER_DAY = 72;
const WORTH = 30;                  // below this an advert is not worth a request

/** The search as the AI gets to read it. Titles are those of adverts: nothing here names the user. */
export function searchInWords(p) {
  const land = countryOf(p.country);
  const line = (label, items) => { const v = items.filter(Boolean).join(', '); return v ? `${label}: ${v}` : ''; };
  return [
    line('Jobs', p.titles), line('Related names', p.also),
    line('Kind of job', p.types.map((t) => typeLabel(t, land.code))),
    line('Career level', p.levels.map(gradeLabel)),
    line('Place', [...p.places.map((x) => `${x.name} and up to ${x.km} km around`), p.anywhere ? `anywhere in ${land.name}` : '', p.remote ? 'remote jobs' : '']),
    line('Studies', [(EDUCATION.find((e) => e.id === p.education) || {}).label, p.course]),
    line('Languages', p.languages.map((l) => [languageName(l.code), l.level].filter(Boolean).join(' '))),
    p.years != null ? `Years of experience in these jobs: ${p.years}` : '',
    p.maxHours ? `At most ${p.maxHours} hours a week` : '',
    p.needsVisa ? 'Needs an employer who helps with a visa or work permit' : '',
    line('Does not have', p.lacks), line('Does not want', p.never.words),
  ].filter(Boolean).join('\n');
}

/** Stands for everything an answer rests on. An answer to another search does not count for this one. */
export const readKey = (p) => (p.reader ? hashText(JSON.stringify([VERSION, uiLang(), searchInWords(p), p.wishes])) : '');

const once = (titles, max) => { const seen = new Set(['']); return titles.map(cleanTitle).filter((t) => { const k = fold(t); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, max); };

/**
 * Titles of the jobs the user went for in a country, the latest first: applications and saved ads. What somebody does
 * says as much as a CV about what they want. Applications in other countries count only when there is nothing else.
 */
export function liked({ country, jobs }, max = 12) {
  const { market } = countryOf(country);
  const unnamed = fold(tr('Untitled application'));
  const apps = (only) => state.apps.filter((a) => (!only || a.country === market) && fold(a.title) !== unnamed).map((a) => ({ title: a.title, at: a.createdAt }));
  const here = [...apps(true), ...jobs.filter((j) => j.status === 'saved' && !j.appId).map((j) => ({ title: j.title, at: j.foundAt }))];
  return once((here.length ? here : apps(false)).sort((a, b) => String(b.at).localeCompare(String(a.at))).map((x) => x.title), max);
}

// ---------------------------------------------------------------------------------- the answer, checked

const WORK = ['same', 'close', 'far', 'unwanted'];
const say = (v, max) => {
  const s = String(v == null ? '' : v).replace(/[*_`#]+/g, '').replace(/\s+[–—]\s+/g, ', ').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : s.slice(0, s.lastIndexOf(' ', max - 1)) + ' …';
};
const wordsIn = (text) => [...String(text).matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ w: fold(m[0]), from: m.index, to: m.index + m[0].length }));

/** The longest piece of a quote that stands in the advert, as the advert writes it. '' when most of it is not there. */
export function quoteIn(quote, text, words = wordsIn(text)) {
  const q = wordsIn(quote).map((x) => x.w);
  let best = { n: 0, i: 0 };
  for (let i = 0; i < words.length; i++) {
    for (let k = 0; k < q.length - best.n; k++) {
      let n = 0;
      while (k + n < q.length && i + n < words.length && words[i + n].w === q[k + n]) n++;
      if (n > best.n) best = { n, i };
    }
  }
  if (!best.n || best.n < q.length * 0.7) return '';
  const piece = text.slice(words[best.i].from, words[best.i + best.n - 1].to).replace(/\s+/g, ' ');
  return piece.length <= 160 ? piece : piece.slice(0, piece.lastIndexOf(' ', 159)) + ' …';
}

// Things that models get wrong now and then, small ones often. They hold it against an advert that it does not say
// something, they hold working hours by day against somebody whose classes are at night, they take whoever looks after
// sales figures for a salesperson, and they miss that the search takes permanent jobs as well as internships.
const SILENT = /(?<!\p{L})omit|(?<!\p{L})(?:n[aã]o|sem|nem) (?:\p{L}+ ){0,3}(?:men[cç]|inform|divulg|especific|cita|indica|detalh|consta|deixa claro|descri|diz(?!\p{L})|traz|apresent|revel|fornec|esclarec|poss[ií]vel (?:confirm|saber|verific|avali))|(?:does|did|do|is|are)(?: not|n[’']t) (?:\p{L}+ )?(?:say|mention|state|name|specif|disclos|give|clear)|(?<!\p{L})(?:unclear|unspecified|no (?:mention|information|indication))/iu;
const EVENINGS = /(?:estud|faculdade|gradua|curs|aula|universidade|studi|study|class|school|college)[^.\n]{0,60}(?:[àa] noite|noturn|at night|evening|abend)|(?:[àa] noite|noturn\p{L}*|at night|evenings?|abends)[^.\n]{0,40}(?:estud|faculdade|aula|class|studi|study)|durante o dia|(?:during the|by) day|tags[uü]ber|hor[aá]rio comercial/iu;
const SALES = /(?<!\p{L})(?:vend|comercia|sales|sell|vertrieb|verk[aä]uf)/iu;
const KINDS = /^(?=.*(?:efetiv|(?<!\p{L})clt(?!\p{L})|permanent|full[- ]time))(?=.*(?:est[aá]gi|(?<!\p{L})intern(?:ship)?(?!\p{L})))/iu;
const HOURS = /hor[aá]rio|turno|per[ií]odo|expediente|jornada|aulas?(?!\p{L})|estud|faculdade|hours|schedule|shift|class|stud(?:y|ies)/iu;
const LATE = /noite|noturn|madrugada|escala|rotativ|\d\s*x\s*\d|turnos|night|evening|nacht|schicht|flex[ií]v|disponibilidade (?:total|de hor)/iu;

/** Whether the hours in a quote lie between early morning and evening classes: "08h00 às 17h39", "6 horas diárias (manhã)". */
function byDay(quote) {
  if (LATE.test(quote)) return false;
  const at = [...quote.matchAll(/(?<!\d)([01]?\d|2[0-4])\s*(?:h(?:rs?|oras?)?(?!\p{L})|:)\s*([0-5]\d)?/giu)].map((m) => +m[1] + (+m[2] || 0) / 60);
  if (at.length > 1) return at[0] >= 5 && at[0] < at[1] && at[1] <= 19;
  return at.length === 1 || /manh[aã]|tarde|comercial|morning|afternoon|vormittag|nachmittag/iu.test(quote);
}

// Sums are compared by pay.js: what is said about the pay counts only where it agrees with the numbers.
const TOO_LOW = /abaixo|inferior|menor|menos|below|less|lower|under|unter|weniger/i;
const MONEY = /bolsa|sal[aá]ri|remunera|(?<!\p{L})(?:vr|va)(?!\p{L})|vale[- ]|refei[cç]|r\$|€|(?<!\p{L})(?:pay|paid|pays|salary|stipend|allowance|wage)(?!\p{L})|gehalt|verg[uü]tung|verdien/iu;

/**
 * One raw answer about one advert as { work, is, pro, con }, or null when it cannot name a single sentence of it.
 * limits: how many limits the answer has listed; only what breaks one of them rules an advert out. wishes: the user's own words.
 */
export function checkReading(raw, job, { limits = 99, wishes = '' } = {}) {
  const said = String((raw && raw.work) || '').trim().toLowerCase();
  let work = WORK.find((x) => said.startsWith(x));
  if (!work) return null;
  const title = cleanTitle(job.title);
  const text = title + '\n' + job.text;
  const words = wordsIn(text);
  const evenings = EVENINGS.test(wishes);
  const apart = work === 'far' || work === 'unwanted';
  const pay = payFit(job, wishes, (job.verdict && job.verdict.kinds) || job.kinds || []);
  const tooLow = (x) => !!pay && TOO_LOW.test(x.text) && MONEY.test(x.text + ' ' + x.quote);
  const side = (list) => (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object')
    .map((x) => ({ text: say(x.text, 180), quote: quoteIn(x.quote, text, words), breaks: Number(x.breaks) || 0 })).filter((x) => x.text && x.quote);
  // A title alone shows what the work is, but no demand.
  const con = side(raw.against)
    .filter((x) => !SILENT.test(x.text) && !KINDS.test(x.text) && !(SALES.test(x.text) && countsSales(x.quote)) && (apart || !fold(title).includes(fold(x.quote))) && !(evenings && HOURS.test(x.text) && byDay(x.quote)))
    .filter((x) => !(pay && pay.fit === 'yes' && MONEY.test(x.text)) && (!tooLow(x) || pay.fit === 'no' || (pay.fit === 'open' && /\d/.test(x.quote))))
    .map(({ breaks, ...x }) => ({ ...x, blocks: tooLow(x) ? pay.fit === 'no' && !pay.soft : breaks > 0 && breaks <= limits })).slice(0, 3);
  const pro = side(raw.for).filter((x) => !(pay && pay.fit !== 'yes' && pay.fit !== 'other' && MONEY.test(x.text))).map(({ breaks, ...x }) => x).slice(0, 2);
  if (!con.length && !pro.length && !quoteIn(raw.task, text, words)) return null;
  if (work === 'unwanted' && !con.some((x) => x.blocks)) work = 'far';             // it cannot say which wish that goes against
  return { work, is: say(raw.is, 140), pro, con };
}

// ---------------------------------------------------------------------------------- the verdict with both in it

// The very work somebody is after is a strong match. A neighbouring field is a possible one, and a strong one only where
// the rules agree in everything else. What has little to do with it is neither.
const POINTS = { same: 88, close: 65, torn: 57, far: 38, unwanted: 20 };
// What the rules guess from single words, the AI has read in full. Facts such as the place and the hours stay.
const GUESSED = new Set(['title', 'skills', 'level', 'work']);
const against = (v) => v.reasons.some((r) => r.kind === 'bad');

/**
 * The verdict of the rules, and of the AI where it has read the advert for this very search: how close the work is and
 * what speaks against it then make the score, and the points of the rules move it by a few. A demand that the rules
 * know the user does not meet outranks both. Without a usable answer about an advert, the rules stand alone.
 */
export function verdictOf(job, profile, key = readKey(profile)) {
  const v = judge(job, profile);
  const r = job.reading;
  if (v.out || !key || !r || r.key !== key || !POINTS[r.work] || against(v)) return v;
  const blocked = r.con.some((x) => x.blocks);
  // The title is one the user named, and the AI calls the work something else without a word against it: neither is sure.
  const work = r.work === 'far' && !r.con.length && v.named ? 'torn' : r.work;
  const most = blocked || work === 'far' || work === 'unwanted' ? MAYBE - 1 : job.excerpt || work === 'torn' ? STRONG - 1 : 100;
  const score = Math.max(0, Math.min(most, Math.round(POINTS[work] - (blocked ? 40 : 0) - 6 * r.con.length + (v.score - 60) / 4)));
  // What rests on the same words is not said twice. Hours and pay often share a line, so the pay stays until the AI has spoken of it.
  const said = (x) => { const mine = fold(x.quote).replace(/^… | …$/g, ''); return [...r.pro, ...r.con].some((y) => (x.about !== 'pay' || MONEY.test(y.text)) && (fold(y.quote).includes(mine) || mine.includes(fold(y.quote)))); };
  const facts = v.reasons.filter((x) => !GUESSED.has(x.about) && !(x.quote && said(x)));
  return {
    ...v, score, band: bandOf(score), is: r.is, by: r.by,
    reasons: [...r.pro.map((x) => ({ kind: 'good', about: 'read', text: x.text, quote: x.quote })), ...r.con.map((x) => ({ kind: x.blocks ? 'bad' : 'warn', about: 'read', text: x.text, quote: x.quote })), ...facts],
  };
}

// ---------------------------------------------------------------------------------- asking

/** The adverts still to be read for a search, the best first. What the rules have ruled out needs no second look. */
export function unread(R, key = readKey(R.profile)) {
  return R.jobs.filter((j) => j.status === 'new' && !j.appId && !j.closed && !j.verdict.out && j.verdict.score >= WORTH && String(j.text || '').length >= 80
    && !(j.reading && j.reading.key === key && (j.reading.work || j.reading.tries > 1)) && !against(j.verdict)).sort((a, b) => b.verdict.score - a.verdict.score);
}

const MODES = { remote: 'remote', hybrid: 'hybrid', onsite: 'on site' };
const headOf = (j, country) => [
  cleanTitle(j.title), j.company, [...new Set([j.place, j.verdict.near])].filter(Boolean).join(', '), MODES[j.verdict.mode], (j.verdict.kinds || []).slice(0, 3).map((k) => typeLabel(k, country)).join(' or '), j.salary ? 'pay: ' + j.salary : '',
  j.excerpt ? 'only the beginning of the advert is known' : '',
].filter(Boolean).join(' | ');

/**
 * Has the AI engine read the best adverts of one country that it has not read for this search. Writes what it finds
 * into their entries and calls `save` after every request. Never throws; the line for the report is
 *   { by, n, strong, maybe, weak, left, full, error }   how many were read and what became of them; left: matches that
 *                                                 still wait; full: the limit of the day, when that is why they do
 *   { lack }                                      why no engine could be asked
 *   null                                          there was nothing to read
 */
export async function secondLook(R, { signal, spend, step, save = async () => {} }) {
  const p = R.profile;
  const key = readKey(p);
  const list = key ? unread(R, key) : [];
  if (!list.length) return null;
  const ready = await readiness();
  if (!ready.ok) return { lack: ready.reason };
  await learnModel();
  const cfg = activeConfig();
  const { tight } = budgetFor(cfg, learnedLimitFor(cfg), 'match');
  const home = /^(?:ollama|custom)$/.test(cfg.id);                              // a model on the user's own computer reads one request at a time
  const scarce = tight || home || /:free\b|^openrouter\/free$/.test(cfg.model) ? 2 : 1;
  const size = tight || home ? 3 : PER_BATCH;
  // Where the model is known to allow only a few requests a day, three out of four are left for applications.
  const today = Math.min(PER_DAY / scarce, cfg.perDay ? Math.max(1, Math.floor(cfg.perDay / 4)) * size : Infinity);
  const want = Math.min(list.length, PER_SEARCH / scarce);
  const n = spend('reader', want, today);
  const batches = [];
  for (let i = 0; i < n; i += size) batches.push(list.slice(i, Math.min(n, i + size)));
  const line = { by: cfg.p.name, n: 0, strong: 0, maybe: 0, weak: 0, left: 0, full: n < want ? today : 0, error: '' };
  const paint = (done) => step(tr`${line.by} is reading the best ads: ${done} of ${n}. The order may change when it is done.`);
  const wishes = { country: p.country, search: searchInWords(p), wishes: p.wishes, liked: liked(R), hidden: once(R.jobs.filter((j) => j.status === 'hidden').map((j) => j.title), 12) };
  let done = 0;
  let over = false;
  if (n) paint(0);
  await pool(batches, tight || home ? 1 : 2, async (jobs) => {
    if (over || signal.aborted) return;
    try {
      const answer = await matchAds(jobs.map((j) => ({ head: headOf(j, p.country), text: j.text })), { ...wishes, signal, onStatus: (m) => { if (m !== 'thinking') step(m); } });
      jobs.forEach((j, i) => {
        const r = checkReading(answer.ads.find((a) => a && Number(a.n) === i + 1), j, { limits: Array.isArray(answer.limits) ? answer.limits.length : 0, wishes: p.wishes });
        j.reading = { key, by: line.by, tries: ((j.reading && j.reading.key === key && j.reading.tries) || 0) + 1, ...(r || { work: '' }) };
        j.verdict = verdictOf(j, p, key);
        if (r) { line.n++; line[j.verdict.band]++; }
      });
      await save();
    } catch (e) {
      if (signal.aborted) return;
      line.error = String((e && e.message) || e);
      over = !!e && (FIX_IN_SETTINGS.test(e.kind) || e.kind === 'lost');         // the next request would end the same way
    }
    done += jobs.length;
    paint(done);
  });
  line.left = unread(R, key).filter((j) => j.verdict.band !== 'weak').length;
  return line;
}
