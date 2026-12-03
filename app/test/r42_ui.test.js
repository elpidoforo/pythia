'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('Round 4.2 UI layer: wired in, native control stays the source of truth, no values invented', () => {
  const js = read('public/js/ui.js'), css = read('public/css/ui.css'), html = read('public/index.html');
  assert.match(html, /css\/ui\.css/); assert.match(html, /js\/ui\.js/);
  assert.ok(html.indexOf('js/ui.js') < html.indexOf('js/app.js'), 'loaded before the app');
  assert.match(js, /fire\(sel, \['input', 'change'\]\)/, 'select choice fires input and change');
  assert.match(js, /fire\(real, \['change'\]\)/, 'number change fires change');
  assert.match(js, /\.id\s*=\s*ul\.id|ul\.id = /, 'popover list has its own id');
  assert.doesNotMatch(js, /inner\.id|sl\.id|btn\.id|seg\.id/, 'widget inner controls carry no ids (formFields reads input[id])');
  assert.match(js, /d < 0\) return false/, 'a blank number does not start from "-"');
  assert.doesNotMatch(js, /put\(['"]?\d|\.value\s*=\s*['"]?\d/, 'no default numbers are written');
  assert.match(js, /data-ui="off"/); assert.match(js, /#pyg/);
  assert.match(js, /role', 'radiogroup'/); assert.match(js, /aria-activedescendant/); assert.match(js, /ArrowDown/);
  assert.doesNotMatch(js + css, /[«»]/); assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|eval\(|innerHTML/);
  assert.match(css, /\.ui-native\{/); assert.match(css, /prefers-reduced-motion:reduce/); assert.match(css, /\.pk-seg button\.on/); assert.match(css, /\.pk-pop/);
});
test('Round 4.2 UI layer: labels are bilingual', () => {
  const js = read('public/js/ui.js'); const en = /en: \{([^}]*)\}/.exec(js)[1], el = /el: \{([^}]*)\}/.exec(js)[1];
  const keys = (s) => [...s.matchAll(/(\w+):\s*'/g)].map((m) => m[1]).sort().join(',');
  assert.equal(keys(en), keys(el)); assert.match(el, /[Α-ωά-ώ]/);
});
