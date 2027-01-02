import type { Request, SourceOptions } from './index.js';

/** The plain JSON Schema subset produced by promptel's renderer. */
export interface PromptelJsonSchema {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  items?: PromptelJsonSchema;
  properties?: Record<string, PromptelJsonSchema>;
  required?: string[];
  additionalProperties?: false;
}

export interface AISDKArgs {
  system?: string;
  messages: Request['messages'];
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  stopSequences?: string[];
  schema?: PromptelJsonSchema;
}

/** Render the prompt offline; throws PromptelError for invalid files or params. */
export function toAISDK(text: string, params?: Record<string, unknown>, opts?: SourceOptions): AISDKArgs;
