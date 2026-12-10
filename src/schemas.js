// JSON Schemas for promptel's own data: the AST and the --json envelope.
// Printed by `promptel schema ast|envelope`; tests validate real output against them.

const typeRef = { $ref: '#/$defs/type' };
const nodes = { type: 'array', items: { $ref: '#/$defs/node' } };
const str = { type: 'string' };
const nstr = { type: ['string', 'null'] };

export const AST_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://promptel.agentskillspro.com/schema/ast-1.json',
  title: 'promptel.ast/1',
  type: 'object',
  required: ['kind', 'version', 'name', 'meta', 'context', 'params', 'body', 'constraints', 'output'],
  additionalProperties: false,
  properties: {
    kind: { const: 'promptel.prompt' },
    version: { const: 1 },
    name: str,
    meta: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'description', 'useWhen', 'slug', 'version', 'author', 'tags'],
      properties: { title: nstr, description: nstr, useWhen: nstr, slug: nstr, version: nstr, author: nstr, tags: { type: 'array', items: str } },
    },
    context: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['key', 'template'], properties: { key: str, template: str } },
    },
    params: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'type', 'required', 'default', 'description'],
        properties: { name: str, type: typeRef, required: { type: 'boolean' }, default: {}, description: nstr },
      },
    },
    body: nodes,
    constraints: {
      type: 'object',
      additionalProperties: false,
      required: ['model', 'maxTokens', 'temperature', 'topP', 'stop', 'effort'],
      properties: {
        model: nstr,
        maxTokens: { type: ['integer', 'null'] },
        temperature: { type: ['number', 'null'] },
        topP: { type: ['number', 'null'] },
        stop: { type: 'array', items: str },
        effort: { enum: ['low', 'medium', 'high', 'xhigh', 'max', null] },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['format', 'schema'],
      properties: { format: { enum: ['text', 'markdown', 'json'] }, schema: { anyOf: [typeRef, { type: 'null' }] } },
    },
  },
  $defs: {
    type: {
      oneOf: [
        { type: 'object', required: ['kind'], additionalProperties: false, properties: { kind: { enum: ['string', 'number', 'integer', 'boolean', 'any'] } } },
        { type: 'object', required: ['kind', 'items'], additionalProperties: false, properties: { kind: { const: 'array' }, items: typeRef } },
        { type: 'object', required: ['kind', 'values'], additionalProperties: false, properties: { kind: { const: 'enum' }, values: { type: 'array', items: str, minItems: 1 } } },
        {
          type: 'object',
          required: ['kind', 'fields'],
          additionalProperties: false,
          properties: {
            kind: { const: 'object' },
            fields: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'optional', 'type', 'description'],
                properties: { name: str, optional: { type: 'boolean' }, type: typeRef, description: nstr },
              },
            },
          },
        },
      ],
    },
    node: {
      oneOf: [
        { type: 'object', additionalProperties: false, required: ['type', 'template'], properties: { type: { const: 'text' }, template: str } },
        { type: 'object', additionalProperties: false, required: ['type', 'test', 'then', 'else'], properties: { type: { const: 'if' }, test: str, then: nodes, else: nodes } },
        { type: 'object', additionalProperties: false, required: ['type', 'var', 'of', 'body'], properties: { type: { const: 'for' }, var: str, of: str, body: nodes } },
        {
          type: 'object',
          additionalProperties: false,
          required: ['type', 'instruction', 'steps'],
          properties: {
            type: { const: 'chainOfThought' },
            instruction: nstr,
            steps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'body'], properties: { title: str, body: nodes } } },
          },
        },
        {
          type: 'object',
          additionalProperties: false,
          required: ['type', 'examples'],
          properties: {
            type: { const: 'fewShot' },
            examples: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['input', 'output'], properties: { input: str, output: str } } },
          },
        },
      ],
    },
  },
};

const diagnostic = {
  type: 'object',
  required: ['code', 'severity', 'message', 'hint', 'docs'],
  properties: {
    code: { type: 'string', pattern: '^PT\\d{3}$' },
    severity: { enum: ['error', 'warning'] },
    message: str,
    file: str,
    line: { type: 'integer' },
    col: { type: 'integer' },
    path: str,
    hint: str,
    docs: str,
  },
};

export const ENVELOPE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://promptel.agentskillspro.com/schema/envelope-1.json',
  title: 'promptel --json envelope',
  description: 'Every promptel command prints exactly one of these on stdout when run with --json. ok is false when errors is non-empty. The process exit code is 0 (ok), 1 (invalid file or params), 2 (usage), 3 (provider or AgentSkillsPro API) or 4 (model output failed the output schema).',
  type: 'object',
  required: ['ok', 'command', 'version', 'data', 'errors', 'warnings', 'next'],
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    command: str,
    version: str,
    data: {},
    errors: { type: 'array', items: diagnostic },
    warnings: { type: 'array', items: diagnostic },
    next: { type: 'array', items: str, description: 'Suggested follow-up commands, in order.' },
  },
};
