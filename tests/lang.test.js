import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseExpr, evaluate, parseTemplate, renderTemplate, toText, checkReferences, ExprError } from '../src/lang/expr.js';
import { parseTypeString, toJsonSchema, toStrictJsonSchema, checkValue, coerceFromString, exampleValue, stripNulls, printType } from '../src/lang/types.js';
import { analyze, render } from '../src/core.js';
import { resolveParams, renderSymbolic, readableExpr } from '../src/lang/render.js';

const ev = (src, params = {}, extra = {}) => evaluate(parseExpr(src), { params, ...extra });

test('expression operators and precedence', () => {
  assert.equal(ev('1 + 2 > 2 && !false'), true);
  assert.equal(ev('params.a == "x" ? "yes" : "no"', { a: 'x' }), 'yes');
  assert.equal(ev('params.n - 1', { n: 5 }), 4);
  assert.equal(ev('-params.n', { n: 5 }), -5);
  assert.equal(ev('params.s + "!"', { s: 'hi' }), 'hi!');
  assert.equal(ev('params.xs.length', { xs: [1, 2] }), 2);
  assert.equal(ev('params.xs[1]', { xs: [1, 2] }), 2);
  assert.equal(ev('params.o.k', { o: { k: 'v' } }), 'v');
  assert.equal(ev('params.missing == null'), true, 'an unset param equals null');
  assert.equal(ev('params.a || "default"'), 'default');
  assert.equal(ev('"b" > "a" && 3 >= 3 && 2 <= 1 == false && 1 != 2'), true);
  assert.equal(ev('1 < "2"'), false, 'mixed comparisons are false, not coerced');
  assert.equal(ev('item.name', {}, { item: { name: 'x' } }), 'x');
  assert.equal(ev("'single' + (1 + 1)"), 'single2');
});

test('expressions cannot reach prototypes or call functions', () => {
  assert.equal(ev('params.__proto__', { a: 1 }), undefined);
  assert.equal(ev('params.a.constructor', { a: 'x' }), undefined);
  assert.equal(ev('params["constructor"]', { a: 1 }), undefined);
  assert.equal(ev('params.toString'), undefined, 'inherited properties are invisible');
  assert.throws(() => parseExpr('params.a()'), ExprError);
  assert.throws(() => parseExpr('process.exit(1)'), ExprError);
  assert.throws(() => parseExpr('a = 1'), ExprError);
  assert.throws(() => parseExpr('1 +'), ExprError);
  assert.throws(() => parseExpr('(1'), ExprError);
  assert.throws(() => parseExpr('a.'), ExprError);
  assert.throws(() => parseExpr('`x`'), ExprError);
  assert.throws(() => parseExpr('@'), ExprError);
  const src = readFileSync(new URL('../src/lang/expr.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\beval\s*\(|new Function/);
});

test('reference checks suggest the right name', () => {
  const p = checkReferences(parseExpr('params.tiket'), [], ['ticket']);
  assert.equal(p[0].code, 'PT203');
  assert.match(p[0].hint, /params\.ticket/);
  assert.equal(checkReferences(parseExpr('itme'), ['item'], [])[0].hint, 'did you mean `item`?');
  assert.equal(checkReferences(parseExpr('params'), [], ['a'])[0].code, 'PT204');
  assert.equal(checkReferences(parseExpr('params[x]'), ['x'], ['a'])[0].code, 'PT204');
  assert.deepEqual(checkReferences(parseExpr('params.a.b[0] + item'), ['item'], ['a']), []);
});

test('templates: interpolation, escapes and value formatting', () => {
  const t = (s, params) => renderTemplate(parseTemplate(s), { params });
  assert.equal(t('Hi ${params.n}!', { n: 'Ada' }), 'Hi Ada!');
  assert.equal(t('lit \\${params.n} and \\\\${params.n}', { n: 'x' }), 'lit ${params.n} and \\x');
  assert.equal(t('${params.xs}', { xs: ['a', { b: 1 }] }), 'a, {"b":1}');
  assert.equal(t('[${params.none}]', {}), '[]');
  assert.equal(t('${ "}" + params.a }', { a: 'x' }), '}x');
  assert.equal(toText(true), 'true');
  assert.equal(toText({ a: 1 }), '{"a":1}');
  assert.throws(() => parseTemplate('${unclosed'), ExprError);
  assert.throws(() => parseTemplate('${}'), ExprError);
  assert.throws(() => parseTemplate('${a b}'), ExprError);
});

test('types: parse, print, JSON Schema, checks', () => {
  const ty = (s) => parseTypeString(s).type;
  assert.equal(printType(ty('("a" | "b")[]')), '("a" | "b")[]');
  assert.equal(printType(ty('{ a: string, "b-c"?: number[] }')), '{ a: string, "b-c"?: number[] }');
  assert.deepEqual(parseTypeString('strng').diagnostics[0].hint, 'did you mean `string`?');
  assert.equal(parseTypeString('string extra').diagnostics[0].code, 'PT201');
  assert.equal(parseTypeString('"a" | number').diagnostics[0].code, 'PT201');
  assert.equal(parseTypeString('`x`').diagnostics[0].code, 'PT201');
  const obj = ty('{ a: string, b?: integer, c: ("x" | "y")[], d: any, e: boolean, f: number }');
  assert.deepEqual(toJsonSchema(obj).required, ['a', 'c', 'd', 'e', 'f']);
  const strict = toStrictJsonSchema(obj);
  assert.deepEqual(strict.required, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(strict.properties.b.type, ['integer', 'null']);
  assert.deepEqual(stripNulls(obj, { a: 'x', b: null, c: [], d: 1, e: true, f: 1 }), { a: 'x', c: [], d: 1, e: true, f: 1 });
  assert.deepEqual(checkValue(obj, { a: 'x', c: ['x'], d: null, e: false, f: 1.5 }), []);
  const errs = checkValue(obj, { a: 1, b: 1.5, c: ['z'], e: 'no', f: Infinity, extra: 1 }, 'out');
  assert.deepEqual(errs.map((e) => e.path).sort(), ['out.a', 'out.b', 'out.c[0]', 'out.d', 'out.e', 'out.extra', 'out.f'].sort());
  assert.equal(checkValue(ty('string[]'), 'x')[0].message, 'value should be a list, got the string "x"');
  assert.deepEqual(exampleValue(obj), { a: 'mock a', c: ['x'], d: null, e: false, f: 0 });
  const nullableEnum = toStrictJsonSchema(ty('{ p?: "x" | "y", q?: { r: string } }'));
  assert.deepEqual(nullableEnum.properties.p.enum, ['x', 'y', null]);
  assert.deepEqual(nullableEnum.properties.q.type, ['object', 'null']);
  assert.ok(toStrictJsonSchema(ty('{ a?: any }')).properties.a.anyOf);
});

test('--set coercion follows the declared type', () => {
  const ty = (s) => parseTypeString(s).type;
  assert.deepEqual(coerceFromString(ty('number'), '3.5'), { value: 3.5 });
  assert.ok(coerceFromString(ty('number'), 'x').error);
  assert.ok(coerceFromString(ty('number'), '').error);
  assert.deepEqual(coerceFromString(ty('integer'), '4'), { value: 4 });
  assert.ok(coerceFromString(ty('integer'), '4.5').error);
  assert.deepEqual(coerceFromString(ty('boolean'), 'yes'), { value: true });
  assert.deepEqual(coerceFromString(ty('boolean'), '0'), { value: false });
  assert.ok(coerceFromString(ty('boolean'), 'maybe').error);
  assert.deepEqual(coerceFromString(ty('integer[]'), '1, 2'), { value: [1, 2] });
  assert.deepEqual(coerceFromString(ty('string[]'), '["a,b"]'), { value: ['a,b'] });
  assert.deepEqual(coerceFromString(ty('string[]'), ''), { value: [] });
  assert.ok(coerceFromString(ty('integer[]'), '1,x').error);
  assert.deepEqual(coerceFromString(ty('{ a: number }'), '{"a":1}'), { value: { a: 1 } });
  assert.ok(coerceFromString(ty('{ a: number }'), 'nope').error);
  assert.deepEqual(coerceFromString(ty('any'), 'plain'), { value: 'plain' });
  assert.deepEqual(coerceFromString(ty('any'), '[1]'), { value: [1] });
});

test('semantic validation', () => {
  const codes = (src) => analyze(src).diagnostics.map((d) => d.code);
  assert.deepEqual(codes('prompt P { params { a: string[]; } body { for (x of params.a) { text`${x}`; } } }'), []);
  assert.deepEqual(codes('prompt P { params { a: string; } body { for (x of params.a) { text`${x}`; } } }'), ['PT209']);
  assert.deepEqual(codes('prompt P { params { a: { b: string[] }; } body { for (x of params.a.b) { text`${x}`; } } }'), []);
  assert.deepEqual(codes('prompt P { params { a: string; } body { if (params.a ==) { text`x`; } } }'), ['PT803', 'PT204'], 'sorted by position');
  assert.deepEqual(codes('prompt P { body { text`${y}`; } }'), ['PT203']);
  assert.deepEqual(codes('prompt P { constraints { maxTokens: 0; temperature: 3; topP: 2; effort: "huge"; model: 1; stop: [1]; } }').sort(), ['PT205', 'PT205', 'PT206', 'PT206', 'PT206', 'PT206']);
  assert.deepEqual(codes('prompt P { output { format: "text"; schema: { a: string }; } }'), ['PT207']);
  assert.deepEqual(codes('prompt P { output { format: "json"; schema: string; } }'), ['PT207']);
  assert.deepEqual(codes('prompt P { meta { title: 3; tags: "x"; } }'), ['PT205', 'PT205']);
  assert.deepEqual(codes('prompt P { params { n: integer = 1.5; } body { text`${params.n}`; } }'), ['PT202']);
  assert.deepEqual(codes('prompt P { context { r: "${params.x}"; } }'), ['PT203']);
  assert.deepEqual(codes('prompt P { body { technique { chainOfThought { instruction: "${bad"; step("${params.q}") { } } fewShot { example { input: "${z}"; output: "o"; } } } } }'), ['PT204', 'PT203', 'PT203']);
});

test('params: defaults, required, unknown, wrong type', () => {
  const a = analyze('prompt P { params { a: string; b: number = 2; c?: boolean; } body { text`${params.a}${params.b}${params.c}`; } }').ast;
  assert.deepEqual(resolveParams(a, { a: 'x' }).values, { a: 'x', b: 2 });
  const codes = (input) => resolveParams(a, input).diagnostics.map((d) => d.code);
  assert.deepEqual(codes({}), ['PT301']);
  assert.deepEqual(codes({ a: 'x', bb: 1 }), ['PT303']);
  assert.deepEqual(codes({ a: 1 }), ['PT302']);
  assert.deepEqual(codes({ a: 'x', c: null }), [], 'null means not given');
  assert.match(resolveParams(a, { a: 'x', bb: 1 }).diagnostics[0].hint, /did you mean `b`/);
});

test('render: system from context, user text from body, settings and output', () => {
  const src = `prompt P {
    context { role: "You are \${params.who}."; empty: ""; }
    params { who: string = "a bot"; items: string[] = []; mode: "a" | "b" = "a"; }
    body {
      text\`
        Intro
      \`;
      if (params.mode == "b") { text\`B mode\`; } else if (params.items.length > 0) { text\`has items\`; } else { text\`plain\`; }
      for (i of params.items) { text\`- \${i}\`; }
      technique {
        chainOfThought { step("First") { text\`one\`; } step("Empty") { } }
        fewShot { example { input: "q"; output: "a"; } }
      }
    }
    constraints { maxTokens: 50; stop: ["X"]; }
    output { format: "json"; schema: { r: string }; }
  }`;
  const r = render(src, { items: ['x', 'y'] });
  assert.equal(r.request.system, 'You are a bot.');
  assert.equal(r.text, 'Intro\n\nhas items\n\n- x\n- y\n\nWork through these steps in order:\n\nStep 1: First\none\n\nStep 2: Empty\n\n<examples>\n<example>\n<input>\nq\n</input>\n<output>\na\n</output>\n</example>\n</examples>');
  assert.deepEqual(r.request.settings, { maxTokens: 50, stop: ['X'] });
  assert.equal(r.request.output.schema.type, 'object');
  assert.equal(render(src, { mode: 'b' }).text.split('\n\n')[1], 'B mode');
  assert.throws(() => render(src, { items: 'nope' }), /PT302/);
  const noSys = render('prompt Q { body { text`x`; } }');
  assert.equal(noSys.request.system, null);
  assert.throws(() => render('prompt Q { params { a: any; } body { for (x of params.a) { text`${x}`; } } }', { a: 3 }), /PT304/);
  assert.equal(render('prompt Q { params { a?: string[]; } body { for (x of params.a) { text`${x}`; } text`end`; } }').text, 'end');
});

test('symbolic render for skills uses {placeholders}', () => {
  const a = analyze(`prompt P {
    params { a?: string; b: string[]; }
    body {
      text\`Use \${params.a} and \${params.b.length}\`;
      if (params.a) { text\`has a\`; } else { text\`no a\`; }
      if (!params.a) { text\`neg\`; }
      if (params.b.length > 1) { text\`many\`; }
      for (x of params.b) { text\`- \${x}\`; }
      technique { chainOfThought { instruction: "Go \${params.a}"; step("S") { text\`body\nline2\`; } step("E") { } } fewShot { example { input: "\${params.a}"; output: "o"; } } }
    }
  }`).ast;
  const out = renderSymbolic(a.body).join('\n\n');
  assert.match(out, /Use \{a\} and \{b\.length\}/);
  assert.match(out, /- \*\*If `a` is provided:\*\*\n {2}has a\n- \*\*Otherwise:\*\*\n {2}no a/);
  assert.match(out, /If `a` is not provided/);
  assert.match(out, /If `b.length > 1`/);
  assert.match(out, /For each `x` in `b`/);
  assert.match(out, /Go \{a\}/);
  assert.match(out, /1\. \*\*S\*\*\n {3}body\n {3}line2\n2\. \*\*E\*\*/);
  assert.match(out, /<input>\n\{a\}\n<\/input>/);
  assert.equal(readableExpr('params.x + params.y'), 'x + y');
});
