// share and publish: the two commands that talk to AgentSkillsPro.

import { load } from '../core.js';
import { compileSkill, skillDescription } from '../compile/index.js';
import { diag, isError, PromptelError } from '../errors.js';
import { VERSION } from '../version.js';
import { readPromptFile } from '../cli/files.js';
import { cloudConfig } from './config.js';
import { AspClient } from './client.js';
import { bundle } from './tar.js';

export const SHARE_FORMAT = 'promptel.bundle/1';

export function shareBundle(text, a, file) {
  const skill = compileSkill(a.ast, { file });
  return {
    format: SHARE_FORMAT,
    promptel_version: VERSION,
    name: a.ast.name,
    title: a.ast.meta.title || a.ast.name,
    description: skillDescription(a.ast) || null,
    source: { format: a.format, filename: file ? String(file).split(/[\\/]/).pop() : null, text },
    ast: a.ast,
    skill: { slug: skill.slug, content: skill.files[0].content, score: skill.lint.score },
    created_by: 'promptel-cli',
  };
}

export async function cmdShare(file, opts, io) {
  const f = readPromptFile(file, io.cwd);
  const a = load(f.text, { file: f.file });
  const payload = shareBundle(f.text, a, f.file);
  const cfg = cloudConfig(io.env);
  if (opts.dryRun) {
    return {
      data: { dryRun: true, api: cfg.url, endpoint: 'POST /v1/promptel/shares', bundle: payload },
      diagnostics: [],
      text: `would upload ${payload.name} (${JSON.stringify(payload).length} bytes) to ${cfg.url}/v1/promptel/shares\n`,
    };
  }
  const client = new AspClient({ url: cfg.url, apiKey: cfg.apiKey, fetchImpl: io.fetch });
  if (!cfg.apiKey) await client.request('POST', '/v1/promptel/shares', payload); // no key: request() throws PT701 before any network call
  await client.requireCapability('promptel_share', 'prompt sharing');
  const res = await client.request('POST', '/v1/promptel/shares', { bundle: payload, name: payload.name, client: `promptel/${VERSION}` });
  if (!res.ok) throw client.fail(res, 'sharing the prompt');
  const id = res.json && res.json.id;
  const url = (res.json && res.json.url) || `${cfg.siteUrl}/s/?id=${encodeURIComponent(id)}`;
  return {
    data: { id, url, expiresAt: (res.json && res.json.expires_at) || null, api: cfg.url },
    diagnostics: [],
    next: [],
    text: `${url}\n`,
  };
}

export async function cmdPublish(file, opts, io) {
  const f = readPromptFile(file, io.cwd);
  const a = load(f.text, { file: f.file });
  const skill = compileSkill(a.ast, { file: f.file });
  if (skill.diagnostics.some(isError)) throw new PromptelError(skill.diagnostics);
  const listing = {
    slug: skill.slug,
    name: a.ast.meta.title || a.ast.name,
    description: skill.description,
    vertical: 'general',
    category: opts.category || 'general',
    price_cents: opts.priceCents != null ? Number(opts.priceCents) : 0,
    version: opts.skillVersion || a.ast.meta.version || '1.0.0',
    private: !!opts.private,
  };
  if (!Number.isInteger(listing.price_cents) || listing.price_cents < 0) {
    throw new PromptelError(diag('PT002', '--price-cents must be a whole number of cents, 0 or more'));
  }
  const files = [{ path: 'SKILL.md', content: skill.files[0].content }];
  const b = bundle(files);
  const cfg = cloudConfig(io.env);
  const diagnostics = skill.diagnostics;
  if (opts.dryRun) {
    return {
      data: { dryRun: true, api: cfg.url, listing, bundle: { files: files.map((x) => x.path), bytes: b.bytes.length, sha256: b.sha256 }, lint: skill.lint },
      diagnostics,
      text: `would publish ${listing.slug}@${listing.version} to ${cfg.url} (${b.bytes.length} byte bundle, lint score ${skill.lint.score}/100)\n`,
    };
  }
  const client = new AspClient({ url: cfg.url, apiKey: cfg.apiKey, fetchImpl: io.fetch });
  if (!cfg.apiKey) await client.request('POST', '/v1/marketplace/listings', listing); // no key: request() throws PT701 before any network call
  await client.requireCapability('publish', 'marketplace publishing');
  const created = await client.request('POST', '/v1/marketplace/listings', listing);
  let resumed = false;
  if (created.status === 409) resumed = true;
  else if (!created.ok) throw client.fail(created, 'creating the listing');
  const up = await client.request('POST', `/v1/marketplace/listings/${encodeURIComponent(listing.slug)}/bundle`, {});
  if (!up.ok || !up.json || !up.json.upload_url) throw client.fail(up, 'getting an upload URL');
  if (!/^https:\/\//.test(up.json.upload_url) && !(/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(up.json.upload_url))) {
    throw new PromptelError(diag('PT703', 'the server returned an upload URL that is not https; refusing to upload'));
  }
  if (up.json.max_bytes && b.bytes.length > up.json.max_bytes) {
    throw new PromptelError(diag('PT703', `the bundle is ${b.bytes.length} bytes; the limit is ${up.json.max_bytes}`));
  }
  let put;
  try {
    put = await (io.fetch || globalThis.fetch)(up.json.upload_url, { method: 'PUT', headers: { 'content-type': 'application/zstd' }, body: b.bytes, redirect: 'error' });
  } catch (e) {
    throw new PromptelError(diag('PT703', `could not upload the bundle: ${e.message}`));
  }
  if (!put.ok) throw new PromptelError(diag('PT703', `the bundle store rejected the upload (${put.status})`));
  const confirmed = await client.request('POST', `/v1/marketplace/listings/${encodeURIComponent(listing.slug)}/bundle/confirm`, {});
  if (!confirmed.ok) throw client.fail(confirmed, 'confirming the bundle');
  const url = `https://www.agentskillspro.com/skills/${listing.slug}`;
  return {
    data: { slug: listing.slug, version: listing.version, resumed, url, confirmed: confirmed.json },
    diagnostics,
    next: [],
    text: `published ${listing.slug}@${listing.version}${resumed ? ' (existing listing)' : ''}: ${url}\n`,
  };
}
