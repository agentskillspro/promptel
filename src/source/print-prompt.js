// Canonical .prompt printer. print(parse(x)) is stable (idempotent), and
// parse(print(ast)) deep-equals ast; tests enforce both.

import { tokenize } from './lexer.js';
import { printType, hasDescriptions, fieldName } from '../lang/types.js';
import { META_KEYS, CONSTRAINT_KEYS } from '../ast.js';

const IND = '  ';

export function printPrompt(ast) {
  const out = [];
  out.push(`prompt ${ast.name || 'Unnamed'} {`);
  const sections = [];

  const meta = META_KEYS.filter((k) => (k === 'tags' ? ast.meta.tags && ast.meta.tags.length : ast.meta[k] != null));
  if (meta.length) {
    sections.push([`${IND}meta {`, ...meta.map((k) => `${IND}${IND}${k}: ${value(ast.meta[k], IND + IND)};`), `${IND}}`]);
  }
  if (ast.context.length) {
    sections.push([
      `${IND}context {`,
      ...ast.context.map((e) => `${IND}${IND}${fieldName(e.key)}: ${text(e.template, IND + IND, true)};`),
      `${IND}}`,
    ]);
  }
  if (ast.params.length) {
    const lines = [`${IND}params {`];
    for (const p of ast.params) {
      lines.push(...docs(p.description, IND + IND));
      const opt = !p.required && p.default === null ? '?' : '';
      const def = p.default !== null ? ` = ${value(p.default, IND + IND)}` : '';
      lines.push(`${IND}${IND}${p.name}${opt}: ${type(p.type, IND + IND)}${def};`);
    }
    lines.push(`${IND}}`);
    sections.push(lines);
  }
  if (ast.body.length) {
    sections.push([`${IND}body {`, ...nodes(ast.body, IND + IND), `${IND}}`]);
  }
  const cons = CONSTRAINT_KEYS.filter((k) => (k === 'stop' ? ast.constraints.stop && ast.constraints.stop.length : ast.constraints[k] != null));
  if (cons.length) {
    sections.push([`${IND}constraints {`, ...cons.map((k) => `${IND}${IND}${k}: ${value(ast.constraints[k], IND + IND)};`), `${IND}}`]);
  }
  if (ast.output.format !== 'text' || ast.output.schema) {
    const lines = [`${IND}output {`];
    if (ast.output.format !== 'text') lines.push(`${IND}${IND}format: ${value(ast.output.format, IND + IND)};`);
    if (ast.output.schema) lines.push(`${IND}${IND}schema: ${type(ast.output.schema, IND + IND)};`);
    lines.push(`${IND}}`);
    sections.push(lines);
  }
  sections.forEach((s, i) => {
    if (i > 0) out.push('');
    out.push(...s);
  });
  out.push('}');
  return out.join('\n') + '\n';
}

function docs(description, indent) {
  if (description == null) return [];
  return String(description).split('\n').map((l) => (l === '' ? `${indent}///` : `${indent}/// ${l}`));
}

/** A type, multi-line when it carries field descriptions. */
function type(t, indent) {
  if (!hasDescriptions(t)) return printType(t);
  if (t.kind === 'array') {
    const inner = type(t.items, indent);
    return (t.items.kind === 'enum' && t.items.values.length > 1 ? `(${inner})` : inner) + '[]';
  }
  // object with descriptions
  const lines = ['{'];
  for (const f of t.fields) {
    lines.push(...docs(f.description, indent + IND));
    lines.push(`${indent}${IND}${fieldName(f.name)}${f.optional ? '?' : ''}: ${type(f.type, indent + IND)},`);
  }
  lines.push(`${indent}}`);
  return lines.join('\n');
}

export function value(v, indent) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return text(v, indent, true);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map((x) => value(x, indent)).join(', ')}]`;
  return `{ ${Object.entries(v).map(([k, x]) => `${fieldName(k)}: ${value(x, indent)}`).join(', ')} }`;
}

/** Escape a string for a text`...` block (inverse of the lexer's two escapes). */
function escapeText(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '`') out += '\\`';
    else if (ch === '\\') {
      const nx = s[i + 1];
      out += nx === undefined || nx === '`' || nx === '\\' ? '\\\\' : '\\';
    } else out += ch;
  }
  return out;
}

function lexesTo(srcText, expected) {
  const { tokens, diagnostics } = tokenize(srcText);
  return diagnostics.length === 0 && tokens.length === 2 && tokens[0].value === expected;
}

/**
 * A string as the most readable literal that lexes back to exactly the same
 * value: "quoted" for short single-line text (when preferQuoted), a
 * text`...` block otherwise, falling back to a JSON-escaped string.
 */
export function text(s, indent, preferQuoted = false) {
  const quoted = JSON.stringify(s);
  if (!s.includes('\n')) {
    if (preferQuoted) return quoted;
    const inline = '`' + escapeText(s) + '`';
    return lexesTo(inline, s) ? inline : quoted;
  }
  const lines = escapeText(s).split('\n');
  const block = '`\n' + lines.map((l) => (l === '' ? '' : `${indent}${IND}${l}`)).join('\n') + `\n${indent}\``;
  if (lexesTo(block, s)) return block;
  return quoted;
}

function nodes(list, indent) {
  const out = [];
  for (const n of list) out.push(...node(n, indent));
  return out;
}

function node(n, indent) {
  switch (n.type) {
    case 'text':
      return [`${indent}text${text(n.template, indent)};`];
    case 'if':
      return ifLines(n, indent, `${indent}if (${n.test}) {`);
    case 'for':
      return [`${indent}for (${n.var} of ${n.of}) {`, ...nodes(n.body, indent + IND), `${indent}}`];
    case 'chainOfThought': {
      const lines = [`${indent}technique {`, `${indent}${IND}chainOfThought {`];
      const inner = indent + IND + IND;
      if (n.instruction != null) lines.push(`${inner}instruction: ${text(n.instruction, inner, true)};`);
      for (const s of n.steps) {
        lines.push(`${inner}step(${JSON.stringify(s.title)}) {`, ...nodes(s.body, inner + IND), `${inner}}`);
      }
      lines.push(`${indent}${IND}}`, `${indent}}`);
      return lines;
    }
    case 'fewShot': {
      const lines = [`${indent}technique {`, `${indent}${IND}fewShot {`];
      const inner = indent + IND + IND;
      for (const ex of n.examples) {
        lines.push(
          `${inner}example {`,
          `${inner}${IND}input: ${text(ex.input, inner + IND)};`,
          `${inner}${IND}output: ${text(ex.output, inner + IND)};`,
          `${inner}}`,
        );
      }
      lines.push(`${indent}${IND}}`, `${indent}}`);
      return lines;
    }
    default:
      throw new Error(`unknown node type ${n.type}`);
  }
}

function ifLines(n, indent, head) {
  const lines = [head, ...nodes(n.then, indent + IND)];
  if (n.else.length === 1 && n.else[0].type === 'if') {
    const inner = ifLines(n.else[0], indent, `${indent}} else if (${n.else[0].test}) {`);
    return [...lines, ...inner];
  }
  if (n.else.length) lines.push(`${indent}} else {`, ...nodes(n.else, indent + IND));
  lines.push(`${indent}}`);
  return lines;
}
