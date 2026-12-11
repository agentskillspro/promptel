#!/usr/bin/env node
// Build the PyPI package (wheel + sdist) for promptel into dist/pypi/.
// The wheel is pure Python (py3-none-any): it carries the standalone bundle
// from scripts/build-dist.mjs and takes Node.js from nodejs-wheel-binaries.
//
//   node scripts/build-pypi.mjs   (needs python3 with the `build` module, or uvx/pipx)

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PY = path.join(ROOT, 'packages/pypi');
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const TREE = path.join(ROOT, 'dist', `promptel-${version}`);
if (!fs.existsSync(path.join(TREE, 'lib/promptel.mjs'))) execFileSync(process.execPath, [path.join(ROOT, 'scripts/build-dist.mjs')], { stdio: 'inherit' });

const init = path.join(PY, 'promptel/__init__.py');
fs.writeFileSync(init, fs.readFileSync(init, 'utf8').replace(/__version__ = ".*"/, `__version__ = "${version}"`));
const dist = path.join(PY, 'promptel/_dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(TREE, dist, { recursive: true });
// The Python package has its own launcher; the shell/cmd ones are not needed.
fs.rmSync(path.join(dist, 'bin'), { recursive: true, force: true });
fs.copyFileSync(path.join(ROOT, 'README.md'), path.join(PY, 'README.md'));
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(PY, 'LICENSE'));

const out = path.join(ROOT, 'dist/pypi');
fs.rmSync(out, { recursive: true, force: true });
const python = process.env.PYTHON || 'python3';
const attempts = [[python, ['-m', 'build', '--outdir', out, PY]], ['uvx', ['--from', 'build', 'pyproject-build', '--outdir', out, PY]], ['pipx', ['run', 'build', '--outdir', out, PY]]];
for (const [cmd, args] of attempts) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, SOURCE_DATE_EPOCH: process.env.SOURCE_DATE_EPOCH || '1767225600' } });
  if (r.status === 0) {
    console.log(`built ${fs.readdirSync(out).join(', ')} in ${path.relative(ROOT, out)}`);
    process.exit(0);
  }
}
console.error('could not build the PyPI package: install the `build` module (pip install build), uv or pipx');
process.exit(1);
