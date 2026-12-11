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

test('credentials: the shared config in both asp and serum layouts, bound to the server that issued them', () => {
  const dir = tmpdir();
  const env = { ASP_CONFIG_DIR: dir };
  assert.equal(configFile(env), path.join(dir, 'config.toml'), 'ASP_CONFIG_DIR is the agentskillspro directory itself, as in asp and serum');
  assert.equal(cloudConfig(env).apiKey, null);
  assert.equal(cloudConfig(env).url, 'https://api.agentskillspro.com');
  assert.equal(cloudConfig({ XDG_CONFIG_HOME: '/x', HOME: '/h' }).file, process.platform === 'linux' ? '/x/agentskillspro/config.toml' : cloudConfig({ XDG_CONFIG_HOME: '/x', HOME: '/h' }).file);

  // serum / skillsdbg: top-level token, sent to production (or ASP_API_URL).
  write(dir, 'config.toml', 'token = "aspk_serum"\nworkspace_id = "ws_1"\n');
  assert.equal(cloudConfig(env).apiKey, 'aspk_serum');
  assert.equal(cloudConfig(env).workspaceId, 'ws_1');

  // asp: profiles, with the credential bound to its origin.
  write(dir, 'config.toml', [
    'current = "work"',
    '[profiles.cloud]', 'url = "https://api.agentskillspro.com"', 'kind = "agentskillspro"', 'token = "aspk_cloud"', 'credential_origin = "https://api.agentskillspro.com"',
    '[profiles.work]', 'url = "http://127.0.0.1:9999"', 'kind = "agentskillspro"', 'token = "aspk_work"', 'credential_origin = "http://127.0.0.1:9999"',
    '[profiles.kf]', 'url = "https://kungfu.example"', 'kind = "kungfu"', 'api_key = "kf"', 'credential_origin = "https://kungfu.example"',
  ].join('\n') + '\n');
  assert.deepEqual([cloudConfig(env).url, cloudConfig(env).apiKey], ['http://127.0.0.1:9999', 'aspk_work'], 'the selected asp profile wins');
  assert.equal(cloudConfig({ ...env, ASP_API_URL: 'https://api.agentskillspro.com' }).apiKey, 'aspk_cloud');
  assert.equal(cloudConfig({ ...env, ASP_API_URL: 'https://evil.example' }).apiKey, null, 'no stored token goes to another origin');
  write(dir, 'config.toml', 'current = "kf"\n[profiles.kf]\nurl = "https://kungfu.example"\nkind = "kungfu"\napi_key = "kf"\n');
  assert.equal(cloudConfig(env).url, 'https://api.agentskillspro.com', 'a selected kungfu core is not an AgentSkillsPro API');
  write(dir, 'config.toml', '[profiles.cloud]\nurl = "https://api.agentskillspro.com"\ntoken = "aspk_moved"\ncredential_origin = "https://old.example"\n');
  assert.equal(cloudConfig(env).apiKey, null, 'a token whose origin no longer matches is not sent (asp semantics)');

  // ASP_API_KEY: production, or a server named in ASP_API_URL alongside it.
  assert.equal(cloudConfig({ ...env, ASP_API_KEY: 'env' }).keySource, 'ASP_API_KEY');
  assert.equal(cloudConfig({ ...env, ASP_API_KEY: 'env', ASP_API_URL: 'https://self.example' }).apiKey, 'env');
});

test('login writes a config both asp and serum read; logout forgets it and keeps everything else', async () => {
  const { saveLogin, clearLogin, readConfig } = await import('../src/cloud/config.js');
  const dir = tmpdir();
  const env = { ASP_CONFIG_DIR: path.join(dir, 'asp') };
  write(path.join(dir, 'asp'), 'config.toml', 'current = "cloud"\n[profiles.kf]\nurl = "https://kungfu.example"\nkind = "kungfu"\napi_key = "kf"\ncredential_origin = "https://kungfu.example"\n');
  saveLogin(env, 'https://api.agentskillspro.com', 'aspk_new', 'ws_9');
  const c = readConfig(env);
  assert.equal(c.profiles.cloud.token, 'aspk_new');
  assert.equal(c.profiles.cloud.credential_origin, 'https://api.agentskillspro.com');
  assert.equal(c.profiles.cloud.kind, 'agentskillspro');
  assert.equal(c.token, 'aspk_new', 'serum and skillsdbg read the top-level token');
  assert.equal(c.profiles.kf.api_key, 'kf', 'other cores are untouched');
  assert.equal(c.current, 'cloud');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'asp/config.toml')).mode & 0o777, 0o600);
  saveLogin(env, 'http://127.0.0.1:5000', 'aspk_local', 'ws_l');
  assert.equal(readConfig(env).profiles['127-0-0-1-5000'].token, 'aspk_local', 'another server gets its own profile');
  assert.equal(readConfig(env).token, 'aspk_new', 'and does not replace the production login');
  clearLogin(env, 'https://api.agentskillspro.com');
  const after = readConfig(env);
  assert.equal(after.profiles.cloud.token, undefined);
  assert.equal(after.token, undefined);
  assert.equal(after.profiles['127-0-0-1-5000'].token, 'aspk_local');
  assert.equal(after.profiles.kf.api_key, 'kf');
  clearLogin(env, 'https://api.agentskillspro.com', { all: true });
  assert.equal(readConfig(env).profiles['127-0-0-1-5000'].token, undefined);
  fs.rmSync(path.join(dir, 'asp/config.toml'));
  fs.symlinkSync('/etc/hostname', path.join(dir, 'asp/config.toml'));
  assert.throws(() => saveLogin(env, 'https://api.agentskillspro.com', 'x'), /symlink/);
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
