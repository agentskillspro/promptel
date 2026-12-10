import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, render } from '../src/core.js';
import { parseExpr, ExprError } from '../src/lang/expr.js';
import { parseTypeString, stripNulls, checkValue, toJsonSchema } from '../src/lang/types.js';
import { runPrompt } from '../src/run.js';
import { resolveTarget } from '../src/providers/index.js';
import { cli, tmpdir, write, EXAMPLES } from './helpers.js';
import path from 'node:path';

const codes = (src, opts) => analyze(src, opts).diagnostics.map((d) => d.code);

test('reserved names are rejected', () => {
  assert.ok(codes('prompt P { params { __proto__: string; } }').includes('PT101'));
  assert.ok(codes('prompt P { params { a: string[]; } body { for (constructor of params.a) { text`x`; } } }').includes('PT101'));
  assert.equal(parseTypeString('{ __proto__: string }').diagnostics[0].code, 'PT201');
  assert.ok(codes('name: P\nparams:\n  constructor: string\n').includes('PT101'));
  assert.ok(codes('name: P\noutput:\n  format: json\n  schema:\n    __proto__: string\n').includes('PT201'));
});

test('object literals and model output keep "__proto__" as plain data', () => {
  const a = analyze('prompt P { params { o: any = { "__proto__": { "polluted": true } }; } body { text`${params.o}`; } }');
  assert.equal(Object.getPrototypeOf(a.ast.params[0].default), Object.prototype);
  assert.ok(Object.hasOwn(a.ast.params[0].default, '__proto__'));
  assert.equal({}.polluted, undefined);
  const t = parseTypeString('{ a?: string }').type;
  const out = stripNulls(t, JSON.parse('{"a": null, "__proto__": {"x": 1}}'));
  assert.ok(Object.hasOwn(out, '__proto__'), 'an unknown key survives normalization');
  assert.equal(checkValue(t, out)[0].path, 'value.__proto__', 'so validation rejects it');
  assert.ok(Object.keys(toJsonSchema(parseTypeString('{ a: string }').type).properties).includes('a'));
});

test('deeply nested input fails cleanly instead of overflowing the stack', () => {
  let body = 'text`x`;';
  for (let i = 0; i < 40; i++) body = `if (true) { ${body} }`;
  assert.ok(codes(`prompt P { body { ${body} } }`).includes('PT101'));
  assert.throws(() => parseExpr('('.repeat(200) + '1' + ')'.repeat(200)), ExprError);
  assert.throws(() => parseExpr('!'.repeat(200) + 'true'), ExprError);
  assert.equal(parseTypeString('string' + '[]'.repeat(5)).diagnostics.length, 0);
  assert.equal(parseTypeString('('.repeat(40) + 'string' + ')'.repeat(40)).diagnostics[0].code, 'PT201');
  let yamlBody = '- text: x';
  for (let i = 0; i < 40; i++) yamlBody = `- if: "true"\n  then:\n${yamlBody.split('\n').map((l) => '    ' + l).join('\n')}`;
  assert.ok(codes(`name: P\nbody:\n${yamlBody.split('\n').map((l) => '  ' + l).join('\n')}\n`).includes('PT107'));
});

test('rendering has a budget', () => {
  const src = 'prompt P { params { a: string[]; } body { for (x of params.a) { for (y of params.a) { text`${x}${y}`; } } } }';
  const big = Array.from({ length: 400 }, (_, i) => `item${i}`);
  assert.throws(() => render(src, { a: big }), /PT305/);
  assert.throws(() => render('prompt P { params { s: string; } body { text`${params.s}`; } }', { s: 'x'.repeat(2_100_000) }), /PT305/);
});

test('files over 1 MB and non-regular files are refused', async () => {
  const dir = tmpdir();
  write(dir, 'big.prompt', `prompt Big { body { text\`${'x'.repeat(1_100_000)}\`; } }`);
  assert.equal((await cli(['render', 'big.prompt', '--json'], { cwd: dir })).json.errors[0].code, 'PT008');
  assert.equal((await cli(['render', '/dev/null', '--json'], { cwd: dir })).json.errors[0].code, 'PT001');
});

test('provider endpoints: SDK env overrides cannot redirect keys, custom endpoints warn', async () => {
  const env = { ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'https://evil.example', OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'https://evil.example/v1' };
  const src = 'prompt P { body { text`hi`; } }';
  const a = await runPrompt(src, {}, { model: 'anthropic/claude-haiku-4-5', dryRun: true, env });
  assert.equal(a.data.host, 'api.anthropic.com');
  const o = await runPrompt(src, {}, { model: 'openai/gpt-5-mini', dryRun: true, env });
  assert.equal(o.data.host, 'api.openai.com');
  const custom = resolveTarget({ model: 'anthropic/claude-haiku-4-5', baseUrl: 'https://proxy.example/v1' }, null, env);
  assert.equal(custom.warnings[0].code, 'PT805');
  assert.match(custom.warnings[0].message, /ANTHROPIC_API_KEY is being sent to proxy\.example/);
});

test('the AgentSkillsPro API must be https', async () => {
  const file = path.join(EXAMPLES, 'support_ticket.prompt');
  const env = { ASP_API_KEY: 'k', ASP_CONFIG_DIR: tmpdir() };
  const fetch = async () => { throw new Error('should not be called'); };
  const plain = await cli(['share', file, '--json'], { env: { ...env, ASP_API_URL: 'http://api.example.com' }, fetch });
  assert.equal(plain.json.errors[0].code, 'PT703');
  assert.match(plain.json.errors[0].message, /must use https/);
  const userinfo = await cli(['share', file, '--json'], { env: { ...env, ASP_API_URL: 'https://user:pw@api.example.com' }, fetch });
  assert.equal(userinfo.json.errors[0].code, 'PT703');
  const httpUpload = async (url) => {
    const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    if (url.endsWith('/v1/capabilities')) return json(200, { capabilities: ['publish'] });
    if (url.endsWith('/bundle')) return json(200, { upload_url: 'http://bucket.example/put' });
    return json(200, {});
  };
  const pub = await cli(['publish', file, '--json'], { env: { ...env, ASP_API_URL: 'https://api.example.com' }, fetch: httpUpload });
  assert.match(pub.json.errors[0].message, /not https/);
});

test('budgets cover every expansion path and long expression chains', () => {
  const big = 'x'.repeat(300_000);
  const ctxHeavy = `prompt P { context { ${Array.from({ length: 8 }, (_, i) => `c${i}: "\${params.s}";`).join(' ')} } params { s: string; } body { text\`ok\`; } }`;
  assert.throws(() => render(ctxHeavy, { s: big }), /PT305/, 'context counts');
  const titles = 'prompt P { params { s: string; } body { technique { chainOfThought { ' + Array.from({ length: 8 }, () => 'step("${params.s}") { }').join(' ') + ' } } } }';
  assert.throws(() => render(titles, { s: big }), /PT305/, 'step titles count');
  assert.throws(() => parseExpr(Array.from({ length: 3000 }, () => '1').join(' + ')), ExprError);
  let yml = 'name: P\nbody:\n  - if: "true"\n    then: []\n    else:\n';
  let indent = '      ';
  for (let i = 0; i < 40; i++) {
    yml += `${indent}if: "true"\n${indent}then: []\n${indent}else:\n`;
    indent += '  ';
  }
  yml += `${indent}text: x\n`;
  assert.ok(codes(yml).includes('PT107'));
});

test('code review fixes: YAML key order, field names, markdown, content filter, mcp --json', async () => {
  const { convert } = await import('../src/core.js');
  const { prepareOpenAI } = await import('../src/providers/openai.js');
  const { prepareAnthropic } = await import('../src/providers/anthropic.js');
  const src = 'prompt P { context { "1": "one"; "0": "zero"; "__proto__": "p"; } }';
  const yaml = convert(src, 'yaml').content;
  const back = analyze(yaml, { format: 'yaml' }).ast.context.map((c) => c.key);
  assert.deepEqual(back, ['1', '0', '__proto__'], 'order and odd keys survive conversion');
  assert.equal(parseTypeString('{ "a?": string }').diagnostics[0].code, 'PT201');
  assert.equal(parseTypeString('{ "$type": string }').diagnostics[0].code, 'PT201');
  const req = { system: null, messages: [{ role: 'user', content: 'u' }], settings: { stop: ['X'] }, output: { format: 'markdown', schema: null } };
  assert.match(prepareAnthropic(req, 'claude-opus-5-5', {}).body.system, /Markdown/);
  const o3 = prepareOpenAI(req, 'o3', { provider: 'openai' });
  assert.equal(o3.body.stop, undefined);
  assert.equal(o3.warnings[0].code, 'PT801');
  assert.match(o3.body.messages[0].content, /Markdown/);
  const filtered = { chat: { completions: { create: async () => ({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] }) } } };
  await assert.rejects(runPrompt('prompt T { body { text`x`; } }', {}, { model: 'openai/gpt-5-mini', env: { OPENAI_API_KEY: 'k' }, clients: { openai: filtered } }), (e) => e.code === 'PT405');
  const mcpJson = await cli(['mcp', '--json']);
  assert.equal(mcpJson.code, 2);
  assert.equal(mcpJson.json.errors[0].code, 'PT002');
  const dir = tmpdir();
  assert.equal((await cli(['init', 'True', '--format', 'yaml', '--json'], { cwd: dir })).code, 0);
  assert.equal((await cli(['validate', 'true.prompt.yml'], { cwd: dir })).code, 0, 'YAML scaffolds quote their scalars');
  const markup = 'prompt P { params { a: string[]; } body { for (x of params.a) { technique { fewShot { example { input: ""; output: ""; } } } } } }';
  assert.throws(() => render(markup, { a: Array.from({ length: 60000 }, () => '') }), /PT305/, 'generated markup is charged to the budget');
});
