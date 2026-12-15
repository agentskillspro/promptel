import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import Ajv2020 from 'ajv/dist/2020.js';
import { cli, tmpdir, write, MINIMAL, ROOT, EXAMPLES } from './helpers.js';
import { ENVELOPE_SCHEMA, AST_SCHEMA } from '../src/schemas.js';
import { VERSION } from '../src/version.js';

const ajv = new Ajv2020({ strict: false });
const validEnvelope = ajv.compile(ENVELOPE_SCHEMA);
const validAst = ajv.compile(AST_SCHEMA);

function envelopeOk(r) {
  assert.ok(validEnvelope(r.json), JSON.stringify(validEnvelope.errors));
  assert.equal(r.json.ok, r.json.errors.length === 0);
  return r.json;
}

const COMMANDS = ['validate', 'render', 'run', 'convert', 'compile', 'init', 'setup', 'mcp', 'login', 'whoami', 'logout', 'share', 'shares', 'publish', 'guide', 'explain', 'schema', 'doctor'];

test('every subcommand documents examples in --help', async () => {
  for (const c of COMMANDS) {
    const r = await cli([c, '--help']);
    assert.equal(r.code, 0, c);
    assert.match(r.stdout, /Examples:\n\s+\$ promptel/, c);
  }
  const top = await cli(['--help']);
  assert.match(top.stdout, /Workflow:/);
  assert.match(top.stdout, /promptel guide/);
  const none = await cli([]);
  assert.match(none.stdout, /Workflow:/);
  const noneJson = envelopeOk(await cli(['--json']));
  assert.ok(noneJson.data.commands.some((c) => c.name === 'compile'));
  assert.equal((await cli(['--version'])).stdout.trim(), VERSION);
  assert.equal(envelopeOk(await cli(['validate', '--help', '--json'])).data.help.includes('Examples'), true);
});

test('usage errors are PT002 envelopes with exit code 2', async () => {
  for (const argv of [['validate', '--bogus', '--json'], ['render', '--json'], ['nosuch', '--json'], ['convert', 'x', '--to', 'xml', '--json']]) {
    const r = await cli(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(envelopeOk(r).errors[0].code, 'PT002');
  }
  const text = await cli(['validate', '--bogus']);
  assert.equal(text.code, 2);
  assert.match(text.stderr, /PT002/);
});

test('0.3 invocations get the exact replacement command', async () => {
  const r = await cli(['-f', 'x.prompt', '-p', 'claude', '--params', '{"a":1}', '-k', 'secret', '--json']);
  assert.equal(r.code, 2);
  const e = envelopeOk(r).errors[0];
  assert.equal(e.code, 'PT002');
  assert.match(e.hint, /promptel run x\.prompt --provider anthropic --params '\{"a":1\}'/);
  assert.match(e.hint, /ANTHROPIC_API_KEY/);
  assert.doesNotMatch(r.stdout, /secret/);
  const conv = envelopeOk(await cli(['--convert', 'yml', '-f', 'a.prompt', '--json']));
  assert.match(conv.errors[0].hint, /promptel convert a\.prompt --to yaml/);
  const key = envelopeOk(await cli(['run', 'a.prompt', '-k', 'x', '--json']));
  assert.match(key.errors[0].message, /api-key was removed/);
  assert.equal((await cli(['run', 'a.prompt', '--api-key=x'])).code, 2);
});

test('validate: files, directories, exit codes, github format, strict', async () => {
  const ok = envelopeOk(await cli(['validate', EXAMPLES, '--json']));
  assert.equal(ok.data.summary.files, 7);
  assert.equal(ok.data.summary.ok, 7);
  const dir = tmpdir();
  write(dir, 'good.prompt', MINIMAL);
  write(dir, 'bad.prompt', 'prompt Bad { body { text`${params.nope}`; } }');
  write(dir, 'warn.prompt.yml', 'name: W\nparams:\n  unused: string\n');
  write(dir, 'node_modules/skip.prompt', 'garbage');
  write(dir, '.hidden/skip.prompt', 'garbage');
  write(dir, '.github/workflows/ci.yml', 'name: ci\non: push\n');
  const r = await cli(['validate', '--json'], { cwd: dir });
  assert.equal(r.code, 1);
  const env = envelopeOk(r);
  assert.deepEqual(env.data.files.map((f) => f.file), ['bad.prompt', 'good.prompt', 'warn.prompt.yml']);
  assert.equal(env.errors[0].file, 'bad.prompt');
  assert.equal(env.next[0], 'promptel explain PT203');
  const gh = await cli(['validate', '--format', 'github'], { cwd: dir });
  assert.match(gh.stdout, /::error file=bad\.prompt,line=1,col=\d+,title=PT203::/);
  assert.match(gh.stdout, /::warning file=warn\.prompt\.yml/);
  const one = await cli(['validate', 'warn.prompt.yml'], { cwd: dir });
  assert.equal(one.code, 0);
  assert.match(one.stderr, /warning PT803/);
  const strict = await cli(['validate', 'warn.prompt.yml', '--strict', '--json'], { cwd: dir });
  assert.equal(strict.code, 1);
  assert.equal(envelopeOk(strict).ok, false, 'strict failures are errors in the envelope too');
  assert.equal(strict.json.data.files[0].ok, false);
  assert.equal(strict.json.errors[0].code, 'PT803');
  const both = await cli(['validate', '--format', 'github', '--json'], { cwd: dir });
  assert.equal(envelopeOk(both).command, 'validate', '--json wins over --format github');
  assert.equal(envelopeOk(await cli(['--json', 'validate', 'good.prompt'], { cwd: dir })).ok, true, '--json before the command works');
  const empty = await cli(['validate', '--json'], { cwd: tmpdir() });
  assert.equal(empty.code, 2);
  assert.equal(envelopeOk(empty).errors[0].code, 'PT001');
  const missing = await cli(['validate', 'nope', '--json'], { cwd: dir });
  assert.equal(missing.code, 2);
  const single = envelopeOk(await cli(['validate', 'good.prompt', '--json'], { cwd: dir }));
  assert.equal(single.next[0], "promptel render good.prompt --set name='example name' --json");
  assert.match((await cli(['validate', 'good.prompt'], { cwd: dir })).stdout, /1\/1 valid/);
  const quiet = await cli(['validate', 'warn.prompt.yml', '-q'], { cwd: dir });
  assert.equal(quiet.stderr, '');
  assert.equal(quiet.stdout, '', '--quiet prints nothing on success');
});

test('render: params from --set, --params, @file, stdin, --stdin-param', async () => {
  const dir = tmpdir();
  write(dir, 'p.prompt', 'prompt P { context { r: "sys"; } params { a: string; n: integer = 1; tags?: string[]; } body { text`${params.a}/${params.n}/${params.tags}`; } constraints { maxTokens: 9; } output { format: "json"; schema: { x: string }; } }');
  write(dir, 'params.json', '{"a": "file"}');
  const r = envelopeOk(await cli(['render', 'p.prompt', '--set', 'a=hi', '--set', 'n=3', '--set', 'tags=x,y', '--json'], { cwd: dir }));
  assert.equal(r.data.text, 'hi/3/x, y');
  assert.equal(r.data.request.system, 'sys');
  assert.equal(r.next[0], 'promptel run p.prompt --set a=hi --set n=3 --set tags=x,y --model mock --json');
  const mixed = envelopeOk(await cli(['render', 'p.prompt', '--params', '@params.json', '--set', 'n=2', '--json'], { cwd: dir }));
  assert.equal(mixed.next[0], 'promptel run p.prompt --params @params.json --set n=2 --model mock --json', 'every param source is kept');
  const pipedJson = envelopeOk(await cli(['render', 'p.prompt', '--params', '-', '--json'], { cwd: dir, stdin: '{"a":"j"}' }));
  assert.equal(pipedJson.next[0], 'promptel run p.prompt --params - --model mock --json   # pipe the same input on stdin again', '--params - is kept');
  const replay = await cli(['run', 'p.prompt', '--params', '-', '--model', 'mock', '--json'], { cwd: dir, stdin: '{"a":"j"}' });
  assert.equal(replay.code, 0, 'the suggested command works when stdin is piped again');
  const both = await cli(['render', 'p.prompt', '--params', '-', '--stdin-param', 'a', '--json'], { cwd: dir, stdin: 'x' });
  assert.equal(both.json.errors[0].code, 'PT003', 'two stdin readers are rejected, not silently emptied');
  const piped = envelopeOk(await cli(['render', 'p.prompt', '--stdin-param', 'a', '--json'], { cwd: dir, stdin: 'x' }));
  assert.match(piped.next[0], /--stdin-param a --model mock --json {3}# pipe the same input on stdin again$/);
  const notFile = await cli(['render', 'p.prompt', '--params', 'params.json', '--json'], { cwd: dir });
  assert.match(notFile.json.errors[0].hint, /--params @params\.json/);
  assert.equal(envelopeOk(await cli(['render', 'p.prompt', '--params', '{"a":"json"}', '--json'], { cwd: dir })).data.text, 'json/1/');
  assert.equal(envelopeOk(await cli(['render', 'p.prompt', '--params', '@params.json', '--json'], { cwd: dir })).data.text, 'file/1/');
  assert.equal(envelopeOk(await cli(['render', 'p.prompt', '--params', '-', '--json'], { cwd: dir, stdin: '{"a":"stdin"}' })).data.text, 'stdin/1/');
  assert.equal(envelopeOk(await cli(['render', 'p.prompt', '--stdin-param', 'a', '--json'], { cwd: dir, stdin: 'piped\n' })).data.text, 'piped/1/');
  const text = await cli(['render', 'p.prompt', '--set', 'a=t'], { cwd: dir });
  assert.match(text.stdout, /--- system ---\nsys\n\n--- user ---\nt\/1\/\n\n--- settings ---\nmaxTokens: 9\n\n--- output ---\nformat: json\nschema: \{ x: string \}/);
  assert.equal((await cli(['render', 'p.prompt', '--set', 'a=t', '--text'], { cwd: dir })).stdout, 't/1/\n');
  const codes = async (argv, opts) => envelopeOk(await cli([...argv, '--json'], { cwd: dir, ...opts })).errors.map((e) => e.code);
  assert.deepEqual(await codes(['render', 'p.prompt']), ['PT301']);
  assert.deepEqual(await codes(['render', 'p.prompt', '--set', 'b=1']), ['PT303']);
  assert.deepEqual(await codes(['render', 'p.prompt', '--set', 'a=x', '--set', 'n=1.5']), ['PT302']);
  assert.deepEqual(await codes(['render', 'p.prompt', '--set', 'novalue']), ['PT003']);
  assert.deepEqual(await codes(['render', 'p.prompt', '--params', '{bad']), ['PT003']);
  assert.deepEqual(await codes(['render', 'p.prompt', '--params', '[1]']), ['PT003']);
  assert.deepEqual(await codes(['render', 'p.prompt', '--params', '@missing.json']), ['PT003']);
  const missingParams = await cli(['render', 'p.prompt', '--params', '@missing.json', '--json'], { cwd: dir });
  assert.equal(missingParams.code, 2);
  assert.match(missingParams.json.errors[0].message, /no such file: missing\.json/);
  assert.match(missingParams.json.errors[0].hint, /looked for .*missing\.json/);
  const dirParams = await cli(['render', 'p.prompt', '--params', '@.', '--json'], { cwd: dir });
  assert.equal(dirParams.code, 2);
  assert.equal(dirParams.json.errors[0].code, 'PT003');
  assert.match(dirParams.json.errors[0].message, /is not a regular file/);
  assert.deepEqual(await codes(['render', 'p.prompt', '--stdin-param', 'zz'], { stdin: 'x' }), ['PT303']);
  assert.deepEqual(await codes(['render', 'p.prompt', '--set', 'a=x', '--stdin-param', 'n'], { stdin: 'x' }), ['PT302']);
  assert.deepEqual(await codes(['render', '.']), ['PT001']);
  write(dir, 'broken.prompt', 'prompt {');
  assert.deepEqual(await codes(['render', 'broken.prompt']), ['PT109']);
});

test('run: mock by default flags, --raw, --dry-run, --mock-response, exit 3 and 4', async () => {
  const dir = tmpdir();
  write(dir, 'j.prompt', 'prompt J { params { q: string; } body { text`${params.q}`; } output { format: "json"; schema: { a: string }; } }');
  write(dir, 'resp.txt', '{"a": 1}');
  const r = await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'mock', '--json'], { cwd: dir });
  assert.equal(r.code, 0);
  assert.deepEqual(envelopeOk(r).data.output, { a: 'mock a' });
  assert.match(r.json.data.note, /offline mock model/);
  assert.deepEqual(r.json.next, [], 'next only ever holds commands');
  assert.equal((await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'mock', '--raw'], { cwd: dir })).stdout, '{"a":"mock a"}\n');
  assert.equal((await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'mock'], { cwd: dir })).stdout, '{\n  "a": "mock a"\n}\n');
  const bad = await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'mock', '--mock-response', '@resp.txt', '--json'], { cwd: dir });
  assert.equal(bad.code, 4);
  assert.equal(envelopeOk(bad).errors[0].code, 'PT502');
  assert.equal(bad.json.next[0], 'promptel schema output j.prompt --json');
  assert.deepEqual(bad.json.data.output, { a: 1 });
  const notJson = await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'mock', '--mock-response', 'hello', '--json'], { cwd: dir });
  assert.equal(notJson.code, 4);
  assert.equal(notJson.json.data.text, 'hello');
  assert.equal((await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'mock', '--mock-response', '@nope', '--json'], { cwd: dir })).code, 2);
  const noKey = await cli(['run', 'j.prompt', '--set', 'q=x', '--json'], { cwd: dir });
  assert.equal(noKey.code, 3);
  assert.equal(envelopeOk(noKey).errors[0].code, 'PT401');
  assert.match(noKey.json.errors[0].hint, /--model mock/);
  assert.equal(noKey.json.next[0], 'promptel run j.prompt --set q=x --model mock --json', 'the offline retry comes first, with the same inputs');
  const dry = await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'anthropic/claude-sonnet-5-5', '--dry-run', '--json'], { cwd: dir, env: { ANTHROPIC_API_KEY: 'sk-secret' } });
  assert.equal(dry.code, 0);
  assert.equal(envelopeOk(dry).data.host, 'api.anthropic.com');
  assert.doesNotMatch(dry.stdout, /sk-secret/);
  assert.match((await cli(['run', 'j.prompt', '--set', 'q=x', '--model', 'openai/gpt-5-mini', '--dry-run'], { cwd: dir, env: { OPENAI_API_KEY: 'k' } })).stdout, /would send to api\.openai\.com/);
  const fake = { messages: { stream: () => ({ finalMessage: async () => ({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: 'plain answer' }] }) }) } };
  write(dir, 't.prompt', 'prompt T { body { text`hi`; } }');
  const real = await cli(['run', 't.prompt', '--model', 'anthropic/claude-haiku-4-5'], { cwd: dir, env: { ANTHROPIC_API_KEY: 'k' }, clients: { anthropic: fake } });
  assert.equal(real.stdout, 'plain answer\n');
});

test('convert: both directions, -o, --check, overwrite protection', async () => {
  const dir = tmpdir();
  write(dir, 'p.prompt', MINIMAL);
  const y = envelopeOk(await cli(['convert', 'p.prompt', '--json'], { cwd: dir }));
  assert.equal(y.data.to, 'yaml');
  assert.match(y.data.content, /^name: Hello/);
  assert.equal((await cli(['convert', 'p.prompt', '--to', 'yaml', '-o', 'p.prompt.yml'], { cwd: dir })).stdout, 'wrote p.prompt.yml\n');
  const back = envelopeOk(await cli(['convert', 'p.prompt.yml', '--json'], { cwd: dir }));
  const canonical = envelopeOk(await cli(['convert', 'p.prompt', '--to', 'prompt', '--json'], { cwd: dir })).data.content;
  assert.equal(back.data.content, canonical, 'YAML converts back to the canonical .prompt');
  const again = await cli(['convert', 'p.prompt', '--to', 'yaml', '-o', 'p.prompt.yml', '--json'], { cwd: dir });
  assert.equal(again.code, 0, 'identical content is not an overwrite');
  write(dir, 'p.prompt.yml', 'changed: true\n');
  const blocked = await cli(['convert', 'p.prompt', '--to', 'yaml', '-o', 'p.prompt.yml', '--json'], { cwd: dir });
  assert.equal(blocked.code, 2);
  assert.equal(blocked.json.errors[0].code, 'PT005');
  assert.equal((await cli(['convert', 'p.prompt', '--to', 'yaml', '-o', 'p.prompt.yml', '--force', '--json'], { cwd: dir })).code, 0);
  assert.equal((await cli(['convert', 'p.prompt.yml', '--check'], { cwd: dir })).code, 0);
  write(dir, 'messy.prompt', 'prompt M{body{text`x`}}');
  const messy = await cli(['convert', 'messy.prompt', '--check', '--json'], { cwd: dir });
  assert.equal(messy.code, 1);
  assert.equal(messy.json.errors[0].code, 'PT110');
  const mixedCheck = await cli(['convert', 'p.prompt', '--check', '--to', 'yaml', '--json'], { cwd: dir });
  assert.equal(mixedCheck.code, 2);
  assert.match(mixedCheck.json.errors[0].message, /cannot be combined with --to yaml/);
  write(dir, 'inplace.prompt', MINIMAL);
  const inplace = await cli(['convert', 'inplace.prompt', '--to', 'yaml', '-o', 'inplace.prompt', '--json'], { cwd: dir });
  assert.equal(inplace.json.errors[0].code, 'PT005', 'converting a file in place to another format needs --force');
  const named = envelopeOk(await cli(['convert', 'p.prompt', '--to', 'prompt', '-o', 'out.yml', '--json'], { cwd: dir }));
  assert.equal(named.warnings[0].code, 'PT802');
  assert.equal(envelopeOk(await cli(['convert', 'messy.prompt', '--to', 'prompt', '-o', 'messy.prompt', '--json'], { cwd: dir })).data.written, 'messy.prompt', 'rewriting a file in place is allowed');
});

test('compile: writes skills, regenerates its own files, refuses others, stdout mode', async () => {
  const dir = tmpdir();
  fs.copyFileSync(path.join(EXAMPLES, 'support_ticket.prompt'), path.join(dir, 't.prompt'));
  const r = envelopeOk(await cli(['compile', 't.prompt', '--json'], { cwd: dir }));
  assert.equal(r.data.files[0].path, 'skills/ticket-triage/SKILL.md');
  assert.equal(r.data.lint.score, 100);
  assert.equal(r.data.pruf.ran, false);
  assert.match(r.next[0], /^pruf check skills\/ticket-triage/);
  assert.equal(envelopeOk(await cli(['compile', 't.prompt', '--json'], { cwd: dir })).data.files[0].unchanged, true);
  fs.appendFileSync(path.join(dir, 't.prompt'), '\n// changed\n');
  write(dir, 't.prompt', fs.readFileSync(path.join(dir, 't.prompt'), 'utf8').replace('version: "1.0.0"', 'version: "1.0.1"'));
  assert.equal((await cli(['compile', 't.prompt', '--json'], { cwd: dir })).code, 0, 'generated files are regenerated without --force');
  write(dir, 'skills/ticket-triage/SKILL.md', 'hand written');
  const blocked = await cli(['compile', 't.prompt', '--json'], { cwd: dir });
  assert.equal(blocked.json.errors[0].code, 'PT005');
  const custom = envelopeOk(await cli(['compile', 't.prompt', '-o', '.claude/skills', '--json'], { cwd: dir }));
  assert.equal(custom.data.files[0].path, '.claude/skills/ticket-triage/SKILL.md');
  const out = await cli(['compile', 't.prompt', '--target', 'mcp', '--stdout'], { cwd: dir });
  assert.equal(JSON.parse(out.stdout).name, 'ticket-triage');
  const json = envelopeOk(await cli(['compile', 't.prompt', '-t', 'json', '--json'], { cwd: dir }));
  assert.equal(json.data.files[0].path, 'ticket-triage.promptel.json');
  write(dir, 'nodesc.prompt', 'prompt NoDesc { body { text`x`; } }');
  const nd = await cli(['compile', 'nodesc.prompt', '--json'], { cwd: dir });
  assert.equal(nd.code, 1);
  assert.equal(nd.json.errors[0].code, 'PT602');
  assert.deepEqual(nd.json.data.files, [], 'nothing is written when the skill would be invalid');
  const text = await cli(['compile', 't.prompt', '-o', 'other'], { cwd: dir });
  assert.match(text.stdout, /wrote other\/ticket-triage\/SKILL\.md .*\nskill lint score: 100\/100/);
});

test('compile runs pruf when available', async () => {
  const dir = tmpdir();
  fs.copyFileSync(path.join(EXAMPLES, 'support_ticket.prompt'), path.join(dir, 't.prompt'));
  const fakePruf = write(dir, 'fake-pruf.sh', '#!/bin/sh\necho \'[{"valid": false, "quality_score": 40, "errors": [{"code": "E006", "message": "bad"}], "warnings": []}]\'\n');
  fs.chmodSync(fakePruf, 0o755);
  const r = await cli(['compile', 't.prompt', '--json'], { cwd: dir, env: { PRUF_BIN: fakePruf } });
  assert.equal(r.json.data.pruf.ran, true);
  assert.equal(r.json.data.pruf.score, 40);
  assert.equal(r.json.errors[0].code, 'PT607');
  const off = await cli(['compile', 't.prompt', '--pruf', 'off', '--json'], { cwd: dir, env: { PRUF_BIN: fakePruf } });
  assert.equal(off.json.data.pruf, null);
  const garbage = write(dir, 'garbage.sh', '#!/bin/sh\necho nope\n');
  fs.chmodSync(garbage, 0o755);
  assert.equal((await cli(['compile', 't.prompt', '--json'], { cwd: dir, env: { PRUF_BIN: garbage } })).json.data.pruf.ran, false);
});

test('init, setup, guide, explain, schema, doctor', async () => {
  const dir = tmpdir();
  const i = envelopeOk(await cli(['init', 'TicketSummary', '--json'], { cwd: dir }));
  assert.equal(i.data.file, 'ticket-summary.prompt');
  assert.equal((await cli(['validate', 'ticket-summary.prompt'], { cwd: dir })).code, 0);
  assert.equal((await cli(['init', 'TicketSummary', '--json'], { cwd: dir })).code, 0, 'an untouched scaffold is idempotent');
  fs.appendFileSync(path.join(dir, 'ticket-summary.prompt'), '// edited\n');
  assert.equal((await cli(['init', 'TicketSummary', '--json'], { cwd: dir })).json.errors[0].code, 'PT005');
  const y = envelopeOk(await cli(['init', 'Other', '--format', 'yaml', '--json'], { cwd: dir }));
  assert.equal(y.data.file, 'other.prompt.yml');
  assert.equal((await cli(['validate', 'other.prompt.yml'], { cwd: dir })).code, 0);
  assert.equal((await cli(['init', 'bad-name', '--json'], { cwd: dir })).json.errors[0].code, 'PT109');
  assert.equal(envelopeOk(await cli(['init', '--json'], { cwd: dir })).data.file, 'my-prompt.prompt');
  const preview = await cli(['init', 'Preview', '--stdout'], { cwd: dir });
  assert.match(preview.stdout, /^prompt Preview \{/);
  assert.equal(fs.existsSync(path.join(dir, 'preview.prompt')), false, '--stdout writes nothing');
  write(dir, 'afile', 'x');
  assert.equal((await cli(['setup', '--dir', 'afile', '--json'], { cwd: dir })).json.errors[0].code, 'PT009', 'a bad output path is a usage error, not an internal one');

  const s = envelopeOk(await cli(['setup', '--agents-md', '--json'], { cwd: dir }));
  assert.equal(s.data.files[0].path, '.claude/skills/promptel/SKILL.md');
  assert.ok(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8').includes('promptel guide'));
  assert.equal(envelopeOk(await cli(['setup', '--agents-md', '--json'], { cwd: dir })).data.files.length, 1, 'idempotent');
  const home = tmpdir();
  const u = envelopeOk(await cli(['setup', '--user', '--json'], { cwd: dir, env: { HOME: home } }));
  assert.equal(u.data.scope, 'user');
  assert.ok(fs.existsSync(path.join(home, '.claude/skills/promptel/SKILL.md')));
  write(dir, 'custom/promptel/SKILL.md', 'mine');
  assert.equal((await cli(['setup', '--dir', 'custom', '--json'], { cwd: dir })).json.errors[0].code, 'PT005');

  const g = envelopeOk(await cli(['guide', '--json']));
  assert.match(g.data.markdown, /^# promptel guide/);
  assert.match((await cli(['guide'])).stdout, /## Rules for agents/);

  const e = envelopeOk(await cli(['explain', 'pt203', '--json']));
  assert.equal(e.data.code, 'PT203');
  assert.equal(e.data.exit, 1);
  assert.match((await cli(['explain', 'PT401'])).stdout, /Fix: {3}Pass --model mock/);
  assert.ok(envelopeOk(await cli(['explain', '--all', '--json'])).data.codes.length > 50);
  assert.match((await cli(['explain'])).stdout, /PT000/);
  assert.equal((await cli(['explain', 'PT999', '--json'])).json.errors[0].code, 'PT007');

  assert.equal(envelopeOk(await cli(['schema', 'envelope', '--json'])).data.schema.title, 'promptel --json envelope');
  assert.equal(JSON.parse((await cli(['schema', 'ast'])).stdout).title, 'promptel.ast/1');
  const ps = envelopeOk(await cli(['schema', 'params', path.join(EXAMPLES, 'support_ticket.prompt'), '--json']));
  assert.deepEqual(ps.data.schema.required, ['ticket']);
  const os = envelopeOk(await cli(['schema', 'output', path.join(EXAMPLES, 'invoice_extractor.prompt.yml'), '--json']));
  assert.ok(os.data.schema.properties.lineItems);
  assert.equal((await cli(['schema', 'output', path.join(EXAMPLES, 'doc_generator.prompt'), '--json'])).json.errors[0].code, 'PT207');
  assert.equal((await cli(['schema', 'params', '--json'])).code, 2);
  assert.equal((await cli(['schema', 'bogus', '--json'])).code, 2);

  const d = envelopeOk(await cli(['doctor', '--json'], { env: { ANTHROPIC_API_KEY: 'k', ASP_CONFIG_DIR: tmpdir() } }));
  assert.equal(d.data.providers.find((p) => p.name === 'anthropic').ready, true);
  assert.equal(d.data.providers.find((p) => p.name === 'openai').ready, false);
  assert.equal(d.data.defaultSelection, 'anthropic/claude-opus-5-5', 'the same choice run would make');
  assert.equal(d.data.cloud.signedIn, false);
  assert.match((await cli(['doctor'], { env: { ASP_CONFIG_DIR: tmpdir() } })).stdout, /providers:\n {2}no key/);
});

test('the AST printed by schema validates parsed examples', async () => {
  const { analyze } = await import('../src/core.js');
  for (const f of fs.readdirSync(EXAMPLES).filter((x) => /\.prompt(\.yml)?$/.test(x))) {
    const a = analyze(fs.readFileSync(path.join(EXAMPLES, f), 'utf8'), { file: f });
    assert.ok(validAst(JSON.parse(JSON.stringify(a.ast))), `${f}: ${JSON.stringify(validAst.errors)}`);
  }
});

test('internal errors are reported as PT000, not stack traces', async () => {
  const dir = tmpdir();
  write(dir, 'p.prompt', MINIMAL);
  const r = await cli(['render', 'p.prompt', '--set', 'name=x', '--json'], { cwd: dir, stdin: undefined, env: {} });
  assert.equal(r.code, 0);
  const { runCli } = await import('../src/cli/index.js');
  let out = '';
  const code = await runCli(['doctor', '--json'], { cwd: dir, env: { get PATH() { throw new Error('kaboom'); } }, stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } });
  assert.equal(code, 1);
  assert.equal(JSON.parse(out).errors[0].code, 'PT000');
});

test('the real binary runs', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/promptel.js'), 'validate', EXAMPLES, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).data.summary.ok, 7);
  const bad = spawnSync(process.execPath, [path.join(ROOT, 'bin/promptel.js'), 'render', 'nope.prompt'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
