import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli/index.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXAMPLES = path.join(ROOT, 'examples');

class Sink {
  constructor() {
    this.data = '';
    this.isTTY = false;
  }
  write(s) {
    this.data += s;
    return true;
  }
}

/** Run the CLI in-process. Returns { code, stdout, stderr, json }. */
export async function cli(argv, { cwd = ROOT, env = {}, stdin, clients, fetch, sleep, now } = {}) {
  const stdout = new Sink();
  const stderr = new Sink();
  const code = await runCli(argv, {
    cwd,
    env: { PATH: process.env.PATH, HOME: os.tmpdir(), NO_COLOR: '1', PRUF_BIN: '/nonexistent-pruf', ...env },
    stdout,
    stderr,
    stdinText: stdin,
    clients,
    fetch,
    sleep,
    now,
  });
  let json = null;
  if (argv.includes('--json')) json = JSON.parse(stdout.data);
  return { code, stdout: stdout.data, stderr: stderr.data, json };
}

export function tmpdir(prefix = 'promptel-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function write(dir, name, content) {
  const p = path.join(dir, name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

export const MINIMAL = `prompt Hello {
  params { name: string; }
  body { text\`Hello \${params.name}\`; }
}
`;
