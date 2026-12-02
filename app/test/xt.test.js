'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { solveXT, actionValue, cell } = require('../lib/xt'); const { EXAMPLE } = require('../modules/78_methods');
test('xT: zone nearer goal is worth more; unseen zones stay null, not zero', () => {
  const m = solveXT({ cols: 3, rows: 1, shots: [1, 1, 4], goals: [0, 0, 2], moves: [4, 4, 4], transitions: { '0>1': 4, '1>2': 4, '2>1': 2 } });
  assert.ok(m.values[2] > m.values[1] && m.values[1] > m.values[0] && m.values[0] > 0);
  const u = solveXT({ cols: 2, rows: 1, shots: [0, 1], goals: [0, 1], moves: [0, 0], transitions: {} });
  assert.strictEqual(u.values[0], null); assert.strictEqual(u.unseen_cells, 1);
});
test('xT hand calculation: single cell with 4 shots, 1 goal, 4 moves that go nowhere is 0.5 * 0.25', () => {
  const m = solveXT({ cols: 1, rows: 1, shots: [4], goals: [1], moves: [4], transitions: {} });
  assert.ok(Math.abs(m.values[0] - 0.125) < 1e-9);
});
test('action value is end minus start, and null when a zone has no data', () => {
  const m = solveXT(EXAMPLE);
  const v = actionValue(m, { x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }); assert.ok(v > 0);
  const u = solveXT({ cols: 2, rows: 1, shots: [0, 1], goals: [0, 1], moves: [0, 0], transitions: {} });
  assert.strictEqual(actionValue(u, { x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }), null); assert.strictEqual(cell(1, 1, 4, 3), 11);
});
test('bad input is rejected', () => { assert.throws(() => solveXT({ cols: 2, rows: 2, shots: [1], goals: [0], moves: [0] })); });
