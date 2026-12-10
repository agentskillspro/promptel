// run: render a prompt, call a model, check the answer against the output section.

import { load } from './core.js';
import { resolveParams, renderRequest } from './lang/render.js';
import { checkValue, stripNulls, toStrictJsonSchema } from './lang/types.js';
import { resolveTarget } from './providers/index.js';
import { diag, isError, PromptelError } from './errors.js';

/**
 * Returns { data, diagnostics }. `diagnostics` may contain output errors
 * (PT501/PT502/PT503, exit code 4) alongside a populated `data`, so callers can
 * show the raw answer. Problems before the call (bad file, params, missing key)
 * throw PromptelError.
 *
 * opts: { file, format, model, provider, baseUrl, dryRun, mockResponse, env, clients }
 */
export async function runPrompt(text, params = {}, opts = {}) {
  const env = opts.env || process.env;
  const a = load(text, opts);
  const p = resolveParams(a.ast, params, { file: opts.file });
  if (p.diagnostics.some(isError)) throw new PromptelError(p.diagnostics);
  const request = renderRequest(a.ast, p.values, { file: opts.file });
  const target = resolveTarget({ model: opts.model, provider: opts.provider, baseUrl: opts.baseUrl, dryRun: !!opts.dryRun }, a.ast, env);
  const impl = target.def.create({
    apiKey: target.apiKey,
    baseURL: target.baseURL,
    env,
    mockResponse: opts.mockResponse,
    outputType: a.ast.output.schema,
    client: opts.clients && opts.clients[target.provider],
  });
  const schemaType = a.ast.output.schema;
  const req = target.provider === 'openai' && schemaType
    ? { ...request, output: { ...request.output, strictSchema: toStrictJsonSchema(schemaType) } }
    : request;
  const prepared = impl.prepare(req, target.model);
  const diagnostics = [...a.diagnostics.filter((d) => !isError(d)), ...target.warnings, ...prepared.warnings];
  const base = {
    file: opts.file || null,
    name: a.ast.name,
    provider: target.provider,
    model: target.model,
    host: prepared.host,
    selectedBy: target.source,
  };
  if (opts.dryRun) {
    return {
      data: { ...base, dryRun: true, keyFound: target.keyFound, request: prepared.body, ...(prepared.betas ? { betas: prepared.betas } : {}) },
      diagnostics,
    };
  }

  const res = await impl.send(prepared);
  diagnostics.push(...res.warnings);
  const data = {
    ...base,
    dryRun: false,
    servedBy: res.servedBy,
    stopReason: res.stopReason,
    usage: res.usage,
    text: res.text,
    output: null,
  };

  if (a.ast.output.format === 'json') {
    if (res.stopReason === 'max_tokens') {
      diagnostics.push(diag('PT503', 'the JSON answer was cut off at maxTokens, so it is incomplete', { severity: 'error', hint: 'raise constraints.maxTokens' }));
      return { data, diagnostics };
    }
    let parsed;
    try {
      parsed = JSON.parse(unfence(res.text));
    } catch {
      diagnostics.push(diag('PT501', 'the answer is not valid JSON', { hint: 'the raw answer is in data.text' }));
      return { data, diagnostics };
    }
    if (schemaType) {
      if (prepared.strictSchema) parsed = stripNulls(schemaType, parsed);
      data.output = parsed;
      const errs = checkValue(schemaType, parsed, 'output');
      if (errs.length) {
        data.outputErrors = errs.slice(0, 50);
        if (errs.length > 50) data.outputErrorsOmitted = errs.length - 50;
        diagnostics.push(diag('PT502', `the answer does not match the output schema: ${errs[0].message}${errs.length > 1 ? ` (and ${errs.length - 1} more)` : ''}`, {
          hint: 'the parsed answer is in data.output',
        }));
      }
    } else data.output = parsed;
  }
  return { data, diagnostics };
}

/** Accept a single ```json fenced block around the answer. */
function unfence(text) {
  const t = String(text).trim();
  const m = /^```[A-Za-z]*\n([\s\S]*?)\n?```$/.exec(t);
  return m ? m[1] : t;
}

export { renderRequest };
