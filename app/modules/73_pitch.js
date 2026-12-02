'use strict';
// Pitch Stack data endpoint: one record per player row, joined to club, league, latest season minutes, contract end and shortlist stage. Nothing is invented here.
const { q } = require('../lib/db'); const alerts = require('./70_alerts'); const succ = require('./71_succession');
const BANDS = [['unknown', null, null], ['0-899', 0, 899], ['900-1799', 900, 1799], ['1800-2699', 1800, 2699], ['2700+', 2700, 1e9]];
const STAGES = ['long_list', 'shortlist', 'approached', 'negotiating', 'signed', 'rejected'];
const bandOf = (m) => m == null ? 'unknown' : (BANDS.find(b => b[1] != null && m >= b[1] && m <= b[2]) || BANDS[0])[0];
function register(router) {
  router.get('/pitch/data', 'pitch.view', ({ tenant, query }) => {
    alerts.ensureSeed(); const asof = query.asof || new Date().toISOString().slice(0, 10), own = succ.squadClub(tenant);
    const leagues = q.all('SELECT id,name,tier,strength FROM competitions WHERE tenant_id=? ORDER BY strength DESC, id', tenant);
    const clubs = q.all('SELECT id,name,competition_id,strength FROM clubs WHERE tenant_id=? ORDER BY id', tenant);
    const seasons = {}; for (const s of q.all('SELECT player_id,season,minutes FROM player_seasons WHERE tenant_id=? ORDER BY season', tenant)) seasons[s.player_id] = s; // last row per player = latest season
    const stage = {}; for (const f of q.all('SELECT player_id,stage,brief_id FROM funnel WHERE tenant_id=? ORDER BY updated_at, rowid', tenant)) stage[f.player_id] = f;
    const players = q.all('SELECT id,name,dob,position,role,club_id,contract_end FROM players WHERE tenant_id=? ORDER BY id', tenant).map(p => {
      const s = seasons[p.id], months = p.contract_end ? Math.round((Date.parse(p.contract_end) - Date.parse(asof)) / 2629800000 * 10) / 10 : null;
      return { id: p.id, name: p.name, position: p.position, role: p.role, club_id: p.club_id, age: +succ.ageOn(p.dob, asof).toFixed(1), contract_end: p.contract_end || null, months_to_contract_end: months,
        minutes: s ? s.minutes : null, minutes_season: s ? s.season : null, minutes_band: bandOf(s ? s.minutes : null), stage: stage[p.id] ? stage[p.id].stage : null, is_own_squad: p.club_id === own };
    });
    return { is_synthetic: true, asof, own_club_id: own, positions: succ.POSITIONS, stages: STAGES, minutes_bands: BANDS.map(b => b[0]), leagues, clubs, players,
      notes: ['Every mark is one row of the players table. Position on the pitch is the player\'s position zone; the spread inside a zone is a layout choice, not tracking data.', 'Minutes are the latest season total in player_seasons. Unknown means no season row, not zero.', 'Contract heat uses players.contract_end; unknown contract end draws no heat.', 'Club strength is the synthetic clubs.strength value.'] };
  });
}
module.exports = { register };
