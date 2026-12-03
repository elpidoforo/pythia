'use strict';
// Optional language-model layer (OpenRouter). OFF unless env OPENROUTER_API_KEY is set. The key is read from the environment at call time only:
// it is never stored, logged, audited, returned or put in an error message. A model here only EXPLAINS rows already in the platform; code verifies it (lib/claimcheck.js).
// Defences reimplemented from ideas: spotlighting by datamarking (Hines et al., arXiv 2403.14720) and a per-call canary token that must never come back.
const crypto = require('node:crypto');
const { sha256, now } = require('./util');

const URL_OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions'; // the only host this module will ever call
const LABEL = 'AI-written, not a forecast';
const DEFAULT_MODEL = 'anthropic/claude-haiku-4.5'; // small, cheap, follows JSON instructions; override with PYTHIA_LLM_MODEL. Not benchmarked here.
const MAX_RESPONSE_CHARS = 200000;

const intEnv = (v, d, lo, hi) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
function config(env = process.env) {
  return {
    enabled: typeof env.OPENROUTER_API_KEY === 'string' && env.OPENROUTER_API_KEY.trim().length > 0,
    model: (env.PYTHIA_LLM_MODEL && String(env.PYTHIA_LLM_MODEL).trim()) || DEFAULT_MODEL,
    daily_cap: intEnv(env.PYTHIA_LLM_DAILY_CAP, 50, 0, 100000),
    max_tokens: intEnv(env.PYTHIA_LLM_MAX_TOKENS, 700, 1, 4000),
    timeout_ms: intEnv(env.PYTHIA_LLM_TIMEOUT_MS, 20000, 1000, 120000),
    tenant_cap: intEnv(env.PYTHIA_LLM_TENANT_CAP, 25, 0, 100000),
    cooldown_ms: intEnv(env.PYTHIA_LLM_COOLDOWN_MS, 3000, 0, 600000),
  };
}
// Calls are counted from the audit chain (all tenants, UTC day), so the cap survives restarts. Failed calls count too (the request was sent).
function usedToday(action = 'scoutai.llm_call') {
  try { const { q } = require('./db'); const day = now().slice(0, 10); return q.get('SELECT COUNT(*) AS n FROM audit WHERE action=? AND ts>=?', action, day).n; } catch { return 0; }
}
// Per-tenant daily count and per-actor cooldown, so one user cannot spend the whole shared cap.
function usedTodayBy(tenant, action = 'scoutai.llm_call') { try { const { q } = require('./db'); return q.get('SELECT COUNT(*) AS n FROM audit WHERE action=? AND tenant_id=? AND ts>=?', action, tenant, now().slice(0, 10)).n; } catch { return Infinity; } }
function msSinceLastBy(actor, action = 'scoutai.llm_call') { try { const { q } = require('./db'); const r = q.get('SELECT ts FROM audit WHERE action=? AND actor=? ORDER BY seq DESC LIMIT 1', action, actor); return r ? Date.now() - Date.parse(r.ts) : Infinity; } catch { return 0; } }
function status(env = process.env) { const c = config(env); const used = usedToday(); return { enabled: c.enabled, key_present: c.enabled, model: c.model, daily_cap: c.daily_cap, used_today: used, remaining_today: Math.max(0, c.daily_cap - used), max_tokens: c.max_tokens, timeout_ms: c.timeout_ms, endpoint: 'openrouter.ai', label: LABEL }; }

// Datamarking: every whitespace run in untrusted text becomes a marker character, and the marker is removed from the text first so it cannot be forged.
const MARKERS = ['ˆ', '§', '‸', '☣'];
function spotlight(untrusted, marker) {
  const m = marker || MARKERS[crypto.randomInt(MARKERS.length)];
  const clean = String(untrusted == null ? '' : untrusted).split(m).join('').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
  return { text: clean.trim().replace(/\s+/g, m), marker: m };
}
const newCanary = () => 'CANARY-' + crypto.randomBytes(9).toString('hex');
const leaks = (output, canary) => String(output).includes(canary) || String(output).replace(/[\s\-_.]/g, '').includes(canary.replace(/[\s\-_.]/g, ''));

let injected = { fetch: null }; // tests only: a stub that replaces the network
const setFetch = (fn) => { injected = { fetch: fn || null }; };

// chat({messages:[{role,content}], tenant, actor, purpose, max_tokens, canary, env, fetch}) => {ok:true,text,model,label,usage} | {ok:false,reason}
// The caller builds `messages`; use spotlight() for anything untrusted and pass the canary you put in the system prompt (or let makeCanary() do it).
async function chat(opts = {}) {
  const env = opts.env || process.env, c = config(env);
  if (!c.enabled) return { ok: false, reason: 'disabled' };
  const msgs = opts.messages;
  if (!Array.isArray(msgs) || !msgs.length || !msgs.every(m => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string')) return { ok: false, reason: 'bad_messages' };
  // Optional own budget: a caller (the guide) passes its own audit action name and caps so it never spends Scout AI's. Default behaviour is unchanged.
  const action = typeof opts.action === 'string' && /^[a-z_.]{3,40}$/.test(opts.action) ? opts.action : 'scoutai.llm_call';
  const dailyCap = Number.isInteger(opts.daily_cap) && opts.daily_cap >= 0 ? opts.daily_cap : c.daily_cap, tenantCap = Number.isInteger(opts.tenant_cap) && opts.tenant_cap >= 0 ? opts.tenant_cap : c.tenant_cap;
  if (usedToday(action) >= dailyCap) return { ok: false, reason: 'cap_reached' };
  if (usedTodayBy(opts.tenant || 'system', action) >= tenantCap) return { ok: false, reason: 'tenant_cap_reached' };
  if (c.cooldown_ms > 0 && msSinceLastBy(opts.actor || 'system', action) < c.cooldown_ms) return { ok: false, reason: 'rate_limited' };
  const maxTokens = Math.min(c.max_tokens, intEnv(opts.max_tokens, c.max_tokens, 1, 4000));
  const body = JSON.stringify({ model: c.model, messages: msgs, max_tokens: maxTokens, temperature: 0 });
  const promptHash = sha256(JSON.stringify(msgs));
  // Record BEFORE sending: the cap counts attempts, and the chain holds the prompt hash only (never the prompt, never any secret).
  require('./audit').log(opts.tenant || 'system', opts.actor || 'system', action, 'llm', null, { prompt_sha256: promptHash, model: c.model, max_tokens: maxTokens, purpose: opts.purpose || 'unspecified' });
  const doFetch = opts.fetch || injected.fetch || globalThis.fetch, ac = new AbortController(), timer = setTimeout(() => ac.abort(), c.timeout_ms);
  let res;
  try {
    res = await doFetch(URL_OPENROUTER, { method: 'POST', redirect: 'error', signal: ac.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.OPENROUTER_API_KEY.trim(), 'x-title': 'Pythia' }, body });
    if (!res || !res.ok) return { ok: false, reason: 'http_' + (res && res.status ? res.status : 'error') };
    const raw = await res.text(); if (raw.length > MAX_RESPONSE_CHARS) return { ok: false, reason: 'response_too_large' };
    let j; try { j = JSON.parse(raw); } catch { return { ok: false, reason: 'bad_response' }; }
    const text = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'bad_response' };
    if (opts.canary && leaks(text, opts.canary)) return { ok: false, reason: 'canary_leak' };
    return { ok: true, text, model: c.model, label: LABEL + ' (' + c.model + ')', usage: j.usage && typeof j.usage === 'object' ? { prompt_tokens: Number(j.usage.prompt_tokens) || null, completion_tokens: Number(j.usage.completion_tokens) || null } : null };
  } catch (e) {
    return { ok: false, reason: e && e.name === 'AbortError' ? 'timeout' : 'network_error' }; // never echo e.message: it could contain request details
  } finally { clearTimeout(timer); }
}
module.exports = { status, chat, setFetch, spotlight, newCanary, config, leaks, LABEL, DEFAULT_MODEL, URL_OPENROUTER };
