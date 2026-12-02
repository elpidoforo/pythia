'use strict';
// Expected Threat (xT): possession-value Markov model, after Karun Singh (2019), as implemented in socceraction.
// Pure functions, no I/O. Input is COUNTS per pitch zone from an event feed; unknown zones stay unknown (null), never zero.
// Grid: cols along the pitch (attack direction), rows across it. Cell index = row * cols + col.

function solveXT({ cols, rows, shots, goals, moves, transitions, iterations = 30, tol = 1e-9 }) {
  const n = cols * rows;
  if (![shots, goals, moves].every(a => Array.isArray(a) && a.length === n)) throw new Error('shots, goals and moves need one count per cell');
  const xt = new Array(n).fill(0), seen = new Array(n).fill(false);
  const sp = new Array(n).fill(null), gp = new Array(n).fill(null), mp = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const tot = shots[i] + moves[i];
    if (tot > 0) { sp[i] = shots[i] / tot; mp[i] = moves[i] / tot; seen[i] = true; }
    if (shots[i] > 0) gp[i] = goals[i] / shots[i];
  }
  // transitions: Map-like object { 'from>to': successful move count }. Probability is count / all moves from that cell.
  const out = Array.from({ length: n }, () => []);
  for (const [k, c] of Object.entries(transitions || {})) { const [a, b] = k.split('>').map(Number); if (a >= 0 && a < n && b >= 0 && b < n && c > 0) out[a].push([b, c]); }
  let used = 0;
  for (let it = 0; it < iterations; it++) {
    const next = new Array(n).fill(0); let delta = 0;
    for (let i = 0; i < n; i++) {
      if (!seen[i]) continue;
      const shotTerm = (sp[i] || 0) * (gp[i] || 0);
      let moveTerm = 0;
      if (moves[i] > 0) for (const [b, c] of out[i]) moveTerm += (c / moves[i]) * xt[b];
      next[i] = shotTerm + (mp[i] || 0) * moveTerm; delta = Math.max(delta, Math.abs(next[i] - xt[i]));
    }
    for (let i = 0; i < n; i++) xt[i] = next[i];
    used = it + 1; if (delta < tol) break;
  }
  return { cols, rows, iterations: used, values: xt.map((v, i) => (seen[i] ? v : null)), unseen_cells: seen.filter(s => !s).length };
}
const cell = (x, y, cols, rows) => Math.min(rows - 1, Math.max(0, Math.floor(y * rows))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x * cols))); // x,y in 0..1
// Value of a successful ball-moving action = xT(end) - xT(start). Null when either zone has no data.
function actionValue(model, from, to) {
  const a = model.values[cell(from.x, from.y, model.cols, model.rows)], b = model.values[cell(to.x, to.y, model.cols, model.rows)];
  return a == null || b == null ? null : b - a;
}
module.exports = { solveXT, actionValue, cell };
