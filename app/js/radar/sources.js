// Where the jobs come from. Only sources that offer their adverts to other programs: in Germany the Federal Employment
// Agency and the Arbeitnow job board, in Brazil Gupy's server for candidates, and in both the public feeds of employers'
// own career pages and, with a key of the user's own, Adzuna and JSearch. What a source is told is what the search
// needs: job names, place, distance, kind of job, and for internships in Brazil the course. Nothing else about the person.
//
// Every source returns { jobs, note, partial }: `partial` when a part of its questions stayed without an answer, so that the
// next search asks for the same days again. The adverts have one shape:
//   { id, source, title, company, place, points, remote, mode, kinds, jobs, agency, url, posted, until, salary, text, excerpt, detail }
//   mode: "remote", "hybrid" or "onsite" where the source says so. The text of an ad can prove it wrong, see match.js.
//   detail: how to fetch the advert by itself: for its full text, if the list had none, and to see whether it is still online
import { http } from '../host.js';
import { sleep } from '../util.js';
import { fold, htmlToText, unglue, namesDemands } from './text.js';
import { boardPay } from './pay.js';
import { readPlace, findTown, townsWithin, stateCode } from './places.js';
import { countryOf } from './countries.js';
import { KEYS, searchTerms } from './profile.js';
import { fieldOf, titleWords } from './match.js';
import { BOARDS, boardFromUrl, companyName } from './companies.js';
import { tr } from '../i18n.js';

/** Base addresses, in one place so that the tests can point them at the stand-in server. */
export const ENDPOINTS = {
  ba: 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service',
  arbeitnow: 'https://www.arbeitnow.com/api/job-board-api',
  gupy: 'https://candidates.mcp.api.gupy.io/mcp',
  adzuna: 'https://api.adzuna.com/v1/api/jobs/{country}/search',
  jsearch: 'https://jsearch.p.rapidapi.com/search-v2',
  greenhouse: 'https://boards-api.greenhouse.io/v1/boards',
  lever: 'https://api.lever.co/v0/postings',
  ashby: 'https://api.ashbyhq.com/posting-api/job-board',
  smartrecruiters: 'https://api.smartrecruiters.com/v1/companies',
  recruitee: 'https://{slug}.recruitee.com/api/offers/',
  personio: 'https://{slug}.jobs.personio.de/xml',
};

export const SOURCES = {
  ba: { name: 'Arbeitsagentur', about: tr('The Federal Employment Agency, the largest job board in Germany. All professions.') },
  arbeitnow: { name: 'Arbeitnow', about: tr('A free job board, with many ads in English.') },
  gupy: { name: 'Gupy', about: tr('The recruiting platform of thousands of employers in Brazil, through its own free server for candidates. All professions.') },
  companies: { name: tr('Company sites'), about: tr('The career pages of {n} employers, mostly tech, plus the ones you follow.') },
  adzuna: { name: 'Adzuna', about: tr('Collects ads from many other job boards. Needs a free key.'), key: true, signup: 'https://developer.adzuna.com/signup' },
  jsearch: { name: 'JSearch', about: tr('Google for Jobs through RapidAPI. The free plan covers about six searches a day.'), key: true, signup: 'https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch' },
};

/** What a source is, in one sentence, for one country. */
export const aboutSource = (id, country) => SOURCES[id].about.replace('{n}', (BOARDS[country] || []).length);

const GAPS = tr('Some questions stayed without an answer. The next search asks them again.');
/** Names that no question has room for, with many places and many names. */
const noRoom = (names, asked) => { const out = names.filter((t) => !asked.includes(t)); return out.length ? tr`No room for ${out.join(', ')}: fewer places or other names help.` : ''; };
const notes = (...list) => list.filter(Boolean).join(' ');
const TOO_MANY = tr('More ads than the Radar reads at once: it took the newest.');

export class SourceError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'SourceError'; this.status = status; }
}

/** Runs one request after another. When one fails, the ads that were already found travel with the error. */
async function keeping(found, fn) {
  try { return await fn(); } catch (e) { if (e && e.name !== 'AbortError') e.jobs = found(); throw e; }
}

const enc = encodeURIComponent;
const query = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${v === '{{secret}}' ? v : enc(v)}`).join('&');
const iso = (v) => { if (v == null || v === '') return ''; const t = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
const web = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');

// A site that stumbles for a moment is asked once more. Not a site that is really down: after a few of these within a
// minute the rest of the search goes on without them, or a dead source would hold up everything.
const stumbles = new Map();
export const RETRY = { ms: 1500, perMinute: 3 };

async function get(url, options = {}) {
  const { name, signal } = options;
  try { return await getOnce(url, options); } catch (e) {
    const passing = e instanceof SourceError && (e.status >= 500 || e.lost || (e.status === 429 && e.wait > 0 && e.wait <= 10));
    const recent = (stumbles.get(name) || []).filter((t) => Date.now() - t < 60000);
    if (!passing || recent.length >= RETRY.perMinute) throw e;
    stumbles.set(name, [...recent, Date.now()]);
    await sleep(Math.max(RETRY.ms, (e.wait || 0) * 1000));
    if (signal && signal.aborted) throw e;
    return getOnce(url, options);
  }
}

async function getOnce(url, { method = 'GET', body, headers = {}, secret = '', signal, name, raw = false, gone = false } = {}) {
  let r;
  try { r = await http({ url, method, body, headers: { Accept: raw ? '*/*' : 'application/json', ...headers }, secret, signal, timeoutMs: 25000 }); } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    // the host words these for AI engines
    if (/too long|timeout/i.test(e.raw || e.message)) throw new SourceError(tr`${name} took too long to answer.`);
    if (/api key/i.test(e.raw || e.message)) throw new SourceError(tr`The key for ${name} is missing or was saved for another address.`);
    throw Object.assign(new SourceError(tr`${name} could not be reached. Check your internet connection.`), { lost: true });
  }
  if (r.status === 200) {
    if (raw) return r.body;
    try { return JSON.parse(r.body); } catch { throw new SourceError(tr`${name} sent an answer that JobMech could not read.`); }
  }
  if (gone && (r.status === 404 || r.status === 410)) return null;
  if (r.status === 401 || r.status === 403) throw new SourceError(secret ? tr`${name} did not accept the key.` : tr`${name} refused the request. Try again later.`, r.status);
  if (r.status === 429) throw Object.assign(new SourceError(tr`${name} wants a pause: too many requests. Try again later.`, 429), { wait: +((r.headers || {})['retry-after']) || 0 });
  throw new SourceError(tr`${name} answered with error ${r.status}.`, r.status);
}

/** Runs `fn` over the items, a few at a time. */
export async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

const modeFrom = (v) => ({ remote: 'remote', hybrid: 'hybrid', onsite: 'onsite' })[String(v || '').toLowerCase().replace(/[^a-z]/g, '')] || '';
const has = (p, ...ids) => ids.some((id) => p.types.includes(id));
const place = (...parts) => [...new Set(parts.map((x) => String(x || '').trim()).filter(Boolean))].join(', ');

// ---------------------------------------------------------------------------------- Bundesagentur für Arbeit

const BA_HEADERS = { 'X-API-Key': 'jobboerse-jobsuche' };   // the public key of the agency's own app

/** The searches for one profile. The agency files working students, interns and trainees under one heading (34). */
export function baQueries(p) {
  const places = p.places.map((x) => ({ wo: x.name, umkreis: x.km || 0 }));
  if (p.anywhere || !places.length) places.push({});                 // no place means all of Germany
  const kinds = [];
  if (!p.types.length || has(p, 'full', 'part', 'mini')) {
    kinds.push(p.types.length && !has(p, 'full') ? { arbeitszeit: [has(p, 'part') ? 'tz' : '', has(p, 'mini') ? 'mj' : ''].filter(Boolean).join(';') } : {});
  }
  if (has(p, 'student', 'intern', 'trainee')) kinds.push({ angebotsart: 34 });
  if (has(p, 'apprentice')) kinds.push({ angebotsart: 4 });
  const out = [];
  for (const was of searchTerms(p)) for (const w of places) for (const k of kinds) out.push({ was, ...w, ...k });
  return out.slice(0, 40);                                         // where that is too much, the last names stay out, not a whole place
}

const BA_KINDS = { AUSBILDUNG: ['apprentice'], PRAKTIKUM_TRAINEE: ['student', 'intern', 'trainee'] };
const plz = (a) => [a.plz, a.ort].filter(Boolean).join(' ');

export function readBa(x) {
  const locs = (x.stellenlokationen || []).filter((l) => l && l.adresse);
  const kinds = [...(BA_KINDS[x.stellenangebotsart] || [])];
  if (!kinds.length) {
    if (x.arbeitszeitVollzeit) kinds.push('full');
    if (Object.entries(x).some(([k, v]) => v === true && k.startsWith('arbeitszeitTeilzeit'))) kinds.push('part');
    if (x.istGeringfuegigeBeschaeftigung) kinds.push('mini');
  }
  return {
    id: 'ba-' + x.referenznummer, source: 'ba', title: x.stellenangebotsTitel || x.hauptberuf || '', company: x.firma || '',
    place: [...new Set(locs.map((l) => plz(l.adresse)).filter(Boolean))].slice(0, 4).join(' / '),
    points: locs.filter((l) => Number.isFinite(l.breite) && Number.isFinite(l.laenge)).map((l) => ({ lat: l.breite, lon: l.laenge })).slice(0, 12),
    remote: false, kinds, jobs: x.alleBerufe || [], agency: !!(x.istArbeitnehmerUeberlassung || x.istPrivateArbeitsvermittlung),
    url: `https://www.arbeitsagentur.de/jobsuche/jobdetail/${enc(x.referenznummer)}`, posted: iso(x.datumErsteVeroeffentlichung), text: '', excerpt: false,
    detail: { system: 'ba', ref: x.referenznummer },
  };
}

const PER_PAGE = 100;

async function ba({ profile, days, signal, onProgress }) {
  const found = new Map();
  const qs = baQueries(profile);
  let failed = 0;
  let done = 0;
  let cut = false;
  await pool(qs, 2, async (q) => {
    const pages = q.wo ? 1 : 3;                                      // all of Germany has more to read than one town
    for (let page = 1; page <= pages; page++) {
      let n = 0;
      try {
        const j = await get(`${ENDPOINTS.ba}/pc/v6/jobs?${query({ ...q, veroeffentlichtseit: days, size: PER_PAGE, page, ...(profile.never.agencies ? { zeitarbeit: 'false', pav: 'false' } : {}) })}`, { headers: BA_HEADERS, signal, name: 'Arbeitsagentur' });
        for (const x of j.ergebnisliste || []) if (x && x.referenznummer && !found.has(x.referenznummer)) found.set(x.referenznummer, readBa(x));
        n = (j.ergebnisliste || []).length;
      } catch (e) { if (e.name === 'AbortError' || e.status === 403 || e.status === 429 || ++failed > 3) throw e; }
      await sleep(120);
      if (n < PER_PAGE) break;
      if (page === pages) cut = true;
    }
    onProgress(++done, qs.length);
  });
  if (failed && failed === qs.length) throw new SourceError(tr('Arbeitsagentur did not answer.'));
  return { jobs: [...found.values()], note: notes(cut ? tr('More ads than the Radar reads at once: it took the first ones.') : failed ? GAPS : '', noRoom(searchTerms(profile), qs.map((q) => q.was))), partial: failed > 0 };
}

/** Coordinates of any place in Germany, asked from the agency's own search: { lat, lon }, or null when it knows no such place. */
export async function geocode(name, signal) {
  const j = await get(`${ENDPOINTS.ba}/pc/v6/jobs?${query({ was: 'Koch', wo: name, umkreis: 5, size: 1, page: 1 })}`, { headers: BA_HEADERS, signal, name: 'Arbeitsagentur' });
  const k = j.woOutput && j.woOutput.koordinaten && j.woOutput.koordinaten[0];
  return k && Number.isFinite(k.lat) && Number.isFinite(k.lon) ? { lat: k.lat, lon: k.lon } : null;
}

// ---------------------------------------------------------------------------------- Arbeitnow

async function arbeitnow({ days, signal, onProgress }) {
  const jobs = [];
  const since = Date.now() - days * 86400000;
  for (let page = 1; page <= 4; page++) {
    const j = await keeping(() => jobs, () => get(`${ENDPOINTS.arbeitnow}?page=${page}`, { signal, name: 'Arbeitnow' }));
    const data = Array.isArray(j.data) ? j.data : [];
    for (const x of data) {
      const posted = iso(x.created_at);
      if (!x.slug || (posted && Date.parse(posted) < since)) continue;
      jobs.push({
        id: 'an-' + x.slug, source: 'arbeitnow', title: x.title || '', company: x.company_name || '', place: x.location || '', remote: !!x.remote,
        kinds: [], jobs: [], url: web(x.url), posted, html: x.description || '', text: '', excerpt: false,
      });
    }
    onProgress(page, 4);
    if (data.length < 50 || (data.length && Date.parse(iso(data[data.length - 1].created_at)) < since)) break;
  }
  return { jobs };
}

// ---------------------------------------------------------------------------------- Gupy

const GUPY_KINDS = {
  vacancy_type_effective: 'full', vacancy_type_associate: 'full', vacancy_type_lecturer: 'full', vacancy_type_outsource: 'full', vacancy_legal_entity: 'pj', vacancy_type_autonomous: 'pj', vacancy_type_freelancer: 'pj',
  vacancy_type_internship: 'intern', vacancy_type_trainee: 'trainee', vacancy_type_apprentice: 'apprentice', vacancy_type_temporary: 'temp', vacancy_type_summer: 'temp', vacancy_type_intermittent: 'part',
};

/** One question to Gupy's server for candidates. It speaks MCP: JSON-RPC in, one event with the answer out. */
async function askGupy(tool, args, { signal, gone = false } = {}) {
  const body = await get(ENDPOINTS.gupy, {
    method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, signal, name: 'Gupy', raw: true,
  });
  let answer = null;
  try {
    const event = /^data:\s*(\{.*)$/m.exec(body);
    answer = JSON.parse(JSON.parse(event ? event[1] : body).result.content[0].text);
  } catch { /* said below */ }
  if (answer && answer.data) return answer.data;
  if (gone && answer && /not found|n[aã]o encontrad/i.test(String(answer.error || ''))) return null;
  throw new SourceError(tr('Gupy sent an answer that JobMech could not read.'));
}

// Ads for students name a department in their title, or nothing at all: "Programa de Estágio 2027". So all of them are read.
const LEARN = ['intern', 'trainee', 'apprentice'];

/** The wanted names, each field once: "Compliance" finds what "Analista de Compliance" finds, and more. */
function fieldsOnce(p) {
  const seen = new Set();
  return searchTerms(p).filter((t) => { const k = titleWords(fieldOf(t, p.country), p.country).sort().join(' ') || fold(t); return seen.has(k) ? false : seen.add(k); });
}

/** The searches for one profile: around each place, remote jobs, or all of Brazil. Gupy compares its search words with the title only. */
export function gupyQueries(p) {
  const where = p.anywhere ? [] : p.places.slice(0, 4).map((w) => {
    const at = Number.isFinite(w.lat) ? w : findTown(w.name, 'br');
    return at ? { city: [...new Set([(findTown(w.name, 'br') || {}).name, ...townsWithin(at, w.km + 3, 'br').map((t) => t.name)].filter(Boolean))].slice(0, 60).join(',') } : null;
  }).filter(Boolean);
  if (p.anywhere) where.push({});
  else if (p.remote) where.push({ workplaceTypes: 'remote' });
  // Ads for students say so in their type. "Part-time" is no type at Gupy, so then all ads have to be read.
  const typesOf = (kinds) => Object.keys(GUPY_KINDS).filter((k) => kinds.includes(GUPY_KINDS[k])).join(',');
  const types = p.types.includes('part') ? '' : typesOf(p.types);
  const learn = typesOf(LEARN.filter((k) => p.types.includes(k)));
  return where.flatMap((w) => [
    ...(learn ? [{ ...w, jobTypes: learn }] : []),
    ...fieldsOnce(p).slice(0, Math.max(10, Math.floor(50 / where.length))).map((t) => ({ term: fieldOf(t, 'br'), ...w, ...(types ? { jobTypes: types } : {}) })),
  ]);
}

// Some employers left the name of their page as it was: then the address says who they are.
const NO_NAME = /^(?:p[aá]gina de carreiras?|carreiras?|vagas|trabalhe conosco|portal de vagas)$/i;
function gupyEmployer(x) {
  if (x.isConfidentialCareerPage) return '';
  const name = String(x.careerPageName || '').trim();
  const host = /^https?:\/\/([\w-]+)\.gupy\.io/i.exec(x.jobUrl || '');
  return NO_NAME.test(name) && host ? host[1] : name;
}

export function readGupy(x) {
  const uf = stateCode(x.state || '');
  const kind = GUPY_KINDS[x.type];
  const text = unglue(htmlToText(x.description));
  const paid = x.salary && /^(?:disclosed|range)$/.test(x.salary.status) ? boardPay(String(x.salary.label || '').replace(/^sal[aá]rio:\s*/i, '').slice(0, 60), text) : '';
  return {
    id: 'gu-' + x.id, source: 'gupy', title: x.name || '', company: gupyEmployer(x),
    place: x.city ? `${x.city}${uf ? ' - ' + uf : ''}` : x.workplaceType === 'remote' ? 'Remoto, Brasil' : uf ? `${x.state}, Brasil` : 'Brasil', points: [],
    remote: x.workplaceType === 'remote', mode: modeFrom(x.workplaceType), kinds: kind ? [kind] : [], jobs: [], pool: x.type === 'vacancy_type_talent_pool',
    url: web(x.jobUrl), posted: iso(x.publishedDate), until: iso(x.applicationDeadline), salary: paid, text, excerpt: false,
    detail: { system: 'gupy', ref: x.id },
  };
}

async function gupy({ profile, days, signal, onProgress }) {
  const found = new Map();
  const qs = gupyQueries(profile);
  const since = Date.now() - days * 86400000;
  let failed = 0;
  let done = 0;
  let cut = false;
  await pool(qs, 3, async (q) => {
    const pages = !q.term ? 3 : q.city ? 2 : 4;
    for (let page = 0; page < pages; page++) {
      let list = [];
      try { list = await askGupy('search_jobs', { ...q, sortBy: 'publishedDate', sortOrder: 'desc', limit: PER_PAGE, offset: page * PER_PAGE }, { signal }); list = Array.isArray(list.data) ? list.data : []; } catch (e) { if (e.name === 'AbortError' || e.status === 403 || e.status === 429 || ++failed > 3) throw e; }
      for (const x of list) if (x && x.id && !found.has(x.id) && !(Date.parse(x.publishedDate) < since)) found.set(x.id, readGupy(x));
      if (list.length < PER_PAGE || Date.parse(list[list.length - 1].publishedDate) < since) break;
      if (page === pages - 1) cut = true;
    }
    onProgress(++done, qs.length);
  });
  if (failed && failed === qs.length) throw new SourceError(tr('Gupy did not answer.'));
  return { jobs: [...found.values()], note: notes(cut ? TOO_MANY : failed ? GAPS : '', noRoom(fieldsOnce(profile).map((t) => fieldOf(t, 'br')), qs.map((q) => q.term))), partial: failed > 0 };
}

// ---------------------------------------------------------------------------------- Adzuna and JSearch (the user's own key)

const plainTown = (w, country) => (country === 'br' ? (findTown(w.name, 'br') || w).name : w.name);     // "Santa Luzia - MG" is JobMech's own way to write it

/** What to type into a board that knows no kinds of job. In Brazil: each field once, the user's own names first, and internships by the course. */
export function phrases(p) {
  if (p.country !== 'br') return searchTerms(p);
  const names = fieldsOnce(p);
  if (p.types.includes('intern')) names.splice(names.filter((t) => p.titles.includes(t)).length, 0, `estágio ${p.course || fieldOf(p.titles[0] || '', 'br')}`.trim().toLowerCase());
  return names;
}

async function adzuna({ profile, days, signal, onProgress, spend }) {
  const places = profile.places.slice(0, profile.anywhere ? 1 : 4);
  if (profile.anywhere || !places.length) places.push(null);
  const terms = phrases(profile).slice(0, Math.floor(24 / places.length));
  const calls = terms.flatMap((what) => places.map((w) => ({ what, ...(w ? { where: plainTown(w, profile.country), distance: Math.max(5, w.km) } : {}) })));
  const jobs = new Map();
  let made = 0;
  for (; made < calls.length && spend('adzuna', 1, 120); made++) {
    const j = await keeping(() => [...jobs.values()], () => get(`${ENDPOINTS.adzuna.replace('{country}', profile.country)}/1?${query({ app_id: profile.sources.adzunaId, app_key: '{{secret}}', ...calls[made], max_days_old: days, sort_by: 'date', results_per_page: 50 })}`, { signal, name: 'Adzuna', secret: KEYS.adzuna.name }));
    for (const x of j.results || []) {
      if (!x || !x.id) continue;
      jobs.set(String(x.id), {
        id: 'az-' + x.id, source: 'adzuna', title: htmlToText(x.title), company: (x.company && x.company.display_name) || '', place: (x.location && x.location.display_name) || '',
        points: Number.isFinite(x.latitude) && Number.isFinite(x.longitude) ? [{ lat: x.latitude, lon: x.longitude }] : [], remote: false,
        kinds: [x.contract_time === 'full_time' ? 'full' : '', x.contract_time === 'part_time' ? 'part' : ''].filter(Boolean), jobs: [],
        url: web(x.redirect_url), posted: iso(x.created), text: htmlToText(x.description), excerpt: true,
      });
    }
    onProgress(made + 1, calls.length);
    await sleep(300);
  }
  return { jobs: [...jobs.values()], note: notes(made < calls.length ? tr('Today\'s requests are used up.') : '', noRoom(phrases(profile), terms)), partial: made < calls.length };
}

// "... Ver mais", or a last sentence that breaks off: "Learn and", "conhecimento em"
const CUT_OFF = /(?<!(?:etc|usw|mais|mehr|more)\s*)(?:…|(?<!\.)\.{3})\s*(?:\p{L}+(?: \p{L}+)?)?$|[^\n]{12}\p{L},? (?:e|ou|de|d[aeo]s?|em|n[ao]s?|com|para|por|que|um|uma|and|or|of|the|to|in|with|for|und|oder|mit|von|der|die|für)$/u;
/** An advert as JSearch passes it on: some come with their lines run together, others are only the first lines of the page they were taken from. */
const passedOn = (text, country) => { const t = country === 'br' ? unglue(text) : text; return { text: t, excerpt: CUT_OFF.test(t.trim()) || !namesDemands(t) }; };
/** A stored advert as it would be read today. */
export const mended = (j, country) => (j.source === 'jsearch' && j.text ? { ...j, ...passedOn(j.text, country) } : j);

// The free plan of JSearch has 200 requests a month, and every page of ten ads is one. So its questions take turns.
const JSEARCH_DAY = 6;
const JSEARCH_MONTH = 190;
const JSEARCH_SPARE = 24;              // who has asked less than this in the last month has some to spare: twice as many for today
const AGAIN_HOURS = 2;                 // the same question brings nothing new before that

/** Everything there is to ask JSearch, one place after the other: { text, term, place, main }. `main`: a job the user wants, not one of its other names. */
export function jsearchQuestions(p) {
  const land = countryOf(p.country);
  const where = [...new Set(p.places.map((w) => plainTown(w, land.code)))];
  if (p.anywhere || !where.length) where.push(land.name);
  const others = new Set(p.also.filter((t) => !p.titles.includes(t)));
  const terms = phrases(p);
  return where.flatMap((place) => terms.map((term) => ({ text: `${term} in ${place}`, term, place, main: !others.has(term) })));
}

/**
 * The next `n` questions. The jobs the user wants come first until each has been asked once; from then on they get two
 * turns of three, the other names the third. Among each of them, the one that has waited longest is next.
 */
export function jsearchNext(p, n, turn = 0) {
  const { asked, since } = p.run;
  const rests = (q) => { const h = (Date.now() - Date.parse(q.at)) / 3600000; return q.at > since && h >= 0 && h < AGAIN_HOURS; };
  const due = jsearchQuestions(p).map((q) => ({ ...q, at: asked[q.text] || '' })).filter((q) => !rests(q)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const main = due.filter((q) => q.main);
  const others = due.filter((q) => !q.main);
  const out = [];
  for (let i = turn; out.length < n && (main.length || others.length); i++) {
    out.push((main.length && (!main[0].at || !others.length || i % 3 < 2) ? main : others).shift());
  }
  return out;
}

/** About how many days it takes until every question has been asked, when `share` countries use the same plan. */
export function jsearchRound(p, share = 1) {
  const all = jsearchQuestions(p);
  const main = all.filter((q) => q.main).length;
  const day = JSEARCH_DAY / share;
  const often = (day * 2) / 3;                                       // what the jobs the user wants can take of a day
  return Math.max(1, Math.ceil(main > often ? main / day + (all.length - main) / (day - often) : (all.length - main) / (day - main)));
}

async function jsearch({ profile, signal, onProgress, spend, turn, before = () => 0, share = 1, answered = () => {} }) {
  const land = countryOf(profile.country);
  const qs = jsearchNext(profile, Math.ceil(JSEARCH_DAY / share), turn('jsearch'));
  const jobs = new Map();
  const day = before('jsearch') < JSEARCH_SPARE ? 2 * JSEARCH_DAY : JSEARCH_DAY;
  let made = 0;
  for (; made < qs.length && spend('jsearch', 1, day, JSEARCH_MONTH); made++) {
    const { text: q, at } = qs[made];
    // only what is new since this question was last asked: an answer has room for ten ads
    const span = at > profile.run.since ? (Date.now() - Date.parse(at)) / 86400000 + 1 : Infinity;
    const j = await keeping(() => [...jobs.values()], () => get(`${ENDPOINTS.jsearch}?${query({ query: q, country: land.code, date_posted: span <= 3 ? '3days' : span <= 7 ? 'week' : 'month', page: 1, num_pages: 1 })}`, { headers: { 'X-RapidAPI-Key': '{{secret}}', 'X-RapidAPI-Host': KEYS.jsearch.host }, signal, name: 'JSearch', secret: KEYS.jsearch.name }));
    const list = Array.isArray(j.data) ? j.data : (j.data && j.data.jobs) || [];
    for (const x of list) {
      if (!x || !x.job_id || (x.job_country && x.job_country.toUpperCase() !== land.market)) continue;
      const direct = (x.apply_options || []).find((o) => o && o.is_direct);
      const id = 'js-' + String(x.job_id).replace(/\W+/g, '').slice(0, 48);
      jobs.set(id, {
        id, source: 'jsearch', title: x.job_title || '', company: x.employer_name || '', place: place(x.job_city, x.job_state) || land.name,
        points: Number.isFinite(x.job_latitude) && Number.isFinite(x.job_longitude) ? [{ lat: x.job_latitude, lon: x.job_longitude }] : [], remote: !!x.job_is_remote, kinds: [], jobs: [],
        url: web((direct && direct.apply_link) || x.job_apply_link || x.job_google_link), posted: iso(x.job_posted_at_datetime_utc || x.job_posted_at_timestamp), ...passedOn(htmlToText(x.job_description), land.code),
      });
    }
    answered(q);
    turn('jsearch', 1);
    onProgress(made + 1, qs.length);
  }
  return { jobs: [...jobs.values()], note: qs.length && !made ? tr('Today\'s searches are used up.') : '', partial: qs.length > 0 && !made };
}

// ---------------------------------------------------------------------------------- employers' career pages

const at = (base, slug) => (base.includes('{slug}') ? base.replace('{slug}', slug) : `${base}/${enc(slug)}`);

const READERS = {
  async greenhouse({ slug, signal }) {
    const j = await get(`${at(ENDPOINTS.greenhouse, slug)}/jobs`, { signal, name: companyName(slug) });
    return (j.jobs || []).map((x) => ({
      id: `gh-${slug}-${x.id}`, title: x.title, place: (x.location && x.location.name) || '', url: web(x.absolute_url), posted: iso(x.first_published || x.updated_at),
      detail: { system: 'greenhouse', slug, ref: x.id },
    }));
  },
  async lever({ slug, signal }) {
    const j = await get(`${at(ENDPOINTS.lever, slug)}?mode=json`, { signal, name: companyName(slug) });
    return (Array.isArray(j) ? j : []).map((x) => ({
      id: `lv-${slug}-${x.id}`, title: x.text, place: (x.categories && x.categories.location) || '', remote: x.workplaceType === 'remote', mode: modeFrom(x.workplaceType), url: web(x.hostedUrl), posted: iso(x.createdAt),
      html: [x.description, ...(x.lists || []).map((l) => `<h3>${l.text || ''}</h3><ul>${l.content || ''}</ul>`), x.additional].filter(Boolean).join('\n'),
    }));
  },
  async ashby({ slug, signal }) {
    const j = await get(at(ENDPOINTS.ashby, slug), { signal, name: companyName(slug) });
    // Ashby also calls hybrid jobs "isRemote": that flag counts only where the way of working is missing.
    return (j.jobs || []).filter((x) => x.isListed !== false).map((x) => ({ ...x, mode: modeFrom(x.workplaceType) || (x.isRemote ? 'remote' : '') })).map((x) => ({
      id: `ab-${slug}-${x.id}`, title: x.title, remote: x.mode === 'remote', mode: x.mode, url: web(x.jobUrl), posted: iso(x.publishedAt), html: x.descriptionHtml || x.descriptionPlain || '',
      place: [x.location, ...(x.secondaryLocations || []).map((l) => l && l.location), x.address && x.address.postalAddress && x.address.postalAddress.addressCountry].filter(Boolean).join(' / '),
    }));
  },
  async recruitee({ slug, signal }) {
    const j = await get(at(ENDPOINTS.recruitee, slug), { signal, name: companyName(slug) });
    return (j.offers || []).map((x) => ({
      id: `rc-${slug}-${x.id}`, title: x.title, place: place(x.city, x.country) || x.location || '', remote: !!x.remote, mode: x.remote ? 'remote' : x.hybrid ? 'hybrid' : x.on_site ? 'onsite' : '', url: web(x.careers_url), posted: iso(x.published_at), html: `${x.description || ''}\n${x.requirements || ''}`,
    }));
  },
  async smartrecruiters({ slug, profile, signal }) {
    const land = countryOf(profile.country);
    const found = new Map();
    for (const q of searchTerms(profile).slice(0, 4)) {
      const j = await get(`${at(ENDPOINTS.smartrecruiters, slug)}/postings?${query({ limit: 100, country: land.code, q })}`, { signal, name: companyName(slug) });
      for (const x of j.content || []) {
        const l = x.location || {};
        found.set(x.id, {
          id: `sr-${slug}-${x.id}`, title: x.name, company: (x.company && x.company.name) || '', place: place(l.city, land.code === 'br' ? stateCode(l.region || '') : '', land.name), remote: !!l.remote, mode: l.remote ? 'remote' : l.hybrid ? 'hybrid' : '',
          points: Number.isFinite(+l.latitude) && l.latitude ? [{ lat: +l.latitude, lon: +l.longitude }] : [],
          url: `https://jobs.smartrecruiters.com/${slug}/${x.id}`, posted: iso(x.releasedDate), detail: { system: 'smartrecruiters', slug, ref: x.id },
        });
      }
    }
    return Object.assign([...found.values()], { partial: true });
  },
  async personio({ slug, signal }) {
    const val = (el, tag) => { const c = [...el.children].find((k) => k.tagName === tag); return c ? c.textContent.trim() : ''; };
    const positions = async (lang) => [...new DOMParser().parseFromString(await get(at(ENDPOINTS.personio, slug) + lang, { signal, name: companyName(slug), raw: true }), 'application/xml').querySelectorAll('position')];
    const list = await positions('');
    // an employer may have written some of its ads in English only
    if (list.some((el) => !el.querySelector('jobDescription value'))) {
      const english = new Map((await positions('?language=en').catch(() => [])).map((el) => [val(el, 'id'), el]));
      list.forEach((el, i) => { const en = english.get(val(el, 'id')); if (en && !el.querySelector('jobDescription value')) list[i] = en; });
    }
    return list.map((el) => ({
      id: `ps-${slug}-${val(el, 'id')}`, title: val(el, 'name'), place: place(val(el, 'office'), 'Germany'), url: `https://${slug}.jobs.personio.de/job/${val(el, 'id')}`, posted: iso(val(el, 'createdAt')),
      html: [...el.querySelectorAll('jobDescription')].map((d) => `<h3>${val(d, 'name')}</h3>${val(d, 'value')}`).join('\n'),
      kinds: [/full/.test(val(el, 'schedule')) ? 'full' : '', /part/.test(val(el, 'schedule')) ? 'part' : ''].filter(Boolean),
    }));
  },
};

/** The employers to read: the built-in list and the career pages the user follows. */
export function boardsFor(profile) {
  const own = profile.follow.map(boardFromUrl).filter(Boolean);
  const key = (b) => b.system + ':' + b.slug.toLowerCase();
  return [...new Map([...own, ...(BOARDS[profile.country] || [])].map((b) => [key(b), b])).values()];
}

// How the ids of one employer's adverts begin. A feed that lists everything also tells which adverts are gone.
const PREFIX = { greenhouse: 'gh', lever: 'lv', ashby: 'ab', recruitee: 'rc', personio: 'ps', smartrecruiters: 'sr' };

async function companies({ profile, signal, onProgress, boards }) {
  const list = boards || boardsFor(profile);
  const jobs = [];
  const present = [];
  const failed = [];
  let done = 0;
  await pool(list, 6, async (b) => {
    try {
      const got = await READERS[b.system]({ slug: b.slug, profile, signal });
      if (!got.partial) present.push({ prefix: `${PREFIX[b.system]}-${b.slug}-`, ids: new Set(got.map((x) => x.id)) });
      for (const x of got) {
        // These feeds list jobs worldwide: only the country of this search counts here.
        const spot = readPlace(x.place, profile.country);
        if (!spot.here || !spot.sure) continue;
        jobs.push({ source: 'companies', company: companyName(b.slug), remote: false, kinds: [], jobs: [], points: [], text: '', html: '', excerpt: false, ...x, ...(x.company ? { company: x.company } : { company: companyName(b.slug) }) });
      }
    } catch (e) { if (e.name === 'AbortError') throw e; failed.push(companyName(b.slug)); }
    onProgress(++done, list.length);
  });
  if (failed.length === list.length && list.length) throw new SourceError(tr('None of the career pages answered.'));
  return { jobs, present, note: failed.length ? tr`No answer from ${failed.slice(0, 4).join(', ') + (failed.length > 4 ? tr` and ${failed.length - 4} more` : '')}.` : '' };
}

export const READ = { ba, arbeitnow, gupy, companies, adzuna, jsearch };

// ---------------------------------------------------------------------------------- the full text of one advert

/** { text, url, agency, excerpt } or { gone: true } when the advert is no longer online. */
export async function details(job, signal) {
  const d = job.detail;
  if (!d) return { text: job.text || htmlToText(job.html) };
  if (d.system === 'ba') {
    const bytes = new TextEncoder().encode(d.ref);
    const j = await get(`${ENDPOINTS.ba}/pc/v4/jobdetails/${enc(btoa(String.fromCharCode(...bytes)))}`, { headers: BA_HEADERS, signal, name: 'Arbeitsagentur', gone: true });
    if (!j) return { gone: true };
    const text = htmlToText(j.stellenangebotsBeschreibung);
    return { text, excerpt: text.length < 300, url: web(j.externeURL), agency: !!(j.istArbeitnehmerUeberlassung || j.istPrivateArbeitsvermittlung) };
  }
  if (d.system === 'gupy') {
    const j = await askGupy('get_job_by_id', { id: d.ref }, { signal, gone: true });
    return j ? { text: job.text || readGupy(j).text } : { gone: true };
  }
  if (d.system === 'greenhouse') {
    const j = await get(`${at(ENDPOINTS.greenhouse, d.slug)}/jobs/${enc(d.ref)}`, { signal, name: job.company, gone: true });
    return j ? { text: htmlToText(j.content) } : { gone: true };
  }
  if (d.system === 'smartrecruiters') {
    const j = await get(`${at(ENDPOINTS.smartrecruiters, d.slug)}/postings/${enc(d.ref)}`, { signal, name: job.company, gone: true });
    if (!j) return { gone: true };
    const s = (j.jobAd && j.jobAd.sections) || {};
    return { text: ['jobDescription', 'qualifications', 'additionalInformation', 'companyDescription'].map((k) => s[k] && s[k].text ? `${s[k].title ? s[k].title + '\n' : ''}${htmlToText(s[k].text)}` : '').filter(Boolean).join('\n\n') };
  }
  return { text: '' };
}
