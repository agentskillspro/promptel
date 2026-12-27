// Run with AI SDK 5 installed in your app. This mock never calls a model provider.
import { readFileSync } from 'node:fs';
import { generateObject, jsonSchema } from 'ai';
import { MockLanguageModelV2 } from 'ai/test';
import { toAISDK } from '@agentskillspro/promptel/ai-sdk';

const src = readFileSync(new URL('./invoice_extractor.prompt.yml', import.meta.url), 'utf8');
const params = { invoice: 'ACME Tools, one hammer, total 10 GBP' };
const args = toAISDK(src, params, { file: 'invoice_extractor.prompt.yml' });

// Replace this mock with a model from your app to make a real SDK call.
const model = new MockLanguageModelV2({
  doGenerate: async () => ({
    content: [{ type: 'text', text: JSON.stringify({
      vendor: 'ACME Tools', total: 10, currency: 'GBP',
      lineItems: [{ description: 'hammer', amount: 10 }],
    }) }],
    finishReason: 'stop',
    usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 },
    warnings: [],
  }),
});
const { object } = await generateObject({ model, ...args, schema: jsonSchema(args.schema) });
console.log(JSON.stringify(object, null, 2));
