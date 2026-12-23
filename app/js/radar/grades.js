// Career levels: which one an advert is for, and which ones somebody wants. A level counts only when the advert names
// it: "Analista SR", "Assistente", "Head of", "Buscamos um Analista de Marketing Pleno". An advert that names none is for
// anybody, so nothing is said about it.
import { fold, sentences, quoteAt } from './text.js';
import { tr } from '../i18n.js';

export const GRADES = [
  { id: 'entry', label: tr('Entry level (junior, assistant)') },
  { id: 'mid', label: tr('Experienced (mid-level)') },
  { id: 'senior', label: tr('Senior') },
  { id: 'lead', label: tr('Lead or manager') },
];
export const gradeLabel = (id) => (GRADES.find((g) => g.id === id) || { label: id }).label;

// `rank` names the level itself and always decides. `role` is a job that belongs to a level, the first one in the title:
// an "Assistente da Gerente" is an assistant. `number` is for countries that count: "Analista II".
const WORDS = {
  de: {
    rank: [['entry', /\b(?:junior|jr|entry[- ]level|berufseinsteiger\w*|berufseinstieg|absolvent\w*|graduate)\b/g], ['senior', /\b(?:senior|sr)\b|\b(?:staff|principal) (?=(?:\w+ ){0,2}\w*(?:engineer|developer|scientist|designer|architect|product))/g]],
    role: [['entry', /\b(?:trainee|praktik\w*|internship|intern|werkstudent\w*|working student|azubi|auszubildende\w*|ausbildung|aushilfe)\b/], ['lead', /\b(?:lead(?! gen)|head of|director|direktor\w*|leiter(?:in)?|leitung|teamleit\w*|abteilungsleit\w*|bereichsleit\w*)\b/]],
  },
  br: {
    rank: [['entry', /\b(?:junior|jr|iniciante|trainee|entry[- ]level)\b/g], ['mid', /\b(?:plen[oa]|pl|mid-?level)\b/g], ['senior', /\b(?:senior|sr)\b/g]],
    role: [['entry', /\b(?:estagi\w*|interns?|internship|(?:jovem |menor )?aprendiz\w*|auxiliar|assistente(?! social)|ajudante)\b/], ['senior', /\bespecialista\b|\b(?:staff|principal) (?=(?:\w+ ){0,2}\w*(?:engineer|developer|scientist|designer|product))/],
      ['lead', /\b(?:gerente|coordenadora?|supervisora?|diretora?|lider|chefe|encarregad[oa]|head|director|superintendente|chief|leader|lead(?! (?:gen|scor|nurtur|manag|qualif))|vp)\b/]],
    number: true,
  },
};
const wordsOf = (country) => WORDS[country] || WORDS.de;
const NUMBER = { i: 'entry', ii: 'mid', iii: 'senior', iv: 'senior' };

/** Levels that some words name, in the order of GRADES. "Analista Jr/Pl" is for two. */
function ranksIn(text, L) {
  return L.rank.filter(([, re]) => { re.lastIndex = 0; return re.test(text); }).map(([id]) => id);
}

/** The levels a job title names: [] when it names none. */
export function gradesOf(title, country = 'de') {
  const L = wordsOf(country);
  const t = fold(title).replace(/\((?:a|o|as|os)\)/g, '').replace(/([a-z])\/a\b/g, '$1');
  const roles = L.role.map(([id, re]) => ({ id, m: re.exec(t) })).filter((x) => x.m).sort((a, b) => a.m.index - b.m.index);
  if (roles.length && roles[0].id === 'lead') return ['lead'];
  const ranks = ranksIn(t, L);
  if (ranks.length) return ranks;
  if (roles.length) return [roles[0].id];
  if (L.number) {                                              // "Analista de Marketing II - Matriz"; not "Shopping Pátio II"
    const m = /^[^-–|(/,]*?\s(i{1,3}|iv)(?:\s*\/\s*(i{1,3}|iv))?\s*(?:[-–|(/,]|$)/.exec(t);
    if (m) return [...new Set([m[1], m[2]].filter(Boolean).map((n) => NUMBER[n]))];
  }
  return [];
}

// Where the text says for which level somebody is wanted. "Reporta ao gerente sênior" does not.
const STATED = /(?:^|[\s(])(?:n[ií]vel(?: d[aeo] (?:vaga|cargo|senioridade))?|senioridade|seniority|karrierestufe|career level)\s*[:–-]?\s*((?:j[uú]nior|jr|plen[oa]|pl|s[eê]nior|sr|mid-?level|entry[- ]level|berufseinsteiger)[^.;\n]{0,24})/iu;
const WANTED = /em busca de|buscamos|procuramos|contratando|contratamos|selecionando|(?:posi[cç][aã]o|vaga|cargo|fun[cç][aã]o|oportunidade) (?:de|para)|looking for|hiring|seeking|wir suchen|suchen wir/iu;
const NAMED = /(?:analista|assistente|auxiliar|consultora?|desenvolvedora?|programadora?|engenheir[oa]|t[eé]cnic[oa]|designer|vendedora?|enfermeir[oa]|contadora?|advogad[oa]|cientista|arquitet[oa]|compradora?|professora?|profissional|developer|engineer|analyst|manager)(?:\([ao]\))?[^.;:\n]{0,48}?(?<!\p{L})((?:j[uú]nior|jr|plen[oa]|pl|s[eê]nior|sr)(?!\p{L})[^.;:\n]{0,16})|(?:looking for|hiring|seeking|wir suchen|suchen wir)[^.;:\n]{0,30}?(?<!\p{L})((?:junior|senior)(?!\p{L}))/iu;

/** The level the text asks for: { grades, quote } or null. Only the beginning is read, where the job is introduced, and lines like "Nível: Pleno". */
export function gradeInText(text, country = 'de') {
  const L = wordsOf(country);
  let read = 0;
  for (const s of sentences(text)) {
    read += s.length;
    const m = STATED.exec(s) || (read < 3000 && WANTED.test(s) ? NAMED.exec(s) : null);
    if (!m) continue;
    const grades = ranksIn(fold(m[1] || m[2]), L);
    if (grades.length) return { grades, quote: quoteAt(s, m.index, m.index + m[0].length) };
  }
  return null;
}

const ENTRY_WISH = /n[ií]ve(?:l|is) (?:inicia(?:l|is)|j[uú]nior|de entrada)|in[ií]cio de carreira|iniciante|primeiro emprego|sem experi[eê]ncia|entry[- ]level|first job|no experience|berufseinst|einstiegs|erster job|ohne (?:berufs)?erfahrung/i;

const NOT = /\b(?:nao|nada de|nenhum\w*|nem|exceto|(?<!pelo |ao )menos|evit\w+|sem (?!experi)|no (?=senior|junior|mid|lead|manag|entry)|not|never|without|except|don'?t|kein\w*|nicht|ohne (?!(?:berufs)?erfahrung))/;
const BUT = /\b(?:quero|busco|procuro|prefiro|apenas|somente|so|mas|want|looking for|prefer|only|just|but|suche|mochte|nur|sondern|aber)\b/;
const LEAD_WISH = /\b(?:gerent\w*|gerenci\w*|coordena\w*|supervis\w*|lider\w*|chefia|lead\w*|manage\w*|leit(?:er|ung)\w*|fuhrung\w*)/;

/** What somebody's own words say about levels: { yes, no }. "Níveis iniciais, nada de sênior ou gerência" wants one and rules out two. */
function levelsWished(wishes, L) {
  const found = { yes: new Set(), no: new Set() };
  for (const sentence of String(wishes || '').split(/[.!;\n]+/)) {
    let no = false;                                            // "nada de sênior, pleno ou gerente": it holds until something is wanted again
    for (const part of sentence.split(/,|\b(?=(?:mas|but|aber|sondern)\b)/)) {
      const t = fold(part);
      no = NOT.test(t) || (no && !BUT.test(t));
      const names = [...ranksIn(t, L), ...(ENTRY_WISH.test(part) ? ['entry'] : []), ...(no && LEAD_WISH.test(t) ? ['lead'] : [])];      // "uma boa liderança" is no wish to lead
      for (const id of names) found[no ? 'no' : 'yes'].add(id);
    }
  }
  return found;
}

/**
 * The levels that go with a search that does not name any: from the user's own words, else from how far they are.
 * [] means every level. Only for searches of an older JobMech and for gaps in what the AI proposes; the form shows the
 * result, and what the user chooses there stays.
 */
export function suggestGrades({ country = 'de', titles = [], wishes = '', types = [], years = null, education = '' }) {
  const L = wordsOf(country);
  const own = levelsWished(wishes, L);
  const every = GRADES.map((g) => g.id);
  const said = [...titles.flatMap((t) => gradesOf(t, country)), ...own.yes];
  if (said.length) return every.filter((id) => said.includes(id));
  const learns = education === 'cursando' || (types.length && types.every((t) => ['student', 'intern', 'trainee', 'apprentice', 'mini'].includes(t)));
  const fits = learns || years === 0 ? ['entry'] : years != null && years < 4 ? ['entry', 'mid'] : own.no.size ? every : [];
  return fits.filter((id) => !own.no.has(id));
}
