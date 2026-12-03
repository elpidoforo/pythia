'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('Round 4.2 tile effects: every registered tool has a picture, decorative only, reduced-motion safe, wired into index.html', () => {
  const js = read('public/js/tilefx.js'), css = read('public/css/tilefx.css'), html = read('public/index.html');
  assert.match(html, /css\/tilefx\.css/); assert.match(html, /js\/tilefx\.js/);
  const mapSrc = /const MAP = \{([^}]*)\}/.exec(js)[1]; const mapped = new Set([...mapSrc.matchAll(/(\w+):\s*'/g)].map((m) => m[1]));
  const keys = new Set(); for (const f of fs.readdirSync(path.join(__dirname, '..', 'public/js/pages'))) { const s = read('public/js/pages/' + f); for (const m of s.matchAll(/PY\.register\('(\w+)'/g)) keys.add(m[1]); }
  for (const k of ['brief', 'forecast', 'decisions', 'vortex', 'sources', 'ledger', 'chat']) keys.add(k);
  const missing = [...keys].filter((k) => !mapped.has(k) && !['home'].includes(k));
  assert.ok(missing.length <= 3, 'many tools have no tile picture: ' + missing.join(',')); assert.match(js, /MAP\[k\] \|\| 'rows'/, 'unmapped tools fall back to a generic picture');
  const motifs = new Set([...mapSrc.matchAll(/:\s*'(\w+)'/g)].map((m) => m[1])); for (const m of motifs) assert.match(js, new RegExp('\\n    ' + m + ': S\\('), 'motif ' + m + ' defined');
  assert.match(js, /aria-hidden/); assert.doesNotMatch(js + css, /[«»]/);
  assert.doesNotMatch(js, /<text|\d+%|€|\bscore\s*[:=]\s*\d/, 'pictures carry no figures or claims');
  assert.match(css, /prefers-reduced-motion:reduce/); assert.match(css, /animation:none!important/);
  assert.match(css, /\.fboxes \.fbox\{animation:tfxin/); assert.match(css, /max-width:760px/);
  assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|eval\(/);
});
