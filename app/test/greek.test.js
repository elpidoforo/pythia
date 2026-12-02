'use strict';
// Greek coverage for server-sent explanation strings (review item 12). Every English "what this does not show" entry, evidence label,
// abstention reason and rights reason that the twelve tool pages receive from the server must have a Greek entry in that page's dictionary.
// Each page exposes its translator as PY.greek.<key>(text); it returns the text unchanged when it has no Greek, so a new English string fails here.
// NOTE: the Greek text is machine-drafted. A native Greek-speaking scout must review it in context before it is called reviewed.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const vm = require('node:vm');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-gr-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db'); delete process.env.PYTHIA_REPORT_KEY;
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const get = async (p, u = 'u_sd') => { const r = await fetch(base + p, { headers: { 'x-pythia-user': u } }); return r.json(); };
const post = async (p, body, u = 'u_sd') => { const r = await fetch(base + p, { method: 'POST', headers: { 'x-pythia-user': u, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return r.json(); };
const GREEK = /[Ͱ-Ͽ]/;

// Load a page file in a stub browser and return the translators it registers.
function loadPages() {
  const PY = { greek: {}, lang: () => 'el', register() {}, shell() {}, head() { return ''; }, syn: '', userName: (x) => x };
  const el = () => ({ appendChild() {}, set id(v) {}, set rel(v) {}, set href(v) {}, style: {} });
  const document = { getElementById: () => ({}), createElement: el, head: el(), querySelectorAll: () => [] };
  const ctx = vm.createContext({ PY, document, window: {}, console });
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public', 'js', 'pages'))) if (/^(signedreports|claimrec|evidenceprofile|leaguebridge|uncertainty|linkage|scoutai|similar|ratings|cliptag|assignments|nominated)\.js$/.test(f)) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', f), 'utf8'), ctx, { filename: f });
  return PY.greek;
}

// Pick explanation strings out of a JSON body: the named keys only (not data labels or sample club reasons).
const KEYS = /^(not_shown|notes|note|evidence_label|evidence_labels|reason|reasons|signature|message|notice|template_label|method)$/;
const CODES = new Set(); // reason_code values: pages that translate by stable code expose trs.codes
function collect(o, out, inKey) {
  if (typeof o === 'string') { if (inKey) out.add(o); return; }
  if (Array.isArray(o)) { o.forEach(x => collect(x, out, inKey)); return; }
  if (o && typeof o === 'object') for (const k of Object.keys(o)) {
    if (k === 'reason' && typeof o.reason_code === 'string') { CODES.add(o.reason_code); continue; }
    if (k === 'message' && typeof o.message_code === 'string') continue; // the page words these itself
    if (k === 'reasons' && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) { for (const c of Object.keys(o[k])) CODES.add(c); continue; } // code -> text map
    if (k === 'en' && typeof o[k] === 'string' && inKey) { out.add(o[k]); continue; }
    if (k === 'code') continue; // stable codes are covered through the exact English text beside them
    if (k === 'club_reason' || k === 'club_reason_note') continue;
    collect(o[k], out, inKey || KEYS.test(k));
  }
}
const TOOLS = {
  signedreports: async () => { const l = await get('/signedreports'); const v = await get(`/signedreports/${l.reports[0].id}/verify`); return [l, v]; },
  claimrec: async () => [await get('/claimrec')],
  evidenceprofile: async () => { const ov = await get('/evidenceprofile/overview'); const pl = await get('/players', 'u_sd').catch(() => []); const ids = (Array.isArray(pl) ? pl : pl.players || []).slice(0, 60).map(p => p.id); const ps = []; for (const id of ids) ps.push(await get('/evidenceprofile?player_id=' + id)); return [ov, ...ps]; },
  leaguebridge: async () => [await get('/leaguebridge/overview')],
  uncertainty: async () => [await get('/uncertainty/overview')],
  linkage: async () => [await get('/linkage/overview')],
  scoutai: async () => [await get('/scoutai/status'), await post('/scoutai/contradictions', { player_id: 'p_001', note: 'Excellent in the air but poor passing range. Great at defending.' }), await post('/scoutai/contradictions', { player_id: 'p_001', note: 'Weak in the air. Strong final third play.' })],
  similar: async () => [await get('/similar/overview'), await get('/similar?player_id=p_001')],
  ratings: async () => [await get('/ratings/overview')],
  cliptag: async () => [await get('/cliptag/overview')],
  assignments: async () => [await get('/assignments/overview')],
  nominated: async () => [await get('/nominated')],
};

for (const key of Object.keys(TOOLS)) {
  test(`Greek: ${key}: every server explanation string has a Greek entry`, async () => {
    const tr = loadPages()[key]; assert.strictEqual(typeof tr, 'function', `${key}.js must expose PY.greek.${key}`);
    CODES.clear(); const strings = new Set(); for (const body of await TOOLS[key]()) collect(body, strings, false);
    assert.ok(strings.size > 0, 'collected some strings');
    const missing = [...strings].filter(s => { const g = tr(s); return g === s || !GREEK.test(g); });
    if (tr.codes) assert.deepStrictEqual([...CODES].filter(c => !tr.codes[c]), [], `reason codes without Greek in ${key}.js`); else assert.strictEqual(CODES.size, 0, `${key} sends reason codes but exposes no .codes`);
    assert.deepStrictEqual(missing, [], `English text without a Greek entry in ${key}.js`);
  });
}
test('Greek: the dictionaries are keyed by exact string or code, never by list position', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'claimrec.js'), 'utf8');
  assert.ok(!/NOT_SHOWN_EL\[i\]/.test(src), 'claimrec must not index its Greek list by position');
});
