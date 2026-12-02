'use strict';
const { q } = require('./db');
const { HttpError } = require('./util');
const PERMS = {
  sporting_director: ['brief.write', 'brief.lock', 'clublist.seal', 'pool.view', 'player.view', 'forecast.view', 'fees.view', 'video.view', 'decision.write', 'decision.view', 'ledger.view', 'rights.view', 'export', 'later.view'],
  analyst: ['brief.write', 'clublist.seal', 'pool.view', 'pool.edit', 'player.view', 'forecast.view', 'fees.view', 'video.view', 'video.clip', 'decision.view', 'ledger.view', 'ledger.freeze', 'rights.view', 'export', 'later.view'],
  scout: ['pool.view', 'player.view', 'video.view', 'video.score', 'video.clip', 'decision.view'],
  head_coach: ['pool.view', 'player.view', 'video.view', 'decision.view', 'later.view'],
  admin: ['rights.view', 'rights.manage', 'users.manage', 'ledger.view', 'export', 'decision.view'],
};
function resolveUser(req) {
  const hdr = req.headers['x-pythia-user'] || (/(?:^|;\s*)pythia_user=([^;]+)/.exec(req.headers.cookie || '') || [])[1];
  let u = hdr && q.get('SELECT * FROM users WHERE id=?', decodeURIComponent(hdr));
  if (!u) u = q.get("SELECT * FROM users WHERE role='sporting_director' ORDER BY id LIMIT 1");
  if (!u) throw new HttpError(503, 'No users yet');
  return { ...u, perms: PERMS[u.role] || [] };
}
const can = (user, perm) => !perm || user.perms.includes(perm);
function require_(user, perm) { if (!can(user, perm)) throw new HttpError(403, `Role ${user.role} lacks permission ${perm}`); }
module.exports = { PERMS, resolveUser, can, require: require_ };
