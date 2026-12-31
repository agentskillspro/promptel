import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as fcBase from 'fast-check';

// Plain objects (fast-check defaults to null-prototype records, which strict deepEqual rejects).
const fc = { ...fcBase, record: (model, opts = {}) => fcBase.record(model, { noNullPrototype: true, ...opts }) };
import { parsePrompt } from '../src/source/parse-prompt.js';
import { parseYamlPrompt } from '../src/source/parse-yaml.js';
import { printPrompt } from '../src/source/print-prompt.js';
import { printYaml } from '../src/source/print-yaml.js';
import { parseSource } from '../src/source/index.js';
import { emptyAst } from '../src/ast.js';
import { EXAMPLES } from './helpers.js';

function roundtrip(ast) {
  const dsl = printPrompt(ast);
  const a1 = parsePrompt(dsl);
  assert.deepEqual(a1.diagnostics.filter((d) => d.severity === 'error'), [], dsl);
  assert.deepEqual(a1.ast, ast, `DSL round trip\n${dsl}`);
  const yml = printYaml(ast);
  const a2 = parseYamlPrompt(yml);
  assert.deepEqual(a2.diagnostics.filter((d) => d.severity === 'error'), [], yml);
  assert.deepEqual(a2.ast, ast, `YAML round trip\n${yml}`);
  assert.equal(printPrompt(a1.ast), dsl, 'DSL printing is idempotent');
  assert.equal(printYaml(a2.ast), yml, 'YAML printing is idempotent');
}

test('every example round-trips through both formats', () => {
  const files = fs.readdirSync(EXAMPLES).filter((f) => /\.prompt(\.ya?ml)?$/.test(f));
  assert.ok(files.length >= 6);
  for (const f of files) {
    const r = parseSource(fs.readFileSync(path.join(EXAMPLES, f), 'utf8'), { file: f });
    assert.deepEqual(r.diagnostics, [], f);
    roundtrip(r.ast);
  }
});

test('the YAML example equals its .prompt twin', () => {
  const a = parseSource(fs.readFileSync(path.join(EXAMPLES, 'math_solver.prompt'), 'utf8'), { file: 'math_solver.prompt' });
  const b = parseSource(fs.readFileSync(path.join(EXAMPLES, 'math_solver.prompt.yml'), 'utf8'), { file: 'math_solver.prompt.yml' });
  assert.deepEqual(a.ast, b.ast);
});

// --- property-based -----------------------------------------------------------------

const ident = fc.stringMatching(/^[a-z][a-zA-Z0-9_]{0,8}$/).filter((s) => !['params', 'true', 'false', 'null', 'undefined'].includes(s));
// Template text: arbitrary unicode including backticks, backslashes, quotes and newlines,
// but no "${" (that would be an interpolation) and no lone surrogates.
const textChars = fc.oneof(
  fc.constantFrom('`', '\\', '"', "'", '\n', ' ', '\t', '{', '}', '$', 'é', '世', '/', '*', ':', '#', '-', '|'),
  fc.string({ unit: 'grapheme-ascii', maxLength: 3 }),
);
const plainText = fc.array(textChars, { maxLength: 12 }).map((a) => a.join('').replace(/\$\{/g, '$ {').replace(/\\(?=\$\{)/g, ''));
const template = fc.tuple(plainText, fc.option(ident), plainText).map(([a, p, b]) => {
  const t = p ? `${a}\${params.${p}}${b}` : a + b;
  // A backslash right before "${" would escape it; keep generated templates unambiguous.
  return t.replace(/\\+(?=\$\{)/g, '');
});
const docText = fc.option(fc.stringMatching(/^[A-Za-z][A-Za-z ,.]{0,20}[A-Za-z.]$/), { nil: null });

const typeArb = fc.letrec((tie) => ({
  type: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.constantFrom({ kind: 'string' }, { kind: 'number' }, { kind: 'integer' }, { kind: 'boolean' }, { kind: 'any' }),
    fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9 -]{0,6}$/), { minLength: 1, maxLength: 3 }).map((values) => ({ kind: 'enum', values })),
    tie('type').map((items) => ({ kind: 'array', items })),
    fc.uniqueArray(fc.record({ name: ident, optional: fc.boolean(), type: tie('type'), description: docText }), { maxLength: 3, selector: (f) => f.name })
      .map((fields) => ({ kind: 'object', fields })),
  ),
})).type;

const nodeArb = fc.letrec((tie) => ({
  node: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    template.map((t) => ({ type: 'text', template: t })),
    fc.record({ test: fc.constantFrom('params.a', 'params.a == "x"', '!params.a || params.a.length > 2'), then: fc.array(tie('node'), { maxLength: 2 }), else: fc.array(tie('node'), { maxLength: 2 }) })
      .map((r) => ({ type: 'if', ...r })),
    fc.record({ var: fc.constantFrom('item', 'x'), of: fc.constant('params.a'), body: fc.array(tie('node'), { maxLength: 2 }) }).map((r) => ({ type: 'for', ...r })),
    fc.record({
      instruction: fc.option(template, { nil: null }),
      steps: fc.array(fc.record({ title: fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,10}$/), body: fc.array(tie('node'), { maxLength: 2 }) }), { maxLength: 2 }),
    }).map((r) => ({ type: 'chainOfThought', ...r })),
    fc.array(fc.record({ input: template, output: template }), { maxLength: 2 }).map((examples) => ({ type: 'fewShot', examples })),
  ),
})).node;

const astArb = fc.record({
  name: fc.stringMatching(/^[A-Z][A-Za-z0-9_]{0,10}$/),
  title: fc.option(plainText, { nil: null }),
  tags: fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { maxLength: 2 }),
  context: fc.uniqueArray(fc.record({ key: ident, template }), { maxLength: 2, selector: (c) => c.key }),
  params: fc.uniqueArray(fc.record({ name: ident, type: typeArb, required: fc.boolean(), description: docText }), { maxLength: 3, selector: (p) => p.name }),
  body: fc.array(nodeArb, { maxLength: 4 }),
  maxTokens: fc.option(fc.integer({ min: 1, max: 100000 }), { nil: null }),
  temperature: fc.option(fc.double({ min: 0, max: 2, noNaN: true }), { nil: null }),
  stop: fc.array(fc.stringMatching(/^[A-Z]{1,4}$/), { maxLength: 2 }),
  schema: fc.option(fc.uniqueArray(fc.record({ name: ident, optional: fc.boolean(), type: typeArb, description: docText }), { maxLength: 3, selector: (f) => f.name }), { nil: null }),
}).map((r) => {
  const ast = emptyAst(r.name);
  ast.meta.title = r.title;
  ast.meta.tags = r.tags;
  ast.context = r.context;
  ast.params = r.params.map((p) => ({ ...p, default: null }));
  ast.body = r.body;
  ast.constraints.maxTokens = r.maxTokens;
  ast.constraints.temperature = r.temperature;
  ast.constraints.stop = r.stop;
  if (r.schema) ast.output = { format: 'json', schema: { kind: 'object', fields: r.schema } };
  return ast;
});

test('arbitrary ASTs round-trip through both printers and parsers', () => {
  fc.assert(fc.property(astArb, (ast) => {
    roundtrip(ast);
  }), { numRuns: Number(process.env.ROUNDTRIP_RUNS || 300) });
});
