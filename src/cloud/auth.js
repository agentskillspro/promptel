// login, logout, whoami, shares: the AgentSkillsPro account commands.
//
// login uses the API's device-code flow, the same one asp and serum use: the
// CLI keeps a long secret it never shows, and the person approves a short code
// in the console. For agents (which cannot click a link), `--no-wait` returns
// the link and code at once and `--resume` waits for the approval later.

import fs from 'node:fs';
import path from 'node:path';
import { diag, PromptelError } from '../errors.js';
import { cloudConfig, configDir, saveLogin, clearLogin } from './config.js';
import { AspClient } from './client.js';
import { readStdin } from '../cli/params.js';

const PENDING = 'promptel-login.json';

const sleep = (io) => io.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
const now = (io) => (io.now ? io.now() : Date.now());

function pendingPath(env) {
  return path.join(configDir(env), PENDING);
}

function savePending(env, data) {
  const dir = configDir(env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = pendingPath(env);
  try {
    fs.unlinkSync(p);
  } catch {
    // none yet
  }
  // The device code is the CLI's secret half: private file, created exclusively.
  const fd = fs.openSync(p, 'wx', 0o600);
  try {
    fs.writeSync(fd, JSON.stringify(data));
  } finally {
    fs.closeSync(fd);
  }
}

function loadPending(env) {
  try {
    const st = fs.lstatSync(pendingPath(env));
    if (!st.isFile()) return null;
    return JSON.parse(fs.readFileSync(pendingPath(env), 'utf8'));
  } catch {
    return null;
  }
}

function dropPending(env) {
  try {
    fs.unlinkSync(pendingPath(env));
  } catch {
    // already gone
  }
}

function linkFor(start) {
  return start.verification_uri.includes('?') ? start.verification_uri : `${start.verification_uri}?code=${encodeURIComponent(start.user_code)}`;
}

async function signedIn(io, cfg, client, token, how) {
  const s = await client.session(token);
  const saved = saveLogin(io.env, cfg.url, token, s.workspace_id || null);
  return {
    data: {
      status: 'signed_in',
      api: cfg.url,
      workspaceId: s.workspace_id || null,
      email: s.email || null,
      profile: saved.profile,
      file: saved.file,
      via: how,
    },
    diagnostics: [],
    next: ['promptel whoami --json'],
    text: `Signed in to workspace ${s.workspace_id}${s.email ? ` as ${s.email}` : ''} (${cfg.url}).\nThe login is stored in ${saved.file} and shared with asp, serum and skillsdbg.\n`,
  };
}

export async function cmdLogin(opts, io) {
  const env = io.env;
  const cfg = cloudConfig(env);
  const client = new AspClient({ url: cfg.url, apiKey: null, fetchImpl: io.fetch });

  if (opts.keyStdin) {
    const key = (await readStdin(io)).trim();
    if (!key) throw new PromptelError(diag('PT003', 'no key on stdin', { hint: 'pipe the key in: printf %s "$KEY" | promptel login --key-stdin' }));
    return signedIn(io, cfg, client, key, 'key');
  }

  let pending;
  if (opts.resume) {
    pending = loadPending(env);
    if (!pending || pending.url !== cfg.url) {
      throw new PromptelError(diag('PT707', 'there is no sign-in waiting to be resumed for this server', { hint: 'start one with `promptel login --no-wait`' }));
    }
  } else {
    const res = await client.request('POST', '/v1/auth/device/start', undefined, { auth: false });
    if (!res.ok || !res.json || !res.json.device_code) throw client.fail(res, 'starting the sign-in');
    const s = res.json;
    pending = {
      url: cfg.url,
      deviceCode: s.device_code,
      userCode: s.user_code,
      link: linkFor(s),
      interval: Math.max(1, Number(s.interval) || 5),
      expiresAt: now(io) + (Number(s.expires_in) || 600) * 1000,
    };
    savePending(env, pending);
    if (opts.wait === false) {
      return {
        data: { status: 'pending', api: cfg.url, link: pending.link, userCode: pending.userCode, expiresAt: new Date(pending.expiresAt).toISOString() },
        diagnostics: [],
        next: ['promptel login --resume --json   # after the user approves the link'],
        text: `Open:  ${pending.link}\nCode:  ${pending.userCode}\n\nThen run: promptel login --resume\n`,
      };
    }
  }

  // Waiting: the link goes to stderr so it is visible even with --json.
  if (io.stderr && !opts.quietWait) {
    io.stderr.write(`\n  Open:  ${pending.link}\n  Code:  ${pending.userCode}\n\nWaiting for approval… (Ctrl-C to stop; resume later with promptel login --resume)\n`);
  }
  const timeoutAt = opts.timeout != null ? now(io) + Number(opts.timeout) * 1000 : Infinity;
  let interval = pending.interval;
  for (;;) {
    if (now(io) >= pending.expiresAt) {
      dropPending(env);
      throw new PromptelError(diag('PT705', 'the sign-in code expired before it was approved'));
    }
    if (now(io) >= timeoutAt) {
      throw Object.assign(new PromptelError(diag('PT706', `still waiting for approval at ${pending.link}`, { hint: 'approve it there, then run `promptel login --resume`' })), {
        data: { status: 'pending', api: cfg.url, link: pending.link, userCode: pending.userCode },
        next: ['promptel login --resume --json'],
      });
    }
    await sleep(io)(interval * 1000);
    const res = await client.request('POST', '/v1/auth/device/poll', { device_code: pending.deviceCode }, { auth: false });
    if (res.status === 200 && res.json && res.json.token) {
      dropPending(env);
      return signedIn(io, cfg, client, res.json.token, 'device');
    }
    if (res.status === 428) continue;
    if (res.status === 429) {
      interval += 5; // RFC 8628: slow down
      continue;
    }
    if (res.status === 403) {
      dropPending(env);
      throw new PromptelError(diag('PT704', 'the sign-in was rejected in the browser'));
    }
    if (res.status === 410) {
      dropPending(env);
      throw new PromptelError(diag('PT705', 'the sign-in code expired before it was approved'));
    }
    throw client.fail(res, 'waiting for the sign-in');
  }
}

export async function cmdWhoami(opts, io) {
  const cfg = cloudConfig(io.env);
  if (!cfg.apiKey) {
    return {
      data: { signedIn: false, api: cfg.url, file: cfg.file },
      diagnostics: [],
      next: ['promptel login'],
      text: `Not signed in to ${cfg.url}. Run promptel login (or set ASP_API_KEY).\n`,
    };
  }
  const client = new AspClient({ url: cfg.url, apiKey: cfg.apiKey, fetchImpl: io.fetch });
  const s = await client.session();
  return {
    data: {
      signedIn: true,
      api: cfg.url,
      workspaceId: s.workspace_id || null,
      email: s.email || null,
      principal: s.principal || null,
      keySource: cfg.keySource,
    },
    diagnostics: [],
    next: [],
    text: `Signed in to workspace ${s.workspace_id}${s.email ? ` as ${s.email}` : ''} (${cfg.url}, credential from ${cfg.keySource}).\n`,
  };
}

export async function cmdLogout(opts, io) {
  const cfg = cloudConfig(io.env);
  let revoked = false;
  if (opts.revoke && cfg.apiKey) {
    const client = new AspClient({ url: cfg.url, apiKey: cfg.apiKey, fetchImpl: io.fetch });
    const s = await client.session();
    if (s.principal !== 'api_key' || !s.session_id) {
      throw new PromptelError(diag('PT703', 'this credential is not an API key, so it cannot be revoked from the CLI', { hint: 'sign out of the session in the console' }));
    }
    const res = await client.request('DELETE', `/v1/auth/keys/${encodeURIComponent(s.session_id)}`);
    if (res.status !== 204 && res.status !== 404) throw client.fail(res, 'revoking the key');
    revoked = true;
  }
  dropPending(io.env);
  const { cleared, file } = clearLogin(io.env, cfg.url, { all: !!opts.all });
  const fromEnv = cfg.keySource === 'ASP_API_KEY';
  const lines = [];
  if (revoked) lines.push('Revoked the key on the server.');
  lines.push(cleared ? `Signed out of ${opts.all ? 'every server' : cfg.url} (removed from ${file}; asp, serum and skillsdbg share this login).` : 'No stored login to remove.');
  if (!revoked && cleared) lines.push('The key still exists on the workspace; run promptel logout --revoke next time, or revoke it in the console if it was lost.');
  if (fromEnv) lines.push('ASP_API_KEY is still set in your environment; unset it to stop using that key.');
  return { data: { api: cfg.url, cleared, revoked, envKeyStillSet: fromEnv }, diagnostics: [], next: [], text: lines.join('\n') + '\n' };
}

export async function cmdShares(opts, io) {
  const cfg = cloudConfig(io.env);
  const client = new AspClient({ url: cfg.url, apiKey: cfg.apiKey, fetchImpl: io.fetch });
  if (opts.delete) {
    const res = await client.request('DELETE', `/v1/promptel/shares/${encodeURIComponent(opts.delete)}`);
    if (res.status === 404) throw new PromptelError(diag('PT703', `no share ${opts.delete} in your workspace`));
    if (res.status !== 204) throw client.fail(res, 'deleting the share');
    return { data: { deleted: opts.delete }, diagnostics: [], next: [], text: `Deleted ${opts.delete}; its link no longer works.\n` };
  }
  const res = await client.request('GET', '/v1/promptel/shares');
  if (!res.ok || !res.json) throw client.fail(res, 'listing your shares');
  const shares = res.json.shares || [];
  const text = shares.length
    ? shares.map((s) => `${s.id}  ${s.name}  expires ${s.expires_at}\n  ${s.url}`).join('\n') + '\n'
    : 'No shared prompts. Share one with: promptel share <file>\n';
  return { data: { api: cfg.url, shares }, diagnostics: [], next: [], text };
}
