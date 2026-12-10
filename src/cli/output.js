// Output: the --json envelope, and plain human output.
//
// In --json mode stdout carries exactly one JSON object (the envelope), even on
// failure. In text mode, results go to stdout and diagnostics to stderr.

import { VERSION } from '../version.js';
import { isError, exitFor, EXIT } from '../errors.js';

export function envelope(command, result) {
  const diagnostics = result.diagnostics || [];
  const errors = diagnostics.filter(isError);
  const warnings = diagnostics.filter((d) => !isError(d));
  return {
    ok: errors.length === 0,
    command,
    version: VERSION,
    data: result.data === undefined ? null : result.data,
    errors,
    warnings,
    next: result.next || [],
  };
}

export function exitCode(result) {
  if (result.exit != null) return result.exit;
  return exitFor(result.diagnostics || []) || EXIT.OK;
}

const color = (on) => {
  const wrap = (code) => (s) => (on ? `\u001b[${code}m${s}\u001b[0m` : s);
  return { red: wrap('31'), yellow: wrap('33'), dim: wrap('2'), bold: wrap('1'), green: wrap('32'), cyan: wrap('36') };
};

export function useColor(stream, env) {
  if (env.NO_COLOR != null && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') return true;
  return !!(stream && stream.isTTY);
}

export function formatDiagnostic(d, c) {
  const where = d.file ? `${d.file}${d.line ? `:${d.line}${d.col ? `:${d.col}` : ''}` : ''}: ` : '';
  const sev = d.severity === 'error' ? c.red('error') : c.yellow('warning');
  const lines = [`${where}${sev} ${c.bold(d.code)} ${d.message}`];
  if (d.hint) lines.push(`  ${c.dim('hint:')} ${d.hint}`);
  return lines.join('\n');
}

const escData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escProp = (s) => escData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function formatGithub(d) {
  const props = [];
  if (d.file) props.push(`file=${escProp(d.file)}`);
  if (d.line) props.push(`line=${d.line}`);
  if (d.col) props.push(`col=${d.col}`);
  props.push(`title=${escProp(d.code)}`);
  const level = d.severity === 'error' ? 'error' : 'warning';
  const msg = escData(`${d.message}${d.hint ? ` (hint: ${d.hint})` : ''}`);
  return `::${level} ${props.join(',')}::${msg}`;
}

/** Quote an argument for display in a suggested shell command. */
export function shq(s) {
  const str = String(s);
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(str) ? str : `'${str.replace(/'/g, `'\\''`)}'`;
}

export { color };
