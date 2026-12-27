import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PromptelError, render } from '@agentskillspro/promptel';

// Import through the public package subpath, not an internal file.
const adapter = async () => (await import('@agentskillspro/promptel/ai-sdk')).toAISDK;
const plain = 'prompt Greet { params { name: string; } body { text`Hello ${params.name}!`; } }';
const constrained = 'prompt Greet { context { role: "Be concise."; } params { name: string; } body { text`Hello ${params.name}!`; } constraints { model: "openai/gpt-test"; maxTokens: 80; temperature: 0; topP: 0; stop: ["END", "DONE"]; effort: "high"; } }';

test('AI SDK adapter: text output and no invented defaults', async () => {
  const toAISDK = await adapter();
  const args = toAISDK(plain, { name: 'Ada' });
  assert.deepEqual(args, { messages: [{ role: 'user', content: 'Hello Ada!' }] });
  assert.deepEqual(toAISDK('prompt Demo { body { text`Hi`; } output { format: "markdown"; } }'), { messages: [{ role: 'user', content: 'Hi' }] });
  assert.deepEqual(toAISDK('prompt Demo { body { text`Hi`; } output { format: "json"; } }'), { messages: [{ role: 'user', content: 'Hi' }] });
  assert.deepEqual(toAISDK('prompt Demo { body { text`Hi`; } constraints { stop: []; } }'), { messages: [{ role: 'user', content: 'Hi' }] });
});

test('AI SDK adapter: system and settings map exactly, including zero and provider choices', async () => {
  const toAISDK = await adapter();
  assert.deepEqual(toAISDK(constrained, { name: 'Ada' }), {
    system: 'Be concise.', messages: [{ role: 'user', content: 'Hello Ada!' }],
    maxOutputTokens: 80, temperature: 0, topP: 0, stopSequences: ['END', 'DONE'],
  });
  assert.deepEqual(toAISDK(constrained.replace('temperature: 0; topP: 0;', 'temperature: 0.7; topP: 0.9;'), { name: 'Ada' }), {
    system: 'Be concise.', messages: [{ role: 'user', content: 'Hello Ada!' }],
    maxOutputTokens: 80, temperature: 0.7, topP: 0.9, stopSequences: ['END', 'DONE'],
  });
});

test('AI SDK adapter: YAML output retains the plain JSON Schema and rendered params', async () => {
  const toAISDK = await adapter();
  const src = readFileSync(new URL('../examples/invoice_extractor.prompt.yml', import.meta.url), 'utf8');
  const params = { invoice: 'ACME, total 10', currency: 'EUR' };
  const opts = { file: 'invoice.prompt.yml', format: 'yaml' };
  const args = toAISDK(src, params, opts);
  const { request } = render(src, params, opts);
  assert.equal(args.system, request.system);
  assert.deepEqual(args.messages, request.messages);
  assert.match(args.messages[0].content, /ACME, total 10/);
  assert.match(args.messages[0].content, /assume EUR/);
  assert.equal(args.maxOutputTokens, 2000);
  assert.deepEqual(args.schema, request.output.schema);
  assert.equal(args.schema.type, 'object');
  assert.deepEqual(args.schema.required, ['vendor', 'total', 'lineItems']);
  assert.deepEqual(args.schema.properties.lineItems.items.required, ['description', 'amount']);
  assert.equal(args.schema.properties.issueDate.description, 'ISO 8601 date, e.g. 2026-12-01.');
  assert.equal(args.schema.additionalProperties, false);
  assert.equal(Object.getPrototypeOf(args.schema), Object.prototype);
});

test('AI SDK adapter: validation preserves PromptelError codes and source options', async () => {
  const toAISDK = await adapter();
  for (const [source, params, code] of [[plain, {}, 'PT301'], [plain, { name: 7 }, 'PT302'], [plain, { name: 'Ada', extra: true }, 'PT303'], [constrained.replace('maxTokens: 80', 'maxTokens: 0'), { name: 'Ada' }, 'PT206']]) {
    assert.throws(() => toAISDK(source, params, { file: 'fixture.prompt' }), (err) => {
      assert.ok(err instanceof PromptelError);
      assert.equal(err.code, code);
      assert.equal(err.diagnostics[0].file, 'fixture.prompt');
      return true;
    });
  }
});
