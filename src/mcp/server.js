// promptel as an MCP server (stdio).
//
// Tools: validate, render, run, convert, compile, guide. Each returns the same
// envelope as the CLI's --json output (as structuredContent and as text).
// Prompts: every valid prompt file under --dir is an MCP prompt; its params are
// the prompt's arguments. Resource: promptel://guide.
//
// The server only reads and writes inside --dir (PT006 otherwise), and `run`
// uses the offline mock provider unless the caller names a model.

import fs from 'node:fs';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ListToolsRequestSchema, CallToolRequestSchema, ListPromptsRequestSchema, GetPromptRequestSchema,
  ListResourcesRequestSchema, ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { analyze, load, render, convert } from '../core.js';
import { compile, skillDescription } from '../compile/index.js';
import { runPrompt } from '../run.js';
import { resolveParams, renderRequest } from '../lang/render.js';
import { coerceFromString, printType } from '../lang/types.js';
import { slugOf, setOwn } from '../ast.js';
import { diag, isError, PromptelError, EXIT } from '../errors.js';
import { envelope } from '../cli/output.js';
import { collectPromptFiles, display, writeOutput, packageFile, assertInside, readBounded } from '../cli/files.js';
import { ENVELOPE_SCHEMA } from '../schemas.js';
import { toJsonSchema } from '../lang/types.js';
import { VERSION } from '../version.js';

const SOURCE_PROPS = {
  path: { type: 'string', description: 'Prompt file path, relative to the server directory. Give exactly one of path or source.' },
  source: { type: 'string', description: 'Prompt source text (.prompt or YAML, detected automatically), instead of path. Give exactly one of path or source.' },
};

const MAX_SCAN_FILES = 2000;

export const TOOLS = [
  {
    name: 'validate',
    description: 'Check prompt files (.prompt / .prompt.yml) for syntax, type and reference errors. Pass a file or directory path (default: the whole server directory), or inline source. No network.',
    inputSchema: { type: 'object', properties: { ...SOURCE_PROPS, path: { type: 'string', description: 'File or directory, relative to the server directory. Default: "."' } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'render',
    description: 'Render a prompt with params into the exact request a model would receive (system, user message, settings, output schema). No network.',
    inputSchema: { type: 'object', properties: { ...SOURCE_PROPS, params: { type: 'object', description: 'Param values, e.g. {"ticket": "Login fails"}.' } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'run',
    description: 'Render a prompt and call a model. Uses the offline mock provider unless `model` is given; a real model (e.g. "anthropic/claude-sonnet-5-5") calls a paid API with keys from the server environment, so ask the user first.',
    inputSchema: {
      type: 'object',
      properties: {
        ...SOURCE_PROPS,
        params: { type: 'object' },
        model: { type: 'string', description: 'provider/model, or "mock" (default).' },
        dryRun: { type: 'boolean', description: 'Return the request without sending it.' },
      },
      additionalProperties: false,
    },
    annotations: { openWorldHint: true },
  },
  {
    name: 'convert',
    description: 'Convert a prompt between the .prompt and YAML formats (lossless). Returns the converted text.',
    inputSchema: { type: 'object', properties: { ...SOURCE_PROPS, to: { type: 'string', enum: ['prompt', 'yaml'] } }, required: ['to'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'compile',
    description: 'Compile a prompt into a Claude Agent Skill (SKILL.md), an MCP prompt definition, or JSON. Returns the file contents and a lint score; writes files only when outDir is given.',
    inputSchema: {
      type: 'object',
      properties: {
        ...SOURCE_PROPS,
        target: { type: 'string', enum: ['skill', 'mcp', 'json'], description: 'Default: skill.' },
        outDir: { type: 'string', description: 'Write the files under this directory (relative to the server directory).' },
        force: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'guide',
    description: 'The full promptel reference: language, commands, JSON output and error codes. Read it before writing a prompt file.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
];

function inside(root, p) {
  const abs = path.resolve(root, p);
  try {
    assertInside(root, abs);
  } catch (e) {
    if (e instanceof PromptelError) {
      throw new PromptelError(diag('PT006', `${p} is outside the server directory`, { hint: 'paths must stay inside the directory the server was started with (symlinks are followed)' }));
    }
    throw e;
  }
  return abs;
}

const MAX_SOURCE_BYTES = 1024 * 1024;

function readInput(root, args) {
  if (typeof args.source === 'string' && args.path) {
    throw new PromptelError(diag('PT002', 'pass either `path` or `source`, not both'));
  }
  if (typeof args.source === 'string') {
    if (args.source.length > MAX_SOURCE_BYTES) throw new PromptelError(diag('PT008', 'the prompt source is larger than 1 MB'));
    return { text: args.source, file: null };
  }
  if (!args.path) throw new PromptelError(diag('PT002', 'pass either `path` (a prompt file in the server directory) or `source` (the prompt text)'));
  const abs = inside(root, args.path);
  return { text: readBounded(abs, { label: args.path, max: MAX_SOURCE_BYTES }), file: display(abs, root) };
}

/** Check arguments against the tool's declared input schema (names, types, required, exclusivity). */
function checkArgs(name, args) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return;
  const props = tool.inputSchema.properties || {};
  for (const [k, v] of Object.entries(args)) {
    if (!Object.hasOwn(props, k)) {
      throw new PromptelError(diag('PT002', `unknown argument \`${k}\` for ${name}`, { hint: `arguments: ${Object.keys(props).join(', ') || 'none'}` }));
    }
    const want = props[k].type;
    const got = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
    if (want && want !== got) {
      throw new PromptelError(diag('PT002', `argument \`${k}\` should be ${want === 'object' ? 'an object' : `a ${want}`}, got ${got}`));
    }
    if (props[k].enum && !props[k].enum.includes(v)) {
      throw new PromptelError(diag('PT002', `argument \`${k}\` should be one of ${props[k].enum.join(', ')}`));
    }
  }
  for (const r of tool.inputSchema.required || []) {
    if (!Object.hasOwn(args, r)) throw new PromptelError(diag('PT002', `missing argument \`${r}\` for ${name}`));
  }
  if (args.path != null && args.source != null) throw new PromptelError(diag('PT002', 'pass either `path` or `source`, not both'));
}

/** Execute a tool. Returns an envelope (never throws). */
export async function callTool(name, args = {}, { root, env = process.env, allowLive = false } = {}) {
  try {
    checkArgs(name, args);
    switch (name) {
      case 'validate': {
        if (typeof args.source === 'string') {
          const a = analyze(args.source, {});
          return envelope('validate', { data: { files: [{ file: null, format: a.format, name: a.ast.name, ok: a.ok }] }, diagnostics: a.diagnostics });
        }
        const target = inside(root, args.path || '.');
        const { files } = collectPromptFiles([target], root);
        if (!files.length) return envelope('validate', { data: { files: [] }, diagnostics: [diag('PT001', `no prompt files found in ${args.path || '.'}`)] });
        const diagnostics = [];
        const results = [];
        for (const abs of files.slice(0, MAX_SCAN_FILES)) {
          const file = display(abs, root);
          try {
            assertInside(root, abs);
            const a = analyze(readBounded(abs, { label: file, max: MAX_SOURCE_BYTES }), { file });
            diagnostics.push(...a.diagnostics);
            results.push({ file, format: a.format, name: a.ast.name, ok: a.ok });
          } catch (e) {
            if (!(e instanceof PromptelError)) throw e;
            diagnostics.push(...e.diagnostics.map((d) => ({ ...d, file })));
            results.push({ file, format: null, name: null, ok: false });
          }
        }
        if (files.length > MAX_SCAN_FILES) diagnostics.push(diag('PT008', `only the first ${MAX_SCAN_FILES} of ${files.length} prompt files were checked`, { severity: 'warning' }));
        return envelope('validate', { data: { files: results }, diagnostics });
      }
      case 'render': {
        const { text, file } = readInput(root, args);
        const r = render(text, args.params || {}, { file });
        return envelope('render', { data: { file, name: r.ast.name, request: r.request, text: r.text }, diagnostics: r.warnings });
      }
      case 'run': {
        const { text, file } = readInput(root, args);
        const model = args.model || 'mock';
        if (model !== 'mock' && !allowLive && !args.dryRun) {
          throw new PromptelError(diag('PT408', `model "${model}" would call a paid API, and this server only runs the mock model`));
        }
        const r = await runPrompt(text, args.params || {}, { file, model, dryRun: !!args.dryRun, env });
        return envelope('run', { data: r.data, diagnostics: r.diagnostics });
      }
      case 'convert': {
        const { text, file } = readInput(root, args);
        const r = convert(text, args.to, { file });
        return envelope('convert', { data: { file, from: r.from, to: r.to, content: r.content }, diagnostics: r.warnings.filter((d) => !isError(d)) });
      }
      case 'compile': {
        const { text, file } = readInput(root, args);
        const a = load(text, { file });
        const c = compile(a.ast, args.target || 'skill', { file });
        const out = [];
        let written = false;
        if (args.outDir && !c.diagnostics.some(isError)) {
          const dir = inside(root, args.outDir);
          for (const f of c.files) {
            const w = writeOutput(path.join(dir, f.path), f.content, { force: !!args.force, cwd: root, allowGenerated: true, within: root });
            out.push({ path: w.path, bytes: w.bytes, content: f.content });
          }
          written = true;
        } else for (const f of c.files) out.push({ path: f.path, bytes: Buffer.byteLength(f.content), content: f.content });
        return envelope('compile', { data: { target: args.target || 'skill', slug: c.slug, files: out, lint: c.lint || null, written }, diagnostics: c.diagnostics });
      }
      case 'guide':
        return envelope('guide', { data: { markdown: fs.readFileSync(packageFile('src/guide.md'), 'utf8') }, diagnostics: [] });
      default:
        return envelope(name, { data: null, diagnostics: [diag('PT002', `unknown tool ${name}`)] });
    }
  } catch (e) {
    if (e instanceof PromptelError) return envelope(name, { data: e.data ?? null, diagnostics: e.diagnostics });
    return envelope(name, { data: null, diagnostics: [diag('PT000', `internal error: ${e.message}`)] });
  }
}

/** Valid prompt files under root, as MCP prompts. */
export function listPromptFiles(root) {
  const { files } = collectPromptFiles([root], root);
  const seen = new Map();
  const prompts = [];
  for (const abs of files.slice(0, MAX_SCAN_FILES)) {
    if (path.relative(root, abs).split(path.sep).length > 4) continue;
    let text;
    try {
      assertInside(root, abs);
      text = readBounded(abs, { max: MAX_SOURCE_BYTES });
    } catch {
      continue;
    }
    const a = analyze(text, { file: display(abs, root) });
    if (!a.ok) continue;
    let name = slugOf(a.ast);
    const n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    if (n > 1) name = `${name}-${n}`;
    prompts.push({ name, abs, ast: a.ast, file: display(abs, root) });
  }
  return prompts;
}

const { $schema: _s, $id: _i, ...ENVELOPE_OUTPUT } = ENVELOPE_SCHEMA;

export function createServer({ dir, env = process.env, allowLive = false } = {}) {
  const root = path.resolve(dir || process.cwd());
  const server = new Server(
    { name: 'promptel', version: VERSION },
    {
      capabilities: { tools: {}, prompts: {}, resources: {} },
      instructions: 'promptel validates, renders, runs and compiles typed prompt files (.prompt / .prompt.yml). Call `guide` before writing one. Every tool returns {ok, data, errors[{code,message,hint}], warnings, next}. `run` uses an offline mock model unless you pass `model`.',
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
      ...t,
      ...(t.name === 'run' && !allowLive ? { description: t.description.replace(/ Uses the offline mock[^]*$/, ' This server only runs the offline mock model (started without --allow-live); pass dryRun to preview a real request.') } : {}),
      outputSchema: ENVELOPE_OUTPUT,
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const env2 = await callTool(req.params.name, req.params.arguments || {}, { root, env, allowLive });
    return {
      content: [{ type: 'text', text: JSON.stringify(env2, null, 2) }],
      structuredContent: env2,
      isError: !env2.ok,
    };
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: listPromptFiles(root).map((p) => ({
      name: p.name,
      title: p.ast.meta.title || p.ast.name,
      description: skillDescription(p.ast) || `${p.ast.name} (${p.file})`,
      arguments: p.ast.params.map((x) => ({
        name: x.name,
        description: [x.description, `Type: ${printType(x.type)}.`, x.default !== null ? `Default: ${JSON.stringify(x.default)}.` : null].filter(Boolean).join(' '),
        required: x.required,
      })),
    })),
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (req) => {
    const p = listPromptFiles(root).find((x) => x.name === req.params.name);
    if (!p) throw new Error(`unknown prompt ${req.params.name}`);
    const raw = req.params.arguments || {};
    const params = {};
    for (const [k, v] of Object.entries(raw)) {
      const decl = p.ast.params.find((x) => x.name === k);
      if (!decl) {
        setOwn(params, k, v);
        continue;
      }
      const r = coerceFromString(decl.type, String(v));
      if (r.error) throw new Error(`argument ${k}: ${r.error}`);
      setOwn(params, k, r.value);
    }
    const resolved = resolveParams(p.ast, params, { file: p.file });
    const err = resolved.diagnostics.find(isError);
    if (err) throw new Error(`${err.code}: ${err.message}`);
    const request = renderRequest(p.ast, resolved.values, { file: p.file });
    const user = request.messages.map((m) => m.content).join('\n\n');
    let text = request.system ? `Instructions:\n${request.system}\n\n${user}` : user;
    if (p.ast.output.format === 'json') {
      text += p.ast.output.schema
        ? `\n\nRespond with only JSON that matches this schema:\n${JSON.stringify(toJsonSchema(p.ast.output.schema))}`
        : '\n\nRespond with only a valid JSON value.';
    } else if (p.ast.output.format === 'markdown') text += '\n\nRespond in Markdown.';
    return {
      description: skillDescription(p.ast) || p.ast.name,
      messages: [{ role: 'user', content: { type: 'text', text } }],
    };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: 'promptel://guide', name: 'promptel guide', mimeType: 'text/markdown', description: 'The full promptel reference.' }],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri !== 'promptel://guide') throw new Error(`unknown resource ${req.params.uri}`);
    return { contents: [{ uri: 'promptel://guide', mimeType: 'text/markdown', text: fs.readFileSync(packageFile('src/guide.md'), 'utf8') }] };
  });

  return server;
}

export async function startStdioServer({ dir, env, allowLive = false } = {}) {
  const server = createServer({ dir, env, allowLive });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`promptel MCP server ${VERSION} serving ${path.resolve(dir || process.cwd())}${allowLive ? ' (live models allowed)' : ' (mock model only)'}\n`);
  return server;
}

export { EXIT };
