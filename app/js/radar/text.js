// Reading adverts: plain text from HTML, words that can be compared, and the sentence around a match.

/** Lower case without accents: "Köln" -> "koln", "Straße" -> "strasse". */
export const fold = (s) => String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

export const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const GENDER = /\s*[([]\s*(?:[mwfdxi*]|gn|div|divers)(?:\s*[/|,.\s]\s*(?:[mwfdxi*]|gn|div|divers))+\s*[)\]]|\s*\(\s*(?:all genders?|alle geschlechter|gn|human|mensch)\s*\)|\s[-–]?\s*\b[mwfd]\s*\/\s*[mwfd](?:\s*\/\s*[mwfdx])?\b|\s[-–]\s*all genders?\b/gi;

/** A job title as people say it: without (m/w/d), "all genders" and the like. */
export function cleanTitle(s) {
  return String(s || '').replace(GENDER, ' ').replace(/(\p{L})\s?\((?:a|o|as|os|[ao]s?\/[ao]s?)\)/giu, '$1').replace(/\s{2,}/g, ' ').replace(/\s+([,;:)])/g, '$1').replace(/[\s,;:|–-]+$/, '').trim();
}

const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'SECTION', 'ARTICLE', 'BR', 'TABLE', 'BLOCKQUOTE']);

/** Plain text of an advert. The HTML is only parsed, never put on a page, so nothing in it can run or load. */
export function htmlToText(html, again = false) {
  let src = String(html || '');
  if (/&lt;\s*\/?\s*[a-z]/i.test(src) && !/<[a-z]/i.test(src)) src = new DOMParser().parseFromString(src, 'text/html').documentElement.textContent;
  if (!/<[a-z!/]/i.test(src) && !/&[a-z#0-9]+;/i.test(src)) return tidy(src);
  const doc = new DOMParser().parseFromString(src, 'text/html');
  let out = '';
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { out += n.nodeValue.replace(/\s+/g, ' '); continue; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(n.tagName)) continue;
      const block = BLOCK.has(n.tagName);
      if (block) out += '\n';
      if (n.tagName === 'LI') out += '- ';
      walk(n);
      if (block) out += '\n';
    }
  };
  walk(doc.body);
  // some boards send HTML that was escaped once too often
  if (!again && /<\/?(?:p|li|ul|ol|div|br|strong|b|h[1-6]|span)\b[^>]*>/i.test(out)) return htmlToText(out, true);
  return tidy(out);
}

const tidy = (s) => s.replace(/\r\n?/g, '\n').replace(/[\u00a0\u202f]/g, ' ').replace(/[\u200b-\u200d\ufeff]/g, '')
  .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\*\*|__/g, '').replace(/^#{1,6} +/gm, '').replace(/^- *\n+/gm, '- ').replace(/\n{3,}/g, '\n\n').trim();

const ABBR = /\b(mind|min|max|ca|z\. ?b|d\. ?h|u\. ?a|bzw|ggf|inkl|evtl|usw|etc|e\.g|i\.e|approx|incl|std|nr|dr|prof|abgeschl|vgl|ex|sr|sra|nº)\.(?=\s)/gi;

// Words that carry a capital inside: "JavaScript" is one word, "atribuiçõesGarantir" is two that lost their line break,
// and so are "1.000,00Benefícios" and "CLTAtuação".
const CAMEL = new Set('javascript typescript github gitlab linkedin whatsapp youtube powerpoint devops ifood paypal fullstack backend frontend openshift cloudformation databricks autocad solidworks bigquery powershell wordpress hubspot sharepoint onedrive indesign coreldraw sketchup arcgis qlikview qliksense pyspark langchain openai chatgpt homeoffice salesforce rabbitmq totalpass datalake mercadolivre sulamerica esocial dctfweb devsecops mlops servicenow gympass 4hana s4hana'.split(' '));

/** Puts line breaks back where a feed glued headings, list items and sentences together. */
export function unglue(text) {
  return tidy(String(text || '').replace(/\u00a0/g, ' ')
    .replace(/(Responsabilidades e atribuições|Requisitos e qualificações|Informações adicionais|Descrição da vaga|Etapas do processo)/g, '\n\n$1\n')
    .replace(/([\p{Ll}\d)%][.;:!?])(?=\p{Lu}(?!et\b|ET\b|[sS]\b))|(?<=\p{L}\p{Lu}[.;:!?])(?=\p{Lu}\p{Ll})/gu, '$1\n')
    .replace(/([;.:])\s*[-–•·]\s*(?=\p{Lu})/gu, '$1\n- ')
    .replace(/(?<=\S)\s*(?=(?![©®™])\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f\u200d]*\s*\p{Lu})/gu, '\n')          // "✅" and the like as bullets
    .replace(/\)(?=\p{Lu}\p{Ll})/gu, ')\n')
    .replace(/[\p{L}\d]+/gu, (w) => (CAMEL.has(w.toLowerCase()) ? w : w.replace(/\p{Ll}(?=\p{Lu}\p{Ll})|(?:\d|\p{Lu}{2})(?=\p{Lu}\p{Ll}{2})/gu, '$&\n'))));
}

// A heading that makes everything under it a wish, up to the next heading.
const WISH = /^(?:requisitos? desej[aá]ve(?:l|is)|desej[aá]ve(?:l|is)|(?:ser[aãá]o? (?:um )?)?diferencia(?:l|is)(?: (?:da vaga|desejados))?|nice[\s-]to[\s-]haves?|bonus points|preferred qualifications)\b[^.]{0,30}$/i;
const HEADING = /^[^.;]{3,60}:?$/;
const NEXT = /^(?:requisitos?|responsabilidades|atribui|atividades|principais|benef[ií]cios|informa[cç][oõ]es|o que|sobre|local|etapas|hor[aá]rio|sal[aá]rio|forma[cç][aã]o|obrigat|requirements|responsibilities|benefits|about|what we|we offer|location)/i;

/** The advert without what it only wishes for: "Diferenciais" and "Nice to have" with the lines below them. */
export function withoutWishes(text) {
  let wish = false;
  return String(text || '').split('\n').filter((line) => {
    const l = line.replace(/^[\s*#>•–-]+/, '').trim();
    if (WISH.test(l)) { wish = true; return false; }
    if (wish && HEADING.test(l) && NEXT.test(l)) wish = false;
    return !wish;
  }).join('\n');
}

/** Sentences and list items of an advert. */
export function sentences(text) {
  // a full stop after an abbreviation does not end the sentence: it is hidden while the text is cut
  return String(text || '').replace(ABBR, (m) => m.slice(0, -1) + '\u2024').split(/\n+|[•▪●]|(?<=[^\s.\d][^\s.][.!?;])\s+(?=[\p{Lu}\d"„(])/u).map((s) => s.replace(/\u2024/g, '.').replace(/^[\s*#>–\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f\u200d-]+/u, '').trim()).filter(Boolean);
}

// The words with which an advert says whom it wants. "Levantar requisitos com a área" and "a experiência do cliente" are tasks.
const DEMANDS = new RegExp([
  '^requisitos?(?!\\p{L})|requisitos?\\s*:|requisitos? (?:obrigat|m[ií]nim|da vaga|do cargo|necess|desej|e qualifica|t[eé]cnicos)|pr[eé][- ]requisito|qualifica[cç](?:[aã]o|[oõ]es)|escolaridade|perfil (?:desejad|profissional|que)|o que (?:buscamos|esperamos|procuramos|voc[eê] precisa)|voc[eê] (?:precisa|deve|tem|possui)|exig|imprescind[ií]vel|(?<!\\p{L})(?:[eé]|ser[aá]) (?:necess[aá]ri|preciso|desej[aá]vel|obrigat)|necess[aá]rio(?: ter|:)|desej[aá]ve(?:l|is)|diferencia(?:l|is)',
  '(?:ensino|n[ií]vel|curso|forma[cç][aã]o) (?:superior|m[eé]dio|t[eé]cnic|fundamental|complet|acad[eê]mic|em )|superior (?:completo|incompleto|em |cursando)|gradua[cç]|graduand|cursando|matriculad|bachar|tecn[oó]log[oa] em|estudantes? de|\\bcnh\\b',
  'experi[eê]ncia (?:\\p{L}+ )?(?:com|em|na|no|nas|nos|pr[eé]via|comprovada|m[ií]nima|anterior|profissional|de \\d)|experi[eê]ncia[.;]?$|viv[eê]ncia (?:com|em|na|no)|(?<!(?:aprend|desenvolv|ampli|adquir|aprofund|compartilh)\\p{L}* (?:\\p{L}+ ){0,3})conhecimentos? (?:\\p{L}+ )?(?:em|de|com|no|na|do|da|sobre|avan[cç]|b[aá]sic|intermedi)|dom[ií]nio (?:d|em)|habilidades?|compet[eê]ncias|no[cç][oõ]es (?:de|em)|ingl[eê]s|pacote office|excel (?:avan|inter|b[aá]s)',
  'anforderung|voraussetzung|(?:dein|ihr|unser wunsch)[- ]?profil|bringst du|du bringst|sie bringen|bringen sie|qualifikation|abgeschlossene|ausbildung (?:als|zu|im|in)|studium|kenntnisse|erfahrung|du (?:hast|bist)|sie (?:haben|sind)|f[uü]hrerschein|deutsch(?!land)',
  'requirements?(?!\\p{L})|qualifications?|you (?:have|bring|are|need|will need)|must have|degree|years of|experience (?:in|with|as|of)|skills|knowledge of|fluen|proficien',
].join('|'), 'iu');
/** Whether an advert says whom it wants. One that does not was cut off on its way here: what it asks for is unknown. */
export const namesDemands = (text) => sentences(text).some((s) => DEMANDS.test(s));

// What decides whether somebody can take a job: pay, hours, place and way of working, studies, licences, contract.
const SUMS = /(?:r\$|€|\beur)\s*\d|\d\s*(?:€|eur\b)|\d\s?h(?:s|rs?|oras?)?(?!\p{L})|\d:\d\d|\d\s*uhr\b/iu;
const DECIDES = /\bbolsa\b|sal[aá]rio|remunera|gehalt|verg[uü]tung|salary|stipend|hor[aá]rio|carga hor|jornada|\bescala\b|\bturnos?\b|arbeitszeit|schicht|\bhours\b|\bshifts?\b|presencia(?:l|is)\b|h[ií]brid|remot|home[- ]?office|on[- ]?site|hybrid|vor ort|\blocal(?:iza[cç][aã]o)?(?: d[eao] \p{L}+)?\s*:|endere[cç]o|\blocation\b|standort|arbeitsort|einsatzort|cursando|gradua[cç]|(?:ensino|curso|n[ií]vel|forma[cç][aã]o) (?:superior|t[eé]cnic|m[eé]dio)|superior (?:completo|incompleto|em andamento|cursando)|\bcursos?(?:\(\w+\))?\s*:|escolaridade|forma[cç][aã]o acad|semestre|per[ií]odo|studium|\bstudent|ausbildung|abschluss|degree|bachelor|enrolled|\bcnh\b|habilita[cç][aã]o|carteira de|f[uü]hrerschein|driv(?:ing|er)|\bin[ií]cio\b|contrata[cç][aã]o|contrato|\bstart(?:ing)? (?:date|in|on)|eintritt|befrist|\bclt\b|\bpj\b|viage|viajar|reisebereit|\btravel|\bmetas\b|comiss[aã]o/iu;
const TASKS = /^(?:sobre (?:a|o|seu|sua) (?:vaga|oportunidade|cargo|posi|fun[cç]|trabalho|est[aá]gio|programa|perfil|papel)|(?:about|[uü]ber) (?:the|die|deine|den) (?:role|job|position|stelle)|responsabilidades|atribui|(?:principais )?atividades|o que (?:voc[eê]|esperamos|buscamos|procuramos|precisa|vai)|(?:quais )?ser[aã]o|seus? desafio|suas? (?:principais )?(?:atividades|responsabilidades|miss)|no (?:seu )?dia a dia|como ser[aá]|requisitos|pr[eé]-?requisitos|qualifica|perfil|quem (?:buscamos|procuramos)|conhecimentos|forma[cç][aã]o|(?:deine|ihre) aufgaben|aufgaben|das erwartet|t[aä]tigkeit|dein profil|ihr profil|anforderungen|das bringst|your |you will|responsibilities|what you|the role|requirements|qualifications)/i;
const EXTRAS = /^(?:(?:nossos |alguns )?benef[ií]cios|o que (?:n[oó]s )?(?:oferecemos|voc[eê] (?:encontra|ganha))|(?:e )?(?:n[oó]s )?oferecemos|vantagens|por que |sobre (?:n[oó]s|a |o )|quem somos|nossa |nosso |conhe[cç]a|venha|etapas|(?:sobre o )?processo seletivo|como funciona|diversidade|wir bieten|das bieten|[uü]ber uns|benefits|perks|what we offer|we offer|about (?:us|the company)|why )/i;
const EMPLOYER = /\bsomos\b|\batuamos\b|anos de (?:mercado|hist[oó]ria)|nossa (?:cultura|hist[oó]ria|miss[aã]o)|diversidade|inclus[aã]o|igualdade de oportunidades|l[ií]der (?:em|no|de)|equal opportunity|vielfalt/i;

/**
 * The advert in at most `max` units of `cost`, for a reader who has to decide whether it fits somebody. What the
 * employer tells about itself goes first, then its perks; pay, hours, place and studies stay to the last.
 */
export function essence(text, max, cost) {
  if (cost(text) <= max) return text;
  let base = 1;
  const parts = String(text).split('\n').flatMap((line, row) => {
    const l = line.replace(/^[^\p{L}\d]+/u, '').trim();
    if (!l) return [];
    const heading = l.length <= 60 && !/[.;]$/.test(l);
    if (heading && TASKS.test(l)) base = 2;
    else if (heading && EXTRAS.test(l)) base = 0;
    else if (heading && /^(?:informa[cç][oõ]es adicionais|additional information|weitere informationen)/i.test(l)) base = 1;
    return sentences(line).map((s) => {
      const worth = SUMS.test(s) || (base > 0 && DECIDES.test(s)) ? 3 : EMPLOYER.test(s) ? 0 : heading && s === l ? base + 0.5 : base;
      return { row, s, worth, cost: cost(s) + 1 };
    });
  });
  let total = parts.reduce((n, x) => n + x.cost, 0);
  for (const x of parts.map((p, i) => ({ p, i })).sort((a, b) => a.p.worth - b.p.worth || b.i - a.i)) {
    if (total <= max) break;
    x.p.out = true;
    total -= x.p.cost;
  }
  let row = -1;
  return parts.filter((x) => !x.out).map((x) => { const glue = row < 0 ? '' : x.row === row ? ' ' : '\n'; row = x.row; return glue + x.s; }).join('');
}

/** A literal piece of the advert around [from, to), short enough for a card. "…" marks where it was cut. */
export function quoteAt(sentence, from, to, max = 130) {
  const s = String(sentence);
  if (s.length <= max) return s;
  let a = Math.max(0, Math.min(from - Math.floor((max - (to - from)) / 2), s.length - max));
  let b = Math.min(s.length, a + max);
  if (a > 0) { const i = s.indexOf(' ', a); if (i >= 0 && i < from) a = i + 1; }
  if (b < s.length) { const i = s.lastIndexOf(' ', b); if (i > to) b = i; }
  return (a > 0 ? '… ' : '') + s.slice(a, b).trim() + (b < s.length ? ' …' : '');
}
