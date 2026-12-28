// The Radar at work: asks the sources, keeps the adverts that fit the search profile, and remembers what the user did
// with them. Every country has a search and a list of its own: Germany's results live in radar-jobs.json in the data
// folder, Brazil's in radar-jobs-br.json. A search runs when the user asks for one, and by itself every few hours while
// JobMech is open.
import { store as disk } from '../host.js';
import { isoDate, addDays, sleep } from '../util.js';
import { FILE, loadSearches, saveSearches, defaultProfile, normalizeProfile, missing, keyInfo, removeKey, clearSetup } from './profile.js';
import { CODES, countryOf } from './countries.js';
import { judge, OUT_TEXT, RULES, ageDays } from './match.js';
import { verdictOf, readKey, secondLook } from './reader.js';
import { fold, cleanTitle, htmlToText, namesDemands } from './text.js';
import { sameJob } from './twins.js';
import { findTown, townLabel } from './places.js';
import { READ, SOURCES, details, geocode, pool, mended, jsearchQuestions } from './sources.js';
import { tr, uiLang } from '../i18n.js';

const jobsFile = (country) => (country === 'de' ? 'radar-jobs.json' : `radar-jobs-${country}.json`);
export const EVERY_HOURS = 3;
const FIRST_DAYS = 14;
const OPEN_DAYS = { gupy: 30 };  // lists only what is still open, so the first search can look back further
const MAX_DETAILS = 120;
const MAX_DETAILS_ANYWHERE = 300;  // a whole country has more worth reading
const MAX_TEXT = 9000;
const MAX_MATCHES = 400;
const KEEP_DAYS = 30;           // an advert nobody saved leaves the list after this
const OLD_DAYS = { companies: 90 };   // a career page only lists what is still open, so an older date matters less there
const UNCHECKED_DAYS = 14;      // sources that cannot be asked whether an advert is still online: sooner

/** One country's search: { country, profile, jobs, seen, queue }. */
const all = Object.fromEntries(CODES.map((country) => [country, { country, profile: null, jobs: [], seen: {}, queue: [] }]));

/** `profile`, `jobs`, `seen` and `queue` are those of the country on the screen; `all` holds every country. */
export const radar = {
  ready: false, country: 'de', usage: {}, running: null, progress: null, all,
  get profile() { return all[this.country].profile; }, set profile(v) { all[this.country].profile = v; },
  get jobs() { return all[this.country].jobs; }, set jobs(v) { all[this.country].jobs = v; },
  get seen() { return all[this.country].seen; }, set seen(v) { all[this.country].seen = v; },
  get queue() { return all[this.country].queue; }, set queue(v) { all[this.country].queue = v; },
};
const here = () => all[radar.country];
/** The countries whose Radar is switched on. */
export const active = () => CODES.filter((c) => all[c].profile && all[c].profile.on);

const subs = new Set();
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const emit = (what) => { for (const fn of [...subs]) { try { fn(what); } catch (e) { console.error(e); } } };

const now = () => new Date().toISOString();
const daysSince = (iso, t = Date.now()) => ageDays(iso, t) ?? Infinity;

// ---------------------------------------------------------------------------------- memory

export async function load() {
  const file = await loadSearches();
  radar.country = file.country;
  radar.usage = file.usage;
  await Promise.all(CODES.map(async (country) => {
    const R = all[country];
    R.profile = file.searches[country];
    const f = await disk.readJson(jobsFile(country), null);
    R.jobs = f && Array.isArray(f.jobs) ? f.jobs.filter((j) => j && j.id && j.title && j.verdict) : [];
    R.seen = f && f.seen && typeof f.seen === 'object' ? f.seen : {};
    R.queue = f && Array.isArray(f.queue) ? f.queue.filter((j) => j && j.id && j.detail) : [];
    if (f && f.rules !== RULES) { forget(R); R.jobs = joined(R.jobs.map((j) => mended(j, country)), country); }
    if (R.jobs.length && ((f.lang || 'en') !== uiLang() || f.rules !== RULES)) rejudge(R);        // the reasons are sentences: write them in today's language, by today's rules
  }));
  radar.ready = true;
  emit('jobs');
}

/** What was left out gets another chance: the next search asks for everything again. */
function forget(R) { R.profile.run.last = ''; R.profile.run.ok = {}; R.profile.run.since = now(); R.seen = {}; R.queue = []; }

const saveJobs = (R = here()) => disk.writeJson(jobsFile(R.country), { v: 1, lang: uiLang(), rules: RULES, jobs: R.jobs, seen: R.seen, queue: R.queue });
export async function saveRun() { await saveSearches({ country: radar.country, usage: radar.usage, searches: Object.fromEntries(CODES.map((c) => [c, all[c].profile])) }); }

/** Shows the Radar of another country. */
export async function switchCountry(country) {
  if (!all[country] || country === radar.country) return;
  radar.country = country;
  await saveRun();
  emit('country');
}

/** What a first search in a new country can take over from one that is already set up: everything about the person. */
export function starter(country) {
  const from = active().map((c) => all[c].profile)[0];
  if (!from) return normalizeProfile(all[country].profile);
  const { languages, skills, lacks, years, levels, reader } = from;
  return normalizeProfile({ ...defaultProfile(country), languages, skills, lacks, years, levels, reader, sources: { adzunaId: from.sources.adzunaId } });
}

const criteria = (p) => JSON.stringify([p.titles, p.also, p.levels, p.types, p.places.map((x) => [x.name, x.km]), p.anywhere, p.remote, p.languages, p.skills, p.lacks, p.years, p.maxHours, p.needsVisa, p.education, p.course, p.pcd, p.never, p.sources, p.follow]);

/**
 * Stores a changed search profile. Places get their coordinates, everything already found is judged again, and what had
 * been left out gets another chance in the next search. Throws with a readable message when a place is unknown.
 */
export async function updateProfile(next) {
  const R = all[countryOf(next.country).code];
  const p = normalizeProfile({ ...next, run: R.profile.run });
  for (const w of p.places) {
    if (Number.isFinite(w.lat)) continue;
    const known = findTown(w.name, p.country);
    const t = known || (p.country === 'de' ? await geocode(w.name).catch(() => null) : null);
    if (!t) throw new Error(tr`JobMech does not know the place "${w.name}". ${countryOf(p.country).ui.unknown}`);
    const [a, b] = known ? [fold(w.name), fold(known.name)] : ['', ''];
    // shows which town of that name it is, and gives job boards the name they know: "Munique" is München
    if (known && (known.state || (!/\d/.test(a) && !a.includes(b) && !b.includes(a)))) w.name = townLabel(known, p.country);
    w.lat = t.lat; w.lon = t.lon;
  }
  await halt(R.country);
  p.run = R.profile.run;
  const changed = !R.profile.run.last || criteria(p) !== criteria(R.profile);
  const reread = readKey(p) !== readKey(R.profile);                 // the user's own words count for the AI alone
  R.profile = p;
  if (changed) forget(R);
  for (const c of CODES) all[c].profile.sources.adzunaId = p.sources.adzunaId;      // one account for all countries
  if (changed || reread) rejudge(R);
  await saveRun();
  await saveJobs(R);
  await clearSetup(R.country).catch(() => {});                     // what was kept of it on the set-up screens is in it now
  emit('jobs');
  return changed;
}

/** Stops the search of a country, if one is running, and waits until it has ended. */
async function halt(country) {
  if (!radar.running || radar.running.country !== country) return;
  const { promise } = radar.running;
  stopSearch();
  await promise.catch(() => {});
}

function rejudge(R) {
  const key = readKey(R.profile);
  R.jobs = R.jobs.map((j) => ({ ...j, verdict: verdictOf(j, R.profile, key) })).filter((j) => !j.verdict.out || kept(j) || j.status === 'hidden');
}

const kept = (j) => j.status === 'saved' || !!j.appId;

// ---------------------------------------------------------------------------------- what the user does

// The country on the screen comes first: an employer's ad can be in the lists of two.
const owner = (id) => [here(), ...Object.values(all)].find((R) => R.jobs.some((j) => j.id === id)) || null;
export const getJob = (id) => { const R = owner(id); return R ? R.jobs.find((j) => j.id === id) : null; };

export async function setStatus(id, status) {
  const j = getJob(id);
  if (!j) return;
  j.status = status;
  await saveJobs(owner(id));
  emit('jobs');
}

/** Applications can be deleted elsewhere: their adverts then count as saved again. */
export async function syncApps(ids) {
  for (const R of Object.values(all)) {
    const gone = R.jobs.filter((j) => j.appId && !ids.has(j.appId));
    if (!gone.length) continue;
    for (const j of gone) { j.appId = ''; if (j.status === 'new') j.status = 'saved'; }
    await saveJobs(R);
  }
}

/** Remembers which application was made from an advert. */
export async function linkApp(id, appId) {
  const j = getJob(id);
  if (!j) return;
  j.appId = appId;
  await saveJobs(owner(id));
  emit('jobs');
}

/** The advert an application was made from, or ''. */
export const jobOf = (appId) => { for (const R of Object.values(all)) { const j = R.jobs.find((x) => x.appId === appId); if (j) return j.id; } return ''; };

export async function hideCompany(name) {
  const p = radar.profile;
  if (!p.never.companies.some((c) => fold(c) === fold(name))) p.never.companies.push(name);
  radar.jobs = radar.jobs.filter((j) => kept(j) || fold(j.company) !== fold(name));
  await saveRun();
  await saveJobs();
  emit('jobs');
}

/** Adverts for one of the lists on the screen, best first. */
export function listJobs(which, R = here()) {
  const by = (a, b) => b.verdict.score - a.verdict.score || String(b.posted).localeCompare(String(a.posted));
  if (which === 'saved') return R.jobs.filter((j) => kept(j) && j.status !== 'hidden').sort(by);
  if (which === 'hidden') return R.jobs.filter((j) => j.status === 'hidden').sort(by);
  const open = R.jobs.filter((j) => j.status === 'new' && !j.appId && !j.verdict.out);
  return open.filter((j) => (which === 'weak' ? j.verdict.band === 'weak' : j.verdict.band !== 'weak')).sort(by);
}

/** Matches the user has not looked at yet, in one country or in all. */
export function unseen(country = '') {
  if (!radar.ready) return 0;
  return active().filter((c) => !country || c === country).reduce((n, c) => {
    const { visited } = all[c].profile.run;
    return n + listJobs('open', all[c]).filter((j) => !visited || j.foundAt > visited).length;
  }, 0);
}

export async function markVisited() {
  if (!radar.profile.on) return;
  radar.profile.run.visited = now();
  await saveRun();
  emit('visited');
}

/** The advert as text for a new application. */
export const postingText = (j) => `${[cleanTitle(j.title), j.company, j.place].filter(Boolean).join('\n')}\n\n${j.text}`.trim();

// ---------------------------------------------------------------------------------- searching

/** How many countries ask a source: they share the requests of one plan. */
export const sharing = (id) => Math.max(1, active().filter((c) => all[c].profile.sources[id]).length);

/** Which sources a search will use: { id, on, reason }. */
export async function activeSources(p = radar.profile) {
  const out = [];
  for (const id of countryOf(p.country).sources) {
    if (!p.sources[id]) { out.push({ id, on: false, reason: 'off' }); continue; }
    const keyOk = !SOURCES[id].key || ((await keyInfo(id)).exists && (id !== 'adzuna' || !!p.sources.adzunaId));
    out.push({ id, on: keyOk, reason: keyOk ? '' : 'key' });
  }
  return out;
}

function meter() {
  const today = isoDate();
  const { usage } = radar;
  for (const id of ['adzuna', 'jsearch', 'reader']) {
    usage[id] = Object.fromEntries(Object.entries(usage[id] || {}).filter(([d]) => d <= today && d > addDays(today, -31)));      // nobody knows on which day the month of a plan begins
  }
  const month = (id) => Object.values(usage[id]).reduce((a, b) => a + b, 0);
  return {
    /** The requests of the last month, without those of today. */
    before: (id) => month(id) - (usage[id][today] || 0),
    /** Books up to `want` requests against a daily and a monthly limit, such as that of a free plan, and returns how many are left to use. */
    spend(id, want, perDay, perMonth = Infinity) {
      const used = usage[id][today] || 0;
      const n = Math.max(0, Math.min(want, perDay - used, perMonth - month(id)));
      usage[id][today] = used + n;
      return n;
    },
    turn(id, add = 0) { usage[id + 'Turn'] = ((usage[id + 'Turn'] || 0) + add) % 1000; return usage[id + 'Turn']; },
  };
}

/** The same job from two sources becomes one entry; the one that tells more of the advert wins. */
function merge(list, job, country) {
  const twin = list.find((x) => sameJob(x, job, country) && !(x.appId && job.appId));      // two applications stay two
  if (!twin) { list.push(job); return true; }
  const ids = [...new Set([...(twin.ids || []), job.id, ...(job.ids || [])])].filter((id) => id !== twin.id);
  const links = (own, others) => others.reduce((out, m) => (m.source === own || out.some((o) => o.source === m.source) ? out : [...out, m]), []);
  const theirs = [...(twin.more || []), { source: twin.source, url: twin.url }, ...(job.more || []), { source: job.source, url: job.url }];
  const long = (j) => String(j.text || '').length;
  if (twin.excerpt && (!job.excerpt || (namesDemands(job.text) && !namesDemands(twin.text)))) {
    const { id, foundAt, status, appId, salary, until } = twin;
    for (const k of Object.keys(twin)) delete twin[k];                 // nothing of the excerpt stays, neither its limits nor what the AI made of it
    Object.assign(twin, { ...job, id, foundAt, status, appId: appId || job.appId || '', salary: job.salary || salary, until: job.until || until, ids, more: links(job.source, theirs) });
  } else {
    twin.ids = ids;
    if (twin.excerpt && job.excerpt && long(job) > 1.5 * long(twin)) { twin.text = job.text; delete twin.reading; }
    if (!(twin.kinds || []).length) twin.kinds = job.kinds;
    if (!twin.mode && !twin.remote) { twin.mode = job.mode; twin.remote = job.remote; }
    twin.appId = twin.appId || job.appId || '';
    twin.salary = twin.salary || job.salary;
    twin.until = twin.until || job.until;
    twin.more = links(twin.source, theirs);
  }
  return false;
}

/** The list with every job on it once: what the user saved or hid outranks a copy they have not touched. */
function joined(jobs, country) {
  const weight = (j) => (j.appId ? 3 : j.status === 'saved' ? 2 : j.status === 'hidden' ? 1 : 0);
  const out = [];
  for (const j of [...jobs].sort((a, b) => weight(b) - weight(a))) merge(out, { ...j }, country);
  const at = new Map(jobs.map((j, i) => [j.id, i]));
  return out.sort((a, b) => at.get(a.id) - at.get(b.id));
}

/**
 * One search over all sources of a country. Returns the report that the screen shows; a source that fails is named
 * there and does not stop the others. Only one search runs at a time: a second call joins the first, and one for
 * another country waits for it.
 */
export function search({ country = radar.country, ...opts } = {}) {
  if (radar.running) return radar.running.country === country ? radar.running.promise : radar.running.promise.catch(() => {}).then(() => search({ country, ...opts }));
  const ctrl = new AbortController();
  const promise = run(ctrl.signal, all[country], opts)
    .catch(async (e) => { await saveRun().catch(() => {}); throw e; })          // requests already made still count against a free plan
    .finally(() => { radar.running = null; radar.progress = null; emit('search'); });
  radar.running = { ctrl, promise, country };
  emit('search');
  return promise;
}
/** Stops a running search. Resolves when it has stopped. */
export const stopSearch = async () => {
  if (!radar.running) return;
  const { ctrl, promise } = radar.running;
  ctrl.abort();
  await promise.catch(() => {});
};

async function run(signal, R, { boards } = {}) {
  const p = R.profile;
  const lack = missing(p);
  if (lack) throw new Error(lack);
  const started = now();
  // Each source is asked for everything since it last answered, so a day without internet leaves no gap.
  const daysFor = (id) => { const most = OPEN_DAYS[id] || FIRST_DAYS; return p.run.ok[id] ? Math.min(most, Math.ceil(daysSince(p.run.ok[id])) + 1) : most; };
  const { spend, turn, before } = meter();
  const report = { at: started, added: 0, sources: [], left: {}, unread: 0, closed: 0 };
  const step = (text) => { radar.progress = text; emit('progress'); };
  const sources = (await activeSources(p)).filter((s) => s.on);
  if (!sources.length) throw new Error(tr('Switch on at least one source first.'));

  // 1. ask every source
  const parts = {};
  const paint = () => step(tr`Searching: ${sources.map((s) => `${SOURCES[s.id].name}${parts[s.id] ? ' ' + parts[s.id] : ''}`).join(', ')}`);
  paint();
  const known = new Set(R.jobs.flatMap((j) => [j.id, ...(j.ids || [])]));
  const turns = [];                   // the questions that JSearch has answered
  const raw = [...R.queue];           // what the last search had no time to read
  const present = [];
  await Promise.all(sources.map(async ({ id }) => {
    const line = { id, found: 0, kept: 0, error: '', note: '' };
    report.sources.push(line);
    try {
      const r = await READ[id]({ profile: p, days: daysFor(id), signal, spend, turn, before, share: sharing(id), answered: (q) => turns.push(q), boards, onProgress: (a, b) => { parts[id] = `${a}/${b}`; paint(); } });
      line.found = r.jobs.length;
      line.note = r.note || '';
      line.ok = !r.partial;
      raw.push(...r.jobs);
      present.push(...(r.present || []));
      parts[id] = 'done';
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      line.error = String((e && e.message) || e);
      const found = (e && e.jobs) || [];               // what arrived before it failed still counts
      line.found = found.length;
      raw.push(...found);
      parts[id] = 'failed';
    }
    paint();
  }));

  // 2. drop what cannot fit, before reading any full advert
  const leave = (job, why) => { report.left[why] = (report.left[why] || 0) + 1; R.seen[job.id] = started.slice(0, 10); };
  let list = [];
  let n = 0;
  for (const job of raw) {
    if (++n % 40 === 0) await sleep(0);          // hundreds of full adverts take a moment: the window stays usable
    if (known.has(job.id) || R.seen[job.id]) continue;
    known.add(job.id);
    if (daysSince(job.posted) !== Infinity && daysSince(job.posted) > (OLD_DAYS[job.source] || KEEP_DAYS)) { leave(job, 'old'); continue; }
    const v = judge(job, p);
    if (v.out) { leave(job, v.out); continue; }
    list.push({ job, pre: v.score, v: job.text ? v : null });
  }
  list.sort((a, b) => b.pre - a.pre);

  // 3. read the full text of the best ones
  const unread = (j) => !!j.detail && !j.text && !j.html;
  const later = list.filter((x) => unread(x.job)).slice(p.anywhere ? MAX_DETAILS_ANYWHERE : MAX_DETAILS);
  report.unread = later.length;
  const waiting = new Set(later);
  list = list.filter((x) => !waiting.has(x));
  let read = 0;
  const total = list.filter((x) => unread(x.job)).length;
  await pool(list, 4, async ({ job }) => {
    if (!unread(job)) { job.text = job.text || htmlToText(job.html); return; }
    try {
      const d = await details(job, signal);
      if (d.gone) job.gone = true;
      else {
        job.text = d.text;
        job.excerpt = !!d.excerpt;
        job.agency = job.agency || !!d.agency;
        if (d.url) job.url = d.url;
      }
    } catch (e) { if (e && e.name === 'AbortError') throw e; job.excerpt = true; job.missed = true; }
    step(tr`Reading ads: ${++read} of ${total}`);
  });
  R.queue = later.slice(0, 1000).map((x) => x.job);          // not before: a search that is stopped while it reads keeps the old queue

  // 4. judge and keep; of a job found twice, the entry whose source can later be asked whether it is still online
  const rank = ['companies', 'gupy', 'ba', 'jsearch', 'arbeitnow', 'adzuna'];
  list.sort((a, b) => rank.indexOf(a.job.source) - rank.indexOf(b.job.source));
  for (const { job, v: before } of list) {
    if (++n % 40 === 0) await sleep(0);
    const v = job.gone ? { out: 'closed' } : before || judge(job, p);
    if (v.out) { leave(job, v.out); continue; }
    const { html, gone, ...rest } = job;
    const entry = { ...rest, title: cleanTitle(job.title), text: String(job.text || '').slice(0, MAX_TEXT), foundAt: started, checkedAt: started, status: 'new', appId: '', closed: false, more: [], ids: [], verdict: v };
    if (!merge(R.jobs, entry, R.country)) { const twin = R.jobs.find((x) => x.id === job.id || (x.ids || []).includes(job.id)); if (twin) twin.verdict = verdictOf(twin, p); }
  }

  // 5. adverts that went offline leave the list; a saved one stays and says so
  step(tr('Checking which ads are still online'));
  for (const j of R.jobs) for (const b of present) if (b.prefix.length > 4 && j.id.startsWith(b.prefix)) { j.checkedAt = started; j.closed = !b.ids.has(j.id); }
  const blank = (j) => !!j.missed && j.foundAt !== started;            // its text could not be read when it was found
  const stale = R.jobs.filter((j) => j.detail && !j.closed && j.status !== 'hidden' && (blank(j) || daysSince(j.checkedAt) > 1)).sort((a, b) => blank(b) - blank(a) || (a.verdict.band === 'weak') - (b.verdict.band === 'weak') || a.checkedAt.localeCompare(b.checkedAt)).slice(0, 25);
  await pool(stale, 3, async (j) => {
    try {
      const d = await details(j, signal);
      j.closed = !!d.gone; j.checkedAt = started;
      if (j.missed && d.text) { delete j.missed; j.text = d.text.slice(0, MAX_TEXT); j.excerpt = !!d.excerpt; j.agency = j.agency || !!d.agency; j.verdict = verdictOf(j, p); }
    } catch (e) { if (e && e.name === 'AbortError') throw e; }
  });
  for (const j of R.jobs) if (j.until && Date.parse(j.until) < Date.now()) j.closed = true;
  for (const j of R.jobs) if (j.verdict.out && !kept(j) && j.status !== 'hidden') leave(j, j.verdict.out);
  R.jobs = R.jobs.filter((j) => !j.verdict.out || kept(j) || j.status === 'hidden');
  report.closed = R.jobs.filter((j) => j.closed && !kept(j)).length;
  const over = tidy(R);
  if (over) report.left.full = over;
  for (const s of report.sources) if (s.ok) p.run.ok[s.id] = started;
  if (turns.length) {                 // not before: the ads of a search that is stopped are asked for again
    const asked = { ...p.run.asked, ...Object.fromEntries(turns.map((q) => [q, started])) };
    p.run.asked = Object.fromEntries(jsearchQuestions(p).filter((q) => asked[q.text]).map((q) => [q.text, asked[q.text]]));
  }
  p.run.last = started;
  p.run.report = report;
  const show = async () => {
    const fresh = R.jobs.filter((j) => j.foundAt === started && j.verdict.band !== 'weak');
    report.added = fresh.length;
    for (const s of report.sources) s.kept = fresh.filter((j) => j.source === s.id).length;
    await saveJobs(R);
    await saveRun();
    emit('jobs');
  };
  await show();

  // 6. the user's AI engine reads the best ones. The list is on the screen by now; it changes once more, when all is read.
  report.reader = await secondLook(R, { signal, spend, step, save: () => saveJobs(R) });
  if (report.reader) await show();
  return report;
}

const checkable = (j) => !!j.detail || j.source === 'companies';

/** Takes old and surplus adverts off the list. Returns how many matches had no room on it. */
function tidy(R) {
  R.jobs = R.jobs.filter((j) => {
    if (kept(j)) return true;
    if (j.closed) return false;
    const age = daysSince(j.foundAt);
    return age <= (checkable(j) || j.status === 'hidden' ? KEEP_DAYS : UNCHECKED_DAYS);
  });
  // the weakest go first when the list grows too long
  const weak = R.jobs.filter((j) => !kept(j) && j.status === 'new' && j.verdict.band === 'weak').sort((a, b) => b.foundAt.localeCompare(a.foundAt) || b.verdict.score - a.verdict.score).slice(100);
  const rest = R.jobs.filter((j) => !kept(j) && j.status === 'new' && j.verdict.band !== 'weak').sort((a, b) => b.verdict.score - a.verdict.score).slice(MAX_MATCHES);
  const drop = new Set([...weak, ...rest]);
  for (const j of drop) R.seen[j.id] = now().slice(0, 10);          // otherwise the next search would find them again
  R.jobs = R.jobs.filter((j) => !drop.has(j));
  R.seen = Object.fromEntries(Object.entries(R.seen).filter(([, d]) => daysSince(d) <= 60));
  return rest.length;
}

/** Forgets a country's search and its results; with the last one also the keys of the job sources. */
export async function remove(country = radar.country) {
  await halt(country);
  await disk.remove(jobsFile(country)).catch(() => {});
  await clearSetup(country).catch(() => {});
  Object.assign(all[country], { profile: defaultProfile(country), jobs: [], seen: {}, queue: [] });
  if (active().length) { radar.country = active()[0]; await saveRun(); }
  else await Promise.all([...CODES.map(clearSetup), disk.remove(FILE), removeKey('adzuna'), removeKey('jsearch')].map((x) => x.catch(() => {})));
  await load();
}

/** A saved advert from a source that cannot be asked again, found long ago. */
export const maybeClosed = (j) => !j.closed && !checkable(j) && daysSince(j.foundAt) > UNCHECKED_DAYS;
export const leftText = (left) => Object.entries(left || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${OUT_TEXT[k] || k}`);

// ---------------------------------------------------------------------------------- by itself, while JobMech is open

export function due(p = radar.profile) {
  if (!p || !p.on || !p.auto || missing(p)) return false;
  const r = p.run.report;
  const offline = !!r && r.sources.length > 0 && r.sources.every((s) => s.error);
  return daysSince(p.run.last) * 24 >= (offline ? 0.25 : EVERY_HOURS);
}

/** What the latest search of a country has brought, best first. */
export const freshJobs = (country) => { const R = all[country]; const r = R.profile.run.report; return r ? listJobs('open', R).filter((j) => j.foundAt === r.at) : []; };

let timer = null;
/** onFound(country, jobs) is called after a search that ran by itself. */
export function startAuto(onFound = () => {}) {
  if (timer) return;
  const tick = () => {
    if (radar.running) return;
    for (const country of CODES) if (due(all[country].profile)) search({ country }).then(() => onFound(country, freshJobs(country))).catch(() => {});
  };
  setTimeout(tick, 15000);
  timer = setInterval(tick, 5 * 60000);
}
