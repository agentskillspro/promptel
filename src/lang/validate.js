// Semantic checks on a parsed AST: types, defaults, references, expressions,
// constraints, output. Parsers report syntax; this reports meaning.

import { diag, didYouMean } from '../errors.js';
import { checkValue, printType } from './types.js';
import { parseExpr, parseTemplate, checkReferences, references, ExprError } from './expr.js';
import { META_KEYS, OUTPUT_FORMATS, EFFORTS, isValidSlug } from '../ast.js';

/** Position lookup: the exact path, else the nearest ancestor that has one. */
export function locate(locs, path) {
  let p = path;
  while (p) {
    if (locs && locs.has(p)) return locs.get(p);
    const i = p.lastIndexOf('/');
    if (i === -1) break;
    p = p.slice(0, i);
  }
  return {};
}

export function validateAst(ast, { file, locs } = {}) {
  const out = [];
  const at = (path) => ({ file, path, ...locate(locs, path) });
  const report = (code, message, path, hint) => out.push(diag(code, message, { ...at(path), ...(hint ? { hint } : {}) }));
  const paramNames = ast.params.map((p) => p.name);
  const used = new Set();

  const checkTemplate = (tpl, path, scope) => {
    if (typeof tpl !== 'string') return;
    let parsed;
    try {
      parsed = parseTemplate(tpl);
    } catch (e) {
      if (!(e instanceof ExprError)) throw e;
      report('PT204', e.message, path);
      return;
    }
    for (const part of parsed.parts) {
      if (!part.node) continue;
      noteUsed(part.node);
      for (const p of checkReferences(part.node, scope.map((s) => s.name), paramNames)) report(p.code, p.message, path, p.hint);
    }
  };
  const checkExpr = (src, path, scope) => {
    let node;
    try {
      node = parseExpr(src);
    } catch (e) {
      if (!(e instanceof ExprError)) throw e;
      report('PT204', `\`${src}\`: ${e.message}`, path);
      return null;
    }
    noteUsed(node);
    for (const p of checkReferences(node, scope.map((s) => s.name), paramNames)) report(p.code, p.message, path, p.hint);
    return node;
  };
  function noteUsed(node) {
    for (const r of references(node)) if (r.root === 'params' && r.prop) used.add(r.prop);
  }

  // meta
  for (const k of META_KEYS) {
    const v = ast.meta[k];
    if (v == null) continue;
    if (k === 'tags') {
      if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) report('PT205', '`meta.tags` should be a list of strings', 'meta/tags');
    } else if (typeof v !== 'string') {
      report('PT205', `\`meta.${k}\` should be a string`, `meta/${k}`, `write it in quotes: ${k}: "${v}"`);
    } else if (k === 'slug' && !isValidSlug(v)) {
      report('PT205', `\`meta.slug\` "${v}" is not a valid name`, 'meta/slug', 'use lowercase letters, digits and single hyphens, at most 64 characters, e.g. "ticket-triage"');
    }
  }

  // context
  ast.context.forEach((e, i) => checkTemplate(e.template, `context/${i}`, []));

  // params
  ast.params.forEach((p, i) => {
    if (p.default !== null && p.default !== undefined) {
      const errs = checkValue(p.type, p.default, p.name);
      if (errs.length) {
        const guess = p.type.kind === 'enum' && typeof p.default === 'string' ? didYouMean(p.default, p.type.values) : null;
        const hint = guess ? `did you mean "${guess}"?` : `use a default of type ${printType(p.type)}, or remove the default and write \`${p.name}?:\` to make it optional`;
        report('PT202', `default of \`${p.name}\`: ${errs[0].message}`, `params/${i}/default`, hint);
      }
    }
  });

  // body
  const typeOfPath = (src, scope) => {
    // Static type of a simple path expression (params.x.y / loopvar.y), or null.
    let node;
    try {
      node = parseExpr(src);
    } catch {
      return null;
    }
    const path = [];
    let cur = node;
    while (cur.t === 'mem') {
      path.unshift(cur.prop);
      cur = cur.obj;
    }
    if (cur.t !== 'id') return null;
    let t;
    if (cur.name === 'params') {
      const p = ast.params.find((x) => x.name === path.shift());
      t = p && p.type;
    } else {
      const s = scope.find((x) => x.name === cur.name);
      t = s && s.type;
    }
    for (const key of path) {
      if (!t || t.kind !== 'object') return null;
      const f = t.fields.find((x) => x.name === key);
      t = f && f.type;
    }
    return t || null;
  };

  const walk = (nodes, base, scope) => {
    nodes.forEach((n, i) => {
      const path = `${base}/${i}`;
      switch (n.type) {
        case 'text':
          checkTemplate(n.template, path, scope);
          break;
        case 'if':
          checkExpr(n.test, path, scope);
          walk(n.then, `${path}/then`, scope);
          walk(n.else, `${path}/else`, scope);
          break;
        case 'for': {
          checkExpr(n.of, path, scope);
          const t = typeOfPath(n.of, scope);
          if (t && t.kind !== 'array' && t.kind !== 'any') {
            report('PT209', `\`${n.of}\` is not a list, so \`for (${n.var} of ...)\` cannot loop over it`, path,
              'declare it as a list type such as string[]');
          }
          const itemType = t && t.kind === 'array' ? t.items : { kind: 'any' };
          walk(n.body, `${path}/body`, [...scope.filter((s) => s.name !== n.var), { name: n.var, type: itemType }]);
          break;
        }
        case 'chainOfThought':
          if (n.instruction != null) checkTemplate(n.instruction, path, scope);
          n.steps.forEach((s, j) => {
            checkTemplate(s.title, `${path}/steps/${j}`, scope);
            walk(s.body, `${path}/steps/${j}/body`, scope);
          });
          break;
        case 'fewShot':
          n.examples.forEach((ex) => {
            checkTemplate(ex.input, path, scope);
            checkTemplate(ex.output, path, scope);
          });
          break;
      }
    });
  };
  walk(ast.body, 'body', []);

  // constraints
  const c = ast.constraints;
  if (c.model != null && typeof c.model !== 'string') report('PT205', '`constraints.model` should be a string like "anthropic/claude-sonnet-5-5"', 'constraints/model');
  if (c.maxTokens != null && !(Number.isInteger(c.maxTokens) && c.maxTokens > 0)) report('PT206', '`maxTokens` should be a positive integer', 'constraints/maxTokens');
  if (c.temperature != null && !(typeof c.temperature === 'number' && c.temperature >= 0 && c.temperature <= 2)) report('PT206', '`temperature` should be a number from 0 to 2', 'constraints/temperature');
  if (c.topP != null && !(typeof c.topP === 'number' && c.topP >= 0 && c.topP <= 1)) report('PT206', '`topP` should be a number from 0 to 1', 'constraints/topP');
  if (c.stop != null && (!Array.isArray(c.stop) || c.stop.some((s) => typeof s !== 'string'))) report('PT205', '`stop` should be a list of strings', 'constraints/stop');
  if (c.effort != null && !EFFORTS.includes(c.effort)) report('PT206', `\`effort\` should be one of ${EFFORTS.join(', ')}`, 'constraints/effort');

  // output
  if (!OUTPUT_FORMATS.includes(ast.output.format)) {
    report('PT207', `output format should be one of ${OUTPUT_FORMATS.map((f) => `"${f}"`).join(', ')}`, 'output/format');
  }
  if (ast.output.schema) {
    if (ast.output.format !== 'json') report('PT207', 'an output schema needs format: "json"', 'output/schema', 'add format: "json" to the output section');
    if (ast.output.schema.kind !== 'object') report('PT207', 'the output schema should be an object type, like { summary: string }', 'output/schema');
  }

  // unused params
  ast.params.forEach((p, i) => {
    if (!used.has(p.name)) {
      out.push(diag('PT803', `param \`${p.name}\` is declared but never used`, { ...at(`params/${i}`), hint: `use it with \${params.${p.name}}, or remove it` }));
    }
  });

  return out;
}
