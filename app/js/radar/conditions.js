// What the text of an advert says that its heading does not: whether the work is remote, hybrid or on site, in which
// town it is done, whether it is sales or night work after all, and what it insists on, such as a driving licence.
import { fold, sentences, quoteAt, escapeRe } from './text.js';
import { readPlace } from './places.js';

const found = (s, m) => quoteAt(s, m.index, m.index + m[0].length);

// ---------------------------------------------------------------------------------- remote, hybrid or on site

const HYBRID = /(?<!\p{L})(?:h[ií]brid[oa]s?|hybrid(?:e[mnrs]?)?)(?!\p{L})/iu;
// "Hybrid cloud" and "veículos híbridos" are no way to work.
const OTHER_HYBRID = /nuve(?:m|ns)|cloud|infra|ve[ií]cul|carros?|motor|\bapps?\b|aplicativ|data ?center|el[eé]tric|ambientes h[ií]brid|soja|milho|sement|reuni[oõ]es h[ií]brid|eventos? h[ií]brid|\bfilm|fahrzeug|antrieb|perfil h[ií]brid|digitais/i;
const WORK = /model|regime|formato|trabalh|atua[cç][aã]o|modalidade|vagas?|jornada|presencial|escrit[oó]rio|home ?-?office|remot|semana|\bdias?\b|work|office|role|position|set-?up|schedule|\bdays?\b|week|arbeit|b[uü]ro|\btage?\b/i;
const NUMBER = '(?:[1-4](?![\\d%])|uma?|duas|dois|tr[eê]s|quatro|one|two|three|four|zwei|drei|vier)';
const TIMES = `(?:${NUMBER}(?:\\s*(?:-|–|a|ou|to|or|bis|oder)\\s*${NUMBER})?\\s*(?:x|vez(?:es)?|dias?|days?|times?|tage?n?)|once|twice)`;
// "3 dias presenciais por semana", "at least twice a week in the office", "2 Tage im Büro"
const DAYS_IN = new RegExp(`(?<![\\p{L}\\d])${TIMES}(?!\\p{L})[^.\\n]{0,30}(?:presencia(?:l|is|lmente)|no escrit[oó]rio|(?:in|from|at)[- ](?:the |our )?office|on[- ]?site|im b[uü]ro)|(?:presencia(?:l|is|lmente)|no escrit[oó]rio|(?:in|to|at|from) (?:the|our) office|im b[uü]ro)[^.\\n]{0,24}(?<![\\p{L}\\d])${TIMES}(?!\\p{L})\\s*(?:/|por|na|da|per|a|pro|in der)?\\s*(?:semana|week|woche)`, 'iu');
const ON_SITE = /(?:100\s?%|totalmente|integralmente|exclusivamente|fully|full[- ]time|completely)\s+(?:presencia(?:l|is|lmente)|on[- ]?site|in[- ](?:the[- ])?office|in[- ]person)|(?:modelo|regime|formato|modalidade|vaga|trabalho|atua[cç][aã]o|jornada)(?: d[ae] (?:trabalho|atua[cç][aã]o|contrata[cç][aã]o))?\s*(?:[:–-]|[eé]|ser[aá])?\s*presencial(?!\p{L})(?!\s*(?:e|ou|\/|com)\s)|(?:work model|workplace type)\s*[:–-]\s*(?:on[- ]?site|in[- ]office)|(?<!\p{L})pr[aä]senzarbeit|100\s?% vor ort/iu;
const FULLY_REMOTE = /100\s?% (?:remot|home)|(?:totalmente|integralmente) (?:remot|home)|(?:fully|100\s?%|completely) remote|remote[- ]first|(?:modelo|regime|formato|modalidade|vaga|trabalho|atua[cç][aã]o)(?: d[ae] (?:trabalho|atua[cç][aã]o))?\s*(?:[:–-]|[eé]|ser[aá])?\s*(?:100\s?% )?(?:remot[oa]|home[- ]?office)(?!\p{L})(?!\s*(?:e|ou|\/|com)\s)|(?:work model|workplace type)\s*[:–-]\s*remote|work from anywhere|trabalhe de onde/iu;
const EITHER = /(?:h[ií]brid[oa]?|hybrid|presencial|on-?site)\s*(?:,|\/|ou|or|oder)\s*(?:100\s?% )?(?:remot|home)|(?:remot[oea]?|home[- ]?office)\s*(?:,|\/|ou|or|oder)\s*(?:h[ií]brid|hybrid|presencial)/iu;
// The interview or a training by video says nothing about the job, nor does a home office now and then.
const NOT_THE_JOB = /vale[- ]transporte|exceto|pol[ií]tica|entrevista|processo seletivo|sele[cç][aã]o|etapa|treinamento|onboarding|integra[cç][aã]o|curso|consultas?|telemedicina|suporte remoto|acesso remoto|remote (?:access|support|sensing)|interview/i;

/** How the text says the work is done: { mode: "remote" | "hybrid" | "onsite", quote }, or null when it does not say or offers a choice. */
export function modeInText(text) {
  let hybrid = null;
  let onsite = null;
  let remote = null;
  for (const s of sentences(text)) {
    if (EITHER.test(s)) return null;
    let m = HYBRID.exec(s);
    if (m && !OTHER_HYBRID.test(s) && !/vale[- ]transporte/i.test(s) && (WORK.test(s) || s.length < 40)) hybrid = hybrid || { mode: 'hybrid', quote: found(s, m) };
    m = DAYS_IN.exec(s);
    if (m && !NOT_THE_JOB.test(s)) hybrid = hybrid || { mode: 'hybrid', quote: found(s, m) };
    m = FULLY_REMOTE.exec(s);
    if (m && !NOT_THE_JOB.test(s)) remote = remote || { mode: 'remote', quote: found(s, m) };
    m = ON_SITE.exec(s);
    if (m && !NOT_THE_JOB.test(s)) onsite = onsite || { mode: 'onsite', quote: found(s, m) };
  }
  if (remote && (hybrid || onsite)) return null;
  return remote || hybrid || onsite;
}

// ---------------------------------------------------------------------------------- the town

// "Local de trabalho: Nova Lima - MG", "Arbeitsort: Hamburg"
export const PLACE_LINE = /(?<!\p{L})(?:local(?:iza[cç][aã]o)?(?: d[aeo] (?:trabalho|vaga|atua[cç][aã]o))?|cidade|endere[cç]o(?: d[aeo] trabalho)?|arbeitsort|einsatzort|dienstort|standort|(?:work )?location)\s*[:–-]\s*([^\n;•]{3,120})/giu;
// "100% presencial em São Paulo", "Vaga para atuar em Recife", "hybrid in Berlin"
const WORK_IN = /(?:[Pp]resencia(?:l|is|lmente)|[Hh][ií]brid[oa]|[Oo]n[- ]?site|[Hh]ybrid|[Bb]ased|[Ee]scrit[oó]rio(?: central)?|[Oo]ffice located|[Aa]tuar|[Aa]tua[cç][aã]o|[Tt]rabalhar|[Ll]ota[cç][aã]o|[Rr]esidir|[Bb][uü]ro)[^.\n]{0,24}?\s(?:em|in|na cidade de|no munic[ií]pio de|na unidade de|at)\s+(?:nosso escrit[oó]rio (?:em|de) |our office in )?(\p{Lu}[^\n.;]{2,60})/gu;

const MODE_WORD = /presencial|h[ií]brid[oa]|on[- ]?site|hybrid/i;

/** The towns in which the text says the work is done: { towns, quote }, or null. */
export function townInText(text, country) {
  for (const s of sentences(text)) {
    for (const re of [PLACE_LINE, WORK_IN]) {
      for (const m of s.matchAll(re)) {
        const r = readPlace(m[1], country);
        if (r.towns.length && r.sure) return { towns: r.towns, quote: found(s, m) };
      }
    }
    if (s.length < 90 && MODE_WORD.test(s)) {                 // "Barra da Tijuca, Rio de Janeiro - RJ (100% presencial)"
      const r = readPlace(s, country);
      if (r.towns.length && r.sure) return { towns: r.towns, quote: s };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------- work somebody does not want

// Whoever writes "vendas" among the words to avoid means the work, and an ad for a "Consultor" often names it only in its
// text. Each kind of work: how the user may write it, how titles name it, and what gives it away in a text, with a weight.
// It takes a weight of 3: selling itself, not the sales team next door.
const AVOID = [
  {
    word: /^(?:vend(?:as?|edora?s?|er)|(?:[aá]rea )?comercia(?:l|is)|sales|selling|vertrieb\w*|verk[aä]uf\w*|akquise)$/,
    title: /\bvend(?:as?(?! nova)|edora?s?|edores)\b|\bsales\b|vertrieb|verkauf|verkaeuf|\bsdr\b|\bbdr\b|televendas|promotora? de vendas/,
    hint: /\bcomercia(?:l|is)\b|\bnegocios\b|\blojas?\b|\bcorretora?\b|\bseguros\b/,          // titles where it takes less
    signs: [
      [2, /prospec(?:[cç][aã]o|tar|[cç][oõ]es)(?!\p{L})(?![^.\n]{0,30}(?:candidat|talent|curr[ií]cul|fornecedor))|prospect(?:ing|s)\b|(?:neu)?kundenakquise|kaltakquise|neukundengewinnung|cold call/iu],
      [2, /metas? (?:de (?:vendas?|faturamento|fechamento)|comercia(?:l|is))|(?:meet|exceed|achieve)[^.\n]{0,20}sales (?:targets|quota)|umsatzziele|verkaufsziele/iu],
      [1, /(?:bater|atingir|superar|alcan[cç]ar|cumprir|atingimento d[ea]s?|cumprimento d[ea]s?|alcance d[ea]s?|foco em|orienta\p{L}+ (?:a|por)) (?:as |d[ea]s? )?metas(?! anuais)|metas? individua(?:l|is)/iu],
      [2, /(?:realizar|efetuar|fechar|concluir|concretizar|converter|impulsionar|alavancar|gerar|executar|efetivar|promover|conduzir) (?:\p{L}+ ){0,3}vendas?(?!\p{L})|(?<!p[oó]s[- ]|pr[eé][- ])(?<!\p{L})vendas? (?:d[eo]s? |d[ea]s? )(?:planos?|produtos?|servi[cç]os?|pacotes?|seguros?|cons[oó]rcios?|ve[ií]culos?|im[oó]ve(?:l|is)|cursos?|cr[eé]dito|nossos|nossas|solu[cç][oõ]es)|vendas? (?:consultivas?|ativas?|externas?|diretas?|adiciona(?:l|is)|porta a porta)|vender (?:\p{L}+ ){0,2}(?:planos?|produtos?|servi[cç]os?|nossos|nossas|solu[cç][oõ]es)|(?:du|sie) verkauf|verkauf (?:von|unserer)|sell(?:ing)? (?:our|products|services)/iu],
      [2, /capta[cç][aã]o de (?:novos )?(?:clientes|contratos|neg[oó]cios)|abord(?:ar|agem)(?: d?[aeo]?s?)? (?:potenciais )?clientes|fechamento de (?:vendas|neg[oó]cios|contratos|propostas)|televendas|(?<!\p{L})(?:sdr|bdr)(?!\p{L})|inside sales|pr[eé][- ]vendas|(?:visitar|visitas? a) (?:\p{L}+ )?clientes/iu],
      [1, /(?:time|equipe|[aá]rea|setor|for[cç]a) (?:comercial|(?:comercial )?de vendas)|vertriebsteam|sales team/iu],
      [1, /comiss(?:[aã]o|[oõ]es|ionamento)(?!\s+(?:de|organizadora|interna|t[eé]cnica|[eé]tica))|comiss(?:[aã]o|[oõ]es) (?:de|sobre|por) (?:at[eé]|vendas?|\d)|premia[cç][aã]o por (?:metas?|vendas?)|provision(?:en)?(?!\p{L})/iu],
      [1, /(?:experi[eê]ncia|viv[eê]ncia|conhecimento|perfil|habilidade|t[eé]cnicas)(?: \p{L}+){0,3} (?:de |em |com )?(?:vendas?|comercial)(?!\p{L})|carteira de clientes|vertriebserfahrung/iu],
    ],
  },
  {
    word: /^(?:tele(?:marketing|vendas|atendimento)|call ?-?cent(?:er|re)|contact ?center|sac|telefon\w*)$/,
    title: /telemarketing|teleatend|televendas|call ?-?cent|contact ?cent|callcenter|telefonmarketing|telefonist/,
    signs: [
      [3, /telemarketing|teleatendi(?![^.\n]*(?:sa[uú]de|m[eé]dic|psic|cl[ií]nic))(?<!(?:sa[uú]de|m[eé]dic|psic|cl[ií]nic|plataforma)[^.\n]*teleatendi)|televendas|callcenter|telefonmarketing|(?:atuar|trabalhar|vaga|opera\p{L}+|[aá]rea)[^.\n]{0,40}(?:call|contact) ?-?center|(?:in|im) (?:unserem |einem )?(?:call|contact)[- ]?center/iu],
      [2, /(?:call|contact) ?-?center|central de (?:atendimento|relacionamento)|atendimento telef[oô]nico|(?:realizar|receber|efetuar|fazer) (?:\p{L}+ ){0,2}liga[cç][oõ]es|liga[cç][oõ]es (?:ativas|receptivas)|atendimento (?:ativo|receptivo)|outbound|inbound/iu],
      [1, /script de atendimento|headset|fila de atendimento/iu],
    ],
  },
  {
    word: /^(?:(?:turno|per[ií]odo|hor[aá]rio|trabalho|vaga)?\s*(?:d[ae] |[aà] )?(?:noite|noturn[oa]s?)|nachtschicht(?:en)?|nachtdienst(?:e)?|nachtarbeit|night ?(?:shift|work)s?|noturn[oa]|madrugada)$/,
    title: /noturn|\bnoite\b|nacht|night shift|madrugada|(?:3|terceiro)[ºo°]? turno/,
    signs: [
      [3, /(?:turno|escala|vaga|trabalho|jornada|atua[cç][aã]o)(?: (?:d[ae]|[aà]))? (?:noite|noturn[oa]|madrugada)|(?:trabalhar|atuar)[^.\n]{0,30}(?:[aà] noite|no per[ií]odo noturno|no turno da noite|de madrugada)|hor[aá]rio(?: de trabalho)?\s*[:–-]?\s*(?:noturno|(?:d[ae]s )?(?:19|20|21|22|23)\s*(?::|h)\s*\d{0,2}\s*h?(?:rs?)? ?(?:[aà]s?|at[eé]|-|–) ?0?[4-8]\s*(?::|h))|(?:das )?(?:19|20|21|22|23)\s*(?::|h)\s*\d{0,2}\s*h?(?:rs?)?\s?(?:[aà]s?|at[eé]|-|–)\s?0?[4-8]\s*(?::|h)|nachtschicht|nachtdienst|night shift|drei-?schicht|3-schicht|schichtbetrieb rund um die uhr/iu],
      [1, /adicional noturno|nachtzulage|nachtzuschl[aä]g/iu],
    ],
  },
];
// The employer about itself, and a student's own evening classes.
const OFF_TOPIC = /\bsomos\b|\bp[lp]r\b|participa[cç][aã]o nos (?:lucros|resultados)|l[ií]der (?:em|no|de)|maior (?:rede|empresa|grupo)|refer[eê]ncia (?:em|no)|nossa hist[oó]ria|desconto|matriculad|cursando|estudantes? d|faculdade|universidade|per[ií]odo letivo|colabora[cç][aã]o com|interface com|em parceria com|apoiar (?:a |o )?(?:time|equipe|[aá]rea)|diferencia(?:l|is)|desej[aá]ve|von vorteil|nice to have/i;

const family = (word) => { const w = fold(word); return AVOID.find((a) => a.word.test(w) || a.word.test(String(word).trim().toLowerCase())); };

/** Whether a title names the work behind a word to avoid: "vendas" also means "Vendedora" and "SDR". */
export const titleNames = (title, word) => { const a = family(word); return !!a && a.title.test(fold(title)); };

/** The work behind a word to avoid, found in the text: { quote, sure }, or null. */
export function workInText(text, word, title = '') {
  const a = family(word);
  const lines = sentences(text).filter((s) => !OFF_TOPIC.test(s));
  if (a) {
    let weight = a.hint && a.hint.test(fold(title)) ? 1 : 0;
    let best = null;
    for (const [w, re] of a.signs) {
      const s = lines.find((x) => re.test(x));
      if (!s) continue;
      weight += w;
      if (!best || w > best.w) best = { w, quote: found(s, re.exec(s)) };
    }
    return best && weight >= 3 ? { quote: best.quote, sure: true } : null;
  }
  const w = fold(word);
  if (w.length < 4) return null;
  const re = new RegExp('(?<![a-z0-9])' + escapeRe(w) + '(?![a-z0-9])');
  const hits = lines.filter((x) => re.test(fold(x)));
  return hits.length >= 2 ? { quote: found(hits[0], re.exec(fold(hits[0]))), sure: hits.length >= 3 } : null;
}

// "Controlar as vendas dos lojistas": here somebody else sells, and this person looks after the figures.
const COUNTS = /(?:control|confer|analis|acompanh|apur|registr|lan[cç]|monitor|audit|concili|report|verific|valid|consolid|indicador|relat[oó]rio|planilha)\p{L}*[^.\n]{0,40}(?<!\p{L})(?:vendas?|faturamento)(?!\p{L})|(?:track|review|analy[sz]|reconcil|audit|check|monitor|report)\p{L}*[^.\n]{0,40}(?<!\p{L})sales(?!\p{L})|(?:verkaufs|vertriebs|umsatz|absatz)(?:zahlen|daten|statistik|berichte|analyse)/iu;
export const countsSales = (quote) => COUNTS.test(quote) && !AVOID[0].signs.some(([weight, re]) => weight > 1 && re.test(quote));

// ---------------------------------------------------------------------------------- what the user does not have

const LICENCE = /(?<!\p{L})(?:cnh|carteira (?:nacional )?de (?:motorista|habilita[cç][aã]o)|habilita[cç][aã]o (?:(?:na )?categoria |cat\.? |tipo )["“']?[a-e]{1,2}["”']?(?!\p{L})|habilita[cç][aã]o ["“']?(?:b|ab|c|d|ad|a\/b)["”']?(?!\p{L})|carteira ["“']?(?:tipo )?(?:b|ab|a\/b)["”']?(?!\p{L})|(?:pkw-?)?f[uü]hrerschein\w*|fahrerlaubnis|driv(?:er'?s?|er’s|ing) licen[cs]e)/iu;
export const isLicence = (item) => LICENCE.test(item) || /^(?:carteira|habilita[cç][aã]o)$/i.test(String(item).trim());
const WISH = /\bplus\b|advantage|nice[\s-]to[\s-]have|desirable|preferred|bonus|ideally|von vorteil|w(?:ü|ue)nschenswert|idealerweise|optional|diferencia(?:l|is)|desej[aá]ve(?:l|is)|vantagem|preferencialmente|facultativ|n[aã]o (?:[eé]|ser[aá]) (?:necess|obrigat|exig)|custei|custead|anuidade|reembols|aux[ií]lio/i;
const HIGH = /avan[cç]ad|advanced|expert|s[oó]lid|dom[ií]nio|profund|fluen|fortgeschritten|sehr gut|strong|excelente|proficient|proficien/i;

// "Avançado em Excel e SQL" speaks of both, "Excel avançado e SQL intermediário" of each on its own.
const HIGH_FOR = new RegExp(`(?:${HIGH.source})\\p{L}*(?: \\p{L}+){0,3} (?:em|de|d[oa]s?|n[oa]s?|in|of|with|mit|von)\\s[^.;]*$`, 'iu');
const RANGE = /(?:b[aá]sic|intermedi|grund|basic)\p{L}*\s*(?:\/|a|ao|ou|or|to|bis|-|–)\s*(?:avan[cç]|advanced|fortge)/iu;
function wantsHigh(s, m) {
  const own = s.slice(m.index + m[0].length).split(/[,;/(.]|\s(?:e|ou|and|or|und|oder|para)\s/i)[0];
  if (/b[aá]sic|intermedi|no[cç][oõ]es|grund/i.test(own) || RANGE.test(s)) return false;
  return HIGH.test(own) || HIGH_FOR.test(s.slice(0, m.index));
}

/** The driving licence that an ad insists on, in its own words, or ''. */
export function licenceAsked(musts) {
  const s = sentences(musts).find((x) => LICENCE.test(x) && !WISH.test(x));
  return s ? found(s, LICENCE.exec(s)) : '';
}

/**
 * Where an ad insists on something the user said they do not have: { item, quote }, or null. "SQL avançado" counts only
 * where the ad asks for that much: "SQL básico" is no reason.
 */
export function lacking(musts, lacks) {
  for (const item of lacks) {
    if (isLicence(item)) { const quote = licenceAsked(musts); if (quote) return { item, quote }; continue; }
    const high = HIGH.test(item);
    const words = fold(item.replace(new RegExp(`(?:${HIGH.source})\\p{L}*`, 'giu'), ' ')).split(/\s*(?:,|\/|\be\b|\bou\b|\band\b|\bor\b|\bund\b|\boder\b)\s*/).filter((w) => w.length > 1);
    for (const w of words) {
      const re = new RegExp('(?<![a-z0-9])' + escapeRe(w) + '(?![a-z0-9])');
      const s = sentences(musts).find((x) => { const m = re.exec(fold(x)); return m && !WISH.test(x) && (!high || wantsHigh(x, m)); });
      if (s) return { item, quote: found(s, re.exec(fold(s))) };
    }
  }
  return null;
}
