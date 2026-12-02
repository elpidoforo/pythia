'use strict';
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
require('./lib/schema');
const { router, dispatch } = require('./lib/router');
const { HttpError } = require('./lib/util');
const { q } = require('./lib/db');
for (const f of fs.readdirSync(path.join(__dirname, 'modules')).sort()) if (f.endsWith('.js')) require('./modules/' + f).register(router);
if (!q.get('SELECT 1 AS x FROM tenants LIMIT 1')) require('./seed/synthetic').seed();
const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
function serveStatic(res, p) {
  let f = path.normalize(path.join(PUB, p === '/' ? 'index.html' : p));
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/js/pages.json') { const d = path.join(PUB, 'js', 'pages'); const l = fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.js')).sort() : []; res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(l)); }
    if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
    if (url.pathname.startsWith('/api/')) {
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 1e6) throw new HttpError(413, 'Too large'); }
      let body = {}; if (raw) { try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON'); } }
      const out = await dispatch(req, new URL(url.href.replace('/api', '')), body);
      if (out === undefined) throw new HttpError(404, 'Not found');
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(out));
    }
    serveStatic(res, url.pathname);
  } catch (e) {
    const s = e.status || 500; if (s === 500) console.error(e);
    res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: e.message, ...(e.extra || {}) }));
  }
});
const PORT = process.env.PORT || 3000;
if (require.main === module) server.listen(PORT, () => console.log('Pythia on :' + PORT));
module.exports = { server };
