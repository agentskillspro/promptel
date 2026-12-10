// AgentSkillsPro credentials, shared with the other AgentSkillsPro tools:
//   ASP_API_URL  (default https://api.agentskillspro.com)
//   ASP_API_KEY
//   <config dir>/agentskillspro/config.toml  { api_url, api_key }
// where <config dir> is ASP_CONFIG_DIR, $XDG_CONFIG_HOME, ~/.config, or %APPDATA% on Windows.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';

export const DEFAULT_API_URL = 'https://api.agentskillspro.com';
export const SITE_URL = 'https://promptel.agentskillspro.com';

export function configDir(env = process.env) {
  if (env.ASP_CONFIG_DIR) return env.ASP_CONFIG_DIR;
  if (process.platform === 'win32' && env.APPDATA) return env.APPDATA;
  if (env.XDG_CONFIG_HOME) return env.XDG_CONFIG_HOME;
  return path.join(env.HOME || os.homedir(), '.config');
}

export function configFile(env = process.env) {
  return path.join(configDir(env), 'agentskillspro', 'config.toml');
}

export function cloudConfig(env = process.env) {
  let file;
  const p = configFile(env);
  try {
    file = parseToml(fs.readFileSync(p, 'utf8'));
  } catch {
    file = {};
  }
  const url = (env.ASP_API_URL || file.api_url || DEFAULT_API_URL).replace(/\/+$/, '');
  let apiKey = null;
  let keySource = null;
  // ASP_API_KEY goes to the official API, or to a server named in ASP_API_URL
  // alongside it; a URL that only comes from the config file does not get it.
  const envKeyAllowed = url === DEFAULT_API_URL || !!env.ASP_API_URL;
  if (env.ASP_API_KEY && envKeyAllowed) {
    apiKey = env.ASP_API_KEY;
    keySource = 'ASP_API_KEY';
  } else if (typeof file.api_key === 'string' && file.api_key) {
    // A key saved for another server is never sent to this one.
    const savedFor = (file.api_url || DEFAULT_API_URL).replace(/\/+$/, '');
    if (savedFor === url) {
      apiKey = file.api_key;
      keySource = p;
    }
  }
  return { url, apiKey, keySource, siteUrl: (env.PROMPTEL_SITE_URL || SITE_URL).replace(/\/+$/, '') };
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
