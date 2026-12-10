// Recursive-descent parser for the .prompt language -> canonical AST.
// Errors inside a section are reported and parsing resumes at the next
// section, so one `promptel validate` run reports every problem it can.

import { tokenize } from './lexer.js';
import { Cursor, ParseError, describe } from './cursor.js';
import { parseType } from '../lang/types.js';
import { diag, didYouMean } from '../errors.js';
import {
  emptyAst, SECTIONS, META_KEYS, CONSTRAINT_KEYS, TECHNIQUES, REMOVED_TECHNIQUES, REMOVED_SECTIONS, NAME_RE,
  RESERVED_NAMES, MAX_DEPTH, setOwn,
} from '../ast.js';

export function parsePrompt(src, { file } = {}) {
  const { tokens, diagnostics: lexed } = tokenize(src, file);
  const p = new Parser(src, tokens, file, []);
  const ast = p.parseFile();
  // A stray character inside a section that was rejected and skipped anyway
  // (e.g. JavaScript in an old hooks block) is noise: drop it.
  const inSkipped = (d) => p.skipped.some(([a, b]) => before(a, d) && before(d, b));
  const diagnostics = [...lexed.filter((d) => !inSkipped(d)), ...p.diagnostics];
  diagnostics.sort((a, b) => (a.line || 0) - (b.line || 0) || (a.col || 0) - (b.col || 0));
  return { ast, diagnostics, locs: p.locs };
}

function before(a, b) {
  return a.line < b.line || (a.line === b.line && a.col <= b.col);
}

class Parser {
  constructor(src, tokens, file, diagnostics) {
    this.src = src;
    this.c = new Cursor(tokens, file);
    this.file = file;
    this.diagnostics = diagnostics;
    this.locs = new Map();
    this.skipped = [];
    this.match = matchBraces(tokens);
  }

  report(d) {
    this.diagnostics.push(d);
  }

  d(code, message, tok, hint, severity) {
    return diag(code, message, { file: this.file, line: tok.line, col: tok.col, ...(hint ? { hint } : {}), ...(severity ? { severity } : {}) });
  }

  loc(path, tok) {
    this.locs.set(path, { line: tok.line, col: tok.col });
  }

  parseFile() {
    const c = this.c;
    const ast = emptyAst();
    const first = c.peek();
    if (!(first.type === 'ident' && first.value === 'prompt')) {
      this.report(this.d('PT101', `a .prompt file starts with \`prompt Name {\`, found ${describe(first)}`, first));
      return ast;
    }
    c.next();
    const nameTok = c.peek();
    if (nameTok.type !== 'ident') {
      this.report(this.d('PT109', `expected a prompt name after \`prompt\`, found ${describe(nameTok)}`, nameTok));
      return ast;
    }
    c.next();
    if (!NAME_RE.test(nameTok.value)) {
      this.report(this.d('PT109', `invalid prompt name \`${nameTok.value}\``, nameTok));
    }
    ast.name = nameTok.value;
    this.loc('name', nameTok);
    const open = c.peek();
    if (!c.eat('punct', '{')) {
      this.report(this.d('PT101', `expected \`{\` after the prompt name, found ${describe(open)}`, open));
      return ast;
    }
    const openIndex = this.c.i - 1;
    const trailing = [];
    const seen = new Set();
    for (;;) {
      c.skipDocs();
      const t = c.peek();
      if (t.type === 'eof') {
        this.report(this.d('PT101', 'missing `}` to close the prompt', this.c.tokens[openIndex]));
        break;
      }
      if (t.type === 'punct' && t.value === '}') {
        c.next();
        break;
      }
      this.parseSection(ast, trailing, seen);
    }
    ast.body.push(...trailing);
    const rest = c.peek();
    if (rest.type !== 'eof') {
      if (rest.type === 'ident' && rest.value === 'prompt') {
        this.report(this.d('PT108', 'a file can hold only one prompt', rest, 'split the prompts into separate files'));
      } else {
        this.report(this.d('PT101', `unexpected ${describe(rest)} after the end of the prompt`, rest));
      }
    }
    return ast;
  }

  /** Skip to the token after the `}` matching the `{` at or after the cursor. */
  skipBlock(rejected = true) {
    const c = this.c;
    while (!c.is('eof') && !c.isPunct('{') && !c.isPunct('}')) c.next();
    if (c.isPunct('{')) {
      const idx = indexOfNext(c);
      const close = this.match.get(idx);
      const startTok = c.tokens[idx];
      if (close === undefined) {
        c.i = c.tokens.length - 1;
        if (rejected) this.skipped.push([startTok, c.tokens[c.i]]);
        return;
      }
      if (rejected) this.skipped.push([startTok, c.tokens[close]]);
      c.i = close + 1;
    }
  }

  parseSection(ast, trailing, seen) {
    const c = this.c;
    const t = c.peek();
    if (t.type !== 'ident') {
      this.report(this.d('PT101', `expected a section name, found ${describe(t)}`, t,
        `sections are ${SECTIONS.join(', ')}`));
      c.next();
      return;
    }
    const name = t.value;
    if (Object.hasOwn(REMOVED_SECTIONS, name)) {
      c.next();
      this.report(this.d('PT106', `the \`${name}\` section is no longer supported`, t, REMOVED_SECTIONS[name]));
      this.skipBlock();
      return;
    }
    if (!SECTIONS.includes(name)) {
      c.next();
      const guess = didYouMean(name, SECTIONS);
      this.report(this.d('PT103', `unknown section \`${name}\``, t,
        guess ? `did you mean \`${guess}\`?` : `sections are ${SECTIONS.join(', ')}`));
      this.skipBlock();
      return;
    }
    if (name !== 'technique' && seen.has(name)) {
      c.next();
      this.report(this.d('PT104', `the \`${name}\` section appears twice`, t, 'merge them into one section'));
      this.skipBlock();
      return;
    }
    seen.add(name);
    const start = c.i;
    try {
      c.next();
      this.loc(name, t);
      switch (name) {
        case 'meta': this.parseMeta(ast); break;
        case 'context': this.parseContext(ast); break;
        case 'params': this.parseParams(ast); break;
        case 'body': c.expect('punct', '{'); ast.body.push(...this.parseNodes('body', 0)); break;
        case 'technique': trailing.push(...this.parseTechniqueBlock(`body`, ast.body.length + trailing.length)); break;
        case 'constraints': this.parseConstraints(ast); break;
        case 'output': this.parseOutput(ast); break;
      }
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      this.report(e.diagnostic);
      // Resume after this section's closing brace.
      c.i = start;
      c.next();
      this.skipBlock(false);
    }
  }

  /** Allow `text` before a text block or string in value position: key: text`...` */
  skipTextKeyword() {
    const c = this.c;
    const t = c.peek();
    if (t.type === 'ident' && t.value === 'text') {
      const n = c.peek(1);
      if (n.type === 'text' || n.type === 'string') c.next();
    }
  }

  // --- key/value sections ------------------------------------------------

  entries(onEntry) {
    const c = this.c;
    c.expect('punct', '{', '`{`');
    for (;;) {
      c.skipDocs();
      if (c.eat('punct', '}')) return;
      const k = c.peek();
      if (k.type !== 'ident' && k.type !== 'string') {
        throw c.error('PT101', `expected a key, found ${describe(k)}`, k);
      }
      c.next();
      c.expect('punct', ':', `\`:\` after \`${k.value}\``);
      onEntry(k);
      c.eatSep();
    }
  }

  parseMeta(ast) {
    const seen = new Set();
    this.entries((k) => {
      let key = k.value;
      const vtok = this.c.peek();
      const value = this.parseValue();
      if (key === 'name') {
        this.report(this.d('PT802', '`meta.name` is now `meta.title`', k, 'rename `name:` to `title:`', 'warning'));
        key = 'title';
      }
      if (!META_KEYS.includes(key)) {
        const guess = didYouMean(key, META_KEYS);
        this.report(this.d('PT205', `unknown meta key \`${key}\``, k,
          guess ? `did you mean \`${guess}\`?` : `meta keys are ${META_KEYS.join(', ')}`));
        return;
      }
      if (seen.has(key)) {
        this.report(this.d('PT104', `meta key \`${key}\` appears twice`, k));
        return;
      }
      seen.add(key);
      this.loc(`meta/${key}`, vtok);
      ast.meta[key] = key === 'version' && typeof value === 'number' ? String(value) : value;
    });
  }

  parseContext(ast) {
    const seen = new Set();
    this.entries((k) => {
      this.skipTextKeyword();
      const v = this.c.peek();
      if (v.type !== 'string' && v.type !== 'text') {
        throw this.c.error('PT101', `context values are "strings" or text\`...\` blocks, found ${describe(v)}`, v);
      }
      this.c.next();
      if (seen.has(k.value)) {
        this.report(this.d('PT104', `context key \`${k.value}\` appears twice`, k));
        return;
      }
      seen.add(k.value);
      this.loc(`context/${ast.context.length}`, k);
      ast.context.push({ key: k.value, template: v.value });
    });
  }

  parseConstraints(ast) {
    const seen = new Set();
    this.entries((k) => {
      const vtok = this.c.peek();
      let value = this.parseValue();
      if (!CONSTRAINT_KEYS.includes(k.value)) {
        const guess = didYouMean(k.value, CONSTRAINT_KEYS);
        this.report(this.d('PT205', `unknown constraint \`${k.value}\``, k,
          guess ? `did you mean \`${guess}\`?` : `constraints are ${CONSTRAINT_KEYS.join(', ')}`));
        return;
      }
      if (seen.has(k.value)) {
        this.report(this.d('PT104', `constraint \`${k.value}\` appears twice`, k));
        return;
      }
      seen.add(k.value);
      if (k.value === 'stop' && typeof value === 'string') value = [value];
      this.loc(`constraints/${k.value}`, vtok);
      ast.constraints[k.value] = value;
    });
  }

  parseOutput(ast) {
    const c = this.c;
    c.expect('punct', '{', '`{`');
    const seen = new Set();
    for (;;) {
      if (c.eat('punct', '}')) return;
      const k = c.expect('ident', undefined, 'an output key (format or schema)');
      c.expect('punct', ':', `\`:\` after \`${k.value}\``);
      if (seen.has(k.value)) this.report(this.d('PT104', `output key \`${k.value}\` appears twice`, k));
      seen.add(k.value);
      if (k.value === 'format') {
        const vtok = c.peek();
        ast.output.format = this.parseValue();
        this.loc('output/format', vtok);
      } else if (k.value === 'schema') {
        this.loc('output/schema', c.peek());
        ast.output.schema = parseType(c);
      } else if (k.value === 'channels') {
        this.parseValue();
        this.report(this.d('PT106', '`output.channels` was part of Harmony support, which was removed', k, 'remove it'));
      } else {
        this.parseValue();
        const guess = didYouMean(k.value, ['format', 'schema']);
        this.report(this.d('PT103', `unknown output key \`${k.value}\``, k,
          guess ? `did you mean \`${guess}\`?` : 'output keys are format and schema'));
      }
      c.eatSep();
    }
  }

  parseParams(ast) {
    const c = this.c;
    c.expect('punct', '{', '`{`');
    const seen = new Set();
    for (;;) {
      const description = c.takeDocs();
      if (c.eat('punct', '}')) return;
      const nameTok = c.peek();
      if (nameTok.type !== 'ident') throw c.error('PT101', `expected a param name, found ${describe(nameTok)}`, nameTok);
      c.next();
      if (RESERVED_NAMES.includes(nameTok.value)) throw c.error('PT101', `\`${nameTok.value}\` is a reserved name`, nameTok, 'choose another param name');
      const optional = !!c.eat('punct', '?');
      c.expect('punct', ':', `\`:\` and a type after \`${nameTok.value}\``);
      const index = ast.params.length;
      const type = parseType(c);
      let def = null;
      if (c.eat('punct', '=')) {
        const vtok = c.peek();
        def = this.parseValue();
        this.loc(`params/${index}/default`, vtok);
        if (def === null) {
          this.report(this.d('PT202', `param \`${nameTok.value}\` defaults to null`, vtok,
            `make it optional instead: \`${nameTok.value}?: ...\``));
        }
      }
      c.eatSep();
      if (seen.has(nameTok.value)) {
        this.report(this.d('PT104', `param \`${nameTok.value}\` is declared twice`, nameTok));
        continue;
      }
      seen.add(nameTok.value);
      this.loc(`params/${index}`, nameTok);
      ast.params.push({ name: nameTok.value, type, required: !optional && def === null, default: def, description });
    }
  }

  // --- values --------------------------------------------------------------

  parseValue() {
    const c = this.c;
    this.skipTextKeyword();
    const t = c.peek();
    if (t.type === 'string' || t.type === 'text' || t.type === 'number') {
      c.next();
      return t.value;
    }
    if (t.type === 'punct' && t.value === '-' && c.peek(1).type === 'number') {
      c.next();
      return -c.next().value;
    }
    if (t.type === 'ident' && (t.value === 'true' || t.value === 'false')) {
      c.next();
      return t.value === 'true';
    }
    if (t.type === 'ident' && t.value === 'null') {
      c.next();
      return null;
    }
    if (t.type === 'punct' && t.value === '[') {
      c.next();
      const out = [];
      for (;;) {
        if (c.eat('punct', ']')) return out;
        out.push(this.parseValue());
        c.eatSep();
      }
    }
    if (t.type === 'punct' && t.value === '{') {
      c.next();
      const out = {};
      for (;;) {
        if (c.eat('punct', '}')) return out;
        const k = c.peek();
        if (k.type !== 'ident' && k.type !== 'string') throw c.error('PT101', `expected a key, found ${describe(k)}`, k);
        c.next();
        c.expect('punct', ':', '`:`');
        setOwn(out, k.value, this.parseValue());
        c.eatSep();
      }
    }
    throw c.error('PT101', `expected a value, found ${describe(t)}`, t,
      t.type === 'ident' ? 'strings need quotes: "like this"' : undefined);
  }

  // --- body ----------------------------------------------------------------

  /** Parse nodes until the closing `}` (consumed). `offset` is the index of the first node. */
  parseNodes(base, offset) {
    const c = this.c;
    const nodes = [];
    if (base.split('/').length > MAX_DEPTH * 2) throw c.error('PT101', `blocks are nested more than ${MAX_DEPTH} levels deep`);
    for (;;) {
      c.skipDocs();
      if (c.eat('punct', '}')) return nodes;
      if (c.is('eof')) throw c.error('PT101', 'missing `}`');
      nodes.push(...this.parseNode(base, offset + nodes.length));
    }
  }

  parseNode(base, index) {
    const c = this.c;
    const t = c.peek();
    const path = `${base}/${index}`;
    if (t.type === 'text' || t.type === 'string') {
      c.next();
      c.eatSep();
      this.loc(path, t);
      return [{ type: 'text', template: t.value }];
    }
    if (t.type !== 'ident') {
      throw c.error('PT101', `expected text, if, for or technique, found ${describe(t)}`, t);
    }
    switch (t.value) {
      case 'text': {
        c.next();
        const v = c.peek();
        if (v.type !== 'text' && v.type !== 'string') throw c.error('PT101', `expected a text\`...\` block after \`text\`, found ${describe(v)}`, v);
        c.next();
        c.eatSep();
        this.loc(path, t);
        return [{ type: 'text', template: v.value }];
      }
      case 'if': return [this.parseIf(path)];
      case 'for': {
        c.next();
        this.loc(path, t);
        c.expect('punct', '(', '`(` after for');
        const v = c.expect('ident', undefined, 'a loop variable name');
        if (v.value === 'params' || RESERVED_NAMES.includes(v.value)) throw c.error('PT101', `the loop variable cannot be called \`${v.value}\``, v);
        c.expect('ident', 'of', '`of`');
        const of = this.captureExpr();
        c.expect('punct', '{', '`{`');
        const body = this.parseNodes(`${path}/body`, 0);
        c.eatSep();
        return [{ type: 'for', var: v.value, of, body }];
      }
      case 'technique': {
        c.next();
        return this.parseTechniqueBlock(base, index);
      }
      case 'chainOfThought':
      case 'fewShot':
        return [this.parseTechnique(path)];
      case 'code':
      case 'image': {
        c.next();
        this.report(this.d('PT106', `\`${t.value}(...)\` is not supported`, t,
          t.value === 'code' ? 'put the code in a text block inside a fenced ``` block' : 'images are not supported in prompt files'));
        if (c.isPunct('(')) this.skipParens();
        c.eatSep();
        return [];
      }
      default: {
        if (REMOVED_TECHNIQUES.includes(t.value)) {
          c.next();
          this.report(this.removedTechnique(t));
          this.skipBlock();
          return [];
        }
        throw c.error('PT101', `expected text, if, for or technique, found ${describe(t)}`, t,
          'body holds text`...` blocks, if (...) { }, for (x of ...) { } and technique { }');
      }
    }
  }

  removedTechnique(t) {
    const hint = t.value === 'expertPrompting'
      ? 'describe the expert in the context section instead, e.g. role: "You are a master storyteller."'
      : t.value === 'zeroShot'
        ? 'a zero-shot prompt is just a text block; remove the technique'
        : `supported techniques: ${TECHNIQUES.join(', ')}`;
    return this.d('PT105', `technique \`${t.value}\` is not supported`, t, hint);
  }

  parseIf(path) {
    const c = this.c;
    const t = c.expect('ident', 'if');
    this.loc(path, t);
    c.expect('punct', '(', '`(` after if');
    const test = this.captureExpr();
    c.expect('punct', '{', '`{`');
    const then = this.parseNodes(`${path}/then`, 0);
    let els = [];
    if (c.isIdent('else')) {
      c.next();
      if (c.isIdent('if')) els = [this.parseIf(`${path}/else/0`)];
      else {
        c.expect('punct', '{', '`{` or `if` after else');
        els = this.parseNodes(`${path}/else`, 0);
      }
    }
    c.eatSep();
    return { type: 'if', test, then, else: els };
  }

  /** After `(`: capture raw source up to the matching `)` (consumed). */
  captureExpr() {
    const c = this.c;
    let depth = 0;
    const first = c.peek();
    for (;;) {
      const t = c.peek();
      if (t.type === 'eof') throw c.error('PT101', 'missing `)`', first);
      if (t.type === 'punct' && t.value === '(') depth++;
      if (t.type === 'punct' && t.value === ')') {
        if (depth === 0) {
          const expr = this.src.slice(first.start, t.start).trim();
          if (!expr) throw c.error('PT204', 'empty expression', t);
          c.next();
          return expr;
        }
        depth--;
      }
      c.next();
    }
  }

  skipParens() {
    const c = this.c;
    let depth = 0;
    for (;;) {
      const t = c.next();
      if (t.type === 'eof') return;
      if (t.type === 'punct' && t.value === '(') depth++;
      if (t.type === 'punct' && t.value === ')' && --depth === 0) return;
    }
  }

  // --- techniques ----------------------------------------------------------

  parseTechniqueBlock(base, offset) {
    const c = this.c;
    c.expect('punct', '{', '`{` after technique');
    const nodes = [];
    for (;;) {
      c.skipDocs();
      if (c.eat('punct', '}')) break;
      const t = c.peek();
      if (t.type === 'ident' && TECHNIQUES.includes(t.value)) {
        nodes.push(this.parseTechnique(`${base}/${offset + nodes.length}`));
      } else if (t.type === 'ident' && REMOVED_TECHNIQUES.includes(t.value)) {
        c.next();
        this.report(this.removedTechnique(t));
        this.skipBlock();
      } else if (t.type === 'ident') {
        c.next();
        const guess = didYouMean(t.value, TECHNIQUES);
        this.report(this.d('PT105', `unknown technique \`${t.value}\``, t,
          guess ? `did you mean \`${guess}\`?` : `supported techniques: ${TECHNIQUES.join(', ')}`));
        this.skipBlock();
      } else {
        throw c.error('PT101', `expected a technique name, found ${describe(t)}`, t);
      }
    }
    c.eatSep();
    return nodes;
  }

  parseTechnique(path) {
    const c = this.c;
    const t = c.next();
    this.loc(path, t);
    c.expect('punct', '{', `\`{\` after ${t.value}`);
    if (t.value === 'chainOfThought') {
      const node = { type: 'chainOfThought', instruction: null, steps: [] };
      for (;;) {
        if (c.eat('punct', '}')) break;
        const k = c.expect('ident', undefined, '`step` or `instruction`');
        if (k.value === 'step') {
          c.expect('punct', '(', '`(` after step');
          const title = c.expect('string', undefined, 'a step title in quotes');
          c.expect('punct', ')', '`)`');
          c.expect('punct', '{', '`{`');
          const si = node.steps.length;
          this.loc(`${path}/steps/${si}`, k);
          node.steps.push({ title: title.value, body: this.parseNodes(`${path}/steps/${si}/body`, 0) });
        } else if (k.value === 'instruction') {
          c.expect('punct', ':', '`:`');
          this.skipTextKeyword();
          const v = c.peek();
          if (v.type !== 'string' && v.type !== 'text') throw c.error('PT101', `expected a string, found ${describe(v)}`, v);
          c.next();
          node.instruction = v.value;
        } else {
          throw c.error('PT103', `unknown chainOfThought entry \`${k.value}\``, k, 'chainOfThought holds instruction: "..." and step("Title") { ... } entries');
        }
        c.eatSep();
      }
      c.eatSep();
      return node;
    }
    const node = { type: 'fewShot', examples: [] };
    for (;;) {
      if (c.eat('punct', '}')) break;
      const k = c.expect('ident', 'example', '`example { input: ...; output: ...; }`');
      c.expect('punct', '{', '`{`');
      const ex = {};
      for (;;) {
        if (c.eat('punct', '}')) break;
        const f = c.expect('ident', undefined, '`input` or `output`');
        if (f.value !== 'input' && f.value !== 'output') {
          throw c.error('PT103', `unknown example field \`${f.value}\``, f, 'examples have input and output');
        }
        c.expect('punct', ':', '`:`');
        this.skipTextKeyword();
        const v = c.peek();
        if (v.type !== 'string' && v.type !== 'text') throw c.error('PT101', `expected a string or text block, found ${describe(v)}`, v);
        c.next();
        ex[f.value] = v.value;
        c.eatSep();
      }
      if (ex.input == null || ex.output == null) {
        throw c.error('PT101', 'each fewShot example needs both input and output', k);
      }
      node.examples.push({ input: ex.input, output: ex.output });
      c.eatSep();
    }
    c.eatSep();
    return node;
  }
}

function indexOfNext(c) {
  c.skipDocs();
  return c.i;
}

function matchBraces(tokens) {
  const match = new Map();
  const stack = [];
  tokens.forEach((t, i) => {
    if (t.type !== 'punct') return;
    if (t.value === '{') stack.push(i);
    else if (t.value === '}' && stack.length) match.set(stack.pop(), i);
  });
  return match;
}
