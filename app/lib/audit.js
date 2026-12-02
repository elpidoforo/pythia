'use strict';
// Append-only, hash-chained event log per tenant. Verifiable: any edit breaks the chain.
const { q } = require('./db');
const { sha256, now } = require('./util');
function log(tenantId, actor, action, entity, entityId, payload) {
  const prev = q.get('SELECT hash FROM audit WHERE tenant_id=? ORDER BY seq DESC LIMIT 1', tenantId);
  const prev_hash = prev ? prev.hash : 'GENESIS';
  const ts = now(); const body = JSON.stringify(payload ?? null);
  const hash = sha256([prev_hash, ts, tenantId, actor, action, entity || '', entityId || '', body].join('|'));
  q.run('INSERT INTO audit(ts,tenant_id,actor,action,entity,entity_id,payload,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?,?)', ts, tenantId, actor, action, entity || null, entityId || null, body, prev_hash, hash);
  return hash;
}
const vcache = new Map();
function verifyCached(tenantId) {
  const top = q.get('SELECT MAX(seq) AS m, COUNT(*) AS n FROM audit WHERE tenant_id=?', tenantId) || {};
  const key = top.m + ':' + top.n, hit = vcache.get(tenantId);
  if (hit && hit.key === key) return hit.res;
  const res = verify(tenantId); vcache.set(tenantId, { key, res }); return res;
}
function verify(tenantId) {
  let prev = 'GENESIS';
  for (const r of q.all('SELECT * FROM audit WHERE tenant_id=? ORDER BY seq', tenantId)) {
    const h = sha256([prev, r.ts, r.tenant_id, r.actor, r.action, r.entity || '', r.entity_id || '', r.payload].join('|'));
    if (r.prev_hash !== prev || r.hash !== h) return { ok: false, brokenAt: r.seq };
    prev = r.hash;
  }
  return { ok: true };
}
module.exports = { log, verify, verifyCached };
