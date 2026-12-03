'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'public');
const js = fs.readFileSync(path.join(root, 'js/hero.js'), 'utf8'), css = fs.readFileSync(path.join(root, 'css/hero.css'), 'utf8'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
test('hero.js parses and exposes mount', () => { new Function(js); assert.match(js, /window\.PYHERO = \{ mount \}/); });
test('hero is wired into index.html and Home', () => { assert.match(html, /\/js\/hero\.js/); assert.match(html, /\/css\/hero\.css/); assert.match(app, /PYHERO\.mount/); });
test('hero has fallbacks, reduced motion, pause and cleanup', () => { for (const k of ['prefers-reduced-motion', 'IntersectionObserver', 'webglcontextlost', 'draw2DFallback', 'destroy', 'sessionStorage']) assert.ok(js.includes(k), k); });
test('hero adds no dependency and no external request', () => { assert.ok(!/https?:\/\//.test(js)); assert.ok(!/import |require\(/.test(js)); assert.ok(css.includes('prefers-reduced-motion')); });
test('hero draws only decoration; numbers come from passed counts', () => { assert.match(js, /o\.counts/); assert.ok(!/Math\.random/.test(js)); });
