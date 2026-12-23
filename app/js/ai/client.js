// One chat call, any provider. Streams text as it is written, learns live token limits from
// provider headers, paces requests politely on tight TPM tiers, and distinguishes transient
// rate limits from permanently oversized payloads so the pipeline can compact and retry. An answer counts only when
// the provider says that it is complete, and a backup model steps in when the chosen one cannot answer.
import { http, secrets } from '../host.js';
import { PROVIDERS, baseUrl, hostOf } from './providers.js';
import { parseDurationSec, readTrouble, describeTrouble } from './trouble.js';
import { loadNotes, noteOf, note } from './notes.js';
import { estimateTokens } from './context.js';
import { state } from '../store.js';
import { sleep } from '../util.js';
import { tr } from '../i18n.js';

export class AiError extends Error {
  constructor(message, { status = 0, kind = 'error', tokenLimit = 0, requestedTokens = 0, truncated = false, wait = 0, until = 0, partial = '' } = {}) {
    super(message);
    this.name = 'AiError';
    this.status = status;
    // setup | too_large | format | refusal | empty | lost (the connection broke or the answer was cut off) | slow, and those of trouble.js
    this.kind = kind;
    this.tokenLimit = tokenLimit;
    this.requestedTokens = requestedTokens;
    this.truncated = truncated;
    this.wait = wait;
    this.until = until;
    this.partial = partial;
  }
}

/** The kinds of trouble that another choice in Settings can solve. */
export const FIX_IN_SETTINGS = /^(?:setup|auth|credit|quota|plan|policy|region|model|rate|busy|empty|slow)$/;

export function activeConfig() {
  const s = state.settings;
  const id = s.ai.provider;
  const p = PROVIDERS[id];
  if (!p) return { id: '', p: null, model: '', base: '' };
  return withNotes({ id, p, model: (s.ai.models[id] || p.defaultModel || '').trim(), base: baseUrl(id, s) });
}

const withNotes = (cfg) => ({ ...cfg, ctx: noteOf(cfg).ctx || 0, perDay: noteOf(cfg).perDay || 0 });

export const MAX_BACKUPS = 3;
/** The models of the same provider that the user named for the case that the chosen one cannot answer. */
export function backupsOf(cfg) {
  const list = ((state.settings.ai.backups || {})[cfg.id] || []).map((m) => String(m || '').trim()).filter((m) => m && m !== cfg.model);
  return [...new Set(list)].slice(0, MAX_BACKUPS).map((model) => withNotes({ ...cfg, model }));
}

const reading = new Map();
/**
 * How much the chosen model can read, asked once and then remembered. Without an answer the careful estimates in
 * context.js stay in place, so nothing here may fail or hold up the writing for long.
 */
export async function learnModel(cfg = activeConfig()) {
  await loadNotes();
  if (!cfg.p || !cfg.model || !/^(?:openrouter|ollama)$/.test(cfg.id) || noteOf(cfg).ctx) return;
  const k = rateKey(cfg);
  if (!reading.has(k)) reading.set(k, (async () => {
    if (cfg.id === 'ollama') {
      const r = await http({ url: cfg.base + '/api/show', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: cfg.model }), timeoutMs: 8000 });
      const info = r.status === 200 ? JSON.parse(r.body).model_info || {} : {};
      const ctx = +info[Object.keys(info).find((x) => /\.context_length$/.test(x))] || 0;
      if (ctx) await note(cfg, { ctx });
      return;
    }
    const r = await http({ url: cfg.base + '/models', timeoutMs: 15000 });
    const all = r.status === 200 ? JSON.parse(r.body).data || [] : [];
    for (const c of [cfg, ...backupsOf(cfg)]) { const m = all.find((x) => x.id === c.model); if (m && m.context_length) await note(c, { ctx: +m.context_length }); }
  })().catch(() => {}));
  await reading.get(k);
}

/** { ok, reason } - whether a generation can start right now. */
export async function readiness() {
  const cfg = activeConfig();
  if (!cfg.p) return { ok: false, reason: tr('No AI engine is set up yet.') };
  if (!cfg.model) return { ok: false, reason: tr`Choose a model for ${cfg.p.name}.` };
  if (cfg.p.key === true) {
    const info = await secrets.info(cfg.id);
    if (!info.exists) return { ok: false, reason: tr`Add your ${cfg.p.name} API key.` };
  }
  return { ok: true, reason: '' };
}

// ---------------------------------------------------------------------------------- live rate-limit awareness

const rateState = new Map();
const rateKey = (cfg) => (cfg && cfg.id ? `${cfg.id}:${cfg.model || ''}` : '');

const intHeader = (h, name) => {
  if (!h || h[name] == null || h[name] === '') return null;
  const n = parseInt(String(h[name]), 10);
  return Number.isFinite(n) ? n : null;
};

/**
 * Extracts rate-limit headers and error-body clues (Groq TPM messages, OpenAI context errors) and separates
 * permanently oversized requests from transient busy windows.
 */
export function parseRateInfo(headers, body, status = 0) {
  const h = headers || {};
  const text = String(body || '');
  let limitTokens = intHeader(h, 'x-ratelimit-limit-tokens') ?? intHeader(h, 'anthropic-ratelimit-tokens-limit') ?? 0;
  const remainingTokens = intHeader(h, 'x-ratelimit-remaining-tokens') ?? intHeader(h, 'anthropic-ratelimit-tokens-remaining');
  const resetTokensSec = parseDurationSec(h['x-ratelimit-reset-tokens'] || h['anthropic-ratelimit-tokens-reset']);
  const remainingReqs = intHeader(h, 'x-ratelimit-remaining-requests') ?? intHeader(h, 'anthropic-ratelimit-requests-remaining');
  const resetReqsSec = parseDurationSec(h['x-ratelimit-reset-requests'] || h['anthropic-ratelimit-requests-reset']);

  const limMatch = /\bLimit\s+(\d+)\b/i.exec(text) || /maximum\s+context\s+length\s+is\s+(\d+)\s+tokens/i.exec(text);
  const reqMatch = /\bRequested\s+(\d+)\b/i.exec(text);
  const usedMatch = /\bUsed\s+(\d+)\b/i.exec(text);

  const bodyLimit = limMatch ? parseInt(limMatch[1], 10) : 0;
  if (bodyLimit > 0 && (!limitTokens || bodyLimit < limitTokens)) limitTokens = bodyLimit;
  const requestedTokens = reqMatch ? parseInt(reqMatch[1], 10) : 0;
  const usedTokens = usedMatch ? parseInt(usedMatch[1], 10) : 0;

  const transientTpm = usedTokens > 0 && requestedTokens > 0 && limitTokens > 0 && requestedTokens <= limitTokens;
  const bodyTooLarge = /(?:request\s+too\s+large|context_length_exceeded|maximum\s+context\s+length|prompt\s+is\s+too\s+long|too\s+many\s+tokens|input\s+is\s+too\s+long|reduce\s+the\s+length\s+of\s+the\s+messages)/i.test(text);
  const tooLarge = status === 413
    || (requestedTokens > 0 && limitTokens > 0 && requestedTokens > limitTokens)
    || ((status === 400 || status === 422 || status === 429) && bodyTooLarge && !transientTpm);

  return { limitTokens, remainingTokens, resetTokensSec, remainingReqs, resetReqsSec, requestedTokens, usedTokens, tooLarge };
}

export function learnedLimitFor(cfg) {
  const st = rateState.get(rateKey(cfg));
  if (!st) return 0;
  if (st.hardLimit && st.limitTokens) return Math.min(st.hardLimit, st.limitTokens);
  return st.hardLimit || st.limitTokens || 0;
}

export function noteLimit(cfg, limit) {
  const k = rateKey(cfg);
  if (!k || !limit || limit <= 0) return;
  const prev = rateState.get(k) || {};
  const hardLimit = prev.hardLimit ? Math.min(prev.hardLimit, limit) : limit;
  const limitTokens = prev.limitTokens ? Math.min(prev.limitTokens, limit) : limit;
  rateState.set(k, { ...prev, hardLimit, limitTokens, updatedAt: Date.now() });
}

function recordRateHeaders(cfg, headers) {
  const k = rateKey(cfg);
  if (!k || !headers) return;
  const info = parseRateInfo(headers, '', 200);
  if (!info.limitTokens && info.remainingTokens == null && info.remainingReqs == null) return;
  const now = Date.now();
  const prev = rateState.get(k) || {};
  rateState.set(k, {
    ...prev,
    limitTokens: info.limitTokens || prev.limitTokens || 0,
    remainingTokens: info.remainingTokens != null ? info.remainingTokens : prev.remainingTokens,
    resetTokensAt: info.resetTokensSec > 0 ? now + info.resetTokensSec * 1000 : (prev.resetTokensAt || 0),
    remainingReqs: info.remainingReqs != null ? info.remainingReqs : prev.remainingReqs,
    limitReqs: intHeader(headers, 'x-ratelimit-limit-requests') || prev.limitReqs || 0,
    resetReqsAt: info.resetReqsSec > 0 ? now + info.resetReqsSec * 1000 : (prev.resetReqsAt || 0),
    updatedAt: now,
  });
}

export function resetRateState() { rateState.clear(); resting.clear(); reading.clear(); endless.clear(); }

function abortError() {
  const e = new Error(tr('Cancelled'));
  e.name = 'AbortError';
  return e;
}

/** Sleeps for `ms` while honouring `signal` immediately and optionally ticking each second. */
function sleepAbortable(ms, signal, onTick) {
  if (signal && signal.aborted) return Promise.reject(abortError());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const end = Date.now() + ms;
    let tickTimer = null;
    const cleanup = () => {
      clearTimeout(doneTimer);
      if (tickTimer) clearInterval(tickTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => { cleanup(); reject(abortError()); };
    const doneTimer = setTimeout(() => { cleanup(); resolve(); }, ms);
    if (onTick) {
      onTick(Math.max(1, Math.ceil(ms / 1000)));
      if (ms >= 1500) {
        tickTimer = setInterval(() => {
          const left = Math.max(1, Math.ceil((end - Date.now()) / 1000));
          onTick(left);
        }, 1000);
      }
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function paceIfNeeded(cfg, o, more) {
  const st = rateState.get(rateKey(cfg));
  if (!st) return;
  const now = Date.now();
  let waitMs = 0;
  if (st.remainingTokens != null && st.resetTokensAt > now) {
    const need = estimateTokens(o.system) + estimateTokens(o.user) + (o.expectedOut || 900);
    const threshold = st.limitTokens ? Math.min(need, Math.floor(st.limitTokens * 0.9)) : need;
    if (st.remainingTokens < threshold) waitMs = Math.max(waitMs, st.resetTokensAt - now + 250);
  }
  if (st.remainingReqs === 0 && st.resetReqsAt > now) {
    waitMs = Math.max(waitMs, st.resetReqsAt - now + 250);
  }
  if (waitMs > 200 && waitMs <= (more ? 8000 : 62000)) {
    await sleepAbortable(waitMs, o.signal, (sec) => {
      if (o.onStatus) o.onStatus(tr`${cfg.p.name} needs a short pause to stay within its token limit. Continuing in ${sec} s`);
    });
  }
}

// ---------------------------------------------------------------------------------- request & stream parsing

const supportsEffort = (m) => /^claude-(fable-5|mythos-5|opus-5|opus-4-[5-8]|sonnet-5|sonnet-4-6|haiku-5)/.test(m);
const supportsFallbacks = (m) => /^claude-(fable-5-[12]|opus-5|sonnet-5-[56])/.test(m);

// The optional parts of a request, and how a provider names them when it refuses one.
const OPTIONAL = {
  temperature: /temperature/i,
  json: /response_?format|response_?mime_?type|json_object|\bformat\b/i,
  effort: /output_config|\beffort\b/i,
  fallbacks: /fallback/i,
  thoughts: /thinking|thought/i,
  length: /max_tokens/i,
};

/** no: the optional parts to leave out. `used` names the ones that went in. */
function buildRequest(cfg, o, no) {
  const { p, id, model, base } = cfg;
  const headers = { 'Content-Type': 'application/json' };
  const used = [];
  const use = (part, wanted = true) => { if (!wanted || no.has(part)) return false; used.push(part); return true; };
  let url = '';
  let body = {};

  if (p.kind === 'anthropic') {
    url = base + '/messages';
    headers['x-api-key'] = '{{secret}}';
    headers['anthropic-version'] = '2026-10-21';
    body = { model, max_tokens: use('length') ? 64000 : 16000, stream: true, system: o.system, messages: [{ role: 'user', content: o.user }] };
    if (supportsEffort(model) && use('effort')) body.output_config = { effort: o.effort || 'medium' };
    if (supportsFallbacks(model) && use('fallbacks')) {
      // If a safety classifier declines, the API re-runs the request on its default fallback model.
      body.fallbacks = 'default';
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    }
  } else if (p.kind === 'gemini') {
    url = `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    headers['x-goog-api-key'] = '{{secret}}';
    body = { systemInstruction: { parts: [{ text: o.system }] }, contents: [{ role: 'user', parts: [{ text: o.user }] }], generationConfig: {} };
    if (use('json', o.json)) body.generationConfig.responseMimeType = 'application/json';
    if (use('thoughts')) body.generationConfig.thinkingConfig = { includeThoughts: true };       // a sign of life while it thinks
  } else if (p.kind === 'ollama') {
    url = base + '/api/chat';
    body = {
      model, stream: true,
      messages: [{ role: 'system', content: o.system }, { role: 'user', content: o.user }],
      options: { temperature: o.temperature == null ? 0.5 : o.temperature, num_ctx: localRoom(cfg) },
    };
    if (use('json', o.json)) body.format = 'json';
  } else {
    url = base + '/chat/completions';
    headers.Accept = 'text/event-stream';
    if (o.hasKey) headers.Authorization = 'Bearer {{secret}}';
    if (id === 'openrouter') headers['X-Title'] = 'JobMech';
    body = { model, stream: true, messages: [{ role: 'system', content: o.system }, { role: 'user', content: o.user }] };
    if (use('temperature', o.temperature != null)) body.temperature = o.temperature;
    if (use('json', o.json)) body.response_format = { type: 'json_object' };
  }
  return { url, headers, body: JSON.stringify(body), secret: o.hasKey ? id : '', used };
}

// Ollama cuts a prompt that does not fit without a word. The size stays the same for every request, because changing it
// makes Ollama load the model again, and it never goes beyond what the model was made for.
const localRoom = (cfg) => Math.min(16384, cfg.ctx || 16384);

/** Feeds raw stream text, calls back with complete lines. */
function lineSplitter(onLine) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  };
}

// How each provider says that an answer is complete. '' when it has not said so.
const FINISH = {
  ollama: (r) => (r === 'length' ? 'max_tokens' : r === 'load' || r === 'unload' ? '' : 'stop'),
  gemini: (r) => (/SAFETY|PROHIBITED|BLOCK|SPII|RECITATION/i.test(r) ? 'refusal' : r === 'MAX_TOKENS' ? 'max_tokens' : /^(?:OTHER|LANGUAGE|MALFORMED)/i.test(r) ? 'error' : 'stop'),
  openai: (r) => (r === 'length' ? 'max_tokens' : r === 'content_filter' ? 'refusal' : r === 'error' ? 'error' : 'stop'),
};

function readEvent(kind, j, sink) {
  if (kind === 'ollama') {
    if (j.error) { sink.fail(j); return; }
    if (j.message && j.message.content) sink.add(j.message.content);
    else if (j.message && j.message.thinking) sink.thinking();
    if (j.done) sink.finish = FINISH.ollama(j.done_reason);
    return;
  }
  if (kind === 'anthropic') {
    if (j.type === 'error') { sink.fail(j); return; }
    if (j.type === 'message_start' && j.message && j.message.model) sink.model = j.message.model;
    if (j.type === 'content_block_delta' && j.delta) {
      if (j.delta.type === 'text_delta') sink.add(j.delta.text || '');
      else sink.thinking();
    } else if (j.type === 'content_block_start') sink.thinking();
    else if (j.type === 'message_delta' && j.delta && j.delta.stop_reason) sink.finish = j.delta.stop_reason;
    else if (j.type === 'message') {                                     // the whole answer in one piece
      for (const b of j.content || []) if (b.type === 'text') sink.add(b.text || '');
      sink.finish = j.stop_reason || 'stop';
    }
    return;
  }
  if (kind === 'gemini') {
    if (j.error) { sink.fail(j); return; }
    if (j.promptFeedback && j.promptFeedback.blockReason) sink.finish = 'refusal';
    if (j.modelVersion) sink.model = j.modelVersion;
    const c = j.candidates && j.candidates[0];
    if (!c) return;
    for (const part of (c.content && c.content.parts) || []) {
      if (part.thought) sink.thinking();
      else if (part.text) sink.add(part.text);
    }
    if (c.finishReason) sink.finish = FINISH.gemini(c.finishReason);
    return;
  }
  if (j.model) sink.model = j.model;
  const c = j.choices && j.choices[0];
  if (j.error || (c && c.error)) { sink.fail(j.error ? j : c); return; }
  if (!c) return;
  const dl = c.delta || c.message || {};
  if (typeof dl.content === 'string' && dl.content) sink.add(dl.content);
  else if (dl.reasoning || dl.reasoning_content) sink.thinking();
  if (dl.refusal) sink.refused = true;
  if (c.finish_reason) sink.finish = FINISH.openai(c.finish_reason);
  else if (c.message) sink.finish = 'stop';
}

function makeParser(kind, sink) {
  return lineSplitter((line) => {
    let d = line;
    if (kind !== 'ollama') {
      if (!line.startsWith('data:')) return;
      d = line.slice(5).trim();
      if (d === '[DONE]') { sink.finish = sink.finish || 'stop'; return; }
    }
    let j; try { j = JSON.parse(d); } catch { return; }
    if (j) { sink.events++; readEvent(kind, j, sink); }
  });
}

/** A server that ignores "stream" sends one plain JSON document, or a list of them, which the event reader skips. */
function readWhole(kind, raw, sink) {
  let j; try { j = JSON.parse(raw); } catch { return; }
  for (const x of Array.isArray(j) ? j : [j]) if (x && typeof x === 'object') { sink.events++; readEvent(kind, x, sink); }
}

// What the host says when a connection fails on the way. "Nothing is answering" is not among them: a local AI app that
// is not running will not be there two seconds later either.
const BROKEN = /^(Could not reach|Could not connect|The connection to|Network error)/;

// Seconds without a sign of life before a connection counts as dead: until the first word, and between two words.
// A model on the user's own computer may first have to be loaded and read the whole prompt.
// spare: until the first word when a backup model is waiting, test: in the connection test.
// pause: how long it waits after the first, second and third time a provider is too busy.
export const patience = { first: 240, spare: 120, test: 75, next: 90, localFirst: 600, localNext: 180, pause: [5, 14, 25] };

/** Runs one request and gives up when nothing arrives for too long. Reading the answer is up to the caller. */
async function send(cfg, req, o, sink, more, onChunk) {
  const own = cfg.id === 'ollama' || cfg.id === 'custom';
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  let stalled = false;
  let seen = -1;
  let since = Date.now();
  if (o.signal) { if (o.signal.aborted) throw abortError(); o.signal.addEventListener('abort', stop, { once: true }); }
  const watch = setInterval(() => {
    if (sink.events !== seen) { seen = sink.events; since = Date.now(); return; }
    const limit = seen > 0 ? (own ? patience.localNext : patience.next) : own ? patience.localFirst : o.alone ? patience.test : more ? patience.spare : patience.first;
    if (Date.now() - since > limit * 1000) { stalled = true; stop(); }
  }, 500);
  try {
    return await http({ url: req.url, method: 'POST', headers: req.headers, body: req.body, secret: req.secret, stream: true, timeoutMs: 900000, signal: ctrl.signal }, onChunk);
  } catch (e) {
    if (!stalled) throw e;
    throw new AiError(sink.text
      ? tr`${cfg.p.name} stopped in the middle of the answer. Try again, or pick another model.`
      : tr`${cfg.p.name} did not start to answer in time. Try again, or pick a faster model.`, { kind: 'slow', partial: sink.text });
  } finally {
    clearInterval(watch);
    if (o.signal) o.signal.removeEventListener('abort', stop);
  }
}

// Trouble that another model does not have. With a wrong key, an empty account or no network, every model fails alike.
const TRY_ANOTHER = /^(?:rate|busy|quota|plan|policy|model|empty|slow|lost|refusal|param|error)$/;
const resting = new Map();                                    // model -> until when it is not worth asking

/**
 * chat({ system, user, json, temperature, effort, expectedOut, task, avoid, signal, onDelta, onStatus, onModel })
 * -> { text, model, truncated }. onDelta(fullTextSoFar) is throttled; onStatus(message) reports waits and retries;
 * onModel(model) says who wrote the answer. When the chosen model cannot answer, the user's backup models are asked.
 */
export async function chat(o) {
  const main = activeConfig();
  if (!main.p) throw new AiError(tr('No AI engine is set up yet. Open Settings to choose one.'), { kind: 'setup' });
  if (!main.model) throw new AiError(tr`Choose a model for ${main.p.name} in Settings.`, { kind: 'setup' });

  if (main.p.kind === 'mock') {
    const { mockReply } = await import('./mock.js');
    const r = await mockStream(mockReply(o), o);
    if (o.onModel) o.onModel(r.model);
    return r;
  }

  let hasKey = false;
  if (main.p.key) {
    hasKey = (await secrets.info(main.id)).exists;
    if (!hasKey && main.p.key === true) throw new AiError(tr`Add your ${main.p.name} API key in Settings.`, { kind: 'setup' });
    if (hasKey && main.id === 'custom') {
      // the key is bound to the host it was saved for; a changed address needs the key saved again
      const info = await secrets.info('custom');
      if (info.host && info.host !== hostOf(main.base)) hasKey = false;
    }
  }
  await loadNotes();

  let line = [withNotes(main), ...(o.alone ? [] : backupsOf(main))].filter((cfg) => !(o.avoid || []).includes(cfg.model));
  const awake = line.filter((cfg) => !(resting.get(rateKey(cfg)) > Date.now()));
  if (awake.length) line = awake;
  let first = null;
  for (const [i, cfg] of line.entries()) {
    if (o.onStatus && cfg.model !== main.model) o.onStatus(tr`${main.model} cannot answer right now. Going on with ${cfg.model}`);
    try {
      const r = await ask(cfg, { ...o, hasKey }, i < line.length - 1);
      if (o.onModel) o.onModel(cfg.model);
      resting.delete(rateKey(cfg));
      return r;
    } catch (e) {
      const other = e instanceof AiError && (TRY_ANOTHER.test(e.kind) || (e.kind === 'too_large' && cfg.model !== main.model));
      if (!other) throw e;
      if (e.kind === 'quota' || e.kind === 'plan' || e.kind === 'model') resting.set(rateKey(cfg), e.until || Date.now() + 3600000);
      else if (e.kind === 'rate' || e.kind === 'busy' || e.kind === 'slow') resting.set(rateKey(cfg), Date.now() + Math.max(180, e.wait || 0) * 1000);
      first = first || e;
    }
  }
  if (line.length > 1) first.message += ' ' + tr`The backup models could not answer either.`;
  throw first;
}

/** One model, with the patience its kind of trouble deserves. more: another model is waiting, so it gets less of it. */
async function ask(cfg, o, more) {
  const { name } = cfg.p;
  const room = cfg.id === 'ollama' ? localRoom(cfg) : 0;
  if (room) {
    const need = estimateTokens(o.system) + estimateTokens(o.user) + Math.min(600, o.expectedOut || 600);
    if (need > room) throw new AiError(tr`This request is too long for ${cfg.model}. Choose a local model that can read more, or another provider in Settings.`, { kind: 'too_large', tokenLimit: room, requestedTokens: need });
  }
  await paceIfNeeded(cfg, o, more);

  const no = new Set(noteOf(cfg).no || []);
  const refused = new Set();                                  // parts this model turned down just now
  let waits = 0;
  let breaks = 0;
  let empties = 0;
  const again = async (wait, text) => {
    const say = (sec) => { if (o.onStatus) o.onStatus(text(sec)); };
    say(Math.max(1, Math.round(wait)));
    await sleepAbortable(wait * 1000, o.signal, wait >= 2 ? say : null);
  };
  const broke = (wait) => again(wait, (sec) => tr`The connection to ${name} broke. Trying again in ${sec} s`);

  for (;;) {
    const req = buildRequest(cfg, o, new Set([...no, ...refused]));
    let lastEmit = 0;
    const sink = {
      text: '', failed: null, finish: '', model: '', events: 0, refused: false,
      add(t) {
        sink.text += t;
        const now = performance.now();
        if (o.onDelta && now - lastEmit > 90) { lastEmit = now; o.onDelta(sink.text); }
      },
      fail(j) { sink.failed = sink.failed || j; },
      thinking() { if (!sink.text && o.onStatus) o.onStatus('thinking'); },
    };
    const parse = makeParser(cfg.p.kind, sink);
    let raw = '';
    let r;
    try {
      r = await send(cfg, req, o, sink, more, (chunk) => { if (raw.length < 4000000) raw += chunk; parse(chunk); });
    } catch (e) {
      // Wi-Fi that drops for a moment must not cost the user a half-finished application
      const cut = e.kind === 'slow' && e.partial;
      if ((!cut && !BROKEN.test(e.raw || '')) || breaks >= (cut ? 1 : 2)) throw e;
      breaks++;
      await broke(breaks === 1 ? 2 : 6);
      continue;
    }
    parse('\n');
    recordRateHeaders(cfg, r.headers);
    if (r.status < 400 && !sink.events) readWhole(cfg.p.kind, r.body || raw, sink);
    // Google breaks off an answer it has begun with a plain error document, outside the event format
    const late = !sink.finish && !sink.failed && /(?:^|\n)(\{\s*"error"[\s\S]*\})\s*$/.exec(raw);
    if (late) readWhole(cfg.p.kind, late[1], sink);

    // ---- refused, at once or in the middle of the answer
    if (r.status >= 400 || sink.failed) {
      const status = r.status >= 400 ? r.status : statusOf(sink.failed);
      const body = r.status >= 400 ? r.body : JSON.stringify(sink.failed);
      const info = parseRateInfo(r.headers, body, status);
      if (info.limitTokens > 0) noteLimit(cfg, info.limitTokens);
      const t = readTrouble(status, r.headers, body, cfg.id);
      if (t.perDay) await note(cfg, { perDay: t.perDay });
      const error = (kind) => new AiError(describeTrouble({ ...t, kind }, name, status), {
        status, kind, wait: t.wait, until: t.until, tokenLimit: info.limitTokens, requestedTokens: info.requestedTokens,
      });
      if (info.tooLarge) throw error('too_large');
      if (t.kind === 'param' || (cfg.id === 'custom' && status === 500 && !waits)) {
        // Leave out what the model turned down, or, when it does not say, everything that is not essential.
        const named = req.used.filter((part) => OPTIONAL[part].test(body));
        const out = named.length ? named : req.used;
        if (out.length) { for (const part of out) refused.add(part); continue; }
      }
      if ((t.kind === 'rate' || t.kind === 'busy') && waits < (more ? 2 : 3) && t.wait <= (more ? 15 : 90)) {
        const hint = t.wait || (status === 429 ? info.resetTokensSec : 0);
        await again(Math.min(65, Math.max(0, hint)) || patience.pause[waits], (sec) => tr`${name} is busy. Trying again in ${sec} s`);
        waits++;
        continue;
      }
      throw error(t.kind);
    }

    // ---- answered
    const text = sink.text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();
    if (sink.finish === 'refusal' || (sink.refused && !text)) throw new AiError(describeTrouble({ kind: 'refusal' }, name), { kind: 'refusal' });
    const cutOff = sink.finish === 'max_tokens' || sink.finish === 'model_context_window_exceeded';
    if (!text || /^<think>/i.test(text)) {
      if (cutOff) throw new AiError(tr`${cfg.model} used up its whole answer on thinking and wrote nothing. Pick another model in Settings.`, { kind: 'empty' });
      if (sink.finish && empties++ < 1) continue;
      if (sink.finish) throw new AiError(tr`${name} returned an empty answer. Try again or pick another model.`, { kind: 'empty' });
    }
    if (!sink.finish || sink.finish === 'error') {
      // The end is missing. Some small servers never announce it: they are recognised by an answer that is whole all the same.
      const whole = o.json ? !!parseJsonLoose(text) : /[.!?)"'\]}”»]$/.test(text);
      if (cfg.id === 'custom' && whole && !sink.finish && (breaks || endless.has(rateKey(cfg)))) endless.add(rateKey(cfg));
      else if (breaks < (more ? 1 : 2)) { breaks++; await broke(breaks === 1 ? 2 : 6); continue; }
      else throw new AiError(tr`The answer from ${name} broke off before the end. Try again, or pick another model.`, { kind: 'lost', partial: text });
    }
    if (refused.size) await note(cfg, { no: [...new Set([...no, ...refused])] });
    if (o.onDelta) o.onDelta(text);
    return { text, model: cfg.model, truncated: cutOff };
  }
}
const endless = new Set();

/** The HTTP status an error in the middle of a stream would have had. */
function statusOf(j) {
  const e = (j && j.error) || {};
  const code = +(e.code || e.status || e.status_code) || 0;
  if (code >= 400) return code;
  const words = JSON.stringify(j);
  return /rate.?limit|too many requests|resource_exhausted|quota/i.test(words) ? 429 : /overload|capacity|unavailable/i.test(words) ? 503 : /invalid_request|bad request/i.test(words) ? 400 : 500;
}

async function mockStream(full, o) {
  let shown = '';
  const step = Math.max(40, Math.ceil(full.length / 14));
  for (let i = 0; i < full.length; i += step) {
    if (o.signal && o.signal.aborted) throw abortError();
    shown = full.slice(0, i + step);
    if (o.onDelta) o.onDelta(shown);
    await sleep(45);
  }
  return { text: full, model: 'mock-writer', truncated: false };
}

// ---- JSON answers ------------------------------------------------------------------------------

function repairJson(s) {
  let out = '';
  let inStr = false;
  let escp = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (escp) { out += ch; escp = false; continue; }
      if (ch === '\\') { out += ch; escp = true; continue; }
      if (ch === '"') { inStr = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') continue;
      if (ch === '\t') { out += '\\t'; continue; }
      out += ch;
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

export function parseJsonLoose(text) {
  let t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const tries = [t];
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  for (const cand of tries) {
    try { return JSON.parse(cand); } catch { /* next */ }
    try { return JSON.parse(repairJson(cand)); } catch { /* next */ }
  }
  return null;
}

/**
 * Like chat(), but returns a parsed object. Asks once more when the answer is not valid JSON or fails o.validate, and
 * then leaves it to the first backup model, if there is one.
 */
export async function chatJson(o) {
  let last = null;
  let extra = '';
  const cfg = activeConfig();
  const tries = cfg.p && !o.alone && backupsOf(cfg).length ? 3 : 2;
  for (let attempt = 0; attempt < tries; attempt++) {
    const r = await chat({ ...o, json: true, user: o.user + extra, temperature: attempt === 0 ? o.temperature : 0.2, avoid: attempt === 2 ? [cfg.model] : [] });
    last = r;
    const obj = parseJsonLoose(r.text);
    const read = obj && typeof obj === 'object' && !Array.isArray(obj);
    if (read && !r.truncated && (!o.validate || o.validate(obj))) return obj;
    // A cut-off object can look whole when it breaks between two entries, so it is only used when nothing better came.
    if (read && r.truncated && attempt === tries - 1 && (!o.validate || o.validate(obj)) && !o.whole) return obj;
    extra = r.truncated
      ? '\n\nIMPORTANT: your previous answer was cut off before the JSON closed. Keep wording slightly tighter and reply with ONE complete, valid JSON object only.'
      : read
        ? '\n\nIMPORTANT: your previous answer left out parts of the requested object. Reply with ONE valid JSON object that has every field of the format above, filled in.'
        : '\n\nIMPORTANT: your previous answer could not be read. Reply with ONE valid JSON object only: no commentary, no markdown fences, every string properly quoted and closed.';
    if (attempt < tries - 1 && o.onStatus) o.onStatus(tr('The answer was incomplete. Asking once more'));
  }
  const truncated = !!(last && last.truncated);
  const why = truncated ? tr(' The answer was cut off, which usually means the model has a small output limit.') : '';
  throw new AiError(tr`The AI answered in a format JobMech could not read.${why} Try again, or choose a stronger model in Settings.`, { kind: 'format', truncated });
}

const TEST_TEXT = 'Grüße aus São Paulo, où ça va';

/**
 * A small request that needs what every real one needs: a complete answer, the JSON format and letters beyond English.
 * -> { model, seconds, format, notes }. notes: what the user should know about this model, in plain words.
 */
export async function testConnection(o = {}) {
  const cfg = activeConfig();
  const t0 = performance.now();
  const r = await chat({
    ...o, alone: true, json: true, temperature: 0, effort: 'low', expectedOut: 80, task: 'ping',
    system: 'You are a connection test. Follow the instruction exactly. Return ONE JSON object and nothing else.',
    user: `Return this object and put the result of 19 + 23 in "sum":\n{ "answer": "OK", "text": "${TEST_TEXT}", "sum": 0 }`,
  });
  const seconds = (performance.now() - t0) / 1000;
  const j = parseJsonLoose(r.text) || {};
  const notes = [];
  const format = String(j.answer).toUpperCase() === 'OK' && +j.sum === 42;
  if (format && j.text !== TEST_TEXT) notes.push(tr('It changes accented letters. Check names and special characters in the documents.'));
  if (seconds > 40) notes.push(tr('It is slow at the moment: one application could take more than ten minutes.'));
  if (cfg.p.kind !== 'mock') {
    await learnModel(cfg);
    const { ctx } = noteOf(cfg);
    if (ctx && ctx < 12000) notes.push(tr`It can only read about ${Math.round(ctx / 1000)},000 tokens at a time, so a long background is shortened.`);
    const left = await requestsLeft(cfg).catch(() => null);
    if (left) notes.push(tr`Free requests left today: ${left.left} of ${left.limit}. One application takes about 5.`);
  }
  return { model: r.model, seconds, format, notes };
}

/** What is left of the free requests of the day, where the provider tells: { left, limit }. */
async function requestsLeft(cfg) {
  if (cfg.id === 'openrouter' && /:free$|^openrouter\/free$/.test(cfg.model)) {
    const r = await http({ url: cfg.base + '/key', headers: { Authorization: 'Bearer {{secret}}' }, secret: cfg.id, timeoutMs: 10000 });
    const d = r.status === 200 ? (JSON.parse(r.body).data || {}).free_model_daily_requests : null;
    return d && d.limit ? { left: d.remaining, limit: d.limit } : null;
  }
  const st = rateState.get(rateKey(cfg));
  return cfg.id === 'groq' && st && st.limitReqs ? { left: st.remainingReqs, limit: st.limitReqs } : null;       // Groq counts requests by the day
}
