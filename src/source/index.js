// Format detection and the single parse entry point. Browser-safe: no fs.

import { parseDocument, isMap } from 'yaml';
import { parsePrompt } from './parse-prompt.js';
import { parseYamlPrompt } from './parse-yaml.js';
import { printPrompt } from './print-prompt.js';
import { printYaml } from './print-yaml.js';
import { diag } from '../errors.js';
import { emptyAst } from '../ast.js';

export const FORMATS = ['prompt', 'yaml'];

export function formatFromFilename(file) {
  if (!file) return null;
  const f = String(file).toLowerCase();
  if (f.endsWith('.prompt')) return 'prompt';
  if (f.endsWith('.yml') || f.endsWith('.yaml')) return 'yaml';
  return null;
}

/** Is this a prompt file name that directory scans should pick up? */
export function isPromptFilename(file) {
  const f = String(file).toLowerCase();
  return f.endsWith('.prompt') || f.endsWith('.prompt.yml') || f.endsWith('.prompt.yaml');
}

const DSL_HEAD = /^prompt\s+[A-Za-z_][A-Za-z0-9_]*\s*\{/;

export function detectFormat(text, file) {
  const byName = formatFromFilename(file);
  if (byName) return byName;
  const stripped = String(text).replace(/^(?:\s+|\/\/[^\n]*\n?|\/\*[\s\S]*?\*\/)*/, '');
  if (DSL_HEAD.test(stripped)) return 'prompt';
  try {
    const doc = parseDocument(String(text));
    if (!doc.errors.length && isMap(doc.contents) && doc.contents.has('name')) return 'yaml';
  } catch {
    // not YAML
  }
  return null;
}

/** Parse either format. Returns { ast, diagnostics, locs, format }. */
export function parseSource(text, { file, format } = {}) {
  const fmt = format || detectFormat(text, file);
  if (fmt === 'prompt') return { ...parsePrompt(String(text), { file }), format: fmt };
  if (fmt === 'yaml') return { ...parseYamlPrompt(String(text), { file }), format: fmt };
  return {
    ast: emptyAst(),
    diagnostics: [diag('PT004', 'cannot tell whether this is a .prompt file or a YAML prompt', { file })],
    locs: new Map(),
    format: null,
  };
}

export function printSource(ast, format) {
  return format === 'yaml' ? printYaml(ast) : printPrompt(ast);
}

export { parsePrompt, parseYamlPrompt, printPrompt, printYaml };
