'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-linkage-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const L = require('../lib/linkage');
const { server } = require('../server'); const { q } = require('../lib/db'); const audit = require('../lib/audit'); const M = require('../modules/81_linkage');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const get = async (p, u = 'u_an') => { const r = await fetch(base + p, { headers: { 'x-pythia-user': u } }); return { status: r.status, body: await r.json() }; };
const post = async (p, b, u = 'u_an') => { const r = await fetch(base + p, { method: 'POST', headers: { 'x-pythia-user': u, 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };

test('ELOT 743 transliteration: known names, case, digraphs, final sigma, accents stripped', () => {
  const t = L.transliterateGreek;
  assert.strictEqual(t('Γεώργιος'), 'Georgios'); assert.strictEqual(t('ΓΕΩΡΓΙΟΥ'), 'GEORGIOU'); assert.strictEqual(t('Χαράλαμπος'), 'Charalampos');
  assert.strictEqual(t('Μπάμπης'), 'Bampis'); assert.strictEqual(t('Ντίνος'), 'Dinos'); assert.strictEqual(t('Αντώνης'), 'Antonis');
  assert.strictEqual(t('Άγγελος'), 'Angelos'); assert.strictEqual(t('Αυγούστινος'), 'Avgoustinos'); assert.strictEqual(t('Αυτός'), 'Aftos');
  assert.strictEqual(t('Σωκράτης'), 'Sokratis'); assert.strictEqual(t('Ψυχάς'), 'Psychas'); assert.strictEqual(t('Θεοδώρου'), 'Theodorou');
  assert.strictEqual(t('Σοφίας'), 'Sofias', 'final sigma gives s'); assert.strictEqual(t('ΣΟΦΙΑΣ'), 'SOFIAS');
  assert.strictEqual(t('ου'), 'ou'); assert.strictEqual(t('οϋ'), 'oy', 'diaeresis splits the digraph'); assert.strictEqual(t('όυ'), 'oy', 'stress on the first vowel splits the digraph');
  assert.strictEqual(t('Ελένη Smith-1'), 'Eleni Smith-1', 'non-Greek characters pass through');
  assert.ok(!/[̀-ͯ]/.test(t('άέήίόύώϊΐϋΰ').normalize('NFD')), 'no accents left');
});
test('Latin variants: Ch/Kh, Y/I, B/V and digraph alternatives are listed and include the primary spelling first', () => {
  const v = L.transliterationVariants('Χαράλαμπος'); assert.strictEqual(v[0], 'Charalampos');
  for (const x of ['Kharalampos', 'Charalabos', 'Haralampos']) assert.ok(v.includes(x), x);
  assert.ok(L.transliterationVariants('Υιός').some(x => x === 'Iios' || x === 'Yios' || x === 'Yiós'.normalize('NFD').replace(/[̀-ͯ]/g, '')));
  assert.ok(L.transliterationVariants('Γιώργος').includes('Yiorgos') || L.transliterationVariants('Γιώργος').includes('Gyorgos'));
  assert.ok(L.LATIN_VARIANTS['χ'].includes('kh') && L.LATIN_VARIANTS['υ'].includes('i') && L.LATIN_VARIANTS['ου'].includes('u'));
  assert.strictEqual(L.normaliseName('Χαράλαμπος Παπαδόπουλος').key, L.normaliseName('KHARALABOS PAPADOPULOS').key, 'variants fold to one key');
  assert.strictEqual(L.normaliseName('Papadopoulos, Nikos').key, L.normaliseName('Nikos Papadopoulos').key, 'order does not matter');
  assert.strictEqual(L.normaliseName('').key, ''); assert.strictEqual(L.normaliseName(null).tokens.length, 0);
});
test('Jaro-Winkler matches the published reference values', () => {
  const near = (a, b, e = 0.0005) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
  near(L.jaroWinkler('MARTHA', 'MARHTA'), 0.9611); near(L.jaroWinkler('DIXON', 'DICKSONX'), 0.8133); near(L.jaroWinkler('DWAYNE', 'DUANE'), 0.84);
  assert.strictEqual(L.jaroWinkler('abc', 'abc'), 1); assert.strictEqual(L.jaroWinkler('abc', 'xyz'), 0); assert.strictEqual(L.jaroWinkler('', 'a'), 0);
  assert.ok(L.jaroWinkler('kalopoulos', 'kalopulos') > L.jaroWinkler('kalopoulos', 'papadakis'));
});
test('blocking: a typo or reordering still shares a block; unrelated records do not', () => {
  const k = (n, d) => new Set(L.blockKeys({ name: n, dob: d }));
  const shared = (a, b) => [...a].some(x => b.has(x));
  assert.ok(shared(k('Kharalampos Papadopoulos'), k('ΠΑΠΑΔΟΠΟΥΛΟΣ Χαράλαμπος')));
  assert.ok(shared(k('Nikolaos Demetriou'), k('Nikolaos Demetrio')));
  assert.ok(!shared(k('Nikolaos Demetriou', null), k('Sotiris Georgiadis', null)));
  assert.deepStrictEqual(L.blockKeys({ name: null, dob: null }), []);
});
test('synthetic sources are deterministic, labelled invented, and EM converges on them without labels', () => {
  const a = M.generate(), b = M.generate(); assert.deepStrictEqual(a, b); assert.strictEqual(a.length, 360);
  assert.strictEqual(new Set(a.map(r => r.truth)).size, 120); assert.strictEqual(new Set(a.map(r => r.source)).size, 3);
  assert.ok(a.some(r => r.dob == null) && a.some(r => /[Ͱ-Ͽ]/.test(r.name)) && a.some(r => /,/.test(r.name)), 'noise present: missing dob, Greek script, swapped order');
  const { pairs } = L.candidatePairs(a.map(r => ({ id: r.id, source: r.source, name: r.name, dob: r.dob, club: r.club })));
  const vectors = pairs.map(p => L.compareRecords(p.a, p.b).levels);
  const em = L.estimateEM(vectors); assert.strictEqual(em.converged, true); assert.ok(em.iterations > 3 && em.iterations < 2000);
  const truthIds = new Map(a.map(r => [r.id, r.truth])); const trueShare = pairs.filter(p => truthIds.get(p.a.id) === truthIds.get(p.b.id)).length / pairs.length;
  assert.ok(Math.abs(em.lambda - trueShare) < 0.05, `lambda ${em.lambda} vs true share ${trueShare} (truth was not used to fit)`);
  for (let f = 0; f < L.FIELDS.length; f++) { const top = L.FIELDS[f].levels.length - 1; assert.ok(em.m[f][top] > em.u[f][top], 'best level favours a match'); assert.ok(em.m[f][0] < em.u[f][0], 'worst level favours a non-match'); for (const arr of [em.m[f], em.u[f]]) assert.ok(Math.abs(arr.reduce((s, x) => s + x, 0) - 1) < 1e-2, 'level probabilities sum to 1 (up to the 1e-4 floor)'); }
  assert.strictEqual(L.estimateEM([]).converged, false);
});
test('Fellegi-Sunter: weights, three-way decision, abstention with a reason, no auto-merge', () => {
  const em = L.estimateEM(L.candidatePairs(M.generate().map(r => ({ id: r.id, source: r.source, name: r.name, dob: r.dob, club: r.club }))).pairs.map(p => L.compareRecords(p.a, p.b).levels));
  const fs_ = (levels) => L.fellegiSunter({ levels }, em);
  const strong = fs_([3, 2, 1]); assert.strictEqual(strong.decision, 'match'); assert.ok(strong.probability >= 0.99); assert.strictEqual(strong.auto_merge, false); assert.strictEqual(strong.needs_human, true);
  const weights = strong.breakdown.map(b => b.weight); assert.ok(Math.abs(strong.score - weights.reduce((s, x) => s + x, 0)) < 0.01, 'score is the sum of log2(m/u)');
  assert.strictEqual(strong.breakdown[0].weight, +Math.log2(em.m[0][3] / em.u[0][3]).toFixed(3));
  assert.strictEqual(fs_([0, 0, 0]).decision, 'non-match'); assert.strictEqual(fs_([0, 0, 0]).needs_human, false);
  // abstention: fewer than two comparable fields, or no name
  for (const lv of [[3, null, null], [null, 2, 1], [null, null, null], [null, 2, null]]) { const r = fs_(lv); assert.strictEqual(r.decision, 'abstain', JSON.stringify(lv)); assert.strictEqual(r.score, null); assert.strictEqual(r.probability, null); assert.match(r.reason, /Sent to human review/); assert.strictEqual(r.needs_human, true); }
  assert.ok(fs_([3, null, null]).breakdown.every((b, i) => i === 0 ? b.observed : b.weight === null), 'missing fields are unknown, not zero');
  // a name alone, with the other evidence against, never gives a match proposal
  const hard = fs_([3, 0, 0]); assert.notStrictEqual(hard.decision, 'match');
  // a name-only agreement that is strong enough to cross the match threshold is held back for lack of corroboration
  const forced = L.fellegiSunter({ levels: [3, null, 0] }, { ...em, lambda: 0.9 }, { match: 0.5 }); assert.strictEqual(forced.decision, 'review'); assert.match(forced.reason, /no other field supports/);
  // the review band exists, is routed to people, and nothing in it is merged
  const band = fs_([3, 1, 0]); assert.ok(['review', 'match', 'non-match'].includes(band.decision));
  const mid = L.fellegiSunter({ levels: [3, 1, 0] }, em, { match: 0.9999, nonmatch: 0.0001 }); assert.strictEqual(mid.decision, 'review'); assert.strictEqual(mid.needs_human, true); assert.strictEqual(mid.auto_merge, false);
});

test('API: overview and pairs on the synthetic tenant, labelled, no truth leak, review band never merged', async () => {
  const ov = await get('/linkage/overview'); assert.strictEqual(ov.status, 200); const o = ov.body;
  assert.strictEqual(o.is_synthetic, true); assert.match(o.label, /Synthetic sample/); assert.match(o.synthetic_evaluation.label, /Synthetic sample/); assert.match(o.synthetic_evaluation.label, /not a claim about real data/);
  assert.strictEqual(o.records, 360); assert.strictEqual(o.merged_records, 0); assert.strictEqual(o.model.converged, true);
  assert.strictEqual(Object.values(o.decisions).reduce((s, x) => s + x, 0), o.blocking.candidate_pairs);
  assert.ok(o.decisions.review > 0 && o.decisions.abstain > 0 && o.decisions.match > 0 && o.decisions['non-match'] > 0);
  assert.ok(o.synthetic_evaluation.precision_of_match_proposals > 0.9); assert.ok(o.notes.length >= 6);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM linkage_records WHERE tenant_id<>'t_demo'").n, 0);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM linkage_records WHERE is_synthetic<>1').n, 0);
  const pr = await get('/linkage/pairs?limit=20'); assert.strictEqual(pr.status, 200); assert.ok(pr.body.pairs.length === 20);
  assert.ok(!/syn_p\d{3}/.test(JSON.stringify(pr.body)) && !/truth/.test(JSON.stringify(pr.body.pairs)), 'synthetic truth ids are not exposed');
  for (const p of pr.body.pairs) { assert.strictEqual(p.merged, false); assert.strictEqual(p.auto_merge, false); assert.strictEqual(p.breakdown.length, 3); assert.ok(p.evidence.name && p.evidence.dob && p.evidence.club); assert.ok(['review', 'abstain', 'match'].includes(p.decision)); assert.strictEqual(p.needs_human, true); }
  const rv = await get('/linkage/pairs?decision=review&limit=200'); assert.ok(rv.body.pairs.every(p => p.decision === 'review' && p.human === null && p.probability > 0.01 && p.probability < 0.99));
  const ab = await get('/linkage/pairs?decision=abstain&limit=200'); assert.ok(ab.body.pairs.length && ab.body.pairs.every(p => p.score === null && p.probability === null && p.reason.length > 20 && p.fields_available < 2 && p.breakdown.some(b => !b.observed && b.weight === null)));
  assert.strictEqual((await get('/linkage/pairs?decision=bogus')).status, 400);
  assert.strictEqual(o.can.decide, true); assert.strictEqual((await get('/linkage/overview', 'u_s1')).status, 403, 'scouts have no linkage permission');
  const tr = await get('/linkage/transliterate?text=' + encodeURIComponent('Χαράλαμπος')); assert.strictEqual(tr.body.latin, 'Charalampos'); assert.ok(tr.body.variants.includes('Kharalampos'));
});
test('API: a human decision is permissioned, needs a reason to override, is written to the audit chain, and merges nothing', async () => {
  const counts = () => ['players', 'identity_queue', 'linkage_records'].map(t => q.get(`SELECT COUNT(*) n FROM ${t}`).n);
  const before = counts(); const auditBefore = q.get("SELECT COUNT(*) n FROM audit WHERE action='linkage.decide'").n;
  const rv = (await get('/linkage/pairs?decision=review&limit=5')).body.pairs; const m = (await get('/linkage/pairs?decision=match&limit=1')).body.pairs[0];
  assert.ok(rv.length && m);
  assert.strictEqual((await post('/linkage/decide', { pair_key: m.pair_key, decision: 'confirm' }, 'u_s1')).status, 403);
  assert.strictEqual((await post('/linkage/decide', { pair_key: m.pair_key, decision: 'confirm' }, 'u_ad')).status, 403, 'admin may view but not decide');
  assert.strictEqual((await post('/linkage/decide', { pair_key: 'nope|nope', decision: 'confirm' })).status, 404);
  assert.strictEqual((await post('/linkage/decide', { pair_key: m.pair_key, decision: 'merge' })).status, 400);
  assert.strictEqual((await post('/linkage/decide', { pair_key: m.pair_key, decision: 'reject' })).status, 400, 'overriding the model needs a reason');
  assert.strictEqual((await post('/linkage/decide', { pair_key: rv[0].pair_key, decision: 'confirm', reason: 'x' })).status, 400);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM audit WHERE action='linkage.decide'").n, auditBefore, 'rejected requests leave no trace');
  const ok = await post('/linkage/decide', { pair_key: m.pair_key, decision: 'confirm' }); assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body.merged, false);
  const ok2 = await post('/linkage/decide', { pair_key: rv[0].pair_key, decision: 'reject', reason: 'Different birth years and clubs on the source pages.' }, 'u_sd'); assert.strictEqual(ok2.status, 200);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM audit WHERE action='linkage.decide'").n, auditBefore + 2);
  const last = q.get("SELECT actor,entity_id,payload FROM audit WHERE action='linkage.decide' ORDER BY seq DESC LIMIT 1"); assert.strictEqual(last.actor, 'u_sd'); assert.strictEqual(last.entity_id, rv[0].pair_key); assert.strictEqual(JSON.parse(last.payload).merged, false);
  assert.strictEqual(audit.verify('t_demo').ok, true);
  assert.deepStrictEqual(counts(), before, 'no player, identity or source records were created, merged or changed');
  const queue = (await get('/linkage/pairs?limit=200')).body.pairs; assert.ok(!queue.some(p => p.pair_key === m.pair_key || p.pair_key === rv[0].pair_key), 'decided pairs leave the open queue');
  const all = (await get('/linkage/pairs?decision=review&limit=200')).body.pairs; assert.strictEqual(all.find(p => p.pair_key === rv[0].pair_key).human.decision, 'reject');
  assert.strictEqual((await get('/linkage/overview')).body.human.rejected, 1);
});
test('Cypriot name rules: named variant pairs are exact after normalisation, unrelated names are not', () => {
  const L = require('../lib/linkage'); const lvl = (a, b) => L.compareRecords({ name: a }, { name: b }).evidence.name.level;
  const same = [['Georgiou', 'Yiorgou'], ['Georgiou', 'Giorgou'], ['Yiorgou', 'Giorgou'], ['Giorgos', 'Yiorgos'], ['Georgios', 'Giorgos'],
    ['Hadjipetrou', 'Chatzipetrou'], ['Hadjipetrou', 'Hatzipetrou'], ['Hadji Petrou', 'Hatzipetrou'], ['Hadji-Petrou', 'Chatzi Petrou'], ['Hadzipetrou', 'Chatzi-Petrou'],
    ['Charalampous', 'Charalambous'], ['Charalambos', 'Charalambous'], ['Charalampos', 'Charalambous'], ['Γεωργίου', 'Yiorgou'], ['Χατζηπέτρου', 'Hadjipetrou']];
  for (const [a, b] of same) assert.strictEqual(lvl(a, b), 'exact', `${a} vs ${b}`);
  assert.strictEqual(lvl('Andreou', 'Petrou'), 'different'); assert.notStrictEqual(lvl('Georgiou', 'Petrou'), 'exact'); assert.notStrictEqual(lvl('Hadjipetrou', 'Hadjiioannou'), 'exact');
  // surname order and the displayed name are unchanged: only the comparison key is canonicalised
  assert.strictEqual(L.normaliseName('Hadji Petrou').text, 'hadjipetrou'); assert.strictEqual(L.cypriotCanon('yiorgou'), L.cypriotCanon('georgiou'));
  // blocking: spelling variants now share a block key, so the pair is proposed for comparison at all
  const a = { id: 'a1', source: 'A', name: 'Yiorgos Hadji-Charalambous' }, b = { id: 'b1', source: 'B', name: 'Georgios Chatzicharalampous' };
  assert.strictEqual(L.candidatePairs([a, b]).pairs.length, 1); assert.strictEqual(L.compareRecords(a, b).evidence.name.level, 'exact');
});
