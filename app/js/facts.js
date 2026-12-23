// Compares the finished documents with the candidate's own material, by rule and without any AI: numbers, dates,
// lengths of time, employers, schools, degrees, certificates, language levels, tools and known gaps.
// Names and numbers can be looked up. Whether a sentence claims too much cannot, that is the job of the AI check.
import { fold, escapeRe } from './radar/text.js';
import { parseLanguages, levelRank, languageName } from './radar/profile.js';
import { tr } from './i18n.js';

const digitsOnly = (t) => t.replace(/[^\d]/g, '');
const list = (v) => (Array.isArray(v) ? v : []);

// ---------------------------------------------------------------------------------- material

const NO_ANSWER = /^\s*(?:no|nope|none|nein|nicht|kein\w*|noch nicht|n[aã]o|nenhum\w*|nunca|never|non|pas|aucun\w*|nada|ningun\w*|nessun\w*|nee|geen)\b(?!\s+(?:problem|worries))/i;

/** Splits "KNOWN GAPS" off the material: what the candidate does not have proves nothing. -> { mine, gaps } */
export function splitGaps(text) {
  const mine = [];
  const gaps = [];
  let inside = false;
  for (const line of String(text || '').split('\n')) {
    if (/^KNOWN GAPS\b/.test(line)) { inside = true; continue; }
    if (inside && /^- /.test(line)) { gaps.push(line.slice(2).trim()); continue; }
    inside = false;
    mine.push(line);
  }
  return { mine: mine.join('\n'), gaps };
}

/** What the answers for this application say: a question counts only together with an answer that is not a no. */
export function answersAsMaterial(app) {
  const mine = [app.extraNotes || ''];
  const gaps = [];
  for (const a of app.answers || []) {
    const said = String(a.a || '').trim();
    if (a.state === 'none' || (said.length < 60 && NO_ANSWER.test(said))) gaps.push([a.q, said].filter(Boolean).join(' '));
    else if (said && a.state !== 'skipped') mine.push(`${a.q}\n${said}`);
  }
  return { mine: mine.join('\n'), gaps };
}

/** A name is known when most of its words are, also with another ending: "Universidade de Hamburgo" and "Universität Hamburg". */
function lookup(text) {
  const f = fold(text);
  const set = new Set(f.match(/[\p{L}\p{N}]+/gu) || []);
  const starts = new Map();
  const near = (w, n) => {
    if (!starts.has(n)) starts.set(n, new Set([...set].filter((x) => x.length >= n).map((x) => x.slice(0, n))));
    return starts.get(n).has(w.slice(0, n));
  };
  return {
    text: f, set,
    says: (word) => new RegExp('(?<![\\p{L}\\p{N}])' + escapeRe(fold(word)) + '(?![\\p{L}\\p{N}])', 'u').test(f),
    /** share of the words that count: 0 to 1, or null when none of them does */
    share(name, ignore, prefix = 5) {
      const w = (fold(name).match(/[\p{L}\p{N}]+/gu) || []).filter((x) => x.length > 1 && !ignore.test(x));
      if (!w.length) return null;
      return w.filter((x) => set.has(x) || (x.length > prefix && near(x, prefix)) || (x.length >= 5 && f.includes(x))).length / w.length;
    },
  };
}

const COMPANY_WORDS = /^(?:gmbh|ag|kg|kgaa|ohg|ug|se|co|ev|mbh|ltda?|sa|me|epp|eireli|inc|llc|ltd|plc|corp|bv|nv|srl|spa|sas|sarl|group|gruppe|grupo|holding|und|the|and|der|die|das|de|da|do|dos|das|di|du|of)$/;
const SCHOOL_WORDS = /^(?:universi\w*|uni|facul\w*|hochschule|fachhochschule|fh|th|tu|schule|\w*schule|school|college|colegio|escola|escuela|ecole|liceo|gymnasium|institut\w*|akademie|academ\w*|state|federal|estadual|technische?|technical|tecnic\w*|applied|sciences?|wissenschaften|angewandte|centro|ensino|zu|am|an|der|die|das|des|de|da|do|dos|of|the|for|fur|in|e|y|et|und|and)$/;
const CERT_WORDS = /^(?:zertifi\w*|certific\w*|certifi\w*|kurs|course|curso|cours|corso|cursus|diplom\w*|training|schulung|seminar|workshop|weiterbildung|formacao|basic|basics|grundlagen|basico|avancado|advanced|fur|for|para|pour|per|voor|der|die|das|de|da|do|of|the|in|e|und|and|online)$/;

// ---------------------------------------------------------------------------------- numbers and time

const UNIT_YEAR = '(?:jahre?n?|years?|yrs?|anos?|ans?|annees?|anni|anno|jaar|jaren)';
const UNIT_MONTH = '(?:monate?n?|months?|mes(?:es)?|mois|mesi|mese|maand(?:en)?)';
const WORD_NUMBERS = [
  [2, 'zwei|two|dois|duas|deux|dos|due|twee'], [3, 'drei|three|tres|trois|tre|drie'], [4, 'vier|four|quatro|quatre|cuatro|quattro'], [5, 'funf|five|cinco|cinq|cinque|vijf'],
  [6, 'sechs|six|seis|sei|zes'], [7, 'sieben|seven|sete|sept|siete|sette|zeven'], [8, 'acht|eight|oito|huit|ocho|otto'], [9, 'neun|nine|nove|neuf|nueve|negen'],
  [10, 'zehn|ten|dez|dix|diez|dieci|tien'], [11, 'elf|eleven|onze|once|undici'], [12, 'zwolf|twelve|doze|douze|doce|dodici|twaalf'],
];

export function numberSet(text) {
  const set = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/\d[\d.,']*\d|\d/g)) {
    const d = digitsOnly(m[0]);
    if (d) set.add(d.replace(/^0+(?=\d)/, ''));
  }
  // years inside dates ("01.12.2026", "12/2027") count on their own
  for (const y of s.matchAll(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)) set.add(y[0]);
  const f = fold(s);
  for (const [n, re] of WORD_NUMBERS) if (n > 9 && new RegExp(`\\b(?:${re})\\b`).test(f)) set.add(String(n));
  return set;
}

const monthsOf = (v) => {
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(String(v || ''));
  if (m) return +m[1] * 12 + (m[2] ? +m[2] - 1 : 0);
  return v && !/^\d/.test(v) ? new Date().getFullYear() * 12 + new Date().getMonth() : null;
};

/**
 * Lengths of time that follow from the dates in the CV: "1 ano e 10 meses" is a correct sum, not an invention.
 * jobs: from the positions alone, which is what "years of experience" means. all: with the studies.
 */
function spansOf(cv) {
  const ranges = (l) => list(l).map((e) => [monthsOf(e.start), monthsOf(e.end)]).filter(([a, b]) => a != null && b != null && b >= a);
  const count = (spans) => {
    const years = new Set();
    const months = new Set();
    for (const n of spans.filter((x) => x > 0)) {
      for (const k of [n - 1, n, n + 1]) if (k > 0) { months.add(k); months.add(k % 12); }
      for (const y of [Math.floor(n / 12), Math.round(n / 12), Math.floor((n + 1) / 12)]) if (y > 0) years.add(y);
    }
    return { years, months };
  };
  const long = ([a, b]) => b - a;
  const work = ranges(cv.experience);
  // all positions together, once added up and once from the first day to the last
  const sums = work.length > 1 ? [work.reduce((n, r) => n + long(r), 0), Math.max(...work.map((r) => r[1])) - Math.min(...work.map((r) => r[0]))] : [];
  return { jobs: count([...work.map(long), ...sums]), all: count([...work.map(long), ...sums, ...ranges(cv.education).map(long)]) };
}

/** Lengths of time a text states: [{ n, unit, match }]. */
function statedSpans(text) {
  const out = [];
  const words = WORD_NUMBERS.map(([, re]) => re).join('|');
  const f = fold(text);
  for (const m of f.matchAll(new RegExp(`\\b(\\d{1,2}|${words})\\s*\\+?\\s*(${UNIT_YEAR}|${UNIT_MONTH})\\b`, 'g'))) {
    const n = /^\d/.test(m[1]) ? +m[1] : WORD_NUMBERS.find(([, re]) => new RegExp(`^(?:${re})$`).test(m[1]))[0];
    const work = /^[^.;]{0,30}(?:erfahrung|experi[ae]n|praxis|esperienza|ervaring)/.test(f.slice(m.index + m[0].length));
    out.push({ n, work, unit: new RegExp(`^${UNIT_YEAR}$`).test(m[2]) ? 'years' : 'months', digits: m[1], at: m.index });
  }
  return out;
}

// "im 5. Semester", "terceiro ano", "third year": which semester or year of the studies somebody says to be in.
const ORDINALS = [
  [1, 'ersten?|first|primeiro|primer|premiere?|primo'], [2, 'zweiten?|second|segundo|deuxieme|secondo'], [3, 'dritten?|third|terceiro|tercer|troisieme|terzo'],
  [4, 'vierten?|fourth|quarto|cuarto|quatrieme'], [5, 'funften?|fifth|quinto|cinquieme'], [6, 'sechsten?|sixth|sexto|sixieme|sesto'],
  [7, 'siebten?|seventh|setimo|septimo|septieme|settimo'], [8, 'achten?|eighth|oitavo|octavo|huitieme|ottavo'],
];
const STAGE = new RegExp(`\\b(?:(\\d{1,2})(?:\\.|st|nd|rd|th|o|a|º|ª|°|er|e|eme) ?|(${ORDINALS.map(([, re]) => re).join('|')}) )(fachsemester|semester|semestre|periodo|studienjahr|year|ano|annee|anno)\\b(?! (?:de|of|na|no|at|as|im|bei) (?:trabalho|empresa|work|the job|the company|experien|operac|funcao|cargo|beruf|job))`, 'g');
function statedStages(text) {
  return [...fold(text).matchAll(STAGE)].map((m) => ({
    n: m[1] ? +m[1] : ORDINALS.find(([, re]) => new RegExp(`^(?:${re})$`).test(m[2]))[0], unit: /sem|per/.test(m[3]) ? 'semester' : 'year', match: m[0], at: m.index,
  }));
}

/** How far the studies that are still running have come: { semester, year }, or null. */
function stageOf(cv) {
  const now = monthsOf('present');
  const e = list(cv.education).find((x) => { const [a, b] = [monthsOf(x.start), monthsOf(x.end)]; return a != null && a <= now && /^\d{4}-\d{2}/.test(x.start) && (b == null || b >= now - 1); });
  if (!e) return null;
  const m = now - monthsOf(e.start);
  return { semester: Math.floor(m / 6) + 1, year: Math.floor(m / 12) + 1, months: m };
}

/** Numbers in a text that neither the material nor simple arithmetic explains. */
export function unverifiedNumbers(text, known, spans = null, saidSpans = []) {
  const out = [];
  const explained = new Set();
  if (spans) {
    for (const s of statedSpans(text)) {
      const fine = spans[s.work ? 'jobs' : 'all'][s.unit].has(s.n) || saidSpans.some((k) => k.n === s.n && k.unit === s.unit);
      if (fine) explained.add(s.digits);
      else if (s.digits.length < 2 && s.unit === 'years') out.push(s.digits);            // "5 years of experience" is the classic invention
    }
  }
  for (const m of String(text || '').matchAll(/\d[\d.,'/-]*\d|\d/g)) {
    const raw = m[0];
    if (explained.has(raw)) continue;
    // dates are written differently in every language: only their year has to be in the material
    const date = /^(?:\d{1,2}[./-]\d{1,2}[./-](\d{4})|\d{1,2}[./](\d{4})|(\d{4})-\d{1,2}(?:-\d{1,2})?)$/.exec(raw);
    if (date) {
      const year = date[1] || date[2] || date[3];
      if (!known.has(year)) out.push(raw);
      continue;
    }
    if (/[/-]/.test(raw)) {
      // ranges and fractions such as 15-20 or 2/3: check each part on its own
      for (const part of raw.split(/[/-]/)) {
        const pd = digitsOnly(part).replace(/^0+(?=\d)/, '');
        if (pd.length >= 2 && !known.has(pd)) out.push(part);
      }
      continue;
    }
    const d = digitsOnly(raw).replace(/^0+(?=\d)/, '');
    const after = text.slice(m.index + raw.length, m.index + raw.length + 2);
    const isPct = /^\s?%/.test(after);
    if (d.length < 2 && !isPct) continue;
    if (known.has(d)) continue;
    // "200+" style and split thousands ("1 000") are tolerated when a nearby form is known
    if ([...known].some((k) => k.length >= 3 && (k.startsWith(d) || d.startsWith(k)) && Math.abs(k.length - d.length) <= 1)) continue;
    out.push(raw + (isPct ? '%' : ''));
  }
  return [...new Set(out)];
}

const MONTHS = [
  'jan(?:uar|uary|uari|eiro|vier)?|janner|enero|ene|gennaio|gen', 'feb(?:ruar|ruary|ruari|rero|braio)?|fev(?:ereiro|rier)?', 'mar(?:ch|co|zo|s|z)?|maerz|mrz|maart|mrt',
  'apr(?:il|ile)?|abr(?:il)?|avr(?:il)?', 'mai(?:o)?|may(?:o)?|maggio|mag|mei', 'jun(?:i|e|ho|io)?|juin|giugno|giu', 'jul(?:i|y|ho|io)?|juil(?:let)?|luglio|lug',
  'aug(?:ust|ustus)?|ago(?:sto)?|aout', 'sept?(?:ember|iembre|tembre)?|set(?:embro|tembre|iembre)?', 'oct(?:ober|ubre|obre)?|okt(?:ober)?|out(?:ubro)?|ott(?:obre)?',
  'nov(?:ember|embro|iembre|embre)?', 'dec(?:ember|embre)?|dez(?:ember|embro)?|dic(?:iembre|embre)?',
].map((m) => new RegExp(`\\b(?:${m})\\b\\.?`, 'g'));

/** The months the material names: { at: Set of "2024-10", vague: years with only a season or a semester next to them }. */
function monthsIn(text) {
  const f = fold(text);
  const at = new Set();
  const vague = new Set();
  const put = (y, m) => { const n = +m; if (n >= 1 && n <= 12) at.add(`${y}-${String(n).padStart(2, '0')}`); };
  for (const m of f.matchAll(/(?<!\d)(?:\d{1,2}[./-])?(\d{1,2})\s?[./-]\s?((?:19|20)\d{2})(?!\d)/g)) put(m[2], m[1]);
  for (const m of f.matchAll(/(?<!\d)((?:19|20)\d{2})[-/.](\d{1,2})(?!\d)/g)) put(m[1], m[2]);
  for (const m of f.matchAll(/(?<![\d./])(\d{1,2})[/.](\d{2})(?![\d./])/g)) put(+m[2] < 60 ? '20' + m[2] : '19' + m[2], m[1]);
  for (const m of f.matchAll(/(?<!\d)(\d{1,2})\s?(?:-|bis|to|a|ate|until)\s?\d{1,2}[./]((?:19|20)\d{2})/g)) put(m[2], m[1]);                // "03 - 08/2022"
  MONTHS.forEach((re, i) => { for (const m of f.matchAll(re)) { const y = /^[^\n;]{0,28}?((?:19|20)\d{2})(?!\d)/.exec(f.slice(m.index + m[0].length)); if (y) put(y[1], i + 1); } });
  for (const m of f.matchAll(/(?:semest|trimest|quart|season|summer|winter|spring|\bfall\b|autumn|sommer|fruhjahr|fruhling|herbst|verao|inverno|outono|primavera|\bws\b|\bss\b|\bwise\b|\bsose\b|anfang|ende|mitte|inicio|final|meados|early|late|end of|debut|fin )[^\n;]{0,24}?((?:19|20)\d{2})/g)) vague.add(m[1]);
  return { at, vague };
}

// ---------------------------------------------------------------------------------- tools, ranks, degrees

/** Names of tools that are written like ordinary words, so that "Python" is recognised as well as "SAP". */
const TOOLS = /\b(?:python|java|javascript|typescript|kotlin|swift|scala|ruby|php|golang|rust|matlab|stata|spss|eviews|looker|tableau|power bi|power query|power apps|qlik(?:view|sense)?|excel|vba|powerpoint|outlook|access|sharepoint|salesforce|hubspot|zendesk|datev|sage|navision|odoo|totvs|protheus|oracle|sap|jira|confluence|trello|asana|notion|figma|sketch|photoshop|illustrator|indesign|premiere|canva|autocad|revit|solidworks|catia|docker|kubernetes|terraform|ansible|jenkins|git|github|gitlab|linux|unix|azure|aws|gcp|databricks|snowflake|airflow|spark|hadoop|kafka|sql|mysql|postgresql|mongodb|pandas|numpy|tensorflow|pytorch|react|angular|django|flask|spring boot|wordpress|shopify|magento|google analytics|google ads|bloomberg|refinitiv|alteryx|knime|minitab|labview|scrum|kanban|six sigma|itil|prince2)\b/gi;
const isTool = (word) => new RegExp(`^(?:${TOOLS.source})$`, 'i').test(word);
export const toolLike = (k) => /[A-Z]{2,}|[a-z][A-Z]|\d|[+#.]/.test(k);
const VENDOR = /^(?:microsoft|ms|google|adobe|apache|amazon|oracle|office|suite|cloud|software|tools?|system\w*|sistemas?|programm\w*)$/;

const RANKS = [
  [/\b(?:senior|pleno senior|sr)\b/, /\b(?:senior|sr)\b/],
  [/\b(?:team ?lead\w*|teamleit\w*|lead|lider\w*|chefe|chef|head|leiter\w*|leitung|\w+leiter\w*|supervisor\w*|coordena\w*|coordinator|koordinator\w*)\b/, /\b(?:\w*lead\w*|lider\w*|led|chefe|chef|head|\w*leit\w*|supervis\w*|coordena\w*|coordina\w*|koordin\w*|gefuhrt|verantwort\w*|responsa\w*|manag\w*|gerent\w*)\b/],
  [/\b(?:manager\w*|gerente|gestor\w*|geschaftsfuhr\w*|diretor\w*|director\w*|direktor\w*)\b/, /\b(?:manag\w*|gerent\w*|gerenci\w*|gestor\w*|gestao|geschaftsfuhr\w*|diret\w*|direct\w*|direkt\w*|leit\w*|responsa\w*)\b/],
];
const DEGREES = [
  [/\b(?:ph\.? ?d|doktor\w*|doutor\w*|doctora\w*|promotion)\b/, /\b(?:ph\.? ?d|dr|doktor\w*|doutor\w*|doctor\w*|promo\w*|dissert\w*)\b/],
  [/\b(?:master|mestr\w*|maestria|m\. ?sc|msc|magister|mba)\b/, /\b(?:master\w*|mestr\w*|maestria|m\. ?sc|msc|m\. ?a|magist\w*|mba|diplom\w*|pos-?gradua\w*)\b/],
  [/\b(?:bachelor|bacharel\w*|b\. ?sc|bsc)\b/, /\b(?:bachelor\w*|bacharel\w*|b\. ?sc|bsc|b\. ?a|b\. ?eng|ba|licenci\w*|gradua\w*|superior|diplom\w*|studi\w*|stud\w*|universi\w*|facul\w*|degree|undergrad\w*|grado|licence|laurea)\b/],
];

// "I would like to learn Python" and "SAP is still new to me" claim nothing. Each language has words of its own for it:
// the Portuguese "no" means "in the".
const NOT_CLAIMED = {
  en: /\b(?:no|not|never|yet|without|learn\w*|wants?|eager|willing|interested|would like|your|the posting|the role|the position|new to me)\b/,
  de: /\b(?:nicht|noch|kein\w*|ohne|bisher|lern\w*|einarbeit\w*|einzuarbeit\w*|aneign\w*|vertief\w*|gerne|interess\w*|bereit|mochte|ihr\w*|(?:der|die) stelle|fur mich [^.]{0,16}neu|neu fur mich)\b/,
  pt: /\b(?:nao|ainda|sem|nunca|nenhum\w*|aprend\w*|desenvolver|aprofundar|gostaria|quero|interess\w*|vossa|voces|sua equipe|seu time|[da] vaga|o anuncio|para mim)\b/,
  fr: /\b(?:pas|jamais|sans|encore|aucun\w*|apprendre|interess\w*|souhait\w*|voudrais|votre|vos|le poste)\b/,
  es: /\b(?:no|nunca|sin|todavia|aun|ningun\w*|aprender|gustaria|quiero|interes\w*|vuestr\w*|su equipo|el puesto)\b/,
  it: /\b(?:non|mai|senza|ancora|nessun\w*|imparar\w*|vorrei|interess\w*|vostr\w*|la posizione)\b/,
  nl: /\b(?:niet|geen|nooit|zonder|nog|leren|graag|interess\w*|jullie|uw|de functie)\b/,
};
const sentenceWith = (text, word) => {
  const f = fold(text);
  const at = f.indexOf(fold(word));
  if (at < 0) return f;
  const from = Math.max(f.lastIndexOf('. ', at), f.lastIndexOf('; ', at), f.lastIndexOf('? ', at)) + 1;
  const to = f.slice(at).search(/[.;?](?:\s|$)/);
  return f.slice(from, to < 0 ? undefined : at + to);
};

// ---------------------------------------------------------------------------------- document language

const COMMON = {
  en: 'the and of to in with for my at is was have this from by on as an i',
  de: 'und der die das mit fur in den von im zu bei ist eine ich auf als sowie des dem war',
  pt: 'e de do da em com para uma um na no que os as por ao minha meu nos pela pelo',
  fr: 'et de la le les des en du une un pour dans avec au sur mon ma que je par',
  es: 'y de la el en los las con para una un del por mi al que como lo',
  it: 'e di il la in per con un una del della nel che le i mio mia al dei',
  nl: 'en de het een van in met voor op bij is ik mijn aan als te die naar',
};
const COMMON_SETS = Object.fromEntries(Object.entries(COMMON).map(([k, v]) => [k, new Set(v.split(' '))]));

/** The language a text is written in, or '' when that is not clear. */
export function languageOf(text) {
  const w = fold(text).match(/\p{L}+/gu) || [];
  if (w.length < 12) return '';
  const score = Object.entries(COMMON_SETS).map(([k, set]) => [k, w.filter((x) => set.has(x)).length]).sort((a, b) => b[1] - a[1]);
  return score[0][1] >= Math.max(3, w.length * 0.14) && score[0][1] >= score[1][1] * 1.35 ? score[0][0] : '';
}

// ---------------------------------------------------------------------------------- the check

const cache = { key: '', value: null };
/** Everything that is looked up in the material, prepared once and kept while the material stays the same. */
function prepare(sources) {
  const key = sources.candidate + '\u0000' + (sources.gaps || []).join('\n') + '\u0000' + (sources.job || '');
  if (cache.key === key && cache.value) return cache.value;
  const langs = new Map();
  for (const part of String(sources.candidate).split(/[,;\n.|/]+|\s(?:und|and|e|y|et)\s/)) {
    for (const l of parseLanguages(part)) langs.set(l.code, Math.max(langs.get(l.code) || 0, levelRank(l.level)));
  }
  cache.key = key;
  cache.value = {
    mine: lookup(sources.candidate), known: numberSet(sources.candidate), job: numberSet(sources.job), said: statedSpans(sources.candidate), months: monthsIn(sources.candidate), langs,
  };
  return cache.value;
}

/**
 * fields: field id -> text. sources: { candidate, gaps, job, others }.
 * -> [{ path, altPath, kind, match, message }]. Kinds: number, date, employer, role, school, degree, certificate, language, claim, gap, other, doclang.
 */
export function checkFacts(app, fields, sources) {
  const { mine, known, job, said, months, langs } = prepare(sources);
  const cv = app.cv || {};
  const spans = spansOf(cv);
  const stage = stageOf(cv);
  const saidStages = stage ? statedStages(sources.candidate || '') : [];
  const flags = [];
  const add = (path, kind, match, message, more = {}) => { if (!flags.some((f) => f.path === path && f.match === match)) flags.push({ path, kind, match, message, ...more }); };

  // ---- numbers. The letter may quote the posting (start, hours, reference number); a length of experience may not come from it.
  for (const [path, text] of Object.entries(fields)) {
    if (/\.label$|\.salutation$|\.closing$/.test(path)) continue;
    const letter = path.startsWith('letter.');
    // which semester it is follows from the start of the studies; models get this sum wrong surprisingly often
    for (const x of stage ? statedStages(text) : []) {
      const near = x.unit === 'semester' ? Math.abs(x.n - stage.semester) <= 1 : x.n === stage.year || (x.n === stage.year - 1 && stage.months % 12 < 3) || (x.n === stage.year + 1 && stage.months % 12 > 8);
      if (near || saidStages.some((k) => k.n === x.n && k.unit === x.unit)) continue;
      const shown = fold(text).length === text.length ? text.slice(x.at, x.at + x.match.length) : x.match;
      add(path, 'number', shown, tr`"${shown}" does not fit the start of these studies. Check it.`);
    }
    for (const n of unverifiedNumbers(text, known, spans, said)) {
      const d = digitsOnly(n).replace(/^0+(?=\d)/, '');
      const span = statedSpans(text).some((s) => String(s.n) === d);
      if (!span && letter && (job.has(d) || job.has((/(?:19|20)\d{2}/.exec(n) || [''])[0]))) continue;
      add(path, 'number', n, job.has(d)
        ? tr`"${n}" stands in the posting, but not in your material. Make sure it is true for you.`
        : tr`"${n}" is not in your material. Check it.`);
    }
  }

  // ---- positions and education
  const dates = (e, path, altPath) => {
    for (const v of [e.start, e.end, e.period]) {
      for (const y of String(v || '').match(/\b(19|20)\d{2}\b/g) || []) {
        if (!known.has(y)) add(path, 'date', y, tr`The year ${y} is not in your material. Check the dates.`, { altPath });
      }
      const m = /^(\d{4})-(\d{2})$/.exec(String(v || ''));
      if (m && known.has(m[1]) && !months.at.has(v) && !months.vague.has(m[1])) add(path, 'date', `${m[2]}/${m[1]}`, tr`The month ${m[2] + '/' + m[1]} is not in your material. Check the dates.`, { altPath });
    }
  };
  list(cv.experience).forEach((e, i) => {
    const base = `cv.experience.${i}`;
    dates(e, base + '.role');
    const share = mine.share(e.company, COMPANY_WORDS);
    if (e.company && share != null && share < 0.5) add(base + '.company', 'employer', e.company, tr`The employer "${e.company}" is not in your material.`);
    const role = fold(e.role);
    for (const [claims, proof] of RANKS) {
      const m = claims.exec(role);
      if (m && !proof.test(mine.text)) add(base + '.role', 'role', e.role, tr`Your material does not name you "${e.role}". Check the title.`);
    }
  });
  list(cv.education).forEach((e, i) => {
    const base = `cv.education.${i}`;
    dates(e, base + '.degree', base + '.institution');
    const share = mine.share(e.institution, SCHOOL_WORDS, 3);
    if (share != null && share < 0.5) add(base + '.institution', 'school', e.institution, tr`"${e.institution}" is not in your material. Check your education.`);
    const degree = fold(e.degree);
    for (const [claims, proof] of DEGREES) if (claims.test(degree) && !proof.test(mine.text)) add(base + '.degree', 'degree', e.degree, tr`Your material does not mention the degree "${e.degree}".`);
  });
  list(cv.certifications).forEach((c, i) => {
    const share = mine.share(c.name, CERT_WORDS);
    if (share != null && share < 0.5) add(`cv.certifications.${i}.name`, 'certificate', c.name, tr`The certificate "${c.name}" is not in your material.`);
  });

  // ---- languages
  for (const [i, l] of list(cv.languages).entries()) {
    const [found] = parseLanguages(`${String(l.name).replace(/[,;]/g, ' ')} ${String(l.level).replace(/[,;]/g, ' ')}`);
    if (!found) continue;
    const path = `cv.languages.${i}.name`;
    const have = langs.get(found.code);
    const label = [l.name, l.level].filter(Boolean).join(' ');
    if (have === undefined) add(path, 'language', label, tr`${tr(languageName(found.code))} is not among the languages in your material.`);
    else if (have > 0 && levelRank(found.level) > have) add(path, 'language', label, tr`"${label}" is more than your material says.`);
  }

  // ---- tools and known gaps
  const gapTools = new Map();
  for (const g of sources.gaps || []) {
    for (const t of String(g).match(/[\p{L}\p{N}+#.]+/gu) || []) {
      const word = t.replace(/\.+$/, '');
      if (word.length > 1 && (toolLike(word) || isTool(word)) && !mine.says(word)) gapTools.set(fold(word), word);
    }
  }
  const claims = (path, word, unless) => {
    if (!word || mine.says(word) || unless) return;
    if (NOT_CLAIMED[app.language] && NOT_CLAIMED[app.language].test(sentenceWith(fields[path], word))) return;
    if (flags.some((f) => f.path === path && f.match !== word && fold(f.match).includes(fold(word)))) return;
    if (gapTools.has(fold(word))) add(path, 'gap', word, tr`"${word}" is on your list of things you do not have. Check this passage.`);
    else add(path, 'claim', word, tr`"${word}" is mentioned, but your material never names it. Make sure the sentence is true.`);
  };
  const an = (app.job && app.job.analysis) || {};
  const wanted = list(an.keywords).filter((k) => k && toolLike(k));
  for (const [path, text] of Object.entries(fields)) {
    if (/\.label$|\.salutation$|\.closing$|\.subject$|\.recipient\./.test(path)) continue;
    const f = fold(text).replace(/[\s\-_/]+/g, ' ');
    for (const k of wanted) if (f.includes(fold(k).replace(/[\s\-_/]+/g, ' ')) && !mine.text.replace(/[\s\-_/]+/g, ' ').includes(fold(k).replace(/[\s\-_/]+/g, ' '))) claims(path, k, (mine.share(k, VENDOR) || 0) >= 0.5);
    for (const m of text.matchAll(TOOLS)) claims(path, m[0]);
    for (const [, word] of gapTools) if (new RegExp('(?<![\\p{L}\\p{N}])' + escapeRe(word) + '(?![\\p{L}\\p{N}])', 'u').test(text)) claims(path, word);
    if (/^cv\.skills\.\d+\.items$/.test(path)) {
      for (const item of text.split(/[,;()]/).map((x) => x.trim()).filter((x) => x && toolLike(x))) {
        const share = mine.share(item, VENDOR);
        if (share != null && share < 0.5) claims(path, item);
      }
    }
  }

  // ---- another employer's name, left over from an earlier application
  const here = fold(app.company);
  for (const name of new Set(sources.others || [])) {
    const f = fold(name);
    if (f.length < 4 || f === here || here.includes(f) || f.includes(here) && here || mine.says(name)) continue;
    for (const [path, text] of Object.entries(fields)) {
      if (path.startsWith('letter.') && new RegExp('(?<![\\p{L}\\p{N}])' + escapeRe(f) + '(?![\\p{L}\\p{N}])', 'u').test(fold(text))) add(path, 'other', name, tr`This names ${name}, the employer of another application.`);
    }
  }

  // ---- text in the wrong language
  if (COMMON[app.language]) {
    for (const [path, text] of Object.entries(fields)) {
      const found = languageOf(text);
      if (found && found !== app.language) add(path, 'doclang', text.slice(0, 60), tr('This passage is not in the language of the document.'));
    }
  }
  return flags;
}

/** The kinds that say: this may not be true. */
export const FACT_KINDS = /^(?:number|date|employer|role|school|degree|certificate|language|claim|gap|other|ai)$/;

/** Supported numbers and names a text holds, to see whether a rewrite lost one of them. */
export function anchorsOf(text, sources) {
  const { mine, known } = prepare(sources);
  const out = new Set();
  for (const m of String(text || '').matchAll(/\d[\d.,']*\d|\d/g)) { const d = digitsOnly(m[0]).replace(/^0+(?=\d)/, ''); if (d.length > 1 && known.has(d)) out.add(d); }
  for (const m of String(text || '').matchAll(TOOLS)) if (mine.says(m[0])) out.add(fold(m[0]));
  for (const m of String(text || '').matchAll(/(?<![\p{L}\p{N}])[A-ZÄÖÜ]{2,}(?![\p{L}])/gu)) if (mine.says(m[0])) out.add(fold(m[0]));
  return out;
}
