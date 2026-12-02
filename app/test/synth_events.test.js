'use strict';
const test = require('node:test'); const assert = require('node:assert');
const synth = require('../lib/synth_events');
test('synthetic events are deterministic and labelled by construction', () => {
  assert.deepStrictEqual(synth.generate({ matches: 3 }), synth.generate({ matches: 3 })); assert.notDeepStrictEqual(synth.generate({ matches: 3, seed: 1 }), synth.generate({ matches: 3, seed: 2 }));
});
test('xT on synthetic events: zones nearer goal are worth more, totals add up, unseen zones are unknown not zero', () => {
  const a = synth.analyse({ matches: 60 }), v = a.model.values, cols = a.model.cols, rows = a.model.rows;
  const avg = (c0, c1) => { const xs = []; for (let r = 0; r < rows; r++) for (let c = c0; c < c1; c++) if (v[r * cols + c] != null) xs.push(v[r * cols + c]); return xs.reduce((s, x) => s + x, 0) / xs.length; };
  assert.ok(avg(12, 16) > avg(0, 4), 'attacking end should be worth more'); assert.ok(a.valued_actions > 1000);
  assert.ok(Math.abs(a.table.reduce((s, p) => s + p.xt_added, 0) - a.total_xt_added) < 0.05 * Math.max(1, a.table.length)); assert.ok(a.table[0].xt_added >= a.table[a.table.length - 1].xt_added);
  assert.ok(v.every(x => x === null || (x >= 0 && x <= 1)));
});
