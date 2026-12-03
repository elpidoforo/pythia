'use strict';
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
require('./lib/schema');
const { router, dispatch } = require('./lib/router');
const { HttpError } = require('./lib/util');
const { q } = require('./lib/db');
for (const f of fs.readdirSync(path.join(__dirname, 'modules')).sort()) if (f.endsWith('.js')) require('./modules/' + f).register(router);
if (!q.get('SELECT 1 AS x FROM tenants LIMIT 1')) require('./seed/synthetic').seed();
try { require('./modules/70_alerts').ensureSeed(); } catch (e) { console.error('startup seed', e.message); }
if (require.main === module) { try { require('./seed/showcase').seedShowcase(); require('./seed/showcase').seedAlerts(); const col = require('./lib/collectors'); for (const d of col.CATALOGUE.datasets) col.ensure(d.key, 't_demo'); } catch (e) { console.error('showcase seed', e.message); } } // tests start from the plain seed
const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const SEC = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
function serveStatic(res, p) {
  let dec; try { dec = decodeURIComponent(p); } catch { dec = '/'; }
  let f = path.normalize(path.join(PUB, dec === '/' ? 'index.html' : dec));
  if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
  const st = fs.createReadStream(f);
  st.on('error', () => { if (!res.headersSent) res.writeHead(500, SEC); res.end(); });
  res.writeHead(200, { ...SEC, 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); st.pipe(res);
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/js/pages.json') { const d = path.join(PUB, 'js', 'pages'); const l = fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.js')).sort() : []; res.writeHead(200, { ...SEC, 'content-type': 'application/json' }); return res.end(JSON.stringify(l)); }
    if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
    if (url.pathname.startsWith('/api/')) {
      if (Number(req.headers['content-length'] || 0) > 1e6) throw new HttpError(413, 'Too large');
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 1e6) throw new HttpError(413, 'Too large'); chunks.push(c); }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {}; if (raw) {
        if (req.method !== 'GET' && !/^application\/json/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Content-Type must be application/json');
        try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON'); }
        if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'JSON body must be an object');
      }
      const out = await dispatch(req, new URL(url.href.replace('/api', '')), body);
      if (out === undefined) throw new HttpError(404, 'Not found');
      res.writeHead(200, { ...SEC, 'content-type': 'application/json' }); return res.end(JSON.stringify(out));
    }
    serveStatic(res, url.pathname);
  } catch (e) {
    const s = e.status || 500; if (s === 500) console.error(e);
    if (res.headersSent) return res.end();
    res.writeHead(s, { ...SEC, 'content-type': 'application/json' }); res.end(JSON.stringify({ error: s === 500 ? 'Internal error' : e.message, ...(e.extra || {}) }));
  }
});
const PORT = process.env.PORT || 3000;
if (require.main === module) server.listen(PORT, () => { console.log('Pythia on :' + PORT); console.warn('WARNING: role switching via x-pythia-user is a DEMO control with no login. Do not expose real data until real authentication is added.'); });
module.exports = { server };
