'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-playback-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth'); const B = require('../modules/96_playback'); const P = require('../lib/playback');
// Until lib/auth.js carries the playback permissions (see /tmp/snippets/playback.md), graft them in-process.
let grafted = 0; for (const [role, perms] of Object.entries(B.PERMS)) for (const p of perms) if (!auth.PERMS[role].includes(p)) { auth.PERMS[role].push(p); grafted++; }
console.log(grafted ? `# playback permissions grafted in-process (${grafted}); lib/auth.js does not have them yet` : '# lib/auth.js already carries the playback permissions');
const { server } = require('../server'); const { q } = require('../lib/db'); const audit = require('../lib/audit');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); }))); test.after(() => server.close());
const call = async (p, body, user = 'u_an') => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call(p, undefined, u), post = (p, b, u) => call(p, b ?? {}, u);

// ---------- pure code ----------
const G = (o = {}) => ({ source_key: 'l:a', grant_type: 'link', status: 'granted', valid_from: '2026-01-01', expires_at: '2026-06-30', recorded_at: '2026-01-02T00:00:00.000Z', ...o });
const D = (o = {}) => P.decidePlayback({ source_key: 'l:a', use: 'link', link: 'https://example.invalid/x', grants: [G()], now: '2026-03-01T12:00:00.000Z', ...o });
test('allowed only inside the dates with a stored link; text stays visible in every case', () => {
  const ok = D(); assert.strictEqual(ok.allow, true); assert.strictEqual(ok.reason, 'allowed');
  const cases = { expired: D({ now: '2026-07-01T00:00:00.000Z' }), not_started: D({ now: '2025-12-31T23:59:59.000Z' }), no_stored_link: D({ link: '' }), no_grant: D({ grants: [] }), source_unknown: D({ source_key: null }), invalid_use: D({ use: 'stream' }) };
  for (const [k, d] of Object.entries(cases)) { assert.strictEqual(d.allow, false, k); assert.strictEqual(d.reason, k); assert.strictEqual(d.text_visible, true, k); }
  assert.strictEqual(ok.text_visible, true);
});
test('expiry boundary: a bare date runs to the end of that UTC day', () => {
  assert.strictEqual(D({ now: '2026-06-30T23:59:59.999Z' }).allow, true); assert.strictEqual(D({ now: '2026-07-01T00:00:00.000Z' }).reason, 'expired');
  assert.strictEqual(D({ now: '2026-01-01T00:00:00.000Z' }).allow, true, 'start day counts');
  assert.strictEqual(D({ grants: [G({ expires_at: '2026-03-01T12:00:00.000Z' })] }).allow, true); assert.strictEqual(D({ grants: [G({ expires_at: '2026-03-01T11:59:59.999Z' })] }).reason, 'expired');
  assert.strictEqual(D({ now: Date.parse('2026-03-01T00:00:00Z') }).allow, true, 'now may be ms');
});
test('unknown expiry or start is never allowed (missing, empty, unreadable, impossible date)', () => {
  for (const e of [null, undefined, '', 'soon', '2026-02-30', '30/06/2026', 'never']) assert.strictEqual(D({ grants: [G({ expires_at: e })] }).reason, 'expiry_unknown', String(e));
  for (const s of [null, '', 'tomorrow', '2026-13-01']) assert.strictEqual(D({ grants: [G({ valid_from: s })] }).reason, 'start_unknown', String(s));
  assert.strictEqual(D({ grants: [G({ expires_at: null })], now: '2099-01-01' }).allow, false);
});
test('grant types are separate: no grant implies another, and a withdrawn grant denies', () => {
  const gs = [G({ grant_type: 'download', expires_at: '2099-12-31' })];
  for (const u of ['link', 'embed', 'clip']) assert.strictEqual(D({ use: u, grants: gs }).reason, 'grant_type_missing', u); assert.strictEqual(D({ use: 'download', grants: gs }).allow, true);
  assert.strictEqual(D({ grants: [G({ status: 'withdrawn' })] }).reason, 'withdrawn'); assert.strictEqual(D({ grants: [G({ source_key: 'l:other' })] }).reason, 'no_grant', 'a grant for another source does not count');
  for (const u of P.GRANT_TYPES) assert.strictEqual(D({ use: u, grants: [G({ grant_type: u })] }).allow, true, u);
});
test('latest grant of a type wins: re-granting reopens, a later withdrawal closes; ties go to the later entry', () => {
  const old = G({ expires_at: '2026-01-31', recorded_at: '2026-01-02T00:00:00.000Z' }), renewed = G({ expires_at: '2026-12-31', recorded_at: '2026-02-01T00:00:00.000Z' }), gone = G({ status: 'withdrawn', recorded_at: '2026-02-10T00:00:00.000Z' });
  assert.strictEqual(D({ grants: [old] }).reason, 'expired'); assert.strictEqual(D({ grants: [old, renewed] }).allow, true); assert.strictEqual(D({ grants: [renewed, old] }).allow, true, 'order in the list does not matter');
  assert.strictEqual(D({ grants: [old, renewed, gone] }).reason, 'withdrawn'); assert.strictEqual(D({ grants: [renewed, G({ expires_at: '2026-01-31', recorded_at: renewed.recorded_at })] }).reason, 'expired');
  assert.throws(() => P.decidePlayback({ source_key: 'l:a', use: 'link', link: 'x', grants: [G()] }), /now/);
});
test('second-half time as the minute within the half, bounds checked', () => {
  assert.deepStrictEqual([P.halfTime(0).half, P.halfTime(45).half, P.halfTime(45).minute_in_half, P.halfTime(46).half, P.halfTime(46).minute_in_half, P.halfTime(67).minute_in_half, P.halfTime(90).minute_in_half], [1, 1, 45, 2, 1, 22, 45]);
  assert.strictEqual(P.halfTime(67).label, "2H 22'"); for (const bad of [-1, 91, 12.5, '30', null, NaN]) assert.strictEqual(P.halfTime(bad).ok, false, String(bad)); assert.strictEqual(P.halfTime(120).reason, 'beyond_90');
  const t = P.inHalf(2, 22); assert.deepStrictEqual([t.ok, t.abs_minute, t.label], [true, 67, "2H 22'"]); assert.strictEqual(P.inHalf(1, 45).abs_minute, 45);
  for (const [h, m, r] of [[3, 5, 'half_invalid'], [0, 5, 'half_invalid'], [2, -1, 'minute_out_of_bounds'], [2, 61, 'minute_out_of_bounds'], [2, 1.5, 'minute_out_of_bounds'], [2, '5', 'minute_out_of_bounds'], [2, null, 'minute_out_of_bounds'], [null, null, 'minute_unknown']]) { const x = P.inHalf(h, m); assert.strictEqual(x.ok, false); assert.strictEqual(x.reason, r, `${h},${m}`); }
  assert.strictEqual(P.inHalf(2, 60).ok, true);
});
test('opening offset must lie inside the clip; unknown length offers nothing', () => {
  const o = P.openOffset(12, 20); assert.deepStrictEqual([o.ok, o.open_at_s, o.label], [true, 12, '0:12']); assert.strictEqual(P.openOffset(0, 20).ok, true); assert.strictEqual(P.openOffset(20, 20).ok, true); assert.strictEqual(P.openOffset(75, 100).label, '1:15');
  for (const [a, l, r] of [[20.5, 20, 'offset_out_of_bounds'], [-1, 20, 'offset_invalid'], [NaN, 20, 'offset_invalid'], ['5', 20, 'offset_invalid'], [null, 20, 'offset_unknown'], [5, null, 'length_unknown'], [5, 0, 'length_invalid']]) { const x = P.openOffset(a, l); assert.strictEqual(x.ok, false); assert.strictEqual(x.open_at_s, null); assert.strictEqual(x.reason, r, `${a},${l}`); }
});
test('evaluateItem: a denied item keeps its text and offers no offset; summary counts are computed here', () => {
  const item = { tag: 'progressive pass', note: 'n', half: 2, minute_in_half: 22, offset_s: 6, clip_length_s: 12, source_key: 'l:a', use: 'link', link: 'https://example.invalid/x' };
  const a = P.evaluateItem(item, [G({ expires_at: '2099-12-31' })], '2026-12-02T00:00:00Z'), d = P.evaluateItem(item, [G()], '2026-12-02T00:00:00Z');
  assert.strictEqual(a.decision.allow, true); assert.strictEqual(a.open_at.open_at_s, 6); assert.strictEqual(a.second_half, true);
  assert.strictEqual(d.decision.reason, 'expired'); assert.strictEqual(d.text.tag, 'progressive pass'); assert.strictEqual(d.text.note, 'n'); assert.strictEqual(d.text.match_time.minute_in_half, 22); assert.strictEqual(d.open_at.open_at_s, null);
  const none = P.evaluateItem({ source_key: 'l:a', use: 'link' }, [], '2026-12-02T00:00:00Z'); assert.strictEqual(none.text.match_time, null); assert.strictEqual(none.text.match_time_reason, 'minute_unknown');
  assert.deepStrictEqual(P.summarise([a, d, d, none]), { items: 4, allowed: 1, denied: 3, by_reason: { allowed: 1, expired: 2, no_grant: 1 } });
  assert.strictEqual(P.summarise([]).items, 0);
});

// ---------- API ----------
const FORBID = /score|rank|rating|trust|best/i;
const keysDeep = (o, acc = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { acc.push(k); keysDeep(v, acc); } return acc; };
const synList = async (u = 'u_an') => { const o = (await get('/playback', u)).body; const pl = o.playlists.find(p => p.is_synthetic); return { o, pl, full: pl ? (await get('/playback/playlists/' + pl.id, u)).body : null }; };
test('permissions: sporting director and analyst view and write; scout, head coach and admin view only', async () => {
  for (const r of ['sporting_director', 'analyst']) assert.ok(auth.PERMS[r].includes('playback.view') && auth.PERMS[r].includes('playback.write'));
  for (const r of ['scout', 'head_coach', 'admin']) assert.ok(auth.PERMS[r].includes('playback.view') && !auth.PERMS[r].includes('playback.write'), r);
  for (const u of ['u_sd', 'u_an', 'u_s1', 'u_hc', 'u_ad']) assert.strictEqual((await get('/playback', u)).status, 200, u);
  const { pl } = await synList(); const g = { source_label: 'x', grant_type: 'link' };
  for (const u of ['u_s1', 'u_hc', 'u_ad']) { assert.strictEqual((await post('/playback/grants', g, u)).status, 403, u); assert.strictEqual((await post('/playback/playlists', { title: 't', player_id: 'p_001' }, u)).status, 403, u); assert.strictEqual((await post('/playback/playlists/' + pl.id + '/items', {}, u)).status, 403, u); }
});
test('synthetic tenant: one labelled playlist with allowed and denied items, each with a reason code and its text', async () => {
  const { o, pl, full } = await synList(); assert.strictEqual(o.is_synthetic, true); assert.match(o.label, /Synthetic sample/); assert.strictEqual(o.empty, false); assert.strictEqual(pl.label, 'Synthetic sample'); assert.strictEqual(full.items.length, 5);
  const by = Object.fromEntries(full.items.map(i => [i.decision.reason, i])); assert.deepStrictEqual(Object.keys(by).sort(), ['allowed', 'expired', 'expiry_unknown', 'grant_type_missing', 'no_grant']);
  assert.deepStrictEqual(full.summary, { items: 5, allowed: 1, denied: 4, by_reason: { allowed: 1, expired: 1, expiry_unknown: 1, grant_type_missing: 1, no_grant: 1 } });
  for (const i of full.items) { assert.ok(i.is_synthetic); assert.ok(i.text.tag, 'tag kept even when denied'); assert.match(i.text.note, /Synthetic sample/); assert.ok(i.decision.detail); }
  assert.ok(full.items.some(i => i.second_half && i.text.match_time.half === 2), 'a second-half item shows the minute within the half');
  assert.strictEqual(by.allowed.open_at.ok, true); assert.strictEqual(by.expired.open_at.open_at_s, null);
  assert.ok(!JSON.stringify(o).includes('example.invalid') && !JSON.stringify(full).includes('example.invalid'), 'listings never carry the stored link');
  assert.ok(!keysDeep(o).some(k => FORBID.test(k)) && !keysDeep(full).some(k => FORBID.test(k)));
  for (const t of ['playback_grants', 'playback_playlists', 'playback_items']) assert.strictEqual(q.get(`SELECT COUNT(*) n FROM ${t} WHERE tenant_id IS NULL OR tenant_id<>'t_demo'`).n, 0, t);
  const snap = () => JSON.stringify([q.all('SELECT * FROM playback_grants'), q.all('SELECT * FROM playback_items'), q.all('SELECT * FROM playback_playlists'), q.get('SELECT COUNT(*) n FROM audit').n]), s1 = snap();
  assert.strictEqual(B.ensure('t_demo').seeded, false); await get('/playback'); await get('/playback/playlists/' + pl.id); assert.strictEqual(snap(), s1, 'reading writes nothing and the seed is idempotent');
  assert.ok(q.get("SELECT 1 x FROM audit WHERE action='playback.sample_seeded'"));
});
test('open: the link is returned only when allowed; every request is audited either way', async () => {
  const { full } = await synList(), by = Object.fromEntries(full.items.map(i => [i.decision.reason, i]));
  const a0 = q.get("SELECT COUNT(*) n FROM audit WHERE action='playback.open'").n;
  const ok = await post(`/playback/items/${by.allowed.id}/open`); assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body.allow, true); assert.strictEqual(ok.body.link, null, 'a placeholder address is never released as a link, even under a grant'); assert.strictEqual(ok.body.playable, false); assert.match(ok.body.note, /does not open or check/);
  for (const k of ['expired', 'expiry_unknown', 'grant_type_missing', 'no_grant']) { const r = await post(`/playback/items/${by[k].id}/open`); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.allow, false); assert.strictEqual(r.body.reason, k); assert.strictEqual(r.body.link, null, k); assert.ok(r.body.text.tag, 'text stays'); assert.strictEqual(r.body.text_visible, true); assert.ok(!JSON.stringify(r.body).includes('example.invalid')); }
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM audit WHERE action='playback.open'").n, a0 + 5); assert.strictEqual(q.get('SELECT COUNT(*) n FROM playback_opens WHERE allowed=1 AND reason<>?', 'allowed').n, 0);
  assert.strictEqual((await post('/playback/items/nope/open')).status, 404); assert.strictEqual((await post(`/playback/items/${by.allowed.id}/open`, {}, 'u_ad')).status, 403, 'admin has no video.view: no link');
  assert.strictEqual((await post(`/playback/items/${by.allowed.id}/open`, {}, 'u_s1')).body.allow, true, 'a scout may open what is allowed');
  assert.ok(audit.verify('t_demo').ok);
});
let seq = 0;
const newPlaylist = async (player = 'p_001') => (await post('/playback/playlists', { title: 'Test list ' + (++seq), player_id: player })).body;
const clipOf = (pid) => q.get("SELECT clip_ref, minute, length_s FROM clips WHERE tenant_id='t_demo' AND player_id=? ORDER BY id LIMIT 1", pid);
test('grants are typed in: validation, unknown dates warned, a Rights Register source is context only, never a grant', async () => {
  const ok = { source_label: 'Club archive', grant_type: 'link', valid_from: '2026-01-01', expires_at: '2099-01-01' };
  for (const bad of [{}, { ...ok, grant_type: 'stream' }, { ...ok, status: 'maybe' }, { ...ok, expires_at: '2026-02-30' }, { ...ok, valid_from: 'soon' }, { ...ok, expires_at: '2025-12-31' }, { ...ok, source_label: 'x'.repeat(121) }, { ...ok, evidence_note: 'x'.repeat(501) }, { ...ok, source_id: 'nope' }]) assert.strictEqual((await post('/playback/grants', bad)).status, bad.source_id ? 404 : 422, JSON.stringify(bad).slice(0, 60));
  assert.strictEqual((await post('/playback/grants', { ...ok, source_id: 5 })).status, 422);
  const g = await post('/playback/grants', ok); assert.strictEqual(g.status, 200); assert.deepStrictEqual(g.body.warnings, []); assert.strictEqual(g.body.expiry_known, true);
  const u = await post('/playback/grants', { source_label: 'No dates', grant_type: 'embed' }); assert.strictEqual(u.status, 200); assert.strictEqual(u.body.expiry_known, false); assert.strictEqual(u.body.warnings.length, 2); assert.match(u.body.warnings.join(' '), /expiry_unknown/);
  const src = q.get("SELECT id,name,export_allowed,renewal_date FROM sources WHERE tenant_id='t_demo' ORDER BY id LIMIT 1"); assert.ok(src);
  const rr = await post('/playback/grants', { source_id: src.id, grant_type: 'link' }); assert.strictEqual(rr.body.source_label, src.name); assert.strictEqual(rr.body.rights_register.name, src.name); assert.match(rr.body.rights_register.note, /not a grant/); assert.strictEqual(rr.body.valid_from, null, 'nothing is filled in from the register'); assert.strictEqual(rr.body.expires_at, null);
  const pl = await newPlaylist(), c = clipOf('p_001'); const add = await post(`/playback/playlists/${pl.id}/items`, { clip_ref: c.clip_ref, use: 'link', source_id: src.id, clip_url: 'https://example.invalid/rr' }); assert.strictEqual(add.status, 200);
  assert.strictEqual(add.body.items[0].decision.reason, 'start_unknown', 'a register source with a renewal date or export flag is still denied until a grant with dates is typed in'); assert.strictEqual(add.body.items[0].source_label, src.name);
  assert.strictEqual((await post('/playback/grants', { source_id: src.id, grant_type: 'link', valid_from: '2026-01-01', expires_at: '2099-12-31' })).status, 200);
  assert.strictEqual((await get('/playback/playlists/' + pl.id)).body.items[0].decision.reason, 'allowed', 'the newest grant record counts');
  assert.strictEqual((await post('/playback/grants', { source_id: src.id, grant_type: 'link', status: 'withdrawn' })).status, 200); assert.strictEqual((await get('/playback/playlists/' + pl.id)).body.items[0].decision.reason, 'withdrawn');
  assert.strictEqual((await post('/playback/grants', { source_id: src.id, grant_type: 'link', valid_from: '2024-01-01', expires_at: '2024-12-31' })).status, 200); assert.strictEqual((await get('/playback/playlists/' + pl.id)).body.items[0].decision.reason, 'expired', 'a past expiry denies against the real clock');
  assert.ok(q.get("SELECT 1 x FROM audit WHERE action='playback.grant' AND payload LIKE '%expiry_known%'"));
});
test('playlists and items: validation, clip and player checks, offset and minute bounds, rows keep tenant_id', async () => {
  assert.strictEqual((await post('/playback/playlists', { player_id: 'p_001' })).status, 422); assert.strictEqual((await post('/playback/playlists', { title: 't' })).status, 422); assert.strictEqual((await post('/playback/playlists', { title: 't', player_id: 'nobody' })).status, 404); assert.strictEqual((await post('/playback/playlists', { title: 't', brief_id: 'nobody' })).status, 404);
  const pl = await newPlaylist('p_001'), c = clipOf('p_001'), url = `/playback/playlists/${pl.id}/items`, ok = { clip_ref: c.clip_ref, use: 'link', source_label: 'Source without grants', clip_url: 'https://example.invalid/a' };
  for (const [bad, st] of [[{ ...ok, clip_ref: 'nope' }, 404], [{ ...ok, clip_ref: ' ' }, 422], [{ ...ok, use: 'stream' }, 422], [{ ...ok, clip_url: 'javascript:alert(1)' }, 422], [{ ...ok, clip_url: 'file:///etc/passwd' }, 422], [{ ...ok, half: 3, minute_in_half: 5 }, 422], [{ ...ok, half: 2 }, 422], [{ ...ok, half: 2, minute_in_half: 61 }, 422], [{ ...ok, half: 2, minute_in_half: -1 }, 422],
    [{ ...ok, offset_s: c.length_s + 1 }, 422], [{ ...ok, offset_s: -2 }, 422], [{ ...ok, offset_s: '5' }, 422], [{ ...ok, clip_length_s: 0 }, 422], [{ ...ok, note: 'x'.repeat(501) }, 422], [{ ...ok, source_id: 'nope' }, 404]]) assert.strictEqual((await post(url, bad)).status, st, JSON.stringify(bad).slice(0, 80));
  const other = q.get("SELECT clip_ref FROM clips WHERE tenant_id='t_demo' AND player_id<>'p_001' ORDER BY id LIMIT 1"); assert.strictEqual((await post(url, { ...ok, clip_ref: other.clip_ref })).status, 422, 'a clip of another player does not belong in this playlist');
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM playback_items WHERE playlist_id=?', pl.id).n, 0, 'refused items are not stored');
  const good = await post(url, { ...ok, half: 2, minute_in_half: 22, offset_s: Math.floor(c.length_s / 2), note: 'second half action' }); assert.strictEqual(good.status, 200); const it = good.body.items[0];
  assert.strictEqual(it.text.match_time.label, "2H 22'"); assert.strictEqual(it.second_half, true); assert.strictEqual(it.decision.reason, 'no_grant'); assert.strictEqual(it.open_at.reason, 'playback_denied'); assert.strictEqual(it.text.note, 'second half action', 'denied but the text stays');
  const noLen = await post(url, { ...ok, clip_ref: c.clip_ref, offset_s: 5, clip_length_s: 30 }); assert.strictEqual(noLen.status, 200);
  const raw = q.get('SELECT * FROM playback_items WHERE playlist_id=? ORDER BY seq LIMIT 1', pl.id); assert.strictEqual(raw.tenant_id, 't_demo'); assert.strictEqual(raw.is_synthetic, 0); assert.deepStrictEqual(q.all('SELECT seq FROM playback_items WHERE playlist_id=? ORDER BY seq', pl.id).map(r => r.seq), [1, 2]);
  assert.ok(q.get("SELECT 1 x FROM audit WHERE action='playback.item' AND entity_id=?", pl.id)); assert.ok(audit.verify('t_demo').ok);
  // without a clip index row the length is unknown, so no offset is offered
  q.run("INSERT INTO cliptag_tags(id,tenant_id,clip_ref,clip_url,minute,tag,player_id,label,tagged_by,created_at,is_synthetic) VALUES('ct_pb1','t_demo','pb-own-clip','https://example.invalid/own',70,'goal','p_001','club-tagged','u_an','2026-12-02T00:00:00.000Z',0)");
  const own = await post(url, { clip_ref: 'pb-own-clip', use: 'link', source_label: 'Source without grants', offset_s: 9 }); assert.strictEqual(own.status, 200); const oi = own.body.items.find(i => i.clip_ref === 'pb-own-clip'); assert.strictEqual(oi.open_at.reason, 'playback_denied'); assert.strictEqual(oi.has_stored_link, true, 'link read from the Clip Tagger tag');
  assert.strictEqual(oi.text.match_time, null, 'no half given and no clip index minute: unknown, not guessed');
});
test('append-only: grants, playlists, items and opens cannot be changed or deleted', () => {
  for (const t of ['playback_grants', 'playback_playlists', 'playback_items', 'playback_opens']) { assert.throws(() => q.run(`UPDATE ${t} SET tenant_id=tenant_id`), /append-only/, t); assert.throws(() => q.run(`DELETE FROM ${t}`), /append-only/, t); }
});
test('caps: grants, playlists, items per playlist, entries per user per day, opens per user per day; refusals write nothing', async () => {
  const cnt = () => JSON.stringify([q.get('SELECT COUNT(*) n FROM playback_grants').n, q.get('SELECT COUNT(*) n FROM playback_playlists').n, q.get('SELECT COUNT(*) n FROM playback_items').n, q.get('SELECT COUNT(*) n FROM audit').n, q.get('SELECT COUNT(*) n FROM playback_opens').n]);
  const realN = (t) => q.get(`SELECT COUNT(*) n FROM ${t} WHERE tenant_id='t_demo' AND is_synthetic=0`).n, env = (k, v, f) => { process.env['PYTHIA_CAP_PLAYBACK_' + k] = String(v); return f().finally(() => { delete process.env['PYTHIA_CAP_PLAYBACK_' + k]; }); };
  const g = { source_label: 'cap', grant_type: 'clip', valid_from: '2026-01-01', expires_at: '2099-01-01' };
  await env('GRANTS', realN('playback_grants'), async () => { const s = cnt(); assert.strictEqual((await post('/playback/grants', g)).status, 429); assert.strictEqual(cnt(), s); });
  await env('PLAYLISTS', realN('playback_playlists'), async () => { const s = cnt(); assert.strictEqual((await post('/playback/playlists', { title: 'c', player_id: 'p_001' })).status, 429); assert.strictEqual(cnt(), s); });
  const pl = await newPlaylist(), c = clipOf('p_001'), n = q.get('SELECT COUNT(*) n FROM playback_items WHERE playlist_id=?', pl.id).n;
  await env('ITEMS', n, async () => { const s = cnt(); assert.strictEqual((await post(`/playback/playlists/${pl.id}/items`, { clip_ref: c.clip_ref, use: 'link' })).status, 429); assert.strictEqual(cnt(), s); });
  await env('USER_DAY', 0, async () => { const s = cnt(); assert.strictEqual((await post('/playback/grants', g)).status, 429); assert.strictEqual((await post('/playback/playlists', { title: 'c', player_id: 'p_001' })).status, 429); assert.strictEqual((await post(`/playback/playlists/${pl.id}/items`, { clip_ref: c.clip_ref, use: 'link' })).status, 429); assert.strictEqual(cnt(), s); });
  const it = q.get('SELECT id FROM playback_items LIMIT 1').id;
  await env('OPENS_USER_DAY', 0, async () => { const s = cnt(); assert.strictEqual((await post(`/playback/items/${it}/open`)).status, 429); assert.strictEqual(cnt(), s); });
  assert.strictEqual((await post('/playback/grants', g)).status, 200, 'works again once the cap is lifted'); assert.ok(audit.verify('t_demo').ok);
  assert.strictEqual(B.CAPS.items(), 200); assert.strictEqual(B.CAPS.opensUserDay(), 500);
});
test('masking: admin sees statuses and counts only; a minor shows as initials with free text withheld', async () => {
  const { pl } = await synList('u_ad'), full = (await get('/playback/playlists/' + pl.id, 'u_ad')).body; assert.strictEqual(full.items.length, 5); assert.strictEqual(full.title, null); assert.strictEqual(full.player.name, null); assert.match(full.player.id, /^anon_/);
  for (const i of full.items) { assert.strictEqual(i.text.tag, null); assert.strictEqual(i.text.note, null); assert.strictEqual(i.clip_ref, null); assert.ok(i.decision.reason); assert.strictEqual(i.text_withheld, true); }
  assert.ok(!JSON.stringify(full).includes('example.invalid')); assert.strictEqual((await get('/playback', 'u_ad')).body.players.length, 0);
  const real = (await synList('u_an')).pl, pid = q.get('SELECT player_id FROM playback_playlists WHERE id=?', real.id).player_id;
  q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try {
    const nm = q.get('SELECT name FROM players WHERE id=?', pid).name, ini = auth.initials(nm);
    const a = (await get('/playback/playlists/' + real.id, 'u_an')).body; assert.strictEqual(a.player.name, ini); assert.strictEqual(a.player.initials_only, true); assert.ok(a.items.every(i => i.text.note === null && i.text.tag === null && i.text_withheld)); assert.ok(a.items.every(i => i.text.match_time || i.text.match_time_reason)); assert.ok(!JSON.stringify(a).includes(nm));
    assert.strictEqual((await get('/playback/playlists/' + real.id, 'u_sd')).body.player.name, nm, 'sporting director may view minors');
    const it = a.items.find(i => i.decision.allow).id; assert.strictEqual((await post(`/playback/items/${it}/open`, {}, 'u_an')).body.text.note, null);
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
});
test('real tenant (t_open): honest empty state, nothing seeded, no cross-tenant access', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT OR IGNORE INTO users VALUES('u_open','t_open','Open analyst','analyst')");
  assert.strictEqual(B.ensure('t_open').skipped, true);
  const r = await get('/playback', 'u_open'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.label, null); assert.strictEqual(r.body.empty, true); assert.match(r.body.empty_note, /No grant and no playlist/); assert.deepStrictEqual(r.body.playlists, []); assert.deepStrictEqual(r.body.grants, []);
  for (const t of ['playback_grants', 'playback_playlists', 'playback_items', 'playback_opens']) assert.strictEqual(q.get(`SELECT COUNT(*) n FROM ${t} WHERE tenant_id='t_open'`).n, 0, t);
  const demo = q.get("SELECT id FROM playback_playlists WHERE tenant_id='t_demo' LIMIT 1"), it = q.get("SELECT id, clip_ref FROM playback_items WHERE tenant_id='t_demo' LIMIT 1");
  assert.strictEqual((await get('/playback/playlists/' + demo.id, 'u_open')).status, 404); assert.strictEqual((await post(`/playback/items/${it.id}/open`, {}, 'u_open')).status, 404); assert.strictEqual((await post(`/playback/playlists/${demo.id}/items`, { clip_ref: it.clip_ref, use: 'link' }, 'u_open')).status, 404);
  // a real workspace: nothing is allowed until a person types a grant with dates, and its grants are not seen from the demo workspace
  q.run("INSERT INTO players(id,tenant_id,name,dob,position,minor) VALUES('po_pb','t_open','Real Test Player','1999-03-04','CB',0)"); q.run("INSERT INTO cliptag_tags(id,tenant_id,clip_ref,clip_url,minute,tag,player_id,label,tagged_by,created_at,is_synthetic) VALUES('ct_pbo','t_open','open-clip-1','https://example.invalid/o',60,'tackle','po_pb','club-tagged','u_open','2026-12-02T00:00:00.000Z',0)");
  const pl = (await post('/playback/playlists', { title: 'Real list', player_id: 'po_pb' }, 'u_open')).body; assert.strictEqual(pl.is_synthetic, false); assert.strictEqual(pl.label, null);
  const add = await post(`/playback/playlists/${pl.id}/items`, { clip_ref: 'open-clip-1', use: 'link', source_label: 'Real source', half: 2, minute_in_half: 15 }, 'u_open'); assert.strictEqual(add.status, 200); assert.strictEqual(add.body.items[0].decision.reason, 'no_grant'); assert.strictEqual(add.body.items[0].text.tag, null);
  assert.strictEqual((await post('/playback/playlists/' + pl.id + '/items', { clip_ref: 'open-clip-1', use: 'link', clip_url: 'https://example.invalid/o', tag: 'tackle' }, 'u_open')).status, 200);
  assert.strictEqual((await post('/playback/grants', { source_label: 'Real source', grant_type: 'link', valid_from: '2026-01-01', expires_at: '2099-12-31' }, 'u_open')).status, 200);
  const full = (await get('/playback/playlists/' + pl.id, 'u_open')).body; assert.strictEqual(full.items[0].decision.reason, 'allowed'); assert.strictEqual(full.items[0].text.match_time.label, "2H 15'");
  assert.strictEqual((await get('/playback', 'u_an')).body.grants.some(g => g.source_label === 'Real source'), false, 'grants never cross tenants');
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM playback_grants WHERE tenant_id='t_open' AND is_synthetic=1").n, 0);
});
