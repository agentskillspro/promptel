// promptel as a library. Everything here also backs the CLI and the MCP server.
//
//   import { validate, render, run, compile } from '@agentskillspro/promptel';

import { analyze, load, render, convert } from './core.js';
import { compile, paramsJsonSchema, skillDescription } from './compile/index.js';
import { runPrompt } from './run.js';
import { registerProvider, listProviders } from './providers/index.js';
import { PromptelError, CODES, EXIT } from './errors.js';
import { VERSION } from './version.js';

/** Parse and validate source text. Never throws for problems in the file. */
export function validate(text, opts = {}) {
  const a = analyze(text, opts);
  return { ok: a.ok, ast: a.ast, format: a.format, diagnostics: a.diagnostics };
}

/** Parse source text into the canonical AST. Throws PromptelError on errors. */
export function parse(text, opts = {}) {
  return load(text, opts).ast;
}

/**
 * Render, call a model, and check the answer. Returns { text, output, provider,
 * model, servedBy, usage, diagnostics }. Throws PromptelError when the file or
 * params are invalid, the provider fails, or the answer fails the output schema.
 */
export async function run(text, params = {}, opts = {}) {
  const r = await runPrompt(text, params, opts);
  const errors = r.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length) throw new PromptelError(r.diagnostics, r.data);
  return { ...r.data, diagnostics: r.diagnostics };
}

/** 0.3 compatibility: executePrompt(content, params, { provider, model }) now really calls the model. */
export async function executePrompt(text, params = {}, opts = {}) {
  const r = await run(text, params, opts);
  return r.output != null ? r.output : r.text;
}

export function compileSource(text, target = 'skill', opts = {}) {
  return compile(load(text, opts).ast, target, opts);
}

export {
  analyze, render, convert, compile, paramsJsonSchema, skillDescription,
  registerProvider, listProviders, PromptelError, CODES, EXIT, VERSION,
};
