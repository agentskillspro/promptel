import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYamlPrompt } from '../src/source/parse-yaml.js';
import { parsePrompt } from '../src/source/parse-prompt.js';
import { detectFormat, parseSource } from '../src/source/index.js';

const codes = (r) => r.diagnostics.map((d) => d.code);

test('YAML and .prompt produce the same AST', () => {
  const dsl = parsePrompt(`prompt T {
    meta { description: "d"; useWhen: "u"; }
    context { role: "r"; }
    params { a: string; b?: "x" | "y"; c: integer = 2; d: { k: string }[] = []; }
    body {
      text\`hi \${params.a}\`;
      if (params.b) { text\`b\`; } else { text\`no b\`; }
      for (x of params.d) { text\`\${x.k}\`; }
      technique { chainOfThought { step("One") { text\`1\`; } } fewShot { example { input: "i"; output: "o"; } } }
    }
    output { format: "json"; schema: { r: string, s?: { t: number }[] }; }
  }`);
  const yml = parseYamlPrompt(`name: T
meta: { description: d, useWhen: u }
context: { role: r }
params:
  a: string
  b?: '"x" | "y"'
  c: { type: integer, default: 2 }
  d: { type: [ { k: string } ], default: [] }
body:
  - text: hi \${params.a}
  - if: params.b
    then: [ { text: b } ]
    else: [ { text: no b } ]
  - for: x
    of: params.d
    do: [ { text: "\${x.k}" } ]
  - chainOfThought: { steps: [ { title: One, body: [ { text: "1" } ] } ] }
  - fewShot: { examples: [ { input: i, output: o } ] }
output:
  format: json
  schema:
    r: string
    s?: [ { t: number } ]
`);
  assert.deepEqual(dsl.diagnostics, []);
  assert.deepEqual(yml.diagnostics, []);
  assert.deepEqual(yml.ast, dsl.ast);
});

test('0.3 YAML shapes load with PT802 warnings', () => {
  const r = parseYamlPrompt(`name: Old
meta: { name: Old title }
params:
  problem: { type: string, required: true }
  steps: { type: number, required: false }
body:
  text: Solve \${params.problem}
  technique:
    chainOfThought:
      steps:
        - name: First
          text: do it
`);
  assert.ok(codes(r).every((c) => c === 'PT802'), codes(r).join());
  assert.equal(r.ast.meta.title, 'Old title');
  assert.equal(r.ast.params[1].required, false);
  assert.deepEqual(r.ast.body.map((n) => n.type), ['text', 'chainOfThought']);
  assert.equal(r.ast.body[1].steps[0].title, 'First');
});

test('YAML errors carry positions', () => {
  const r = parseYamlPrompt('name: P\nparamz: {}\nhooks: {}\nbody:\n  - technique: { reAct: {} }\n');
  assert.deepEqual(codes(r), ['PT103', 'PT106', 'PT105']);
  assert.equal(r.diagnostics[0].line, 2);
  assert.deepEqual(codes(parseYamlPrompt('name: P\nbody: [ {bogus: 1} ]')), ['PT103']);
  assert.deepEqual(codes(parseYamlPrompt('name: [')), ['PT107']);
  assert.deepEqual(codes(parseYamlPrompt('meta: {}')), ['PT109']);
  assert.deepEqual(codes(parseYamlPrompt('name: P\nparams:\n  a: { type: string, default: x, required: true }')), ['PT208']);
  assert.deepEqual(codes(parseYamlPrompt('name: P\nparams:\n  a: strin')), ['PT201']);
  assert.deepEqual(codes(parseYamlPrompt('name: P\nbody: 3')), ['PT107']);
});

test('enum shorthand and $type/$description fields', () => {
  const r = parseYamlPrompt(`name: P
params:
  level: { enum: [low, high], default: low }
output:
  format: json
  schema:
    a: { $type: string, $description: the a }
`);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.ast.params[0].type, { kind: 'enum', values: ['low', 'high'] });
  assert.equal(r.ast.output.schema.fields[0].description, 'the a');
});

test('format detection: extension, then DSL head, then YAML mapping', () => {
  assert.equal(detectFormat('anything', 'x.prompt'), 'prompt');
  assert.equal(detectFormat('anything', 'x.prompt.yml'), 'yaml');
  assert.equal(detectFormat('// c\nprompt X { }'), 'prompt', 'a .prompt file is not mistaken for YAML');
  assert.equal(detectFormat('name: X\nbody: []'), 'yaml');
  assert.equal(detectFormat('just some text'), null);
  assert.equal(parseSource('just text').diagnostics[0].code, 'PT004');
});
