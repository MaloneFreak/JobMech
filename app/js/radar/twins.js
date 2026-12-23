// One job, several adverts: job boards copy from each other and write words of their own behind the title. Here it is
// decided whether two adverts are for the same job. Two jobs taken for one would hide one of them, so a title that
// says more than the other needs a harmless reason for it, or texts that agree.
import { fold, cleanTitle } from './text.js';
import { readPlace, distanceKm } from './places.js';

const words = (s) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const same = (a, b) => a.length === b.length && a.every((w) => b.includes(w));
const within = (a, b) => a.length > 0 && a.length < b.length && a.every((w) => b.includes(w));

const LEGAL = /\bs[./]\s?a\b\.?/g;
const FORM = /\b(ltda|eireli|brasil|brazil|gmbh|ag|se|kg|kgaa|co|mbh|ug|e\.? ?v|inc|ltd|group|gruppe|grupo|deutschland|germany|holding|&)\b\.?/g;
const NAMELESS = /confidencia|anonym|nao (?:informad|divulgad)|vertraulich/;

const SHORT = { jr: 'junior', sr: 'senior', pl: 'pleno', aux: 'auxiliar', assist: 'assistente' };
const LITTLE = new Set('a o as os e de da do das dos em no na nos nas para por com the of and for in und fur im der die das den dem am zur zum'.split(' '));
const CUT = /\s+[-–—•·]+\s*|\s*[-–—•·]+\s+|\s*[|()[\]]+\s*|\s*[:,;]\s+|\s+\/\s+/;
const OPENING = /^\s*(?:vagas?(?: de emprego)?(?: de| para)?|contrata-?se|contratando|stellenangebot)(?!\p{L})\s*[:–-]?\s*/iu;

// What boards add without making it another job: what it asks for, the contract, how one works, a number.
const HARMLESS = /^(?:(?:com|c|ter|possuir|desejavel|necessario) )?(?:conhecimentos?|experiencia|vivencia|dominio|nocoes|ingles|espanhol|english|englisch)\b|^(?:clt|pj|efetiv[oa]|(?:vaga |modelo |trabalho )?(?:hibrid[oa]|remot[oa]|presencial)|100 (?:remot[oa]|presencial)|home office|inicio imediato|contratacao imediata|urgente|tempo integral|full time|hybrid|remote|on site|vollzeit|unbefristet|ab sofort|permanent|\d+ vagas?|vagas? abertas?)$|^(?:(?:vaga|ref|req|cod|codigo|id|job) )?[a-z]{0,4} ?\d{3,}$/;
// What does make it another job, however alike the texts are.
const APART = /\b(?:pcds?|deficien\w*|afirmativ\w*|exclusiv\w*|mulher\w*|negr[oa]s?|banco de (?:talentos|curriculos)|temporari\w*|noturn\w*|noite|madrugada|nacht\w*|\d+ ?x ?\d+|estagi\w*|aprendiz\w*|trainee|intern(?:ship)?|junior|pleno|senior|i{1,3}|iv|lider|gerente|coordenador\w*|intermitente|licenca|substitu\w*|teilzeit|part time|befristet|werkstudent\w*|praktik\w*|ausbildung|minijob\w*)\b/;

const AROUND = /(?<!\p{L})(?:e )?regi[aã]o(?: metropolitana)?(?: de| do| da)?(?!\p{L})/giu;

const read = new WeakMap();
/** An advert's employer and title in comparable words: { emp, main, more }. `more` is what stands behind a dash or in brackets, `raw` the same as it was written. */
function namesOf(j) {
  const known = read.get(j);
  if (known && known.title === j.title && known.company === j.company) return known;
  const parts = cleanTitle(j.title).replace(OPENING, '').split(CUT).map((raw) => ({ raw, list: words(raw).map((w) => SHORT[w] || w) })).filter((s) => s.list.length);
  const bare = (s) => { const t = s.filter((w) => !LITTLE.has(w)); return t.length ? t : s; };
  const r = { title: j.title, company: j.company, emp: words(fold(j.company).replace(LEGAL, ' ').replace(FORM, ' ')), main: bare(parts.length ? parts[0].list : []), more: parts.slice(1).map((s) => s.list.join(' ')), raw: Object.fromEntries(parts.map((s) => [s.list.join(' '), s.raw])) };
  read.set(j, r);
  return r;
}

const RUN = 5;
const runs = (text) => { const w = words(text); const out = new Set(); for (let i = 0; i + RUN <= w.length; i++) out.add(w.slice(i, i + RUN).join(' ')); return out; };
/** How much of the shorter text stands word for word in the other one, 0 to 1. A few words prove nothing: 0. */
export function shared(a, b) {
  const [x, y] = [runs(a), runs(b)].sort((p, q) => p.size - q.size);
  if (x.size < 25) return 0;
  let n = 0;
  for (const r of x) if (y.has(r)) n++;
  return n / x.size;
}
const AGREE = 0.6;

const points = (j, country) => (j.points && j.points.length ? j.points : readPlace(j.place, country).towns);
/** Two adverts name the same area, or one of them names none. */
function sameArea(a, b, country) {
  const x = points(a, country);
  const y = points(b, country);
  return !x.length || !y.length || x.some((p) => y.some((q) => distanceKm(p, q) < 25));
}

/** Whether two adverts are for one and the same job. */
export function sameJob(a, b, country = 'de') {
  const [x, y] = [namesOf(a), namesOf(b)];
  if (!x.emp.length || !y.emp.length || !x.main.length || !y.main.length) return false;
  const alike = same(x.emp, y.emp);
  if (!alike && !within(x.emp, y.emp) && !within(y.emp, x.emp)) return false;
  const [less, full, from] = x.main.length + x.more.length <= y.main.length + y.more.length ? [x, y, a] : [y, x, b];
  if (!same(less.main, full.main) && !within(less.main, full.main)) return false;
  if (!less.more.every((s) => full.more.includes(s))) return false;                      // both add something of their own
  const longer = same(less.main, full.main) ? [] : [full.main.filter((w) => !less.main.includes(w)).join(' ')];
  const added = [...longer, ...full.more.filter((s) => !less.more.includes(s))];
  if (added.some((s) => APART.test(s)) || !sameArea(a, b, country)) return false;
  const area = [...points(a, country), ...points(b, country)];
  const isPlace = (s) => { const r = readPlace(String(full.raw[s] || s).replace(AROUND, ' ').replace(/\bBH\b/, 'Belo Horizonte'), country); return r.towns.some((t) => area.some((p) => distanceKm(p, t) < 25)) || (!r.towns.length && r.states.length > 0 && s.length < 20); };
  const open = added.filter((s) => !HARMLESS.test(s) && !same(words(s), full.emp) && !within(words(s), full.emp) && !isPlace(s));
  // The same title at the same employer in the same area is one job, as is one with a harmless addition on another board.
  if (alike && !NAMELESS.test(x.emp.join(' ')) && (!added.length || (!open.length && a.source !== b.source))) return true;
  const text = fold(from.text || '');
  return open.every((s) => words(s).some((w) => w.length > 3 && text.includes(w))) && shared(a.text, b.text) >= AGREE;
}
