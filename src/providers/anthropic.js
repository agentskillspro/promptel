// Anthropic (Claude) provider, via the official SDK.
//
// - Streams and waits for the final message, so large maxTokens don't time out.
// - Current models reject sampling parameters (temperature/top_p) with a 400,
//   so they are only sent to models known to accept them; otherwise dropped
//   with warning PT801.
// - Structured output uses output_config.format; effort uses output_config.effort.
// - On models that support it, server-side refusal fallback is enabled
//   (fallbacks: "default") so a policy decline is retried on a fallback model
//   inside the same call. Disable with PROMPTEL_ANTHROPIC_FALLBACK=0.

import { diag, PromptelError } from '../errors.js';

const DEFAULT_MAX_TOKENS = 16000;
const OFFICIAL_HOST = 'api.anthropic.com';

/** Models that still accept temperature/top_p. Everything newer rejects them. */
export function acceptsSampling(model) {
  return /^claude-3/.test(model)
    || /^claude-haiku-4/.test(model)
    || /^claude-(opus|sonnet)-4(-[0-6])?(-\d{8})?$/.test(model)
    || /^claude-(opus|sonnet)-4-\d{8}$/.test(model);
}

/** Models that accept output_config.effort, and which levels. */
export function effortLevels(model) {
  if (/^claude-(opus-4-[78]|opus-5|sonnet-5|fable|mythos)/.test(model)) return ['low', 'medium', 'high', 'xhigh', 'max'];
  if (/^claude-(opus|sonnet)-4-6/.test(model)) return ['low', 'medium', 'high', 'max'];
  if (/^claude-opus-4-5/.test(model)) return ['low', 'medium', 'high'];
  return [];
}

/** Models where server-side refusal fallback ("default" form) is available. */
export function supportsFallback(model) {
  return /^claude-(opus-5-5|opus-5$|sonnet-5-5|fable-5-1)/.test(model);
}

const JSON_ONLY = 'Respond with only a valid JSON value: no prose and no code fences.';
const MARKDOWN = 'Format the answer in Markdown.';

export function prepareAnthropic(request, model, { baseURL, env = {} } = {}) {
  const warnings = [];
  const s = request.settings;
  const body = {
    model,
    max_tokens: s.maxTokens || DEFAULT_MAX_TOKENS,
    messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
  };
  let system = request.system || '';
  if (s.stop && s.stop.length) body.stop_sequences = s.stop;
  for (const [key, wire] of [['temperature', 'temperature'], ['topP', 'top_p']]) {
    if (s[key] == null) continue;
    if (acceptsSampling(model)) body[wire] = s[key];
    else warnings.push(diag('PT801', `${key} was not sent: ${model} does not accept sampling parameters`, { hint: 'remove it from constraints, or use effort to trade quality against cost' }));
  }
  const outputConfig = {};
  if (s.effort) {
    if (effortLevels(model).includes(s.effort)) outputConfig.effort = s.effort;
    else warnings.push(diag('PT801', `effort "${s.effort}" was not sent: ${model} does not support it`));
  }
  if (request.output.format === 'markdown') system = system ? `${system}\n\n${MARKDOWN}` : MARKDOWN;
  if (request.output.format === 'json') {
    if (request.output.schema) outputConfig.format = { type: 'json_schema', schema: request.output.schema };
    else system = system ? `${system}\n\n${JSON_ONLY}` : JSON_ONLY;
  }
  if (Object.keys(outputConfig).length) body.output_config = outputConfig;
  if (system) body.system = system;
  const host = baseURL ? safeHost(baseURL) : OFFICIAL_HOST;
  let betas = null;
  if (supportsFallback(model) && host === OFFICIAL_HOST && env.PROMPTEL_ANTHROPIC_FALLBACK !== '0') {
    body.fallbacks = 'default';
    betas = ['server-side-fallback-2026-07-01'];
  }
  return { host, body, betas, warnings };
}

function safeHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function mapError(e, model) {
  const status = e && e.status;
  const msg = (e && e.message ? String(e.message) : String(e)).slice(0, 500);
  if (e && /Connection|Timeout/.test(e.constructor && e.constructor.name)) return diag('PT406', `could not reach Anthropic: ${msg}`);
  if (status === 401 || status === 403) return diag('PT403', `Anthropic rejected the credentials (${status})`, { hint: 'check ANTHROPIC_API_KEY' });
  if (status === 429 || status === 529 || (status >= 500 && status < 600)) return diag('PT404', `Anthropic is unavailable or rate limited (${status}): ${msg}`);
  if (status === 400 || status === 404 || status === 422) return diag('PT407', `Anthropic rejected the request for ${model} (${status}): ${msg}`);
  return diag('PT406', `request to Anthropic failed: ${msg}`);
}

async function sendAnthropic(prepared, { apiKey, baseURL, client }) {
  let c = client;
  if (!c) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    c = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}) });
  }
  let msg;
  try {
    const stream = prepared.betas
      ? c.beta.messages.stream({ ...prepared.body, betas: prepared.betas })
      : c.messages.stream(prepared.body);
    msg = await stream.finalMessage();
  } catch (e) {
    if (e instanceof PromptelError) throw e;
    throw new PromptelError(mapError(e, prepared.body.model));
  }
  const warnings = [];
  if (msg.stop_reason === 'refusal') {
    const cat = msg.stop_details && msg.stop_details.category;
    throw new PromptelError(diag('PT405', `the model declined this request${cat ? ` (category: ${cat})` : ''}`));
  }
  const text = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (msg.stop_reason === 'max_tokens') {
    warnings.push(diag('PT503', `the answer was cut off at maxTokens (${prepared.body.max_tokens})`, { hint: 'raise constraints.maxTokens' }));
  }
  return {
    text,
    stopReason: msg.stop_reason,
    servedBy: msg.model || prepared.body.model,
    usage: msg.usage ? { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens } : null,
    warnings,
  };
}

export const anthropicProvider = {
  name: 'anthropic',
  aliases: ['claude'],
  keyEnvs: ['ANTHROPIC_API_KEY'],
  defaultModel: 'claude-opus-5-5',
  baseURL: 'https://api.anthropic.com',
  create({ apiKey, baseURL, env, client }) {
    return {
      prepare: (request, model) => prepareAnthropic(request, model, { baseURL, env }),
      send: (prepared) => sendAnthropic(prepared, { apiKey, baseURL, client }),
    };
  },
};
