import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import textmate from 'vscode-textmate';
import oniguruma from 'vscode-oniguruma';

const require = createRequire(import.meta.url);
const source = await readFile(new URL('./promptel.tmLanguage.json', import.meta.url), 'utf8');
const wasm = await readFile(require.resolve('vscode-oniguruma/release/onig.wasm'));
await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
const registry = new textmate.Registry({
  onigLib: Promise.resolve({
    createOnigScanner: (patterns) => new oniguruma.OnigScanner(patterns),
    createOnigString: (value) => new oniguruma.OnigString(value),
  }),
  loadGrammar: async (scope) => scope === 'source.promptel'
    ? textmate.parseRawGrammar(source, 'promptel.tmLanguage.json') : null,
});
const grammar = await registry.loadGrammar('source.promptel');
assert.ok(grammar, 'the TextMate grammar loads');

function tokenize(text) {
  let stack = textmate.INITIAL;
  const tokens = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const result = grammar.tokenizeLine(line, stack);
    stack = result.ruleStack;
    for (const token of result.tokens) {
      const value = line.slice(token.startIndex, token.endIndex);
      if (value.trim()) tokens.push({ line: i + 1, column: token.startIndex + 1, value, scopes: token.scopes });
    }
  }
  assert.equal(stack.depth, 1, 'no unterminated scope at end of valid source');
  return tokens;
}

const examples = new URL('../../examples/', import.meta.url);
const snapshotDir = new URL('./snapshots/', import.meta.url);
const files = (await readdir(examples)).filter((name) => name.endsWith('.prompt')).sort();
assert.ok(files.length > 0, 'there are examples to snapshot');
const update = process.env.UPDATE_GRAMMAR_SNAPSHOTS === '1';
for (const name of files) {
  test(`TextMate snapshot: ${name}`, async () => {
    const text = await readFile(new URL(name, examples), 'utf8');
    const snapshot = tokenize(text).map(({ line, column, value, scopes }) =>
      `${line}:${column} ${JSON.stringify(value)} ${scopes.slice(1).join(' ')}`).join('\n') + '\n';
    const path = new URL(`${name}.snap`, snapshotDir);
    if (update) await writeFile(path, snapshot);
    else assert.equal(snapshot, (await readFile(path, 'utf8')).replace(/\r\n/g, '\n'));
  });
}

test('snapshots do not outlive their examples', async () => {
  const snapshots = (await readdir(snapshotDir)).filter((name) => name.endsWith('.snap')).sort();
  assert.deepEqual(snapshots, files.map((name) => `${name}.snap`));
});

test('comments, contextual names, types, literals and interpolation have meaningful scopes', () => {
  const fixture = [
    'prompt Example {',
    '  params {',
    '    /// A doc comment',
    '    meta?: { nested: ("x" | "y")[], count: integer };',
    '    enabled: boolean = true;',
    '    amount: number = -1.5e2;',
    '  }',
    '  /* block',
    '     comment */',
    '  body {',
    '    // line comment',
    '    if (params.enabled && (params.amount > 0)) {',
    '      text`if // literal \\` \\${literal} ${params.meta.nested[0]}`;',
    '    } else {',
    '      text`fallback`;',
    '    }',
    '    for (item of params.meta.nested) { text`${item}`; }',
    '    technique { fewShot { example { input: "x"; output: "y"; } } }',
    '  }',
    '}',
  ].join('\n');
  const tokens = tokenize(fixture);
  const has = (value, scope) => assert.ok(tokens.some((t) => t.value === value && t.scopes.includes(`${scope}.promptel`)), `${value} has scope ${scope}`);
  has('prompt', 'keyword.declaration');
  has('Example', 'entity.name.type');
  has('params', 'keyword.control.section');
  has('meta', 'variable.parameter');
  has('nested', 'variable.other.member');
  has('integer', 'storage.type');
  has('true', 'constant.language.boolean');
  has('1.5e2', 'constant.numeric');
  has('/// A doc comment', 'comment.line.documentation');
  has('/*', 'comment.block');
  has('// line comment', 'comment.line.double-slash');
  has('if', 'keyword.control');
  has('else', 'keyword.control');
  has('for', 'keyword.control');
  has('of', 'keyword.control');
  has('fewShot', 'keyword.other.technique');
  has('example', 'keyword.other.technique');
  has('\\`', 'constant.character.escape');
  has('\\${', 'constant.character.escape');
  has('${', 'punctuation.section.interpolation.begin');
  has('item', 'variable.other');
  assert.ok(tokens.some((t) => t.value.includes('if // literal') && !t.scopes.some((s) => s.startsWith('comment.') || s.startsWith('keyword.'))));
  assert.equal(tokens.filter((t) => t.scopes.includes('punctuation.section.interpolation.begin.promptel')).length, 2);
});

test('editor manifest links to the shared grammar and leaves YAML highlighting to YAML', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const { languages, grammars } = manifest.contributes;
  assert.ok(languages.some((l) => l.id === 'promptel' && l.extensions.includes('.prompt')));
  assert.ok(languages.some((l) => l.id === 'yaml' && l.extensions.includes('.prompt.yml')));
  assert.deepEqual(grammars, [{ language: 'promptel', scopeName: 'source.promptel', path: './textmate/promptel.tmLanguage.json' }]);
  await readFile(new URL('../language-configuration.json', import.meta.url), 'utf8');
});
