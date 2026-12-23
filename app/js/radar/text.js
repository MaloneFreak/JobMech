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

// Words that carry a capital inside: "JavaScript" is one word, "atribuiçõesGarantir" is two that lost their line break.
const CAMEL = new Set('javascript typescript github gitlab linkedin whatsapp youtube powerpoint devops ifood paypal fullstack backend frontend openshift cloudformation databricks autocad solidworks bigquery powershell wordpress hubspot sharepoint onedrive indesign coreldraw sketchup arcgis qlikview qliksense pyspark langchain openai chatgpt homeoffice salesforce rabbitmq totalpass datalake mercadolivre sulamerica'.split(' '));

/** Puts line breaks back where a feed glued headings, list items and sentences together. */
export function unglue(text) {
  return tidy(String(text || '').replace(/\u00a0/g, ' ')
    .replace(/(Responsabilidades e atribuições|Requisitos e qualificações|Informações adicionais|Descrição da vaga|Etapas do processo)/g, '\n\n$1\n')
    .replace(/([\p{Ll}\d)%][.;:!?])(?=\p{Lu}(?!et\b|ET\b|[sS]\b))/gu, '$1\n')
    .replace(/([;.:])\s*[-–•·]\s*(?=\p{Lu})/gu, '$1\n- ')
    .replace(/(?<=\S)\s*(?=(?![©®™])\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f\u200d]*\s*\p{Lu})/gu, '\n')          // "✅" and the like as bullets
    .replace(/\)(?=\p{Lu}\p{Ll})/gu, ')\n')
    .replace(/[\p{L}\d]+/gu, (w) => (CAMEL.has(w.toLowerCase()) ? w : w.replace(/(\p{Ll})(?=\p{Lu}\p{Ll})/gu, '$1\n'))));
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
  return String(text || '').replace(ABBR, (m) => m.slice(0, -1) + '\u2024').split(/\n+|[•▪●]|(?<=[^\s.\d][^\s.][.!?;])\s+(?=[\p{Lu}\d"„(])/u).map((s) => s.replace(/\u2024/g, '.').replace(/^[\s*#>–\p{Extended_Pictographic}\ufe0f\u200d-]+/u, '').trim()).filter(Boolean);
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
