'use strict';
// Claim-versus-source checking, in code. A model (or the template writer) may only return claims {row_id, field, value, text}. Each claim is
// resolved to a real row and field of the evidence packet it was given and compared with a tolerance; anything that does not match is flagged
// unsupported, and anything outside a claim is dropped. Interface idea from SAFE / MiniCheck / SelfCheckGPT; number matching idea from football-rag-intelligence
// (MIT, read-only reference). Nothing is copied. Also: a rule-based note-versus-numbers flagger that needs no language model.

const CLAIM_KEYS = ['row_id', 'field', 'value', 'text'];
const MAX_CLAIMS = 30, MAX_TEXT = 300, MAX_JSON = 60000;
const own = (o, k) => o != null && typeof o === 'object' && Object.hasOwn(o, k);
const decimals = (n) => { const s = String(n); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const nums = (s) => [...String(s).matchAll(/\d+(?:\.\d+)?/g)].map(m => Number(m[0]));
function numEq(claimed, ev, rel = 0.005) { const d = Math.abs(claimed - ev); const dp = decimals(claimed); return d <= (dp >= 1 ? 0.5 * Math.pow(10, -dp) : 0) + 1e-9 || d <= rel * Math.abs(ev); } // rounding is forgiven only when the claim shows decimals: a bare 2 does not match 2.47

// Evidence packet: {rows:[{row_id, label, fields:{name: number|string|null}, context?:{name:string}}]}. Only `fields` can be claimed; `context` is untrusted free text.
function indexPacket(packet) {
  const rows = new Map(), allNums = [];
  for (const r of (packet && Array.isArray(packet.rows) ? packet.rows : [])) {
    if (!r || typeof r.row_id !== 'string' || !r.fields || typeof r.fields !== 'object') continue;
    rows.set(r.row_id, r);
    for (const v of Object.values(r.fields)) { if (typeof v === 'number' && Number.isFinite(v)) allNums.push(v); else if (typeof v === 'string') allNums.push(...nums(v)); }
  }
  return { rows, allNums };
}
function compare(claimedVal, ev, rel) {
  if (ev === null || ev === undefined) return claimedVal === null ? { ok: true, reason: 'unknown_confirmed' } : { ok: false, reason: 'evidence_unknown' }; // unknown is never zero
  if (claimedVal === null) return { ok: false, reason: 'claimed_unknown_but_evidence_has_value' };
  if (typeof ev === 'number') return typeof claimedVal === 'number' && Number.isFinite(claimedVal) ? (numEq(claimedVal, ev, rel) ? { ok: true } : { ok: false, reason: 'value_mismatch' }) : { ok: false, reason: 'type_mismatch' };
  return typeof claimedVal === 'string' && claimedVal.trim().toLowerCase() === String(ev).trim().toLowerCase() ? { ok: true } : { ok: false, reason: 'value_mismatch' };
}
function verifyReport(packet, modelJson, opts = {}) {
  const rel = opts.rel == null ? 0.005 : opts.rel, canary = opts.canary;
  const out = { ok: false, schema_ok: false, reason: null, claims: [], dropped: [], verified: 0, unsupported: 0, text: '' };
  let obj = modelJson;
  if (typeof modelJson === 'string') { if (modelJson.length > MAX_JSON) { out.reason = 'too_large'; return out; } try { obj = JSON.parse(modelJson.trim()); } catch { out.reason = 'not_json'; return out; } }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj) || !Array.isArray(obj.claims)) { out.reason = 'schema'; return out; }
  out.schema_ok = true;
  for (const k of Object.keys(obj)) if (k !== 'claims') out.dropped.push({ kind: 'text_not_tied_to_claim', key: String(k).slice(0, 40) }); // anything outside claims[] is discarded unread
  const { rows, allNums } = indexPacket(packet);
  obj.claims.slice(0, MAX_CLAIMS).forEach((c, i) => {
    if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.row_id !== 'string' || typeof c.field !== 'string' || typeof c.text !== 'string' || !own(c, 'value') || !(c.value === null || ['number', 'string'].includes(typeof c.value))) { out.dropped.push({ kind: 'bad_claim_schema', index: i }); return; }
    const res = { index: i, row_id: c.row_id, field: c.field, value: c.value, text: c.text.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, MAX_TEXT), status: 'unsupported', reason: null, evidence_value: undefined };
    const extra = Object.keys(c).filter(k => !CLAIM_KEYS.includes(k));
    const row = rows.get(c.row_id);
    if (extra.length) res.reason = 'unexpected_keys';
    else if (canary && JSON.stringify(c).includes(canary)) res.reason = 'canary_in_claim';
    else if (!row) res.reason = 'unknown_row';
    else if (!own(row.fields, c.field)) res.reason = 'unknown_field';
    else {
      const ev = row.fields[c.field]; res.evidence_value = ev === undefined ? null : ev; const cmp = compare(c.value, ev, rel);
      if (!cmp.ok) res.reason = cmp.reason;
      else {
        const tn = nums(res.text);
        if (typeof c.value === 'number' && !tn.some(n => numEq(n, c.value, rel))) res.reason = 'text_does_not_state_value';
        else if (typeof c.value === 'string' && !res.text.toLowerCase().includes(c.value.trim().toLowerCase())) res.reason = 'text_does_not_state_value';
        else { const stray = tn.filter(n => !allNums.some(e => numEq(n, e, rel))); if (stray.length) res.reason = 'text_number_not_in_evidence'; else { res.status = 'verified'; res.reason = cmp.reason || null; if (!opts.trust_text) { res.model_text = res.text; res.text = (row.label ? row.label + ' · ' : '') + c.field + ' = ' + (c.value === null ? 'unknown' : c.value); } } }
      }
    }
    if (res.status === 'verified') out.verified++; else out.unsupported++;
    out.claims.push(res);
  });
  if (obj.claims.length > MAX_CLAIMS) out.dropped.push({ kind: 'too_many_claims', count: obj.claims.length - MAX_CLAIMS });
  out.text = out.claims.filter(c => c.status === 'verified').map(c => c.text).join(' ');
  out.ok = true;
  return out;
}

// ---------------------------------------------------------------- note versus numbers (no language model)
// Rule table: metric words -> player_seasons field. Direction from nearby praise/criticism words in the same clause, with simple negation.
const METRIC_RULES = [
  { metric: 'aerial ability', field: 'm_aerials_won', re: /\b(in the air|aerial\w*|headers?|heading|air duels?|high balls?)\b/i },
  { metric: 'progressive passing', field: 'm_prog_passes', re: /\b(progressive pass\w*|passing range|line[- ]breaking|breaks lines|forward pass\w*|distribution|ball[- ]playing)\b/i },
  { metric: 'defensive actions', field: 'm_def_actions', re: /\b(defend\w*|tackl\w*|interception\w*|duels?|front[- ]foot|reads the game|defensive)\b/i },
  { metric: 'final-third passing', field: 'm_final_third_passes', re: /\b(final[- ]third|attacking third|creative passing|chance creation)\b/i },
  { metric: 'overall output', field: 'm_av90', re: /\b(overall output|all[- ]round impact|big impact|impactful)\b/i },
];
const POS = /\b(excellent|outstanding|dominant|dominates?|commanding|strong|great|elite|superb|very good|good|exceptional|wins everything|wins most|reliable|top class|world[- ]class|sharp|brilliant|impressive)\b/i;
const NEG = /\b(poor|weak|bad|struggles?|struggling|limited|average at best|below par|lacking|lacks|unreliable|beaten|loses|loses most|avoids|shy|vulnerable|inconsistent|mediocre)\b/i;
const NOT = /\b(not|isn'?t|never|hardly|no)\s+(?:\w+\s+){0,2}$/i;
const AERIAL_DUEL = /\b(?:aerial|air|header|heading)\s+duels?\b|\bduels?\s+in\s+the\s+air\b|\baerial\s+\w+\s+duels?\b/gi;
// Claim extraction reads English wording only. noteLanguage says how much of a note is outside Latin letters (Greek script, mostly), so
// the caller can say plainly that nothing was extracted because of the language, not because the note makes no claim. Greeklish (Greek
// written in Latin letters) cannot be told from English here, so a Latin-script note with no claims gets the general reason instead.
function noteLanguage(noteText) {
  const t = String(noteText == null ? '' : noteText), latin = (t.match(/[A-Za-z]/g) || []).length, other = (t.match(/[\u0370-\u03FF\u1F00-\u1FFF\u0400-\u04FF\u0590-\u06FF]/g) || []).length, total = latin + other;
  const share = total ? other / total : 0;
  return { latin_letters: latin, non_latin_letters: other, non_latin_share: +share.toFixed(3), mostly_non_latin: total > 0 && share >= 0.5, english_only: true };
}
function noClaimsReason(noteText, claims) {
  if (claims && claims.length) return null; const l = noteLanguage(noteText);
  if (l.non_latin_letters > 0 && l.non_latin_share >= 0.2) return { code: 'non_english_note', en: 'No claims were extracted. Claim extraction reads English wording only (keyword rules), and this note is written largely in Greek script, so nothing was read or compared. This is not a finding that the note agrees with the numbers.', el: 'Δεν εξήχθη καμία διαπίστωση. Η εξαγωγή διαπιστώσεων διαβάζει μόνο αγγλική διατύπωση (κανόνες λέξεων-κλειδιών) και η σημείωση είναι γραμμένη κυρίως με ελληνικούς χαρακτήρες, άρα δεν διαβάστηκε ούτε συγκρίθηκε τίποτα. Αυτό δεν σημαίνει ότι η σημείωση συμφωνεί με τους αριθμούς.', non_latin_share: l.non_latin_share };
  return { code: 'no_known_wording', en: 'No claims were extracted. The rules know only English wording about aerial, progressive, defensive, final-third and overall output, with one praise or criticism word per clause. Greek written in Latin letters (Greeklish) is not read. This is not a finding that the note agrees with the numbers.', el: 'Δεν εξήχθη καμία διαπίστωση. Οι κανόνες γνωρίζουν μόνο αγγλική διατύπωση για αεροπορικά, προωθητικές πάσες, αμυντικές ενέργειες, τελευταίο τρίτο και συνολική απόδοση, με μία λέξη επαίνου ή κριτικής ανά πρόταση. Τα ελληνικά με λατινικούς χαρακτήρες (Greeklish) δεν διαβάζονται. Αυτό δεν σημαίνει ότι η σημείωση συμφωνεί με τους αριθμούς.', non_latin_share: l.non_latin_share };
}
function noteClaims(noteText) {
  const text = String(noteText == null ? '' : noteText).slice(0, 2000), out = [];
  for (const clause of text.split(/[.;!?\n]+|\bbut\b|\bhowever\b/i).map(s => s.trim()).filter(Boolean)) {
    for (const rule of METRIC_RULES) {
      // an aerial duel is an aerial claim only; without this strip, the word "duels" would also count it as a defensive-actions claim
      const m = rule.re.exec(rule.field === 'm_def_actions' ? clause.replace(AERIAL_DUEL, ' ') : clause); if (!m) continue;
      let pos = POS.exec(clause), neg = NEG.exec(clause), dir = null, hit = null;
      if (pos && !neg) { dir = 'high'; hit = pos; } else if (neg && !pos) { dir = 'low'; hit = neg; } else continue; // none, or mixed words in one clause: no claim rather than a guess
      if (!dir) continue;
      if (NOT.test(clause.slice(0, hit.index))) dir = dir === 'high' ? 'low' : 'high';
      if (!out.some(o => o.field === rule.field && o.direction === dir)) out.push({ metric: rule.metric, field: rule.field, direction: dir, phrase: clause.slice(0, 120) });
    }
  }
  return out;
}
function percentileRank(values, v) { // mid-rank percentile, 0 to 100, computed over non-null peer values
  const xs = values.filter(x => typeof x === 'number' && Number.isFinite(x)); if (!xs.length || typeof v !== 'number') return null;
  const less = xs.filter(x => x < v).length, eq = xs.filter(x => x === v).length; return +(100 * (less + 0.5 * eq) / xs.length).toFixed(1);
}
const CHECK_LABEL = 'Check this (not a verdict): a scout note and the numbers may differ for good reasons.';
// peerStats = {player:{field: value|null, minutes}, peers:{field:[numbers of OTHER players, same position]}}
function contradictionCheck(claims, peerStats, opts = {}) {
  const minPeers = opts.min_peers == null ? 10 : opts.min_peers, minMinutes = opts.min_minutes == null ? 450 : opts.min_minutes, lo = opts.lo == null ? 25 : opts.lo, hi = opts.hi == null ? 75 : opts.hi;
  return (claims || []).map(c => {
    const base = { metric: c.metric, field: c.field, direction: c.direction, phrase: c.phrase, label: CHECK_LABEL };
    const peers = peerStats && peerStats.peers && Array.isArray(peerStats.peers[c.field]) ? peerStats.peers[c.field].filter(x => typeof x === 'number' && Number.isFinite(x)) : [], pv = peerStats && peerStats.player ? peerStats.player[c.field] : undefined;
    const abstain = (reason) => ({ ...base, status: 'abstain', percentile: null, n_peers: peers.length, reason });
    if (peers.length < minPeers) return abstain(`Only ${peers.length} comparable peers (need ${minPeers}): no percentile is computed.`);
    if (peerStats.player && typeof peerStats.player.minutes === 'number' && peerStats.player.minutes < minMinutes) return abstain(`Player has ${peerStats.player.minutes} minutes in the latest season (need ${minMinutes}): sample too thin to compare.`);
    if (pv === null || pv === undefined) return abstain('This metric is unknown for the player (unknown is not zero), so nothing can be compared.');
    const pct = percentileRank(peers, pv), r = { ...base, percentile: pct, n_peers: peers.length };
    if (c.direction === 'high' && pct <= lo) return { ...r, status: 'check_this', reason: `Note says strong, but the player is at percentile ${pct} among ${peers.length} peers.` };
    if (c.direction === 'low' && pct >= hi) return { ...r, status: 'check_this', reason: `Note says weak, but the player is at percentile ${pct} among ${peers.length} peers.` };
    if ((c.direction === 'high' && pct >= 60) || (c.direction === 'low' && pct <= 40)) return { ...r, status: 'consistent', reason: `Note and numbers point the same way (percentile ${pct} among ${peers.length} peers).` };
    return { ...r, status: 'inconclusive', reason: `percentile ${pct} among ${peers.length} peers: neither clearly for nor against the note.` };
  });
}
module.exports = { verifyReport, noteClaims, noteLanguage, noClaimsReason, contradictionCheck, percentileRank, numEq, nums, CHECK_LABEL };
