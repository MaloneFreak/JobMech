// What went wrong with an AI request. Every provider words the same trouble in its own way, and what helps differs:
// a minute of patience, another model, a new key or tomorrow. This file reads the answer and says which of them it is.
import { tr, locale } from '../i18n.js';

/** Parses duration headers/messages ("12", "45.3s", "500ms", "1m5.2s", or ISO timestamps) into seconds. */
export function parseDurationSec(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
  if (/^\d{4}-\d{2}-\d{2}T/i.test(s)) {
    const ts = Date.parse(s);
    return Number.isFinite(ts) ? Math.max(0, (ts - Date.now()) / 1000) : 0;
  }
  const low = s.toLowerCase();
  let total = 0;
  let matched = false;
  for (const m of low.matchAll(/(\d+(?:\.\d+)?)\s*(ms|h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)(?![a-z])/g)) {
    matched = true;
    const n = parseFloat(m[1]);
    const u = m[2];
    if (u === 'ms') total += n / 1000;
    else if (u.startsWith('h')) total += n * 3600;
    else if (u.startsWith('m')) total += n * 60;
    else if (u.startsWith('s')) total += n;
  }
  return matched ? total : 0;
}

/** The error inside an answer: { text, all }. text is the sentence for the user, all is everything there is to search in. */
function errorOf(body) {
  let j;
  try { j = typeof body === 'string' ? JSON.parse(body) : body; } catch { const t = String(body || '').slice(0, 300); return { text: t, all: t }; }
  if (Array.isArray(j)) [j] = j;
  const e = (j && j.error != null ? j.error : j) || {};
  if (typeof e === 'string') return { text: e, all: JSON.stringify(j) };
  let text = String(e.message || (e.error && e.error.message) || (j && j.message) || '');
  const raw = e.metadata && e.metadata.raw ? String(e.metadata.raw) : '';
  if (raw) {
    let inner = raw;
    try { const r = JSON.parse(raw); inner = (r.error && (r.error.message || r.error)) || r.message || raw; } catch { /* plain words */ }
    text = /^provider returned error$/i.test(text.trim()) ? String(inner) : `${text} ${inner}`;
  }
  return { text, all: JSON.stringify(j || '') };
}

/** Seconds until the next midnight in a time zone. */
function toMidnight(timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(new Date()).map((x) => [x.type, +x.value]));
  return 86400 - ((p.hour % 24) * 3600 + p.minute * 60 + p.second);
}

const DAILY = /per[\s_-]?day|\bdaily\b|\b[RT]PD\b/i;
// How many requests a day the provider allows, where it says so: Google and Groq do. A limit on tokens is another matter.
const requestsADay = (all) => { const m = /RequestsPerDay[\s\S]{0,300}?"quotaValue"\s*:\s*"?(\d+)/.exec(all) || /requests per day[^"]{0,20}?limit:? (\d+)/i.exec(all); return m ? +m[1] : 0; };
const NO_CREDIT = /insufficient_quota|billing_not_active|billing_hard_limit|enforced_spend_limit|credit balance is too low|key limit exceeded|insufficient credits/i;
const BAD_KEY = /API_KEY_INVALID|API key (?:not valid|expired|not found)|invalid[\s_](?:x-)?api[\s_-]key|authentication_error|no auth credentials/i;

/**
 * Reads a refused request. headers and body as they came; id: the provider.
 * -> { kind, text, wait, until, perDay }. wait: seconds the provider asks for, 0 when it does not say. until: when a used-up
 *    daily limit ends. perDay: how many requests it was, when the provider names the number.
 * kind: auth     the key is wrong                     credit   nothing left to pay with
 *       quota    the limit of the day is used up      plan     this model is not in the user's plan
 *       rate     too many requests just now           busy     trouble on the provider's side
 *       model    no such model                        policy   the account's own privacy settings rule the model out
 *       region   not offered where the user is        param    the request itself was not understood
 */
export function readTrouble(status, headers, body, id = '') {
  const { text, all } = errorOf(body);
  const h = headers || {};
  const inside = /"retryDelay"\s*:\s*"([^"]+)"/.exec(all) || /"retry_after_seconds"\s*:\s*([\d.]+)/.exec(all) || /(?:try again|retry) (?:in|after)\s+((?:[\d.]+\s*(?:ms|h|m|s)\w*\s*)+)/i.exec(all);
  const wait = parseDurationSec(h['retry-after']) || (inside ? parseDurationSec(inside[1]) : 0);
  const make = (kind, more = {}) => ({ kind, text: text.replace(/\s+/g, ' ').trim(), wait, until: 0, perDay: 0, ...more });

  if (status === 401 || BAD_KEY.test(all)) return make('auth');
  if (status === 413) return make('too_large');
  if (/location is not supported|unsupported_country|not available in your (?:country|region)/i.test(all)) return make('region');
  if (status === 402 || NO_CREDIT.test(all)) return make('credit');
  if (status === 429) {
    if (/\blimit:\s*0\b/.test(text)) return make('plan');
    if (DAILY.test(all)) {
      const reset = /"x-ratelimit-reset"\s*:\s*"?(\d{13})/i.exec(all) || [0, /^\d{13}$/.test(h['x-ratelimit-reset'] || '') ? h['x-ratelimit-reset'] : 0];
      const until = +reset[1] || Date.now() + 1000 * (id === 'openrouter' ? toMidnight('UTC') : id === 'gemini' ? toMidnight('America/Los_Angeles') : wait || 0);
      return make('quota', { until: until > Date.now() + 1000 ? until : 0, perDay: requestsADay(all) });
    }
    return make('rate');
  }
  if (status === 404) return make(/data policy|privacy/i.test(all) ? 'policy' : 'model');
  if (status === 403) return make(/moderation|flagged/i.test(all) ? 'refusal' : /\bmodel\b/i.test(text) && !/\bkey\b/i.test(text) ? 'model' : 'auth');
  if (status === 408 || status >= 500 || /overloaded|temporarily unavailable/i.test(text)) return make('busy');
  return make(status === 400 || status === 422 ? 'param' : 'error');
}

/** An hour the user can plan with: "Wednesday 21:00". */
const hourOf = (ms) => new Date(ms).toLocaleString(locale(), { weekday: 'long', hour: '2-digit', minute: '2-digit' });

/** The trouble as one or two plain sentences: what is the matter and what helps. */
export function describeTrouble(t, name, status = 0) {
  // links and lists of metrics say nothing to the user
  const said = (t.text || '').replace(/\s*(?:For more information|To monitor your current usage|\* Quota exceeded|Please retry in)[\s\S]*$/i, '').replace(/\s*https?:\S+/g, '').trim();
  const tail = said ? ` (${said.slice(0, 260)})` : '';
  switch (t.kind) {
    case 'auth': return tr`${name} rejected the API key. Check it in Settings.${tail}`;
    case 'credit': return tr`${name} says the account has no credit left.${tail}`;
    case 'quota': return t.until
      ? tr`Your limit for today at ${name} is used up. It starts again on ${hourOf(t.until)}. To go on now, choose another model or provider in Settings.${tail}`
      : tr`Your limit for today at ${name} is used up. To go on now, choose another model or provider in Settings.${tail}`;
    case 'plan': return tr`Your plan at ${name} does not include this model. Pick another one in Settings.${tail}`;
    case 'policy': return tr`The privacy settings of your ${name} account rule this model out. Allow it there, or pick another model.${tail}`;
    case 'region': return tr`${name} does not offer this where you are. Choose another provider in Settings.${tail}`;
    case 'refusal': return tr('The AI declined to write this request. Try rephrasing the job text or use another model.');
    case 'model': return tr`${name} does not know this model. Pick another one in Settings.${tail}`;
    case 'too_large': return tr`${name} rejected the request because it exceeded the model's token limit.${tail}`;
    case 'rate': return t.wait > 90
      ? tr`${name} wants a pause of about ${Math.ceil(t.wait / 60)} minutes. Try again then, or pick another model.${tail}`
      : tr`${name} is rate limiting requests right now. Wait a minute or pick another model.${tail}`;
    case 'busy': return tr`${name} is having trouble at the moment (error ${status}). Try again shortly.${tail}`;
    default: return tr`${name} returned an error ${status}.${tail}`;
  }
}
