// Pay. "Estágio só com bolsa acima de R$ 2.000 ou VR acima de R$ 1.000" is a clear demand, and most ads for interns name
// their sums. They are compared here, as numbers: language models, small ones above all, overlook the "or", take the meal
// allowance for the pay and hold it against an ad that it names no sum.
import { sentences, quoteAt } from './text.js';

// "R$ 1.500,00", "R$ 2,5 mil", "1.800 €", "EUR 45.000", "2 mil reais", and "Bolsa auxílio de 1.100,00"
const NUM = '\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d+(?:[.,]\\d{1,2})?(?!\\d)';
const MIL = '\\s*(?:mil|k)(?!\\p{L})';
const NAMES = '(?:bolsa|sal[aá]rio|remunera[cç][aã]o|(?<!\\p{L})(?:vr|va)(?!\\p{L})|vale[- ]\\p{L}+|ticket|ganhar|receber)';
const MONEY = new RegExp(`(?:r\\$|€|(?<!\\p{L})eur(?:os?)?(?!\\p{L}))\\s*:?\\s*(${NUM})(${MIL})?|(?<![\\d.,])(${NUM})(${MIL})?\\s*(?:€|eur(?:os?)?(?!\\p{L})|reais(?!\\p{L}))|(?<=${NAMES}[^\\d\\n.;$€]{0,24})(\\d{1,3}(?:\\.\\d{3})*,\\d{2})(?!\\d)`, 'giu');
const UP_TO = new RegExp(`^\\s*(?:a|à|á|at[eé]|e|-|–|bis|to|and|und)\\s*(?:r\\$|€|eur)?\\s*(${NUM})(${MIL})?(?!\\s*(?:%|h|x|anos?|dias?|meses|jahre))`, 'iu');
const MILLIONS = /^\s*(?:milh|bilh|mi(?!\p{L})|bi(?!\p{L})|mio|mrd|million|billion)/iu;

// What a sum stands for is said right before it, seldom right after: "R$ 400,00 de auxílio transporte", "50 € Zuschuss".
const LABEL = new RegExp([
  '(?<other>bolsas? (?:de estudos?|integra|parcia|fam[ií]lia)|sal[aá]rio[- ]fam[ií]lia|(?<!bolsa[- ]?)aux[ií]lio[- ](?!refei|aliment|(?:de|no|na)(?!\\p{L}))\\p{L}+|vale[- ]?(?!refei|aliment|(?:de|no|na)(?!\\p{L}))\\p{L}+|transporte|combust[ií]vel|mobilidade|creche|cesta b[aá]sica|presente|insalubridade|periculosidade|plano de|conv[eê]nio|seguro|comiss[aã]o|comiss[oõ]es|pr[eê]mio|premia[cç][aã]o|b[oô]nus|\\bplr?\\b|faturamento|receita|investimento|home[- ]?office|ajuda de custo|provision|umsatz|revenue|zuschuss|gutschein|sachbezug|pr[aä]mie|zulage|budget|fahrtkosten|(?:urlaubs|weihnachts|kinder)geld)',
  '(?<pay>bolsa|sal[aá]ri|remunera|totalizando|gehalt|verg[uü]tung|lohn|verdien|entgelt|stipend|salary|wage|(?<!\\p{L})pay(?!\\p{L})|compensation)',
  '(?<meal>(?<!\\p{L})(?:vr|va)(?!\\p{L})|refei[cç]|alimenta[cç]|(?<!\\p{L})ticket(?!\\p{L})|meal)',
].join('|'), 'giu');
const labelsIn = (s) => [...s.matchAll(LABEL)].map((m) => ({ kind: Object.keys(m.groups).find((k) => m.groups[k]), end: m.index + m[0].length }));
const kindOf = (s) => (labelsIn(s).pop() || { kind: '' }).kind;
const VOUCHER = /(?<!\p{L})(?:vr|va)(?!\p{L})|(?:vale|aux[ií]lio|ticket)[- ]?(?:refei|aliment)/iu;

const amount = (s, mil) => {
  const m = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(s);            // one or two digits after the last mark are cents, three are thousands
  return (Number(m[1].replace(/\D/g, '')) + (m[2] ? Number(m[2].padEnd(2, '0')) / 100 : 0)) * (mil ? 1000 : 1);
};
const GROSS = '^\\s*(?:(?:brutt?[oa]s?|gross|netto|l[ií]quidos?)[ ,]*)?';
const HOURLY = new RegExp(GROSS + '(?:\\/|por|an?|per|pro|p\\/|die|in der|je)?\\s*(?:h(?!\\p{L})|hora|hour|stunde|std)', 'iu');
const MONTHLY = new RegExp(GROSS + '(?:\\/|por|ao|an?|per|pro|p\\/|im)?\\s*(?:m[eê]s|mensa|month|monat)', 'iu');
const YEARLY = /^[^.;\n]{0,24}?(?:\/|por|ao|per|pro|im|a)\s*(?:ano|year|jahr)|^\s*(?:brutto |gross )?(?:anua|annual|p\. ?a\b|j[aä]hrlich)/iu;
const EXTRA = /benef[ií]ci|cart[aã]o|benefit|karte/i;
const DAYS = 22;                       // working days in a month: a meal allowance is mostly named by the day

/**
 * Every sum in a sentence: { kind: "pay" | "meal" | "other" | "", per: "month" | "hour", sum, top, named, at, end, before, after }.
 * top: the upper end of a range. named: the figure as it stands there. carry: what the line above was about.
 */
function sumsIn(s, carry = '') {
  const list = [];
  let from = 0;
  let kind = carry;
  for (const m of s.matchAll(MONEY)) {
    const after = s.slice(m.index + m[0].length);
    if (MILLIONS.test(after)) continue;
    const before = s.slice(from, m.index);
    const told = /^\s*(?:brut[oa]s? |mensais |por m[eê]s )?(?:de|em|for|as|an)\s[^\d.;,]{2,28}|^ \p{L}{0,16}(?:zuschuss|gutschein|sachbezug|pr[aä]mie|b[oô]nus|zulage|geld)/iu.exec(after);
    const label = kindOf(before.slice(-90));
    const behind = label || !told ? null : labelsIn(told[0])[0];
    kind = label || (behind && behind.kind) || kind;
    const named = amount(m[1] || m[3] || m[5], m[2] || m[4]);
    let sum = named;
    const range = UP_TO.exec(after);
    let top = Math.max(sum, range ? amount(range[1], range[2]) : 0);
    if (top > 5 * sum) top = sum;
    let per = 'month';
    if (kind === 'meal') { if (top < 100) { sum *= DAYS; top *= DAYS; } }
    else if (HOURLY.test(after) || top < 100) per = 'hour';
    else if (YEARLY.test(after) || /jahresgehalt|sal[aá]rio anual|annual/i.test(before.slice(-40)) || (top >= 12000 && /€|eur/i.test(m[0]))) { sum /= 12; top /= 12; }
    const end = m.index + m[0].length;
    // "16 € pro Stunde" and "R$ 2.500 por mês" need no other word to be the pay, unless they are on a benefits card
    const wage = HOURLY.test(after) || (top >= 500 && (MONTHLY.test(after) || YEARLY.test(after)));
    list.push({ kind: kind || (EXTRA.test(before.slice(-60)) ? 'other' : wage ? 'pay' : ''), per, sum, top, named, at: m.index, end, before, after });
    from = end + (behind ? behind.end : 0);                     // a label behind this sum is not the next one's
  }
  return list;
}

// ---------------------------------------------------------------------------------- what the user asks for

const LEAST = /acima|a partir|m[ií]nim|pelo menos|ao menos|mais (?:de|que|do que)|superior|maior|>|n[aã]o[^.;]{0,30}menos|at least|above|(?<!\p{L})over|more than|minimum|(?<!\p{L})from|starting|mindestens|wenigstens|(?<!\p{L})ab(?!\p{L})|(?<!\p{L})[uü]ber|mehr als|nicht unter/iu;
const OR_MORE = /^\s*(?:reais )?(?:\+|ou mais|(?:para|pra) cima|no m[ií]nimo|or more|and up|at least|oder mehr|aufw[aä]rts|mindestens)/i;
const LEARNER = /est[aá]gi|bolsa|(?<!\p{L})intern(?:ship)?s?(?!\p{L})|prakti[ck]|werkstud|stipend/iu;
const JOB = /sal[aá]ri|(?<!\p{L})clt(?!\p{L})|efetiv|emprego|gehalt|festanstell|salary|permanent/iu;
// "bolsa acima de 2000" and "2 mil de bolsa", without the currency
const BARE = new RegExp(`(${NAMES}(?: (?!\\d)[^\\s.;,]+){0,4} )(?=(?:${NUM})(?:${MIL})?(?!\\s*(?:%|h|km|anos?|dias?|meses|reais|€|eur)))|(?<![\\d.,$€]|r\\$ |€ )(?=(?:${NUM})(?:${MIL})? de ${NAMES})`, 'giu');
const SOFT = /prefer|(?<!\p{L})ideal|gostaria|seria (?:bom|[oó]timo)|would (?:like|be nice)|am liebsten|(?<!\p{L})gerne?(?!\p{L})/iu;
const UNLESS = /(?<!\p{L})(?:ou se|exceto|salvo|a n[aã]o ser|menos se|unless|except|au(?:ß|ss)er)(?!\p{L})/iu;        // a rule with an exception is for the AI to read

/**
 * What the user's own words demand of the pay: a list of demands, each a list of which one is enough.
 * { kind, per, sum, who, soft }: who is "intern" or "job" where the words speak of internships or of permanent jobs
 * only; soft marks what they would merely prefer.
 */
export function payWanted(wishes) {
  const demands = [];
  for (const s of String(wishes || '').replace(BARE, (_, name = '') => name + 'R$ ').split(/[\n;]+|[.!?]+\s+(?=\p{Lu})/u)) {
    if (UNLESS.test(s)) continue;
    let last = null;
    for (const x of sumsIn(s)) {
      const kind = x.kind || 'pay';
      if (kind === 'other' || !(LEAST.test(x.before.slice(-60)) || OR_MORE.test(x.after))) { last = null; continue; }
      const about = s.slice(0, x.end) + x.after.slice(0, 28);
      const at = (re) => Math.max(-1, ...[...about.matchAll(new RegExp(re.source, 'giu'))].map((m) => m.index));
      const [learner, job] = [at(LEARNER), at(JOB)];
      const term = { kind, per: x.per, sum: x.sum, who: learner < 0 && job < 0 ? '' : learner > job ? 'intern' : 'job', soft: SOFT.test(s) };
      if (last && /(?<!\p{L})(?:ou|or|oder)(?!\p{L})/iu.test(x.before)) last.push(term); else demands.push(last = [term]);
    }
  }
  return demands;
}

// ---------------------------------------------------------------------------------- what an advert offers

// "Após 3 meses: R$ 1.200,00", below the line that names the pay
const LATER = /^(?:ap[oó]s|depois|a partir d|inicial|nach|after|ab dem)/i;
const OPEN_END = /a partir d[eo]|(?<!\p{L})from|starting at|(?<!\p{L})ab(?!\p{L})|mindestens|at least/iu;

/**
 * The best an advert names: { month, hour, meal }, each { sum, top, quote, open } or null; voucher: a meal allowance
 * without a sum; unclear: the words around a sum of which nobody can say what it is.
 */
export function payOffered(job) {
  const paid = { month: null, hour: null, meal: null, voucher: false, unclear: '' };
  const meals = new Map();
  const vouchers = new Set();
  const keep = (x, quote) => {
    if (x.kind === 'meal') { meals.set(Math.round(x.top), quote); vouchers.add(x.named); return; }
    if (!x.kind) paid.unclear = paid.unclear || quote;
    if (x.kind !== 'pay') return;
    const own = paid[x.per];
    if (!own || x.top > own.top) paid[x.per] = { sum: x.sum, top: x.top, quote, open: OPEN_END.test(x.before.slice(-24)) };
  };
  let above = '';                       // what the line above was about, where it stands like a heading
  let last = '';
  for (const s of sentences(job.text)) {
    const list = sumsIn(s, above || (LATER.test(s) ? last : ''));
    for (const x of list) keep(x, quoteAt(s, x.at, x.end));
    if (VOUCHER.test(s) && !list.some((x) => x.kind === 'meal')) paid.voucher = true;
    above = !list.length && s.length <= 40 ? kindOf(s) : '';
    last = list.length ? list[list.length - 1].kind : above;
  }
  if (meals.size) { const sum = [...meals.keys()].reduce((a, b) => a + b, 0); paid.meal = { sum, top: sum, quote: [...meals.values()][0], open: false }; }
  // The board's own field comes second: now and then it takes the meal allowance for the pay.
  if (job.salary && !paid.month && !paid.hour) for (const x of sumsIn(String(job.salary), 'pay')) if (!vouchers.has(x.named)) keep(x, String(job.salary));
  return paid;
}

/** The pay as a job board names it in a field of its own, or '' where that is the meal allowance of the advert. */
export function boardPay(label, text) {
  const [x] = sumsIn(String(label), 'pay');
  return x && sentences(text).some((s) => sumsIn(s).some((y) => y.kind === 'meal' && y.named === x.named)) ? '' : label;
}

/**
 * Whether an advert pays what the user asks for, or null when their words name no sum:
 * { fit: "yes" | "no" | "open" | "other", quote, soft }. open: the advert does not say enough. other: they asked it of
 * another kind of job. soft: they would only prefer it. kinds: the kinds of job of the advert, as in TYPES.
 */
export function payFit(job, wishes, kinds = []) {
  const wanted = payWanted(wishes);
  if (!wanted.length) return null;
  const who = kinds.some((k) => k === 'intern' || k === 'student') ? 'intern' : kinds.length ? 'job' : '';
  const mine = wanted.map((any) => any.filter((x) => !x.who || x.who === who)).filter((any) => any.length);
  if (!mine.length) return { fit: 'other', quote: '' };
  const paid = payOffered(job);
  const named = paid.month || paid.hour;
  const meets = (x) => {
    const own = x.kind === 'meal' ? paid.meal : paid[x.per];
    if (own) return own.sum >= x.sum || (own.open || own.top >= x.sum ? null : false);
    return x.kind === 'meal' && named && !paid.voucher && !job.excerpt ? false : null;
  };
  let fit = 'yes';
  let quote = '';
  for (const any of mine) {
    const met = any.map(meets);
    const best = any[met.indexOf(true)];
    const from = best ? (best.kind === 'meal' ? paid.meal : paid[best.per]) : any.some((x) => x.kind === 'pay') ? named || (paid.unclear ? { quote: paid.unclear } : null) : paid.meal;
    quote = quote || (from ? from.quote : '');
    if (best) continue;
    if (met.every((x) => x === false)) return { fit: 'no', quote: from ? from.quote : '', soft: any.every((x) => x.soft) };
    fit = 'open';
  }
  return { fit, quote };
}
