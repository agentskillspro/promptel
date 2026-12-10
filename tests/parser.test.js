import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePrompt } from '../src/source/parse-prompt.js';
import { tokenize, dedent } from '../src/source/lexer.js';
import { analyze } from '../src/core.js';

const codes = (r) => r.diagnostics.map((d) => d.code);

test('parses every section into the canonical AST', () => {
  const r = parsePrompt(`prompt Full {
    meta { title: "T"; description: "D"; useWhen: "u"; slug: "full-x"; version: "1"; author: "a"; tags: ["x", "y"]; }
    context { role: "R"; background: text\`B \${params.a}\`; }
    params {
      /// doc for a
      a: string;
      b?: number;
      c: "x" | "y" = "y";
      d: { k: string, j?: integer }[] = [];
      e: boolean = true;
    }
    body {
      text\`one\`;
      if (params.b > 1) { text\`big\`; } else if (params.b) { text\`small\`; } else { text\`none\`; }
      for (item of params.d) { text\`\${item.k}\`; }
      technique { chainOfThought { instruction: "Go:"; step("S1") { text\`s1\`; } } fewShot { example { input: "i"; output: "o"; } } }
    }
    constraints { model: "mock"; maxTokens: 10; temperature: 0.5; topP: 1; stop: "END"; effort: "low"; }
    output { format: "json"; schema: { x: string, y?: number[] }; }
  }`);
  assert.deepEqual(r.diagnostics, []);
  const a = r.ast;
  assert.equal(a.name, 'Full');
  assert.deepEqual(a.meta.tags, ['x', 'y']);
  assert.equal(a.meta.slug, 'full-x');
  assert.deepEqual(a.context.map((c) => c.key), ['role', 'background']);
  assert.equal(a.params[0].description, 'doc for a');
  assert.equal(a.params[0].required, true);
  assert.equal(a.params[1].required, false);
  assert.deepEqual(a.params[2].type, { kind: 'enum', values: ['x', 'y'] });
  assert.equal(a.params[2].default, 'y');
  assert.equal(a.params[3].type.kind, 'array');
  assert.equal(a.params[4].default, true, 'booleans are booleans, not identifiers');
  assert.deepEqual(a.body.map((n) => n.type), ['text', 'if', 'for', 'chainOfThought', 'fewShot']);
  assert.equal(a.body[1].else[0].type, 'if', 'else if nests');
  assert.deepEqual(a.constraints.stop, ['END'], 'a single stop string becomes a list');
  assert.equal(a.output.schema.fields[1].optional, true);
});

test('keywords are contextual: params named like sections are fine', () => {
  const r = parsePrompt('prompt P { params { output: string; meta: string; metadata: string; text: string; } body { text`${params.output}${params.meta}${params.metadata}${params.text}`; } }');
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.ast.params.map((p) => p.name), ['output', 'meta', 'metadata', 'text']);
});

test('comments are ignored and /// documents params and schema fields', () => {
  const r = parsePrompt(`// leading comment
  /* block */ prompt P {
    params {
      /// line one
      /// line two
      x: string; // trailing
    }
    body { text\`\${params.x}\`; }
    output { format: "json"; schema: { /// the answer
      a: string }; }
  }`);
  assert.deepEqual(r.diagnostics, []);
  assert.equal(r.ast.params[0].description, 'line one\nline two');
  assert.equal(r.ast.output.schema.fields[0].description, 'the answer');
});

test('reports several errors in one pass, with positions', () => {
  const r = parsePrompt(`prompt P {
  paramz { x: string; }
  hooks { pre(x) { return x; } }
  body { technique { treeOfThoughts { depth: 2; } } }
  output { channels: ["final"]; }
}`);
  assert.deepEqual(codes(r), ['PT103', 'PT106', 'PT105', 'PT106']);
  assert.equal(r.diagnostics[0].line, 2);
  assert.match(r.diagnostics[0].hint, /did you mean `params`/);
});

test('removed constructs are rejected, not silently dropped', () => {
  for (const [src, code] of [
    ['prompt P { harmony { reasoning: "high"; } }', 'PT106'],
    ['prompt P { body { code("js"`x`); } }', 'PT106'],
    ['prompt P { body { expertPrompting { expertIdentity: "x"; } } }', 'PT105'],
    ['prompt P { body { technique { zeroShot { } } } }', 'PT105'],
    ['prompt P { body { technique { chainOfThougt { } } } }', 'PT105'],
  ]) {
    assert.ok(codes(parsePrompt(src)).includes(code), `${src} -> ${code}`);
  }
});

test('structural errors', () => {
  assert.deepEqual(codes(parsePrompt('hello')), ['PT101']);
  assert.deepEqual(codes(parsePrompt('prompt _x { }')), ['PT109']);
  assert.deepEqual(codes(parsePrompt('prompt P { } prompt Q { }')), ['PT108']);
  assert.deepEqual(codes(parsePrompt('prompt P { body { text`x`; }')), ['PT101']);
  assert.deepEqual(codes(parsePrompt('prompt P { meta { title: "a"; } meta { title: "b"; } }')), ['PT104']);
  assert.deepEqual(codes(parsePrompt('prompt P { params { a: string; a: number; } }')), ['PT104']);
  assert.deepEqual(codes(parsePrompt('prompt P { params { a: strng; } }')), ['PT201']);
  assert.deepEqual(codes(parsePrompt('prompt P { params { a: string | number; } }')), ['PT201']);
  assert.deepEqual(codes(parsePrompt('prompt P { params { a?: string = null; } }')), ['PT202']);
  assert.deepEqual(codes(parsePrompt('prompt P { meta { titel: "x"; } }')), ['PT205']);
  assert.deepEqual(codes(parsePrompt('prompt P { constraints { maxToken: 3; } }')), ['PT205']);
  assert.ok(codes(parsePrompt('prompt P { body { text`never closed }')).includes('PT102'));
  assert.deepEqual(codes(parsePrompt('prompt P { meta { title: "x\n"; } }')).includes('PT102'), true);
});

test('meta.name is accepted as a legacy alias for title, with a warning', () => {
  const r = parsePrompt('prompt P { meta { name: "Old"; version: 1.5; } }');
  assert.deepEqual(codes(r), ['PT802']);
  assert.equal(r.diagnostics[0].severity, 'warning');
  assert.equal(r.ast.meta.title, 'Old');
  assert.equal(r.ast.meta.version, '1.5');
});

test('text blocks are dedented and support escapes', () => {
  assert.equal(dedent('\n    a\n      b\n\n    c\n  '), 'a\n  b\n\nc');
  assert.equal(dedent('first\n      second\n      third'), 'first\nsecond\nthird');
  const { tokens } = tokenize('`a \\` b \\\\ c \\${x}`');
  assert.equal(tokens[0].value, 'a ` b \\ c \\${x}');
  const s = tokenize('"q\\"\\n\\u0041\\$"');
  assert.equal(s.tokens[0].value, 'q"\nA\\$');
});

test('unexpected characters and unterminated comments are reported', () => {
  assert.equal(tokenize('prompt P { @ }').diagnostics[0].code, 'PT101');
  assert.equal(tokenize('/* never').diagnostics[0].code, 'PT102');
});

test('analyze runs semantic checks after parsing', () => {
  const a = analyze('prompt P { params { x: string; y: number; } body { text`${params.z}`; } }');
  const cs = a.diagnostics.map((d) => d.code);
  assert.ok(cs.includes('PT203'));
  assert.ok(cs.includes('PT803'));
  assert.equal(a.ok, false);
});
