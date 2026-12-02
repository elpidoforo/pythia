'use strict';
// Recruitment Vortex named shortlist (review item 9): count equals names, scope label, masking, keyboard and tap controls, EN+EL.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-vl-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const { q } = require('../lib/db'); const { vortexView } = require('../modules/40_rights'); const auth = require('../lib/auth');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_sd') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const briefId = async () => (await call('/briefs')).body[0].id;

test('the shortlist count equals the number of named rows, and equals the Vortex dots at that stage', async () => {
  const v = (await call('/vortex')).body;
  assert.ok(v.shortlist.count > 0); assert.strictEqual(v.shortlist.rows.length, v.shortlist.count); assert.strictEqual(v.dots.filter(d => d.stage === 'shortlist').length, v.shortlist.count);
  for (const r of v.shortlist.rows) { assert.ok(r.name && r.id); assert.strictEqual(r.stage, 'shortlist'); for (const k of ['club', 'position', 'owner', 'next_action', 'last_decision']) assert.ok(k in r, k); assert.notStrictEqual(r.club, ''); }
  assert.deepStrictEqual(v.scope, { position: 'CB', own_squad_excluded: true, brief: null });
});

test('with ?brief the list follows that brief, scope names it, an unknown brief is 404, and no own-squad player appears', async () => {
  const id = await briefId(), v = (await call('/vortex?brief=' + id)).body;
  assert.strictEqual(v.scope.brief.id, id); assert.ok(v.scope.brief.title);
  assert.strictEqual(v.shortlist.rows.length, v.shortlist.count); assert.strictEqual(v.dots.filter(d => d.stage === 'shortlist').length, v.shortlist.count);
  assert.ok(v.dots.every(d => !String(d.id).startsWith('sq_')));
  assert.strictEqual((await call('/vortex?brief=nope')).status, 404);
});

test('owner and last decision come from the funnel and decision log; unknown fields are null, never blank or zero', async () => {
  const id = await briefId(), v0 = (await call('/vortex?brief=' + id)).body, pid = v0.dots.find(d => d.stage !== 'shortlist' && d.stage !== 'rejected').id;
  assert.strictEqual((await call(`/briefs/${id}/funnel`, { body: { player_id: pid, stage: 'shortlist', owner: 'u_an' } }, 'u_an')).status, 200);
  const dr = await call(`/briefs/${id}/decisions`, { body: { player_id: pid, state: 'shown', reason: 'test', review_date: '2026-12-20' } }); assert.strictEqual(dr.status, 200, JSON.stringify(dr.body));
  const r = (await call('/vortex?brief=' + id)).body.shortlist.rows.find(x => x.id === pid);
  assert.strictEqual(r.owner, 'u_an'); assert.strictEqual(r.last_decision.state, 'shown'); assert.deepStrictEqual(r.next_action, { kind: 'review', date: '2026-12-20' });
  for (const x of (await call('/vortex?brief=' + id)).body.shortlist.rows) for (const k of ['club', 'owner', 'next_action', 'last_decision']) assert.ok(x[k] === null || (typeof x[k] === 'object') || String(x[k]).length > 0, k);
});

test('a minor is initials only without minor.view; a role without player.view gets counts but no names or ids', async () => {
  const id = await briefId(), v = (await call('/vortex?brief=' + id)).body, pid = v.shortlist.rows[0].id, full = v.shortlist.rows[0].name;
  q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try {
    const sd = (await call('/vortex?brief=' + id, {}, 'u_sd')).body.shortlist.rows.find(r => r.id === pid); assert.strictEqual(sd.name, full); // sporting_director holds minor.view
    const an = (await call('/vortex?brief=' + id, {}, 'u_an')).body.shortlist.rows.find(r => r.id === pid); assert.strictEqual(an.name, auth.initials(full)); assert.strictEqual(an.initials_only, true);
    const noView = { id: 'x', role: 'admin_x', perms: ['pool.view'] }, h = vortexView('t_demo', noView, id);
    assert.strictEqual(h.shortlist.count, v.shortlist.count); assert.strictEqual(h.shortlist.names_hidden, true); assert.deepStrictEqual(h.shortlist.rows, []);
    assert.ok(h.dots.every(d => d.name === null && String(d.id).startsWith('anon_')));
    assert.ok(!JSON.stringify(h).includes(full));
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
});

test('a role without pool.view is refused (403)', async () => { assert.strictEqual((await call('/vortex', {}, 'u_ad')).status, 403); });

test('browser: count is a button, rows are a labelled role=list of buttons that open the profile, dots are keyboard focusable, scope label, EN+EL, no guillemets', () => {
  const js = read('public/js/app.js'), src = js.slice(js.indexOf('pages.vortex = async'), js.indexOf('pages.sources = async'));
  assert.match(src, /id="vlb" aria-expanded="false" aria-controls="vlist"/); assert.match(src, /role="list" aria-labelledby="vlh"/); assert.match(src, /<button type="button" class="vrow"/);
  assert.match(src, /id="vortex" tabindex="0"/); assert.match(src, /k === 'Enter'/); assert.match(src, /ArrowRight/); assert.match(src, /cv\.onclick/); assert.match(src, /location\.hash = '#\/scouting'/);
  assert.match(src, /v_scope_brief/); assert.match(src, /v_scope_excl/); assert.match(src, /t\('v_scope'\)/, 'earlier own-squad wording kept'); assert.match(src, /bv\.title/);
  const en = js.slice(js.indexOf('const I18N')), keys = [...src.matchAll(/t\('(v_[a-z_]+)'\)/g)].map(m => m[1]).concat(['v_scope_l', 'v_notset', 'v_shortlisted']);
  for (const k of new Set(keys)) assert.strictEqual([...en.matchAll(new RegExp('\\b' + k + ': ', 'g'))].length, 2, 'EN and EL: ' + k);
  assert.doesNotMatch(src, /[«»]/); assert.doesNotMatch(read('public/css/app.css').slice(-1500), /[«»]/);
  assert.match(read('public/css/app.css'), /\.vrow:focus-visible/);
});
