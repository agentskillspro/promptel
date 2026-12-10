// The browser-safe core: parse + validate + render + convert, on source text.
// No fs, no network. The CLI, the MCP server, the library entry point and the
// website playground all call these functions.

import { parseSource, printSource } from './source/index.js';
import { validateAst } from './lang/validate.js';
import { resolveParams, renderRequest } from './lang/render.js';
import { diag, isError, PromptelError } from './errors.js';

/**
 * Parse and validate. Never throws for problems in the file; they are returned
 * as diagnostics. `ok` is true when there are no errors (warnings are fine).
 */
export function analyze(text, { file, format } = {}) {
  const parsed = parseSource(text, { file, format });
  const diagnostics = [...parsed.diagnostics];
  if (parsed.format) {
    const parseFailed = diagnostics.some(isError);
    for (const d of validateAst(parsed.ast, { file, locs: parsed.locs })) {
      // After a syntax error the AST is partial, so "unused param" is noise.
      if (parseFailed && d.code === 'PT803') continue;
      diagnostics.push(d);
    }
  }
  diagnostics.sort((a, b) => (a.line || 0) - (b.line || 0) || (a.col || 0) - (b.col || 0));
  return { ast: parsed.ast, format: parsed.format, locs: parsed.locs, diagnostics, ok: !diagnostics.some(isError) };
}

/** analyze() that throws PromptelError when the file has errors. */
export function load(text, opts = {}) {
  const a = analyze(text, opts);
  if (!a.ok) throw new PromptelError(a.diagnostics);
  return a;
}

/**
 * Render the provider-neutral request for a prompt and params.
 * Returns { ast, request, text, warnings }. Throws PromptelError on bad files or params.
 */
export function render(text, params = {}, opts = {}) {
  const a = load(text, opts);
  const p = resolveParams(a.ast, params, { file: opts.file });
  if (p.diagnostics.some(isError)) throw new PromptelError(p.diagnostics);
  const request = renderRequest(a.ast, p.values, { file: opts.file });
  return {
    ast: a.ast,
    params: p.values,
    request,
    text: request.messages.map((m) => m.content).join('\n\n'),
    warnings: a.diagnostics.filter((d) => !isError(d)),
  };
}

/**
 * Convert between the .prompt and YAML formats. Returns { content, from, to, warnings }.
 * `to` is "prompt" or "yaml".
 */
export function convert(text, to, opts = {}) {
  if (to !== 'prompt' && to !== 'yaml') {
    throw new PromptelError(diag('PT003', `cannot convert to \`${to}\``, { hint: 'use --to prompt or --to yaml' }));
  }
  const a = load(text, opts);
  const header = headerComment(text, a.format, to);
  return { content: header + printSource(a.ast, to), from: a.format, to, ast: a.ast, warnings: a.diagnostics };
}

/**
 * The comment lines at the top of a file, rewritten for the target format
 * (`// x` <-> `# x`). Comments inside the prompt are not preserved by
 * conversion; the file header is.
 */
export function headerComment(text, from, to) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const marker = from === 'yaml' ? /^#(?!!)\s?(.*)$/ : /^\/\/(?!\/)\s?(.*)$/;
  const out = [];
  for (const line of lines) {
    const m = marker.exec(line.trim());
    if (!m) break;
    out.push(m[1]);
  }
  if (!out.length) return '';
  const prefix = to === 'yaml' ? '#' : '//';
  return out.map((l) => (l ? `${prefix} ${l}` : prefix)).join('\n') + '\n';
}

export { parseSource, printSource };
