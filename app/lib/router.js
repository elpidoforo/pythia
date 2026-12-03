'use strict';
function safeDec(v) { try { return decodeURIComponent(v); } catch { const e = new Error('Bad request encoding'); e.status = 400; throw e; } }
const { HttpError } = require('./util');
const auth = require('./auth');
const routes = [];
function add(method, pattern, perm, handler) {
  const keys = []; const re = new RegExp('^' + pattern.replace(/:([a-z_]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, perm, handler });
}
const router = { get: (p, perm, h) => add('GET', p, perm, h), post: (p, perm, h) => add('POST', p, perm, h), del: (p, perm, h) => add('DELETE', p, perm, h) };
async function dispatch(req, url, body) {
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.re.exec(url.pathname); if (!m) continue;
    const user = auth.resolveUser(req); auth.require(user, r.perm);
    const params = {}; r.keys.forEach((k, i) => params[k] = safeDec(m[i + 1]));
    return r.handler({ user, tenant: user.tenant_id, params, query: Object.fromEntries(url.searchParams), body, headers: req.headers });
  }
  return undefined;
}
module.exports = { router, dispatch };
