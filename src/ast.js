// The canonical promptel AST ("promptel.ast/1"). Both the .prompt parser and the
// YAML parser produce exactly this shape, and both printers consume it, which is
// what makes conversion lossless. The JSON Schema lives in src/ast/schema.json.
//
// Normalization rules (so that "absent" and "empty" compare equal):
// - every key is always present
// - absent scalars are null, absent lists are []
// - templates and expressions are stored as source strings

export const AST_KIND = 'promptel.prompt';
export const AST_VERSION = 1;

export const SECTIONS = ['meta', 'context', 'params', 'body', 'technique', 'constraints', 'output'];
export const META_KEYS = ['title', 'description', 'useWhen', 'slug', 'version', 'author', 'tags'];
export const CONSTRAINT_KEYS = ['model', 'maxTokens', 'temperature', 'topP', 'stop', 'effort'];
export const OUTPUT_FORMATS = ['text', 'markdown', 'json'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const TECHNIQUES = ['chainOfThought', 'fewShot'];
export const REMOVED_TECHNIQUES = [
  'zeroShot', 'selfConsistency', 'treeOfThoughts', 'reAct', 'reWOO', 'expertPrompting',
  'activePrompting', 'ape', 'autoCoT', 'art', 'reflection', 'promptChaining',
  'generatedKnowledge', 'directionalStimulus', 'programOfThoughts',
];
export const REMOVED_SECTIONS = {
  hooks: 'hooks were parsed but never executed; post-process the --json output in your own code instead',
  harmony: 'Harmony support was removed in 0.4; remove the harmony section',
  imports: 'imports were never implemented; keep one prompt per file',
};

export const NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
/** Names that would collide with JavaScript object internals. */
export const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];
export const MAX_DEPTH = 32;

/** Set an own, enumerable property even for keys like "__proto__". */
export function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
  return obj;
}
export const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function emptyMeta() {
  return { title: null, description: null, useWhen: null, slug: null, version: null, author: null, tags: [] };
}

export function emptyConstraints() {
  return { model: null, maxTokens: null, temperature: null, topP: null, stop: [], effort: null };
}

export function emptyOutput() {
  return { format: 'text', schema: null };
}

export function emptyAst(name = null) {
  return {
    kind: AST_KIND,
    version: AST_VERSION,
    name,
    meta: emptyMeta(),
    context: [],
    params: [],
    body: [],
    constraints: emptyConstraints(),
    output: emptyOutput(),
  };
}

/** kebab-case a prompt name: TicketSummary -> ticket-summary, HTTPClient -> http-client */
export function kebab(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .replace(/[^A-Za-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

/** A skill/file name: lowercase letters, digits and single hyphens, at most 64 chars. */
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isValidSlug(s) {
  return typeof s === 'string' && s.length <= 64 && SLUG_RE.test(s);
}

export function slugOf(ast) {
  return ast.meta.slug || kebab(ast.name || 'prompt');
}

/** Visit every body node (recursively), with its path. */
export function walkNodes(nodes, path, fn, scope = []) {
  nodes.forEach((node, i) => {
    const p = `${path}/${i}`;
    fn(node, p, scope);
    if (node.type === 'if') {
      walkNodes(node.then, `${p}/then`, fn, scope);
      walkNodes(node.else, `${p}/else`, fn, scope);
    } else if (node.type === 'for') {
      walkNodes(node.body, `${p}/body`, fn, [...scope, node.var]);
    } else if (node.type === 'chainOfThought') {
      node.steps.forEach((s, j) => walkNodes(s.body, `${p}/steps/${j}/body`, fn, scope));
    }
  });
}
