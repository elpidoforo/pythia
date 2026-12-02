'use strict';
// SYNTHETIC match events from a simple possession simulation. Nothing here is a real match or player.
// Purpose: give the xT tool realistic-shaped input to run on. The numbers show the method working, not anything about real football.
const { rng } = require('./util'); const { solveXT, actionValue, cell } = require('./xt');
const COLS = 16, ROWS = 12, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function generate({ seed = 20261204, matches = 60, players = 40 } = {}) {
  const r = rng(seed), ev = [];
  for (let m = 0; m < matches; m++) for (let side = 0; side < 2; side++) {
    for (let poss = 0; poss < 55; poss++) {
      let x = 0.05 + r() * 0.45, y = r(), who = r.int(0, players - 1);
      for (let step = 0; step < 14; step++) {
        const pShot = clamp((x - 0.72) * 1.4, 0, 0.55);
        if (r() < pShot) { const central = 1 - Math.abs(y - 0.5) * 1.6, pGoal = clamp(0.03 + 0.4 * ((x - 0.7) / 0.3) ** 2 * clamp(central, 0.1, 1), 0.02, 0.45); ev.push({ match: m, player: who, kind: 'shot', x, y, goal: r() < pGoal }); break; }
        const x1 = clamp(x + 0.07 + r.normal() * 0.12, 0, 0.999), y1 = clamp(y + r.normal() * 0.15, 0, 0.999);
        const ok = r() < clamp(0.93 - 0.38 * x1 - 0.5 * Math.abs(x1 - x) * (x1 > x ? 0.6 : 0.2), 0.2, 0.95);
        ev.push({ match: m, player: who, kind: 'move', x, y, x1, y1, ok });
        if (!ok) break; x = x1; y = y1; who = r.int(0, players - 1);
      }
    }
  }
  return ev;
}
function counts(ev) {
  const n = COLS * ROWS, shots = new Array(n).fill(0), goals = new Array(n).fill(0), moves = new Array(n).fill(0), tr = {};
  for (const e of ev) {
    const a = cell(e.x, e.y, COLS, ROWS);
    if (e.kind === 'shot') { shots[a]++; if (e.goal) goals[a]++; }
    else { moves[a]++; if (e.ok) { const b = cell(e.x1, e.y1, COLS, ROWS), k = a + '>' + b; tr[k] = (tr[k] || 0) + 1; } }
  }
  return { cols: COLS, rows: ROWS, shots, goals, moves, transitions: tr };
}
// Value of every successful move = xT(end) - xT(start); summed per player. Actions in zones with no data are counted as unknown, not zero.
function analyse(opts) {
  const ev = generate(opts), model = solveXT(counts(ev)), per = {}; let unknown = 0, valued = 0;
  for (const e of ev) {
    if (e.kind !== 'move' || !e.ok) continue;
    const v = actionValue(model, { x: e.x, y: e.y }, { x: e.x1, y: e.y1 });
    if (v == null) { unknown++; continue; } valued++;
    const p = per[e.player] || (per[e.player] = { player: e.player, total: 0, actions: 0 }); p.total += v; p.actions++;
  }
  const table = Object.values(per).map(p => ({ name: 'Synthetic player S' + String(p.player + 1).padStart(2, '0'), actions: p.actions, xt_added: +p.total.toFixed(3) })).sort((a, b) => b.xt_added - a.xt_added);
  const sum = Object.values(per).reduce((s, p) => s + p.total, 0);
  return { model, events: ev.length, matches: new Set(ev.map(e => e.match)).size, valued_actions: valued, unknown_actions: unknown, total_xt_added: +sum.toFixed(3), table };
}
module.exports = { generate, counts, analyse, COLS, ROWS };
