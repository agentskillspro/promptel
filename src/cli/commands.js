// Command implementations. Each returns a result:
//   { data, diagnostics, next, text?, exit? }
// `text` is what text mode prints to stdout; --json prints the envelope instead.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { analyze, load, render as renderCore, convert as convertCore } from '../core.js';
import { compile, TARGETS, paramsJsonSchema } from '../compile/index.js';
import { runPrompt } from '../run.js';
import { listProviders, keyFor, resolveTarget } from '../providers/index.js';
import { CODES, EXIT, diag, isError, PromptelError } from '../errors.js';
import { toJsonSchema, printType } from '../lang/types.js';
import { kebab, slugOf, NAME_RE } from '../ast.js';
import { formatFromFilename } from '../source/index.js';
import { VERSION } from '../version.js';
import { readPromptFile, collectPromptFiles, writeOutput, display, packageFile } from './files.js';
import { collectParams, paramFlags } from './params.js';
import { shq } from './output.js';
import { AST_SCHEMA, ENVELOPE_SCHEMA } from '../schemas.js';

const sampleSets = (ast) =>
  ast.params.filter((p) => p.required).map((p) => `--set ${p.name}=${shq(sampleValue(p))}`).join(' ');

function sampleValue(p) {
  switch (p.type.kind) {
    case 'enum': return p.type.values[0];
    case 'number':
    case 'integer': return '1';
    case 'boolean': return 'true';
    case 'array': return p.type.items.kind === 'enum' ? p.type.items.values[0] : 'a,b';
    case 'object': return '{}';
    default: return `example ${p.name}`;
  }
}

// --- validate ------------------------------------------------------------------

export async function cmdValidate(paths, opts, io) {
  const targets = paths && paths.length ? paths : ['.'];
  const { files, missing } = collectPromptFiles(targets, io.cwd);
  const diagnostics = missing.map((m) => diag('PT001', `no such file or directory: ${m}`));
  if (!files.length) {
    if (!missing.length) {
      diagnostics.push(diag('PT001', `no prompt files found in ${targets.join(', ')}`, {
        hint: 'prompt files end in .prompt or .prompt.yml; create one with `promptel init MyPrompt`',
      }));
    }
    return { data: { files: [], summary: { files: 0, ok: 0, failed: 0, errors: diagnostics.length, warnings: 0 } }, diagnostics, exit: EXIT.USAGE };
  }
  const results = [];
  for (const abs of files) {
    const file = display(abs, io.cwd);
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch (e) {
      diagnostics.push(diag('PT001', `cannot read ${file}: ${e.code || e.message}`, { file }));
      results.push({ file, format: null, name: null, ok: false, errors: 1, warnings: 0 });
      continue;
    }
    const a = analyze(text, { file });
    // --strict: warnings count as errors everywhere (envelope, summary, exit code).
    const ds = opts.strict ? a.diagnostics.map((d) => (isError(d) ? d : { ...d, severity: 'error', message: `${d.message} (an error under --strict)` })) : a.diagnostics;
    diagnostics.push(...ds);
    results.push({
      file,
      format: a.format,
      name: a.ast.name,
      ok: !ds.some(isError),
      errors: ds.filter(isError).length,
      warnings: ds.filter((d) => !isError(d)).length,
    });
  }
  let exit = null;
  if (diagnostics.some(isError) && diagnostics.filter(isError).every((d) => d.code.startsWith('PT8'))) exit = EXIT.INVALID;
  const summary = {
    files: results.length,
    ok: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    errors: diagnostics.filter(isError).length,
    warnings: diagnostics.filter((d) => !isError(d)).length,
  };
  const next = [];
  const firstErr = diagnostics.find(isError);
  if (firstErr) next.push(`promptel explain ${firstErr.code}`);
  else if (results.length === 1) {
    const a = analyze(fs.readFileSync(path.resolve(io.cwd, results[0].file), 'utf8'), { file: results[0].file });
    const sets = sampleSets(a.ast);
    next.push(`promptel render ${shq(results[0].file)}${sets ? ' ' + sets : ''} --json`);
    next.push(`promptel compile ${shq(results[0].file)} --target skill --stdout --json`);
  }
  const lines = results.map((r) => `${r.ok ? 'ok  ' : 'FAIL'}  ${r.file}${r.errors || r.warnings ? `  (${r.errors} error${r.errors === 1 ? '' : 's'}, ${r.warnings} warning${r.warnings === 1 ? '' : 's'})` : ''}`);
  lines.push('', `${summary.ok}/${summary.files} valid, ${summary.errors} error${summary.errors === 1 ? '' : 's'}, ${summary.warnings} warning${summary.warnings === 1 ? '' : 's'}`);
  return { data: { files: results, summary }, diagnostics, next, text: lines.join('\n') + '\n', exit };
}

// --- render ----------------------------------------------------------------------

export async function cmdRender(file, opts, io) {
  const f = readPromptFile(file, io.cwd);
  const a = load(f.text, { file: f.file });
  const params = await collectParams(a.ast, opts, io);
  const r = renderCore(f.text, params, { file: f.file });
  const data = { file: f.file, name: r.ast.name, params: r.params, request: r.request, text: r.text };
  let text;
  if (opts.text) text = r.text + '\n';
  else {
    const parts = [];
    if (r.request.system) parts.push(`--- system ---\n${r.request.system}`);
    parts.push(`--- user ---\n${r.text}`);
    const s = r.request.settings;
    if (Object.keys(s).length) parts.push(`--- settings ---\n${Object.entries(s).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}`);
    if (r.request.output.format !== 'text') {
      parts.push(`--- output ---\nformat: ${r.request.output.format}${r.request.output.schema ? `\nschema: ${printType(r.ast.output.schema)}` : ''}`);
    }
    text = parts.join('\n\n') + '\n';
  }
  const flags = paramFlags(opts);
  const next = [`promptel run ${shq(f.file)}${flags ? ' ' + flags : ''} --model mock --json`];
  if (opts.stdinParam || opts.params === '-') next[0] += '   # pipe the same input on stdin again';
  return { data, diagnostics: r.warnings, next, text };
}

// --- run ---------------------------------------------------------------------------

export async function cmdRun(file, opts, io) {
  const f = readPromptFile(file, io.cwd);
  const a = load(f.text, { file: f.file });
  const params = await collectParams(a.ast, opts, io);
  let mockResponse = opts.mockResponse;
  if (mockResponse != null && mockResponse.startsWith('@')) {
    try {
      mockResponse = fs.readFileSync(path.resolve(io.cwd, mockResponse.slice(1)), 'utf8');
    } catch {
      throw new PromptelError(diag('PT001', `cannot read ${mockResponse.slice(1)}`));
    }
  }
  const flags = paramFlags(opts);
  const retry = `promptel run ${shq(f.file)}${flags ? ' ' + flags : ''} --model mock --json`;
  let r;
  try {
    r = await runPrompt(f.text, params, {
      file: f.file,
      model: opts.model,
      provider: opts.provider,
      baseUrl: opts.baseUrl,
      dryRun: opts.dryRun,
      mockResponse,
      env: io.env,
      clients: io.clients,
    });
  } catch (e) {
    if (e instanceof PromptelError && ['PT401', 'PT403'].includes(e.code)) {
      e.next = [retry + (opts.stdinParam || opts.params === '-' ? '   # pipe the same input on stdin again' : ''), 'promptel doctor --json'];
    }
    throw e;
  }
  let text;
  if (r.data.dryRun) {
    text = `would send to ${r.data.host} (${r.data.provider}/${r.data.model}, chosen by ${r.data.selectedBy}):\n${JSON.stringify(r.data.request, null, 2)}\n`;
  } else if (r.data.output != null) {
    text = JSON.stringify(r.data.output, null, 2) + '\n';
  } else {
    text = r.data.text.endsWith('\n') ? r.data.text : r.data.text + '\n';
  }
  const next = [];
  if (r.data.provider === 'mock' && !r.data.dryRun) {
    r.data.note = 'This answer came from the offline mock model and only shows that the pipeline works. A real model needs a provider key in the environment (see promptel doctor).';
  }
  const outErr = r.diagnostics.find((d) => d.code === 'PT502');
  if (outErr) next.push(`promptel schema output ${shq(f.file)} --json`);
  return { data: r.data, diagnostics: r.diagnostics, next, text, raw: opts.raw };
}

// --- convert -------------------------------------------------------------------------

export async function cmdConvert(file, opts, io) {
  const f = readPromptFile(file, io.cwd);
  const a = load(f.text, { file: f.file });
  if (opts.check && opts.to && opts.to !== a.format) {
    throw new PromptelError(diag('PT002', `--check compares ${f.file} with its own (${a.format}) format, so it cannot be combined with --to ${opts.to}`, {
      hint: `check formatting with: promptel convert ${shq(f.file)} --check; convert with: promptel convert ${shq(f.file)} --to ${opts.to} -o <new file>`,
    }));
  }
  const to = opts.to || (opts.check ? a.format : a.format === 'yaml' ? 'prompt' : 'yaml');
  const r = convertCore(f.text, to, { file: f.file });
  const diagnostics = r.warnings.filter((d) => !isError(d));
  if (opts.check) {
    const same = r.content === f.text;
    if (!same) {
      diagnostics.push(diag('PT110', `${f.file} is not in canonical ${to} form`, {
        file: f.file, hint: `rewrite it with: promptel convert ${shq(f.file)} --to ${to} -o ${shq(f.file)} --force`,
      }));
    }
    return { data: { file: f.file, from: r.from, to, canonical: same }, diagnostics, text: same ? `${f.file} is canonical\n` : '' };
  }
  let written = null;
  if (opts.output) {
    const out = path.resolve(io.cwd, opts.output);
    const fmt = formatFromFilename(out);
    if (fmt && fmt !== to) {
      diagnostics.push(diag('PT802', `writing ${to} to a file named like ${fmt}`, { severity: 'warning', hint: to === 'yaml' ? 'name YAML prompts *.prompt.yml' : 'name DSL prompts *.prompt' }));
    }
    // Rewriting a file in its own format is formatting; converting it in place needs --force.
    const w = writeOutput(out, r.content, { force: opts.force || (out === f.abs && to === a.format), cwd: io.cwd });
    written = w.path;
  }
  const next = written ? [`promptel validate ${shq(written)} --json`] : [];
  return {
    data: { file: f.file, from: r.from, to, content: r.content, written },
    diagnostics,
    next,
    text: written ? `wrote ${written}\n` : r.content,
  };
}

// --- compile ---------------------------------------------------------------------------

function findPruf(env) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['pruf'], { encoding: 'utf8', env });
  return r.status === 0 ? r.stdout.split('\n')[0].trim() : null;
}

export function runPruf(dir, mode, env) {
  if (mode === 'off') return null;
  let cmd;
  let args;
  if (mode === 'npx') {
    cmd = 'npx';
    args = ['-y', '@agentskillspro/pruf@0', 'check', dir, '--json'];
  } else {
    const bin = env.PRUF_BIN || findPruf(env);
    if (!bin) return { ran: false, reason: 'pruf is not installed (https://pruf.agentskillspro.com); promptel used its built-in copy of pruf\'s rules' };
    cmd = bin;
    args = ['check', dir, '--json'];
  }
  // pruf gets a minimal environment: no provider or AgentSkillsPro keys.
  const minimal = { PATH: env.PATH || '', HOME: env.HOME || '', ...(env.SystemRoot ? { SystemRoot: env.SystemRoot } : {}) };
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: minimal, timeout: 60000 });
  if (r.error || r.stdout.trim() === '') {
    return { ran: false, reason: `pruf did not run: ${r.error ? r.error.message : (r.stderr || '').trim().slice(0, 200)}` };
  }
  try {
    const report = JSON.parse(r.stdout);
    const first = Array.isArray(report) ? report[0] : report;
    return {
      ran: true,
      ok: !!(first && first.valid && (!first.errors || first.errors.length === 0)),
      score: first ? first.quality_score : null,
      errors: first ? first.errors || [] : [],
      warnings: first ? first.warnings || [] : [],
    };
  } catch {
    return { ran: false, reason: 'pruf output was not JSON' };
  }
}

export async function cmdCompile(file, opts, io) {
  const f = readPromptFile(file, io.cwd);
  const a = load(f.text, { file: f.file });
  const target = opts.target || 'skill';
  if (!TARGETS.includes(target)) throw new PromptelError(diag('PT002', `--target must be one of ${TARGETS.join(', ')}`));
  const c = compile(a.ast, target, { file: f.file });
  const diagnostics = [...a.diagnostics.filter((d) => !isError(d)), ...c.diagnostics];
  const outDir = path.resolve(io.cwd, opts.output || (target === 'skill' ? 'skills' : '.'));
  const files = [];
  if (opts.stdout) {
    for (const x of c.files) files.push({ path: x.path, bytes: Buffer.byteLength(x.content), content: x.content });
  } else if (!diagnostics.some(isError)) {
    for (const x of c.files) {
      const w = writeOutput(path.join(outDir, x.path), x.content, { force: opts.force, cwd: io.cwd, allowGenerated: true, within: outDir });
      files.push({ path: w.path, bytes: w.bytes, ...(w.unchanged ? { unchanged: true } : {}) });
    }
  }
  let pruf = null;
  if (target === 'skill' && !opts.stdout && files.length) {
    pruf = runPruf(path.join(outDir, c.slug), opts.pruf || 'auto', io.env);
    if (pruf && pruf.ran && !pruf.ok) {
      diagnostics.push(diag('PT607', `pruf found ${pruf.errors.length} error(s) in the compiled skill`, {
        hint: pruf.errors.map((e) => `${e.code}: ${e.message}`).join('; ').slice(0, 300) || 'run pruf check on the output directory',
      }));
    }
  }
  const data = { target, slug: c.slug, file: f.file, files };
  if (c.lint) data.lint = c.lint;
  if (target === 'skill') data.pruf = pruf;
  const next = [];
  if (target === 'skill' && files.length && !opts.stdout) {
    const dir = display(path.join(outDir, c.slug), io.cwd);
    next.push(`pruf check ${shq(dir)}`);
    next.push(`cp -r ${shq(dir)} .claude/skills/   # install it for Claude Code in this project`);
  }
  let text;
  if (opts.stdout) text = c.files.map((x) => x.content).join('\n');
  else {
    text = files.map((x) => `${x.unchanged ? 'unchanged' : 'wrote'} ${x.path} (${x.bytes} bytes)`).join('\n') + '\n';
    if (c.lint) text += `skill lint score: ${c.lint.score}/100${pruf && pruf.ran ? `, pruf score: ${pruf.score}/100` : ''}\n`;
  }
  return { data, diagnostics, next, text };
}

// --- init ---------------------------------------------------------------------------------

function initTemplate(name, format) {
  const slugText = kebab(name).replace(/-/g, ' ');
  if (format === 'yaml') {
    const q = (s) => JSON.stringify(s);
    return `name: ${q(name)}
meta:
  title: ${q(slugText.charAt(0).toUpperCase() + slugText.slice(1))}
  description: Describe what this prompt does in one sentence.
  useWhen: ${q(`the user asks for ${slugText}`)}
context:
  role: You are a helpful assistant. Be concise and accurate.
params:
  input:
    type: string
    description: The text to work on.
  tone:
    type: '"neutral" | "friendly" | "formal"'
    default: neutral
body:
  - text: |-
      Do the task on the following input, in a \${params.tone} tone:

      \${params.input}
`;
  }
  return `prompt ${name} {
  meta {
    title: "${slugText.charAt(0).toUpperCase() + slugText.slice(1)}";
    description: "Describe what this prompt does in one sentence.";
    useWhen: "the user asks for ${slugText}";
  }

  context {
    role: "You are a helpful assistant. Be concise and accurate.";
  }

  params {
    /// The text to work on.
    input: string;
    tone: "neutral" | "friendly" | "formal" = "neutral";
  }

  body {
    text\`
      Do the task on the following input, in a \${params.tone} tone:

      \${params.input}
    \`;
  }
}
`;
}

export async function cmdInit(name, opts, io) {
  const promptName = name || 'MyPrompt';
  if (!NAME_RE.test(promptName)) {
    throw new PromptelError(diag('PT109', `invalid prompt name \`${promptName}\``, { hint: 'use letters, digits and underscores, starting with a letter, e.g. TicketSummary' }));
  }
  const format = opts.format === 'yaml' || opts.format === 'yml' ? 'yaml' : 'prompt';
  const fileName = opts.output || `${kebab(promptName)}${format === 'yaml' ? '.prompt.yml' : '.prompt'}`;
  if (opts.stdout) {
    const content = initTemplate(promptName, format);
    return { data: { file: null, name: promptName, format, content }, diagnostics: [], next: [], text: content };
  }
  const abs = path.resolve(io.cwd, fileName);
  const w = writeOutput(abs, initTemplate(promptName, format), { force: opts.force, cwd: io.cwd });
  return {
    data: { file: w.path, name: promptName, format },
    diagnostics: [],
    next: [`promptel validate ${shq(w.path)} --json`, `promptel render ${shq(w.path)} --set input=${shq('Hello world')} --json`],
    text: `wrote ${w.path}\nnext: edit it, then run promptel validate ${shq(w.path)}\n`,
  };
}

// --- setup -----------------------------------------------------------------------------------

export async function cmdSetup(opts, io) {
  const skill = fs.readFileSync(packageFile('skill/promptel/SKILL.md'), 'utf8');
  const home = io.env.HOME || os.homedir();
  const base = opts.user ? path.join(home, '.claude', 'skills') : path.resolve(io.cwd, opts.dir || path.join('.claude', 'skills'));
  const dest = path.join(base, 'promptel', 'SKILL.md');
  const w = writeOutput(dest, skill, { force: opts.force, cwd: io.cwd, allowGenerated: true });
  const files = [{ path: w.path, bytes: w.bytes, ...(w.unchanged ? { unchanged: true } : {}) }];
  if (opts.agentsMd) {
    const agents = path.resolve(io.cwd, 'AGENTS.md');
    const section = '\n## Prompt files (promptel)\n\nPrompts in this repo are `.prompt` / `.prompt.yml` files. Use the promptel CLI with `--json`:\n`promptel validate . --json`, `promptel render <file> --set k=v --json`, `promptel run <file> --model mock --json` (offline).\nRun `promptel guide` for the full reference.\n';
    const existing = fs.existsSync(agents) ? fs.readFileSync(agents, 'utf8') : '';
    if (!existing.includes('## Prompt files (promptel)')) {
      fs.writeFileSync(agents, existing + section);
      files.push({ path: display(agents, io.cwd), bytes: Buffer.byteLength(section), appended: true });
    }
  }
  return {
    data: { files, scope: opts.user ? 'user' : 'project' },
    diagnostics: [],
    next: ['promptel guide'],
    text: files.map((x) => `${x.unchanged ? 'unchanged' : x.appended ? 'updated' : 'installed'} ${x.path}`).join('\n') + '\n',
  };
}

// --- guide / explain / schema / doctor ---------------------------------------------------------

export async function cmdGuide() {
  const md = fs.readFileSync(packageFile('src/guide.md'), 'utf8');
  return { data: { markdown: md }, diagnostics: [], text: md };
}

export async function cmdExplain(code, opts) {
  if (opts.all || !code) {
    const all = Object.entries(CODES).map(([c, d]) => ({ code: c, ...d }));
    return {
      data: { codes: all },
      diagnostics: [],
      text: all.map((d) => `${d.code}  ${d.severity.padEnd(7)}  exit ${d.exit}  ${d.title}`).join('\n') + '\n',
    };
  }
  const key = String(code).toUpperCase();
  const d = CODES[key];
  if (!d) throw new PromptelError(diag('PT007', `unknown error code ${code}`));
  const data = { code: key, ...d, docs: `https://promptel.agentskillspro.com/docs/errors/#${key.toLowerCase()}` };
  return {
    data,
    diagnostics: [],
    text: `${key}: ${d.title} (${d.severity}, exit code ${d.exit})\n\nCause: ${d.cause}\nFix:   ${d.fix}\nDocs:  ${data.docs}\n`,
  };
}

export async function cmdSchema(what, file, opts, io) {
  let schema;
  if (what === 'ast') schema = AST_SCHEMA;
  else if (what === 'envelope') schema = ENVELOPE_SCHEMA;
  else if (what === 'params' || what === 'output') {
    if (!file) throw new PromptelError(diag('PT002', `schema ${what} needs a prompt file`, { hint: `promptel schema ${what} <file>` }));
    const f = readPromptFile(file, io.cwd);
    const a = load(f.text, { file: f.file });
    if (what === 'params') schema = paramsJsonSchema(a.ast);
    else schema = a.ast.output.schema ? toJsonSchema(a.ast.output.schema) : null;
    if (!schema) throw new PromptelError(diag('PT207', `${f.file} has no output schema`, { hint: 'add output { format: "json"; schema: { ... }; }' }));
  } else {
    throw new PromptelError(diag('PT002', `unknown schema \`${what}\``, { hint: 'choose ast, envelope, params <file> or output <file>' }));
  }
  return { data: { schema }, diagnostics: [], text: JSON.stringify(schema, null, 2) + '\n' };
}

export async function cmdDoctor(opts, io) {
  const env = io.env;
  const providers = listProviders().map((p) => {
    const { from } = keyFor(p, env);
    return {
      name: p.name,
      ready: p.name === 'openai-compatible' ? !!env.PROMPTEL_BASE_URL : p.name === 'mock' || !p.needsKey || !!from,
      ...(p.name === 'openai-compatible' && !env.PROMPTEL_BASE_URL ? { needs: 'PROMPTEL_BASE_URL or --base-url' } : {}),
      keyEnv: p.keyEnvs[0] || null,
      keyFound: from,
      defaultModel: p.defaultModel,
      baseURL: p.baseURL || null,
    };
  });
  const prufBin = env.PRUF_BIN || findPruf(env);
  let prufVersion = null;
  if (prufBin) {
    const minimal = { PATH: env.PATH || '', HOME: env.HOME || '' };
    const r = spawnSync(prufBin, ['--version'], { encoding: 'utf8', env: minimal, timeout: 10000 });
    prufVersion = r.status === 0 ? r.stdout.trim().split('\n')[0].slice(0, 80) : null;
  }
  const { cloudConfig } = await import('../cloud/config.js');
  const cloud = cloudConfig(env);
  const data = {
    promptel: VERSION,
    node: process.versions.node,
    providers,
    defaultSelection: defaultSelection(env),
    pruf: { available: !!prufBin, path: prufBin, version: prufVersion },
    cloud: { url: cloud.url, signedIn: !!cloud.apiKey, keySource: cloud.keySource },
  };
  const lines = [
    `promptel ${VERSION} on Node ${process.versions.node}`,
    '',
    'providers:',
    ...providers.map((p) => `  ${p.ready ? 'ready  ' : 'no key '} ${p.name.padEnd(18)} default model ${p.defaultModel}${p.keyEnv ? `  (${p.keyEnv})` : ''}`),
    '',
    `pruf: ${prufBin ? `${prufVersion || 'found'} at ${prufBin}` : 'not installed (compile uses its built-in copy of pruf\'s rules)'}`,
    `AgentSkillsPro: ${cloud.url} (${cloud.apiKey ? `signed in via ${cloud.keySource}` : 'not signed in; needed only for share and publish'})`,
  ];
  return { data, diagnostics: [], text: lines.join('\n') + '\n' };
}

/** What `run` would use without --model, by the same rules (null if nothing is configured). */
function defaultSelection(env) {
  try {
    const t = resolveTarget({}, null, env);
    return `${t.provider}/${t.model}`;
  } catch {
    return null;
  }
}

export { slugOf };
