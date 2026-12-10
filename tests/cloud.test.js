import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { cli, tmpdir, write, EXAMPLES } from './helpers.js';
import { cloudConfig, configFile } from '../src/cloud/config.js';
import { tar } from '../src/cloud/tar.js';

function fakeApi({ caps = ['publish', 'promptel_share'], listingStatus = 200, confirm = 200, putStatus = 200 } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    if (url.endsWith('/v1/capabilities')) return json(200, { capabilities: caps });
    if (url.endsWith('/v1/promptel/shares')) return json(201, { id: 'abc123' });
    if (url.endsWith('/v1/marketplace/listings')) return json(listingStatus, listingStatus === 409 ? { error: 'taken' } : { slug: 'x' });
    if (url.endsWith('/bundle')) return json(200, { upload_url: 'https://bucket.example/put', max_bytes: 1000000 });
    if (url === 'https://bucket.example/put') return { ok: putStatus < 300, status: putStatus, text: async () => '' };
    if (url.endsWith('/bundle/confirm')) return json(confirm, { slug: 'ticket-triage', scan: 'clean' });
    return json(404, { error: 'not found' });
  };
  return { fetch, calls };
}

const env = { ASP_API_KEY: 'aspk_test', ASP_API_URL: 'https://api.test', ASP_CONFIG_DIR: tmpdir() };
const file = path.join(EXAMPLES, 'support_ticket.prompt');

test('credentials: env first, then the shared config file (only for the server it was saved for)', () => {
  const dir = tmpdir();
  assert.equal(cloudConfig({ ASP_CONFIG_DIR: dir }).apiKey, null);
  assert.equal(cloudConfig({ ASP_CONFIG_DIR: dir }).url, 'https://api.agentskillspro.com');
  write(dir, 'agentskillspro/config.toml', 'api_key = "aspk_file"\n');
  assert.equal(configFile({ ASP_CONFIG_DIR: dir }), path.join(dir, 'agentskillspro/config.toml'));
  assert.equal(cloudConfig({ ASP_CONFIG_DIR: dir }).apiKey, 'aspk_file');
  assert.equal(cloudConfig({ ASP_CONFIG_DIR: dir, ASP_API_URL: 'https://other.example' }).apiKey, null, 'not sent to another server');
  assert.equal(cloudConfig({ ASP_CONFIG_DIR: dir, ASP_API_KEY: 'env' }).keySource, 'ASP_API_KEY');
  assert.equal(cloudConfig({ XDG_CONFIG_HOME: dir }).apiKey, 'aspk_file');
  const other = tmpdir();
  write(other, 'agentskillspro/config.toml', 'api_url = "https://self-hosted.example"\n');
  assert.equal(cloudConfig({ ASP_CONFIG_DIR: other, ASP_API_KEY: 'env' }).apiKey, null, 'an env key does not follow a URL from the config file');
  assert.equal(cloudConfig({ ASP_CONFIG_DIR: other, ASP_API_KEY: 'env', ASP_API_URL: 'https://self-hosted.example' }).apiKey, 'env');
});

test('share: dry run, upload, and errors', async () => {
  const dry = await cli(['share', file, '--dry-run', '--json'], { env });
  assert.equal(dry.json.data.bundle.format, 'promptel.bundle/1');
  assert.match(dry.json.data.bundle.skill.content, /^---\nname: ticket-triage/);
  const api = fakeApi();
  const r = await cli(['share', file, '--json'], { env, fetch: api.fetch });
  assert.equal(r.code, 0);
  assert.equal(r.json.data.url, 'https://promptel.agentskillspro.com/s/?id=abc123');
  const post = api.calls.find((c) => c.url.endsWith('/v1/promptel/shares'));
  assert.equal(post.headers.authorization, 'Bearer aspk_test');
  const sent = JSON.parse(post.body);
  assert.equal(sent.bundle.format, 'promptel.bundle/1');
  assert.equal(sent.name, 'TicketTriage');
  assert.match(sent.client, /^promptel\//);
  const noKey = await cli(['share', file, '--json'], { env: { ASP_CONFIG_DIR: tmpdir() }, fetch: api.fetch });
  assert.equal(noKey.code, 3);
  assert.equal(noKey.json.errors[0].code, 'PT701');
  const noCap = await cli(['share', file, '--json'], { env, fetch: fakeApi({ caps: ['publish'] }).fetch });
  assert.equal(noCap.json.errors[0].code, 'PT702');
  const down = await cli(['share', file, '--json'], { env, fetch: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.json.errors[0].code, 'PT703');
});

test('publish: listing, bundle upload, confirm; 409 resumes', async () => {
  const dry = await cli(['publish', file, '--dry-run', '--json'], { env });
  assert.equal(dry.json.data.listing.slug, 'ticket-triage');
  assert.equal(dry.json.data.listing.version, '1.0.0');
  assert.equal(dry.json.data.listing.price_cents, 0);
  const api = fakeApi();
  const r = await cli(['publish', file, '--price-cents', '500', '--json'], { env, fetch: api.fetch });
  assert.equal(r.code, 0, JSON.stringify(r.json.errors));
  assert.equal(r.json.data.url, 'https://www.agentskillspro.com/skills/ticket-triage');
  const listing = JSON.parse(api.calls.find((c) => c.url.endsWith('/listings')).body);
  assert.equal(listing.price_cents, 500);
  const put = api.calls.find((c) => c.method === 'PUT');
  const unpacked = zlib.zstdDecompressSync(put.body);
  assert.equal(unpacked.subarray(0, 8).toString(), 'SKILL.md');
  assert.match(unpacked.toString('utf8'), /name: ticket-triage/);
  const resumed = await cli(['publish', file, '--json'], { env, fetch: fakeApi({ listingStatus: 409 }).fetch });
  assert.equal(resumed.json.data.resumed, true);
  assert.equal((await cli(['publish', file, '--json'], { env, fetch: fakeApi({ listingStatus: 403 }).fetch })).json.errors[0].code, 'PT702');
  assert.equal((await cli(['publish', file, '--json'], { env, fetch: fakeApi({ listingStatus: 401 }).fetch })).json.errors[0].code, 'PT701');
  assert.equal((await cli(['publish', file, '--json'], { env, fetch: fakeApi({ putStatus: 500 }).fetch })).json.errors[0].code, 'PT703');
  assert.equal((await cli(['publish', file, '--json'], { env, fetch: fakeApi({ confirm: 422 }).fetch })).json.errors[0].code, 'PT703');
  assert.equal((await cli(['publish', file, '--price-cents', '-1', '--json'], { env })).json.errors[0].code, 'PT002');
  const dir = tmpdir();
  write(dir, 'n.prompt', 'prompt N { body { text`x`; } }');
  assert.equal((await cli(['publish', 'n.prompt', '--dry-run', '--json'], { cwd: dir, env })).json.errors[0].code, 'PT602');
});

test('tar entries are valid ustar', () => {
  const t = tar([{ path: 'SKILL.md', content: 'hello' }]);
  assert.equal(t.length, 512 * 2 + 1024);
  assert.equal(t.subarray(257, 262).toString(), 'ustar');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : t[i];
  assert.equal(parseInt(t.subarray(148, 154).toString(), 8), sum);
  assert.throws(() => tar([{ path: 'x'.repeat(101), content: '' }]), /too long/);
  fs.writeFileSync(path.join(tmpdir(), 'ok.tar'), t);
});
