// The standalone bundle (what PyPI, Homebrew, Scoop, Docker and AUR install)
// must behave like the source CLI, and the rendered manifests must describe it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ROOT, EXAMPLES, tmpdir } from './helpers.js';
import { VERSION } from '../src/version.js';

const out = tmpdir('promptel-dist-');
const build = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build-dist.mjs'), '--out', out], { encoding: 'utf8' });
const tree = path.join(out, `promptel-${VERSION}`);
const run = (args, opts = {}) => spawnSync(path.join(tree, 'bin/promptel'), args, { encoding: 'utf8', cwd: EXAMPLES, env: { PATH: process.env.PATH, HOME: tmpdir(), NO_COLOR: '1' }, ...opts });

test('the bundle builds into a self-contained tree and a reproducible tarball', { skip: process.platform !== 'linux' && 'the reproducible tarball needs GNU tar' }, () => {
  assert.equal(build.status, 0, build.stderr);
  for (const f of ['bin/promptel', 'bin/promptel.cmd', 'lib/promptel.mjs', 'src/guide.md', 'skill/promptel/SKILL.md', 'package.json', 'LICENSE', 'README.md']) {
    assert.ok(fs.existsSync(path.join(tree, f)), f);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(tree, 'lib/promptel.mjs'), 'utf8'), /from ['"](commander|yaml|openai|@anthropic-ai\/sdk|@modelcontextprotocol\/sdk|ajv|zod|smol-toml)['"]/, 'dependencies are bundled');
  const sum = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const first = sum(path.join(out, `promptel-${VERSION}.tgz`));
  const again = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build-dist.mjs'), '--out', out], { encoding: 'utf8' });
  assert.equal(again.status, 0);
  assert.equal(sum(path.join(out, `promptel-${VERSION}.tgz`)), first, 'same input, same tarball');
});

test('the bundled CLI works like the source CLI', { skip: process.platform === 'win32' }, () => {
  assert.equal(run(['--version']).stdout.trim(), VERSION);
  const v = run(['validate', '.', '--json']);
  assert.equal(v.status, 0);
  assert.equal(JSON.parse(v.stdout).data.summary.ok, 7);
  const r = JSON.parse(run(['run', 'support_ticket.prompt', '--params', '@support_ticket.params.json', '--model', 'mock', '--json']).stdout);
  assert.equal(r.data.output.priority, 'low');
  assert.match(run(['guide']).stdout, /^# promptel guide/, 'bundled guide is found');
  const home = tmpdir();
  const s = run(['setup', '--user', '--json'], { env: { PATH: process.env.PATH, HOME: home } });
  assert.equal(JSON.parse(s.stdout).ok, true, 'bundled skill is found');
  assert.ok(fs.existsSync(path.join(home, '.claude/skills/promptel/SKILL.md')));
  assert.equal(run(['nope', '--json']).status, 2, 'exit codes pass through the launcher');
  const link = path.join(tmpdir(), 'promptel');
  fs.symlinkSync(path.join(tree, 'bin/promptel'), link);
  assert.equal(spawnSync(link, ['--version'], { encoding: 'utf8' }).stdout.trim(), VERSION, 'the launcher works through a symlink (AUR, Docker)');
});

test('package manifests describe the released tarball', { skip: process.platform !== 'linux' && 'needs the tarball' }, () => {
  const pk = path.join(out, 'packages');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/render-packages.mjs'), '--tgz', path.join(out, `promptel-${VERSION}.tgz`), '--out', pk], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const sha = createHash('sha256').update(fs.readFileSync(path.join(out, `promptel-${VERSION}.tgz`))).digest('hex');
  const url = `https://github.com/agentskillspro/promptel/releases/download/v${VERSION}/promptel-${VERSION}.tgz`;
  const formula = fs.readFileSync(path.join(pk, 'homebrew/Formula/promptel.rb'), 'utf8');
  assert.match(formula, new RegExp(`sha256 "${sha}"`));
  assert.ok(formula.includes(`url "${url}"`));
  assert.match(formula, /depends_on "node"/);
  const scoop = JSON.parse(fs.readFileSync(path.join(pk, 'scoop/bucket/promptel.json'), 'utf8'));
  assert.equal(scoop.hash, sha);
  assert.equal(scoop.url, url);
  assert.equal(scoop.version, VERSION);
  assert.equal(scoop.extract_dir, `promptel-${VERSION}`);
  const pkgbuild = fs.readFileSync(path.join(pk, 'aur/PKGBUILD'), 'utf8');
  assert.match(pkgbuild, new RegExp(`sha256sums=\\('${sha}'\\)`));
  assert.match(fs.readFileSync(path.join(pk, 'aur/.SRCINFO'), 'utf8'), new RegExp(`pkgver = ${VERSION.replace(/\./g, '\\.')}`));
});

test('the PyPI package version follows package.json', () => {
  const init = fs.readFileSync(path.join(ROOT, 'packages/pypi/promptel/__init__.py'), 'utf8');
  assert.match(init, new RegExp(`__version__ = "${VERSION.replace(/\./g, '\\.')}"`));
  assert.match(fs.readFileSync(path.join(ROOT, 'packages/pypi/pyproject.toml'), 'utf8'), /nodejs-wheel-binaries>=22\.15/);
});
