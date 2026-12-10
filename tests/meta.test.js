import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CODES } from '../src/errors.js';
import { VERSION } from '../src/version.js';
import { errorsMarkdown, cliMarkdown } from '../scripts/gen-docs.js';
import { ROOT } from './helpers.js';

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
}

test('every diagnostic code used in src/ is defined, and every defined code is used', () => {
  const used = new Set();
  for (const f of sourceFiles(path.join(ROOT, 'src'))) {
    if (f.endsWith('errors.js')) continue;
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/'(PT\d{3})'/g)) used.add(m[1]);
  }
  for (const c of used) assert.ok(CODES[c], `${c} is used but not defined in src/errors.js`);
  for (const c of Object.keys(CODES)) assert.ok(used.has(c) || ['PT000'].includes(c), `${c} is defined but never used`);
  for (const [c, d] of Object.entries(CODES)) {
    assert.ok(d.title && d.cause && d.fix, c);
    assert.ok([0, 1, 2, 3, 4].includes(d.exit), c);
  }
});

test('generated docs are up to date', async () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'docs/errors.md'), 'utf8'), errorsMarkdown(), 'run npm run docs');
  assert.equal(fs.readFileSync(path.join(ROOT, 'docs/cli.md'), 'utf8'), await cliMarkdown(), 'run npm run docs');
});

test('versions agree', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, VERSION);
  const action = fs.readFileSync(path.join(ROOT, 'action.yml'), 'utf8');
  assert.match(action, /version:[\s\S]*?default: "bundled"/, 'the action runs its own bundled copy by default');
  const desc = /^description: (.*)$/m.exec(action)[1];
  assert.ok(desc.length <= 125, `the action description is ${desc.length} characters; keep it under 125 for the Marketplace`);
  const alias = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/promptel-alias/package.json'), 'utf8'));
  assert.equal(alias.version, VERSION);
  assert.equal(alias.dependencies['@agentskillspro/promptel'], VERSION);
});

test('browser-safe modules import no Node built-ins', () => {
  const dirs = ['src/source', 'src/lang', 'src/compile'].map((d) => path.join(ROOT, d));
  const files = [...dirs.flatMap(sourceFiles), path.join(ROOT, 'src/core.js'), path.join(ROOT, 'src/browser.js'), path.join(ROOT, 'src/ast.js'), path.join(ROOT, 'src/errors.js'), path.join(ROOT, 'src/version.js')];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /from 'node:|require\(|\bBuffer\b|process\./, path.relative(ROOT, f));
  }
});

test('no stale branding', () => {
  const files = ['README.md', 'package.json', 'src/guide.md', 'skill/promptel/SKILL.md', 'llms.txt', 'AGENTS.md', 'LICENSE'];
  for (const f of files) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    const s = fs.readFileSync(p, 'utf8');
    assert.doesNotMatch(s, /skelf|terraprompt|nudgelang|harmony-protocol|promptel\.dev/i, f);
  }
});

test('index.d.ts declares every library export and ships in the package', async () => {
  const lib = await import('../src/index.js');
  const dts = fs.readFileSync(path.join(ROOT, 'index.d.ts'), 'utf8');
  for (const name of Object.keys(lib)) {
    assert.match(dts, new RegExp(`export (function|const|class) ${name}\\b`), `${name} is not declared in index.d.ts`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('index.d.ts'));
});

test('workflow and action files are valid YAML', async () => {
  const { parseDocument } = await import('yaml');
  const files = ['action.yml', ...fs.readdirSync(path.join(ROOT, '.github/workflows')).map((f) => `.github/workflows/${f}`)];
  for (const f of files) {
    const doc = parseDocument(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.deepEqual(doc.errors.map((e) => e.message), [], f);
  }
});
