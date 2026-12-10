// Provider registry and model resolution.
//
// A provider turns the neutral request from renderRequest() into an API call.
// Each provider has two steps so that --dry-run can show exactly what would be
// sent without sending it:
//   prepare(request, model) -> { host, body, warnings }
//   send(prepared)          -> { text, usage, stopReason, servedBy, warnings }

import { diag, PromptelError } from '../errors.js';
import { anthropicProvider } from './anthropic.js';
import { openaiFamily } from './openai.js';
import { mockProvider } from './mock.js';

const registry = new Map();
const aliases = new Map();

/**
 * Register a provider.
 * def: { name, aliases?, keyEnvs: string[], defaultModel, baseURL?, needsKey?: boolean,
 *        create({ apiKey, baseURL, env }) -> { prepare, send } }
 */
export function registerProvider(def) {
  if (!def || !def.name || typeof def.create !== 'function') throw new Error('registerProvider needs { name, create }');
  registry.set(def.name, { keyEnvs: [], needsKey: true, aliases: [], ...def });
  for (const a of def.aliases || []) aliases.set(a, def.name);
}

export function getProvider(name) {
  return registry.get(aliases.get(name) || name) || null;
}

export function listProviders() {
  return [...registry.values()];
}

registerProvider(anthropicProvider);
for (const p of openaiFamily) registerProvider(p);
registerProvider(mockProvider);

const KEY_ORDER = ['anthropic', 'openai', 'groq', 'openrouter'];

/** Infer a provider from a bare model name. */
function inferProvider(model) {
  if (model === 'mock') return 'mock';
  if (/^claude-/.test(model)) return 'anthropic';
  if (/^(gpt-|o\d|chatgpt-)/.test(model)) return 'openai';
  return null;
}

/** "anthropic/claude-sonnet-5-5" -> { provider, model }; "openrouter/x/y" keeps "x/y". */
export function parseModelString(s) {
  const str = String(s).trim();
  const i = str.indexOf('/');
  if (i > 0) {
    const head = str.slice(0, i);
    if (getProvider(head)) return { provider: getProvider(head).name, model: str.slice(i + 1) || null };
  }
  return { provider: inferProvider(str), model: str };
}

export function keyFor(def, env) {
  for (const k of def.keyEnvs) if (env[k]) return { key: env[k], from: k };
  if (env.PROMPTEL_API_KEY && def.needsKey) return { key: env.PROMPTEL_API_KEY, from: 'PROMPTEL_API_KEY' };
  return { key: null, from: null };
}

/**
 * Decide provider + model + credentials.
 * Order: --model / --provider, then constraints.model in the file, then
 * PROMPTEL_MODEL, then PROMPTEL_PROVIDER, then the first provider with a key.
 */
export function resolveTarget({ model, provider, baseUrl, dryRun = false } = {}, ast, env = process.env) {
  const warnings = [];
  let chosen = null;
  let modelName = null;
  let source = null;

  const pick = (str, from) => {
    const parsed = parseModelString(str);
    if (!parsed.provider) {
      throw new PromptelError(diag('PT402', `cannot tell which provider serves \`${str}\``, {
        hint: 'write it as provider/model, for example anthropic/claude-sonnet-5-5 or openai/gpt-5-mini',
      }));
    }
    chosen = parsed.provider;
    modelName = parsed.model;
    source = from;
  };

  if (provider) {
    const def = getProvider(provider);
    if (!def) {
      throw new PromptelError(diag('PT402', `unknown provider \`${provider}\``, {
        hint: `providers: ${listProviders().map((p) => p.name).join(', ')}`,
      }));
    }
    chosen = def.name;
    source = '--provider';
    if (model) {
      const parsed = parseModelString(model);
      modelName = parsed.provider === def.name ? parsed.model : String(model);
    }
  } else if (model) pick(model, '--model');
  else if (ast && ast.constraints.model) pick(ast.constraints.model, 'constraints.model');
  else if (env.PROMPTEL_MODEL) pick(env.PROMPTEL_MODEL, 'PROMPTEL_MODEL');
  else if (env.PROMPTEL_PROVIDER) {
    const def = getProvider(env.PROMPTEL_PROVIDER);
    if (!def) throw new PromptelError(diag('PT402', `unknown provider \`${env.PROMPTEL_PROVIDER}\` in PROMPTEL_PROVIDER`));
    chosen = def.name;
    source = 'PROMPTEL_PROVIDER';
  } else {
    for (const name of KEY_ORDER) {
      const def = getProvider(name);
      if (def && def.keyEnvs.some((k) => env[k])) {
        chosen = name;
        source = `${def.keyEnvs.find((k) => env[k])} is set`;
        break;
      }
    }
  }

  if (!chosen) {
    throw new PromptelError(diag('PT401', 'no model provider is configured', {
      hint: 'set ANTHROPIC_API_KEY, OPENAI_API_KEY or GROQ_API_KEY, or pass --model mock to run offline without a key',
    }));
  }
  const def = getProvider(chosen);
  if (!modelName) modelName = def.defaultModel;
  const baseURL = baseUrl || (def.name === 'openai-compatible' ? env.PROMPTEL_BASE_URL : null) || def.baseURL || null;
  const { key, from } = keyFor(def, env);
  if (def.needsKey && !key && !dryRun) {
    throw new PromptelError(diag('PT401', `no API key for ${def.name}`, {
      hint: `set ${def.keyEnvs.join(' or ') || 'PROMPTEL_API_KEY'}, or pass --model mock to run offline`,
    }));
  }
  if (def.name === 'openai-compatible' && !baseURL) {
    throw new PromptelError(diag('PT402', 'openai-compatible needs a base URL', { hint: 'pass --base-url or set PROMPTEL_BASE_URL' }));
  }
  if (baseUrl && key && from !== 'PROMPTEL_API_KEY' && def.baseURL && baseUrl !== def.baseURL) {
    let host = baseUrl;
    try {
      host = new URL(baseUrl).host;
    } catch {
      // keep the raw value
    }
    warnings.push(diag('PT805', `${from} is being sent to ${host}`, { hint: 'only use --base-url with hosts you trust with this key' }));
  }
  if (from === 'PROMPTEL_API_KEY') {
    warnings.push(diag('PT804', `using PROMPTEL_API_KEY for ${def.name}`, { hint: `set ${def.keyEnvs[0]} instead` }));
  }
  return { provider: def.name, model: modelName, def, apiKey: key, keyEnv: from, keyFound: !def.needsKey || !!key, baseURL, source, warnings };
}
