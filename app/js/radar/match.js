// The score. Every advert is compared with the search profile on this computer, by fixed rules, so that a search costs
// nothing and the same advert always gets the same answer. Each point has a reason the user can read, with the words of
// the advert it rests on. The best of what stays is then read by the user's AI engine, see reader.js.
//
//   title 45 + skills 25 + place 10 + kind of job 10 + freshness 10 = 100, 5 more each for the level, the course and the
//   pay the user asks for, minus what speaks against it
import { fold, escapeRe, cleanTitle, sentences, quoteAt, withoutWishes, namesDemands } from './text.js';
import { readPlace, findTown, distanceKm, townsWithin } from './places.js';
import { courseFit, coursesIn } from './studies.js';
import { modeInText, townInText, titleNames, workInText, lacking, licenceAsked, isLicence, PLACE_LINE } from './conditions.js';
import { payFit } from './pay.js';
import { countryOf, educationRank } from './countries.js';
import { levelRank, languageName, searchTerms, LEVELS } from './profile.js';
import { gradesOf, gradeInText, gradeLabel } from './grades.js';
import { guessLang } from '../style.js';
import { tr, inline } from '../i18n.js';

export const STRONG = 70;
export const MAYBE = 45;
/** Goes up when the rules change: adverts found under older rules are then judged again. */
export const RULES = 4;
const BELOW = MAYBE - 1;            // the best an advert can get that asks for something the user does not have
export const bandOf = (score) => (score >= STRONG ? 'strong' : score >= MAYBE ? 'maybe' : 'weak');

// ---------------------------------------------------------------------------------- titles

const set = (words) => new Set(words.split(' '));

function stemDe(word) {
  if (/^account(?:ing|ants?)$/.test(word)) return 'accounting';     // bookkeeping; "Account Manager" is sales
  let w = word;
  for (let i = 0; i < 3; i++) {
    const s = w.replace(/(?:innen|ungen|ing|ung|ant|in|en|er|es|e|n|s)$/, '');
    if (s === w || s.length < 5) break;
    w = s;
  }
  return w;
}

// Portuguese names a job after the person, the field or the activity: "vendedora", "vendas". One stem for each family.
// "Controladoria" is finance, a "Controlador de Acesso" minds a gate: nothing in their stems may look alike.
const FAMILIES = [
  [/^financ/, 'financ'], [/^engenh/, 'engenh'], [/^desenvolv/, 'desenvolv'], [/^(?:contador|contab)/, 'contab'], [/^program(?:ador|acao)/, 'programad'], [/^vend(?:a|edora?)s?$|^vendedores$/, 'vend'],
  [/^compr(?:a|adora?)s?$|^compradores$/, 'compr'], [/^recrut/, 'recrut'], [/^auditor/, 'audit'], [/^logistic/, 'logist'], [/^advo(?:g|c)a/, 'advog'], [/^psicolog/, 'psicolog'], [/^farmac/, 'farmac'],
  [/^nutricion|^nutricao/, 'nutric'], [/^administrador|^administracao/, 'administrad'], [/^secretari/, 'secretari'], [/^juridic/, 'juridic'], [/^pedagog/, 'pedagog'], [/^cozinh/, 'cozinh'], [/^eletricist/, 'eletricist'],
  [/^arquitet/, 'arquitet'], [/^projet/, 'projet'], [/^comunica/, 'comunic'], [/^(?:controladoria|controll(?:ers?|ing))$/, '#controladoria'], [/^accounti?(?:ng|ants?)/, 'accounting'], [/^developers?$|^development$/, 'develop'], [/^engineer/, 'engineer'],
];
function stemBr(word) {
  const f = FAMILIES.find(([re]) => re.test(word));
  if (f) return f[1];
  if (word.length < 5) return word;
  return word.replace(/oes$/, 'ao').replace(/(?<=\w{2})ais$/, 'al').replace(/(?<=[rz])es$/, '').replace(/s$/, '').replace(/(?<=\w{4})[aoe]$/, '');
}

// For each country:
//   kind: words that say what kind of job it is, not which job; they are judged separately
//   generic: words that titles share across professions, so on their own they say little
//   compounds: whether words are built from others, as in "Finanzbuchhalter"
//   rules: kinds of job as titles name them; special: the kinds that an ad always names
const WORDS = {
  de: {
    kind: /\b(?:werkstudent\w*|working student|studentische\w*|hilfskraft|student(?:in|en|isch\w*)?|praktik(?:um|ant\w*|a)|pflichtpraktikum|internships?|interns?|trainee\w*|ausbildung\w*|azubis?|auszubildende\w*|apprentice\w*|duales? studium|aushilfe\w*|mini-?job\w*|vollzeit|teilzeit|full-?time|part-?time|befristet|unbefristet|remote|hybrid|home-?office)\b/g,
    stop: set('und and oder or fur for im in am an der die das den dem des the a of mit with als as zum zur bei von to ein eine m w d f x gn all genders ab sofort gesucht job stelle bereich'),
    generic: set('manager management mitarbeiter mitarbeit assistant assistent assistenz specialist spezialist fachkraft leiter leitung lead head berater consultant analyst referent sachbearbeiter sachbearbeit experte expert associate officer kaufmann kauffrau helfer techniker engineer ingenieur entwickler developer senior junior teamleiter koordinator coordinator'),
    stem: stemDe, compounds: true,
    ungender: (t) => t.replace(/([a-z])[:*_/]-?(?:innen|in|frau|r|e|n)\b/g, '$1').replace(/\((?:in|innen|r|e|n)\)/g, ''),
    rules: [
      ['student', /werkstud|working student|studentische\w* (?:hilfskraft|aushilfe|mitarbeit)|student assistant|studentenjob|student job/],
      ['intern', /praktik(?:um|ant|a\b)|\binterns?\b|\binternships?\b/],
      ['trainee', /\btrainee|graduate program|volont[aä]r/],
      ['apprentice', /\bazubi|auszubildende|\bausbildung (?:zu[mr]|als|\d)|^ausbildung\b|\bausbildungsplatz|duales? studium|apprentice/],
      ['mini', /mini-?job|geringfugig|(?:520|538|556|603)[\s-]*(?:€|euro)/],
    ],
    special: ['student', 'intern', 'trainee', 'apprentice', 'mini'],
    body: [['part', /teilzeit|part-?time/], ['full', /vollzeit|full-?time/]],
    pool: /initiativbewerbung|talent ?pool|talent community|unsolicited application/,
  },
  br: {
    kind: /\b(?:estagi\w*|trainee\w*|(?:jovem|menor) aprendiz|aprendiz\w*|internships?|interns?|temporari\w*|clt|pj|efetiv\w*|(?:meio|periodo|tempo) (?:periodo|integral)|full-?time|part-?time|remot\w*|hibrid\w*|presencial|home-?office|hybrid|processo seletivo)\b/g,
    stop: set('a o as os de da do das dos e em com no na nos nas para pra por um uma ao ou the of and for in to i ii iii iv v jr sr pl junior pleno plena senior vaga vagas oportunidade pessoa pessoas profissional exclusiva exclusivo afirmativa pcd urgente contrata sp rj mg pr rs sc ba pe ce df go es'),
    generic: set('analista assistente auxiliar tecnico tecnica gerente gerencia coordenador coordenadora coordenacao supervisor supervisora consultor consultora especialista desenvolvedor desenvolvedora engenheiro engenheira operador operadora lider encarregado encarregada agente ajudante atendente diretor diretora chefe responsavel area setor geral interno interna internal externo externa external consultoria assessoria gestor gestora gestao manager management analyst engineer developer assistant specialist lead head consultant coordinator'),
    stem: stemBr, compounds: false,
    ungender: (t) => t.replace(/([a-z])\/(?:a|o|as|os)\b/g, '$1').replace(/\((?:a|o|as|os)\)/g, ''),
    rules: [
      ['intern', /\bestagi|\binterns?\b|\binternships?\b/],
      ['trainee', /\btrainee/],
      ['apprentice', /\baprendiz/],
      ['temp', /\btemporari[oa]|\bsafrista|prazo determinado/],
      ['pj', /\bpj\b|pessoa juridica|freelanc/],
      ['part', /meio periodo|part-?time/],
      ['full', /\bclt\b/],
    ],
    special: ['intern', 'trainee', 'apprentice'],
    body: [['part', /meio periodo|part-?time/], ['full', /\bclt\b|contrato efetivo|vaga efetiva/], ['pj', /\bpj\b/], ['temp', /(?:contrato|vaga|trabalho) temporari[oa]|prazo determinado/]],
    pool: /banco de (?:talentos?|curriculos?|candidatos?)|cadastro (?:de )?reserva|talent ?pool|talent community/,
  },
};
for (const w of Object.values(WORDS)) w.generic = new Set([...w.generic].map(w.stem));
const wordsOf = (country) => WORDS[country] || WORDS.de;

/** The words of a title that tell which job it is, reduced so that "Entwicklerin" meets "Entwickler" and "Entwicklung". */
export const titleWords = (title, country = 'de') => [...new Set(rawWords(title, wordsOf(country)).map(wordsOf(country).stem))];

function rawWords(title, L) {
  const t = L.ungender(fold(cleanTitle(title))).replace(L.kind, ' ');
  return (t.match(/[a-z0-9+#.]+/g) || []).map((w) => w.replace(/^\.+|\.+$/g, '')).filter((w) => w.length > 1 && !L.stop.has(w));
}

/** The field a wanted name is about: "Analista de Compliance" -> "Compliance". A name that is only a role, such as "Consultoria", stays whole. */
export function fieldOf(term, country = 'de') {
  const L = wordsOf(country);
  const words = cleanTitle(term).split(/[\s/]+/).filter((w) => { const f = fold(w); return f && !L.stop.has(f) && f.replace(L.kind, '') && !L.generic.has(L.stem(f)); });
  return words.join(' ') || cleanTitle(term);
}

/** How well a word of a job title answers a wanted word. "Finanzbuchhalter" answers "Buchhalter"; the other way round it is only a hint. */
function wordMatch(want, have, compounds) {
  if (want === have) return 1;
  if (!compounds) {
    let n = 0;
    while (n < want.length && want[n] === have[n]) n++;
    return n >= 7 && n >= Math.max(want.length, have.length) * 0.8 ? 0.8 : 0;
  }
  if (want + have === 'accountaccounting' || have + want === 'accountaccounting') return 0;
  const [s, l] = want.length < have.length ? [want, have] : [have, want];
  if (l === s + 'in') return 1;                                   // "Koch" and "Köchin"
  if (s.length < 5) return 0;
  if (l.startsWith(s) || l.endsWith(s)) return s === want ? 0.9 : 0.4;
  if (s === want && s.length >= 6 && l.includes(s)) return 0.8;
  let same = 0;
  while (same < s.length && s[same] === l[same]) same++;
  return same >= 9 && same >= l.length * 0.65 ? 0.8 : 0;          // "Pflegefachkraft" and "Pflegefachmann"
}

// "Estágio em Auditoria" is the field of "Auditoria Interna", "Assistente de Processos" that of "Analista de Processos".
// "Auxiliar de Produção" is not that of "Engenheiro de Produção": there the role is a profession.
const SAME_ROLE = /^(?:anal[iy]st|assist|auxiliar|estagi|sachbearbeit|mitarbeit|referent|fachkraft|intern|extern|geral|area|setor|gesta|management)/;

/** How much of one wanted title is in a job title, 0 to 1. */
export function titleCoverage(wanted, title, country = 'de') {
  const L = wordsOf(country);
  const want = titleWords(wanted, country);
  const words = rawWords(title, L);
  if (!want.length || !words.length) return 0;
  const have = [...words, ...(L.compounds ? words.slice(1).map((w, i) => words[i] + w) : [])].map(L.stem);        // "Software Entwickler" is a "Softwareentwickler"
  let got = 0;
  let all = 0;
  let core = 0;
  let cores = 0;
  const only = want.every((w) => L.generic.has(w));
  for (const w of want) {
    const weight = L.generic.has(w) && !only ? 0.6 : 1;
    all += weight;
    const hit = Math.max(...have.map((x) => wordMatch(w, x, L.compounds)));
    got += weight * hit;
    if (weight === 1) { core += hit; cores++; }
  }
  if (!core) return 0;                            // "Analista de RH" and "Analista de Marketing" share a word, not a job
  const field = !only && core >= cores * 0.95 && want.every((x) => !L.generic.has(x) || SAME_ROLE.test(x)) && !have.some((x) => L.generic.has(x) && !want.includes(x) && !SAME_ROLE.test(x));
  return Math.max(got / all, field ? 0.72 : 0);
}

const ADVICE = /^(?:consultor(?:ia|a)?|consult(?:ant|ing)|assessoria|assessora?|advisory)$/;
// "Médico Auditor" and "Enfermeiro Auditor" are doctors and nurses.
const PROFESSION = /\b(?:medic[oa]|enfermeir[oa]|farmaceutic[oa]|dentista|nutricionista|psicolog[oa]|fisioterapeuta|advogad[oa]|veterinari[oa]|biomedic[oa]|professora?|motorista|vendedora?|cozinheir[oa]|engenheir[oa]|arquitet[oa])\b/;

/**
 * The same, for a whole title with its additions. "Analista de Pré-Vendas (SDR - Marketing)" names its job at the front,
 * and marketing is only where the calls come from.
 */
function titleFit(wanted, title, country, known = new Set()) {
  let cover = titleCoverage(wanted, title, country);
  const t = fold(cleanTitle(title));
  // In Brazil a "Consultor de Viagens" sells journeys: whoever wants consulting means "Consultoria", or a field they named.
  if (cover && country === 'br' && ADVICE.test(fold(wanted)) && !/consultoria|consulting|advisory|assessoria/.test(t) && !titleWords(title, country).some((w) => known.has(w))) cover = titleWords(title, country).length > 1 ? 0.4 : 0.5;
  if (cover && country === 'br' && PROFESSION.test(t) && !PROFESSION.test(fold(wanted))) cover = Math.min(cover, 0.4);
  const [head, ...rest] = cleanTitle(title).split(/\s[-–|:]\s|\s*[|(]\s*/);
  if (cover < 0.5 || !rest.length) return cover;
  const L = wordsOf(country);
  const words = titleWords(head, country);
  const job = words.some((w) => L.generic.has(w)) && words.some((w) => !L.generic.has(w));
  return job && !titleCoverage(wanted, head, country) ? Math.min(cover, 0.4) : cover;
}

// Adjectives that leave a field as wide as it is. "Processos Minerais" is a trade of its own, "Riscos Corporativos" is not.
const PLAIN = /^(?:administrativ|financeir|corporativ|operaciona|organizaciona|empresaria|intern|extern|gerencia|estrategic|digita|contab|fisca|tributari|comercia|integrad|continu|regulatori|bancari|office)/;
// Whoever looks for "Enfermeiro" also means "Enfermeiro Obstetra": only fields have such neighbours, professions have branches.
const PERSON = /(?:or|ora|eir[oa]|ista|olog[oa])$/;
/** The adjective that makes a trade of its own out of a wanted field, as the title writes it, or ''. */
function tradeOf(title, term, profile, L) {
  if (L.compounds || rawWords(term, L).some((w) => PERSON.test(w) && !L.generic.has(L.stem(w)))) return '';
  const wanted = new Set(searchTerms(profile).flatMap((t) => titleWords(t, profile.country)));
  const known = fold([...searchTerms(profile), ...profile.skills, profile.wishes].join(' '));
  const core = titleWords(term, profile.country).filter((w) => !L.generic.has(w));
  const words = L.ungender(cleanTitle(title)).split(/\s+/);
  for (let i = 0; i < words.length - 1; i++) {
    if (/[,;:/|)–-]$/.test(words[i]) || !core.includes(L.stem(fold(words[i])))) continue;
    const next = fold(words[i + 1]).replace(/[^a-z].*$/, '');
    if (next.length < 5 || L.stop.has(next) || fold(next).replace(L.kind, '') === '' || L.generic.has(L.stem(next)) || PLAIN.test(next) || wanted.has(L.stem(next)) || known.includes(next.slice(0, -1))) continue;
    return words[i + 1].replace(/[,;:)]+$/, '');
  }
  return '';
}

const containsWord = (haystack, needle) => {
  const n = fold(needle);
  if (!n) return false;
  const edge = (c) => (/[a-z0-9]/.test(c) ? true : false);
  const re = new RegExp((edge(n[0]) ? '(?<![a-z0-9])' : '') + escapeRe(n) + (edge(n[n.length - 1]) ? '(?![a-z0-9])' : ''));
  return re.test(haystack);
};
/** "Sales" does not hide "Salesforce"; "Vertrieb" does hide "Vertriebsmitarbeiter", and "vendas" also hides "Vendedora". */
export const neverHit = (title, word) => containsWord(fold(title), word) || (fold(word).length >= 6 && fold(title).includes(fold(word))) || titleNames(title, word);

/** Whether a text names a skill. "R", "C" and "Go" have to stand there exactly like that: not "R$", "C#" or "we go". */
const namesSkill = (raw, folded, skill) => (fold(skill).length > 2 ? containsWord(folded, skill) : new RegExp('(?<![\\p{L}\\d&/.])' + escapeRe(skill) + "(?![\\p{L}\\d$#+&/'’]|\\.\\p{L})", 'u').test(raw));

// ---------------------------------------------------------------------------------- kind of job

/** The kinds of job an advert offers. An empty list means that it does not say. */
export function kindsOf(job, country = 'de') {
  const L = wordsOf(country);
  const title = fold(job.title);
  const kinds = new Set(job.kinds || []);
  for (const [id, re] of L.rules) if (re.test(title)) kinds.add(id);
  const special = L.special.filter((k) => kinds.has(k));
  // Job boards file working students and interns under the same heading: the title decides.
  if (special.length > 1) {
    const named = special.filter((k) => L.rules.find((r) => r[0] === k)[1].test(title));
    if (named.length) { for (const k of special) if (!named.includes(k)) kinds.delete(k); }
  }
  if (!kinds.size || (country === 'de' && !special.length && kinds.size < 2)) {
    const body = title + ' ' + fold(String(job.text || '').slice(0, 5000));
    for (const [id, re] of L.body) if (re.test(body)) kinds.add(id);
  }
  return [...kinds];
}

function judgeKind(job, profile) {
  const L = wordsOf(profile.country);
  const kinds = kindsOf(job, profile.country);
  const want = profile.types;
  if (!want.length) return { points: 10, kinds };
  // A full-time internship is an internship: whoever wants a job does not get it as one.
  const learner = kinds.filter((k) => ['student', 'intern', 'apprentice'].includes(k));
  if (learner.length && !learner.some((k) => want.includes(k)) && !(kinds.includes('trainee') && want.includes('trainee'))) return { points: 0, kinds, out: 'type' };
  if (kinds.some((k) => want.includes(k))) return { points: 10, kinds };
  if (!kinds.some((k) => L.special.includes(k)) && want.every((k) => L.special.includes(k))) {
    // An ad for students or trainees says so. Until the full text has been read, the question stays open.
    if (!job.text) return job.detail || job.html ? { points: 4, kinds } : { points: 0, kinds, out: 'type' };
    // "Experience as a working student" is a wish about the past, and in German "intern" only means "internal".
    const top = fold(sentences(job.text.slice(0, 1500)).filter((s) => !/experi[eê]nc|erfahrung|previous|former|background|kenntnisse|viv[eê]ncia/i.test(s)).join('\n')).replace(/\binterns?\b/g, ' ');
    return L.rules.some(([id, re]) => want.includes(id) && re.test(top)) ? { points: 8, kinds, open: true } : { points: 0, kinds, out: 'type' };
  }
  if (!kinds.length) return want.includes('full') ? { points: 8, kinds } : { points: 4, kinds, open: true };
  return { points: 0, kinds, out: 'type' };
}

// ---------------------------------------------------------------------------------- place

/** remote, hybrid or onsite, '' when nobody says. Where a board says "remote" and the advert "hybrid", the advert is right. */
function modeOf(job) {
  const flag = job.mode || (job.remote ? 'remote' : '');
  const said = job.text ? modeInText(cleanTitle(job.title) + '\n' + job.text) : null;
  if (!said || said.mode === flag) return { mode: flag, quote: '' };
  if (said.mode === 'remote' ? !flag : said.mode === 'hybrid' || flag !== 'hybrid') return said;
  return { mode: flag, quote: '' };
}

/** The place as the source gives it. When that is a state or nothing at all, the advert itself often says more. */
function placeOf(job, country, mode) {
  const read = readPlace(job.place, country);
  if (read.remote && mode && mode !== 'remote') read.remote = false;
  if (read.towns.length || (job.points || []).length || read.remote || (job.place && !read.here)) return read;
  const lines = [...(country === 'br' ? cleanTitle(job.title).split(/\s[-–|]\s/).slice(1).concat(job.title).filter((s) => /[-/,(]\s*[A-Z]{2}\)?\s*$/.test(s)) : []), ...[...String(job.text || '').matchAll(PLACE_LINE)].map((m) => m[1])];
  for (const line of lines) {
    const r = readPlace(line, country);
    if (r.towns.length && r.sure && (!read.states.length || r.towns.some((t) => !t.state || read.states.includes(t.state)))) return r;
  }
  const said = townInText(job.text, country);
  if (said && (!read.states.length || said.towns.some((t) => !t.state || read.states.includes(t.state)))) return { ...read, towns: said.towns, here: true, sure: true };
  return read;
}

/** The town that the text names although the source has another one: { name, quote }, or null. */
function otherTown(job, profile) {
  const said = job.text ? townInText(job.text, profile.country) : null;
  if (!said || !profile.places.length || profile.anywhere) return null;
  const near = profile.places.filter((w) => Number.isFinite(w.lat)).flatMap((w) => townsWithin(w, w.km + 3, profile.country));
  if (!near.length || said.towns.some((t) => near.includes(t))) return null;
  const body = fold(job.text);
  if (near.some((t) => containsWord(body, t.name))) return null;          // it also names one within reach
  return { name: said.towns[0].name, quote: said.quote };
}

function judgePlace(job, profile, mode) {
  const read = placeOf(job, profile.country, mode);
  const points = job.points && job.points.length ? job.points : read.towns;
  const remote = mode === 'remote' || (!mode && read.remote);
  if (!points.length && !read.here && !remote && job.place) return { points: 0, out: 'place' };
  if (profile.remote && remote) return { points: 10 };
  let best = null;
  for (const want of profile.places) {
    if (Number.isFinite(want.lat)) for (const p of points) { const km = distanceKm(want, p); if (!best || km - want.km < best.km - best.want.km) best = { km, want }; }
    // "Campinas, São Paulo" names the town of São Paulo only as a state, so in Brazil the towns that were read decide
    const same = profile.country === 'br' ? read.towns.includes(findTown(want.name, 'br')) : containsWord(fold(job.place), want.name) || read.towns.includes(findTown(want.name, profile.country));
    if (same) return { points: 10, km: 0, note: want.name };
  }
  // The distance is measured between town centres, so a job at the edge of the circle gets a little room.
  if (best && best.km <= best.want.km + 3) return { points: 10, km: Math.round(best.km), note: best.km < 1 ? best.want.name : tr`${Math.round(best.km)} km from ${best.want.name}` };
  if (profile.anywhere) return { points: profile.places.length ? 4 : 10 };          // willing to move: jobs near home rank higher
  if (best || !profile.places.length || remote) return { points: 0, out: 'place' };
  // "Minas Gerais" and no town: too vague to measure, but enough to rule out another state
  const home = profile.places.map((w) => (findTown(w.name, profile.country) || {}).state).filter(Boolean);
  if (read.states.length && home.length && !read.states.some((s) => home.includes(s))) return { points: 0, out: 'place' };
  return { points: 3, unknown: true, vague: read.states.length ? String(job.place).replace(/,?\s*(?:brasil|brazil|deutschland|germany)\s*$/i, '').trim() : '' };
}

// ---------------------------------------------------------------------------------- languages

const LANG_WORD = {
  de: '(?:deutschkenntnis\\w*|deutsch-?sprach\\w*|deutsche[nrms]?\\s+(?:und\\s+(?:der\\s+)?englische[nrms]?\\s+)?sprach\\w*|deutsch|german|alem[aã]o)',
  en: '(?:englischkenntnis\\w*|englisch\\w*|english|ingl[eê]s)',
  fr: '(?:franz[oö]sisch\\w*|french|franc[eê]s)', es: '(?:spanisch\\w*|spanish|espanhol|castelhano)', it: '(?:italienisch\\w*|italiano?)', pt: '(?:portugiesisch\\w*|portuguese|portugu[eê]s|l[ií]ngua portuguesa)',
  nl: '(?:niederl[aä]ndisch\\w*|dutch|holand[eê]s)', pl: '(?:polnisch\\w*|polish|polon[eê]s)', tr: '(?:t[uü]rkisch\\w*|turkish|turco)', ru: '(?:russisch\\w*|russian|russo)', uk: '(?:ukrainisch\\w*|ukrainian|ucraniano)',
  ar: '(?:arabisch\\w*|arabic|[aá]rabe)', zh: '(?:chinesisch\\w*|chinese|mandarin|mandarim|chin[eê]s)', ro: '(?:rum[aä]nisch\\w*|romanian|romeno)', hr: '(?:kroatisch\\w*|croatian|croata)', ja: '(?:japanisch\\w*|japanese|japon[eê]s)',
};
const ANY_LANG = new RegExp('(?<!\\p{L})(?:' + Object.values(LANG_WORD).join('|') + ')', 'iu');
const CUE = /kenntnis|sprach|sprich|spreche|\bspeak|spoken|written|fluen|proficien|language|native|mother tongue|\blevel\b|niveau|command of|wort und schrift|verhandlungssicher|flie(?:ß|ss)end|muttersprach|\b[abc][12]\b|communicat|kommuni|comunica|\bskills?\b|flu[eê]n|idioma|l[ií]ngua|n[ií]vel|avan[cç]ad|intermedi[aá]ri|b[aá]sic|conversa[cç]|leitura|escrita|dom[ií]nio|conhecimento|no[cç][oõ]es|\bfala|nativ|t[eé]cnico/i;
const NOT_A_SKILL = /sprachkurs|deutschkurs|german (?:course|class|lesson)|language (?:course|class)|deutsch lernen|learn german|(?:reembolso|aux[ií]lio|subs[ií]dio|incentivo|conv[eê]nio|parceria)[^.\n]{0,30}idioma|(?:aulas?|cursos?|escola|professor[ae]?s?|ensino|bolsas?|desconto\w*) (?:\p{L}+ ){0,3}(?:idiomas|ingl[eê]s|espanhol|alem[aã]o)|german (?:market|compan|law|office|team|client|customer|branch|headquarter|public holiday|start-?up|engineering|tax)|englisch(?:er|e) titel/iu;
const PLUS = /\bplus\b|advantage|beneficial|\basset\b|nice[\s-]to[\s-]have|desirable|preferred|\bbonus\b|ideally|von vorteil|vorteilhaft|w(?:ü|ue)nschenswert|idealerweise|optional|gern(?:e)? gesehen|hilfreich|helpful|willkommen|diferencia(?:l|is)|desej[aá]ve(?:l|is)|vantagem|preferencialmente|facultativ|agregador/i;
const NOT_NEEDED = /(?:\bnot?\b|\bnicht\b|\bkeine?\b)\s+(?:\w+\s+){0,3}(?:required|necessary|needed|erforderlich|notwendig|voraussetzung|a must|zwingend)|\bno german\b|\bkeine deutschkenntnisse\b|without german|ohne deutschkenntnisse|n[aã]o (?:[eé]|ser[aá]|s[aã]o|h[aá]) (?:\p{L}+ ){0,2}(?:necess[aá]ri|obrigat[oó]ri|exig|requisito|preciso)|n[aã]o exig|sem (?:necessidade|exig[eê]ncia) de|dispensa/iu;
// "Diferenciais: inglês e espanhol" makes both a wish.
const PLUS_BEFORE = /(?:diferencia(?:l|is)|desej[aá]ve(?:l|is)|nice[\s-]to[\s-]have|von vorteil|w(?:ü|ue)nschenswert)[^.:]{0,15}:/i;
const SEP = /\s(?:und|and|sowie|as well as|or|oder|&|e|ou)\s|[,;/]|\s[–-]\s|\bbut\b|\baber\b|\bwhile\b/gi;

function wordsLevel(s) {
  const cefr = [...s.matchAll(/\b([abc][12])\b/gi)].map((m) => levelRank(m[1]));
  if (cefr.length) return { rank: Math.min(...cefr), named: true };
  if (/muttersprach|native|mother tongue|\bnativ[oa]\b/i.test(s)) return { rank: 6, named: true };
  if (/intermedi[aá]ri/i.test(s)) return { rank: 3, named: true };
  if (/fluen|flie(?:ß|ss)end|verhandlungssicher|stilsicher|business[\s-]?(?:level|fluent|proficien)|excellent|exzellent|hervorragend|ausgezeichnet|very good|sehr gut|proficien|full professional|outstanding|perfe[ck]t|einwandfrei|flu[eê]n(?:te|cia)|avan[cç]ad|profici[eê]n|excelente|[oó]tim[oa]\b/i.test(s)) return { rank: 5, named: true };
  if (/\bgood\b|\bgute?[nrms]?\b|strong|solid|\bsicher|advanced|fortgeschritten|konversationssicher|confident|fundiert|\bbo[mna]s?\b|dom[ií]nio|s[oó]lid/i.test(s)) return { rank: 4, named: false };
  if (/intermediate|conversational|sufficient|ausreichend|working knowledge|conversa[cç]|conversar|t[eé]cnico|instrumental|leitura/i.test(s)) return { rank: 3, named: true };
  if (/\bbasic|grundkenntnis|basiskenntnis|erste \w*kenntnis|b[aá]sic[oa]|no[cç][oõ]es/i.test(s)) return { rank: 2, named: true };
  return null;
}

/** The level a sentence asks for in one language, reading only the words that belong to it: "Fluent English and good German". */
function levelIn(sentence, m) {
  const joined = sentence.replace(/\b(written|spoken|verbal|oral|wort)(\s+(?:and|und|&)\s+)(written|spoken|verbal|oral|schrift)\b/gi, (_, a, mid, b) => a + '_'.repeat(mid.length) + b);
  const before = joined.slice(0, m.index);
  const after = joined.slice(m.index + m[0].length).replace(/^\s*[-–:]\s*(?=n[ií]vel)/i, ' ');       // "Inglês - nível intermediário"
  const seps = [...before.matchAll(SEP)];
  const cut = seps.length ? seps[seps.length - 1] : null;
  const pre = cut ? before.slice(cut.index + cut[0].length) : before.slice(-70);
  const post = after.split(SEP)[0].slice(0, 70);
  const own = wordsLevel(m[0] + ' ' + pre + ' ' + post);
  if (own) return own;
  if (cut && /und|and|sowie|as well|or|oder|&|\/|\se\s|\sou\s/i.test(cut[0]) && ANY_LANG.test(before.slice(Math.max(0, cut.index - 34), cut.index))) {   // "fluent in English and German"
    const lvl = wordsLevel(before.slice(0, cut.index).split(/[;:.]/).pop());
    if (lvl) return lvl;
  }
  const rest = after.slice(post.length);
  const j = /^\s*(?:und|and|sowie|or|oder|&|\/|-|e|ou)\s+(.*)$/is.exec(rest) || /^\s*[&/-]\s*(.*)$/is.exec(rest);
  if (j && ANY_LANG.test(j[1].slice(0, 30))) return wordsLevel(j[1].split(/[;.]/)[0]);                                                       // "Deutsch und Englisch fließend"
  return null;
}

/** The language that would do just as well: "inglês ou espanhol fluente". */
function otherOf(s, m) {
  const after = s.slice(m.index + m[0].length);
  const before = s.slice(0, m.index);
  return Object.keys(LANG_WORD).find((code) => {
    const w = new RegExp('^\\s*(?:e/ou|ou|or|oder)\\s+(?:\\p{L}+\\s+)?' + LANG_WORD[code], 'iu');
    const b = new RegExp(LANG_WORD[code] + '\\s+(?:\\p{L}+\\s+)?(?:e/ou|ou|or|oder)\\s+$', 'iu');
    return w.test(after) || b.test(before);
  }) || '';
}

/** What an advert asks for in one language: null, or { rank, named, quote, or }. rank 0 means "not needed", said in so many words. */
export function languageNeed(text, code) {
  const re = new RegExp('(?<![\\p{L}])' + LANG_WORD[code] + '(?![\\p{L}])', 'iu');
  let need = null;
  let free = null;
  for (const full of sentences(text)) {
    for (const s of full.length > 320 ? full.match(/.{1,300}(?:\s|$)/gs) || [full] : [full]) {
      const m = re.exec(s);
      if (!m || NOT_A_SKILL.test(s)) continue;
      const quote = quoteAt(s, m.index, m.index + m[0].length);
      if (NOT_NEEDED.test(s)) { free = { rank: 0, named: true, quote }; continue; }
      if (!CUE.test(s) && !/kenntnis/i.test(m[0])) continue;
      if (PLUS_BEFORE.test(s.slice(0, m.index))) continue;
      const clause = s.slice(m.index).split(/[,;]|\s(?:und|and|sowie|e)\s/i)[0];
      if (PLUS.test(clause) || (PLUS.test(s) && !ANY_LANG.test(s.replace(m[0], ' ')))) continue;
      const lvl = levelIn(s, m) || { rank: 4, named: false };
      if (!need || lvl.rank > need.rank) need = { ...lvl, quote, or: otherOf(s, m) };
    }
  }
  return free || need;
}

// ---------------------------------------------------------------------------------- other conditions

const YEARS = /(?:(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|bis|to)\s*\d{1,2}\s*)?(?:\+\s*)?(?:jahre?n?|years?|yrs)\b(?:'|’)?[^.\n]{0,60}?(?:erfahrung|experience|praxis))|(mehrj(?:ä|ae)hrige\w*[^.\n]{0,40}erfahrung|several years[^.\n]{0,40}experience)/gi;
// "3 anos de experiência", "experiência mínima de 2 anos"; not "há mais de 20 anos no mercado"
const YEARS_PT = /experi[eê]ncia[^.\n]{0,50}?(\d{1,2})\s*(?:(?:a|à|at[eé]|-|–)\s*\d{1,2}\s*)?(?:\([^)]*\)\s*)?\+?\s*anos?(?!\p{L})|(\d{1,2})\s*(?:(?:a|à|at[eé]|-|–)\s*\d{1,2}\s*)?(?:\([^)]*\)\s*)?\+?\s*anos?(?!\p{L})[^.\n]{0,40}?(?:experi[eê]ncia|viv[eê]ncia|atua[cç][aã]o)/giu;
const BRAG_PT = /mercado|\bsomos\b|empresa (?:com|que|l[ií]der)|nossa (?:hist[oó]ria|trajet[oó]ria)|anos de hist[oó]ria/i;
const HOURS = /(\d{1,2})(?:[.,]\d{1,2})?\s*(?:(?:-|–|bis|to)\s*(\d{1,2})(?:[.,]\d{1,2})?\s*)?(?:std\.?|stunden|hours|hrs|h)\s*(?:\/|pro|per|a|je|in der|each)?\s*(?:woche|week|wöchentlich|weekly)/gi;
const HOURS_PT = /(\d{1,2})\s*(?:h|hs|hrs|horas)\s*(?:\/|por|na|de trabalho)?\s*seman(?:a|al|ais)(?!\p{L})/giu;
const DAILY_PT = /(?<!(?:acima|mais|menos|partir) de |superior a )(?<!\d)0?(\d)\s*(?:h|hs|horas)\s*(?:\/\s*dia|por dia|di[aá]rias?)(?!\p{L})/giu;
const NO_VISA = /\b(?:no|not|unable|cannot|can't|don't|kein\w*|nicht)\b[^.\n]{0,60}(?:visa|visum|sponsor)|(?:valid|gültige?\w*|existing|bestehende\w*|unrestricted|uneingeschränkte\w*)[^.\n]{0,50}(?:work permit|work authori[sz]ation|right to work|arbeitserlaubnis|arbeitsgenehmigung|aufenthalts\w+)/i;
const VISA_HELP = /visa (?:support|sponsorship|assistance)|sponsor\w* (?:your |a |the )?visa|(?:hilfe|unterstützung)[^.\n]{0,30}(?:visum|visa)|relocation (?:support|package|assistance)/i;
const AGENCY_NAME = /personal(?:dienst|service|vermittl|leasing|management|beratung|lösung|partner)|zeitarbeit|staffing|recruit(?:ing|ment)|\b(?:randstad|adecco|manpower|hays|tempton|persona service|dis ag|amadeus fire|page personnel|michael page|robert half|gi group|timepartner|orizon|piening|arwa|unique personal|walter-fach-kraft|hofmann personal|i\.k\. hofmann|expertum|ferchau|brunel|akkodis|avitea|job ag|office people|univativ|studitemps|jobvalley|zenjob)\b/i;
const AGENCY_TEXT = /arbeitnehmerüberlassung|im rahmen der (?:direktvermittlung|personalvermittlung)|(?:für|im auftrag) unsere[ns]? (?:namhaften |renommierten )?(?:kunden|mandanten)\b[^.\n]{0,60}suchen|on behalf of our client/i;

const AGENCY_NAME_BR = /\brh\b|recursos humanos|recrutamento|talentos\b|m[aã]o de obra|trabalho tempor[aá]rio|empregos|\b(?:luandre|employer|soulan|allis|manpowergroup|michael page|robert walters|nossa ag[eê]ncia|catho|infojobs)\b/i;
const AGENCY_TEXT_BR = /(?:recruta|seleciona|contrata|vaga|oportunidade)\w* para (?:o )?(?:nosso|um|uma?|empresa)?\s*(?:cliente|empresa (?:cliente|parceira|do (?:ramo|segmento)))|nosso cliente[^.\n]{0,60}(?:busca|contrata|procura)|empresa cliente/i;

export function isAgency(job, country = 'de') {
  const top = String(job.text || '').slice(0, 6000);
  return !!job.agency || AGENCY_NAME.test(job.company || '') || AGENCY_TEXT.test(top) || (country === 'br' && (AGENCY_NAME_BR.test(job.company || '') || AGENCY_TEXT_BR.test(top)));
}

// Ads that Brazilian law and practice reserve for some people. "Também para PcD" is open to all.
const PCD = /(?:vagas?|oportunidades?|processo seletivo|posi[cç][aã]o|sele[cç][aã]o)[^.\n]{0,30}(?:exclusiv|afirmativ|reservad)[^.\n]{0,40}(?:\bpcds?\b|pessoas? com defici)/i;
const PCD_TITLE = /\bpcds?\b|pessoas? com defici/i;
const PCD_ALSO = /tamb[eé]m|inclusive|aceita|extensiv|\be pcd|\+ ?pcd|ampla/i;
const AFFIRM = /(?:vagas?|oportunidades?|processo seletivo|posi[cç][aã]o) (?:\p{L}+ ){0,2}(?:afirmativ|exclusiv)[ao]s?[^.\n]{0,80}/iu;
const reservedForPcd = (job) => (PCD_TITLE.test(job.title || '') && !PCD_ALSO.test(job.title)) || sentences(job.text).some((s) => PCD.test(s) && !PCD_ALSO.test(s) && !/todas as/i.test(s));

// "Desconto em cursos de graduação" is a benefit, and a university as the employer asks for nothing yet.
const EDU_BENEFIT = /desconto|conv[eê]nio|\bbolsas?\b|parceria|aux[ií]lio|incentivo|subs[ií]dio|reembolso|para-?graduar|^(?!.*(?:matriculad|cursando|estudante|estar ))(?=.*institui[cç](?:[aã]o|[oõ]es) de ensino)/i;

const PREFERS = /[\s,;(–-]*(?:preferencialmente|de prefer[eê]ncia|(?:com )?prefer[eê]ncia)\s+(?:em|n[ao]s?|de|por|para|cursos?)\s/i;

/** The education an ad insists on: { rank, quote }, rank as in EDUCATION, or null. A sentence that offers a choice counts with its lower half. */
export function educationNeed(text) {
  let need = null;
  let enough = null;                 // "Ensino médio completo" as a line of its own: a degree named elsewhere is then a wish
  for (const full of sentences(text)) {
    // "Superior completo, preferencialmente em Direito" insists on the degree and only prefers the course
    const cut = PREFERS.exec(full);
    const s = cut && /superior|gradua|bachar|forma[cç]/i.test(full.slice(0, cut.index)) ? full.slice(0, cut.index) : full;
    if (PLUS.test(s) || EDU_BENEFIT.test(s)) continue;
    if (/^(?:escolaridade:?\s*|forma[cç][aã]o:?\s*)?ensino m[eé]dio(?: completo)?[\s.;,]*$/i.test(s)) enough = { rank: 1, quote: s };
    const ranks = [];
    let at = 0;
    const see = (re, rank) => { const m = re.exec(s); if (m) { ranks.push(rank); at = m.index; } };
    const now = /cursando|em (?:andamento|curso|fase (?:final|de conclus))|(?:quase|prestes a) (?:conclu|formar)|incomplet|estudantes?(?: d[eoa]|\b)|matriculad|a partir do \d|per[ií]odo/i.test(s);
    see(/ensino m[eé]dio|2[ºo°] grau|segundo grau/i, 1);
    see(/(?:[Ee]nsino|[Cc]urso|[Ff]orma[cç][aã]o|[Nn][ií]vel) [Tt][eé]cnic[oa]|[Tt][eé]cnic[oa] (?:completo|em \p{Lu})/u, 2);
    see(/(?:ensino|n[ií]vel|curso|forma[cç][aã]o(?: acad[eê]mica)?(?: de n[ií]vel)?) superior|superior (?:completo|em|cursando|incompleto)|gradua[cç][aã]o|graduad[oa]|bachar(?:el|elado)|forma[cç][aã]o (?:completa )?em \p{Lu}/iu, now ? 3 : 4);
    if (/p[oó]s[- ]?gradua[cç][aã]o|especializa[cç][aã]o (?:em|completa)|mestrado|doutorado|\bmba\b/i.test(s)) { ranks.splice(0, ranks.length, ...(ranks.includes(4) && !/p[oó]s[- ]?gradua/i.test(s) ? [4] : [5])); }
    if (!ranks.length) see(/cursando|matriculad[oa]/i, 3);
    if (!ranks.length) continue;
    if (now && ranks.includes(4)) ranks.push(3);
    const rank = Math.min(...ranks);
    if (!need || rank > need.rank) need = { rank, quote: quoteAt(s, at, at + 20) };
  }
  return enough || need;
}

// For somebody without any: "Experiência comprovada em..." says no in fewer words than a number of years.
const EXPERIENCED = /experi[eê]ncia (?:\p{L}+ )?(?:comprovada|pr[eé]via|anterior|s[oó]lida|consolidada)|(?:s[oó]lida|ampla|vasta) (?:experi[eê]ncia|viv[eê]ncia)|(?:necess[aá]ri[oa]|obrigat[oó]ri[oa]|exige-se|imprescind[ií]vel)[^.\n]{0,16} experi[eê]ncia|experi[eê]ncia[^.\n]{0,40}(?:obrigat[oó]ria|necess[aá]ria|imprescind[ií]vel)|(?:fundierte|langj[aä]hrige|einschl[aä]gige) (?:\p{L}+ )?(?:berufs)?erfahrung|proven (?:track record|experience)|extensive experience/iu;

const first = (re, text) => { re.lastIndex = 0; for (const s of sentences(text)) { re.lastIndex = 0; const m = re.exec(s); if (m) return { m, quote: quoteAt(s, m.index, m.index + m[0].length) }; } return null; };

const freshness = (days) => (days == null ? 4 : days <= 1 ? 10 : days <= 3 ? 8 : days <= 7 ? 6 : days <= 14 ? 3 : 0);
export function ageDays(posted, now = Date.now()) {
  const t = Date.parse(posted || '');
  return Number.isFinite(t) ? Math.max(0, (now - t) / 86400000) : null;
}

// A sentence that says who is wanted, not what else goes on in the company.
const HIRES = /(?<!\p{L})(?:vagas?|cargo|fun[cç][aã]o|posi[cç][aã]o|buscamos|procuramos|em busca|contrata\w*|selecion\w*|oportunidade|atuar[aá]? como|estagi[aá]ri[oa]|est[aá]gio|suchen|gesucht|verst[aä]rk\w*|unterst[uü]tz\w*|als|stelle|position|role|looking for|hiring|seeking|join)(?!\p{L})/iu;

// ---------------------------------------------------------------------------------- skills, and internships without a field

// Nearly every office job names these, so they say little about whether it fits: each counts half.
const EVERYDAY = /^(?:(?:microsoft |ms[ -]?|pacote )?(?:excel|word|outlook|power ?point|office|teams|windows|onenote)(?: 365)?|(?:microsoft|office) 365|google (?:workspace|docs|sheets|planilhas|drive)|e-?mails?|internet|inform[aá]tica|canva)$/i;
const SKILL_POINTS = [0, 10, 16, 20, 23, 25];
const skillPoints = (n) => { const at = Math.min(5, n); const lo = Math.floor(at); return Math.round(SKILL_POINTS[lo] + (at - lo) * ((SKILL_POINTS[lo + 1] || 25) - SKILL_POINTS[lo])); };

// "Programa de Estágio 2027" names no field: there the course decides, and what the work is about.
const LEARNER = ['intern', 'trainee', 'apprentice'];
const SCHOOL = /(?:cursando|matriculad[oa]|estudantes?|estar)[^.\n;]{0,30} (?:ensino|n[ií]vel|curso) (?:m[eé]dio|t[eé]cnico)|(?:ensino|n[ií]vel|curso) (?:m[eé]dio|t[eé]cnico) (?:cursando|em andamento)|est[aá]gi\p{L}*[^.\n]{0,12} (?:n[ií]vel )?(?:m[eé]dio|t[eé]cnico)(?!\p{L})/iu;
const NOT_WORK = /processos? (?:seletiv|de sele)|(?:etapa|fase|evolu[cç][aã]o|andamento|status|candidat|inscri)[^.\n]{0,30} processo(?!s)|\bsomos\b|\batuamos\b|experi[eê]ncia no mercado|anos de (?:mercado|hist[oó]ria|atua)|benef[ií]cio|desconto|nossa (?:cultura|hist[oó]ria)|diversidade|l[ií]der (?:em|no|de)/i;

// Words of a wanted title that ads of every kind use: "processos", "controle", "clientes". They count half.
const COMMON = set('processo processos controle controles cliente clientes servico servicos sistema sistemas dado dados projeto projetos qualidade produto produtos operacao operacoes negocio negocios atendimento suporte administrativo relacionamento informacao seguranca programa tecnologia comunicacao planejamento saude prozess prozesse qualitat projekt projekte kunden service daten system systeme sicherheit');

const rarity = (word) => (COMMON.has(fold(word)) ? 0.5 : 1);

/** The wanted fields that the text of an ad speaks of and its title does not: { words, weight, quote }, the words as the ad writes them. */
function fieldsIn(text, title, profile, L) {
  const wanted = new Set(searchTerms(profile).flatMap((t) => titleWords(t, profile.country)).filter((w) => !L.generic.has(w)));
  for (const w of titleWords(title, profile.country)) wanted.delete(w);
  const found = new Map();
  let most = 0;
  let quote = '';
  for (const s of sentences(text)) {
    if (NOT_WORK.test(s)) continue;
    const hits = [...s.matchAll(/\p{L}{3,}/gu)].map((m) => ({ at: m.index, word: m[0].toLowerCase(), stem: L.stem(fold(m[0])) })).filter((x) => wanted.has(x.stem));
    for (const x of hits) if (!found.has(x.stem)) found.set(x.stem, x.word);
    const n = [...new Map(hits.map((x) => [x.stem, x.word])).values()].reduce((sum, w) => sum + rarity(w), 0);
    if (n > most) { most = n; quote = quoteAt(s, hits[0].at, hits[0].at + hits[0].word.length); }
  }
  const words = [...found.values()].sort((x, y) => rarity(y) - rarity(x));
  return { words, weight: words.reduce((n, w) => n + rarity(w), 0), quote };
}

// ---------------------------------------------------------------------------------- the verdict

export const OUT_TEXT = {
  title: tr('a different job'), place: tr('too far away'), type: tr('another kind of job'), level: tr('of another career level'), word: tr('a word you never want to see'),
  company: tr('an employer you hid'), agency: tr('from a staffing agency'), pool: tr('a talent pool, not an open job'), pcd: tr('reserved for people with disabilities (PcD)'), course: tr('for other courses'), closed: tr('no longer online'), old: tr('too old'), full: tr('below the 400 best matches'),
};

/**
 * { score, band, out, kinds, mode, named, reasons: [{ kind: good|warn|bad|info, about, text, quote }] }
 * bad: the advert asks for something the user does not have, so it goes to the weaker matches. warn: speaks against it.
 * info: something the advert leaves open. It is no fault of the job and costs nothing beyond the points it cannot earn.
 * about: what a reason is about, such as "title" or "place". `out` names the reason when the job is left out altogether.
 * named: the title is one of those the user named.
 */
export function judge(job, profile, now = Date.now()) {
  const reasons = [];
  const [good, warn, bad, info] = ['good', 'warn', 'bad', 'info'].map((kind) => (about, text, quote = '') => { reasons.push({ kind, about, text, quote }); });
  const out = (why) => ({ score: 0, band: 'weak', out: why, kinds: [], reasons: [] });

  const c = countryOf(profile.country);
  const L = wordsOf(c.code);
  const title = cleanTitle(job.title);
  const text = String(job.text || '');
  const musts = withoutWishes(text);
  if (job.pool || L.pool.test(fold(title))) return out('pool');
  if (profile.never.words.some((w) => neverHit(title, w))) return out('word');
  if (profile.never.companies.some((c) => fold(c) === fold(job.company))) return out('company');
  if (profile.never.agencies && isAgency(job, c.code)) return out('agency');
  if (c.code === 'br' && !profile.pcd && reservedForPcd(job)) return out('pcd');

  // ---- skills
  const body = fold(text);
  // At SAP every ad says "SAP": a skill that is also the employer's name proves nothing there.
  const hits = profile.skills.filter((s) => (namesSkill(text, body, s) || namesSkill(title, fold(title), s)) && !containsWord(fold(job.company), s));
  const real = hits.filter((s) => !EVERYDAY.test(s)).length;
  // What the text says about the other jobs on the list is evidence too: an ad for "Controles Internos" that speaks of audits.
  const fields = text ? fieldsIn(text, title, profile, L) : { words: [], weight: 0, quote: '' };
  const skillWeight = real + (hits.length - real) / 2;

  // ---- the job itself
  const terms = searchTerms(profile);
  const known = new Set([...terms, ...profile.skills].flatMap((t) => titleWords(t, c.code)).filter((w) => !L.generic.has(w)));
  let cover = 0;
  let term = '';
  for (const t of terms) {
    const hit = Math.max(titleFit(t, title, c.code, known), 0.85 * Math.max(0, ...(job.jobs || []).map((j) => titleCoverage(t, j, c.code))));
    if (hit > cover) { cover = hit; term = t; }
  }
  let titlePts = cover >= 0.88 ? 45 : cover >= 0.7 ? 38 : cover >= 0.5 ? 28 : cover >= 0.3 ? 14 : 0;
  const trade = titlePts >= 28 && skillWeight < 2 ? tradeOf(title, term, profile, L) : '';
  if (trade) titlePts = 28;
  let inText = '';
  if (titlePts < 28 && text) {
    const wanted = terms.filter((t) => titleWords(t, c.code).some((w) => !L.generic.has(w)) && containsWord(body, t));
    // "Vaga para Analista de Marketing" is one; "apoiar a equipe de marketing" is not
    inText = wanted.length ? sentences(text).filter((s) => HIRES.test(s)).map((s) => wanted.find((t) => containsWord(fold(s), t))).find(Boolean) || '' : '';
    if (inText && titlePts < 20) titlePts = 20; else inText = '';
  }
  const kind = judgeKind(job, profile);
  const study = profile.course && text ? courseFit(musts, profile.course) : null;
  let learner = '';                  // an internship that the course speaks for: "about" the wanted fields, or only "open" to the course
  if (c.education && titlePts < 38 && text && !kind.out && kind.kinds.some((k) => LEARNER.includes(k))) {
    const own = coursesIn(profile.course);
    const others = !study && own.length && coursesIn(title).length > 0 && !coursesIn(title).some((x) => x.fields.some((f) => own.some((o) => o.fields.includes(f))));
    if ((study && study.fit === 'no' && !study.wish) || others) return out('course');
    if (study && study.fit !== 'no' ? fields.weight > 0 || real > 0 || titlePts === 28 : fields.weight >= 2) learner = 'about';
    else if (study && study.fit === 'yes' && !titlePts) learner = 'open';
    if (learner) { titlePts = learner === 'open' ? 14 : Math.max(titlePts, Math.min(28, 20 + 4 * fields.weight)); inText = ''; }
  }
  if (!titlePts) return out('title');

  // ---- the level: what the user named themselves is never the wrong one
  const levels = profile.levels || [];
  const own = gradesOf(term, c.code);
  const fits = (list) => !levels.length || list.some((g) => levels.includes(g) || own.includes(g));
  const named = gradesOf(title, c.code);
  if (!fits(named) && named.length) return out('level');
  if (kind.out) return out(kind.out);
  if (kind.kinds.includes('intern') && educationRank(profile.education) >= 3 && (SCHOOL.test(title) || (SCHOOL.test(musts) && !/superior|gradua/i.test(musts)))) return out('course');
  const work = modeOf(job);
  const place = judgePlace(job, profile, work.mode);
  if (place.out) return out(place.out);
  if (learner === 'open') warn('title', tr('Another field than the jobs you named, but it takes your course'));
  else if (learner && !cover) good('title', fields.words.length ? tr`Not in the title, but the text speaks of ${fields.words.slice(0, 3).join(', ')}` : tr('The title names no field, but the ad fits what you study'), fields.quote);
  else if (inText) warn('title', tr`“${inText}” is in the ad, not in the title`);
  else if (trade) warn('title', tr`Close to “${term}”, but the title says “${trade}”`);
  else if (titlePts >= 38) good('title', fold(term) === fold(title) ? tr('Exactly the job you named') : tr`Fits “${term}”`);
  else warn('title', tr`Only partly fits “${term}”`);

  if (levels.length && named.length) good('level', tr`The level you want: ${inline(gradeLabel(named.find((g) => levels.includes(g)) || named[0]))}`);

  const told = learner && !cover;                     // the line about the title already says what the text speaks of
  const speaks = !told && fields.words.some((w) => rarity(w) === 1);
  let skillPts = skillPoints(skillWeight + (told || speaks ? Math.min(1.5, fields.weight / 2) : 0));
  if (!profile.skills.length || !text) skillPts = Math.round(titlePts / 45 * 15);
  else if (job.excerpt) skillPts = Math.max(skillPts, 10);
  if (hits.length) {
    const s = sentences(text).map((x) => ({ x, n: hits.filter((k) => namesSkill(x, fold(x), k)).length })).sort((a, b) => b.n - a.n)[0];
    const at = s && s.n ? Math.max(0, s.x.toLowerCase().indexOf(hits.find((k) => namesSkill(s.x, fold(s.x), k)).toLowerCase())) : 0;
    good('skills', tr`${hits.slice(0, 4).join(', ') + (hits.length > 4 ? tr` and ${hits.length - 4} more` : '')}: on your list`, s && s.n ? quoteAt(s.x, at, at + 10) : '');
  }

  if (speaks) good('skills', tr`The text also speaks of ${fields.words.slice(0, 3).join(', ')}`, fields.quote);

  const age = ageDays(job.posted, now);
  let score = titlePts + skillPts + place.points + kind.points + freshness(age) + (levels.length && named.length ? 5 : 0);
  // A title that fits only in part needs the skills to speak for it. What was hardly read is never a strong match, and
  // an excerpt stays behind the ads that were read in full.
  const proof = !profile.skills.length || (!trade && (!text || job.excerpt)) || skillWeight >= (titlePts < 28 ? 2 : 1);
  let cap = learner === 'open' ? BELOW : learner ? STRONG - 1 : titlePts < 38 && !proof ? BELOW : titlePts < 28 ? 59 : 100;
  if (!job.detail && (!text || job.excerpt)) cap = Math.min(cap, 59);
  if (!named.length && levels.length && text) {
    const said = gradeInText(text, c.code);
    if (said && fits(said.grades)) { score += 5; good('level', tr`The level you want: ${inline(gradeLabel(said.grades.find((g) => levels.includes(g)) || said.grades[0]))}`, said.quote); }
    else if (said) { score -= 20; cap = BELOW; bad('level', tr`The text names another level: ${inline(gradeLabel(said.grades[0]))}`, said.quote); }
  }

  // ---- the course, the kind of work, the town
  if (study && study.fit === 'yes') { score += 5; good('course', tr`Takes your course: ${profile.course}`, study.quote); }
  else if (study && study.fit === 'near') good('course', tr('Also takes courses close to yours'), study.quote);
  else if (study && study.wish) { score -= 6; warn('course', tr('Prefers other courses than yours'), study.quote); }
  else if (study) { score -= 25; cap = BELOW; bad('course', tr`Asks for another course than ${profile.course}`, study.quote); }

  for (const w of text ? profile.never.words : []) {
    if (terms.some((t) => neverHit(t, w))) continue;                    // the user looks for that very work
    const told = workInText(text, w, title);
    if (!told) continue;
    if (told.sure) { score -= 25; cap = BELOW; bad('work', tr`You want to avoid “${w}”, and the work is about that`, told.quote); }
    else { score -= 8; warn('work', tr`The ad mentions “${w}”, which you want to avoid`, told.quote); }
    break;
  }
  const pay = text ? payFit(job, profile.wishes, kind.kinds) : null;
  if (pay && pay.fit === 'yes') { score += 5; good('pay', tr('Pays what you ask for'), pay.quote); }
  else if (pay && pay.fit === 'no' && pay.soft) { score -= 8; warn('pay', tr('Pays less than you would like'), pay.quote); }
  else if (pay && pay.fit === 'no') { score -= 25; cap = BELOW; bad('pay', tr('Pays less than you ask for'), pay.quote); }
  else if (pay && pay.fit === 'open' && !job.excerpt) info('pay', pay.quote ? tr('Check what it pays') : tr('Does not say what it pays'), pay.quote);
  const lack = text ? lacking(musts, profile.lacks) : null;
  if (lack) { score -= 25; cap = BELOW; bad('lacks', tr`Asks for something you do not have: ${lack.item}`, lack.quote); }
  else if (text && ![...profile.lacks, ...profile.skills].some(isLicence)) {
    const licence = licenceAsked(musts);
    if (licence) info('lacks', tr('Asks for a driving licence: say in your search whether you have one'), licence);
  }
  const other = work.mode === 'remote' ? null : otherTown(job, profile);
  if (other) { score -= 25; cap = BELOW; bad('place', tr`The text names another town: ${other.name}`, other.quote); }
  if (job.remote && work.quote && work.mode !== 'remote') info('mode', work.mode === 'hybrid' ? tr('Listed as remote, but the text says hybrid') : tr('Listed as remote, but the text says on site'), work.quote);

  // ---- languages
  const asked = new Set();
  const mine = new Map(profile.languages.map((l) => [l.code, levelRank(l.level)]));
  // Nobody thinks of naming Portuguese when they look for work in Brazil. A foreigner enters it with a level.
  if (c.assumed && !mine.has(c.language)) mine.set(c.language, LEVELS.length);
  if (profile.languages.length + (c.assumed ? 1 : 0) && text) {
    const home = c.language;
    let homeNeed = null;
    for (const code of new Set([home, 'en', ...Object.keys(LANG_WORD)])) {
      const need = languageNeed(musts, code);
      if (code === home) homeNeed = need;
      if (!need || !need.rank) continue;
      const have = mine.has(code) ? mine.get(code) || 4 : 0;
      const gap = need.rank - have;
      if (gap <= 0) continue;
      if (!mine.has(code) && !need.named && code !== home && code !== 'en') continue;
      if (need.or && ((mine.has(need.or) && (mine.get(need.or) || 4) >= need.rank) || asked.has(need.or))) continue;      // one of the two is enough
      asked.add(code);
      const lang = inline(tr(languageName(code)));
      if (!need.named) { score -= gap >= 2 ? 16 : 6; warn('language', tr`${lang}: the ad names no exact level`, need.quote); }
      else if (gap === 1) { score -= 12; warn('language', tr`${lang}: a little more than your ${LEVELS[have - 1] || tr('level')}`, need.quote); }
      else { score -= 25; cap = BELOW; bad('language', tr`Asks for more ${lang} than you have`, need.quote); }
    }
    const own = mine.has(home) ? mine.get(home) || 4 : 0;
    if (homeNeed && homeNeed.rank === 0) good('language', tr`No ${inline(tr(languageName(home)))} needed`, homeNeed.quote);
    else if (!homeNeed && own < 4 && text.length > 300 && guessLang(text) === home) { score -= 10; warn('language', tr`The ad is written in ${inline(tr(languageName(home)))} and names no level`); }
  }

  // ---- experience, hours, visa
  const beginner = levels.length === 1 && levels[0] === 'entry';
  const years = profile.years ?? (beginner ? 0 : null);
  if (!levels.length && years != null && years < 4 && named.some((g) => g === 'senior' || g === 'lead') && !own.length) { score -= 12; warn('level', tr('A senior role, going by the title')); }
  // An English "Manager" in Brazil may look after a brand or a whole department. It is left out for nobody, but it is seldom a first job.
  else if (c.code === 'br' && beginner && !named.length && /\bmanager\b/i.test(title) && !/\bmanager\b/i.test(term)) { score -= 12; warn('level', tr('A senior role, going by the title')); }
  if (years != null && text) {
    YEARS.lastIndex = 0;
    let most = 0;
    let quote = '';
    for (const s of sentences(musts)) {
      const hits = c.code === 'br' && !BRAG_PT.test(s) ? [...s.matchAll(YEARS_PT)].map((m) => Object.assign(m, { n: +(m[1] || m[2]) })) : [];
      for (const m of [...s.matchAll(YEARS), ...hits]) {
        const n = m.n || (m[1] ? +m[1] : 3);
        if (n <= 15 && n > most && !PLUS.test(s)) { most = n; quote = quoteAt(s, m.index, m.index + m[0].length); }
      }
    }
    const gap = most - years;
    if (gap >= 3 || (beginner && gap >= 1 && most >= 3)) { score -= 22; cap = BELOW; bad('years', tr`Asks for about ${most} years of experience`, quote); }
    else if (gap >= 1) { score -= 10; warn('years', most === 1 ? tr`Asks for about ${most} year of experience` : tr`Asks for about ${most} years of experience`, quote); }
    else if (years === 0 && !most) {
      const some = first(EXPERIENCED, sentences(musts).filter((s) => !PLUS.test(s)).join('\n'));
      if (some) { score -= 10; warn('years', tr('Asks for experience in the field'), some.quote); }
    }
  }
  if (profile.maxHours != null && text) {
    const daily = c.code === 'br' ? first(DAILY_PT, text) : null;
    const h = first(HOURS, text) || (c.code === 'br' ? first(HOURS_PT, text) : null) || daily;
    const n = h ? +h.m[1] * (h === daily ? 5 : 1) : 0;
    if (n > profile.maxHours && n <= 60) { score -= 18; warn('hours', tr`${n} hours a week, your limit is ${profile.maxHours}`, h.quote); }
  }
  if (c.education && text) {
    const need = educationNeed(musts);
    if (need && need.rank === 4 && kind.kinds.includes('intern')) need.rank = 3;            // "Estágio de nível superior": for students, by law
    const have = educationRank(profile.education);
    if (need && !have) { if (need.rank >= 4) info('education', tr('Asks for a finished degree: say in your search how far you have studied'), need.quote); }
    else if (need && need.rank > have) {
      if (need.rank === 5 && have === 4) { score -= 12; warn('education', tr('Asks for a postgraduate course'), need.quote); }
      else { score -= 25; cap = BELOW; bad('education', need.rank >= 4 && have === 3 ? tr('Asks for a finished degree') : tr('Asks for more education than you have'), need.quote); }
    }
  }
  if (c.code === 'br') {
    const only = first(AFFIRM, title + '\n' + text);
    if (profile.pcd && reservedForPcd(job)) good('group', tr('Reserved for people with disabilities (PcD)'));
    else if (only && !/ou n[aã]o|sinalizad/i.test(only.quote)) warn('group', tr('Reserved for a group of people: check whether that includes you'), only.quote);
  }
  if (profile.needsVisa && text) {
    const no = first(NO_VISA, text);
    const yes = first(VISA_HELP, text);
    if (no) { score -= 20; cap = Math.min(cap, 64); bad('visa', tr('Seems to ask for an existing work permit'), no.quote); }
    else if (yes) good('visa', tr('Mentions help with a visa or relocation'), yes.quote);
  }

  if (place.unknown) info('place', place.vague ? tr`The ad only says “${place.vague}”: check the town before you apply` : tr('The ad does not say in which town the job is'));
  if (kind.open) info('kind', tr('Does not say what kind of job it is'));
  if (!text && !job.detail) info('read', tr('Judged by the title alone: read the ad'));
  else if (job.excerpt) info('read', namesDemands(text) ? tr('Judged from a short excerpt: read the full ad') : tr('Judged from a short excerpt that does not say what the job asks for: read the full ad'));
  score = Math.max(0, Math.min(cap, Math.round(score)));
  return { score, band: bandOf(score), out: '', kinds: kind.kinds, mode: work.mode, near: place.note || '', named: titlePts >= 38, reasons };
}

