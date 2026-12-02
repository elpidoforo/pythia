'use strict';
// Deterministic SYNTHETIC data. Names are placeholders. Nothing here is real player, club or market data.
const { q } = require('../lib/db'); const { rng, uid } = require('../lib/util'); const audit = require('../lib/audit');
const T = 't_demo';
function seed() {
  const r = rng(20261202);
  q.tx(() => {
    q.run('INSERT INTO tenants VALUES(?,?,1)', T, 'Demo Club (synthetic)');
    [['u_sd', 'Sporting Director (demo)', 'sporting_director'], ['u_an', 'Analyst (demo)', 'analyst'], ['u_s1', 'Scout 1', 'scout'], ['u_s2', 'Scout 2', 'scout'], ['u_hc', 'Head Coach (demo)', 'head_coach'], ['u_ad', 'Admin (demo)', 'admin']]
      .forEach(([id, n, role]) => q.run('INSERT INTO users VALUES(?,?,?,?)', id, T, n, role));
    const comps = [['c_cy1', 'League A (Cyprus-like tier 1)', 1, 0.0], ['c_gr', 'League B', 1, 0.35], ['c_be', 'League C', 1, 0.5], ['c_pt2', 'League D (tier 2)', 2, -0.2], ['c_nl', 'League E', 1, 0.55], ['c_cy2', 'League F (tier 2)', 2, -0.6]];
    comps.forEach(([id, n, t, s]) => q.run('INSERT INTO competitions VALUES(?,?,?,?,?)', id, T, n, t, s));
    const clubs = [];
    comps.forEach(([cid]) => { for (let i = 1; i <= 8; i++) { const id = `${cid}_k${i}`; clubs.push({ id, cid }); q.run('INSERT INTO clubs VALUES(?,?,?,?,?,?)', id, T, `Club ${cid.slice(2).toUpperCase()}${i}`, cid, +(r.normal() * 0.3).toFixed(2), r.int(3, 6)); } });
    const cs = Object.fromEntries(comps.map(c => [c[0], c[3]]));
    // players: 70 CBs, 40 others
    const pids = [];
    for (let i = 1; i <= 110; i++) {
      const cb = i <= 70; const club = r.pick(clubs); const id = 'p_' + String(i).padStart(3, '0');
      const age = r.int(18, 33); const dob = `${2026 - age}-0${r.int(1, 9)}-1${r.int(0, 9)}`;
      const wage = r() < 0.55 ? r.int(4, 40) * 5000 : null;
      q.run('INSERT INTO players VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', id, T, `Player ${String.fromCharCode(65 + (i - 1) % 26)}${Math.ceil(i / 26)}`, dob, cb ? 'CB' : r.pick(['FB', 'CM', 'ST', 'GK']), cb ? r.pick(['ball-playing', 'stopper', 'cover']) : null, r.pick(['L', 'R', 'R']), club.id, `${2027 + r.int(0, 3)}-06-30`, wage, wage ? 'estimate' : 'unknown', r.pick(['available', 'unknown', 'unknown', 'contract-ending']), age < 18 ? 1 : 0);
      pids.push({ id, cb, club, age });
      for (const [s, yrs] of [['2024/25', 1], ['2025/26', 0]]) {
        const mins = r.int(300, 3000), q_ = r.normal();
        q.run('INSERT INTO player_seasons(tenant_id,player_id,season,competition_id,club_id,minutes,m_prog_passes,m_aerials_won,m_def_actions,m_final_third_passes,m_av90,source_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', T, id, s, club.cid, club.id, mins, +(5 + q_ * 1.5).toFixed(2), +(3 + r.normal() * 0.8).toFixed(2), +(9 + r.normal() * 1.4).toFixed(2), +(6 + r.normal() * 1.2).toFixed(2), +(0.55 + q_ * 0.12 + cs[club.cid] * 0.05).toFixed(3), 's_demo_events');
      }
    }
    // synthetic historical CB transfers with outcomes (linear-ish structure + noise, so the forecaster has something to learn)
    const compIds = comps.map(c => c[0]);
    for (let i = 1; i <= 260; i++) {
      const from = r.pick(compIds); let to = r.pick(compIds); const toClub = r.pick(clubs.filter(c => c.cid === to));
      const age = +(19 + r() * 12).toFixed(1), preMin = r.int(600, 3200), depth = r.int(3, 6), pre = +(0.5 + r.normal() * 0.12).toFixed(3);
      const post = pre + (cs[to] - cs[from]) * -0.06 + r.normal() * 0.08;
      const lp = -0.2 + 0.0009 * (preMin - 1500) - 0.18 * (depth - 4) - 0.35 * (cs[to] - cs[from]) - 0.04 * Math.max(0, age - 27) + r.normal() * 0.8;
      const m180 = Math.max(0, Math.round(450 + lp * 380)), m12 = Math.max(0, Math.round(1100 + lp * 900));
      const move = `${2019 + r.int(0, 6)}-0${r.int(1, 9)}-15`;
      q.run('INSERT INTO transfers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', 'x_' + i, T, 'hist_' + i, 'CB', move, from, to, toClub.id, r() < 0.6 ? r.int(1, 40) * 100000 : null, r() < 0.6 ? 'fee' : 'undisclosed', age, preMin, pre, +post.toFixed(3), depth, m180, m12, m180 >= 450 ? 1 : 0, m12 >= 900 ? 1 : 0);
    }
    [['s_demo_events', 'Synthetic event data', 'synthetic', 'n/a (synthetic)', 1, null, 'Generated for the demo. Not real match data.'], ['s_vendor_x', 'Vendor X event feed (placeholder)', 'licensed', 'unknown', 0, '2027-06-30', 'Placeholder: licence terms not yet read. Treated as non-exportable until confirmed.'], ['s_club_video', 'Club video archive (placeholder)', 'club-owned', 'yes', 1, null, 'Placeholder for club-owned footage.']]
      .forEach(s => q.run('INSERT INTO sources VALUES(?,?,?,?,?,?,?,?,?)', s[0], T, s[1], s[2], s[2], s[3], s[4], s[5], s[6]));
    audit.log(T, 'system', 'seed.synthetic', 'tenant', T, { note: 'synthetic demo data loaded' });
  });
}
module.exports = { seed, T };
