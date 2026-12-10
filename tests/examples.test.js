import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli, EXAMPLES } from './helpers.js';

const files = fs.readdirSync(EXAMPLES).filter((f) => /\.prompt(\.yml)?$/.test(f));

for (const f of files) {
  test(`example ${f}: validates, is canonical, renders, runs offline, compiles to a skill scoring 100`, async () => {
    const params = `@${f.replace(/\.prompt(\.yml)?$/, '')}.params.json`;
    assert.equal((await cli(['validate', f, '--strict'], { cwd: EXAMPLES })).code, 0);
    assert.equal((await cli(['convert', f, '--check'], { cwd: EXAMPLES })).code, 0, 'canonical form');
    const r = await cli(['render', f, '--params', params, '--json'], { cwd: EXAMPLES });
    assert.equal(r.code, 0, JSON.stringify(r.json.errors));
    assert.doesNotMatch(r.json.data.text, /\$\{/, 'every interpolation resolved');
    const run = await cli(['run', f, '--params', params, '--model', 'mock', '--json'], { cwd: EXAMPLES });
    assert.equal(run.code, 0, JSON.stringify(run.json.errors));
    const c = await cli(['compile', f, '--stdout', '--json'], { cwd: EXAMPLES });
    assert.equal(c.json.data.lint.score, 100);
    assert.deepEqual(c.json.warnings, []);
  });
}

test('there is a params file for every example', () => {
  assert.ok(files.length >= 6);
  for (const f of files) assert.ok(fs.existsSync(path.join(EXAMPLES, `${f.replace(/\.prompt(\.yml)?$/, '')}.params.json`)), f);
});
