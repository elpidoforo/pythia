'use strict';
// Optional natural voice for the Pythia Guide (OpenRouter text-to-speech). OFF unless env OPENROUTER_API_KEY is set.
// The key is read from the environment at call time only: never stored, logged, audited, returned or put in an error message.
// Only one host is ever called. The reply is a raw audio stream (not JSON); it is size-capped, type-checked and returned as a Buffer.
const crypto = require('node:crypto');

const URL_SPEECH = 'https://openrouter.ai/api/v1/audio/speech'; // the only host this module will ever call
const DEFAULT_MODEL = 'elevenlabs/eleven-flash-v2.5'; // 32 languages including Greek per the OpenRouter model list; override with GUIDE_TTS_MODEL. Not benchmarked here.
const DEFAULT_VOICE = 'george';
const MAX_TEXT = 500;
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const CACHE_ENTRIES = 60, CACHE_BYTES = 12 * 1024 * 1024;

const intEnv = (v, d, lo, hi) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v, d) => (typeof v === 'string' && /^[A-Za-z0-9._:\/-]{1,80}$/.test(v.trim()) ? v.trim() : d);
function config(env = process.env) {
  return {
    enabled: typeof env.OPENROUTER_API_KEY === 'string' && env.OPENROUTER_API_KEY.trim().length > 0,
    model: str(env.GUIDE_TTS_MODEL, DEFAULT_MODEL),
    voice: { en: str(env.GUIDE_TTS_VOICE_EN, DEFAULT_VOICE), el: str(env.GUIDE_TTS_VOICE_EL, DEFAULT_VOICE) },
    timeout_ms: intEnv(env.GUIDE_TTS_TIMEOUT_MS, 15000, 1000, 60000),
  };
}

let injected = { fetch: null }; // tests only: a stub that replaces the network
const setFetch = (fn) => { injected = { fetch: fn || null }; };

// ---- small in-memory LRU: repeated lines (the greeting, the tour steps) are synthesised once.
const cache = new Map(); let cacheBytes = 0;
const cacheKey = (model, voice, lang, text) => crypto.createHash('sha256').update([model, voice, lang, text].join('|')).digest('hex');
function cacheGet(k) { const v = cache.get(k); if (!v) return null; cache.delete(k); cache.set(k, v); return v; }
function cacheSet(k, v) {
  if (v.buf.length > CACHE_BYTES) return;
  if (cache.has(k)) { cacheBytes -= cache.get(k).buf.length; cache.delete(k); }
  cache.set(k, v); cacheBytes += v.buf.length;
  while (cache.size > CACHE_ENTRIES || cacheBytes > CACHE_BYTES) { const first = cache.keys().next().value; cacheBytes -= cache.get(first).buf.length; cache.delete(first); }
}
const cacheClear = () => { cache.clear(); cacheBytes = 0; };
const cacheStats = () => ({ entries: cache.size, bytes: cacheBytes });

// Reads the body but stops as soon as the cap is passed, so a hostile or broken upstream cannot fill memory.
async function readCapped(res, cap) {
  const len = Number(res.headers && res.headers.get && res.headers.get('content-length'));
  if (Number.isFinite(len) && len > cap) return null;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > cap) { try { await reader.cancel(); } catch { /* */ } return null; } parts.push(Buffer.from(value)); }
    return Buffer.concat(parts, n);
  }
  const ab = await res.arrayBuffer(); if (ab.byteLength > cap) return null; return Buffer.from(ab);
}

// synth({text, lang, env, fetch}) => {ok:true, buf, mime, cached, model, voice} | {ok:false, reason}
// The caller has already validated and capped the text. Reasons: disabled, bad_input, http_<status>, bad_response, response_too_large, timeout, network_error.
async function synth(opts = {}) {
  const env = opts.env || process.env, c = config(env);
  if (!c.enabled) return { ok: false, reason: 'disabled' };
  const lang = opts.lang === 'el' ? 'el' : 'en', text = typeof opts.text === 'string' ? opts.text.trim() : '';
  if (!text || text.length > MAX_TEXT) return { ok: false, reason: 'bad_input' };
  const voice = c.voice[lang], key = cacheKey(c.model, voice, lang, text), hit = cacheGet(key);
  if (hit) return { ok: true, buf: hit.buf, mime: hit.mime, cached: true, model: c.model, voice };
  const doFetch = opts.fetch || injected.fetch || globalThis.fetch, ac = new AbortController(), timer = setTimeout(() => ac.abort(), c.timeout_ms);
  try {
    const res = await doFetch(URL_SPEECH, { method: 'POST', redirect: 'error', signal: ac.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.OPENROUTER_API_KEY.trim(), 'x-title': 'Pythia' },
      body: JSON.stringify({ model: c.model, input: text, voice, response_format: 'mp3', speed: 0.95 }) });
    if (!res || !res.ok) return { ok: false, reason: 'http_' + (res && res.status ? res.status : 'error') };
    const type = String((res.headers && res.headers.get && res.headers.get('content-type')) || 'audio/mpeg').split(';')[0].trim().toLowerCase();
    if (!/^audio\/(mpeg|mp3|wav|x-wav|ogg|opus|webm|aac|mp4|pcm|l16)$/.test(type)) return { ok: false, reason: 'bad_response' }; // JSON error bodies and HTML are not audio
    const buf = await readCapped(res, MAX_AUDIO_BYTES);
    if (!buf) return { ok: false, reason: 'response_too_large' };
    if (buf.length < 64) return { ok: false, reason: 'bad_response' };
    const mime = type === 'audio/mp3' ? 'audio/mpeg' : type;
    if (mime !== 'audio/mpeg') return { ok: false, reason: 'bad_type' };
    cacheSet(key, { buf, mime });
    return { ok: true, buf, mime, cached: false, model: c.model, voice };
  } catch (e) {
    return { ok: false, reason: e && e.name === 'AbortError' ? 'timeout' : 'network_error' }; // never echo e.message: it could carry request details
  } finally { clearTimeout(timer); }
}
// Cache lookup without any network call (the endpoint serves a repeated line before it counts against the daily cap).
function peek(text, lang, env = process.env) {
  const c = config(env), l = lang === 'el' ? 'el' : 'en', t = typeof text === 'string' ? text.trim() : '';
  if (!c.enabled || !t) return null; const hit = cacheGet(cacheKey(c.model, c.voice[l], l, t)); return hit ? { ok: true, buf: hit.buf, mime: hit.mime, cached: true, model: c.model, voice: c.voice[l] } : null;
}
module.exports = { config, synth, peek, setFetch, cacheClear, cacheStats, URL_SPEECH, DEFAULT_MODEL, MAX_TEXT, MAX_AUDIO_BYTES };
