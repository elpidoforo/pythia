'use strict';
// Round 4.2 worker B: the Explain this bar. Every page has a bilingual guide with honest status, selectors that exist in the page source, no guillemets.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-r42x-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server');
let port; test.before(async () => { await new Promise(r => server.listen(0, () => { port = server.address().port; r(); })); }); test.after(() => { server.close(); });
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('public/js/app.js'), pagesDir = path.join(__dirname, '..', 'public', 'js', 'pages');
const pageSrc = fs.readdirSync(pagesDir).filter(f => f.endsWith('.js')).map(f => read('public/js/pages/' + f));
const allSrc = [app, ...pageSrc].join('\n');
const keys = new Set([...app.matchAll(/\['([a-z]+)', '[^']+', \d+, '[A-Za-z]+'\]/g)].map(m => m[1])); for (const s of pageSrc) for (const m of s.matchAll(/PY\.register\('([a-z]+)'/g)) keys.add(m[1]);
const blurbS = Object.fromEntries([...app.matchAll(/^  ([a-z]+): \{ s: '(built|data|script|unknown)'/gm)].map(m => [m[1], m[2]]));
const G = JSON.parse(read('public/data/guides.json')).pages;
const GENERIC = new Set(['.card', 'table', '.top', '.kpi', '.kpis', '.hero', '#page']);
const ok = (o) => o && typeof o.en === 'string' && o.en.trim() && typeof o.el === 'string' && o.el.trim();

test('every page key (BASE and registered) has a guide with English and Greek in every field and no empty strings', () => {
  assert.ok(keys.size >= 40, 'found the page keys: ' + keys.size);
  for (const k of keys) {
    const g = G[k]; assert.ok(g, 'guide for ' + k);
    for (const f of ['title', 'what', 'source', 'caveat']) assert.ok(ok(g[f]), `${k}.${f} has en and el`);
    assert.ok(Array.isArray(g.clicks) && g.clicks.length >= 3 && g.clicks.length <= 5, k + ' has 3 to 5 click steps');
    for (const c of g.clicks) { assert.ok(typeof c.sel === 'string' && c.sel.trim(), k + ' step sel'); assert.ok(ok(c), k + ' step en/el'); }
    assert.ok(Array.isArray(g.faq) && g.faq.length >= 2 && g.faq.length <= 4, k + ' has 2 to 4 questions');
    for (const f of g.faq) { assert.ok(ok(f.q) && ok(f.a), k + ' faq en/el'); }
  }
  for (const k of Object.keys(G)) assert.ok(keys.has(k), 'no guide for an unknown page ' + k);
});

test('status label matches the evidence label in app.js (built, data, script or unknown) and Greek differs from English', () => {
  for (const k of keys) { assert.strictEqual(G[k].status, blurbS[k] || 'unknown', k); for (const f of ['what', 'source', 'caveat']) assert.notStrictEqual(G[k][f].el, G[k][f].en, k + '.' + f + ' is translated'); assert.match(G[k].what.el, /[Ͱ-Ͽ]/, k + ' Greek text'); }
});

test('every click selector is generic or an id that exists in the page source; no guillemets anywhere in the new files', () => {
  for (const k of keys) for (const c of G[k].clicks) {
    if (GENERIC.has(c.sel)) continue;
    const m = /^#([A-Za-z0-9_-]+)$/.exec(c.sel); assert.ok(m, `${k}: unsupported selector ${c.sel}`);
    assert.ok(new RegExp(`id=["']${m[1]}["']`).test(allSrc) || allSrc.includes(`id="${m[1]}`) || allSrc.includes(`'${m[1]}'`), `${k}: id ${m[1]} not found in the page source`);
  }
  for (const f of ['public/data/guides.json', 'public/js/explain.js', 'public/css/explain.css', 'test/r42_explain.test.js']) assert.doesNotMatch(read(f), /[\u00ab\u00bb]/, f);
});

test('guide data is served, the bar is wired in index.html, collapses accessibly, remembers per page, never prints and respects reduced motion', async () => {
  const r = await fetch(`http://localhost:${port}/data/guides.json`); assert.strictEqual(r.status, 200); assert.match(r.headers.get('content-type'), /json/);
  const served = await r.json(); assert.strictEqual(Object.keys(served.pages).length, Object.keys(G).length);
  const html = read('public/index.html'); assert.match(html, /\/css\/explain\.css/); assert.match(html, /\/js\/explain\.js/);
  assert.ok(html.indexOf('/js/explain.js') > html.indexOf('/js/motion.js') && html.indexOf('/js/explain.js') < html.indexOf('/js/app.js'), 'loads after motion.js and before app.js');
  const js = read('public/js/explain.js'), css = read('public/css/explain.css');
  assert.match(js, /aria-expanded/); assert.match(js, /aria-controls/); assert.match(js, /inert/); assert.match(js, /try \{ return localStorage/); assert.match(js, /PYG_ASK/); assert.match(js, /not a language model|Δεν είναι γλωσσικό μοντέλο/);
  assert.match(js, /PYM|P\.after/); assert.match(css, /@media print\{\.pyx\{display:none!important\}\}/); assert.match(css, /prefers-reduced-motion/); assert.match(css, /max-width:760px/);
  assert.match(read('public/js/pages/decisionpack.js'), /\.rolebox,\.pyx\{display:none!important\}/, 'hidden when the pack prints');
});

test('the local answer logic picks the guide answer by keywords (EN and EL) and never invents one', () => {
  const vm = require('node:vm'); const el = { classList: { add() { }, remove() { } }, offsetWidth: 0 };
  const ctx = { window: {}, document: { documentElement: { lang: 'en' }, querySelector: () => null, addEventListener() { } }, location: { hash: '#/brief' }, localStorage: { getItem: () => null, setItem() { } }, fetch: async () => ({ ok: true, json: async () => ({ pages: G }) }), matchMedia: () => ({ matches: false }), setTimeout, console };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read('public/js/explain.js'), ctx);
  return (async () => {
    await new Promise(r => setTimeout(r, 30));
    let out = await ctx.PYX.ask('Why can I not seal the club list?'); assert.strictEqual(out.via, 'local'); assert.match(out.text, /locked brief/);
    ctx.document.documentElement.lang = 'el'; out = await ctx.PYX.ask('κλειδωμένο brief σφράγιση λίστας ομάδων'); assert.strictEqual(out.via, 'local'); assert.match(out.text, /[Ͱ-Ͽ]/);
    out = await ctx.PYX.ask('xyzzy plugh'); assert.strictEqual(out.via, 'none'); assert.strictEqual(out.text, '');
    ctx.PYG_ASK = async (q, c) => 'robot says ' + c.route; ctx.document.documentElement.lang = 'en'; out = await ctx.PYX.ask('anything'); assert.strictEqual(out.text, 'robot says brief'); assert.strictEqual(out.via, 'guide');
    ctx.PYG_ASK = async () => { throw new Error('down'); }; out = await ctx.PYX.ask('Why can I not seal the club list?'); assert.strictEqual(out.via, 'local', 'falls back when the robot fails');
  })();
});
