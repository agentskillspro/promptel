import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createServer, callTool } from '../src/mcp/server.js';
import { tmpdir, write, MINIMAL, EXAMPLES, ROOT } from './helpers.js';

async function connect(dir) {
  const server = createServer({ dir, env: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

function project() {
  const dir = tmpdir();
  fs.copyFileSync(path.join(EXAMPLES, 'support_ticket.prompt'), path.join(dir, 'ticket.prompt'));
  write(dir, 'prompts/hello.prompt', MINIMAL);
  write(dir, 'prompts/dup.prompt', MINIMAL);
  write(dir, 'broken.prompt', 'prompt {');
  return dir;
}

test('tools: list and call, returning CLI envelopes', async () => {
  const dir = project();
  const c = await connect(dir);
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name), ['validate', 'render', 'run', 'convert', 'compile', 'guide']);
  assert.match(tools.find((t) => t.name === 'run').description, /only runs the offline mock model/);
  assert.equal(tools[0].outputSchema.type, 'object');

  const v = await c.callTool({ name: 'validate', arguments: {} });
  assert.equal(v.isError, true, 'broken.prompt fails');
  assert.equal(v.structuredContent.data.files.length, 4);
  const vs = await c.callTool({ name: 'validate', arguments: { source: MINIMAL } });
  assert.equal(vs.structuredContent.ok, true);

  const r = await c.callTool({ name: 'render', arguments: { path: 'prompts/hello.prompt', params: { name: 'Ada' } } });
  assert.equal(r.structuredContent.data.text, 'Hello Ada');
  assert.equal(JSON.parse(r.content[0].text).data.text, 'Hello Ada');

  const run = await c.callTool({ name: 'run', arguments: { path: 'ticket.prompt', params: { ticket: 'x' } } });
  assert.equal(run.structuredContent.data.provider, 'mock', 'mock unless a model is named');
  assert.equal(run.structuredContent.data.output.priority, 'low');
  const dry = await c.callTool({ name: 'run', arguments: { source: MINIMAL, params: { name: 'x' }, model: 'mock', dryRun: true } });
  assert.equal(dry.structuredContent.data.dryRun, true);
  const live = await c.callTool({ name: 'run', arguments: { source: MINIMAL, params: { name: 'x' }, model: 'anthropic/claude-sonnet-5-5' } });
  assert.equal(live.structuredContent.errors[0].code, 'PT408', 'live models are off unless the server allows them');
  const liveDry = await c.callTool({ name: 'run', arguments: { source: MINIMAL, params: { name: 'x' }, model: 'anthropic/claude-sonnet-5-5', dryRun: true } });
  assert.equal(liveDry.structuredContent.data.host, 'api.anthropic.com', 'a dry run of a real model is allowed');
  const both = await c.callTool({ name: 'render', arguments: { source: MINIMAL, path: 'prompts/hello.prompt' } });
  assert.equal(both.structuredContent.errors[0].code, 'PT002');
  const bothValidate = await c.callTool({ name: 'validate', arguments: { source: MINIMAL, path: 'broken.prompt' } });
  assert.equal(bothValidate.structuredContent.errors[0].code, 'PT002', 'validate never silently picks one input');
  const unknown = await c.callTool({ name: 'render', arguments: { path: 'prompts/hello.prompt', parms: {} } });
  assert.match(unknown.structuredContent.errors[0].message, /unknown argument `parms`/);
  const wrongType = await c.callTool({ name: 'render', arguments: { path: 'prompts/hello.prompt', params: 'name=x' } });
  assert.match(wrongType.structuredContent.errors[0].message, /should be an object/);
  const badEnum = await c.callTool({ name: 'convert', arguments: { path: 'prompts/hello.prompt', to: 'json' } });
  assert.equal(badEnum.structuredContent.errors[0].code, 'PT002');
  const noTo = await c.callTool({ name: 'convert', arguments: { path: 'prompts/hello.prompt' } });
  assert.match(noTo.structuredContent.errors[0].message, /missing argument `to`/);

  const conv = await c.callTool({ name: 'convert', arguments: { path: 'prompts/hello.prompt', to: 'yaml' } });
  assert.match(conv.structuredContent.data.content, /^name: Hello/);

  const comp = await c.callTool({ name: 'compile', arguments: { path: 'ticket.prompt' } });
  assert.equal(comp.structuredContent.data.written, false);
  assert.match(comp.structuredContent.data.files[0].content, /^---\nname: ticket-triage/);
  assert.equal(fs.existsSync(path.join(dir, 'skills')), false);
  const wrote = await c.callTool({ name: 'compile', arguments: { path: 'ticket.prompt', outDir: '.claude/skills' } });
  assert.equal(wrote.structuredContent.data.written, true);
  assert.ok(fs.existsSync(path.join(dir, '.claude/skills/ticket-triage/SKILL.md')));

  const g = await c.callTool({ name: 'guide', arguments: {} });
  assert.match(g.structuredContent.data.markdown, /# promptel guide/);
});

test('tools refuse paths outside the directory and report errors as envelopes', async () => {
  const dir = project();
  const c = await connect(dir);
  const out = await c.callTool({ name: 'render', arguments: { path: '../../etc/passwd' } });
  assert.equal(out.isError, true);
  assert.equal(out.structuredContent.errors[0].code, 'PT006');
  const w = await c.callTool({ name: 'compile', arguments: { path: 'ticket.prompt', outDir: '/tmp/elsewhere' } });
  assert.equal(w.structuredContent.errors[0].code, 'PT006');
  const missing = await c.callTool({ name: 'render', arguments: { path: 'nope.prompt' } });
  assert.equal(missing.structuredContent.errors[0].code, 'PT001');
  const neither = await c.callTool({ name: 'render', arguments: {} });
  assert.equal(neither.structuredContent.errors[0].code, 'PT002');
  const params = await c.callTool({ name: 'render', arguments: { path: 'prompts/hello.prompt' } });
  assert.equal(params.structuredContent.errors[0].code, 'PT301');
  assert.equal((await callTool('nope', {}, { root: dir })).errors[0].code, 'PT002');
  const emptyDir = tmpdir();
  assert.equal((await callTool('validate', {}, { root: emptyDir })).errors[0].code, 'PT001');
});

test('symlinks cannot escape the server directory', async () => {
  const dir = project();
  const outside = tmpdir();
  fs.writeFileSync(path.join(outside, 'secret.prompt'), MINIMAL);
  fs.symlinkSync(outside, path.join(dir, 'link'));
  const c = await connect(dir);
  const read = await c.callTool({ name: 'render', arguments: { path: 'link/secret.prompt', params: { name: 'x' } } });
  assert.equal(read.structuredContent.errors[0].code, 'PT006');
  const write = await c.callTool({ name: 'compile', arguments: { path: 'ticket.prompt', outDir: 'link' } });
  assert.equal(write.structuredContent.errors[0].code, 'PT006');
  fs.mkdirSync(path.join(dir, 'out/ticket-triage'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'planted.md'), path.join(dir, 'out/ticket-triage/SKILL.md'));
  const dangling = await c.callTool({ name: 'compile', arguments: { path: 'ticket.prompt', outDir: 'out' } });
  assert.equal(dangling.structuredContent.errors[0].code, 'PT006', 'a dangling symlink at the destination is refused');
  assert.equal(fs.existsSync(path.join(outside, 'planted.md')), false);
  assert.equal(fs.readdirSync(outside).length, 1, 'nothing was written outside');
  const big = path.join(dir, 'big.prompt');
  fs.writeFileSync(big, `prompt Big { body { text\`${'x'.repeat(1_100_000)}\`; } }`);
  const v = await c.callTool({ name: 'validate', arguments: { path: 'big.prompt' } });
  assert.equal(v.structuredContent.errors[0].code, 'PT008', 'validate uses the same size limit');
  const notWritten = await c.callTool({ name: 'compile', arguments: { source: 'prompt N { body { text`x`; } }', outDir: 'skills' } });
  assert.equal(notWritten.structuredContent.data.written, false, 'written is false when lint errors stop the write');
});

test('live models can be enabled for the MCP server', async () => {
  const r = await callTool('run', { source: MINIMAL, params: { name: 'x' }, model: 'mock' }, { root: tmpdir(), allowLive: true });
  assert.equal(r.ok, true);
  const noKey = await callTool('run', { source: MINIMAL, params: { name: 'x' }, model: 'anthropic/claude-sonnet-5-5' }, { root: tmpdir(), allowLive: true, env: {} });
  assert.equal(noKey.errors[0].code, 'PT401');
});

test('prompts: every valid prompt file is an MCP prompt', async () => {
  const dir = project();
  const c = await connect(dir);
  const { prompts } = await c.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name).sort(), ['hello', 'hello-2', 'ticket-triage']);
  const t = prompts.find((p) => p.name === 'ticket-triage');
  assert.match(t.description, /Use when/);
  assert.deepEqual(t.arguments.map((a) => [a.name, a.required]), [['ticket', true], ['priority', false], ['areas', false]]);
  const got = await c.getPrompt({ name: 'ticket-triage', arguments: { ticket: 'Login broken', areas: 'auth,billing' } });
  const text = got.messages[0].content.text;
  assert.match(text, /^Instructions:\nYou are a senior support engineer/);
  assert.match(text, /Login broken/);
  assert.match(text, /- auth\n- billing/);
  await assert.rejects(c.getPrompt({ name: 'nope', arguments: {} }));
  await assert.rejects(c.getPrompt({ name: 'ticket-triage', arguments: {} }), /PT301/);
  await assert.rejects(c.getPrompt({ name: 'ticket-triage', arguments: { ticket: 'x', priority: 'urgent' } }), /PT302/);
  const { resources } = await c.listResources();
  assert.equal(resources[0].uri, 'promptel://guide');
  const tp = await c.getPrompt({ name: 'ticket-triage', arguments: { ticket: 'x' } });
  assert.match(tp.messages[0].content.text, /Respond with only JSON that matches this schema:\n\{"type":"object"/, 'the output contract travels with the prompt');
  const res = await c.readResource({ uri: 'promptel://guide' });
  assert.match(res.contents[0].text, /# promptel guide/);
  await assert.rejects(c.readResource({ uri: 'promptel://nope' }));
});

test('the stdio server starts from the CLI', async () => {
  const dir = project();
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'bin/promptel.js'), 'mcp', '--dir', dir], stderr: 'pipe' });
  const client = new Client({ name: 'stdio-test', version: '1' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 6);
  await client.close();
});

export { spawn };
