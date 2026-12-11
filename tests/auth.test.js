import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli, tmpdir, write } from './helpers.js';
import { readConfig } from '../src/cloud/config.js';

/** A fake AgentSkillsPro API with the device flow. `script` is the sequence of poll answers. */
function fakeApi({ script = [428, 200], token = 'aspk_granted', workspace = 'ws_test', keys = { aspk_granted: true, aspk_ci: true } } = {}) {
  const calls = [];
  const polls = [...script];
  const shares = [{ id: 'pts_a', name: 'TicketTriage', url: 'https://promptel.agentskillspro.com/s/?id=pts_a', created_at: '2026-12-11T00:00:00Z', expires_at: '2027-03-11T00:00:00Z' }];
  const json = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const auth = (init.headers || {}).authorization || null;
    const bearer = auth && auth.replace(/^Bearer /, '');
    calls.push({ method: init.method, path: u.pathname, auth, body: init.body ? JSON.parse(init.body) : undefined, redirect: init.redirect });
    if (u.pathname === '/v1/auth/device/start') {
      return json(200, { device_code: 'dev-secret', user_code: 'ABCD-EFGH', verification_uri: 'https://console.example/device', interval: 5, expires_in: 600 });
    }
    if (u.pathname === '/v1/auth/device/poll') {
      const next = polls.shift() ?? 428;
      if (next === 200) return json(200, { status: 'granted', token, token_type: 'bearer', workspace_id: workspace });
      return json(next, { status: { 428: 'authorization_pending', 429: 'slow_down', 403: 'denied', 410: 'expired' }[next] });
    }
    if (!bearer || !keys[bearer]) return json(401, { error: 'invalid or expired credential' });
    if (u.pathname === '/v1/auth/session') return json(200, { workspace_id: workspace, user_id: null, email: 'dev@example.com', principal: 'api_key', session_id: 'key_1', is_staff: false });
    if (u.pathname === '/v1/auth/keys/key_1' && init.method === 'DELETE') {
      keys[bearer] = false;
      return json(204);
    }
    if (u.pathname === '/v1/promptel/shares' && init.method === 'GET') return json(200, { shares });
    if (u.pathname === '/v1/promptel/shares/pts_a' && init.method === 'DELETE') return json(204);
    if (u.pathname.startsWith('/v1/promptel/shares/') && init.method === 'DELETE') return json(404, { error: 'not found' });
    return json(404, { error: 'not found' });
  };
  return { fetch, calls };
}

function clock() {
  let t = 1_000_000;
  const slept = [];
  return { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; }, slept };
}

const envFor = (dir, extra = {}) => ({ ASP_CONFIG_DIR: path.join(dir, 'asp'), ...extra });

test('login: device flow, waits through pending and slow_down, stores a shared login', async () => {
  const dir = tmpdir();
  const api = fakeApi({ script: [428, 429, 428, 200] });
  const c = clock();
  const r = await cli(['login', '--json'], { env: envFor(dir), fetch: api.fetch, ...c });
  assert.equal(r.code, 0, JSON.stringify(r.json && r.json.errors));
  assert.equal(r.json.data.status, 'signed_in');
  assert.equal(r.json.data.workspaceId, 'ws_test');
  assert.equal(r.json.data.profile, 'cloud');
  assert.match(r.stderr, /Open: {2}https:\/\/console\.example\/device\?code=ABCD-EFGH/, 'the link is shown on stderr even with --json');
  assert.deepEqual(c.slept, [5000, 5000, 10000, 10000], 'slow_down adds 5 seconds');
  assert.ok(api.calls.every((x) => x.redirect === 'error'), 'never follows redirects');
  const cfg = readConfig(envFor(dir));
  assert.equal(cfg.profiles.cloud.token, 'aspk_granted');
  assert.equal(cfg.token, 'aspk_granted');
  assert.equal(fs.existsSync(path.join(dir, 'asp/promptel-login.json')), false, 'the pending device code is removed');

  const who = await cli(['whoami', '--json'], { env: envFor(dir), fetch: api.fetch });
  assert.equal(who.json.data.signedIn, true);
  assert.equal(who.json.data.email, 'dev@example.com');
  assert.match(who.json.data.keySource, /profiles\.cloud/);
});

test('login --no-wait then --resume (for agents), and the failure modes', async () => {
  const dir = tmpdir();
  const api = fakeApi({ script: [428, 200] });
  const c = clock();
  const start = await cli(['login', '--no-wait', '--json'], { env: envFor(dir), fetch: api.fetch, ...c });
  assert.equal(start.code, 0);
  assert.equal(start.json.data.status, 'pending');
  assert.equal(start.json.data.link, 'https://console.example/device?code=ABCD-EFGH');
  assert.equal(start.json.next[0].split('   ')[0], 'promptel login --resume --json');
  assert.doesNotMatch(start.stdout, /dev-secret/, 'the device code is never printed');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'asp/promptel-login.json')).mode & 0o777, 0o600);
  const done = await cli(['login', '--resume', '--json'], { env: envFor(dir), fetch: api.fetch, ...c });
  assert.equal(done.json.data.status, 'signed_in');

  const none = await cli(['login', '--resume', '--json'], { env: envFor(tmpdir()), fetch: api.fetch, ...c });
  assert.equal(none.code, 2);
  assert.equal(none.json.errors[0].code, 'PT707');

  const slow = await cli(['login', '--timeout', '7', '--json'], { env: envFor(tmpdir()), fetch: fakeApi({ script: [428, 428, 428] }).fetch, ...clock() });
  assert.equal(slow.code, 3);
  assert.equal(slow.json.errors[0].code, 'PT706');
  assert.equal(slow.json.data.status, 'pending');
  assert.equal(slow.json.next[0], 'promptel login --resume --json');

  const denied = await cli(['login', '--json'], { env: envFor(tmpdir()), fetch: fakeApi({ script: [403] }).fetch, ...clock() });
  assert.equal(denied.json.errors[0].code, 'PT704');
  const expired = await cli(['login', '--json'], { env: envFor(tmpdir()), fetch: fakeApi({ script: [410] }).fetch, ...clock() });
  assert.equal(expired.json.errors[0].code, 'PT705');
  const neverApproved = await cli(['login', '--json'], { env: envFor(tmpdir()), fetch: fakeApi({ script: Array(200).fill(428) }).fetch, ...clock() });
  assert.equal(neverApproved.json.errors[0].code, 'PT705', 'expires_in is honoured');
});

test('login --key-stdin checks the key first; whoami, shares, logout --revoke', async () => {
  const dir = tmpdir();
  const api = fakeApi();
  const bad = await cli(['login', '--key-stdin', '--json'], { env: envFor(dir), fetch: api.fetch, stdin: 'aspk_wrong\n' });
  assert.equal(bad.code, 3);
  assert.equal(bad.json.errors[0].code, 'PT701');
  assert.equal(fs.existsSync(path.join(dir, 'asp/config.toml')), false, 'a refused key is not stored');
  const empty = await cli(['login', '--key-stdin', '--json'], { env: envFor(dir), fetch: api.fetch, stdin: '' });
  assert.equal(empty.json.errors[0].code, 'PT003');
  const ok = await cli(['login', '--key-stdin', '--json'], { env: envFor(dir), fetch: api.fetch, stdin: 'aspk_ci\n' });
  assert.equal(ok.json.data.via, 'key');

  const list = await cli(['shares', '--json'], { env: envFor(dir), fetch: api.fetch });
  assert.equal(list.json.data.shares[0].id, 'pts_a');
  assert.match((await cli(['shares'], { env: envFor(dir), fetch: api.fetch })).stdout, /pts_a {2}TicketTriage/);
  assert.equal((await cli(['shares', '--delete', 'pts_a', '--json'], { env: envFor(dir), fetch: api.fetch })).json.data.deleted, 'pts_a');
  assert.equal((await cli(['shares', '--delete', 'pts_nope', '--json'], { env: envFor(dir), fetch: api.fetch })).json.errors[0].code, 'PT703');

  const out = await cli(['logout', '--revoke', '--json'], { env: envFor(dir), fetch: api.fetch });
  assert.equal(out.json.data.revoked, true);
  assert.equal(out.json.data.cleared, 2);
  assert.ok(api.calls.some((x) => x.method === 'DELETE' && x.path === '/v1/auth/keys/key_1'));
  const after = await cli(['whoami', '--json'], { env: envFor(dir), fetch: api.fetch });
  assert.equal(after.json.data.signedIn, false);
  assert.equal(after.json.next[0], 'promptel login');
  const shares = await cli(['shares', '--json'], { env: envFor(dir), fetch: api.fetch });
  assert.equal(shares.json.errors[0].code, 'PT701');
  assert.match(shares.json.errors[0].hint, /promptel login/);
  const again = await cli(['logout'], { env: envFor(dir), fetch: api.fetch });
  assert.match(again.stdout, /No stored login/);

  const envKey = await cli(['logout', '--json'], { env: envFor(dir, { ASP_API_KEY: 'aspk_ci' }), fetch: api.fetch });
  assert.equal(envKey.json.data.envKeyStillSet, true);
  const revokedKey = await cli(['whoami', '--json'], { env: envFor(dir, { ASP_API_KEY: 'aspk_granted_revoked' }), fetch: api.fetch });
  assert.equal(revokedKey.json.errors[0].code, 'PT701', 'a revoked key is reported, not trusted');
});

test('a login from serum or asp is used by promptel', async () => {
  const dir = tmpdir();
  write(path.join(dir, 'asp'), 'config.toml', 'token = "aspk_granted"\nworkspace_id = "ws_test"\n');
  const r = await cli(['whoami', '--json'], { env: envFor(dir), fetch: fakeApi().fetch });
  assert.equal(r.json.data.signedIn, true);
  assert.match(r.json.data.keySource, /\(token\)$/);
});
