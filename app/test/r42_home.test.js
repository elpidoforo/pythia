'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const R = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = R('public/js/app.js'), fx = R('public/js/tilefx.js'), css = R('public/css/home.css'), html = R('public/index.html'), pkg = R('package.json');

function registered() {
  const keys = new Set();
  for (const m of R('public/js/app.js').matchAll(/\['([a-z]+)', '[^']+', \d+, '[A-Za-z]+'\]/g)) keys.add(m[1]);
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public/js/pages'))) for (const m of R('public/js/pages/' + f).matchAll(/PY\.register\('([a-z]+)'/g)) keys.add(m[1]);
  return keys;
}
test('Home windows: eight, every key is a real route, no key twice', () => {
  const block = app.slice(app.indexOf('const HOME_WINS'), app.indexOf('const HOME_COL'));
  const wins = [...block.matchAll(/keys: \[([^\]]*)\]/g)].map((m) => [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]));
  assert.strictEqual(wins.length, 8);
  const reg = registered(), seen = new Set();
  for (const k of wins.flat()) { assert.ok(reg.has(k), 'unknown route ' + k); assert.ok(!seen.has(k), 'duplicate ' + k); seen.add(k); }
});
test('Home: both languages for every window and no guillemets', () => {
  const block = app.slice(app.indexOf('const HOME_WINS'), app.indexOf('const HOME_COL'));
  assert.strictEqual((block.match(/ en: \[/g) || []).length, 8);
  assert.strictEqual((block.match(/ el: \[/g) || []).length, 8);
  for (const s of [app.slice(app.indexOf('pages.home'), app.indexOf('pages.brief')), css, fx]) assert.ok(!/[«»]/.test(s));
});
test('Home: honest labels and real numbers only', () => {
  const home = app.slice(app.indexOf('pages.home'), app.indexOf('pages.brief'));
  assert.match(home, /s_' \+ s/); // status label from the tool blurb
  assert.match(home, /Decorative animation/); assert.match(home, /Διακοσμητική κίνηση/);
  assert.match(home, /safe\('\/agents'\)/); assert.match(home, /homeAgo\(lastRun\)/);
  assert.ok(!/Math\.random/.test(home) && !/Math\.random/.test(fx.slice(fx.indexOf('function hero'))));
});
test('Home: stylesheet linked, tiles decorated, platform-map rule kept', () => {
  assert.match(html, /css\/home\.css/);
  assert.match(fx, /\.hm-tile\[href\^="#\/"\]/);
  assert.match(R('public/css/tilefx.css'), /\.fboxes \.fbox\{animation:tfxin/);
  assert.match(css, /prefers-reduced-motion/); assert.match(css, /max-width:860px/);
  assert.match(fx, /prefers-reduced-motion/);
});
test('Home test is part of npm test', () => assert.ok(pkg.includes('test/r42_home.test.js')));
