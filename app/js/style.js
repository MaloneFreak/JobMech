// The candidate's own way of writing. They add a text they wrote themselves (writing-sample.md in the
// data folder); this file finds the running prose in it and cuts a few typical passages out of it, which
// then go along with every writing request. All of this happens on this computer.
import { estimateTokens } from './ai/context.js';
import { words } from './util.js';

/** Fewer words of running text than this say too little about how somebody writes. */
export const MIN_WORDS = 80;

const FILE_MARK = /^---\s.*\s---$/;                       // "--- From letter.pdf ---", written by the attachment zone
const BULLET = /^\s*(?:[-*•●▪‣]|\d{1,2}[.)])\s+/;
const SENTENCE_END = /[.!?…]["'”’»“)\]]*$/;
const CONTACT = /\S+@\S+\.\w+|https?:\/\/|\bwww\.|\b(?:linkedin|github|instagram)\.com\b|\+?\d[\d\s()/.-]{7,}\d/i;
const ABBREVIATION = /(?:^|[\s(])(?:\p{L}|Dr|Mr|Mrs|Ms|Prof|Dipl|Ing|Nr|No|St|Sr|Sra|bzw|ca|usw|etc|vgl|inkl|resp|approx|ex)\.$/iu;

function splitSentences(text) {
  const out = [];
  for (const part of text.split(/(?<=[.!?…]["'”’»“)\]]*)\s+(?=["'“„«‘(¿¡]*[\p{Lu}\d])/u)) {
    if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += ' ' + part;
    else out.push(part);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * The running prose of a text as a list of paragraphs, each a list of sentences. Headings, lists, address blocks
 * and table rows say nothing about style and are left out, and so is every sentence with contact details.
 */
function prose(raw) {
  const paragraphs = [];
  let cur = '';
  let lastLine = 0;
  const flush = () => {
    const text = cur.replace(/\s+/g, ' ').trim();
    cur = '';
    if (!SENTENCE_END.test(text) || words(text) < 6) return;
    const sentences = splitSentences(text).filter((s) => !CONTACT.test(s));
    if (words(sentences.join(' ')) >= 6) paragraphs.push(sentences);
  };
  for (const line of String(raw || '').replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '').replace(/\*\*|__|`/g, '').trim();
    if (!t || FILE_MARK.test(t) || t.includes(' | ')) { flush(); continue; }
    // a PDF breaks lines in the middle of a sentence; Word and plain text put a whole paragraph on one line
    const continues = cur && !SENTENCE_END.test(cur) && !BULLET.test(t) && (lastLine >= 60 || (lastLine >= 40 && /^\p{Ll}/u.test(t)));
    if (!continues) flush();
    if (continues && /\p{Ll}-$/u.test(cur) && /^\p{Ll}/u.test(t)) cur = cur.slice(0, -1) + t;
    else cur = (cur ? cur + ' ' : '') + t.replace(BULLET, '');
    lastLine = t.length;
  }
  flush();
  return paragraphs;
}

const COMMON = {
  en: 'the and of to in is that for with was are this have not from but they which when',
  de: 'der die das und ist nicht ich mit für auf ein eine den von wir auch sich dass bei wurde',
  pt: 'que não uma com para os dos ao mas foi é são muito quando pela também das mais meu minha',
  fr: 'les des est une dans que pour qui pas sur avec nous plus ce sont cette mais aux je du',
  es: 'los las que una para con por del pero fue como más está muy cuando también es y lo mi',
  it: 'che di non una per con sono della nel ma anche più come questo gli alla degli è mi ho',
  nl: 'het een van en dat niet voor met zijn op ook maar bij wordt naar deze aan ik wij hebben',
};
const COMMON_SETS = Object.entries(COMMON).map(([code, list]) => [code, new Set(list.split(' '))]);

/** Best guess at the language of a text by its commonest words, or '' when unsure. */
export function guessLang(text) {
  const score = COMMON_SETS.map(([code]) => [code, 0]);
  let n = 0;
  for (const w of String(text || '').toLowerCase().match(/\p{L}+/gu) || []) {
    n++;
    COMMON_SETS.forEach(([, set], i) => { if (set.has(w)) score[i][1]++; });
  }
  score.sort((a, b) => b[1] - a[1]);
  return score[0][1] >= Math.max(2, n * 0.08) && score[0][1] > score[1][1] ? score[0][0] : '';
}

/** What can be measured without any AI: { words, sentences, perSentence, enough }. `words` counts running text only. */
export function styleStats(raw) {
  const sentences = prose(raw).flat();
  const n = sentences.reduce((sum, s) => sum + words(s), 0);
  return { words: n, sentences: sentences.length, perSentence: sentences.length ? Math.round(n / sentences.length) : 0, enough: n >= MIN_WORDS };
}

/**
 * The passages the AI gets to see, at most `maxTokens` long. Passages in the language of the document come first;
 * from a long text one stretch is taken from the beginning and one from the middle, because people warm up as they write.
 */
export function styleExcerpt(raw, { maxTokens = 900, lang = '' } = {}) {
  let list = prose(raw).map((sentences) => ({ sentences, text: sentences.join(' ') }));
  if (lang) {
    const same = list.filter((p) => guessLang(p.text) === lang);
    if (words(same.map((p) => p.text).join(' ')) >= MIN_WORDS) list = same;
  }
  const size = (p) => estimateTokens(p.text) + 1;
  if (list.reduce((sum, p) => sum + size(p), 0) <= maxTokens) return list.map((p) => p.text).join('\n\n');

  const take = (from, to, cap) => {
    const out = [];
    let left = cap;
    for (let i = from; i < to && left > 25; i++) {
      if (size(list[i]) <= left) { out.push(list[i].text); left -= size(list[i]); continue; }
      let part = '';                                        // the paragraph that no longer fits is cut at a sentence
      for (const s of list[i].sentences) {
        if (estimateTokens(part + ' ' + s) + 1 > left) break;
        part = (part + ' ' + s).trim();
      }
      if (part) out.push(part);
      break;
    }
    return out;
  };
  const middle = Math.floor(list.length / 2);
  const first = middle ? take(0, middle, Math.floor(maxTokens / 2)) : [];
  const used = first.reduce((sum, t) => sum + estimateTokens(t) + 1, 0);
  return [...first, ...take(middle, list.length, maxTokens - used)].join('\n\n');
}

const RUN = 8;
const tokens = (text) => [...String(text || '').matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ w: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length }));
function runsOf(text) {
  const t = tokens(text);
  const out = new Set();
  for (let i = 0; i + RUN <= t.length; i++) out.add(t.slice(i, i + RUN).map((x) => x.w).join(' '));
  return out;
}
let last = { sample: null, material: null, runs: new Set() };   // the studio asks again after every edit

/**
 * Finds wording that was lifted from the sample instead of written in its style: runs of eight or more words that
 * are in the sample but nowhere in the candidate's own material. Returns a function text -> the copied passage or ''.
 */
export function copyFinder(sample, material) {
  if (!sample) return () => '';
  if (last.sample !== sample || last.material !== material) {
    const own = runsOf(material);
    last = { sample, material, runs: new Set([...runsOf(sample)].filter((r) => !own.has(r))) };
  }
  const theirs = last.runs;
  return (text) => {
    const t = tokens(text);
    const hit = (i) => i + RUN <= t.length && theirs.has(t.slice(i, i + RUN).map((x) => x.w).join(' '));
    for (let i = 0; i + RUN <= t.length; i++) {
      if (!hit(i)) continue;
      let end = i;
      while (hit(end + 1)) end++;
      return text.slice(t[i].from, t[end + RUN - 1].to);
    }
    return '';
  };
}
