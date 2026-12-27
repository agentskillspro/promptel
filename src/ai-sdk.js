// A provider-neutral, offline adapter. The caller owns the AI SDK and model.
import { render } from './core.js';

export function toAISDK(text, params = {}, opts = {}) {
  const { request } = render(text, params, opts);
  const { system, messages, settings, output } = request;
  return {
    ...(system !== null ? { system } : {}),
    messages,
    ...(settings.maxTokens !== undefined ? { maxOutputTokens: settings.maxTokens } : {}),
    ...(settings.temperature !== undefined ? { temperature: settings.temperature } : {}),
    ...(settings.topP !== undefined ? { topP: settings.topP } : {}),
    ...(settings.stop !== undefined ? { stopSequences: settings.stop } : {}),
    ...(output.format === 'json' && output.schema !== null ? { schema: output.schema } : {}),
  };
}
