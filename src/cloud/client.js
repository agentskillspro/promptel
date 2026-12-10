// A small client for the AgentSkillsPro API (api.agentskillspro.com).

import { diag, PromptelError } from '../errors.js';
import { VERSION } from '../version.js';
import { isSafeUrl } from './config.js';

export class AspClient {
  constructor({ url, apiKey, fetchImpl }) {
    this.url = url;
    this.apiKey = apiKey;
    this.fetch = fetchImpl || globalThis.fetch;
  }

  async request(method, path, body, { auth = true } = {}) {
    if (auth && !this.apiKey) {
      throw new PromptelError(diag('PT701', 'this needs an AgentSkillsPro API key', {
        hint: 'set ASP_API_KEY (create one at https://console.agentskillspro.com/keys), or sign in with another AgentSkillsPro tool',
      }));
    }
    if (!isSafeUrl(this.url)) {
      throw new PromptelError(diag('PT703', `refusing to talk to ${this.url}: the AgentSkillsPro API must use https`, { hint: 'fix ASP_API_URL (http is only allowed for localhost)' }));
    }
    let res;
    try {
      res = await this.fetch(this.url + path, {
        method,
        headers: {
          'user-agent': `promptel/${VERSION}`,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(auth ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'error',
      });
    } catch (e) {
      throw new PromptelError(diag('PT703', `could not reach ${this.url}: ${e.message}`, { hint: 'check your connection and ASP_API_URL' }));
    }
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, json, text };
  }

  fail(res, what) {
    if (res.status === 401) return new PromptelError(diag('PT701', `${what}: the API key was rejected (401)`, { hint: 'check ASP_API_KEY' }));
    if (res.status === 403) return new PromptelError(diag('PT702', `${what}: your AgentSkillsPro plan does not allow this (403)`));
    const msg = (res.json && (res.json.error || res.json.message)) || res.text.slice(0, 200) || `HTTP ${res.status}`;
    return new PromptelError(diag('PT703', `${what} failed (${res.status}): ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`));
  }

  async capabilities() {
    const res = await this.request('GET', '/v1/capabilities', undefined, { auth: false });
    if (!res.ok || !res.json || !Array.isArray(res.json.capabilities)) throw this.fail(res, 'checking server capabilities');
    return res.json.capabilities;
  }

  async requireCapability(cap, what) {
    const caps = await this.capabilities();
    if (!caps.includes(cap)) {
      throw new PromptelError(diag('PT702', `${this.url} does not offer ${what} (capability "${cap}" is missing)`, {
        hint: 'check ASP_API_URL; self-hosted servers may not offer this',
      }));
    }
  }
}
