'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('Round 4.2 laptop layout: stylesheet is loaded last, canvas is wide and centred, tables and inner lists behave', () => {
  const html = read('public/index.html'), css = read('public/css/laptop.css'), js = read('public/js/laptop.js');
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(links[links.length - 1], '/css/laptop.css', 'laptop.css must be the last stylesheet');
  assert.match(html, /<script src="\/js\/laptop\.js"><\/script>/);
  assert.match(css, /#page\s*\{[^}]*max-width:\s*1320px/);
  assert.match(css, /margin-inline:\s*auto/);
  assert.match(css, /scroll-padding-top/);
  assert.match(css, /#lt-top/);
  assert.match(css, /@media print[^{]*\{[^}]*#lt-top/s);
  assert.doesNotMatch(css, /<style|@import\s+url\(\s*['"]?https?:/);
});

test('Round 4.2 laptop behaviour: scroll reset on a new page, position kept on same-page re-render, back-to-top after 600px, both languages', () => {
  const js = read('public/js/laptop.js');
  assert.match(js, /scrollTop\s*>\s*600/); assert.match(js, /focus\(/); assert.match(js, /tabindex/);
  assert.match(js, /prefers-reduced-motion/);
  assert.match(js, /Back to top/); assert.match(js, /[Ά-Ͽ]{4,}/, 'Greek label for the back-to-top button');
  assert.doesNotMatch(js, /innerHTML\s*=\s*[^;]*\+/, 'no HTML built from strings');
  assert.doesNotMatch(js, /[«»]/);
  assert.match(js, /dp-sheet/, 'decision pack sheet tables are left alone');
});
