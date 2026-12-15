// Params from the command line: --params <json|@file|->, --set name=value
// (converted using the declared type), --stdin-param name.

import path from 'node:path';
import { diag, didYouMean, PromptelError } from '../errors.js';
import { coerceFromString } from '../lang/types.js';
import { shq } from './output.js';
import { readBounded } from './files.js';

const MAX_STDIN_BYTES = 8 * 1024 * 1024;

const bad = (message, hint) => new PromptelError(diag('PT003', message, hint ? { hint } : {}));

export async function readStdin(io) {
  if (typeof io.stdinText === 'string') return io.stdinText;
  if (!io.stdin) return '';
  if (io.stdin.isTTY) throw bad('nothing is piped on stdin', 'pipe the input in, e.g. cat input.txt | promptel ...');
  const chunks = [];
  let size = 0;
  for await (const c of io.stdin) {
    const b = typeof c === 'string' ? Buffer.from(c) : c;
    size += b.length;
    if (size > MAX_STDIN_BYTES) throw new PromptelError(diag('PT008', `stdin is larger than ${MAX_STDIN_BYTES} bytes`));
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function collectParams(ast, opts, io) {
  if (opts.params === '-' && opts.stdinParam) {
    throw bad('--params - and --stdin-param both read stdin; use only one', 'pair --stdin-param with --params @file.json or --set for the other values');
  }
  let params = {};
  if (opts.params != null) {
    let raw = opts.params;
    if (raw === '-') raw = await readStdin(io);
    else if (raw.startsWith('@')) {
      const name = raw.slice(1);
      const file = path.resolve(io.cwd, name);
      try {
        raw = readBounded(file, { label: name, max: MAX_STDIN_BYTES, code: 'PT003' });
      } catch (e) {
        if (e instanceof PromptelError) {
          if (e.code === 'PT008') throw e;
          if (e.message.includes('no such file:')) {
            throw bad(`no such file: ${name}`, `looked for ${file}`);
          }
          throw e;
        }
        throw bad(`cannot read params file ${name}`);
      }
    }
    try {
      params = JSON.parse(raw);
    } catch (e) {
      const looksLikePath = !/^\s*[[{"]/.test(raw) && /[./\\]/.test(raw);
      throw bad(`--params is not valid JSON: ${e.message}`, looksLikePath
        ? `to read a file, prefix it with @: --params @${opts.params}`
        : `example: --params '{"name": "value"}', --params @params.json, or --set name=value`);
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw bad('--params must be a JSON object');
  }
  const names = ast.params.map((p) => p.name);
  for (const pair of opts.set || []) {
    const i = pair.indexOf('=');
    if (i <= 0) throw bad(`--set ${pair} is not name=value`, 'example: --set ticket="Login is broken"');
    const name = pair.slice(0, i);
    const value = pair.slice(i + 1);
    const decl = ast.params.find((p) => p.name === name);
    if (!decl) {
      const guess = didYouMean(name, names);
      throw new PromptelError(diag('PT303', `\`${name}\` is not a param of this prompt`, {
        hint: guess ? `did you mean \`${guess}\`?` : names.length ? `params: ${names.join(', ')}` : 'this prompt takes no params',
      }));
    }
    const r = coerceFromString(decl.type, value);
    if (r.error) throw new PromptelError(diag('PT302', `--set ${name}: ${r.error}`));
    params[name] = r.value;
  }
  if (opts.stdinParam) {
    const name = opts.stdinParam;
    const decl = ast.params.find((p) => p.name === name);
    if (!decl) throw new PromptelError(diag('PT303', `\`${name}\` is not a param of this prompt`, { hint: names.length ? `params: ${names.join(', ')}` : undefined }));
    const text = (await readStdin(io)).replace(/\n$/, '');
    const r = coerceFromString(decl.type, text);
    if (r.error) throw new PromptelError(diag('PT302', `--stdin-param ${name}: ${r.error}`));
    params[name] = r.value;
  }
  return params;
}

/** The param flags a user passed, re-quoted, for suggested follow-up commands. */
export function paramFlags(opts) {
  const out = [];
  if (opts.params != null) out.push(`--params ${shq(opts.params)}`);
  for (const s of opts.set || []) out.push(`--set ${shq(s)}`);
  if (opts.stdinParam) out.push(`--stdin-param ${shq(opts.stdinParam)}`);
  return out.join(' ');
}

export function collectSet(value, previous) {
  return [...(previous || []), value];
}
