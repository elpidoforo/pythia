'use strict';
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('fs'); const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
test('Round 4.2 Pythia Guide: pop-up, red pointer, speech with captions, feedback and report are wired and labelled', () => {
  const js = read('public/js/guide.js'), css = read('public/css/guide.css'), idx = read('public/index.html'), rep = read('public/js/pages/guidereport.js');
  assert.match(idx, /css\/guide\.css/); assert.match(idx, /js\/guide\.js/);
  assert.match(js, /if \(seen\)[\s\S]{0,120}\}, 1000\)/, 'pops up about 1 second after the site opens');
  assert.match(js, /aria-live="polite"/); assert.match(js, /speechSynthesis/); assert.match(js, /pyg_mute/); assert.match(js, /try \{ localStorage/, 'storage guarded');
  assert.match(js, /SpeechRecognition/); assert.match(js, /window\.PYG_ASK/); assert.match(js, /'\/ask'/); assert.match(js, /'\/feedback'/); assert.match(js, /'\/session'/);
  assert.doesNotMatch(js, /idle_25s|explain_this_x3/, 'no automatic events are recorded; only what the visitor chooses to send');
  assert.match(js, /scrollIntoView/); assert.match(js, /does not pick a player/i); assert.match(js, /synthetic demo data/i); assert.match(js, /do not ask for your name/i);
  assert.match(js, /Scripted guide/); assert.doesNotMatch(js + css + rep, /[«»]/);
  assert.match(css, /prefers-reduced-motion/); assert.match(css, /@media print\{#pyg,\.pyg-dot\{display:none!important\}\}/); assert.match(css, /max-width:720px/); assert.match(css, /#e24b4a/);
  assert.match(rep, /PY\.register\('guidereport'/); assert.match(rep, /'\/api\/guide'/); assert.match(rep, /report\.md/); assert.match(rep, /Αναφορά οδηγού/);
  for (const k of ['greet', 'roleq', 'notpick', 'offer', 'fq1', 'fq2', 'fq3', 'thanks', 'offline']) assert.match(js, new RegExp(k + ": \\['[\\s\\S]+?',\\s*'[^']*[Α-ω]"), k + ' has Greek');
});

test('guide client and server agree: kinds, roles, one session, no fake ids, quiet ask, owner key header', () => {
  const G = require('../lib/guide_report'); const js = read('public/js/guide.js'), rep = read('public/js/pages/guidereport.js'), css = read('public/css/guide.css'), tf = read('public/js/tilefx.js');
  const kinds = [...(/const KIND_OK = \{([^}]+)\}/.exec(js)[1]).matchAll(/:\s*'([a-z]+)'/g)].map((m) => m[1]); assert.ok(kinds.length >= 5);
  for (const k of kinds) assert.ok(G.KINDS.includes(k), 'client kind ' + k + ' must exist on the server');
  const roles = [...(/const ROLE_API = \{([^}]+)\}/.exec(js)[1]).matchAll(/:\s*'([a-z]+)'/g)].map((m) => m[1]); for (const r of roles) assert.ok(G.ROLES.includes(r), 'client role ' + r + ' must exist on the server');
  assert.deepStrictEqual([...(/const FQ = (\[[^;]+\]);/.exec(js)[1]).matchAll(/'(confusing|missing|rating)'/g)].map((m) => KINDS_MAP(m[1])).every((k) => G.KINDS.includes(k)), true);
  function KINDS_MAP(k) { return k === 'missing' ? 'wish' : k; }
  assert.doesNotMatch(js, /'local'/, 'no fake session id'); assert.strictEqual((js.match(/call\('\/session'/g) || []).length, 1, 'the session is created in one place only, with the role');
  assert.match(js, /role: ROLE_API\[st\.role\]/); assert.match(js, /fberr/); assert.match(js, /askQuiet/); assert.match(js, /window\.PYG_ASK = \(q, ctx\) => askQuiet/); assert.match(js, /sidFail/);
  assert.match(js, /ResizeObserver/); assert.match(js, /aria-live', voiceOn\(\) \? 'off'/); assert.doesNotMatch(css, /font:14px\/1\.5 inherit/);
  assert.match(rep, /x-guide-owner-key/); assert.match(rep, /sessionStorage/); assert.match(rep, /ss\.get\('pyg_sid'\)/); assert.match(tf, /getElementById\('app'\)/);
  assert.doesNotMatch(js + read('modules/99_guide.js') + read('public/data/guides.json'), /Το Pythia/, 'one grammatical gender for Pythia in Greek (Η Pythia)');
  assert.doesNotMatch(read('public/data/guides.json'), /no personal data is collected/i);
});
