// Every `promptel ...` command shown in the docs must run. Commands come from
// ```sh blocks in README.md, src/guide.md, skill/promptel/SKILL.md and docs/*.md,
// and from the `$ promptel` examples in every --help (via docs/cli.md).
// Each runs in a fresh sandbox seeded with the files the docs refer to.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli, tmpdir, write, ROOT, EXAMPLES } from './helpers.js';
import { convert } from '../src/core.js';

const SOURCES = ['README.md', 'src/guide.md', 'skill/promptel/SKILL.md', 'docs/cli.md', 'docs/errors.md'];

export function shellWords(s) {
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < s.length) cur += s[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

function commandsIn(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const cmds = [];
  const fence = /```(sh|bash|shell|text)?\n([\s\S]*?)```/g;
  for (const m of text.matchAll(fence)) {
    const lang = m[1] || '';
    for (let line of m[2].split('\n')) {
      line = line.trim();
      if (lang === 'text') {
        if (!line.startsWith('$ ')) continue;
        line = line.slice(2);
      } else if (!['sh', 'bash', 'shell'].includes(lang)) continue;
      line = line.replace(/\s+#\s.*$/, '').trim();
      if (/(^|\s)promptel\s/.test(line + ' ') && !/^(claude|codex|npm|npx|cp|pruf|serum)\b/.test(line)) cmds.push(line);
    }
  }
  return cmds;
}

function seed() {
  const dir = tmpdir('promptel-docs-');
  const ex = (f) => fs.readFileSync(path.join(EXAMPLES, f), 'utf8');
  write(dir, 'ticket.prompt', ex('support_ticket.prompt'));
  write(dir, 'support_ticket.prompt', ex('support_ticket.prompt'));
  write(dir, 'prompts/support.prompt', ex('support_ticket.prompt'));
  write(dir, 'prompts/greeting.prompt', 'prompt Greeting {\n  params {\n    name: string;\n  }\n\n  body {\n    text`Hello ${params.name}`;\n  }\n}\n');
  write(dir, 'invoice.prompt.yml', ex('invoice_extractor.prompt.yml'));
  write(dir, 'extract.prompt.yml', 'name: Extract\nparams:\n  text: string\nbody:\n  - text: "Extract: ${params.text}"\noutput:\n  format: json\n  schema:\n    fields: string[]\n');
  write(dir, 'ticket.prompt.yml', convert(ex('support_ticket.prompt'), 'yaml', { file: 'ticket.prompt' }).content);
  write(dir, 'invoice.txt', 'ACME Ltd, total 10.00');
  write(dir, 'ticket.txt', 'Login fails');
  write(dir, 'params.json', '{"ticket": "Login fails"}');
  return dir;
}

async function runDocCommand(line, baseDir) {
  const dir = path.join(tmpdir('promptel-doc-run-'), 'w');
  fs.cpSync(baseDir, dir, { recursive: true });
  // ticket-summary.prompt exists for commands that assume `promptel init TicketSummary` ran first.
  await cli(['init', 'TicketSummary'], { cwd: dir });
  let stdin;
  let cmd = line;
  const catPipe = /^cat\s+(\S+)\s*\|\s*(.*)$/.exec(cmd);
  if (catPipe) {
    stdin = fs.readFileSync(path.join(dir, catPipe[1]), 'utf8');
    cmd = catPipe[2];
  }
  cmd = cmd.replace(/\s*\|.*$/, '').replace(/\s*>\s*\S+\s*$/, '');
  const redirect = /\s*<\s*(\S+)\s*$/.exec(cmd);
  if (redirect) {
    stdin = fs.readFileSync(path.join(dir, redirect[1]), 'utf8');
    cmd = cmd.slice(0, redirect.index);
  }
  const words = shellWords(cmd);
  const env = { HOME: tmpdir(), ASP_CONFIG_DIR: tmpdir(), ASP_API_URL: 'http://127.0.0.1:9' };
  while (words.length && /^[A-Z_]+=/.test(words[0])) {
    const [k, v] = words.shift().split('=');
    env[k] = v === '...' ? 'test-key' : v;
  }
  if (words[0] !== 'promptel') return { skipped: true }; // e.g. printf ... | promptel login --key-stdin
  words.shift();
  // mcp is long-running; the account commands need a live API (covered by scripts/api-e2e.sh).
  if (['mcp', 'login', 'logout', 'whoami', 'shares'].includes(words[0])) return { skipped: true };
  // `run` with a real (or default) model would need a key and the network: check it as a dry run.
  const needsNetwork = words[0] === 'run' && !words.includes('mock') && !words.includes('--dry-run');
  if (needsNetwork || ['share', 'publish'].includes(words[0])) {
    if (!words.includes('--dry-run')) words.push('--dry-run');
    Object.assign(env, { ANTHROPIC_API_KEY: 'test', OPENAI_API_KEY: 'test', GROQ_API_KEY: 'test', ASP_API_KEY: 'test' });
  }
  return cli(words, { cwd: dir, env, stdin: stdin ?? '' });
}

test('every documented command runs', async () => {
  const base = seed();
  let count = 0;
  for (const file of SOURCES) {
    if (!fs.existsSync(path.join(ROOT, file))) continue;
    for (const line of commandsIn(file)) {
      const r = await runDocCommand(line, base);
      if (r.skipped) continue;
      count++;
      assert.equal(r.code, 0, `${file}: \`${line}\` exited ${r.code}\n${r.stdout.slice(0, 600)}\n${r.stderr.slice(0, 600)}`);
    }
  }
  assert.ok(count > 40, `only ${count} documented commands found`);
});

test('shell word splitting', () => {
  assert.deepEqual(shellWords(`a "b c" 'd e' --x="y \\"z\\""`), ['a', 'b c', 'd e', '--x=y "z"']);
  assert.deepEqual(shellWords('--set a=""'), ['--set', 'a=']);
});

test('every prompt example in the docs is valid', async () => {
  const { analyze } = await import('../src/core.js');
  let count = 0;
  for (const file of ['README.md', 'src/guide.md', 'skill/promptel/SKILL.md']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const m of text.matchAll(/```(prompt|yaml)\n([\s\S]*?)```/g)) {
      const src = m[2];
      if (m[1] === 'yaml' && !/^name:/m.test(src)) continue; // CI snippets, not prompts
      count++;
      const a = analyze(src, { format: m[1] === 'yaml' ? 'yaml' : 'prompt' });
      assert.deepEqual(a.diagnostics.filter((d) => d.severity === 'error'), [], `${file}: example ${count}`);
    }
  }
  assert.ok(count >= 4, `found ${count} prompt examples`);
});
