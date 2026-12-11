#!/usr/bin/env node
// Build the standalone promptel distribution that every non-npm channel
// installs (PyPI, Homebrew, Scoop, Docker, AUR, the GitHub release):
//
//   dist/promptel-<version>/
//     bin/promptel, bin/promptel.cmd   launchers (need Node.js 22.15+)
//     lib/promptel.mjs                 the whole CLI and its dependencies, one file
//     src/guide.md, skill/promptel/SKILL.md, package.json, README.md, LICENSE, CHANGELOG.md
//   dist/promptel-<version>.tgz        the same tree, reproducible
//
//   node scripts/build-dist.mjs [--out dist]

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const OUT = path.resolve(outArg > 0 ? process.argv[outArg + 1] : path.join(ROOT, 'dist'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = `promptel-${pkg.version}`;
const TREE = path.join(OUT, NAME);

fs.rmSync(TREE, { recursive: true, force: true });
fs.mkdirSync(path.join(TREE, 'lib'), { recursive: true });

await build({
  entryPoints: [path.join(ROOT, 'bin/promptel.js')],
  outfile: path.join(TREE, 'lib/promptel.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minifySyntax: true,
  minifyWhitespace: true,
  legalComments: 'none',
  // Some dependencies are CommonJS and call require() for Node built-ins.
  banner: { js: "import { createRequire as __promptelRequire } from 'node:module'; const require = __promptelRequire(import.meta.url);" },
  logLevel: 'warning',
});

const copy = (rel, to = rel) => {
  fs.mkdirSync(path.dirname(path.join(TREE, to)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, rel), path.join(TREE, to));
};
copy('src/guide.md');
copy('skill/promptel/SKILL.md');
copy('README.md');
copy('LICENSE');
copy('CHANGELOG.md');
fs.writeFileSync(path.join(TREE, 'package.json'), JSON.stringify({
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  type: 'module',
  license: pkg.license,
  homepage: pkg.homepage,
  engines: pkg.engines,
  bin: { promptel: 'lib/promptel.mjs' },
}, null, 2) + '\n');

fs.mkdirSync(path.join(TREE, 'bin'));
fs.writeFileSync(path.join(TREE, 'bin/promptel'), `#!/bin/sh
# promptel ${pkg.version}: needs Node.js 22.15 or newer on PATH (or PROMPTEL_NODE).
self=$0
while [ -h "$self" ]; do
  link=$(readlink "$self")
  case $link in /*) self=$link ;; *) self=$(dirname "$self")/$link ;; esac
done
exec "\${PROMPTEL_NODE:-node}" "$(dirname "$self")/../lib/promptel.mjs" "$@"
`, { mode: 0o755 });
fs.writeFileSync(path.join(TREE, 'bin/promptel.cmd'), `@echo off\r\nrem promptel ${pkg.version}: needs Node.js 22.15 or newer on PATH.\r\nif defined PROMPTEL_NODE (\r\n  "%PROMPTEL_NODE%" "%~dp0..\\lib\\promptel.mjs" %*\r\n) else (\r\n  node "%~dp0..\\lib\\promptel.mjs" %*\r\n)\r\n`);

// Reproducible tarball: sorted entries, fixed owner and mtime (the release commit time).
const mtime = process.env.SOURCE_DATE_EPOCH
  ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString()
  : '2026-01-01T00:00:00Z';
const tgz = path.join(OUT, `${NAME}.tgz`);
const size = (p) => `${(fs.statSync(p).size / 1024).toFixed(0)} KB`;
let gnuTar;
try {
  // Windows ships Git's GNU tar, but it reads "D:\\..." as a remote host: releases are built on Linux.
  gnuTar = process.platform !== 'win32' && /GNU tar/.test(execFileSync('tar', ['--version'], { encoding: 'utf8' }));
} catch {
  gnuTar = false;
}
if (gnuTar) {
  execFileSync('tar', ['--sort=name', `--mtime=${mtime}`, '--owner=0', '--group=0', '--numeric-owner', '-I', 'gzip -n -9', '-cf', tgz, '-C', OUT, NAME]);
  console.log(`built ${path.relative(ROOT, TREE)} (lib/promptel.mjs ${size(path.join(TREE, 'lib/promptel.mjs'))}) and ${path.relative(ROOT, tgz)} (${size(tgz)})`);
} else {
  // Releases are built on Linux; elsewhere the tree is enough to test the bundle.
  console.log(`built ${path.relative(ROOT, TREE)} (lib/promptel.mjs ${size(path.join(TREE, 'lib/promptel.mjs'))}); skipped the tarball (needs GNU tar)`);
}
