// Canonical YAML printer (.prompt.yml). Mirrors print-prompt.js.

import { stringify, parse } from 'yaml';
import { printType } from '../lang/types.js';
import { META_KEYS, CONSTRAINT_KEYS } from '../ast.js';

export function printYaml(ast) {
  const doc = { name: ast.name };
  const meta = {};
  for (const k of META_KEYS) {
    if (k === 'tags' ? ast.meta.tags && ast.meta.tags.length : ast.meta[k] != null) meta[k] = ast.meta[k];
  }
  if (Object.keys(meta).length) doc.meta = meta;
  if (ast.context.length) {
    doc.context = {};
    for (const e of ast.context) doc.context[e.key] = e.template;
  }
  if (ast.params.length) {
    doc.params = {};
    for (const p of ast.params) {
      const key = p.name + (!p.required && p.default === null ? '?' : '');
      const t = yamlType(p.type);
      if (typeof t === 'string' && p.default === null && p.description == null) doc.params[key] = t;
      else {
        const v = { type: t };
        if (p.default !== null) v.default = p.default;
        if (p.description != null) v.description = p.description;
        doc.params[key] = v;
      }
    }
  }
  if (ast.body.length) doc.body = ast.body.map(yamlNode);
  const cons = {};
  for (const k of CONSTRAINT_KEYS) {
    if (k === 'stop' ? ast.constraints.stop && ast.constraints.stop.length : ast.constraints[k] != null) cons[k] = ast.constraints[k];
  }
  if (Object.keys(cons).length) doc.constraints = cons;
  if (ast.output.format !== 'text' || ast.output.schema) {
    doc.output = {};
    if (ast.output.format !== 'text') doc.output.format = ast.output.format;
    if (ast.output.schema) doc.output.schema = yamlType(ast.output.schema);
  }
  const opts = { lineWidth: 0, blockQuote: 'literal', aliasDuplicateObjects: false, doubleQuotedMinMultiLineLength: Infinity };
  // Block scalars can't represent every string (e.g. a whitespace-only line), so
  // check that the readable form reads back exactly; fall back to quoted strings,
  // and finally to JSON (which is valid YAML).
  const want = JSON.stringify(doc);
  for (const o of [opts, { ...opts, blockQuote: false }]) {
    const out = stringify(doc, o);
    if (JSON.stringify(parse(out)) === want) return out;
  }
  return JSON.stringify(doc, null, 2) + '\n';
}

/** A type as YAML: a type string where possible, a mapping for objects, [T] for arrays of objects. */
export function yamlType(t) {
  if (t.kind === 'object' && t.fields.length) {
    const m = {};
    for (const f of t.fields) {
      const inner = yamlType(f.type);
      m[f.name + (f.optional ? '?' : '')] = f.description != null ? { $type: inner, $description: f.description } : inner;
    }
    return m;
  }
  if (t.kind === 'array') {
    const inner = yamlType(t.items);
    return typeof inner === 'string' ? printType(t) : [inner];
  }
  return printType(t);
}

function yamlNode(n) {
  switch (n.type) {
    case 'text':
      return { text: n.template };
    case 'if': {
      const o = { if: n.test, then: n.then.map(yamlNode) };
      if (n.else.length) o.else = n.else.map(yamlNode);
      return o;
    }
    case 'for':
      return { for: n.var, of: n.of, do: n.body.map(yamlNode) };
    case 'chainOfThought': {
      const c = {};
      if (n.instruction != null) c.instruction = n.instruction;
      c.steps = n.steps.map((s) => ({ title: s.title, body: s.body.map(yamlNode) }));
      return { chainOfThought: c };
    }
    case 'fewShot':
      return { fewShot: { examples: n.examples.map((e) => ({ input: e.input, output: e.output })) } };
    default:
      throw new Error(`unknown node type ${n.type}`);
  }
}
