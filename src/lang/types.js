// promptel's type system. Params and output schemas share it.
//
//   string | number | integer | boolean | any
//   T[]                      array
//   { a: T, b?: T }          object (fields may carry /// descriptions)
//   "x" | "y"                enum of string literals
//   ( T )                    grouping, e.g. ("a" | "b")[]
//
// Each type compiles to JSON Schema, which is reused for --params validation,
// MCP arguments, provider structured output and the compiled skill's docs.

import { tokenize } from '../source/lexer.js';
import { Cursor, ParseError, describe } from '../source/cursor.js';
import { diag, didYouMean } from '../errors.js';
import { RESERVED_NAMES, MAX_DEPTH, setOwn } from '../ast.js';

export const PRIMITIVES = ['string', 'number', 'integer', 'boolean', 'any'];

/** Parse a type from a token cursor. Throws ParseError. */
export function parseType(c, depth = 0) {
  const start = c.peek();
  if (depth > MAX_DEPTH) throw c.error('PT201', `types are nested more than ${MAX_DEPTH} levels deep`, start);
  const atoms = [parseAtom(c, depth)];
  while (c.isPunct('|')) {
    c.next();
    atoms.push(parseAtom(c, depth));
  }
  if (atoms.length === 1) {
    const a = atoms[0];
    return a.kind === 'literal' ? { kind: 'enum', values: [a.value] } : a;
  }
  const bad = atoms.find((a) => a.kind !== 'literal');
  if (bad) {
    throw c.error('PT201', 'unions are only supported between string literals, like "low" | "high"', start,
      'for a value that can be several types, use any');
  }
  return { kind: 'enum', values: dedupe(atoms.map((a) => a.value)) };
}

function dedupe(xs) {
  return [...new Set(xs)];
}

function parseAtom(c, depth) {
  const t = c.peek();
  let type;
  if (t.type === 'ident') {
    c.next();
    if (PRIMITIVES.includes(t.value)) type = { kind: t.value };
    else {
      const guess = didYouMean(t.value, PRIMITIVES);
      throw c.error('PT201', `unknown type \`${t.value}\``, t,
        guess ? `did you mean \`${guess}\`?` : 'types are string, number, integer, boolean, any, T[], { field: T } and "a" | "b"');
    }
  } else if (t.type === 'string') {
    c.next();
    type = { kind: 'literal', value: t.value };
  } else if (t.type === 'punct' && t.value === '{') {
    type = parseObject(c, depth);
  } else if (t.type === 'punct' && t.value === '(') {
    c.next();
    type = parseType(c, depth + 1);
    c.expect('punct', ')', '`)`');
  } else {
    throw c.error('PT201', `expected a type, found ${describe(t)}`, t);
  }
  while (c.isPunct('[')) {
    c.next();
    c.expect('punct', ']', '`]`');
    if (type.kind === 'literal') type = { kind: 'enum', values: [type.value] };
    type = { kind: 'array', items: type };
  }
  return type;
}

function parseObject(c, depth) {
  c.expect('punct', '{');
  const fields = [];
  const seen = new Set();
  for (;;) {
    const description = c.takeDocs();
    if (c.isPunct('}')) {
      c.next();
      break;
    }
    const nameTok = c.peek();
    if (nameTok.type !== 'ident' && nameTok.type !== 'string') {
      throw c.error('PT101', `expected a field name, found ${describe(nameTok)}`, nameTok);
    }
    c.next();
    if (RESERVED_NAMES.includes(nameTok.value)) throw c.error('PT201', `\`${nameTok.value}\` is a reserved field name`, nameTok);
    if (/^\$|\?$/.test(nameTok.value) || nameTok.value === '') throw c.error('PT201', `field name \`${nameTok.value}\` cannot be empty, start with $ or end with ?`, nameTok);
    const optional = !!c.eat('punct', '?');
    c.expect('punct', ':', '`:` after the field name');
    const type = parseType(c, depth + 1);
    if (seen.has(nameTok.value)) throw c.error('PT104', `field \`${nameTok.value}\` is declared twice`, nameTok);
    seen.add(nameTok.value);
    fields.push({ name: nameTok.value, optional, type, description });
    c.eatSep();
  }
  return { kind: 'object', fields };
}

/** Parse a type written as a string (used by the YAML format). */
export function parseTypeString(str, file) {
  const { tokens, diagnostics } = tokenize(String(str), file);
  if (diagnostics.length) return { type: null, diagnostics };
  const c = new Cursor(tokens, file);
  try {
    const type = parseType(c);
    if (!c.is('eof')) throw c.error('PT201', `unexpected ${describe(c.peek())} in type \`${str}\``);
    return { type, diagnostics: [] };
  } catch (e) {
    if (e instanceof ParseError) return { type: null, diagnostics: [e.diagnostic] };
    throw e;
  }
}

/** Single-line DSL rendering of a type. Field descriptions are not included. */
export function printType(t) {
  switch (t.kind) {
    case 'array': {
      const inner = printType(t.items);
      return (t.items.kind === 'enum' && t.items.values.length > 1 ? `(${inner})` : inner) + '[]';
    }
    case 'object':
      if (!t.fields.length) return '{}';
      return `{ ${t.fields.map((f) => `${fieldName(f.name)}${f.optional ? '?' : ''}: ${printType(f.type)}`).join(', ')} }`;
    case 'enum':
      return t.values.map((v) => JSON.stringify(v)).join(' | ');
    default:
      return t.kind;
  }
}

export function fieldName(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : JSON.stringify(name);
}

export function hasDescriptions(t) {
  if (t.kind === 'object') return t.fields.some((f) => f.description || hasDescriptions(f.type));
  if (t.kind === 'array') return hasDescriptions(t.items);
  return false;
}

/** JSON Schema (draft 2020-12 subset) for a type. */
export function toJsonSchema(t, description) {
  let s;
  switch (t.kind) {
    case 'string': s = { type: 'string' }; break;
    case 'number': s = { type: 'number' }; break;
    case 'integer': s = { type: 'integer' }; break;
    case 'boolean': s = { type: 'boolean' }; break;
    case 'any': s = {}; break;
    case 'enum': s = { type: 'string', enum: [...t.values] }; break;
    case 'array': s = { type: 'array', items: toJsonSchema(t.items) }; break;
    case 'object': {
      const properties = {};
      for (const f of t.fields) setOwn(properties, f.name, toJsonSchema(f.type, f.description));
      s = { type: 'object', properties, required: t.fields.filter((f) => !f.optional).map((f) => f.name), additionalProperties: false };
      break;
    }
    default: throw new Error(`unknown type kind ${t.kind}`);
  }
  if (description) s.description = description;
  return s;
}

/**
 * The variant OpenAI's strict structured outputs accept: every property is
 * required, and optional ones become nullable. Nulls are stripped afterwards
 * with stripNulls() so the result still matches toJsonSchema().
 */
export function toStrictJsonSchema(t, description) {
  if (t.kind === 'object') {
    const properties = {};
    for (const f of t.fields) {
      const inner = toStrictJsonSchema(f.type, f.description);
      setOwn(properties, f.name, f.optional ? nullable(inner) : inner);
    }
    const s = { type: 'object', properties, required: t.fields.map((f) => f.name), additionalProperties: false };
    if (description) s.description = description;
    return s;
  }
  if (t.kind === 'array') {
    const s = { type: 'array', items: toStrictJsonSchema(t.items) };
    if (description) s.description = description;
    return s;
  }
  return toJsonSchema(t, description);
}

function nullable(s) {
  if (s.type && typeof s.type === 'string') return { ...s, type: [s.type, 'null'], ...(s.enum ? { enum: [...s.enum, null] } : {}) };
  return { anyOf: [s, { type: 'null' }] };
}

/** Remove null-valued optional fields (the inverse of toStrictJsonSchema's nullability). */
export function stripNulls(t, v) {
  if (t.kind === 'object' && v && typeof v === 'object' && !Array.isArray(v)) {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      const f = t.fields.find((x) => x.name === k);
      if (f && f.optional && val === null) continue;
      setOwn(out, k, f ? stripNulls(f.type, val) : val);
    }
    return out;
  }
  if (t.kind === 'array' && Array.isArray(v)) return v.map((x) => stripNulls(t.items, x));
  return v;
}

/** Check a value against a type. Returns a list of { path, message }. */
export function checkValue(t, v, path = '') {
  const here = path || 'value';
  const errs = [];
  const bad = (expected) => errs.push({ path: here, message: `${here} should be ${expected}, got ${typeName(v)}` });
  switch (t.kind) {
    case 'any':
      break;
    case 'string':
      if (typeof v !== 'string') bad('a string');
      break;
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) bad('a number');
      break;
    case 'integer':
      if (!Number.isInteger(v)) bad('an integer');
      break;
    case 'boolean':
      if (typeof v !== 'boolean') bad('true or false');
      break;
    case 'enum':
      if (!t.values.includes(v)) {
        errs.push({ path: here, message: `${here} should be one of ${t.values.map((x) => JSON.stringify(x)).join(', ')}, got ${JSON.stringify(v)}` });
      }
      break;
    case 'array':
      if (!Array.isArray(v)) bad('a list');
      else v.forEach((x, i) => errs.push(...checkValue(t.items, x, `${here}[${i}]`)));
      break;
    case 'object': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) {
        bad('an object');
        break;
      }
      for (const f of t.fields) {
        if (!Object.hasOwn(v, f.name)) {
          if (!f.optional) errs.push({ path: `${here}.${f.name}`, message: `${here}.${f.name} is required` });
        } else errs.push(...checkValue(f.type, v[f.name], `${here}.${f.name}`));
      }
      for (const k of Object.keys(v)) {
        if (!t.fields.some((f) => f.name === k)) errs.push({ path: `${here}.${k}`, message: `${here}.${k} is not a declared field` });
      }
      break;
    }
    default:
      break;
  }
  return errs;
}

export function typeName(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'object') return 'an object';
  if (typeof v === 'string') return `the string ${JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v)}`;
  return `${typeof v} ${JSON.stringify(v)}`;
}

/**
 * Convert command-line text (from --set name=value or an MCP prompt argument)
 * to a value of the declared type. Returns { value } or { error }.
 */
export function coerceFromString(t, s) {
  switch (t.kind) {
    case 'string':
    case 'enum':
      return { value: s };
    case 'number': {
      const n = Number(s);
      return s.trim() !== '' && Number.isFinite(n) ? { value: n } : { error: `expected a number, got ${JSON.stringify(s)}` };
    }
    case 'integer': {
      const n = Number(s);
      return /^-?\d+$/.test(s.trim()) ? { value: n } : { error: `expected an integer, got ${JSON.stringify(s)}` };
    }
    case 'boolean':
      if (/^(true|yes|1)$/i.test(s)) return { value: true };
      if (/^(false|no|0)$/i.test(s)) return { value: false };
      return { error: `expected true or false, got ${JSON.stringify(s)}` };
    case 'array': {
      const trimmed = s.trim();
      if (trimmed.startsWith('[')) return parseJson(s);
      if (trimmed === '') return { value: [] };
      const parts = s.split(',').map((x) => x.trim());
      const out = [];
      for (const p of parts) {
        const r = coerceFromString(t.items, p);
        if (r.error) return r;
        out.push(r.value);
      }
      return { value: out };
    }
    case 'object':
      return parseJson(s);
    case 'any': {
      const r = parseJson(s);
      return r.error ? { value: s } : r;
    }
    default:
      return { value: s };
  }
}

function parseJson(s) {
  try {
    return { value: JSON.parse(s) };
  } catch {
    return { error: `expected JSON, got ${JSON.stringify(s.length > 60 ? s.slice(0, 60) + '…' : s)}` };
  }
}

/** A minimal valid value of a type (used by the mock provider). */
export function exampleValue(t, name = 'value') {
  switch (t.kind) {
    case 'string': return `mock ${name}`;
    case 'number': return 0;
    case 'integer': return 0;
    case 'boolean': return false;
    case 'any': return null;
    case 'enum': return t.values[0];
    case 'array': return [exampleValue(t.items, name)];
    case 'object': {
      const o = {};
      for (const f of t.fields) if (!f.optional) setOwn(o, f.name, exampleValue(f.type, f.name));
      return o;
    }
    default: return null;
  }
}

/** Validate a type tree (used for YAML, where types arrive as data). */
export function typeDiagnostics(t, file, where) {
  const out = [];
  const visit = (x) => {
    if (!x || typeof x !== 'object') {
      out.push(diag('PT201', `invalid type at ${where}`, { file }));
      return;
    }
    if (x.kind === 'array') visit(x.items);
    if (x.kind === 'object') x.fields.forEach((f) => visit(f.type));
  };
  visit(t);
  return out;
}
