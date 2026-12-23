// AI providers. Model catalogues change every few weeks, so apart from a short list of known
// Claude models nothing is hard-coded: the app asks each provider for its current models.
import { http } from '../host.js';
import { tr } from '../i18n.js';
import { readTrouble, describeTrouble } from './trouble.js';

export const PROVIDERS = {
  openrouter: {
    id: 'openrouter', name: 'OpenRouter', kind: 'openai', key: true, tag: tr('Free models'),
    base: 'https://openrouter.ai/api/v1', host: 'openrouter.ai', keyUrl: 'https://openrouter.ai/keys',
    blurb: tr('One key, hundreds of models, several of them free.'),
    help: tr('Free models are limited to roughly 20 requests a minute and 50 a day. One application uses about 5 requests.'),
  },
  gemini: {
    id: 'gemini', name: 'Google Gemini', kind: 'gemini', key: true, tag: tr('Free tier'),
    base: 'https://generativelanguage.googleapis.com/v1beta', host: 'generativelanguage.googleapis.com', keyUrl: 'https://aistudio.google.com/apikey',
    blurb: tr('Free tier through Google AI Studio. Fast and strong in many languages.'),
    help: tr('The Flash models are free up to a daily limit. The Pro models usually need a paid plan.'),
    firstModel: 'gemini-flash-latest',
  },
  groq: {
    id: 'groq', name: 'Groq', kind: 'openai', key: true, tag: tr('Free tier'),
    base: 'https://api.groq.com/openai/v1', host: 'api.groq.com', keyUrl: 'https://console.groq.com/keys',
    blurb: tr('Open models served extremely fast, with a free tier.'),
    help: tr('Free-tier models enforce tight tokens-per-minute limits. JobMech automatically compacts long inputs and paces requests when needed.'),
  },
  anthropic: {
    id: 'anthropic', name: 'Anthropic Claude', kind: 'anthropic', key: true, tag: tr('Paid'),
    base: 'https://api.anthropic.com/v1', host: 'api.anthropic.com', keyUrl: 'https://console.anthropic.com/settings/keys',
    blurb: tr('Excellent writing quality and careful with facts.'),
    help: tr('Opus 5.6 and Fable 5.2 need an account that lets Anthropic keep requests for 30 days, which is the normal setting.'),
    defaultModel: 'claude-opus-5-6',
    known: [
      { id: 'claude-opus-5-6', label: tr('Claude Opus 5.6 (recommended)') },
      { id: 'claude-fable-5-2', label: tr('Claude Fable 5.2 (most capable, pricier)') },
      { id: 'claude-sonnet-5-6', label: tr('Claude Sonnet 5.6 (faster, cheaper)') },
      { id: 'claude-haiku-5-5', label: tr('Claude Haiku 5.5 (fastest, cheapest)') },
    ],
  },
  openai: {
    id: 'openai', name: 'OpenAI', kind: 'openai', key: true, tag: tr('Paid'),
    base: 'https://api.openai.com/v1', host: 'api.openai.com', keyUrl: 'https://platform.openai.com/api-keys',
    blurb: tr('GPT models.'),
  },
  mistral: {
    id: 'mistral', name: 'Mistral', kind: 'openai', key: true, tag: tr('Free tier'),
    base: 'https://api.mistral.ai/v1', host: 'api.mistral.ai', keyUrl: 'https://console.mistral.ai/api-keys',
    blurb: tr('European provider, good with European languages.'),
  },
  ollama: {
    id: 'ollama', name: 'Ollama', kind: 'ollama', key: false, local: true, tag: tr('On this PC'),
    blurb: tr('Runs on your own computer. Private, free, needs a capable machine.'),
  },
  custom: {
    id: 'custom', name: tr('Custom endpoint'), kind: 'openai', key: 'optional', local: true, tag: tr('Advanced'),
    blurb: tr('LM Studio or any OpenAI-compatible server address.'),
  },
  mock: {
    id: 'mock', name: tr('Offline test engine'), kind: 'mock', key: false, dev: true, tag: tr('Dev'),
    blurb: tr('Canned answers for testing the app without any network call.'),
  },
};

export const provider = (id) => PROVIDERS[id] || null;

/** Base URL for a provider given the user's settings (local engines have editable addresses). */
export function baseUrl(id, settings) {
  const p = PROVIDERS[id];
  if (!p) return '';
  if (id === 'ollama') return String(settings.ai.endpoints.ollama || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  if (id === 'custom') return String(settings.ai.endpoints.custom || 'http://127.0.0.1:1234/v1').replace(/\/+$/, '');
  return p.base;
}

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

function authHeaders(id) {
  const p = PROVIDERS[id];
  if (p.kind === 'anthropic') return { 'x-api-key': '{{secret}}', 'anthropic-version': '2026-10-21' };
  if (p.kind === 'gemini') return { 'x-goog-api-key': '{{secret}}' };
  return { Authorization: 'Bearer {{secret}}' };
}

const NOT_CHAT = /embed|whisper|tts|dall-e|image|audio|realtime|moderation|transcri|rerank|guard|speech|sora|veo|imagen|aqa|ocr|voxtral/i;

// Gemini lists its painters, singers and agents next to the models that write.
const NOT_A_WRITER = /banana|lyria|antigravity|deep-research|robotic|computer-use|customtools|omni|transcribe/i;

// First the names that always point to the newest model of a kind, those with a free plan ahead of the others.
const geminiRank = (id) => ({ 'gemini-flash-latest': 0, 'gemini-flash-lite-latest': 1, 'gemini-pro-latest': 2 }[id] ?? (/^gemini-\d/.test(id) ? 3 : 4));

/** Asks the provider which models exist right now. Returns [{ id, label, free, ctx, json }]. */
export async function listModels(id, settings, hasKey) {
  const p = PROVIDERS[id];
  if (!p) return [];
  const base = baseUrl(id, settings);
  const secret = p.key && hasKey ? id : '';
  const get = async (url, headers = {}) => {
    const r = await http({ url, method: 'GET', headers, secret, timeoutMs: 20000 });
    if (r.status >= 400) throw new Error(describeHttpError(r.status, r.body, p.name, id, r.headers));
    return JSON.parse(r.body || '{}');
  };

  if (p.kind === 'mock') return [{ id: 'mock-writer', label: tr('Offline test writer') }];

  if (p.kind === 'ollama') {
    const j = await get(base + '/api/tags');
    return (j.models || []).map((m) => ({
      id: m.name,
      label: m.name + (m.details && m.details.parameter_size ? '  ·  ' + m.details.parameter_size : ''),
      size: m.size || 0,
    }));
  }

  if (p.kind === 'anthropic') {
    let live = [];
    if (hasKey) {
      try {
        const j = await get(base + '/models?limit=100', authHeaders(id));
        live = (j.data || []).map((m) => ({ id: m.id, label: m.display_name || m.id }));
      } catch { /* fall back to the known list */ }
    }
    const seen = new Set(p.known.map((k) => k.id));
    return [...p.known, ...live.filter((m) => !seen.has(m.id))];
  }

  if (p.kind === 'gemini') {
    const j = await get(base + '/models?pageSize=200', authHeaders(id));
    return (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && !NOT_CHAT.test(m.name) && !NOT_A_WRITER.test(m.name))
      .map((m) => ({ id: String(m.name).replace(/^models\//, ''), label: m.displayName || m.name, ctx: m.inputTokenLimit || 0 }))
      .sort((a, b) => geminiRank(a.id) - geminiRank(b.id) || b.id.localeCompare(a.id, undefined, { numeric: true }));
  }

  // OpenAI-compatible
  const headers = secret ? authHeaders(id) : {};
  const j = await get(base + '/models', headers);
  let list = (j.data || j.models || []).map((m) => {
    const mid = m.id || m.name;
    const free = id === 'openrouter' && m.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0;
    return {
      id: mid,
      label: (m.name && m.name !== mid ? m.name : mid) + (free ? tr('  ·  free') : ''),
      free: !!free,
      ctx: m.context_length || m.context_window || 0,
      json: Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('response_format') : null,
    };
  }).filter((m) => m.id && !NOT_CHAT.test(m.id));
  if (id === 'openrouter') list.sort((a, b) => (b.free - a.free) || a.label.localeCompare(b.label));
  else list.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
  return list;
}

/** Models that can stand in for the chosen one at no extra cost, best first. Empty where JobMech cannot tell. */
export function suggestBackups(id, list, model) {
  const others = list.filter((m) => m.id !== model);
  if (id === 'openrouter' && /:free$/.test(model)) {
    const size = (m) => Math.max(0, ...[...m.id.matchAll(/(\d+(?:\.\d+)?)b\b/g)].map((x) => +x[1]));
    return others.filter((m) => m.free && /:free$/.test(m.id) && m.ctx >= 32000 && m.json !== false && size(m) >= 20).sort((a, b) => size(b) - size(a)).slice(0, 3).map((m) => m.id);
  }
  if (id === 'gemini') {
    const flash = others.filter((m) => /^gemini-[\d.]+-flash$/.test(m.id)).map((m) => m.id);         // newest first; -latest usually is the first of them
    return ['gemini-flash-latest', ...flash.slice(1, 2), 'gemini-flash-lite-latest'].filter((m) => others.some((x) => x.id === m)).slice(0, 3);
  }
  return [];
}

/** Turns a provider's HTTP error into one plain sentence. */
export const describeHttpError = (status, body, name = tr('The AI provider'), id = '', headers = {}) => describeTrouble(readTrouble(status, headers, body, id), name, status);

/** Suggested local models, smallest first. `ram` is the memory (GB) a model needs to run acceptably. */
export const LOCAL_MODELS = [
  { id: 'gemma3:4b', name: 'Gemma 3 4B', size: '3.3 GB', ram: 8, note: tr('Lightest sensible choice. Fine for English; simpler wording.') },
  { id: 'qwen3:8b', name: 'Qwen 3 8B', size: '5.2 GB', ram: 12, note: tr('Follows instructions and JSON formats reliably.') },
  { id: 'gemma3:12b', name: 'Gemma 3 12B', size: '8.1 GB', ram: 16, note: tr('Best balance. Strong in German, French, Portuguese and Spanish.') },
  { id: 'mistral-small3.2', name: 'Mistral Small 3.2 24B', size: '15 GB', ram: 32, note: tr('Near cloud quality for European languages. Needs a strong GPU.') },
];

export function localAdvice(hw) {
  const ram = hw && hw.ramGb ? hw.ramGb : 0;
  const vram = hw && hw.gpus ? Math.max(0, ...hw.gpus.map((g) => g.vramGb || 0)) : 0;
  const dedicated = hw && hw.gpus ? hw.gpus.some((g) => /nvidia|geforce|rtx|gtx|radeon rx|arc/i.test(g.name || '')) : false;
  let pick = null;
  if (dedicated && vram >= 16) pick = 'mistral-small3.2';
  else if ((dedicated && vram >= 8) || ram >= 24) pick = 'gemma3:12b';
  else if (ram >= 12) pick = 'qwen3:8b';
  else if (ram >= 7.5) pick = 'gemma3:4b';
  const weak = !dedicated && ram < 15;
  return { ram, vram, dedicated, pick, weak };
}
