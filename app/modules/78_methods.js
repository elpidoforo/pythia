'use strict';
// Methods library: open-source projects and methods researched on GitHub, plus a worked xT example. Reference research, not workspace data.
const fs = require('node:fs'); const path = require('node:path');
const { solveXT } = require('../lib/xt'); const synth = require('../lib/synth_events');
const LIB = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', 'methods_library.json'), 'utf8'));
// Hand-made 4x3 example (NOT real matches) so the method can be seen working. Counts are invented for illustration.
const EXAMPLE = (() => {
  const cols = 4, rows = 3, n = 12, shots = new Array(n).fill(0), goals = new Array(n).fill(0), moves = new Array(n).fill(0), tr = {};
  const mv = (a, b, c) => { moves[a] += c; tr[a + '>' + b] = (tr[a + '>' + b] || 0) + c; };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const i = r * cols + c; if (c < cols - 1) mv(i, i + 1, 10 - c); if (r !== 1) mv(i, i + (r === 0 ? cols : -cols), 2); moves[i] += 6 - c; /* failed moves: possession lost, no transition */ }
  for (let r = 0; r < rows; r++) { const i = r * cols + 3; shots[i] = r === 1 ? 12 : 8; goals[i] = r === 1 ? 4 : 1; }
  return { cols, rows, shots, goals, moves, transitions: tr };
})();
function register(router) {
  router.get('/methods', null, () => ({ ...LIB, count: LIB.rows.length }));
  router.get('/methods/xt-example', null, () => ({ is_example: true, label: 'Worked example from hand-made counts. Not real matches and not Cyprus data.', input: { cols: EXAMPLE.cols, rows: EXAMPLE.rows }, model: solveXT(EXAMPLE) }));
  let cached = null;
  router.get('/methods/xt-synthetic', null, () => {
    cached = cached || synth.analyse();
    return { is_synthetic: true, label: 'Synthetic matches from a simple possession simulation (lib/synth_events.js). Not real matches and not Cyprus data: this shows the method working, not anything about real players. Action counts are not adjusted for minutes.', ...cached, table: cached.table.slice(0, 10) };
  });
}
module.exports = { register, EXAMPLE };
