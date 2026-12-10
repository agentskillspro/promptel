// The expression language used in ${...} interpolations and in if/for.
// It is deliberately small and safe: no function calls, no assignment, no
// access to anything but `params` and loop variables, no prototype access.
//
//   literals   "s" 's' 12 3.5 true false null
//   paths      params.x  item.name  xs[0]  xs.length
//   operators  !  -  +  -  <  <=  >  >=  ==  !=  &&  ||  a ? b : c  ( )

import { tokenize } from '../source/lexer.js';
import { didYouMean } from '../errors.js';

const DENIED = new Set(['__proto__', 'constructor', 'prototype']);

export class ExprError extends Error {}

export function parseExpr(src) {
  const { tokens, diagnostics } = tokenize(src);
  if (diagnostics.length) throw new ExprError(diagnostics[0].message);
  if (tokens.some((t) => t.type === 'text' || t.type === 'doc')) {
    throw new ExprError('text blocks and comments are not allowed in expressions');
  }
  let i = 0;
  const peek = () => tokens[i];
  const isP = (v) => tokens[i].type === 'punct' && tokens[i].value === v;
  const next = () => {
    const t = tokens[i];
    if (t.type !== 'eof') i++;
    return t;
  };
  const expectP = (v) => {
    if (!isP(v)) throw new ExprError(`expected \`${v}\`${where()}`);
    next();
  };
  const where = () => (peek().type === 'eof' ? ' at the end of the expression' : ` near \`${src.slice(peek().start, peek().start + 12)}\``);

  let depth = 0;
  const deeper = (fn) => {
    if (++depth > 64) throw new ExprError('the expression is nested too deeply');
    try {
      return fn();
    } finally {
      depth--;
    }
  };
  const ternary = () => deeper(() => {
    const test = or();
    if (isP('?')) {
      next();
      const a = ternary();
      expectP(':');
      const b = ternary();
      return { t: 'cond', test, a, b };
    }
    return test;
  });
  const binary = (sub, ops) => () => {
    let left = sub();
    while (peek().type === 'punct' && ops.includes(peek().value)) {
      const op = next().value;
      left = { t: 'bin', op, a: left, b: sub() };
    }
    return left;
  };
  const unary = () => deeper(() => {
    if (isP('!') || isP('-')) {
      const op = next().value;
      return { t: 'un', op, a: unary() };
    }
    return postfix();
  });
  const add = binary(unary, ['+', '-']);
  const rel = binary(add, ['<', '<=', '>', '>=']);
  const eq = binary(rel, ['==', '!=']);
  const and = binary(eq, ['&&']);
  const or = binary(and, ['||']);

  function postfix() {
    let node = primary();
    for (;;) {
      if (isP('.')) {
        next();
        const t = next();
        if (t.type !== 'ident') throw new ExprError(`expected a property name after \`.\`${where()}`);
        node = { t: 'mem', obj: node, prop: t.value };
      } else if (isP('[')) {
        next();
        const index = ternary();
        expectP(']');
        node = { t: 'idx', obj: node, index };
      } else if (isP('(')) {
        throw new ExprError('function calls are not allowed in expressions');
      } else return node;
    }
  }

  function primary() {
    const t = next();
    if (t.type === 'number' || t.type === 'string') return { t: 'lit', v: t.value };
    if (t.type === 'ident') {
      if (t.value === 'true') return { t: 'lit', v: true };
      if (t.value === 'false') return { t: 'lit', v: false };
      if (t.value === 'null' || t.value === 'undefined') return { t: 'lit', v: null };
      return { t: 'id', name: t.value };
    }
    if (t.type === 'punct' && t.value === '(') {
      const e = ternary();
      expectP(')');
      return e;
    }
    if (t.type === 'eof') throw new ExprError('the expression ends too early');
    throw new ExprError(`unexpected \`${src.slice(t.start, t.end)}\` in expression`);
  }

  if (tokens.length > 2000) throw new ExprError('the expression is too long (over 2000 tokens)');
  const node = ternary();
  if (peek().type !== 'eof') throw new ExprError(`unexpected \`${src.slice(peek().start)}\` after the expression`);
  return node;
}

function get(obj, key) {
  if (obj === null || obj === undefined) return undefined;
  if (typeof key !== 'string' && typeof key !== 'number') return undefined;
  const k = String(key);
  if (DENIED.has(k)) return undefined;
  if (Array.isArray(obj) || typeof obj === 'string') {
    if (k === 'length') return obj.length;
    return /^\d+$/.test(k) ? obj[Number(k)] : undefined;
  }
  if (typeof obj === 'object' && Object.hasOwn(obj, k)) return obj[k];
  return undefined;
}

export function evaluate(node, env) {
  switch (node.t) {
    case 'lit': return node.v;
    case 'id': return Object.hasOwn(env, node.name) ? env[node.name] : undefined;
    case 'mem': return get(evaluate(node.obj, env), node.prop);
    case 'idx': return get(evaluate(node.obj, env), evaluate(node.index, env));
    case 'un': {
      const a = evaluate(node.a, env);
      return node.op === '!' ? !a : typeof a === 'number' ? -a : undefined;
    }
    case 'cond': return evaluate(node.test, env) ? evaluate(node.a, env) : evaluate(node.b, env);
    case 'bin': {
      if (node.op === '&&') {
        const a = evaluate(node.a, env);
        return a ? evaluate(node.b, env) : a;
      }
      if (node.op === '||') {
        const a = evaluate(node.a, env);
        return a ? a : evaluate(node.b, env);
      }
      const a = evaluate(node.a, env);
      const b = evaluate(node.b, env);
      switch (node.op) {
        case '==': return looseEqual(a, b);
        case '!=': return !looseEqual(a, b);
        case '<': return comparable(a, b) && a < b;
        case '<=': return comparable(a, b) && a <= b;
        case '>': return comparable(a, b) && a > b;
        case '>=': return comparable(a, b) && a >= b;
        case '+':
          if (typeof a === 'number' && typeof b === 'number') return a + b;
          return toText(a) + toText(b);
        case '-':
          return typeof a === 'number' && typeof b === 'number' ? a - b : undefined;
      }
    }
  }
  return undefined;
}

// null and undefined compare equal (an unset optional param == null).
function looseEqual(a, b) {
  if (a == null && b == null) return true;
  return a === b;
}

function comparable(a, b) {
  return (typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string');
}

/** How a value is written into prompt text. */
export function toText(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => (x !== null && typeof x === 'object' ? JSON.stringify(x) : toText(x))).join(', ');
  return JSON.stringify(v);
}

/** Root references in an expression: [{ root, prop }] where prop is params.<prop>. */
export function references(node, out = []) {
  switch (node.t) {
    case 'id': out.push({ root: node.name, prop: null, path: [] }); break;
    case 'mem':
    case 'idx': {
      // Collect a static path from the root if there is one (params.a.b).
      const path = [];
      let cur = node;
      while (cur.t === 'mem' || cur.t === 'idx') {
        path.unshift(cur.t === 'mem' ? cur.prop : null);
        if (cur.t === 'idx') references(cur.index, out);
        cur = cur.obj;
      }
      if (cur.t === 'id') out.push({ root: cur.name, prop: path[0] ?? null, path });
      else references(cur, out);
      break;
    }
    case 'un': references(node.a, out); break;
    case 'bin': references(node.a, out); references(node.b, out); break;
    case 'cond': references(node.test, out); references(node.a, out); references(node.b, out); break;
  }
  return out;
}

/**
 * Check an expression's references. Returns a list of { code, message, hint }.
 * `scope` is the list of loop variables in scope; `params` the declared names.
 */
export function checkReferences(node, scope, params) {
  const problems = [];
  for (const ref of references(node)) {
    if (ref.root === 'params') {
      if (ref.path.length === 0) {
        problems.push({ code: 'PT204', message: 'use `params.<name>`, not `params` on its own' });
      } else if (ref.prop === null) {
        problems.push({ code: 'PT204', message: 'use `params.<name>`; computed access like params[x] is not allowed' });
      } else if (!params.includes(ref.prop)) {
        const guess = didYouMean(ref.prop, params);
        problems.push({
          code: 'PT203',
          message: `\`params.${ref.prop}\` is not a declared param`,
          hint: guess ? `did you mean \`params.${guess}\`?` : params.length ? `declared params: ${params.join(', ')}` : 'declare it in params { }',
        });
      }
    } else if (!scope.includes(ref.root)) {
      const candidates = [...scope, ...params.map((p) => `params.${p}`)];
      const guess = didYouMean(ref.root, [...scope, ...params]);
      problems.push({
        code: 'PT203',
        message: `\`${ref.root}\` is not defined`,
        hint: guess
          ? `did you mean \`${scope.includes(guess) ? guess : `params.${guess}`}\`?`
          : candidates.length ? `available: ${candidates.join(', ')}` : 'refer to params as params.<name>',
      });
    }
  }
  return problems;
}

// --- templates ---------------------------------------------------------------

/**
 * Parse a template into parts. Escapes: \${ is a literal "${", \\ is a literal
 * backslash. Returns { parts: [{ text } | { expr, node }] } or throws ExprError.
 */
export function parseTemplate(str) {
  const parts = [];
  let buf = '';
  let i = 0;
  while (i < str.length) {
    if (str[i] === '\\' && str[i + 1] === '\\') {
      buf += '\\';
      i += 2;
      continue;
    }
    if (str[i] === '\\' && str[i + 1] === '$' && str[i + 2] === '{') {
      buf += '${';
      i += 3;
      continue;
    }
    if (str[i] === '$' && str[i + 1] === '{') {
      const end = findClose(str, i + 2);
      if (end === -1) throw new ExprError('`${` is not closed with `}`');
      const src = str.slice(i + 2, end).trim();
      if (!src) throw new ExprError('empty `${}` interpolation');
      if (buf) parts.push({ text: buf });
      buf = '';
      let node;
      try {
        node = parseExpr(src);
      } catch (e) {
        throw new ExprError(`in \${${src}}: ${e.message}`);
      }
      parts.push({ expr: src, node });
      i = end + 1;
      continue;
    }
    buf += str[i];
    i++;
  }
  if (buf) parts.push({ text: buf });
  return { parts };
}

function findClose(str, from) {
  let quote = null;
  for (let j = from; j < str.length; j++) {
    const ch = str[j];
    if (quote) {
      if (ch === '\\') j++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '}') return j;
  }
  return -1;
}

export function renderTemplate(parsed, env) {
  return parsed.parts.map((p) => (p.text !== undefined ? p.text : toText(evaluate(p.node, env)))).join('');
}
