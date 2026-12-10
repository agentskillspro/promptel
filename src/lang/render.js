// Rendering: params + AST -> the provider-neutral request (concrete mode), or
// readable instructions with {placeholders} for compiled skills (symbolic mode).

import { diag, didYouMean, PromptelError } from '../errors.js';
import { checkValue, toJsonSchema } from './types.js';
import { parseExpr, parseTemplate, evaluate, toText } from './expr.js';

/**
 * Apply defaults and check supplied params against the declared types.
 * Returns { values, diagnostics }.
 */
export function resolveParams(ast, input = {}, { file } = {}) {
  const diagnostics = [];
  const values = {};
  const names = ast.params.map((p) => p.name);
  for (const key of Object.keys(input)) {
    if (!names.includes(key)) {
      const guess = didYouMean(key, names);
      diagnostics.push(diag('PT303', `\`${key}\` is not a param of this prompt`, {
        file, hint: guess ? `did you mean \`${guess}\`?` : names.length ? `params: ${names.join(', ')}` : 'this prompt takes no params',
      }));
    }
  }
  for (const p of ast.params) {
    if (Object.hasOwn(input, p.name) && input[p.name] !== undefined && input[p.name] !== null) {
      const errs = checkValue(p.type, input[p.name], p.name);
      if (errs.length) diagnostics.push(diag('PT302', errs[0].message, { file }));
      else values[p.name] = input[p.name];
    } else if (p.default !== null) {
      values[p.name] = structuredClone(p.default);
    } else if (p.required) {
      diagnostics.push(diag('PT301', `missing required param \`${p.name}\``, {
        file, hint: `pass it with --set ${p.name}=... or --params '{"${p.name}": ...}'`,
      }));
    }
  }
  return { values, diagnostics };
}

/** The request every provider receives. */
const MAX_OUTPUT_CHARS = 2_000_000;
const MAX_ITERATIONS = 100_000;

function budget(ctx, chars, iterations = 0) {
  ctx.chars += chars;
  ctx.iterations += iterations;
  if (ctx.chars > MAX_OUTPUT_CHARS || ctx.iterations > MAX_ITERATIONS) {
    throw new PromptelError(diag('PT305', 'the rendered prompt is too large (over 2,000,000 characters or 100,000 loop iterations)', { file: ctx.file }));
  }
}

/** Render one template, charging every piece to the budget before it is appended. */
function tpl(template, env, ctx) {
  let out = '';
  for (const p of parseTemplate(template).parts) {
    const piece = p.text !== undefined ? p.text : toText(evaluate(p.node, env));
    budget(ctx, piece.length);
    out += piece;
  }
  return out;
}

export function renderRequest(ast, values, { file } = {}) {
  const env = { params: values };
  const ctx = { file, chars: 0, iterations: 0 };
  const system = ast.context
    .map((e) => tpl(e.template, env, ctx))
    .filter((s) => s.trim() !== '')
    .join('\n\n');
  const user = renderNodes(ast.body, env, ctx).join('\n\n');
  const settings = {};
  for (const [k, v] of Object.entries(ast.constraints)) {
    if (k === 'stop' ? v && v.length : v != null) settings[k] = v;
  }
  return {
    system: system || null,
    messages: [{ role: 'user', content: user }],
    settings,
    output: {
      format: ast.output.format,
      schema: ast.output.schema ? toJsonSchema(ast.output.schema) : null,
    },
  };
}

function renderNodes(nodes, env, ctx) {
  const chunks = [];
  for (const n of nodes) {
    const s = renderNode(n, env, ctx);
    if (s != null && s.trim() !== '') {
      // Charge separators and generated markup (step labels, <examples>) too.
      if (n.type === 'chainOfThought' || n.type === 'fewShot') budget(ctx, s.length);
      budget(ctx, 2);
      chunks.push(s);
    }
  }
  return chunks;
}

function renderNode(n, env, ctx) {
  switch (n.type) {
    case 'text':
      return tpl(n.template, env, ctx);
    case 'if':
      return renderNodes(evaluate(parseExpr(n.test), env) ? n.then : n.else, env, ctx).join('\n\n');
    case 'for': {
      const list = evaluate(parseExpr(n.of), env);
      if (list === undefined || list === null) return '';
      if (!Array.isArray(list)) {
        throw new PromptelError(diag('PT304', `\`${n.of}\` is not a list, so the for loop cannot run`, { file: ctx.file }));
      }
      budget(ctx, 0, list.length);
      return list.map((item) => renderNodes(n.body, { ...env, [n.var]: item }, ctx).join('\n\n')).filter((s) => s.trim() !== '').join('\n');
    }
    case 'chainOfThought': {
      const head = n.instruction != null ? tpl(n.instruction, env, ctx) : 'Work through these steps in order:';
      const steps = n.steps.map((s, i) => {
        const title = tpl(s.title, env, ctx);
        const body = renderNodes(s.body, env, ctx).join('\n\n');
        return body ? `Step ${i + 1}: ${title}\n${body}` : `Step ${i + 1}: ${title}`;
      });
      return [head, ...steps].join('\n\n');
    }
    case 'fewShot':
      return examplesXml(n.examples.map((ex) => ({
        input: tpl(ex.input, env, ctx),
        output: tpl(ex.output, env, ctx),
      })));
    default:
      return '';
  }
}

function examplesXml(examples) {
  return ['<examples>', ...examples.map((e) => `<example>\n<input>\n${e.input}\n</input>\n<output>\n${e.output}\n</output>\n</example>`), '</examples>'].join('\n');
}

// --- symbolic mode (for compiled skills) ------------------------------------

/** An expression as readable text: params.ticket -> ticket */
export function readableExpr(src) {
  return src.replace(/\bparams\./g, '');
}

function symbolicTemplate(tpl) {
  return parseTemplate(tpl).parts.map((p) => (p.text !== undefined ? p.text : `{${readableExpr(p.expr)}}`)).join('');
}

function symbolicCondition(test) {
  const m = /^\s*(!?)\s*params\.([A-Za-z_]\w*)\s*$/.exec(test);
  if (m) return m[1] ? `If \`${m[2]}\` is not provided:` : `If \`${m[2]}\` is provided:`;
  return `If \`${readableExpr(test)}\`:`;
}

/** Body nodes as Markdown instructions with {placeholders}. */
export function renderSymbolic(nodes) {
  const chunks = [];
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        chunks.push(symbolicTemplate(n.template));
        break;
      case 'if': {
        const items = [listItem(symbolicCondition(n.test), renderSymbolic(n.then))];
        if (n.else.length) items.push(listItem('Otherwise:', renderSymbolic(n.else)));
        chunks.push(items.join('\n'));
        break;
      }
      case 'for':
        chunks.push(listItem(`For each \`${n.var}\` in \`${readableExpr(n.of)}\`:`, renderSymbolic(n.body)));
        break;
      case 'chainOfThought': {
        const head = n.instruction != null ? symbolicTemplate(n.instruction) : 'Work through these steps in order:';
        const steps = n.steps.map((s, i) => {
          const body = renderSymbolic(s.body).join('\n\n');
          const title = `${i + 1}. **${symbolicTemplate(s.title)}**`;
          return body ? `${title}\n${body.split('\n').map((l) => (l ? `   ${l}` : l)).join('\n')}` : title;
        });
        chunks.push(head, steps.join('\n'));
        break;
      }
      case 'fewShot':
        chunks.push(examplesXml(n.examples.map((ex) => ({ input: symbolicTemplate(ex.input), output: symbolicTemplate(ex.output) }))));
        break;
    }
  }
  return chunks.filter((c) => c.trim() !== '');
}

function listItem(head, chunks) {
  const body = chunks.join('\n\n');
  return body ? `- **${head}**\n${body.split('\n').map((l) => (l ? `  ${l}` : '')).join('\n')}` : `- **${head}**`;
}

export function renderSystemSymbolic(ast) {
  return ast.context.map((e) => symbolicTemplate(e.template)).filter((s) => s.trim() !== '');
}
