// AgentSkillsPro credentials, shared with the other AgentSkillsPro CLIs.
//
// One file, `<config dir>/agentskillspro/config.toml`, the same one `asp`,
// `serum` and `skillsdbg` use, so signing in with any of them signs in all:
//
//   <config dir> = $XDG_CONFIG_HOME or ~/.config (Linux),
//                  ~/Library/Application Support (macOS), %APPDATA% (Windows)
//   ASP_CONFIG_DIR replaces the whole `<config dir>/agentskillspro` directory.
//
// Two layouts live in that file, and promptel reads both:
//
//   current = "cloud"                      # asp: one profile per server
//   [profiles.cloud]
//   url = "https://api.agentskillspro.com"
//   kind = "agentskillspro"
//   token = "aspk_..."
//   workspace_id = "ws_..."
//   credential_origin = "https://api.agentskillspro.com"
//
//   token = "aspk_..."                     # serum / skillsdbg: top level
//   workspace_id = "ws_..."
//
// A profile's token is only ever sent to the origin it was issued by
// (`credential_origin`), exactly as asp does. `promptel login` writes both
// layouts for the production API, so every CLI finds the login.
//
// Environment: ASP_API_URL, ASP_API_KEY, ASP_CONFIG_DIR.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { diag, PromptelError } from '../errors.js';

export const DEFAULT_API_URL = 'https://api.agentskillspro.com';
export const SITE_URL = 'https://promptel.agentskillspro.com';
const CLOUD = 'cloud';

const clean = (u) => String(u).trim().replace(/\/+$/, '');
const envVar = (env, k) => (env[k] != null && String(env[k]).trim() !== '' ? String(env[k]).trim() : null);

export function origin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The directory holding config.toml. */
export function configDir(env = process.env) {
  const explicit = envVar(env, 'ASP_CONFIG_DIR');
  if (explicit) return explicit;
  const home = env.HOME || env.USERPROFILE || os.homedir();
  let base;
  if (process.platform === 'win32') base = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  else if (process.platform === 'darwin') base = path.join(home, 'Library', 'Application Support');
  else base = envVar(env, 'XDG_CONFIG_HOME') || path.join(home, '.config');
  return path.join(base, 'agentskillspro');
}

export function configFile(env = process.env) {
  return path.join(configDir(env), 'config.toml');
}

/** Read the shared config as a plain object ({} when absent). Refuses symlinks. */
export function readConfig(env = process.env) {
  const p = configFile(env);
  let st;
  try {
    st = fs.lstatSync(p);
  } catch {
    return {};
  }
  if (st.isSymbolicLink()) {
    throw new PromptelError(diag('PT703', `${p} is a symlink; it holds credentials, so promptel will not follow it`, { hint: 'replace it with a regular file' }));
  }
  if (!st.isFile()) return {};
  try {
    return parseToml(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    throw new PromptelError(diag('PT703', `cannot parse ${p}: ${String(e.message).split('\n')[0]}`));
  }
}

function writeConfig(env, data) {
  const dir = configDir(env);
  const p = configFile(env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let st;
  try {
    st = fs.lstatSync(p);
  } catch {
    st = null;
  }
  if (st && st.isSymbolicLink()) {
    throw new PromptelError(diag('PT703', `${p} is a symlink; it holds credentials, so promptel will not write through it`));
  }
  // Write a complete private file next to the old one, then rename it into place,
  // so an interrupted save leaves the old config or the new one, never half of one.
  const tmp = path.join(dir, `.config.toml~promptel-${process.pid}-${Date.now()}`);
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeSync(fd, stringifyToml(data) + '\n');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, p);
  try {
    fs.chmodSync(p, 0o600);
  } catch {
    // Windows: the file inherits the profile directory's ACL.
  }
  return p;
}

const isAspProfile = (p) => p && typeof p === 'object' && (p.kind == null || p.kind === 'agentskillspro');

/**
 * Where to talk to and with which credential.
 * Returns { url, apiKey, keySource, workspaceId, profile, file, siteUrl }.
 */
export function cloudConfig(env = process.env) {
  const file = configFile(env);
  let data;
  try {
    data = readConfig(env);
  } catch {
    data = {};
  }
  const profiles = data.profiles && typeof data.profiles === 'object' ? data.profiles : {};

  // 1. Which server: ASP_API_URL, else asp's selected AgentSkillsPro profile, else cloud.
  let profileName = null;
  let url = envVar(env, 'ASP_API_URL');
  if (!url) {
    const current = typeof data.current === 'string' ? data.current : null;
    if (current && isAspProfile(profiles[current]) && profiles[current].url) {
      profileName = current;
      url = profiles[current].url;
    } else if (isAspProfile(profiles[CLOUD]) && profiles[CLOUD].url) {
      profileName = CLOUD;
      url = profiles[CLOUD].url;
    } else url = DEFAULT_API_URL;
  }
  url = clean(url);
  const here = origin(url);
  const isDefault = here === origin(DEFAULT_API_URL);

  // 2. Which credential, never sent anywhere it was not issued for.
  let apiKey = null;
  let keySource = null;
  let workspaceId = null;
  const envKey = envVar(env, 'ASP_API_KEY');
  if (envKey && (isDefault || envVar(env, 'ASP_API_URL'))) {
    apiKey = envKey;
    keySource = 'ASP_API_KEY';
  }
  if (!apiKey) {
    const names = [profileName, CLOUD, ...Object.keys(profiles)].filter((n, i, a) => n && a.indexOf(n) === i);
    for (const n of names) {
      const pr = profiles[n];
      if (isAspProfile(pr) && typeof pr.token === 'string' && pr.token && pr.credential_origin === here) {
        apiKey = pr.token;
        keySource = `${file} [profiles.${n}]`;
        workspaceId = pr.workspace_id || null;
        profileName = profileName || n;
        break;
      }
    }
  }
  if (!apiKey && typeof data.token === 'string' && data.token && (isDefault || envVar(env, 'ASP_API_URL'))) {
    // serum / skillsdbg layout: used for ASP_API_URL or the production API, as serum does.
    apiKey = data.token;
    keySource = `${file} (token)`;
    workspaceId = data.workspace_id || null;
  }
  return {
    url,
    apiKey,
    keySource,
    workspaceId,
    profile: profileName,
    file,
    siteUrl: clean(env.PROMPTEL_SITE_URL || SITE_URL),
  };
}

/** Keys only travel over HTTPS (plain HTTP is allowed for localhost development). */
export function isSafeUrl(u) {
  try {
    const x = new URL(u);
    if (x.username || x.password) return false;
    if (x.protocol === 'https:') return true;
    return x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname);
  } catch {
    return false;
  }
}

function profileFor(data, url) {
  const here = origin(url);
  data.profiles = data.profiles && typeof data.profiles === 'object' ? data.profiles : {};
  if (here === origin(DEFAULT_API_URL)) return CLOUD;
  const cur = typeof data.current === 'string' ? data.current : null;
  if (cur && isAspProfile(data.profiles[cur]) && data.profiles[cur].url && origin(data.profiles[cur].url) === here) return cur;
  for (const [n, p] of Object.entries(data.profiles)) {
    if (isAspProfile(p) && p.url && origin(p.url) === here) return n;
  }
  // asp keeps the login for whatever ASP_API_URL points at in its `cloud` core,
  // so do the same when that profile is free.
  if (!data.profiles[CLOUD]) return CLOUD;
  return new URL(url).host.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
}

/** Store a token for `url` in asp's profile layout (and serum's, for production). */
export function saveLogin(env, url, token, workspaceId) {
  const data = readConfig(env);
  const name = profileFor(data, url);
  const prev = isAspProfile(data.profiles[name]) ? data.profiles[name] : {};
  const profile = { ...prev, url: prev.url || clean(url), kind: 'agentskillspro', token, credential_origin: origin(url) };
  delete profile.api_key;
  if (workspaceId) profile.workspace_id = workspaceId;
  else delete profile.workspace_id;
  data.profiles[name] = profile;
  if (origin(url) === origin(DEFAULT_API_URL)) {
    data.token = token;
    if (workspaceId) data.workspace_id = workspaceId;
  }
  return { file: writeConfig(env, data), profile: name };
}

/** Forget the credential for `url` (or every stored credential, with all). */
export function clearLogin(env, url, { all = false } = {}) {
  const data = readConfig(env);
  const here = origin(url);
  let cleared = 0;
  const profiles = data.profiles && typeof data.profiles === 'object' ? data.profiles : {};
  for (const p of Object.values(profiles)) {
    if (!isAspProfile(p) || !p.token) continue;
    if (all || p.credential_origin === here || (p.url && origin(p.url) === here)) {
      delete p.token;
      delete p.workspace_id;
      delete p.credential_origin;
      cleared++;
    }
  }
  if (data.token && (all || here === origin(DEFAULT_API_URL))) {
    delete data.token;
    delete data.workspace_id;
    cleared++;
  }
  if (!cleared) return { file: configFile(env), cleared };
  return { file: writeConfig(env, data), cleared };
}
