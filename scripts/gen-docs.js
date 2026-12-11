#!/usr/bin/env node
// Regenerates docs/errors.md (from src/errors.js) and docs/cli.md (from --help).
// `node scripts/gen-docs.js --check` exits 1 if either is out of date (used by tests).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES } from '../src/errors.js';
import { runCli } from '../src/cli/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function errorsMarkdown() {
  const lines = [
    '# Error codes',
    '',
    '<!-- Generated from src/errors.js by `npm run docs`. Do not edit by hand. -->',
    '',
    'Every diagnostic promptel reports has a code, a hint, and a link here. `promptel explain <code>` prints the same text.',
    '',
    '| Code | Severity | Exit | Title |',
    '| --- | --- | --- | --- |',
    ...Object.entries(CODES).map(([c, d]) => `| [${c}](#${c.toLowerCase()}) | ${d.severity} | ${d.exit} | ${d.title} |`),
    '',
  ];
  for (const [c, d] of Object.entries(CODES)) {
    lines.push(`## ${c}`, '', `**${d.title}** (${d.severity}, exit code ${d.exit})`, '', `Cause: ${d.cause}`, '', `Fix: ${d.fix}`, '');
  }
  return lines.join('\n');
}

async function help(argv) {
  let out = '';
  await runCli(argv, { stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} }, env: { NO_COLOR: '1' } });
  return out.trimEnd();
}

export async function cliMarkdown() {
  const commands = ['validate', 'render', 'run', 'convert', 'compile', 'init', 'setup', 'mcp', 'login', 'whoami', 'logout', 'share', 'shares', 'publish', 'guide', 'explain', 'schema', 'doctor'];
  const lines = ['# CLI reference', '', '<!-- Generated from the CLI\'s --help by `npm run docs`. Do not edit by hand. -->', '', '```text', await help(['--help']), '```', ''];
  for (const c of commands) lines.push(`## promptel ${c}`, '', '```text', await help([c, '--help']), '```', '');
  return lines.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const check = process.argv.includes('--check');
  const files = { 'docs/errors.md': errorsMarkdown(), 'docs/cli.md': await cliMarkdown() };
  let stale = false;
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(ROOT, rel);
    const current = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    if (current === content) continue;
    if (check) {
      console.error(`${rel} is out of date; run npm run docs`);
      stale = true;
    } else {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content);
      console.log(`wrote ${rel}`);
    }
  }
  process.exitCode = stale ? 1 : 0;
}
