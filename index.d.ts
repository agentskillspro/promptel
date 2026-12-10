// Type declarations for @agentskillspro/promptel. The canonical AST schema is
// also available as JSON Schema: `promptel schema ast`.

export type Severity = 'error' | 'warning';

export interface Diagnostic {
  code: string;
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
  col?: number;
  path?: string;
  hint: string;
  docs: string;
}

export type Type =
  | { kind: 'string' | 'number' | 'integer' | 'boolean' | 'any' }
  | { kind: 'array'; items: Type }
  | { kind: 'enum'; values: string[] }
  | { kind: 'object'; fields: Array<{ name: string; optional: boolean; type: Type; description: string | null }> };

export type BodyNode =
  | { type: 'text'; template: string }
  | { type: 'if'; test: string; then: BodyNode[]; else: BodyNode[] }
  | { type: 'for'; var: string; of: string; body: BodyNode[] }
  | { type: 'chainOfThought'; instruction: string | null; steps: Array<{ title: string; body: BodyNode[] }> }
  | { type: 'fewShot'; examples: Array<{ input: string; output: string }> };

export interface Ast {
  kind: 'promptel.prompt';
  version: 1;
  name: string;
  meta: {
    title: string | null;
    description: string | null;
    useWhen: string | null;
    slug: string | null;
    version: string | null;
    author: string | null;
    tags: string[];
  };
  context: Array<{ key: string; template: string }>;
  params: Array<{ name: string; type: Type; required: boolean; default: unknown; description: string | null }>;
  body: BodyNode[];
  constraints: {
    model: string | null;
    maxTokens: number | null;
    temperature: number | null;
    topP: number | null;
    stop: string[];
    effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
  };
  output: { format: 'text' | 'markdown' | 'json'; schema: Type | null };
}

export type Format = 'prompt' | 'yaml';

export interface SourceOptions {
  /** Used for diagnostics and format detection (`.prompt`, `.prompt.yml`). */
  file?: string;
  /** Skip detection. */
  format?: Format;
}

export interface Request {
  system: string | null;
  messages: Array<{ role: 'user'; content: string }>;
  settings: Partial<Ast['constraints']>;
  output: { format: Ast['output']['format']; schema: Record<string, unknown> | null };
}

export interface RunOptions extends SourceOptions {
  /** `provider/model`, e.g. `anthropic/claude-sonnet-5-5`, or `mock`. */
  model?: string;
  provider?: string;
  baseUrl?: string;
  dryRun?: boolean;
  mockResponse?: string;
  /** Environment to read provider keys from (default: process.env). */
  env?: Record<string, string | undefined>;
  /** Restrict which providers a prompt file may select. */
  allowedProviders?: string[];
}

export interface RunResult {
  file: string | null;
  name: string;
  provider: string;
  model: string;
  host: string;
  dryRun: boolean;
  servedBy?: string;
  stopReason?: string | null;
  usage?: { inputTokens: number; outputTokens: number } | null;
  text?: string;
  output?: unknown;
  request?: unknown;
  diagnostics: Diagnostic[];
}

export interface CompiledFile {
  path: string;
  content: string;
}

export interface CompileResult {
  slug: string;
  files: CompiledFile[];
  diagnostics: Diagnostic[];
  description?: string;
  lint?: { score: number; errors: Array<{ code: string; message: string }>; warnings: Array<{ code: string; message: string }>; tokens: number };
}

export type Target = 'skill' | 'mcp' | 'json';

/** Parse and validate. Never throws for problems in the file. */
export function validate(text: string, opts?: SourceOptions): { ok: boolean; ast: Ast; format: Format | null; diagnostics: Diagnostic[] };
/** Parse into the canonical AST. Throws PromptelError when the file has errors. */
export function parse(text: string, opts?: SourceOptions): Ast;
export function analyze(text: string, opts?: SourceOptions): { ok: boolean; ast: Ast; format: Format | null; diagnostics: Diagnostic[]; locs: Map<string, { line: number; col: number }> };
/** The provider-neutral request with params filled in. Offline. */
export function render(text: string, params?: Record<string, unknown>, opts?: SourceOptions): { ast: Ast; params: Record<string, unknown>; request: Request; text: string; warnings: Diagnostic[] };
/** Render, call a model and check the answer. Throws PromptelError on any error. */
export function run(text: string, params?: Record<string, unknown>, opts?: RunOptions): Promise<RunResult>;
/** 0.3 compatibility: returns the parsed JSON output, or the answer text. */
export function executePrompt(text: string, params?: Record<string, unknown>, opts?: RunOptions): Promise<unknown>;
export function convert(text: string, to: Format, opts?: SourceOptions): { content: string; from: Format; to: Format; ast: Ast; warnings: Diagnostic[] };
export function compile(ast: Ast, target: Target, opts?: SourceOptions): CompileResult;
export function compileSource(text: string, target?: Target, opts?: SourceOptions): CompileResult;
export function paramsJsonSchema(ast: Ast): Record<string, unknown>;
export function skillDescription(ast: Ast): string;

export interface ProviderDefinition {
  name: string;
  aliases?: string[];
  keyEnvs: string[];
  defaultModel: string;
  baseURL?: string;
  needsKey?: boolean;
  create(options: { apiKey: string | null; baseURL: string | null; env: Record<string, string | undefined> }): {
    prepare(request: Request, model: string): { host: string; body: unknown; warnings: Diagnostic[] };
    send(prepared: { host: string; body: unknown }): Promise<{ text: string; stopReason: string | null; servedBy: string; usage: RunResult['usage']; warnings: Diagnostic[] }>;
  };
}

export function registerProvider(def: ProviderDefinition): void;
export function listProviders(): ProviderDefinition[];

export class PromptelError extends Error {
  readonly diagnostics: Diagnostic[];
  readonly code: string;
  readonly exitCode: number;
  readonly data?: unknown;
}

export const CODES: Readonly<Record<string, { title: string; severity: Severity; exit: number; cause: string; fix: string }>>;
export const EXIT: Readonly<{ OK: 0; INVALID: 1; USAGE: 2; EXTERNAL: 3; OUTPUT: 4 }>;
export const VERSION: string;
