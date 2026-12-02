'use strict';
// P7: route lifecycle under delayed responses. Zero-dependency harness: the real server on an ephemeral port, the real public/js/app.js and pages run in a
// node:vm context against a tiny fake DOM (ids, classes, innerHTML, values, handlers). fetch is the real fetch, but a response can be HELD and released by the
// test, so an old page's late response is deterministic. It checks that heading, URL and nav agree, that no exception is thrown, that a user edit made after a
// request started survives, and that a loading page shows neither confirmed zeros nor an audit verdict. It is not a browser: layout, real timers and
// requestAnimationFrame are not exercised.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const vm = require('node:vm');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-lc-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server');
const PUB = path.join(__dirname, '..', 'public', 'js');
let base;
test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}`; r(); })));
test.after(() => server.close());
const api = async (p, body, user = 'u_sd') => { const r = await fetch(base + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };

/* ---------- fake DOM ---------- */
const attrsOf = (s) => { const o = {}; for (const m of s.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) o[m[1]] = m[2] === undefined ? '' : m[2]; return o; };
function makeDom() {
  let html = '', gen = 0; const cache = new Map(), children = new Set();
  const tags = () => [...html.matchAll(/<(\w+)((?:\s[^>]*?)?)>/g)].map(m => ({ tag: m[1], attrs: attrsOf(m[2] || ''), at: m.index, end: m.index + m[0].length }));
  class El {
    constructor(tag, attrs, at, root) { this.tagName = tag.toUpperCase(); this.attrs = attrs; this.at = at; this._gen = gen; this.root = !!root; this.style = {}; this.dataset = {}; this.listeners = {}; this._html = ''; this.hidden = false; this.disabled = false;
      for (const k of Object.keys(attrs)) if (k.startsWith('data-')) this.dataset[k.slice(5)] = attrs[k];
      this.classList = { toggle() {}, add() {}, remove() {}, contains: (c) => (attrs.class || '').split(/\s+/).includes(c) };
      this.id = attrs.id || ''; if (!root && this.tagName !== 'SELECT' && this.tagName !== 'TEXTAREA') this._value = attrs.value ?? ''; if (this.tagName === 'TEXTAREA') this._value = '';
      if (this.tagName === 'SELECT') { const after = html.slice(at), end = after.indexOf('</select>'), opts = [...after.slice(0, end).matchAll(/<option([^>]*)>/g)].map(m => attrsOf(m[1])); const sel = opts.find(o => 'selected' in o) || opts[0]; this._value = sel ? (sel.value ?? '') : ''; this.opts = opts.map(o => o.value ?? ''); } }
    get value() { return this._value; } set value(v) { this._value = String(v); }
    get innerHTML() { return this.root ? html : this._html; }
    set innerHTML(v) { if (this.root) { html = String(v); gen++; cache.clear(); children.clear(); } else { this._html = String(v); children.add(this); } }
    get textContent() { return this._text ?? ''; } set textContent(v) { this._text = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; } setAttribute(k, v) { this.attrs[k] = String(v); } removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
    dispatch(t) { const ev = { type: t, target: this }; if (typeof this['on' + t] === 'function') this['on' + t](ev); for (const f of this.listeners[t] || []) f(ev); }
    focus() {} blur() {} querySelector(s) { return doc.querySelector(s); } querySelectorAll(s) { return doc.querySelectorAll(s); }
    getContext() { const px = new Proxy(function () {}, { get: () => (() => px), set: () => true }); return px; } getBoundingClientRect() { return { left: 0, top: 0 }; }
    get isConnected() { return this.root || this._gen === gen; }
    get options() { return (this.opts || []).map(v => ({ value: v })); } get selectedOptions() { return []; } get clientWidth() { return 400; } get clientHeight() { return 300; }
  }
  const root = new El('div', { id: 'app' }, 0, true);
  const doc = {
    cookie: '', documentElement: {}, head: { appendChild() {} }, body: { appendChild() {} }, getElementById(i) { return doc.querySelector('#' + i); }, activeElement: null,
    addEventListener() {}, createElement: (t) => { const e = new El(t, {}, -1); e._gen = -1; return e; },
    contains: (el) => !!el && el.isConnected,
    querySelector(s) {
      if (s === '#app') return root;
      let m = /^#([\w-]+)$/.exec(s);
      if (m) { const k = 'id:' + m[1]; if (cache.has(k)) return cache.get(k); const t = tags().find(x => x.attrs.id === m[1]); if (!t) return null; const e = new El(t.tag, t.attrs, t.end, false); cache.set(k, e); return e; }
      return null;
    },
    querySelectorAll(s) {
      let m = /^\.([\w-]+)$/.exec(s);
      if (m) return tags().filter(t => (t.attrs.class || '').split(/\s+/).includes(m[1])).map(t => { const k = 'c:' + t.at; if (!cache.has(k)) cache.set(k, new El(t.tag, t.attrs, t.end, false)); return cache.get(k); });
      if (/^(\w+\[id\],?)+$/.test(s)) { const names = s.split(',').map(x => x.replace('[id]', '')); return tags().filter(t => names.includes(t.tag) && t.attrs.id).map(t => doc.querySelector('#' + t.attrs.id)).filter(Boolean); }
      return [];
    }
  };
  return { doc, text: () => html + [...children].filter(c => c.isConnected).map(c => c._html).join(''), html: () => html };
}

/* ---------- app harness ---------- */
async function boot(user = 'u_sd') {
  const dom = makeDom(), store = { pythia_welcome_seen: '1' }, errors = [], holds = [], listeners = {};
  const loc = { hash: '#/home' };
  const sb = {
    document: dom.doc, location: loc, console: { log() {}, warn() {}, error: (...a) => errors.push(a.join(' ')) },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    matchMedia: () => ({ matches: false }), Event: class { constructor(t) { this.type = t; } }, history: { replaceState() {}, pushState() {} }, devicePixelRatio: 1, innerWidth: 1200, innerHeight: 800, requestAnimationFrame: () => 1, performance: { now: () => 0 }, setTimeout, clearTimeout,
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, Promise, URLSearchParams, JSON, Math, Number, Object, Array, String, Set, Map, Date, Error, Proxy, Intl, isFinite
  };
  sb.window = sb; dom.doc.cookie = 'pythia_user=' + user;
  let inflight = 0;
  sb.fetch = async (url, opts = {}) => {
    if (url === '/js/pages.json') return { json: async () => fs.readdirSync(path.join(PUB, 'pages')).filter(f => f.endsWith('.js') && f !== '_reactor.js').sort() };
    const p = String(url).replace(/^\/api/, ''); const h = holds.find(x => !x.used && x.match(p));
    inflight++;
    try {
      const r = await fetch(base + url, opts); await r.clone().arrayBuffer();
      if (h) { h.used = true; h.arrived(p); inflight--; await h.gate; inflight++; }
      return r;
    } finally { inflight--; }
  };
  dom.doc.createElement = ((orig) => (t) => { const e = orig(t); if (t === 'script') Object.defineProperty(e, 'src', { set(v) { this._src = v; } }); return e; })(dom.doc.createElement);
  dom.doc.body.appendChild = (el) => { if (el._src && el._src.startsWith('/js/pages/')) { try { vm.runInContext(fs.readFileSync(path.join(PUB, el._src.slice(4)), 'utf8'), ctx, { filename: el._src }); } catch (e) { errors.push('page script ' + el._src + ': ' + e.message); } setImmediate(() => el.onload && el.onload()); } };
  const ctx = vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(PUB, 'fmt.js'), 'utf8'), ctx, { filename: 'fmt.js' }); // index.html loads fmt.js before app.js (R3-09)
  vm.runInContext(fs.readFileSync(path.join(PUB, 'app.js'), 'utf8'), ctx, { filename: 'app.js' });
  const app = {
    dom, errors, store, loc, PY: () => sb.PY,
    // Hold the response to the next request whose api path matches; resolves {arrived, release}.
    hold(match) { let release, arrived; const gate = new Promise(r => { release = r; }), seen = new Promise(r => { arrived = r; }); holds.push({ match: typeof match === 'function' ? match : (p) => p === match, gate, arrived, used: false }); return { release, seen }; },
    async settle() { let quiet = 0; for (let i = 0; i < 600 && quiet < 8; i++) { await new Promise(r => setTimeout(r, 5)); quiet = inflight ? 0 : quiet + 1; } },
    go(hash) { loc.hash = hash; (listeners.hashchange || []).forEach(f => f()); },
    $: (s) => dom.doc.querySelector(s),
    h1: () => (/<h1>(.*?)<\/h1>/.exec(dom.html()) || [])[1] || '',
    navOn: () => (/class="nav on" href="#\/([\w-]+)"/.exec(dom.html()) || [])[1] || '',
    change(sel, v) { const el = dom.doc.querySelector(sel); assert.ok(el, 'no element ' + sel); el.value = v; el.dispatch('change'); }
  };
  await app.settle(); // initial render of #/home with pages loaded
  return app;
}
const unhandled = []; process.on('unhandledRejection', (e) => unhandled.push(String(e && e.message || e)));

/* ---------- case 1: Data Feeds -> Brief Builder ---------- */
test('P7-1a: a feeds load answered after navigating to Brief Builder does not replace the brief page', { timeout: 15000 }, async () => {
  const a = await boot(); a.go('#/forecast'); await a.settle();
  const hold = a.hold('/feeds'); a.go('#/feeds'); await hold.seen;           // the Data Feeds request is in flight and unanswered
  a.go('#/brief'); await a.settle();                                          // the user has moved on and Brief Builder is shown
  assert.strictEqual(a.h1(), 'Brief Builder'); assert.strictEqual(a.navOn(), 'brief');
  hold.release(); await a.settle();                                           // the old Data Feeds response arrives late
  assert.strictEqual(a.loc.hash, '#/brief'); assert.strictEqual(a.h1(), 'Brief Builder', 'heading must still match the URL');
  assert.strictEqual(a.navOn(), 'brief'); assert.ok(a.$('#nb'), 'Brief Builder actions must still exist');
  assert.deepStrictEqual(a.errors, []);
});
test('P7-1b: Data Feeds second-stage loads (open fixtures) answered after navigation leave no null-innerHTML error on #/brief', { timeout: 15000 }, async () => {
  const a = await boot(); a.go('#/feeds'); const hold = a.hold('/open/fixtures?limit=15'); await a.settle(); await hold.seen;
  assert.strictEqual(a.h1(), 'Data Feeds');
  a.go('#/brief'); await a.settle(); assert.strictEqual(a.h1(), 'Brief Builder');
  hold.release(); await a.settle();
  const shown = a.dom.text();
  assert.ok(!/Cannot set properties of null/.test(shown), 'error text must not be shown on the brief route: ' + (/Cannot[^<]*/.exec(shown) || [])[0]);
  assert.strictEqual(a.h1(), 'Brief Builder'); assert.strictEqual(a.navOn(), 'brief'); assert.ok(a.$('#nb'));
  assert.deepStrictEqual(a.errors, []); assert.deepStrictEqual(unhandled, []);
});

/* ---------- case 2: Forecast, brief change then Loan ---------- */
test('P7-2: choosing Loan while a brief change is still loading is kept when the brief response arrives', { timeout: 15000 }, async () => {
  const b = (await api('/briefs', { title: 'Planted purchase brief', role: 'CB' })).body;
  await api(`/briefs/${b.id}/edit`, { spec: { success_target: 'B', budget_eur: 500000, age_max: 30, deal_type: 'purchase', contract_years: 3 } });
  assert.strictEqual((await api(`/briefs/${b.id}/lock`, {})).status, 200);
  const a = await boot(); a.go('#/forecast'); await a.settle();
  assert.ok(a.$('#fb') && a.$('#dtp'));
  const hold = a.hold('/briefs'); a.change('#fb', b.id); await hold.seen;     // the user selected the purchase-default brief; its data is loading
  a.change('#dtp', 'loan');                                                    // and chose Loan straight away
  assert.strictEqual(a.$('#dtp').value, 'loan');
  hold.release(); await a.settle();
  assert.strictEqual(a.$('#fb').value, b.id, 'the brief selection must apply');
  assert.strictEqual(a.$('#dtp').value, 'loan', 'the Loan choice made after the request started must not revert to Purchase');
  const dl = a.dom.doc.querySelectorAll('.dl'), dp = a.dom.doc.querySelectorAll('.dp');
  assert.ok(dl.length && dl.every(x => x.style.display === ''), 'loan controls stay visible'); assert.ok(dp.every(x => x.style.display === 'none'), 'purchase controls stay hidden');
  assert.deepStrictEqual(a.errors, []);
});
test('P7-2b: without a user edit the brief default still fills the deal type', { timeout: 15000 }, async () => {
  const a = await boot(); a.go('#/forecast'); await a.settle();
  const brief = (await api('/briefs')).body.find(x => x.title === 'Planted purchase brief');
  const hold = a.hold('/briefs'); a.change('#fb', brief.id); await hold.seen; hold.release(); await a.settle();
  assert.strictEqual(a.$('#dtp').value, 'purchase');
});

/* ---------- case 3: Home while loading ---------- */
test('P7-3a: Home while its data is loading shows a loading state, not zeros and not an audit verdict', { timeout: 15000 }, async () => {
  const a = await boot(); a.go('#/forecast'); await a.settle();
  const hold = a.hold('/audit'); a.go('#/home'); await hold.seen;
  const shown = a.dom.text();
  assert.strictEqual(a.navOn(), 'home', 'nav must agree with the URL while loading'); assert.ok(/Loading/.test(shown), 'a loading label is shown');
  assert.ok(!/Intact|Broken/.test(shown), 'no audit status while loading'); assert.ok(!/<b[^>]*>0<\/b>/.test(shown), 'no confirmed zero while loading');
  assert.ok(!/Destination forecast/.test(shown), 'the previous page is not left on screen');
  hold.release(); await a.settle();
  assert.ok(/Intact/.test(a.dom.text()), 'the verified status appears after the data arrives');
});
test('P7-3b: Home counts are written as their real values in the markup, not as 0 awaiting an animation', { timeout: 15000 }, async () => {
  const a = await boot(); a.go('#/forecast'); await a.settle(); a.go('#/home'); await a.settle();
  const tiles = [...a.dom.html().matchAll(/<b class="cu"[^>]*data-to="(\d+)"[^>]*>([^<]*)<\/b>/g)];
  assert.ok(tiles.length >= 4, 'count tiles present');
  for (const [, to, shown] of tiles) assert.strictEqual(shown.replace(/,/g, ''), to, 'tile text equals its data value before any animation runs');
  assert.ok(tiles.some(([, to]) => Number(to) > 0));
});
test('P7-3c: the loading state has English and Greek text', () => {
  const src = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');
  assert.ok(/loading: 'Loading…'/.test(src) && /loading: 'Φόρτωση…'/.test(src) && /k_pending: 'Not read yet'/.test(src) && /k_pending: 'Δεν έχει διαβαστεί ακόμη'/.test(src));
});
