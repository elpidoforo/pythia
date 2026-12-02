'use strict';
// Pythia Guide (scripted, role-based, simulated) and Pythia Chat (simulated retrieval over platform data; labelled).
const { q } = require('../lib/db');
const MISSION = 'Pythia helps a football club make recruitment decisions it can check later: a locked brief, independent scouting, honest forecasts that abstain when evidence is thin, and a ledger that scores them against a baseline.';
const MISSIONS = {
  sporting_director: [['Lock your first brief', '/#/brief'], ['Seal the club list', '/#/brief'], ['Review arbitration cases', '/#/scouting'], ['Record a decision with a reason', '/#/decisions']],
  analyst: [['Check data coverage', '/#/sources'], ['Run a destination forecast', '/#/forecast'], ['Freeze a forecast in the ledger', '/#/ledger']],
  scout: [['Score a player before seeing the model', '/#/scouting'], ['Flag a concern with an evidence label', '/#/scouting']],
  head_coach: [['Review the shortlist', '/#/vortex']], admin: [['Check source licences', '/#/sources'], ['Verify the audit chain', '/#/ledger']],
};
function register(router) {
  router.get('/guide', null, ({ user }) => ({ is_simulated: true, mission: MISSION, role: user.role, missions: (MISSIONS[user.role] || []).map(([title, href]) => ({ title, href })), note: 'Scripted guide. No live AI model is connected yet.' }));
  router.post('/chat', null, ({ tenant, body }) => {
    const text = String(body.message || '').toLowerCase(); let a;
    if (/brief|lock/.test(text)) { const n = q.get('SELECT COUNT(*) AS n FROM briefs WHERE tenant_id=?', tenant).n; a = `You have ${n} brief(s). A brief can only be locked once success target, budget and max age are set.`; }
    else if (/forecast|predict/.test(text)) a = 'Forecasts abstain unless there are 30+ matured outcomes into the destination competition and 3+ destination clubs. Ranges are labelled preliminary while the calibration set is small.';
    else if (/source|licen|export/.test(text)) { const r = q.all('SELECT name,export_allowed FROM sources WHERE tenant_id=?', tenant); a = 'Sources: ' + r.map(s => `${s.name} (${s.export_allowed ? 'exportable' : 'not exportable'})`).join('; '); }
    else a = 'I can answer about briefs, forecasts, sources and the ledger from this demo workspace. All data here is synthetic.';
    return { is_simulated: true, answer: a, note: 'Simulated assistant: keyword retrieval over this workspace, not a language model.' };
  });
}
module.exports = { register };
