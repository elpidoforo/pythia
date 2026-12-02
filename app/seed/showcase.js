'use strict';
// SYNTHETIC showcase scenario for the demo tenant only: scouting scores with disagreements, flags, clip verdicts, held identity
// records, decisions, and a Validation Ledger with matured outcomes. Every row is invented. Nothing here is a real person or result.
// Idempotent: runs once, only if the demo tenant has no scores yet.
const { q } = require('../lib/db'); const { rng, uid, sha256, now } = require('../lib/util'); const audit = require('../lib/audit');
const T = 't_demo';
function seedShowcase() {
  if (!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', T)) return false;
  if (q.get('SELECT 1 AS x FROM scouts_scores WHERE tenant_id=?', T)) return false;
  const brief = q.get('SELECT id FROM briefs WHERE tenant_id=? ORDER BY rowid LIMIT 1', T); if (!brief) return false;
  const r = rng(20261203), tag = 'Synthetic sample: ';
  const cbs = q.all("SELECT id FROM players WHERE tenant_id=? AND position='CB' AND id LIKE 'p\\_%' ESCAPE '\\' ORDER BY id LIMIT 10", T).map(p => p.id);
  try { require('../lib/collectors').ensure('clips', T); } catch { /* clips are optional evidence */ }
  q.tx(() => {
    // 1. Independent scoring: two scouts per player; three players with a spread large enough to trigger arbitration, one resolved.
    cbs.forEach((pid, i) => {
      const a = 55 + r.int(0, 25), b = i < 3 ? Math.max(5, a - 20 - r.int(0, 8)) : Math.min(100, a + r.int(-8, 8));
      const ts = '2026-11-' + String(10 + i).padStart(2, '0') + 'T09:00:00.000Z';
      q.run('INSERT INTO scouts_scores VALUES(?,?,?,?,?,?,?,?)', uid('ss'), T, brief.id, pid, 'u_s1', a, tag + 'scored before seeing the model', ts);
      q.run('INSERT INTO scouts_scores VALUES(?,?,?,?,?,?,?,?)', uid('ss'), T, brief.id, pid, 'u_s2', b, tag + 'scored independently', ts);
      if (Math.abs(a - b) >= 15) q.run('INSERT INTO arbitration VALUES(?,?,?,?,?,?,?,?)', uid('ar'), T, brief.id, pid, Math.abs(a - b), i === 0 ? 'Second viewing agreed on the lower score; recorded as watch.' : null, i === 0 ? 'u_sd' : null, ts);
    });
    // 2. Flags with evidence labels.
    [['injury', 'availability: reported knock, return date unknown', 'unknown'], ['contract', 'contract end date taken from the club list', 'club-confirmed'], ['character', 'one coach reference, not corroborated', 'vendor-described'], ['tactical', 'strong in a back three only, from clip review', 'research-method'], ['transfer', 'agent says open to a move; unverified', 'unknown']]
      .forEach(([k, d, l], i) => q.run('INSERT INTO flags VALUES(?,?,?,?,?,?,?,?)', uid('fl'), T, cbs[i], k, tag + d, l, 'u_s1', '2026-11-2' + i + 'T10:00:00.000Z'));
    // 3. Clip verdicts.
    cbs.slice(0, 6).forEach((pid, i) => q.run('INSERT INTO video_verdicts VALUES(?,?,?,?,?,?,?,?)', uid('vv'), T, pid, `demo-clip-${i + 1}`, ['pass', 'watch', 'reject'][i % 3], tag + 'clip reviewed', i % 2 ? 'u_s2' : 'u_s1', '2026-11-1' + i + 'T12:00:00.000Z'));
    // 4. Held identity records (unmatched or ambiguous), so the identity queue and the Decision Room's block rule can be shown.
    [['Player A1', '2000-05-14', cbs[0], 'held'], ['Plyr B2 (spelling variant)', null, null, 'held'], ['Player C3', '1999-02-03', cbs[2], 'matched']]
      .forEach(([n, dob, cand, st]) => q.run('INSERT INTO identity_queue VALUES(?,?,?,?,?,?,?,?)', uid('iq'), T, 's_demo_events', n, dob, cand, st, '2026-11-18T08:00:00.000Z'));
    // 5. Decisions. Recommendations carry a reason and an evidence reference (a clip of that player when the clip index has one, else the player row);
    // the rejection of the E1 player is followed by a dated reopening with an owner, so the funnel stage and the log agree.
    const ev = (pid) => { const c = q.get('SELECT id FROM clips WHERE tenant_id=? AND player_id=? ORDER BY id LIMIT 1', T, pid); return c ? ['clip', c.id] : ['player', pid]; };
    const ins = (pid, st, why, ts, extra = {}) => q.run('INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,owner,objection,review_date,evidence_kind,evidence_ref,reopens_id,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)', extra.id || uid('d'), brief.id, T, pid, st, why, 'u_sd', ts, extra.owner || null, extra.objection || null, extra.review || null, extra.ek || null, extra.er || null, extra.reopens || null);
    ins(cbs[1], 'shown', null, '2026-11-21T15:00:00.000Z');
    ins(cbs[1], 'recommended', tag + 'recommended to the shortlist as a worked example of the log; not a real scouting judgement.', '2026-11-22T15:00:00.000Z', { ek: ev(cbs[1])[0], er: ev(cbs[1])[1], objection: tag + 'second viewing still to be done', review: '2026-12-10' });
    ins(cbs[3], 'recommended', tag + 'recommended to the shortlist as a worked example of the log; not a real scouting judgement.', '2026-11-23T15:00:00.000Z', { ek: ev(cbs[3])[0], er: ev(cbs[3])[1] });
    const rid = uid('d'); ins(cbs[4], 'rejected', tag + 'wage expectation above the brief ceiling.', '2026-11-24T15:00:00.000Z', { id: rid });
    ins(cbs[4], 'reopened', tag + 'negotiations resumed after the wage position was revisited; example of a dated reopening.', '2026-11-26T10:00:00.000Z', { owner: 'u_an', reopens: rid });
  });
  // 6. Validation Ledger (synthetic sample, demo tenant only): frozen in Jul-Sep 2025 with the real forecaster using as_of = freeze time, so
  // training rows and player-seasons are only those known then and every row carries an input manifest. Outcomes are synthetic (prediction
  // plus noise), so maturity and the gate can be shown. Done outside the transaction because forecast() reads the model.
  const { forecast } = require('../modules/30_forecast');
  const players = q.all("SELECT id FROM players WHERE tenant_id=? AND position='CB' ORDER BY id", T).map(p => p.id);
  const clubs = q.all('SELECT id FROM clubs WHERE tenant_id=? ORDER BY id', T).map(c => c.id);
  let n = 0; const dests = new Set();
  for (let i = 0; i < players.length && n < 36; i++) {
    const club = clubs[(i * 7) % clubs.length]; const frozen = `2025-0${7 + (n % 3)}-1${n % 9}T10:00:00.000Z`; let f; try { f = forecast(T, 'A', players[i], club, { as_of: frozen }); } catch { continue; }
    if (f.abstain) continue;
    const payload = JSON.stringify(f);
    const sd = Math.max(20, (f.interval_90[1] - f.interval_90[0]) / 3.29), out = Math.max(0, Math.round(f.predicted_minutes + r.normal() * sd));
    const ffid = uid('ff'); q.run('INSERT INTO frozen_forecasts VALUES(?,?,?,?,?,?,?,?,?,?,?)', ffid, T, brief.id, players[i], club, 'A', frozen, payload, sha256(payload + frozen), out, '2026-06-01T10:00:00.000Z');
    q.run('INSERT INTO ledger_provenance VALUES(?,?,?,?,?)', ffid, T, 'synthetic_replay', null, frozen); // generated by this seed: origin is synthetic, the author is unknown (not invented)
    dests.add(club); n++;
  }
  audit.log(T, 'system', 'showcase.seed', 'tenant', T, { scores: cbs.length * 2, ledger_entries: n, destination_clubs: dests.size, synthetic: true });
  return true;
}
// Demo alerts: run the existing rule evaluation once on the demo tenant so the Alerts page has rows to show. Idempotent.
function seedAlerts() {
  if (!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', T)) return false;
  if (q.get('SELECT 1 AS x FROM alerts WHERE tenant_id=?', T)) return false;
  const al = require('../modules/70_alerts'); al.ensureSeed();
  const u = q.get('SELECT id FROM users WHERE tenant_id=? ORDER BY rowid LIMIT 1', T); if (!u) return false;
  al.evaluate(T, { id: u.id }, new Date().toISOString().slice(0, 10)); return true;
}
module.exports = { seedShowcase, seedAlerts };
