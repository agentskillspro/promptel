#!/usr/bin/env node
// Merge critic JSON reports into critic.md, sorted by severity.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
const order = { P0: 0, P1: 1, P2: 2, P3: 3 };
const all = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const x of r.findings) all.push({ persona: r.persona, ...x });
  } catch (e) {
    all.push({ persona: f, severity: 'P0', area: 'harness', id: 'parse', file: f, finding: `could not read report: ${e.message}`, evidence: '', fix: '' });
  }
}
all.sort((a, b) => order[a.severity] - order[b.severity]);
const counts = Object.keys(order).map((s) => `${s}: ${all.filter((x) => x.severity === s).length}`).join(', ');
const md = ['# Critic findings', '', counts, ''];
for (const x of all) {
  md.push(`## [${x.severity}] ${x.persona}/${x.id}: ${x.finding.split('\n')[0].slice(0, 120)}`, '', `- **Area:** ${x.area}`, `- **File:** ${x.file}`, `- **Finding:** ${x.finding}`, `- **Evidence:** ${x.evidence}`, `- **Fix:** ${x.fix}`, '');
}
fs.writeFileSync(path.join(dir, 'critic.md'), md.join('\n'));
console.log(`${all.length} findings (${counts}) -> ${path.join(dir, 'critic.md')}`);
