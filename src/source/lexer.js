// Hand-written lexer for the .prompt language. Keywords are contextual (the
// parser matches identifiers by value), so a param called `output` or `meta`
// is fine. Every token carries a line/col for diagnostics.

import { diag } from '../errors.js';

const PUNCT = [
  '==', '!=', '<=', '>=', '&&', '||',
  '{', '}', '(', ')', '[', ']', ':', ';', ',', '=', '?', '|', '.', '!', '<', '>', '+', '-',
];

export function lineStarts(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  return starts;
}

export function posAt(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, col: offset - starts[lo] + 1 };
}

const isIdStart = (c) => /[A-Za-z_]/.test(c);
const isId = (c) => /[A-Za-z0-9_]/.test(c);
const isDigit = (c) => c >= '0' && c <= '9';

/**
 * Dedent a text block body.
 * - If it starts with a newline ("block mode"): drop that newline, drop a final
 *   whitespace-only line, and strip the indentation common to all non-blank lines.
 * - Otherwise ("inline mode"): keep line 1 as written and strip the indentation
 *   common to the non-blank lines after it.
 * Whitespace-only lines become empty.
 */
export function dedent(raw) {
  let s = raw.replace(/\r\n/g, '\n');
  const block = s.startsWith('\n');
  if (block) s = s.slice(1);
  let lines = s.split('\n');
  if (block && lines.length > 0 && /^[ \t]*$/.test(lines[lines.length - 1])) lines.pop();
  const from = block ? 0 : 1;
  let min = Infinity;
  for (let i = from; i < lines.length; i++) {
    if (/^[ \t]*$/.test(lines[i])) continue;
    const m = /^[ \t]*/.exec(lines[i])[0].length;
    if (m < min) min = m;
  }
  if (min === Infinity) min = 0;
  lines = lines.map((l, i) => {
    if (i < from) return l;
    if (/^[ \t]*$/.test(l)) return '';
    return l.slice(min);
  });
  return lines.join('\n');
}

export function tokenize(src, file) {
  const starts = lineStarts(src);
  const tokens = [];
  const diagnostics = [];
  const at = (offset) => posAt(starts, offset);
  const err = (code, msg, offset, hint) =>
    diagnostics.push(diag(code, msg, { file, ...at(offset), ...(hint ? { hint } : {}) }));
  const push = (type, value, start, end) => tokens.push({ type, value, start, end, ...at(start) });

  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '﻿') {
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      if (src[i + 2] === '/' && src[i + 3] !== '/') {
        let text = src.slice(i + 3, stop);
        if (text.startsWith(' ')) text = text.slice(1);
        push('doc', text.replace(/\s+$/, ''), i, stop);
      }
      i = stop;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) {
        err('PT102', 'unterminated /* comment', i, 'close the comment with */');
        i = n;
      } else i = end + 2;
      continue;
    }
    if (isIdStart(c)) {
      let j = i + 1;
      while (j < n && isId(src[j])) j++;
      push('ident', src.slice(i, j), i, j);
      i = j;
      continue;
    }
    if (isDigit(c)) {
      const m = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
      push('number', Number(m[0]), i, i + m[0].length);
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      const r = readString(src, i, c);
      if (r.error) err('PT102', r.error, i, r.hint);
      push('string', r.value, i, r.end);
      i = r.end;
      continue;
    }
    if (c === '`') {
      const r = readTextBlock(src, i);
      if (r.error) err('PT102', r.error, i, 'close the text block with a backtick (`)');
      push('text', dedent(r.value), i, r.end);
      i = r.end;
      continue;
    }
    const p = PUNCT.find((q) => src.startsWith(q, i));
    if (p) {
      push('punct', p, i, i + p.length);
      i += p.length;
      continue;
    }
    err('PT101', `unexpected character ${JSON.stringify(c)}`, i);
    i++;
  }
  tokens.push({ type: 'eof', value: null, start: n, end: n, ...at(n) });
  return { tokens, diagnostics };
}

const SIMPLE_ESCAPES = { '"': '"', "'": "'", '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

function readString(src, start, quote) {
  let out = '';
  let i = start + 1;
  while (i < src.length) {
    const c = src[i];
    if (c === quote) return { value: out, end: i + 1 };
    if (c === '\n') {
      return { value: out, end: i, error: 'string literal is not closed on this line',
        hint: 'strings cannot span lines; use a text`...` block for multi-line text' };
    }
    if (c === '\\') {
      const e = src[i + 1];
      if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) {
        out += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16));
        i += 6;
        continue;
      }
      if (e !== undefined && Object.hasOwn(SIMPLE_ESCAPES, e)) {
        out += SIMPLE_ESCAPES[e];
        i += 2;
        continue;
      }
      // Unknown escapes are kept verbatim, so template escapes like \${ survive.
      out += c + (e === undefined ? '' : e);
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return { value: out, end: src.length, error: 'unterminated string literal', hint: `close it with ${quote}` };
}

// Text blocks: only \` (a literal backtick) and \\ (a literal backslash) are
// escapes; every other backslash is kept verbatim for the template layer.
function readTextBlock(src, start) {
  let out = '';
  let i = start + 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '`') return { value: out, end: i + 1 };
    if (c === '\\' && (src[i + 1] === '`' || src[i + 1] === '\\')) {
      out += src[i + 1];
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return { value: out, end: src.length, error: 'unterminated text block' };
}
