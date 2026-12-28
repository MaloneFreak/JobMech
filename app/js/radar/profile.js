// What the user is looking for. One plain file in the data folder, radar.json, with one search for each country:
// written by the set-up screen, readable and editable by hand. Nothing in it leaves this computer except the search
// words, places and kinds of job that a job board needs to answer a search.
import { store as disk, secrets } from '../host.js';
import { clamp } from '../util.js';
import { COUNTRIES, CODES, EDUCATION, countryOf } from './countries.js';
import { GRADES, gradeLabel, suggestGrades } from './grades.js';
import { readPlace, townLabel } from './places.js';
import { courseSaid } from './studies.js';
import { tr } from '../i18n.js';

export const FILE = 'radar.json';

/** The kinds of job that ads in a country tell apart: { id, label }. */
export const typesOf = (country) => countryOf(country).types;
export const typeLabel = (id, country = 'de') => (typesOf(country).find((x) => x.id === id) || { label: id }).label;

export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'];
/** A1 = 1 ... C2 = 6, native = 7, nothing = 0. */
export const levelRank = (l) => LEVELS.findIndex((x) => x.toLowerCase() === String(l || '').trim().toLowerCase()) + 1;

export const LANGUAGES = [
  ['de', 'German'], ['en', 'English'], ['fr', 'French'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'],
  ['pl', 'Polish'], ['tr', 'Turkish'], ['ru', 'Russian'], ['uk', 'Ukrainian'], ['ar', 'Arabic'], ['zh', 'Chinese'], ['ro', 'Romanian'], ['hr', 'Croatian'], ['ja', 'Japanese'],
];
export const languageName = (code) => (LANGUAGES.find((l) => l[0] === code) || [code, code])[1];

export function defaultProfile(country = 'de') {
  const c = countryOf(country);
  return {
    country: c.code, on: false, auto: true, reader: true,
    titles: [], also: [], levels: [], types: [], places: [], anywhere: false, remote: false,
    languages: [], skills: [], lacks: [], years: null, maxHours: null, needsVisa: false, education: '', course: '', pcd: false,
    never: { words: [], companies: [], agencies: false },
    wishes: '',
    sources: { ...Object.fromEntries(c.sources.map((id) => [id, true])), adzunaId: '' },
    follow: [],
    run: { last: '', ok: {}, asked: {}, since: '', visited: '', report: null },
  };
}

const text = (v, max = 80) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
function list(v, max, len = 80) {
  const out = [];
  for (const x of Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : []) {
    const t = text(x, len);
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, max);
}
const number = (v, a, b) => { const n = v === '' || v == null ? NaN : Number(v); return Number.isFinite(n) ? clamp(Math.round(n), a, b) : null; };

/** Languages from free text such as "Portuguese (native), English (C2), German: B1". */
export function parseLanguages(s) {
  const out = [];
  for (const part of String(s || '').split(/[,;\n]+/)) {
    const hit = LANGUAGES.find(([, name]) => new RegExp('\\b' + name + '\\b', 'i').test(part))
      || [['de', /\b(deutsch|alem[aã]o|allemand|alem[aá]n|tedesco)/i], ['en', /\b(englisch|ingl[eéê]s|anglais|inglese)/i], ['pt', /\b(portugiesisch|portugu[eéê]s|portugais|portoghese)/i], ['es', /\b(spanisch|espa[nñ]ol|espanhol|espagnol|spagnolo)/i], ['fr', /\b(französisch|franc[eéê]s|français|francese)/i], ['it', /\b(italienisch|italiano|italien)/i], ['ja', /\b(japanisch|japon[eéê]s|japonais|giapponese)/i]].find(([, re]) => re.test(part));
    if (!hit || out.some((l) => l.code === hit[0])) continue;
    const m = /\b([ABC][12])\b/i.exec(part);
    const level = m ? m[1].toUpperCase()
      : /native|mutter|matern|nativ|mother/i.test(part) ? 'native'
        : /fluent|flie(ß|ss)end|verhandlung|business|fluente|advanced|avan[cç]ad/i.test(part) ? 'C1'
          : /good|gut|bom|boa|upper/i.test(part) ? 'B2'
            : /intermedi|konversation|mittel/i.test(part) ? 'B1'
              : /basic|grund|b[aá]sic|beginner|no[cç][oõ]es/i.test(part) ? 'A2' : '';
    out.push({ code: hit[0], level });
  }
  return out;
}

/** Any object, also one edited by hand, as a complete and valid profile. */
export function normalizeProfile(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const c = countryOf(p.country);
  const never = p.never && typeof p.never === 'object' ? p.never : {};
  const src = p.sources && typeof p.sources === 'object' ? p.sources : {};
  const run = p.run && typeof p.run === 'object' ? p.run : {};
  const asked = run.asked && typeof run.asked === 'object' ? run.asked : {};
  const types = c.types.map((t) => t.id).filter((id) => Array.isArray(p.types) && p.types.includes(id));
  // A search of an older JobMech names no levels: they follow from the rest until the user chooses.
  const levels = Array.isArray(p.levels) ? GRADES.map((g) => g.id).filter((id) => p.levels.includes(id))
    : suggestGrades({ country: c.code, titles: list(p.titles, 6), wishes: String(p.wishes || ''), types, years: number(p.years, 0, 50), education: p.education });
  return {
    country: c.code,
    on: p.on === true,
    auto: p.auto !== false,
    reader: p.reader !== false,                                        // the user's AI engine reads the best adverts, see reader.js
    titles: list(p.titles, 6),
    also: list(p.also, 12),
    levels: levels.length === GRADES.length ? [] : levels,
    types,
    places: (Array.isArray(p.places) ? p.places : []).filter((x) => x && text(x.name)).slice(0, 4).map((x) => ({
      name: text(x.name), km: number(x.km, 0, 200) ?? 30,
      ...(Number.isFinite(x.lat) && Number.isFinite(x.lon) ? { lat: x.lat, lon: x.lon } : {}),
    })),
    anywhere: p.anywhere === true,
    remote: p.remote === true,
    languages: (Array.isArray(p.languages) ? p.languages : []).filter((l) => l && LANGUAGES.some(([c]) => c === l.code))
      .filter((l, i, a) => a.findIndex((x) => x.code === l.code) === i)
      .map((l) => ({ code: l.code, level: LEVELS[levelRank(l.level) - 1] || '' })),
    skills: list(p.skills, 30, 50),
    lacks: list(p.lacks, 20, 50),
    years: number(p.years, 0, 50),
    maxHours: number(p.maxHours, 1, 60),
    needsVisa: c.visa && p.needsVisa === true,
    education: c.education && EDUCATION.some((e) => e.id === p.education) ? p.education : '',
    // an older search has no course of its own, but the user's words may name it
    course: !c.education ? '' : p.course === undefined ? courseSaid(p.wishes) : text(p.course),
    pcd: c.education && p.pcd === true,
    never: { words: list(never.words, 30, 50), companies: list(never.companies, 100), agencies: never.agencies === true },
    wishes: String(p.wishes || '').trim().slice(0, 1500),
    sources: {
      ...Object.fromEntries(c.sources.map((id) => [id, src[id] !== false])), adzunaId: text(src.adzunaId, 40).replace(/[^\w-]/g, ''),
    },
    follow: list(p.follow, 40, 160),
    run: {
      last: text(run.last, 30), visited: text(run.visited, 30),
      ok: run.ok && typeof run.ok === 'object' ? run.ok : {},          // when each source last answered
      asked: Object.fromEntries(Object.entries(asked).filter(([, at]) => Date.parse(at) > 0)),        // JSearch: when each question was last asked
      since: text(run.since, 30),                                      // what was asked before this has to be asked for older ads too
      report: run.report && typeof run.report === 'object' ? run.report : null,
    },
  };
}

/**
 * Fills the gaps of a profile with what the AI read in the CV. Whatever the user entered stays as it is; the proposal
 * is raw model output, so everything goes through normalizeProfile.
 */
export function applyProposal(profile, o) {
  const p = normalizeProfile(profile);
  const a = normalizeProfile({
    country: p.country, education: String(o.education || '').toLowerCase(), titles: o.titles, also: o.also, levels: Array.isArray(o.levels) && o.levels.length ? o.levels : undefined, wishes: p.wishes, types: o.types, skills: o.skills, lacks: o.lacks, years: o.years, maxHours: o.maxHours,
    course: text(o.course) || undefined,
    languages: (Array.isArray(o.languages) ? o.languages : []).map((l) => (l ? { ...l, code: String(l.code || '').toLowerCase() } : l)),
    never: { words: o.never },
  });
  if (!p.titles.length) p.titles = a.titles;
  const known = new Set(p.titles.map((t) => t.toLowerCase()));
  p.also = list([...p.also, ...a.also], 12).filter((t) => !known.has(t.toLowerCase()));
  p.skills = list([...p.skills, ...a.skills], 30, 50);
  const has = new Set(p.skills.map((k) => k.toLowerCase()));
  p.lacks = list([...p.lacks, ...a.lacks.filter((k) => !has.has(k.toLowerCase()))], 20, 50);
  for (const l of a.languages) {
    const mine = p.languages.find((x) => x.code === l.code);
    if (!mine) p.languages.push(l);
    else if (!mine.level) mine.level = l.level;
  }
  if (!p.levels.length) p.levels = a.levels;
  if (!p.types.length) p.types = a.types;
  if (p.years == null) p.years = a.years;
  if (p.maxHours == null) p.maxHours = a.maxHours;
  if (!p.education) p.education = a.education;
  if (!p.course) p.course = a.course;
  p.anywhere = p.anywhere || o.anywhere === true;
  if (!p.places.length && !p.anywhere && text(o.place)) p.places = [{ name: text(o.place), km: 30 }];
  p.needsVisa = p.needsVisa || (countryOf(p.country).visa && o.needsVisa === true);
  // a word that is also part of a wanted title would hide exactly what the user is looking for
  const wanted = searchTerms(p).join(' ').toLowerCase();
  p.never.words = list([...p.never.words, ...a.never.words.filter((w) => !wanted.includes(w.toLowerCase()))], 30, 50);
  return p;
}

/** What the personal details say about a search: the languages, and the town if it is in the country of the search. */
export function fromDetails(country, details) {
  const d = details || {};
  let places = [];
  for (const line of [d.postalCity, d.location]) {
    const r = readPlace(String(line || '').replace(/\b\d{5}-?\d{3}\b/g, ' '), country);
    if (r.sure && r.towns.length) { places = [{ name: townLabel(r.towns[0], country), km: 30 }]; break; }
  }
  return { languages: parseLanguages(d.languages), places };
}

/**
 * A search with a proposal in it: `o` from the AI, `own` from the personal details, which outrank it. Normally only the
 * gaps are filled. With `redo` the jobs, levels, kinds, skills, years, education and course are proposed anew; where
 * the proposal has nothing to say, the old entry stays. Place, hours, what the user does not have and what they never
 * want to see are theirs.
 */
export function fillIn(profile, o, { own = { languages: [], places: [] }, redo = false } = {}) {
  const was = normalizeProfile(profile);
  const base = normalizeProfile(redo ? { ...was, titles: [], also: [], levels: [], types: [], skills: [], years: null, education: '', course: '' } : was);
  for (const l of own.languages) {
    const mine = base.languages.find((x) => x.code === l.code);
    if (!mine) base.languages.push(l);
    else if (!mine.level) mine.level = l.level;
  }
  const chosen = was.places.length > 0 || was.anywhere || was.remote;       // only remote jobs is an answer too
  const p = applyProposal(base, chosen ? { ...o, place: '', anywhere: was.anywhere } : o);
  if (!chosen && !p.places.length && !p.anywhere) p.places = own.places;
  if (redo) {
    if (!p.titles.length) { p.titles = was.titles; p.also = was.also; }
    for (const k of ['levels', 'types', 'skills', 'education', 'course']) if (!p[k].length) p[k] = was[k];
    if (p.years == null) p.years = was.years;
  }
  return normalizeProfile(p);
}

/** What differs between two versions of a search, for the user to read: { added: [{ label, items }], gone: [text] }. */
export function whatChanged(before, after) {
  const land = countryOf(after.country);
  const one = (v) => (v == null || v === '' ? [] : [String(v)]);
  const FIELDS = [
    [tr('Jobs you want'), (p) => p.titles], [tr('Other names'), (p) => p.also], [tr('Career level'), (p) => p.levels.map(gradeLabel)],
    [tr('Kind of job'), (p) => p.types.map((t) => typeLabel(t, land.code))],
    [tr('Place'), (p) => [...p.places.map((x) => x.name), ...(p.anywhere ? [land.all] : [])]],
    [tr('Languages'), (p) => p.languages.map((l) => [tr(languageName(l.code)), l.level === 'native' ? tr('Native') : l.level].filter(Boolean).join(' '))],
    [tr('Skills'), (p) => p.skills], [tr('What you do not have'), (p) => p.lacks], [tr('Years of experience in these jobs'), (p) => one(p.years)], [tr('Most hours per week'), (p) => one(p.maxHours)],
    [tr('Education'), (p) => EDUCATION.filter((e) => e.id === p.education).map((e) => e.label)], [tr('Course'), (p) => one(p.course)],
    [tr('Visa'), (p) => (p.needsVisa ? [tr('I need an employer who helps with a visa or work permit')] : [])],
    [tr('Words to avoid'), (p) => p.never.words],
  ];
  const added = [];
  const gone = [];
  for (const [label, read] of FIELDS) {
    const [a, b] = [read(before), read(after)];
    const items = b.filter((x) => !a.includes(x));
    if (items.length) added.push({ label, items });
    gone.push(...a.filter((x) => !b.includes(x)));
  }
  return { added, gone };
}

/**
 * The file as { country, usage, searches }: the country on the screen, the requests made against free plans, which
 * all countries share, and one complete profile for each country.
 */
export async function loadSearches() {
  const f = await disk.readJson(FILE, null);
  const file = f && typeof f === 'object' ? f : {};
  // the first version of the Radar knew one search, for Germany, and kept it at the top of the file
  const from = file.searches && typeof file.searches === 'object' ? file.searches : Array.isArray(file.titles) ? { de: file } : {};
  const usage = file.usage || (file.run && file.run.usage);
  const searches = Object.fromEntries(CODES.map((code) => [code, normalizeProfile({ ...from[code], country: code })]));
  const home = /^pt-BR/i.test(navigator.language) ? 'br' : 'de';
  return {
    country: COUNTRIES[file.country] ? file.country : CODES.find((code) => searches[code].on) || home,
    usage: usage && typeof usage === 'object' ? usage : {}, searches,
  };
}
export const saveSearches = ({ country, usage, searches }) => disk.writeJson(FILE, { v: 2, country, usage, searches });

// What was filled in on the set-up screens and is not part of a search yet: { step, p, filled, asked } while the Radar is
// set up for the first time, { edit: true, p } for changes to a search that could not be saved.
const draftFile = (country) => `radar-draft-${country}.json`;
export async function loadSetup(country) {
  const d = await disk.readJson(draftFile(country), null).catch(() => null);
  return d && d.p && typeof d.p === 'object' ? { ...d, p: normalizeProfile({ ...d.p, country }) } : null;
}
export const saveSetup = (country, d) => disk.writeJson(draftFile(country), d);
export const clearSetup = (country) => disk.remove(draftFile(country));

/** Every name to look for, the user's own words first. */
export const searchTerms = (p) => list([...p.titles, ...p.also], 18);

/** What still has to be filled in before a search makes sense, as a sentence; '' when ready. */
export function missing(p) {
  if (!p.titles.length) return tr('Add at least one job you want.');
  if (!p.places.length && !p.remote && !p.anywhere) return tr`Add a place, or look anywhere ${countryOf(p.country).in}.`;
  return '';
}

export const KEYS = {
  adzuna: { host: 'api.adzuna.com', name: 'radar-adzuna' },
  jsearch: { host: 'jsearch.p.rapidapi.com', name: 'radar-jsearch' },
};
export const saveKey = (id, value) => secrets.set(KEYS[id].name, value, KEYS[id].host);
export const removeKey = (id) => secrets.remove(KEYS[id].name);
export const keyInfo = (id) => secrets.info(KEYS[id].name);
