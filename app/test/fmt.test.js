'use strict';
// R3-09: one date formatter and one field-label map for English and Greek (public/js/fmt.js).
// NOTE: the Greek text is machine-drafted. A native Greek speaker must review it before it is called reviewed.
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const F = require('../public/js/fmt.js');
const { dealScenario } = require('../lib/deal');
const N = require('../modules/88_nominated');
const GREEK = /[Ͱ-Ͽ]/;

test('dates: 2 December and 12 February are never swapped, in either language', () => {
  assert.strictEqual(F.date('2026-12-02', 'en'), '2 December 2026');
  assert.strictEqual(F.date('2026-12-02', 'el'), '2 Δεκεμβρίου 2026');
  assert.strictEqual(F.date('2026-02-12', 'en'), '12 February 2026');
  assert.strictEqual(F.date('2026-02-12', 'el'), '12 Φεβρουαρίου 2026');
  assert.notStrictEqual(F.date('2026-12-02', 'el'), F.date('2026-02-12', 'el'));
  assert.strictEqual(F.date('2026-11-27T10:00:00.000Z', 'el'), '27 Νοεμβρίου 2026');
  assert.strictEqual(F.date('2026-11-27T10:00:00.000Z', 'en'), '27 November 2026');
});
test('dates: every month has a name in both languages and the output never has a numeric d/m/y form', () => {
  assert.strictEqual(F.MONTHS.en.length, 12); assert.strictEqual(F.MONTHS.el.length, 12);
  for (let m = 1; m <= 12; m++) {
    const iso = `2026-${String(m).padStart(2, '0')}-09`;
    assert.strictEqual(F.date(iso, 'en'), `9 ${F.MONTHS.en[m - 1]} 2026`);
    assert.strictEqual(F.date(iso, 'el'), `9 ${F.MONTHS.el[m - 1]} 2026`);
    assert.ok(GREEK.test(F.MONTHS.el[m - 1]));
    assert.ok(!/\d\/\d/.test(F.dateTime(iso + 'T09:05:00Z', 'el')));
  }
  assert.deepStrictEqual(F.MONTHS.en, ['January','February','March','April','May','June','July','August','September','October','November','December']);
  assert.deepStrictEqual(F.MONTHS.el, ['Ιανουαρίου','Φεβρουαρίου','Μαρτίου','Απριλίου','Μαΐου','Ιουνίου','Ιουλίου','Αυγούστου','Σεπτεμβρίου','Οκτωβρίου','Νοεμβρίου','Δεκεμβρίου']);
  assert.strictEqual(F.MONTHS.el[4], 'Μαΐου'); assert.strictEqual(F.MONTHS.el[11], 'Δεκεμβρίου');
});
test('times: 24-hour with UTC, 2 December and 12 February separately', () => {
  assert.strictEqual(F.dateTime('2026-12-02T09:05:00.000Z', 'en'), '2 December 2026, 09:05 UTC');
  assert.strictEqual(F.dateTime('2026-12-02T09:05:00.000Z', 'el'), '2 Δεκεμβρίου 2026, 09:05 UTC');
  assert.strictEqual(F.dateTime('2026-02-12T21:30:00Z', 'el'), '12 Φεβρουαρίου 2026, 21:30 UTC');
  assert.strictEqual(F.dateTime('2026-02-12 21:30:00', 'en'), '12 February 2026, 21:30 UTC'); // SQLite style, stored as UTC
  assert.strictEqual(F.dateTime('2026-12-02T00:00:00Z', 'en'), '2 December 2026, 00:00 UTC'); // midnight is 00:00, not 24:00 or 12 AM
  assert.strictEqual(F.time('2026-12-02T13:07:00Z'), '13:07 UTC');
  assert.ok(!/AM|PM/i.test(F.dateTime('2026-12-02T13:07:00Z', 'en')));
});
test('dates: an explicit offset converts to UTC, a date-only value is shown as typed, bad input is returned unchanged', () => {
  assert.strictEqual(F.dateTime('2026-12-02T01:30:00+02:00', 'en'), '1 December 2026, 23:30 UTC');
  assert.strictEqual(F.dateTime('2026-12-02', 'el'), '2 Δεκεμβρίου 2026');
  assert.strictEqual(F.date('2026-13-02', 'en'), '2026-13-02'); // month 13 is not guessed
  assert.strictEqual(F.date('2026-02-30', 'en'), '2026-02-30');
  assert.strictEqual(F.date('12/2/2026', 'el'), '12/2/2026');
  assert.strictEqual(F.date(null, 'el'), '—'); assert.strictEqual(F.dateTime('', 'en'), '—');
});
test('formatting never changes the stored value', () => {
  const stored = '2026-12-02T09:05:00.000Z'; const copy = String(stored); F.dateTime(stored, 'el'); assert.strictEqual(stored, copy);
});

test('labels: a missing annual gross wage reads in Greek and English; unknown keys fall back to the raw key', () => {
  assert.strictEqual(F.label('annual gross wage', 'el'), 'ετήσιος μεικτός μισθός');
  assert.strictEqual(F.label('annual gross wage', 'en'), 'annual gross wage');
  assert.strictEqual(F.label('wage_eur', 'el'), 'ετήσιος μεικτός μισθός');
  assert.strictEqual(F.label('some_new_key', 'el'), 'some_new_key');
  assert.strictEqual(F.label('constructor', 'el'), 'constructor'); // not an object-prototype lookup
  assert.deepStrictEqual(F.labels(['annual gross wage', 'loan months'], 'el'), ['ετήσιος μεικτός μισθός', 'μήνες δανεισμού']);
});
test('labels: every field name the code emits has a Greek entry', () => {
  const emitted = new Set();
  // 1. missing deal inputs from dealScenario, over every combination of blank and filled inputs for purchase, loan and the at-ceiling case
  const vals = [undefined, 100];
  for (const deal of ['purchase', 'loan']) for (const atc of [false, true]) for (const w of vals) for (const y of vals) for (const pf of vals) for (const c of vals) for (const lf of vals) for (const lm of [undefined, 6]) for (const sh of vals) {
    const i = { deal_type: deal, wage_eur: w, years: y, fee_ceiling_eur: c, loan_fee_eur: lf, loan_months: lm, wage_share_pct: sh };
    if (!atc) i.proposed_fee_eur = pf; else i.at_ceiling = true;
    for (const k of dealScenario(i).unknown_inputs) emitted.add(k);
  }
  assert.ok(emitted.has('annual gross wage') && emitted.has('loan months'), 'the combinations reach the missing-input phrases');
  // 2. input names used by deal.js in its validation messages and checkDealSpec
  const deal = fs.readFileSync(path.join(__dirname, '..', 'lib', 'deal.js'), 'utf8');
  for (const m of deal.matchAll(/num\(i\.\w+, '(\w+)'\)/g)) emitted.add(m[1]);
  for (const m of deal.matchAll(/\['(loan_fee_eur(?:'|[^\]]*))\]/g)) for (const k of m[0].match(/\w+/g)) emitted.add(k);
  // 3. brief filter keys of evaluateFilters
  for (const f of N.evaluateFilters({ role: 'x', style: 'x', age_min: 1, age_max: 2, wage_ceiling_eur: 3, budget_eur: 4 }, { position: 'x', role: 'x', dob: '2000-01-01', wage_eur: 1 }, '2026-12-02', {})) emitted.add(f.key);
  // 4. fields a brief needs before it can lock
  const briefs = fs.readFileSync(path.join(__dirname, '..', 'modules', '10_briefs.js'), 'utf8');
  const lock = /const missing = (\[[^\]]*\])\.filter/.exec(briefs); assert.ok(lock, 'the lock check was found'); for (const k of JSON.parse(lock[1].replace(/'/g, '"'))) emitted.add(k);
  const noGreek = [...emitted].filter(k => !Object.prototype.hasOwnProperty.call(F.FIELDS, k) || !GREEK.test(F.label(k, 'el')) || F.label(k, 'el') === k);
  assert.deepStrictEqual(noGreek, [], 'field names emitted by code without a Greek label: ' + noGreek.join(', '));
  for (const [k, [en, el]] of Object.entries(F.FIELDS)) { assert.ok(en && el && GREEK.test(el), 'Greek label for ' + k); assert.ok(!/[«»]/.test(en + el), 'no guillemets'); }
});

test('author text is shown as typed: never passed through a translator in the Decision Pack or Decisions pages', () => {
  for (const f of ['decisionpack.js', 'decisions.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', f), 'utf8');
    assert.ok(!/\b(?:T|L|tr)\([^()]*\b[\w.]+\.(why|evidence_change|reason|note|objection)\b/.test(src.replace(/c\.clarification\.note/g, '')), f + ': author free text must not enter T() or L()');
  }
});
test('the shell loads fmt.js before app.js and no page formats a date with the browser locale', () => {
  const idx = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(idx.indexOf('/js/fmt.js') > 0 && idx.indexOf('/js/fmt.js') < idx.indexOf('/js/app.js'));
  for (const f of ['app.js', 'pages/decisionpack.js', 'pages/decisions.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', f), 'utf8');
    assert.ok(!/toLocale(Date|Time)String|new Date\([^)]*\)\.toLocaleString/.test(src), f + ': no locale-dependent date');
  }
});
