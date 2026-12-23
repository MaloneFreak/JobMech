// Deterministic text hygiene and quality checks.
// The AI editor does the rewriting; this file guarantees the mechanical rules (no dashes, no
// markdown left-overs) and reports everything a careful reader should double-check.
import { country } from './countries.js';
import { words } from './util.js';
import { copyFinder } from './style.js';
import { checkFacts, answersAsMaterial, splitGaps, FACT_KINDS } from './facts.js';
import { hashText } from './ai/context.js';
import { tr } from './i18n.js';

// ---------------------------------------------------------------------------------- sanitising

export function sanitize(input, ctx = {}) {
  let s = String(input == null ? '' : input);
  if (!s) return '';
  s = s.replace(/[​-‍﻿⁠]/g, '').replace(/[   ]/g, ' ');
  s = s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`([^`]+)`/g, '$1');
  s = s.replace(/^\s*(?:[-*•●▪‣]\s+)/, '');
  s = s.replace(/−/g, '-').replace(/‑/g, '-');
  // number ranges keep a plain hyphen: 2020–2024 -> 2020-2024
  s = s.replace(/(\d)\s*[‒–—―]\s*(\d)/g, '$1-$2');
  // dashes used as punctuation become commas
  s = s.replace(/\s*[‒–—―]\s*/g, ', ');
  s = s.replace(/\s+--\s+/g, ', ');
  s = s.replace(/,\s*,/g, ',').replace(/\s+,/g, ',').replace(/,\s*([.;:!?])/g, '$1').replace(/^[,\s]+/, '').replace(/([.!?])\s*,\s*/g, '$1 ');
  s = s.replace(/[ \t]{2,}/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  if (ctx.country === 'CH' && ctx.lang === 'de') s = s.replace(/ß/g, 'ss');
  return s;
}

/** Applies sanitize() to every text field of the CV and letter, in place. */
export function sanitizeDocs(app) {
  const ctx = { country: app.country, lang: app.language };
  const walk = (node) => {
    if (Array.isArray(node)) { for (let i = 0; i < node.length; i++) node[i] = typeof node[i] === 'string' ? sanitize(node[i], ctx) : walk(node[i]); return node; }
    if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        if (k === 'start' || k === 'end') continue;
        node[k] = typeof node[k] === 'string' ? sanitize(node[k], ctx) : walk(node[k]);
      }
    }
    return node;
  };
  if (app.cv) walk(app.cv);
  if (app.letter) walk(app.letter);
  return app;
}

// ---------------------------------------------------------------------------------- field access

/** Every reviewable text field as { path: text }. Paths match the data-edit attributes in the preview. */
export function textFields(app) {
  const f = {};
  const cv = app.cv || {};
  const put = (path, v) => { if (typeof v === 'string' && v.trim()) f[path] = v; };
  put('cv.headline', cv.headline);
  put('cv.summary', cv.summary);
  (cv.experience || []).forEach((e, i) => {
    put(`cv.experience.${i}.role`, e.role);
    (e.bullets || []).forEach((b, k) => put(`cv.experience.${i}.bullets.${k}`, b));
  });
  (cv.education || []).forEach((e, i) => {
    put(`cv.education.${i}.degree`, e.degree);
    (e.details || []).forEach((b, k) => put(`cv.education.${i}.details.${k}`, b));
  });
  (cv.skills || []).forEach((s, i) => { put(`cv.skills.${i}.label`, s.label); put(`cv.skills.${i}.items`, s.items); });
  (cv.projects || []).forEach((p, i) => put(`cv.projects.${i}.description`, p.description));
  (cv.extras || []).forEach((x, i) => { put(`cv.extras.${i}.label`, x.label); put(`cv.extras.${i}.text`, x.text); });
  put('cv.interests', cv.interests);
  const l = app.letter || {};
  put('letter.subject', l.subject);
  put('letter.salutation', l.salutation);
  (l.paragraphs || []).forEach((p, i) => put(`letter.paragraphs.${i}`, p));
  put('letter.closing', l.closing);
  return f;
}

/** Everything the documents say about the candidate, as { id: text }: the text fields, and one line per position, degree, certificate and language. */
export function claimFields(app) {
  const out = {};
  const cv = app.cv || {};
  const line = (id, parts, e = {}) => {
    const t = parts.map((x) => String(x || '').trim()).filter(Boolean).join(', ');
    const when = e.period || [e.start, e.end].filter(Boolean).join(' to ');
    if (t) out[id] = when ? `${t} (${when})` : t;
  };
  (cv.experience || []).forEach((e, i) => line(`cv.experience.${i}`, [e.role, e.company], e));
  (cv.education || []).forEach((e, i) => line(`cv.education.${i}`, [e.degree, e.institution], e));
  (cv.certifications || []).forEach((c, i) => line(`cv.certifications.${i}`, [c.name, c.issuer, c.year]));
  const langs = (cv.languages || []).map((l) => [l.name, l.level].filter(Boolean).join(': ')).join('; ');
  if (langs) out['cv.languages'] = langs;
  for (const [path, text] of Object.entries(textFields(app))) if (!/\.(?:role|degree|label|salutation|closing|subject)$/.test(path)) out[path] = text;
  return out;
}

// ---------------------------------------------------------------------------------- phrase lists
// Two lists, as in humanizer 5.0.2: BANNED phrases are worth a look on one sighting. WEAK words are ordinary
// words that AI text overuses: one alone proves nothing, so they are reported only when several signs meet
// in the same document.

// \b and \w only know ASCII letters, so "über den Tellerrand" or "passionné" would slip through: both are
// widened to every alphabet before the pattern is compiled.
const L = '[\\p{L}\\p{N}_]';
const EDGE = `(?:(?<=${L})(?!${L})|(?<!${L})(?=${L}))`;
const B = (list) => list.map((x) => new RegExp(x.replace(/\\b/g, EDGE).replace(/\\w/g, L), 'iu'));
const BANNED = {
  en: B(['\\bdelv(e|es|ed|ing)\\b', '\\btapestry\\b', '\\btestament to\\b', '\\bspearhead\\w*', '\\bleverag(es|ing)\\b', '\\bleveraged?\\b(?= (?:my|the|our|a|an|new|modern|data|strong)\\b)', '\\bsynerg\\w+',
    '\\bseamless(ly)?\\b', '\\bcutting[- ]edge\\b', '\\bstate[- ]of[- ]the[- ]art\\b', '\\bgame[- ]chang\\w+', '\\bpassionate\\b', '\\bpassion for\\b',
    '\\bthrilled\\b', '\\bexcited to\\b', '\\bproven track record\\b', '\\bresults?[- ](driven|oriented)\\b', '\\bdetail[- ]oriented\\b', '\\bfast[- ]paced\\b',
    '\\bteam player\\b', '\\bhit the ground running\\b', '\\boutside the box\\b', '\\bself[- ]starter\\b', '\\bin conclusion\\b',
    '\\bit is worth noting\\b', '\\bI am writing to\\b', '\\b(perfect|great|ideal) fit\\b',
    '\\bin today\'s\\b', '\\bunwavering\\b', '\\bworld[- ]class\\b', '\\bbest[- ]in[- ]class\\b', '\\bnot (only|just|merely)\\b', '\\bmore than just\\b', '\\bever[- ]evolving\\b', '\\bstrong work ethic\\b',
    '\\bwhat sets me apart\\b', '\\bat its core\\b', '\\bwhat really matters\\b', '\\bplay(s|ed)? an? (key|crucial|pivotal|vital|central) role\\b', ', (underscoring|showcasing|highlighting|demonstrating|reflecting) (my|a|an|the|strong)\\b']),
  de: B(['\\bhochmotiviert\\w*', '\\bleidenschaft\\w*', '\\bdynamisch\\w*', '\\bteamfähig\\w*', '\\bbelastbar\\w*', '\\bhiermit bewerbe ich mich\\b', '\\bmit großem interesse\\b',
    '\\büber den tellerrand\\b', '\\bhands-on-mentalität\\b', '\\b(lösungs|ziel|ergebnis)orientiert\\w*', '\\bnahtlos\\w*', '\\bbegeistert\\w*', '\\bnicht nur\\b', '\\bmehr als nur\\b',
    '\\bunter beweis\\b', '\\bausgeprägte\\w* kommunikationsfähigkeit\\w*', '\\bproaktiv\\w*', '\\bspannende\\w* herausforderung\\w*', '\\bidealer? kandidat\\w*']),
  pt: B(['\\bapaixonad[oa]\\b', '\\bproativ[oa]\\b', '\\bdinâmic[oa]\\b', '\\bsólida experiência\\b', '\\bvenho por meio dest[ae]\\b', '\\bhands-on\\b', '\\bfora da caixa\\b',
    '\\bfocad[oa] em resultados\\b', '\\bampla experiência\\b', '\\balavanc\\w+', '\\bnão (apenas|só|somente)\\b', '\\bmais do que (apenas|só)\\b', '\\bagregar valor\\b', '\\bcomprovada experiência\\b']),
  fr: B(['\\bpassionn[ée]e?\\b', '\\bdynamique\\b', '\\bforce de proposition\\b', '\\bvif intérêt\\b', '\\bnon seulement\\b', '\\bbien plus qu', '\\bsolide expérience\\b', '\\bproactif\\w*', '\\bproactive\\b']),
  es: B(['\\bapasionad[oa]\\b', '\\bproactiv[oa]\\b', '\\bdinámic[oa]\\b', '\\bme dirijo a ustedes\\b', '\\borientad[oa] a resultados\\b', '\\bno (solo|sólo|solamente)\\b', '\\bamplia experiencia\\b', '\\baportar valor\\b']),
  it: B(['\\bappassionat[oa]\\b', '\\bdinamic[oa]\\b', '\\bproattiv[oa]\\b', '\\borientat[oa] ai risultati\\b', '\\bnon solo\\b', '\\bcomprovata esperienza\\b', '\\bvalore aggiunto\\b']),
  nl: B(['\\bgepassioneerd\\w*', '\\bgedreven\\b', '\\bresultaatgericht\\w*', '\\bteamspeler\\b', '\\bproactie[fv]\\w*', '\\bniet alleen\\b', '\\bdynamisch\\w*', '\\btoegevoegde waarde\\b']),
};
const WEAK = {
  en: B(['\\badditionally\\b', '\\bmoreover\\b', '\\bfurthermore\\b', '\\bcrucial\\b', '\\bpivotal\\b', '\\brobust\\b', '\\bholistic\\b', '\\bdynamic\\b', '\\bmeticulous(ly)?\\b', '\\benduring\\b',
    '\\bintricate\\b', '\\blandscape\\b', '\\bmeaningful\\b', '\\bfoster(s|ed|ing)?\\b', '\\bshowcas(e|es|ed|ing)\\b', '\\bunderscor(e|es|ed|ing)\\b', '\\bfacilitat(e|es|ed|ing)\\b',
    '\\butili[sz](e|es|ed|ing)\\b', '\\borchestrat(e|es|ed|ing)\\b']),
  de: B(['\\bdarüber hinaus\\b', '\\bzudem\\b', '\\bdes weiteren\\b', '\\bentscheidend\\w*', '\\bmaßgeblich\\w*', '\\bganzheitlich\\w*', '\\bfundiert\\w*', '\\bumfassend\\w*', '\\bwertvoll\\w*']),
  pt: B(['\\balém disso\\b', '\\bademais\\b', '\\bcrucial\\b', '(?<!ensino )\\bfundamental\\b', '\\brobust[oa]s?\\b', '\\bsignificativ[oa]s?\\b', '\\bholístic[oa]\\b', '\\bvalios[oa]s?\\b']),
  fr: B(['\\bde plus,', '\\ben outre\\b', '\\bcrucial\\w*', '\\bessentiel\\w*', '\\brobuste\\w*', '\\bprécieu\\w+', '\\bsignificati\\w+']),
  es: B(['\\bademás,', '\\basimismo\\b', '\\bcrucial\\w*', '\\bfundamental\\b', '\\brobust[oa]s?\\b', '\\bsignificativ[oa]s?\\b', '\\bvalios[oa]s?\\b']),
  it: B(['\\binoltre\\b', '\\bcruciale\\b', '\\bfondamentale\\b', '\\bsignificativ[oa]\\b', '\\bprezios[oa]\\b']),
  nl: B(['\\bbovendien\\b', '\\bdaarnaast\\b', '\\bcruciaal\\b', '\\brobuust\\w*', '\\bwaardevol\\w*', '\\bessentie\\w+']),
};

const FIRST_PERSON = {
  en: /\b(I|my|me|myself)\b/,
  de: /\b(ich|mein|meine|meinen|meinem|meiner|mir|mich)\b/i,
  pt: /\b(eu|meu|minha|meus|minhas)\b/i,
  fr: /\b(je|j'|mon|ma|mes)\b/i,
  es: /\b(yo|mi|mis)\b/i,
  it: /\b(io|mio|mia|miei|mie)\b/i,
  nl: /\b(ik|mijn)\b/i,
};

// ---------------------------------------------------------------------------------- assessment

const loose = (s) => String(s || '').toLowerCase().replace(/[\s\-_/]+/g, ' ');

/**
 * Looks at the finished documents and reports what a careful reader should check.
 * sources: the candidate's material + answers + the job text (what the AI was allowed to use), and the writing
 * sample, from which it may take the style but no wording.
 * layout: { cvPages, letterPages } from the renderer, when known.
 * Facts are looked at twice: names, numbers and dates here by rule, the sentences by the AI (app.checked, see factCheck).
 */
export function assess(app, sources, layout = {}) {
  const ct = country(app.country);
  const lang = app.language || 'en';
  const fields = textFields(app);
  const flags = [];
  const checks = [];
  const banned = BANNED[lang] || [];
  const fp = FIRST_PERSON[lang];

  const weak = { cv: [], letter: [] };
  const copied = copyFinder(sources.sample, sources.all);

  let dashes = 0;
  for (const [path, text] of Object.entries(fields)) {
    dashes += (text.match(/[‒-―]/g) || []).length;
    for (const re of banned) {
      const m = re.exec(text);
      if (m) flags.push({ path, kind: 'phrase', match: m[0], message: tr`Stock phrase: "${m[0]}"` });
    }
    for (const re of WEAK[lang] || []) {
      const m = re.exec(text);
      if (m) weak[path.startsWith('letter.') ? 'letter' : 'cv'].push({ path, kind: 'phrase', match: m[0], message: tr`Overused in AI text: "${m[0]}"` });
    }
    const ph = /\[[^\]\n]{2,40}\]|\bXYZ\b|\bLorem ipsum\b/i.exec(text);
    if (ph) flags.push({ path, kind: 'placeholder', match: ph[0], message: tr`Placeholder left in the text: ${ph[0]}` });
    if (/!/.test(text) && !path.endsWith('salutation')) flags.push({ path, kind: 'tone', match: '!', message: tr('Exclamation mark') });
    if (fp && /^cv\.experience\.\d+\.bullets/.test(path)) {
      const m = fp.exec(text);
      if (m) flags.push({ path, kind: 'pronoun', match: m[0], message: tr`CV bullets normally avoid "${m[0]}"` });
    }
    const lifted = copied(text);
    if (lifted) flags.push({ path, kind: 'copied', match: lifted, message: tr`Copied from your writing sample: "${lifted.length > 90 ? lifted.slice(0, 90).trim() + '...' : lifted}". Check that it belongs here.` });
  }

  // an ordinary word is only a sign in company: two different ones, or one next to a stock phrase
  for (const doc of ['cv', 'letter']) {
    const phrases = flags.filter((f) => f.kind === 'phrase' && f.path.startsWith(doc + '.'));
    const fresh = weak[doc].filter((w) => !phrases.some((f) => f.path === w.path && f.match.toLowerCase().includes(w.match.toLowerCase())));
    if (new Set(fresh.map((w) => w.match.toLowerCase())).size + phrases.length >= 2) flags.push(...fresh);
  }

  // what the documents claim: first the AI's findings, then what the rules find beside them
  const accepted = new Set(app.accepted || []);
  const found = aiFlags(app, fields);
  for (const f of checkFacts(app, fields, sources)) if (!found.some((x) => x.path === f.path && loose(x.match).includes(loose(f.match)))) found.push(f);
  for (const f of found) { f.key = flagKey(f); if (!accepted.has(f.key)) flags.push(f); }

  const an = (app.job && app.job.analysis) || {};
  const docText = loose(Object.values(fields).join('\n'));
  const coverage = (an.keywords || []).filter(Boolean).map((k) => ({ k, hit: docText.includes(loose(k)) }));
  const contact = String((an.job && an.job.contactPerson) || '').trim().split(/\s+/).pop();
  if (contact && contact.length > 1 && app.letter && app.letter.salutation && !loose(app.letter.salutation).includes(loose(contact))) {
    flags.push({ path: 'letter.salutation', kind: 'contact', match: app.letter.salutation, message: tr`The posting names ${an.job.contactPerson} as the contact. The greeting does not.` });
  }

  const phraseFlags = flags.filter((f) => f.kind === 'phrase').length;
  const letterWords = words((app.letter && app.letter.paragraphs || []).join(' '));
  const [lo, hi] = ct.letterWords;

  checks.push(dashes === 0
    ? { level: 'ok', title: tr('No em or en dashes'), detail: tr('Checked across both documents.') }
    : { level: 'bad', title: dashes > 1 ? tr`${dashes} dash characters found` : tr`${dashes} dash character found`, detail: tr('Run the humanizer again to remove them.') });
  checks.push(phraseFlags === 0
    ? { level: 'ok', title: tr('No stock phrases'), detail: tr('Nothing from the buzzword list.') }
    : { level: 'warn', title: phraseFlags > 1 ? tr`${phraseFlags} stock phrases` : tr`${phraseFlags} stock phrase`, detail: tr('Listed below. Reword them or let the AI do it.') });
  const facts = factState(app);
  checks.push(factRow(app, flags.filter((f) => FACT_KINDS.test(f.kind)).length, facts));
  if (flags.some((f) => f.kind === 'placeholder')) checks.push({ level: 'bad', title: tr('Placeholder text left'), detail: tr('Replace the bracketed text before sending.') });

  if (layout.cvPages) {
    const max = ct.cvPages;
    checks.push(layout.cvPages <= max
      ? { level: 'ok', title: layout.cvPages > 1 ? tr`CV: ${layout.cvPages} pages` : tr`CV: ${layout.cvPages} page`, detail: tr`Fits the ${tr(ct.name)} norm (up to ${max}).` }
      : { level: 'warn', title: tr`CV: ${layout.cvPages} pages`, detail: tr`${tr(ct.name)} employers expect ${max} at most. Shorten it or choose compact spacing.` });
  }
  if (app.letter) {
    const pagesOk = !layout.letterPages || layout.letterPages <= 1;
    if (!pagesOk) checks.push({ level: 'warn', title: tr`Cover letter: ${layout.letterPages} pages`, detail: tr('A cover letter should fit on one page. Ask the AI to shorten it.') });
    else if (letterWords > hi + 60) checks.push({ level: 'warn', title: tr`Cover letter: ${letterWords} words`, detail: tr`Longer than usual here (${lo}-${hi}).` });
    else if (letterWords < lo - 70) checks.push({ level: 'warn', title: tr`Cover letter: ${letterWords} words`, detail: tr`Shorter than usual here (${lo}-${hi}).` });
    else checks.push({ level: 'ok', title: tr`Cover letter: ${letterWords} words, one page`, detail: tr`Usual range here is ${lo}-${hi}.` });
  }

  const hits = coverage.filter((c) => c.hit).length;
  return { checks, flags, coverage, facts, stats: { letterWords, keywordHits: hits, keywordTotal: coverage.length } };
}

/** What identifies a finding, so that the user can say once and for all that it is right. */
const flagKey = (f) => hashText(`${f.kind}|${loose(f.match)}`);

/** The AI's open findings whose words still stand in the text. Lines may have moved since, so other fields are searched as well. */
function aiFlags(app, fields) {
  const out = [];
  const all = { ...claimFields(app), ...fields };
  for (const p of (app.checked && app.checked.problems) || []) {
    const word = p.words.find((w) => (all[p.path] || '').includes(w));
    const path = word ? p.path : Object.keys(all).find((k) => p.words.some((w) => w.length > 12 && all[k].includes(w)));
    if (!path) continue;
    const match = word || p.words.find((w) => all[path].includes(w));
    const base = /^cv\.(?:experience|education|certifications)\.\d+$/.exec(path);
    out.push({
      path: base ? path + (path.includes('education') ? '.degree' : path.includes('certifications') ? '.name' : '.role') : path,
      kind: 'ai', match, message: tr`"${match}" goes further than your material.`, why: p.why, line: p.line, cut: p.cut && (all[path] || '').includes(p.sentence) ? p.sentence : '',
    });
  }
  return out;
}

/** How far the AI's fact check covers the documents as they are now: { state: none | failed | stale | done, open }. */
export function factState(app) {
  const c = app.checked;
  if (!c) return { state: 'none', open: 0 };
  if (c.failed) return { state: 'failed', open: 0 };
  const seen = new Set(c.seen);
  const open = Object.values(claimFields(app)).filter((t) => !seen.has(hashText(t))).length;
  return { state: open ? 'stale' : 'done', open };
}

function factRow(app, n, { state, open }) {
  const c = app.checked;
  if (n) return { level: 'warn', title: n > 1 ? tr`${n} details to verify` : tr`${n} detail to verify`, detail: tr('JobMech could not find support for them in your material. They are listed below.') };
  if (state === 'done') {
    const fixed = c.fixed.length;
    return {
      level: 'ok', title: tr('Every claim was compared with your material'),
      detail: !fixed ? tr('Nothing goes beyond what you told JobMech.') : fixed > 1 ? tr`${fixed} sentences went too far and were corrected. See below.` : tr`${fixed} sentence went too far and was corrected. See below.`,
    };
  }
  if (state === 'failed') return { level: 'warn', title: tr('The fact check could not run'), detail: c.failed };
  if (state === 'stale') return { level: 'info', title: open > 1 ? tr`${open} passages have changed since the fact check` : tr`${open} passage has changed since the fact check`, detail: tr('Names, numbers and dates match your material. The new wording has not been compared yet.') };
  return { level: 'info', title: tr('Names, numbers and dates match your material'), detail: tr('Whether each sentence is true to it has not been checked yet.') };
}

/**
 * Builds the source texts used by assess(). others: the names of employers from other applications.
 * candidate: what the candidate told. gaps: what they said they do not have. job: the posting, which proves nothing about them.
 */
export function sourcesFor(app, memoryText, sample = '', others = []) {
  const { mine, gaps } = splitGaps(memoryText);
  const said = answersAsMaterial(app);
  const candidate = mine + '\n' + said.mine;
  const job = (app.job && app.job.text) || '';
  return { candidate, gaps: [...gaps, ...said.gaps], job, all: `${memoryText}\n${said.mine}\n${job}`, sample, others };
}
