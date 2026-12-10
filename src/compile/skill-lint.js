// A port of pruf's SKILL.md lint rules and quality score (pruf-core lint.rs),
// so `promptel compile` can tell you offline whether the skill it wrote will
// pass `pruf ci --threshold 80`. Codes are pruf's; the PT6xx diagnostics that
// promptel reports map onto them.

const MAX_DESCRIPTION_CHARS = 1024;
const RECOMMENDED_DESCRIPTION_CHARS = 500;
const MIN_DESCRIPTION_CHARS = 10;
const MAX_NAME_CHARS = 64;
const RECOMMENDED_MAX_TOKENS = 5000;

const CUES = [
  'when', 'use for', 'use it for', 'use this for', 'use to', 'use on', 'use with',
  'if the user', 'if you', 'for tasks', 'trigger', 'invoke', 'asks',
];

export function saysWhenToUse(desc) {
  const d = String(desc).toLowerCase();
  return CUES.some((c) => d.includes(c));
}

export function hasXmlTag(s) {
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '<' && /[A-Za-z/]/.test(str[i + 1] || '') && str.slice(i).includes('>')) return true;
  }
  return false;
}

export function nameProblem(name) {
  if ([...name].length > MAX_NAME_CHARS) return `is ${[...name].length} chars (max ${MAX_NAME_CHARS})`;
  if (hasXmlTag(name)) return 'contains XML tags';
  if (!/^[a-z0-9-]*$/.test(name)) return 'must use only lowercase letters, numbers and hyphens';
  if (!name) return 'is empty';
  if (name.startsWith('-') || name.endsWith('-')) return 'must not start or end with a hyphen';
  if (name.includes('--')) return 'must not contain consecutive hyphens';
  return null;
}

function byteLength(s) {
  return new TextEncoder().encode(s).length;
}

/** Lint a skill. Returns { score, errors: [{code,message}], warnings: [{code,message}], tokens }. */
export function lintSkill({ name, description, body }) {
  const errors = [];
  const warnings = [];
  const problem = nameProblem(name || '');
  if (problem) errors.push({ code: 'E006', message: `name \`${name}\` ${problem}` });
  const lower = String(name || '').toLowerCase();
  const reserved = ['anthropic', 'claude'].find((w) => lower.includes(w));
  if (reserved) warnings.push({ code: 'W009', message: `name contains the reserved word \`${reserved}\`` });

  if (!description) errors.push({ code: 'E002', message: 'no description' });
  else {
    const len = [...description].length;
    if (len < MIN_DESCRIPTION_CHARS) errors.push({ code: 'E003', message: `description too short (${len} chars; minimum ${MIN_DESCRIPTION_CHARS})` });
    if (len > MAX_DESCRIPTION_CHARS) errors.push({ code: 'E007', message: `description is ${len} chars; the limit is ${MAX_DESCRIPTION_CHARS}` });
    else if (len > RECOMMENDED_DESCRIPTION_CHARS) warnings.push({ code: 'W001', message: `description is ${len} chars; pruf recommends at most ${RECOMMENDED_DESCRIPTION_CHARS}` });
    if (hasXmlTag(description)) errors.push({ code: 'E007', message: 'description contains XML tags' });
    if (!saysWhenToUse(description)) warnings.push({ code: 'W007', message: 'description does not say when to use the skill' });
  }

  const tokens = Math.ceil(byteLength(body) / 4);
  if (tokens > RECOMMENDED_MAX_TOKENS) warnings.push({ code: 'W008', message: `body is about ${tokens} tokens; keep it under ${RECOMMENDED_MAX_TOKENS}` });

  if (body.includes('TODO') || body.includes('FIXME')) warnings.push({ code: 'W004', message: 'contains TODO or FIXME' });
  const lines = body.split('\n');
  const longLine = lines.findIndex((l) => byteLength(l) > 200);
  if (longLine !== -1) warnings.push({ code: 'W005', message: `line ${longLine + 1} of the body is over 200 characters` });
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].startsWith('#') && lines[i + 1].startsWith('#')) {
      warnings.push({ code: 'W006', message: `empty section at body line ${i + 1}` });
      break;
    }
  }

  let score = 100 - errors.length * 20 - warnings.length * 5;
  if (description) {
    if ([...description].length < 50) score -= 10;
    if (!saysWhenToUse(description)) score -= 10;
  }
  if (tokens > RECOMMENDED_MAX_TOKENS) score -= 10;
  score = Math.max(0, Math.min(100, score));
  return { score, errors, warnings, tokens };
}
