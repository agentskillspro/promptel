// A small token cursor shared by the .prompt parser and the type-expression
// parser used for YAML. `doc` tokens (/// comments) are invisible to peek/next
// and are collected explicitly with takeDocs().

import { diag } from '../errors.js';

export class ParseError extends Error {
  constructor(d) {
    super(d.message);
    this.diagnostic = d;
  }
}

export class Cursor {
  constructor(tokens, file) {
    this.tokens = tokens;
    this.i = 0;
    this.file = file;
  }

  skipDocs() {
    while (this.tokens[this.i].type === 'doc') this.i++;
  }

  peek(k = 0) {
    let j = this.i;
    let seen = 0;
    for (;;) {
      while (this.tokens[j].type === 'doc') j++;
      if (seen === k || this.tokens[j].type === 'eof') return this.tokens[j];
      seen++;
      j++;
    }
  }

  next() {
    this.skipDocs();
    const t = this.tokens[this.i];
    if (t.type !== 'eof') this.i++;
    return t;
  }

  takeDocs() {
    const docs = [];
    while (this.tokens[this.i].type === 'doc') docs.push(this.tokens[this.i++].value);
    return docs.length ? docs.join('\n') : null;
  }

  is(type, value) {
    const t = this.peek();
    return t.type === type && (value === undefined || t.value === value);
  }

  isPunct(v) {
    return this.is('punct', v);
  }

  isIdent(v) {
    return this.is('ident', v);
  }

  eat(type, value) {
    if (this.is(type, value)) return this.next();
    return null;
  }

  eatSep() {
    while (this.isPunct(';') || this.isPunct(',')) this.next();
  }

  error(code, message, tok = this.peek(), hint) {
    return new ParseError(diag(code, message, { file: this.file, line: tok.line, col: tok.col, ...(hint ? { hint } : {}) }));
  }

  expect(type, value, what) {
    const t = this.peek();
    if (t.type === type && (value === undefined || t.value === value)) return this.next();
    throw this.error('PT101', `expected ${what || value || type}, found ${describe(t)}`, t);
  }
}

export function describe(t) {
  switch (t.type) {
    case 'eof': return 'end of file';
    case 'ident': return `\`${t.value}\``;
    case 'punct': return `\`${t.value}\``;
    case 'string': return 'a string';
    case 'text': return 'a text block';
    case 'number': return `the number ${t.value}`;
    default: return t.type;
  }
}
