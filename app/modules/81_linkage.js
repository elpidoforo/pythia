'use strict';
// Identity Linker: probabilistic record linkage (Fellegi-Sunter, EM) over a deterministic SYNTHETIC set of player records in three
// invented sources. Pairs are scored and sent to a human review queue; humans decide; nothing is ever merged automatically.
// Precision and recall are computed against the synthetic truth and are shown only as a demo of the method, never as a claim about real data.
const { q, migrate } = require('../lib/db');
const { rng, uid, now, HttpError } = require('../lib/util');
const audit = require('../lib/audit');
const L = require('../lib/linkage');
const SYN = 'Synthetic sample';

migrate('linkage_001', `
CREATE TABLE linkage_records (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source TEXT NOT NULL, source_ref TEXT NOT NULL, name_raw TEXT, birth_date TEXT, club_raw TEXT,
  synthetic_truth TEXT, is_synthetic INTEGER NOT NULL DEFAULT 1, label TEXT NOT NULL);
CREATE INDEX linkage_records_t ON linkage_records(tenant_id, source);
CREATE TABLE linkage_decisions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, pair_key TEXT NOT NULL, rec_a TEXT NOT NULL, rec_b TEXT NOT NULL, decision TEXT NOT NULL,
  reason TEXT, model_decision TEXT NOT NULL, model_probability REAL, decided_by TEXT NOT NULL, ts TEXT NOT NULL);
CREATE INDEX linkage_decisions_t ON linkage_decisions(tenant_id, pair_key);
`);

const SOURCES = [
  { key: 'syn_registry_a', name: 'Synthetic registry A (Latin script, ELOT spelling)' },
  { key: 'syn_league_b', name: 'Synthetic league list B (Greek script)' },
  { key: 'syn_scrape_c', name: 'Synthetic web scrape C (Latin script, variant spellings, swapped order)' },
];

// ---------------------------------------------------------------- deterministic synthetic sources
// Names are invented from syllables; any resemblance to a real person is coincidence. Nothing here is real.
const SYL = ['κα', 'λο', 'μι', 'ρα', 'θε', 'νο', 'πα', 'σι', 'τε', 'φυ', 'χα', 'ψι', 'γου', 'μπα', 'ντε', 'βα', 'δη', 'ζο', 'ξε', 'κου', 'λει', 'γκι', 'στα', 'ρη'];
const GIVEN_END = ['ος', 'ης', 'ας', 'ις'], SUR_END = ['ιδης', 'ου', 'άκης', 'όπουλος', 'ίδης', 'ας'];
const ACC = { α: 'ά', ε: 'έ', η: 'ή', ι: 'ί', ο: 'ό', υ: 'ύ', ω: 'ώ' };
const accentLast = (w) => { for (let i = w.length - 1; i >= 0; i--) if (ACC[w[i]]) return w.slice(0, i) + ACC[w[i]] + w.slice(i + 1); return w; };
const stripAcc = (w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
function typo(r, s) {
  const idx = []; for (let i = 0; i < s.length; i++) if (/\p{L}/u.test(s[i])) idx.push(i); if (idx.length < 4) return s;
  const i = idx[1 + Math.floor(r() * (idx.length - 2))], op = r.int(0, 2);
  if (op === 0) return s.slice(0, i) + s.slice(i + 1);
  if (op === 1 && i + 1 < s.length && /\p{L}/u.test(s[i + 1])) return s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2);
  const near = /[a-z]/.test(s[i]) ? 'aeioulnrstkmp' : 'αεηιουλνρστκμπ'; return s.slice(0, i) + near[r.int(0, near.length - 1)] + s.slice(i + 1);
}
function generate(seed = 20261210, n = 120) {
  const r = rng(seed); const players = [];
  const mk = (k, e) => { let w = ''; for (let i = 0; i < k; i++) w += r.pick(SYL); return w + r.pick(e); };
  for (let i = 0; i < n; i++) {
    let given, sur;
    if (i >= n - 12 && i < n - 6) { const o = players[i - (n - 12)]; given = o.given; sur = o.sur; }      // 6 same-name players, different people (hard negatives)
    else if (i >= n - 6) { const o = players[i - (n - 6)]; sur = o.sur; given = mk(2, GIVEN_END); }       // 6 same-surname players
    else { given = mk(2, GIVEN_END); sur = mk(r.int(2, 3), SUR_END); }
    const y = r.int(1990, 2008), m = r.int(1, 12), d = r.int(1, 28);
    players.push({ truth: 'syn_p' + String(i + 1).padStart(3, '0'), given, sur, dob: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, club: 1 + r.int(0, 11) });
  }
  const cname = (c) => 'Club S' + String(c).padStart(2, '0');
  const recs = []; let seq = 0;
  const dobNoise = (dob, miss, yearOnly, typoP) => { if (r() < miss) return null; if (r() < yearOnly) return dob.slice(0, 4); if (r() < typoP) { const k = r.pick([5, 6, 8, 9]); return dob.slice(0, k) + String((+dob[k] + 1) % 10) + dob.slice(k + 1); } return dob; };
  const clubNoise = (c, miss, stale, alias) => { if (r() < miss) return null; let cc = r() < stale ? 1 + r.int(0, 11) : c; return r() < alias ? `S${String(cc).padStart(2, '0')} FC` : cname(cc); };
  for (const p of players) {
    // A: clean Latin, ELOT primary spelling
    let nameA = `${L.transliterateGreek(p.given)} ${L.transliterateGreek(p.sur)}`; if (r() < 0.04) nameA = typo(r, nameA);
    recs.push({ source: SOURCES[0].key, name: nameA, dob: dobNoise(p.dob, 0.05, 0, 0.01), club: clubNoise(p.club, 0.03, 0.05, 0), truth: p.truth });
    // B: Greek script, accents, upper case, swapped order, typos
    let g = p.given, s = p.sur; if (r() < 0.4) { g = accentLast(g); s = accentLast(s); } let nameB = r() < 0.3 ? `${s} ${g}` : `${g} ${s}`; if (r() < 0.15) nameB = nameB.toLocaleUpperCase('el-GR'); if (r() < 0.08) nameB = typo(r, nameB);
    recs.push({ source: SOURCES[1].key, name: nameB, dob: dobNoise(p.dob, 0.12, 0.05, 0.04), club: clubNoise(p.club, 0.1, 0.1, 0.1), truth: p.truth });
    // C: Latin variant spellings (ch/kh, y/i, ...), swapped order, "SURNAME, Given", typos, many missing fields
    const gv = L.transliterationVariants(stripAcc(p.given)), sv = L.transliterationVariants(stripAcc(p.sur)); const lg = r.pick(gv), ls = r.pick(sv);
    let nameC = r() < 0.35 ? (r() < 0.5 ? `${ls.toUpperCase()}, ${lg}` : `${ls} ${lg}`) : `${lg} ${ls}`; if (r() < 0.15) nameC = typo(r, nameC);
    recs.push({ source: SOURCES[2].key, name: nameC, dob: dobNoise(p.dob, 0.3, 0.1, 0.04), club: clubNoise(p.club, 0.25, 0.1, 0.4), truth: p.truth });
  }
  return recs.map((x) => ({ ...x, id: 'lr_' + String(++seq).padStart(4, '0') }));
}

function ensureSeed(tenant) {
  if (!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant)) return false;
  if (q.get('SELECT 1 AS x FROM linkage_records WHERE tenant_id=? LIMIT 1', tenant)) return false;
  const recs = generate();
  q.tx(() => { for (const x of recs) q.run('INSERT INTO linkage_records VALUES(?,?,?,?,?,?,?,?,1,?)', x.id, tenant, x.source, x.id, x.name, x.dob, x.club, x.truth, SYN + ': invented player record, not a real person'); });
  audit.log(tenant, 'system', 'linkage.seed', 'tenant', tenant, { records: recs.length, synthetic: true });
  return true;
}

// ---------------------------------------------------------------- computation (pure given the records), cached per tenant
const cache = new Map();
function compute(tenant) {
  ensureSeed(tenant);
  const rows = q.all('SELECT * FROM linkage_records WHERE tenant_id=? ORDER BY id', tenant);
  const key = rows.length + ':' + (rows.length ? rows[rows.length - 1].id : ''); const hit = cache.get(tenant); if (hit && hit.key === key) return hit.res;
  const recs = rows.map(r => ({ id: r.id, source: r.source, name: r.name_raw, dob: r.birth_date, club: r.club_raw, truth: r.synthetic_truth }));
  const { pairs, blocks, skipped_blocks } = L.candidatePairs(recs);
  for (const p of pairs) p.cmp = L.compareRecords(p.a, p.b);
  const params = L.estimateEM(pairs.map(p => p.cmp.levels));
  for (const p of pairs) p.result = L.fellegiSunter(p.cmp, params);
  const bySource = {}; for (const r of recs) bySource[r.source] = (bySource[r.source] || 0) + 1;
  let allCross = 0; const ks = Object.keys(bySource); for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) allCross += bySource[ks[i]] * bySource[ks[j]];
  // Synthetic truth: only ever used for this demo evaluation of the method.
  const truthPairs = new Set(); const byTruth = {}; for (const r of recs) if (r.truth) (byTruth[r.truth] = byTruth[r.truth] || []).push(r);
  for (const g of Object.values(byTruth)) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if (g[i].source !== g[j].source) truthPairs.add(g[i].id < g[j].id ? g[i].id + '|' + g[j].id : g[j].id + '|' + g[i].id);
  const ev = { true_pairs: truthPairs.size, tp: 0, fp: 0, true_in_review: 0, true_in_abstain: 0, true_in_nonmatch: 0, false_in_review: 0, false_in_abstain: 0, blocked_out_true: 0 };
  const seen = new Set(); for (const p of pairs) { seen.add(p.key); const t = truthPairs.has(p.key), d = p.result.decision;
    if (d === 'match') t ? ev.tp++ : ev.fp++; else if (d === 'review') t ? ev.true_in_review++ : ev.false_in_review++; else if (d === 'abstain') t ? ev.true_in_abstain++ : ev.false_in_abstain++; else if (t) ev.true_in_nonmatch++; }
  for (const k of truthPairs) if (!seen.has(k)) ev.blocked_out_true++;
  const frac = (a, b) => (b > 0 ? Math.round(a / b * 1000) / 1000 : null);
  const evaluation = { ...ev, precision_of_match_proposals: frac(ev.tp, ev.tp + ev.fp), recall_of_match_proposals: frac(ev.tp, ev.true_pairs), blocking_recall: frac(ev.true_pairs - ev.blocked_out_true, ev.true_pairs) };
  const counts = { match: 0, review: 0, 'non-match': 0, abstain: 0 }; for (const p of pairs) counts[p.result.decision]++;
  const res = { recs, byId: Object.fromEntries(recs.map(r => [r.id, r])), pairs, byKey: new Map(pairs.map(p => [p.key, p])), params, counts, blocks, skipped_blocks, bySource, allCross, evaluation, thresholds: L.DEFAULT_THRESHOLDS };
  cache.set(tenant, { key, res }); return res;
}
const latestDecisions = (tenant) => { const m = new Map(); for (const d of q.all('SELECT * FROM linkage_decisions WHERE tenant_id=? ORDER BY ts, rowid', tenant)) m.set(d.pair_key, d); return m; };
const pub = (r) => ({ id: r.id, source: r.source, name: r.name, birth_date: r.dob, club: r.club });
const humanView = (d) => (d ? { decision: d.decision, reason: d.reason, decided_by: d.decided_by, ts: d.ts } : null);

const NOTES = [
  'This tool only proposes. Even a "match" is a proposal that a person must approve, and nothing is merged or written back to any player table.',
  'Fields used: name, birth date, club. Nothing else (position, height, nationality, career history) is compared yet.',
  'The EM estimate assumes the fields are independent given match status. Real fields are not: a typo-prone source makes name and birth date errors correlate. Weights can therefore be overconfident.',
  'Match probabilities are calibrated only to the blocked candidate pairs of this synthetic set, not to any real population. The prior (lambda) depends on how pairs were blocked.',
  'A missing field is unknown and adds nothing to the score. With fewer than two comparable fields, or no name, the tool abstains and says why.',
  'Name agreement alone never gives a match proposal: it needs a second field that supports it. Different people with the same name and different birth dates are the hard case, and club moves make club a weak field.',
  'It does not build clusters (A=B and B=C does not imply A=C is checked), does not enforce one record per source per person, and does not handle transfers of identity such as name changes.',
  'Cypriot spelling rules (Georgiou = Yiorgou = Giorgou, Hadji-, Chatzi- and Hatzi- prefixes with or without a hyphen or space, Charalampous = Charalambous, -os and -ou endings) are hand-written from public transliteration conventions and make such pairs compare as exact. They are coarse: a first name and a surname that differ only by an -os or -ou ending also compare as exact, so date of birth and club still matter. Nicknames and diminutives (Michalis and Michael) are not covered.',
  'Transliteration follows the ELOT 743 / ISO 843 scheme as understood from public descriptions; where schemes differ the choice is documented in lib/linkage.js. It has not been checked against the paid standard text. It cannot recover a name spelled with a different root (nicknames, patronymics, a surname change).',
  'Precision and recall below are computed against a synthetic truth that this module generated itself, with noise it chose. They show the method working on invented data. They say nothing about accuracy on real club or league data.',
];

function register(router) {
  router.get('/linkage/overview', 'linkage.view', ({ tenant, user }) => {
    const c = compute(tenant), dec = latestDecisions(tenant);
    const syntheticTenant = !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
    if (!c.recs.length) return { is_synthetic: syntheticTenant, label: 'No source records in this workspace. The Identity Linker has not been run on real data.', records: 0, notes: NOTES };
    const open = c.pairs.filter(p => p.result.needs_human && !dec.has(p.key)).length; const hv = { confirm: 0, reject: 0, defer: 0 }; for (const d of dec.values()) hv[d.decision]++;
    return { can: { decide: user.perms.includes('linkage.decide') }, is_synthetic: true, label: `${SYN}: invented player records in three invented sources. A demo of the method, not a result on real data.`, tenant,
      sources: SOURCES.map(s => ({ ...s, records: c.bySource[s.key] || 0 })), records: c.recs.length,
      blocking: { candidate_pairs: c.pairs.length, possible_cross_source_pairs: c.allCross, blocks: c.blocks, skipped_oversized_blocks: c.skipped_blocks },
      model: { kind: 'Fellegi-Sunter with EM-estimated m and u (no labels used)', lambda: +c.params.lambda.toFixed(5), iterations: c.params.iterations, converged: c.params.converged, pairs_used: c.params.pairs,
        fields: L.FIELDS.map((F, f) => ({ field: F.name, levels: F.levels.map((lv, l) => ({ level: lv, m: +c.params.m[f][l].toFixed(5), u: +c.params.u[f][l].toFixed(5), weight: +(Math.log(c.params.m[f][l] / c.params.u[f][l]) / Math.LN2).toFixed(3) })) })) },
      thresholds: { match_probability_at_least: c.thresholds.match, non_match_probability_at_most: c.thresholds.nonmatch, min_fields: c.thresholds.min_fields },
      decisions: c.counts, human: { open_for_review: open, confirmed: hv.confirm, rejected: hv.reject, deferred: hv.defer }, merged_records: 0,
      synthetic_evaluation: { label: `${SYN}: precision and recall against the synthetic truth this module generated. Shows the method on invented data only; not a claim about real data.`, ...c.evaluation },
      notes: NOTES };
  });
  router.get('/linkage/pairs', 'linkage.view', ({ tenant, query }) => {
    const c = compute(tenant), dec = latestDecisions(tenant); const mode = query.decision || 'queue';
    if (!['queue', 'all', 'match', 'review', 'non-match', 'abstain'].includes(mode)) throw new HttpError(400, 'decision must be queue, all, match, review, non-match or abstain');
    let list = c.pairs.filter(p => mode === 'all' ? true : mode === 'queue' ? (p.result.needs_human && !dec.has(p.key)) : p.result.decision === mode);
    if (mode === 'queue' || mode === 'review') list = list.slice().sort((x, y) => Math.abs((x.result.probability ?? 9) - 0.5) - Math.abs((y.result.probability ?? 9) - 0.5) || (x.key < y.key ? -1 : 1));
    const limit = Math.min(200, Math.max(1, +query.limit || 50)), offset = Math.max(0, +query.offset || 0);
    return { is_synthetic: c.recs.length > 0, label: `${SYN}: invented records. Truth labels are never shown here.`, filter: mode, total: list.length, offset, count: Math.min(limit, Math.max(0, list.length - offset)),
      pairs: list.slice(offset, offset + limit).map(p => ({ pair_key: p.key, a: pub(p.a), b: pub(p.b), decision: p.result.decision, reason: p.result.reason, score: p.result.score, probability: p.result.probability, needs_human: p.result.needs_human, auto_merge: false, merged: false,
        fields_available: p.result.fields_available, breakdown: p.result.breakdown, evidence: p.cmp.evidence, human: humanView(dec.get(p.key)) })) };
  });
  router.post('/linkage/decide', 'linkage.decide', ({ tenant, user, body }) => {
    const b = body || {}; const c = compute(tenant);
    if (!['confirm', 'reject', 'defer'].includes(b.decision)) throw new HttpError(400, 'decision must be confirm, reject or defer');
    const pair = c.byKey.get(String(b.pair_key || '')); if (!pair) throw new HttpError(404, 'Unknown pair for this workspace');
    const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 500) : '';
    const agrees = (b.decision === 'confirm' && pair.result.decision === 'match') || (b.decision === 'reject' && pair.result.decision === 'non-match') || b.decision === 'defer';
    if (!agrees && reason.length < 3) throw new HttpError(400, 'A reason is required when the decision differs from the model proposal');
    const id = uid('ld'), ts = now();
    q.tx(() => { q.run('INSERT INTO linkage_decisions VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, tenant, pair.key, pair.a.id, pair.b.id, b.decision, reason || null, pair.result.decision, pair.result.probability, user.id, ts);
      audit.log(tenant, user.id, 'linkage.decide', 'linkage_pair', pair.key, { decision: b.decision, reason: reason || null, model_decision: pair.result.decision, model_probability: pair.result.probability, merged: false }); });
    return { ok: true, id, pair_key: pair.key, decision: b.decision, merged: false, note: 'Decision recorded in the audit chain. No records were merged or changed.' };
  });
  router.get('/linkage/transliterate', 'linkage.view', ({ query }) => {
    const text = String(query.text || '').slice(0, 200); const n = L.normaliseName(text);
    return { input: text, latin: L.transliterateGreek(text), variants: L.transliterationVariants(text, { limit: 24 }), normalised: n.text, folded_key: n.key, note: 'ELOT 743 / ISO 843 style, accents removed. Variants are accepted alternative spellings, not guesses at a person\'s own spelling.' };
  });
}
module.exports = { register, generate, compute, ensureSeed, SOURCES };
