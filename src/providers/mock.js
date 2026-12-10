// The mock provider: deterministic, offline, no key. It exists so people and
// agents can exercise the whole pipeline (render -> run -> output checks)
// without spending money. Its answers are obviously fake on purpose.

import { createHash } from 'node:crypto';
import { exampleValue } from '../lang/types.js';

export function mockAnswer(request, { response, outputType } = {}) {
  if (response != null) return String(response);
  if (request.output.format === 'json') {
    if (outputType) return JSON.stringify(exampleValue(outputType));
    return JSON.stringify({ mock: true });
  }
  const user = request.messages.map((m) => m.content).join('\n');
  const hash = createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 8);
  const preview = user.length > 200 ? `${user.slice(0, 200)}…` : user;
  return `[mock ${hash}] ${preview}`;
}

export const mockProvider = {
  name: 'mock',
  keyEnvs: [],
  defaultModel: 'mock',
  needsKey: false,
  create({ env = {}, mockResponse, outputType }) {
    return {
      prepare: (request, model) => ({ host: 'offline (mock provider)', body: { model, ...request }, warnings: [] }),
      async send(prepared) {
        const { model, ...request } = prepared.body;
        const response = mockResponse != null ? mockResponse : env.PROMPTEL_MOCK_RESPONSE;
        const text = mockAnswer(request, { response, outputType });
        return {
          text,
          stopReason: 'end_turn',
          servedBy: model,
          usage: { inputTokens: 0, outputTokens: 0 },
          warnings: [],
        };
      },
    };
  },
};
