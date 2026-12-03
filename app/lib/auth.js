'use strict';
function safeDec(v) { try { return decodeURIComponent(v); } catch { const e = new Error('Bad request encoding'); e.status = 400; throw e; } }
const { q } = require('./db');
const { HttpError } = require('./util');
const PERMS = {
  sporting_director: ['brief.write', 'brief.lock', 'clublist.seal', 'pool.view', 'player.view', 'forecast.view', 'fees.view', 'video.view', 'decision.write', 'decision.view', 'ledger.view', 'rights.view', 'export', 'later.view', 'roleprofile.view', 'roleprofile.write', 'roleprofile.lock', 'opposition.view', 'opposition.write', 'coach.view', 'coach.write', 'alerts.view', 'alerts.ack', 'alerts.manage', 'squad.view', 'squad.edit', 'availability.view', 'availability.edit', 'pitch.view', 'feeds.view', 'decisionroom.view', 'decisionroom.run', 'agents.view', 'agents.decide', 'linkage.view', 'linkage.decide', 'signedreport.view', 'signedreport.write', 'assignments.view', 'assignments.write', 'nominated.view', 'nominated.write', 'minor.view', 'claimrec.view', 'claimrec.write', 'evidenceprofile.view', 'leaguebridge.view', 'decisionpack.view', 'decisionpack.write', 'youthformat.view', 'youthformat.write', 'observation.view', 'observation.write', 'cohortcoverage.view', 'cohortcoverage.write', 'playback.view', 'playback.write', 'sealedplayers.view', 'sealedplayers.write'],
  analyst: ['brief.write', 'clublist.seal', 'pool.view', 'pool.edit', 'player.view', 'forecast.view', 'fees.view', 'video.view', 'video.clip', 'decision.view', 'ledger.view', 'ledger.freeze', 'rights.view', 'export', 'later.view', 'roleprofile.view', 'roleprofile.write', 'opposition.view', 'opposition.write', 'coach.view', 'coach.write', 'alerts.view', 'alerts.ack', 'alerts.manage', 'squad.view', 'squad.edit', 'availability.view', 'pitch.view', 'feeds.view', 'feeds.run', 'decisionroom.view', 'decisionroom.run', 'agents.view', 'agents.run', 'linkage.view', 'linkage.decide', 'signedreport.view', 'signedreport.write', 'assignments.view', 'assignments.write', 'nominated.view', 'nominated.write', 'claimrec.view', 'claimrec.write', 'evidenceprofile.view', 'leaguebridge.view', 'decisionpack.view', 'decisionpack.write', 'youthformat.view', 'youthformat.write', 'observation.view', 'observation.write', 'cohortcoverage.view', 'cohortcoverage.write', 'playback.view', 'playback.write', 'sealedplayers.view', 'sealedplayers.write'],
  scout: ['pool.view', 'player.view', 'video.view', 'video.score', 'video.clip', 'decision.view', 'roleprofile.view', 'alerts.view', 'pitch.view', 'playback.view'],
  head_coach: ['pool.view', 'player.view', 'video.view', 'decision.view', 'later.view', 'roleprofile.view', 'opposition.view', 'alerts.view', 'alerts.ack', 'squad.view', 'availability.view', 'availability.edit', 'pitch.view', 'nominated.view', 'claimrec.view', 'evidenceprofile.view', 'leaguebridge.view', 'decisionpack.view', 'youthformat.view', 'cohortcoverage.view', 'playback.view', 'observation.view', 'sealedplayers.view'],
  admin: ['guide.report', 'rights.view', 'rights.manage', 'users.manage', 'ledger.view', 'export', 'decision.view', 'alerts.view', 'feeds.view', 'feeds.run', 'agents.view', 'agents.run', 'agents.decide', 'linkage.view', 'signedreport.view', 'assignments.view', 'nominated.view', 'claimrec.view', 'evidenceprofile.view', 'leaguebridge.view', 'decisionpack.view', 'youthformat.view', 'cohortcoverage.view', 'playback.view', 'observation.view', 'sealedplayers.view'],
};
function resolveUser(req) {
  const hdr = req.headers['x-pythia-user'] || (/(?:^|;\s*)pythia_user=([^;]+)/.exec(req.headers.cookie || '') || [])[1];
  let u = hdr && q.get('SELECT * FROM users WHERE id=?', safeDec(hdr));
  if (!u) u = q.get("SELECT * FROM users WHERE role='sporting_director' ORDER BY id LIMIT 1");
  if (!u) throw new HttpError(503, 'No users yet');
  return { ...u, perms: PERMS[u.role] || [] };
}
const can = (user, perm) => !perm || user.perms.includes(perm);
function require_(user, perm) { if (!can(user, perm)) throw new HttpError(403, `Role ${user.role} lacks permission ${perm}`); }
// A player flagged minor (players.minor=1) is shown by initials only to roles without 'minor.view'. Unflagged players are unaffected.
const initials = (name) => { const parts = String(name || '').trim().split(/\s+/).filter(Boolean); return parts.length ? parts.map(w => Array.from(w)[0].toUpperCase() + '.').join(' ') : null; };
const isMinor = (p) => !!(p && Number(p.minor) === 1);
const playerName = (user, p) => (!p ? null : isMinor(p) && !can(user, 'minor.view') ? initials(p.name) : p.name);
// Stable-per-process opaque id for roles without player.view: the real id is not returned and cannot be recovered from the alias (random per-process salt).
const ALIAS_SALT = require('node:crypto').randomBytes(16).toString('hex');
const aliasId = (tenant, id) => 'anon_' + require('node:crypto').createHash('sha256').update(ALIAS_SALT + '|' + tenant + '|' + id).digest('hex').slice(0, 10);
module.exports = { initials, isMinor, playerName, aliasId, PERMS, resolveUser, can, require: require_ };
