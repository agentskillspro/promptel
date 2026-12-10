// YAML surface (.prompt.yml) -> canonical AST. Mirrors parse-prompt.js:
// same AST, same diagnostics codes, positions from the yaml library.

import { parseDocument, LineCounter, isMap, isSeq, isScalar } from 'yaml';
import { diag, didYouMean } from '../errors.js';
import { parseTypeString } from '../lang/types.js';
import {
  emptyAst, SECTIONS, META_KEYS, CONSTRAINT_KEYS, TECHNIQUES, REMOVED_TECHNIQUES, REMOVED_SECTIONS, NAME_RE,
  RESERVED_NAMES, MAX_DEPTH,
} from '../ast.js';

/** Descriptions lose trailing whitespace per line, exactly as /// comments do. */
function normDoc(s) {
  return s == null ? s : s.split('\n').map((l) => l.replace(/\s+$/, '')).join('\n');
}

export function parseYamlPrompt(src, { file } = {}) {
  const lc = new LineCounter();
  const doc = parseDocument(src, { lineCounter: lc, prettyErrors: false, uniqueKeys: true });
  const p = new YamlParser(file, lc);
  for (const e of doc.errors) {
    const pos = e.linePos && e.linePos[0];
    p.diagnostics.push(diag('PT107', `YAML: ${e.message.split('\n')[0]}`, { file, ...(pos ? { line: pos.line, col: pos.col } : {}) }));
  }
  const ast = emptyAst();
  if (doc.errors.length) return { ast, diagnostics: p.diagnostics, locs: p.locs };
  p.parseRoot(doc.contents, ast);
  return { ast, diagnostics: p.diagnostics, locs: p.locs };
}

class YamlParser {
  constructor(file, lc) {
    this.file = file;
    this.lc = lc;
    this.diagnostics = [];
    this.locs = new Map();
  }

  pos(node) {
    if (!node || !node.range) return {};
    const { line, col } = this.lc.linePos(node.range[0]);
    return { line, col };
  }

  report(code, message, node, hint, severity) {
    this.diagnostics.push(diag(code, message, { file: this.file, ...this.pos(node), ...(hint ? { hint } : {}), ...(severity ? { severity } : {}) }));
  }

  loc(path, node) {
    const p = this.pos(node);
    if (p.line) this.locs.set(path, p);
  }

  pairs(node, what) {
    if (!isMap(node)) {
      this.report('PT107', `${what} should be a mapping (key: value)`, node);
      return [];
    }
    return node.items.map((pair) => ({
      key: isScalar(pair.key) ? String(pair.key.value) : String(pair.key),
      keyNode: pair.key,
      value: pair.value,
    }));
  }

  str(node, what) {
    if (isScalar(node) && (typeof node.value === 'string' || typeof node.value === 'number' || typeof node.value === 'boolean')) {
      return String(node.value);
    }
    this.report('PT107', `${what} should be a string`, node);
    return null;
  }

  plain(node) {
    return node == null ? null : node.toJSON();
  }

  parseRoot(root, ast) {
    if (!isMap(root)) {
      this.report('PT004', 'a YAML prompt is a mapping with a `name` key at the top', root);
      return;
    }
    const trailing = [];
    for (const { key, keyNode, value } of this.pairs(root, 'the file')) {
      if (key === 'name') {
        ast.name = this.str(value, '`name`');
        this.loc('name', value);
        if (ast.name != null && !NAME_RE.test(ast.name)) this.report('PT109', `invalid prompt name \`${ast.name}\``, value);
        continue;
      }
      if (Object.hasOwn(REMOVED_SECTIONS, key)) {
        this.report('PT106', `the \`${key}\` section is no longer supported`, keyNode, REMOVED_SECTIONS[key]);
        continue;
      }
      if (!SECTIONS.includes(key)) {
        const guess = didYouMean(key, [...SECTIONS, 'name']);
        this.report('PT103', `unknown section \`${key}\``, keyNode,
          guess ? `did you mean \`${guess}\`?` : `top-level keys are name, ${SECTIONS.join(', ')}`);
        continue;
      }
      this.loc(key, keyNode);
      switch (key) {
        case 'meta': this.parseMeta(value, ast); break;
        case 'context': this.parseContext(value, ast); break;
        case 'params': this.parseParams(value, ast); break;
        case 'body': ast.body.push(...this.parseBody(value, 'body')); break;
        case 'technique': trailing.push(...this.parseTechniqueMap(value, 'body', ast.body.length)); break;
        case 'constraints': this.parseConstraints(value, ast); break;
        case 'output': this.parseOutput(value, ast); break;
      }
    }
    ast.body.push(...trailing);
    if (ast.name == null && !this.diagnostics.some((d) => d.code === 'PT109')) {
      this.report('PT109', 'a YAML prompt needs a top-level `name`', root, 'add name: MyPrompt');
    }
  }

  parseMeta(node, ast) {
    for (const { key: k, keyNode, value } of this.pairs(node, '`meta`')) {
      let key = k;
      if (key === 'name') {
        this.report('PT802', '`meta.name` is now `meta.title`', keyNode, 'rename `name:` to `title:`', 'warning');
        key = 'title';
      }
      if (!META_KEYS.includes(key)) {
        const guess = didYouMean(key, META_KEYS);
        this.report('PT205', `unknown meta key \`${key}\``, keyNode, guess ? `did you mean \`${guess}\`?` : `meta keys are ${META_KEYS.join(', ')}`);
        continue;
      }
      const v = this.plain(value);
      this.loc(`meta/${key}`, value);
      ast.meta[key] = key === 'version' && typeof v === 'number' ? String(v) : v;
    }
  }

  parseContext(node, ast) {
    if (isScalar(node) && typeof node.value === 'string') {
      this.loc('context/0', node);
      ast.context.push({ key: 'system', template: node.value });
      return;
    }
    for (const { key, keyNode, value } of this.pairs(node, '`context`')) {
      const t = this.str(value, `context \`${key}\``);
      if (t == null) continue;
      this.loc(`context/${ast.context.length}`, keyNode);
      ast.context.push({ key, template: t });
    }
  }

  parseParams(node, ast) {
    for (const { key, keyNode, value } of this.pairs(node, '`params`')) {
      let name = key;
      let optional = false;
      if (name.endsWith('?')) {
        optional = true;
        name = name.slice(0, -1);
      }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || RESERVED_NAMES.includes(name)) {
        this.report('PT101', `invalid param name \`${name}\``, keyNode, 'param names are letters, digits and underscores, and not __proto__, constructor or prototype');
        continue;
      }
      const index = ast.params.length;
      let type = null;
      let def = null;
      let description = null;
      if (isMap(value) && value.items.some((p) => isScalar(p.key) && ['type', 'enum'].includes(p.key.value))) {
        let required = null;
        for (const { key: pk, keyNode: pkn, value: pv } of this.pairs(value, `param \`${name}\``)) {
          if (pk === 'type') type = this.yamlType(pv, `param \`${name}\``);
          else if (pk === 'enum') {
            const vals = this.plain(pv);
            if (!Array.isArray(vals) || !vals.length || vals.some((x) => typeof x !== 'string')) {
              this.report('PT201', `\`enum\` of param \`${name}\` should be a list of strings`, pv);
            } else type = { kind: 'enum', values: [...new Set(vals)] };
          } else if (pk === 'default') {
            def = this.plain(pv);
            this.loc(`params/${index}/default`, pv);
            if (def === null) this.report('PT202', `param \`${name}\` defaults to null`, pv, `make it optional instead: \`${name}?\``);
          } else if (pk === 'description') description = normDoc(this.str(pv, 'description'));
          else if (pk === 'required') required = this.plain(pv);
          else if (pk === 'optional') optional = this.plain(pv) === true || optional;
          else this.report('PT103', `unknown param key \`${pk}\``, pkn, 'param keys are type, enum, default, description, required');
        }
        if (required === false) optional = true;
        if (required === true && def !== null) {
          this.report('PT208', `param \`${name}\` is required but has a default`, value);
        }
      } else {
        type = this.yamlType(value, `param \`${name}\``);
      }
      if (!type) continue;
      if (ast.params.some((p) => p.name === name)) {
        this.report('PT104', `param \`${name}\` is declared twice`, keyNode);
        continue;
      }
      this.loc(`params/${index}`, keyNode);
      ast.params.push({ name, type, required: !optional && def === null, default: def, description });
    }
  }

  /** A type: "string" / "string[]" / '"a" | "b"', a mapping (object) or [T] (array). */
  yamlType(node, what, depth = 0) {
    if (depth > MAX_DEPTH) {
      this.report('PT201', `${what}: types are nested more than ${MAX_DEPTH} levels deep`, node);
      return null;
    }
    if (isScalar(node) && typeof node.value === 'string') {
      const { type, diagnostics } = parseTypeString(node.value, this.file);
      for (const d of diagnostics) {
        this.diagnostics.push({ ...d, ...this.pos(node), message: `${what}: ${d.message}` });
      }
      return type;
    }
    if (isSeq(node)) {
      if (node.items.length !== 1) {
        this.report('PT201', `${what}: a list type is written [T] with exactly one item`, node);
        return null;
      }
      const items = this.yamlType(node.items[0], what, depth + 1);
      return items ? { kind: 'array', items } : null;
    }
    if (isMap(node)) {
      const fields = [];
      for (const { key, keyNode, value } of this.pairs(node, what)) {
        let name = key;
        let optional = false;
        if (name.endsWith('?')) {
          optional = true;
          name = name.slice(0, -1);
        }
        let description = null;
        let tnode = value;
        if (isMap(value) && value.items.some((p) => isScalar(p.key) && p.key.value === '$type')) {
          tnode = null;
          for (const { key: k2, keyNode: kn2, value: v2 } of this.pairs(value, `field \`${name}\``)) {
            if (k2 === '$type') tnode = v2;
            else if (k2 === '$description') description = normDoc(this.str(v2, 'description'));
            else this.report('PT103', `unknown key \`${k2}\` in field \`${name}\``, kn2, 'use $type and $description');
          }
        }
        if (fields.some((f) => f.name === name)) {
          this.report('PT104', `field \`${name}\` is declared twice`, keyNode);
          continue;
        }
        if (RESERVED_NAMES.includes(name)) {
          this.report('PT201', `\`${name}\` is a reserved field name`, keyNode);
          continue;
        }
        if (/^\$|\?$/.test(name) || name === '') {
          this.report('PT201', `field name \`${name}\` cannot be empty, start with $ or end with ?`, keyNode);
          continue;
        }
        const type = this.yamlType(tnode, `field \`${name}\``, depth + 1);
        if (type) fields.push({ name, optional, type, description });
      }
      return { kind: 'object', fields };
    }
    this.report('PT201', `${what}: expected a type`, node, 'for example: string, number[], "low" | "high", or a mapping for an object');
    return null;
  }

  parseConstraints(node, ast) {
    for (const { key, keyNode, value } of this.pairs(node, '`constraints`')) {
      if (!CONSTRAINT_KEYS.includes(key)) {
        const guess = didYouMean(key, CONSTRAINT_KEYS);
        this.report('PT205', `unknown constraint \`${key}\``, keyNode, guess ? `did you mean \`${guess}\`?` : `constraints are ${CONSTRAINT_KEYS.join(', ')}`);
        continue;
      }
      let v = this.plain(value);
      if (key === 'stop' && typeof v === 'string') v = [v];
      this.loc(`constraints/${key}`, value);
      ast.constraints[key] = v;
    }
  }

  parseOutput(node, ast) {
    for (const { key, keyNode, value } of this.pairs(node, '`output`')) {
      if (key === 'format') {
        ast.output.format = this.plain(value);
        this.loc('output/format', value);
      } else if (key === 'schema') {
        this.loc('output/schema', value);
        ast.output.schema = this.yamlType(value, 'output schema');
      } else if (key === 'channels') {
        this.report('PT106', '`output.channels` was part of Harmony support, which was removed', keyNode, 'remove it');
      } else {
        this.report('PT103', `unknown output key \`${key}\``, keyNode, 'output keys are format and schema');
      }
    }
  }

  // --- body -----------------------------------------------------------------

  parseBody(node, base) {
    if (node == null) return [];
    if (base.split('/').length > MAX_DEPTH * 2) {
      this.report('PT107', `blocks are nested more than ${MAX_DEPTH} levels deep`, node);
      return [];
    }
    if (isScalar(node) && typeof node.value === 'string') {
      this.loc(`${base}/0`, node);
      return [{ type: 'text', template: node.value }];
    }
    if (isMap(node) && base === 'body') {
      // 0.3 shape: body: { text: ..., technique: { ... } }
      this.report('PT802', 'body is now a list of nodes', node, 'write body: [ {text: ...}, {chainOfThought: ...} ]', 'warning');
      const out = [];
      for (const { key, keyNode, value } of this.pairs(node, '`body`')) {
        if (key === 'text') {
          const t = this.str(value, 'text');
          if (t != null) {
            this.loc(`${base}/${out.length}`, keyNode);
            out.push({ type: 'text', template: t });
          }
        } else if (key === 'technique') out.push(...this.parseTechniqueMap(value, base, out.length));
        else this.report('PT103', `unknown body key \`${key}\``, keyNode);
      }
      return out;
    }
    if (!isSeq(node)) {
      this.report('PT107', 'body should be a list of nodes', node, 'for example: body: [ {text: "Hello ${params.name}"} ]');
      return [];
    }
    const out = [];
    for (const item of node.items) out.push(...this.parseNode(item, base, out.length));
    return out;
  }

  parseNode(item, base, index) {
    const path = `${base}/${index}`;
    if (path.split('/').length > MAX_DEPTH * 2) {
      this.report('PT107', `blocks are nested more than ${MAX_DEPTH} levels deep`, item);
      return [];
    }
    if (isScalar(item) && typeof item.value === 'string') {
      this.loc(path, item);
      return [{ type: 'text', template: item.value }];
    }
    if (!isMap(item)) {
      this.report('PT107', 'each body item is a mapping: text, if, for, chainOfThought or fewShot', item);
      return [];
    }
    const entries = this.pairs(item, 'a body item');
    const keys = entries.map((e) => e.key);
    const get = (k) => entries.find((e) => e.key === k)?.value;
    this.loc(path, item);
    if (keys.includes('text')) {
      this.only(entries, ['text'], item);
      const t = this.str(get('text'), 'text');
      return t == null ? [] : [{ type: 'text', template: t }];
    }
    if (keys.includes('if')) {
      this.only(entries, ['if', 'then', 'else'], item);
      const test = this.str(get('if'), '`if`');
      const els = get('else');
      let elseNodes = [];
      if (els != null) {
        elseNodes = isMap(els) && els.items.some((p) => isScalar(p.key) && p.key.value === 'if')
          ? this.parseNode(els, `${path}/else`, 0)
          : this.parseBody(els, `${path}/else`);
      }
      return test == null ? [] : [{ type: 'if', test, then: this.parseBody(get('then'), `${path}/then`), else: elseNodes }];
    }
    if (keys.includes('for')) {
      this.only(entries, ['for', 'of', 'do'], item);
      const v = this.str(get('for'), '`for`');
      const of = this.str(get('of'), '`of`');
      if (v != null && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) this.report('PT101', `invalid loop variable \`${v}\``, get('for'));
      if (v === 'params') this.report('PT101', 'the loop variable cannot be called `params`', get('for'));
      return v == null || of == null ? [] : [{ type: 'for', var: v, of, body: this.parseBody(get('do'), `${path}/body`) }];
    }
    if (keys.includes('technique')) return this.parseTechniqueMap(get('technique'), base, index);
    const tech = keys.find((k) => TECHNIQUES.includes(k) || REMOVED_TECHNIQUES.includes(k));
    if (tech) {
      this.only(entries, [tech], item);
      return this.parseTechnique(tech, get(tech), entries.find((e) => e.key === tech).keyNode, path);
    }
    const guess = didYouMean(keys[0] || '', ['text', 'if', 'for', ...TECHNIQUES]);
    this.report('PT103', `unknown body item \`${keys[0]}\``, item, guess ? `did you mean \`${guess}\`?` : 'body items are text, if, for, chainOfThought, fewShot');
    return [];
  }

  only(entries, allowed, node) {
    for (const e of entries) {
      if (!allowed.includes(e.key)) this.report('PT103', `unexpected key \`${e.key}\` here`, e.keyNode, `this item takes ${allowed.join(', ')}`);
    }
    return node;
  }

  parseTechniqueMap(node, base, offset) {
    const out = [];
    for (const { key, keyNode, value } of this.pairs(node, '`technique`')) {
      out.push(...this.parseTechnique(key, value, keyNode, `${base}/${offset + out.length}`));
    }
    return out;
  }

  parseTechnique(name, node, keyNode, path) {
    if (REMOVED_TECHNIQUES.includes(name)) {
      this.report('PT105', `technique \`${name}\` is not supported`, keyNode,
        name === 'expertPrompting' ? 'describe the expert in the context section instead' : `supported techniques: ${TECHNIQUES.join(', ')}`);
      return [];
    }
    if (!TECHNIQUES.includes(name)) {
      const guess = didYouMean(name, TECHNIQUES);
      this.report('PT105', `unknown technique \`${name}\``, keyNode, guess ? `did you mean \`${guess}\`?` : `supported techniques: ${TECHNIQUES.join(', ')}`);
      return [];
    }
    this.loc(path, keyNode);
    if (name === 'chainOfThought') {
      const n = { type: 'chainOfThought', instruction: null, steps: [] };
      for (const { key, keyNode: kn, value } of this.pairs(node, '`chainOfThought`')) {
        if (key === 'instruction') n.instruction = this.str(value, 'instruction');
        else if (key === 'steps') {
          if (!isSeq(value)) {
            this.report('PT107', '`steps` should be a list', value);
            continue;
          }
          value.items.forEach((s) => {
            const si = n.steps.length;
            let title = null;
            let body = [];
            for (const { key: sk, keyNode: skn, value: sv } of this.pairs(s, 'a step')) {
              if (sk === 'title') title = this.str(sv, 'title');
              else if (sk === 'name') {
                this.report('PT802', 'step `name` is now `title`', skn, 'rename name: to title:', 'warning');
                title = this.str(sv, 'title');
              } else if (sk === 'body') body = this.parseBody(sv, `${path}/steps/${si}/body`);
              else if (sk === 'text') {
                this.report('PT802', 'step `text` is now `body`', skn, 'rename text: to body:', 'warning');
                body = this.parseBody(sv, `${path}/steps/${si}/body`);
              } else this.report('PT103', `unknown step key \`${sk}\``, skn, 'steps have title and body');
            }
            if (title == null) {
              this.report('PT101', 'each step needs a title', s);
              return;
            }
            this.loc(`${path}/steps/${si}`, s);
            n.steps.push({ title, body });
          });
        } else this.report('PT103', `unknown chainOfThought key \`${key}\``, kn, 'chainOfThought has instruction and steps');
      }
      return [n];
    }
    const n = { type: 'fewShot', examples: [] };
    for (const { key, keyNode: kn, value } of this.pairs(node, '`fewShot`')) {
      if (key !== 'examples') {
        this.report('PT103', `unknown fewShot key \`${key}\``, kn, 'fewShot has examples');
        continue;
      }
      if (!isSeq(value)) {
        this.report('PT107', '`examples` should be a list', value);
        continue;
      }
      for (const ex of value.items) {
        const e = {};
        for (const { key: ek, keyNode: ekn, value: ev } of this.pairs(ex, 'an example')) {
          if (ek === 'input' || ek === 'output') e[ek] = this.str(ev, ek);
          else this.report('PT103', `unknown example key \`${ek}\``, ekn, 'examples have input and output');
        }
        if (e.input == null || e.output == null) this.report('PT101', 'each fewShot example needs both input and output', ex);
        else n.examples.push({ input: e.input, output: e.output });
      }
    }
    return [n];
  }
}
