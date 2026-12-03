'use strict';
// Round 4.2 natural voice: POST /guide/speak and lib/tts.js, with the network stubbed. No real OpenRouter call is made (the sandbox cannot reach it).
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-tts-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
delete process.env.OPENROUTER_API_KEY; delete process.env.PYTHIA_CAP_GUIDE_TTS_DAY; delete process.env.PYTHIA_CAP_GUIDE_TTS_SESSION;
const { server } = require('../server'); const { q } = require('../lib/db'); const tts = require('../lib/tts'); const mod = require('../modules/99_guide');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => { tts.setFetch(null); server.close(); });
test.beforeEach(() => { tts.cacheClear(); mod.resetLimits(); tts.setFetch(null); });
const call = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pythia-user': 'u_sd' }, body: JSON.stringify(body) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const mk = async () => (await call('/guide/session', { lang: 'en' })).j.session_id;
const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(200, 7)]);
const audioRes = (buf = MP3, type = 'audio/mpeg') => ({ ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : null) }, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) });
const stub = (fn) => { const calls = []; tts.setFetch(async (url, init) => { calls.push({ url, init }); return fn(url, init, calls.length); }); return calls; };

test('no key: mode off, no upstream call', async () => {
  const calls = stub(() => audioRes()); const s = await mk(); const r = await call('/guide/speak', { session_id: s, text: 'Hello there', lang: 'en' });
  assert.strictEqual(r.s, 200); assert.strictEqual(r.j.mode, 'off'); assert.strictEqual(r.j.reason, 'disabled'); assert.strictEqual(calls.length, 0);
});

test('with a key: audio comes back as base64, request goes to the fixed host with the key only in the header', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; try {
    const calls = stub(() => audioRes()); const s = await mk(); const r = await call('/guide/speak', { session_id: s, text: 'Welcome to Pythia.', lang: 'en' });
    assert.strictEqual(r.j.mode, 'tts'); assert.strictEqual(r.j.mime, 'audio/mpeg'); assert.strictEqual(Buffer.from(r.j.audio_b64, 'base64').length, MP3.length); assert.strictEqual(r.j.cached, false);
    assert.strictEqual(calls.length, 1); assert.strictEqual(calls[0].url, 'https://openrouter.ai/api/v1/audio/speech'); assert.strictEqual(calls[0].init.redirect, 'error');
    const sent = JSON.parse(calls[0].init.body); assert.strictEqual(sent.model, 'elevenlabs/eleven-flash-v2.5'); assert.strictEqual(sent.voice, 'george'); assert.strictEqual(sent.response_format, 'mp3'); assert.ok(!calls[0].init.body.includes('sk-test'));
    assert.ok(!JSON.stringify(r.j).includes('sk-test'), 'the key is never returned');
  } finally { delete process.env.OPENROUTER_API_KEY; }
});

test('Greek uses the Greek voice setting and the env overrides apply', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; process.env.GUIDE_TTS_VOICE_EL = 'nikos'; process.env.GUIDE_TTS_MODEL = 'elevenlabs/eleven-v3'; try {
    const calls = stub(() => audioRes()); const s = await mk(); await call('/guide/speak', { session_id: s, text: 'Καλώς ήρθατε.', lang: 'el' });
    const sent = JSON.parse(calls[0].init.body); assert.strictEqual(sent.voice, 'nikos'); assert.strictEqual(sent.model, 'elevenlabs/eleven-v3');
  } finally { delete process.env.OPENROUTER_API_KEY; delete process.env.GUIDE_TTS_VOICE_EL; delete process.env.GUIDE_TTS_MODEL; }
});

test('cache: the same line costs one upstream call and one audit row', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; try {
    const calls = stub(() => audioRes()); const s = await mk(); const before = q.get("SELECT COUNT(*) AS n FROM audit WHERE action='guide.tts_call'").n;
    const a = await call('/guide/speak', { session_id: s, text: 'Same line twice.', lang: 'en' }); const b = await call('/guide/speak', { session_id: s, text: 'Same line twice.', lang: 'en' });
    assert.strictEqual(a.j.cached, false); assert.strictEqual(b.j.cached, true); assert.strictEqual(b.j.mode, 'tts'); assert.strictEqual(calls.length, 1);
    assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM audit WHERE action='guide.tts_call'").n - before, 1);
    await call('/guide/speak', { session_id: s, text: 'Same line twice.', lang: 'el' }); assert.strictEqual(calls.length, 2, 'language is part of the cache key');
  } finally { delete process.env.OPENROUTER_API_KEY; }
});

test('daily cap: over the cap the answer is mode off and nothing is sent', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; process.env.PYTHIA_CAP_GUIDE_TTS_DAY = '0'; try {
    const calls = stub(() => audioRes()); const s = await mk(); const r = await call('/guide/speak', { session_id: s, text: 'No budget left.', lang: 'en' });
    assert.strictEqual(r.s, 200); assert.strictEqual(r.j.mode, 'off'); assert.strictEqual(r.j.reason, 'cap_reached'); assert.strictEqual(calls.length, 0);
  } finally { delete process.env.OPENROUTER_API_KEY; delete process.env.PYTHIA_CAP_GUIDE_TTS_DAY; }
});

test('daily cap counts attempts from the audit chain and does not use the Scout AI or guide model budgets', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; process.env.PYTHIA_CAP_GUIDE_TTS_DAY = '2'; try {
    const calls = stub(() => audioRes()); const s = await mk(); const used = q.get("SELECT COUNT(*) AS n FROM audit WHERE action='guide.tts_call' AND ts>=?", new Date().toISOString().slice(0, 10)).n;
    process.env.PYTHIA_CAP_GUIDE_TTS_DAY = String(used + 2);
    const r = []; for (const t of ['One line.', 'Two lines.', 'Three lines.']) r.push((await call('/guide/speak', { session_id: s, text: t, lang: 'en' })).j.mode);
    assert.deepStrictEqual(r, ['tts', 'tts', 'off']); assert.strictEqual(calls.length, 2);
    assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM audit WHERE action IN ('scoutai.llm_call','guide.llm_call') AND actor LIKE 'guide:%' AND payload LIKE '%text_sha256%'").n, 0);
  } finally { delete process.env.OPENROUTER_API_KEY; delete process.env.PYTHIA_CAP_GUIDE_TTS_DAY; }
});

test('validation: session, lang and text length are checked; control characters are stripped', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; try {
    const calls = stub(() => audioRes()); const s = await mk(); const ok = (b) => call('/guide/speak', { session_id: s, text: 'Fine text.', lang: 'en', ...b });
    assert.strictEqual((await ok({ lang: 'fr' })).s, 400); assert.strictEqual((await ok({ text: 'x'.repeat(501) })).s, 400); assert.strictEqual((await ok({ text: '' })).s, 400); assert.strictEqual((await ok({ text: '   ' })).s, 400); assert.strictEqual((await ok({ text: 42 })).s, 400);
    assert.strictEqual((await ok({ session_id: 'nope' })).s, 400); assert.strictEqual((await ok({ session_id: 'gs_' + 'b'.repeat(32) })).s, 404); assert.strictEqual((await call('/guide/speak', { text: 'No session', lang: 'en' })).s, 400);
    assert.strictEqual((await ok({ text: 'x'.repeat(500) })).s, 200); assert.strictEqual(calls.length, 1);
    await ok({ text: 'Line\u0000with\u0007controls.' }); const sent = JSON.parse(calls[calls.length - 1].init.body).input; assert.ok(!/[\u0000-\u0008]/.test(sent), sent);
  } finally { delete process.env.OPENROUTER_API_KEY; }
});

test('per-session limit: 429 after the allowed number in the window', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; process.env.PYTHIA_CAP_GUIDE_TTS_SESSION = '2'; try {
    stub(() => audioRes()); const s = await mk(); const t = (n) => call('/guide/speak', { session_id: s, text: 'Limit line ' + n, lang: 'en' });
    assert.strictEqual((await t(1)).s, 200); assert.strictEqual((await t(2)).s, 200); assert.strictEqual((await t(3)).s, 429);
    assert.strictEqual((await call('/guide/speak', { session_id: await mk(), text: 'Other session', lang: 'en' })).s, 200, 'another session is not affected');
  } finally { delete process.env.OPENROUTER_API_KEY; delete process.env.PYTHIA_CAP_GUIDE_TTS_SESSION; }
});

test('upstream failures degrade to mode off: http error, JSON body, too large, network error, timeout shape', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; try {
    const s = await mk(); const run = async (fn, text) => { stub(fn); return (await call('/guide/speak', { session_id: s, text, lang: 'en' })).j; };
    let r = await run(() => ({ ok: false, status: 502, headers: { get: () => null } }), 'Fails 1'); assert.deepStrictEqual([r.mode, r.reason], ['off', 'http_502']);
    r = await run(() => audioRes(Buffer.from('{"error":"nope"}'.repeat(10)), 'application/json'), 'Fails 2'); assert.deepStrictEqual([r.mode, r.reason], ['off', 'bad_response']);
    r = await run(() => audioRes(Buffer.alloc(2 * 1024 * 1024 + 10, 1)), 'Fails 3'); assert.deepStrictEqual([r.mode, r.reason], ['off', 'response_too_large']);
    r = await run(() => { throw new Error('connect ECONNREFUSED with sk-test-secret-123456'); }, 'Fails 4'); assert.deepStrictEqual([r.mode, r.reason], ['off', 'network_error']); assert.ok(!JSON.stringify(r).includes('sk-test'), 'an error message is never echoed');
    r = await run(() => { const e = new Error('x'); e.name = 'AbortError'; throw e; }, 'Fails 5'); assert.deepStrictEqual([r.mode, r.reason], ['off', 'timeout']);
    r = await run(() => audioRes(Buffer.alloc(10)), 'Fails 6'); assert.strictEqual(r.mode, 'off', 'a few bytes is not audio');
    assert.strictEqual(tts.cacheStats().entries, 0, 'failures are not cached');
  } finally { delete process.env.OPENROUTER_API_KEY; }
});

test('audit holds a hash and a length, never the spoken text, the key or the session id', async () => {
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; try {
    stub(() => audioRes()); const s = await mk(); const secret = 'Distinctive spoken sentence about Nicosia.'; await call('/guide/speak', { session_id: s, text: secret, lang: 'en' });
    const row = q.get("SELECT actor, payload FROM audit WHERE action='guide.tts_call' ORDER BY seq DESC LIMIT 1"); const all = JSON.stringify(row);
    assert.ok(!all.includes('Nicosia')); assert.ok(!all.includes('sk-test')); assert.ok(!all.includes(s)); assert.match(row.actor, /^guide:[0-9a-f]{16}$/); assert.match(all, /text_sha256/); assert.match(all, /chars/);
  } finally { delete process.env.OPENROUTER_API_KEY; }
});

test('status reports the voice mode, and the client keeps its fallback rules in the source', async () => {
  assert.strictEqual((await (await fetch(base + '/guide/status')).json()).voice, 'browser');
  process.env.OPENROUTER_API_KEY = 'sk-test-secret-123456'; try { assert.strictEqual((await (await fetch(base + '/guide/status')).json()).voice, 'tts'); } finally { delete process.env.OPENROUTER_API_KEY; }
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'guide.js'), 'utf8');
  for (const needle of ["'/speak'", 'speakBrowser', 'NotAllowedError', 'stopVoice', 'voiceN', 'voiceB', 'prefetch|fetchClip(parts[i + 1]', 'speakTok']) assert.ok(needle.includes('|') ? /fetchClip\(parts\[i \+ 1\]/.test(js) : js.includes(needle), needle);
  assert.doesNotMatch(js, /[«»]/);
  assert.match(js, /URL\.createObjectURL/, 'audio bytes become a blob URL'); assert.doesNotMatch(js, /src:\s*'data:/, 'a data: URL would be refused by the content policy');
  const csp = (await fetch(base.replace('/api', '/'))).headers.get('content-security-policy'); assert.match(csp, /media-src 'self' blob:/); assert.match(csp, /default-src 'self'/);
});
