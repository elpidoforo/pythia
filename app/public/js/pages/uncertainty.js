(() => {
  const { esc } = PY;
  const f = (v, d = 3) => (v == null || Number.isNaN(v) ? '<span class="sub">unknown</span>' : Number(v).toFixed(d));
  const pct = (v) => (v == null ? '<span class="sub">unknown</span>' : (100 * v).toFixed(1) + '%');
  const note = (t) => `<div class="banner" style="margin-top:10px"><b>What this does not show.</b> ${esc(t)}</div>`;
  const abst = (why) => `<div class="banner" style="border-color:rgba(242,184,75,.5);color:var(--gold)"><b>Abstained.</b> ${esc(why)}</div>`;
  const W = 520, H = 260, L = 44, R = 12, T = 12, B = 34;
  const frame = (xl, yl) => { const gx = [0, .25, .5, .75, 1].map(k => `<line x1="${L + (W - L - R) * k}" x2="${L + (W - L - R) * k}" y1="${T}" y2="${H - B}" stroke="rgba(255,255,255,.07)"/><text x="${L + (W - L - R) * k}" y="${H - B + 14}" text-anchor="middle" fill="#9aa7bd" font-size="10">${xl(k)}</text>`).join('');
    const gy = [0, .25, .5, .75, 1].map(k => `<line x1="${L}" x2="${W - R}" y1="${H - B - (H - T - B) * k}" y2="${H - B - (H - T - B) * k}" stroke="rgba(255,255,255,.07)"/><text x="${L - 6}" y="${H - B - (H - T - B) * k + 3}" text-anchor="end" fill="#9aa7bd" font-size="10">${yl(k)}</text>`).join(''); return gx + gy; };

  function shrinkSet(s) {
    if (s.prior.abstain) return `<h4 style="margin:14px 0 4px">${esc(s.metric)}</h4>${abst(s.prior.reason)}<div class="sub">Raw counts are still shown below; no shrunk rate is computed.</div>${shrinkTable(s)}`;
    return `<h4 style="margin:14px 0 4px">${esc(s.metric)}</h4><div class="sub">League prior Beta(${s.prior.a.toFixed(1)}, ${s.prior.b.toFixed(1)}), mean ${pct(s.prior.prior_mean)}, fitted on ${s.prior.units} players by method of moments. Interval is a ${Math.round(100 * s.level)}% credible interval. Players under the minimum are shown raw only.</div>${shrinkTable(s)}`;
  }
  function shrinkTable(s) {
    const rows = s.players.slice(0, 14).map(p => {
      const lo = p.lower, hi = p.upper, bar = p.abstain ? '' : `<svg width="120" height="14" role="img" aria-label="interval"><line x1="${120 * lo}" x2="${120 * hi}" y1="7" y2="7" stroke="#6ea8ff" stroke-width="3"/><circle cx="${120 * p.shrunk}" cy="7" r="3.5" fill="#34D3B5"/><circle cx="${120 * p.raw_rate}" cy="7" r="3" fill="none" stroke="#F2B84B"/></svg>`;
      return `<tr><td>${esc(p.name)}</td><td>${p.successes} / ${p.trials}</td><td>${pct(p.raw_rate)}</td><td>${p.abstain ? `<span class="sub" title="${esc(p.reason)}">abstained</span>` : pct(p.shrunk)}</td><td>${p.abstain ? '<span class="sub">unknown</span>' : pct(lo) + ' to ' + pct(hi)}</td><td>${bar}</td></tr>`; }).join('');
    return `<table style="margin-top:6px"><thead><tr><th>Synthetic player</th><th>Successes / trials</th><th>Raw rate</th><th>Shrunk rate</th><th>Interval</th><th>Raw (ring) vs shrunk (dot)</th></tr></thead><tbody>${rows}</tbody></table><div class="sub">Showing the 14 players with the most trials of ${s.players.length}.</div>`;
  }

  function conformalCard(c) {
    if (c.abstain) return abst(c.reason);
    const rows = c.rows.map(r => `<tr><td>${esc(r.player_id)}</td><td>${f(r.previous, 2)}</td><td>${f(r.predicted, 2)}</td><td>${f(r.lower, 2)} to ${f(r.upper, 2)}</td><td>${f(r.actual, 2)}</td><td>${r.covered ? 'inside' : '<b>outside</b>'}</td></tr>`).join('');
    return `<div class="grid3"><div class="kpi"><div class="sub">Nominal coverage</div><div class="v">${pct(c.nominal)}</div></div><div class="kpi"><div class="sub">Coverage on held-out test cases</div><div class="v">${pct(c.coverage.coverage)}</div><div class="sub">${c.coverage.covered} of ${c.coverage.n}</div></div><div class="kpi"><div class="sub">Interval half-width</div><div class="v">&plusmn;${f(c.half_width, 2)}</div><div class="sub">from ${c.split.calibration} calibration cases</div></div></div>
    <div class="sub" style="margin-top:8px">${esc(c.metric)}. Line fitted on ${c.split.train} cases, widths from ${c.split.calibration} held-out cases, scored on ${c.split.test} more. Intercept ${f(c.fit.intercept, 2)}, slope ${f(c.fit.slope, 2)}.</div>
    <table style="margin-top:6px"><thead><tr><th>Player</th><th>Previous season</th><th>Predicted</th><th>Interval</th><th>Actual</th><th></th></tr></thead><tbody>${rows}</tbody></table><div class="sub">First 15 of ${c.split.test} test cases.</div>`;
  }

  function kmSvg(km) {
    const tmax = km.max_time || 1, x = (t) => L + (W - L - R) * t / tmax, y = (s) => H - B - (H - T - B) * s;
    let line = `M${x(0)} ${y(1)}`, up = [], lo = []; let prev = 1;
    for (const s of km.steps) { line += `L${x(s.time)} ${y(prev)}L${x(s.time)} ${y(s.survival)}`; prev = s.survival; if (s.lower != null) { up.push([s.time, s.upper]); lo.push([s.time, s.lower]); } }
    const stepPath = (pts) => pts.map((p, i) => (i ? `L${x(p[0])} ${y(pts[i - 1][1])}` : `M${x(p[0])} ${y(p[1])}`) + `L${x(p[0])} ${y(p[1])}`).join('');
    const band = up.length ? `<path d="${stepPath(up)}" fill="none" stroke="#6ea8ff" stroke-opacity=".6" stroke-dasharray="3 3"/><path d="${stepPath(lo)}" fill="none" stroke="#6ea8ff" stroke-opacity=".6" stroke-dasharray="3 3"/>` : '';
    const ticks = km.steps.filter(s => s.censored).map(s => `<line x1="${x(s.time)}" x2="${x(s.time)}" y1="${y(s.survival) - 4}" y2="${y(s.survival) + 4}" stroke="#F2B84B"/>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Kaplan-Meier curve of the share still unavailable by days">${frame((k) => Math.round(tmax * k), (k) => Math.round(100 * k) + '%')}${band}<path d="${line}" fill="none" stroke="#34D3B5" stroke-width="2.2"/>${ticks}<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" fill="#9aa7bd" font-size="11">days since the spell began</text></svg>`;
  }
  function survivalCard(s) {
    const km = s.synthetic_spells, av = s.availability_board;
    const main = km.abstain ? abst(km.reason) : `${kmSvg(km)}<div class="sub">Solid line: share still unavailable. Dashed: 95% Greenwood interval. Gold ticks: censored spells (still unavailable when records stop). ${km.n} spells, ${km.events} returns, ${km.censored} censored; ${km.median_time == null ? esc(km.median_note) : 'median time to return ' + km.median_time + ' days'}.</div>`;
    const side = av.abstain ? `${abst(av.reason)}<div class="sub">Source: ${esc(av.source)}; ${av.spells} spells found.</div>` : `${kmSvg(av)}<div class="sub">${esc(av.source)}</div>`;
    return `<div class="sub">${esc(s.curve)}. Part A uses ${km.n || 'the'} invented absence spells; part B tries the availability board.</div><h4 style="margin:10px 0 2px">A. Synthetic absence spells</h4>${main}<h4 style="margin:14px 0 2px">B. Availability board entries</h4>${side}`;
  }

  function reliabilitySvg(d) {
    const x = (v) => L + (W - L - R) * v, y = (v) => H - B - (H - T - B) * v, maxn = Math.max(...d.bins.map(b => b.n), 1);
    const pts = d.bins.filter(b => b.n).map(b => `<circle cx="${x(b.mean_pred)}" cy="${y(b.obs_freq)}" r="${(3 + 7 * Math.sqrt(b.n / maxn)).toFixed(1)}" fill="#6ea8ff" fill-opacity=".75"><title>n=${b.n}, forecast ${(100 * b.mean_pred).toFixed(0)}%, observed ${(100 * b.obs_freq).toFixed(0)}%</title></circle>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Reliability diagram">${frame((k) => Math.round(100 * k) + '%', (k) => Math.round(100 * k) + '%')}<line x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}" stroke="#F2B84B" stroke-dasharray="4 4"/>${pts}<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" fill="#9aa7bd" font-size="11">stated probability</text><text x="12" y="${H / 2}" transform="rotate(-90 12 ${H / 2})" text-anchor="middle" fill="#9aa7bd" font-size="11">observed frequency</text></svg>`;
  }
  function reliabilityCard(r) {
    const p = r.synthetic_pairs, fz = r.frozen_forecasts;
    const fzTxt = fz.abstain ? abst('Frozen forecasts: ' + fz.reason) : `<div class="sub">Frozen forecasts: ${fz.n} pairs, Brier ${f(fz.brier)}.</div>`;
    const body = p.abstain ? abst(p.reason) : `${reliabilitySvg(p)}<div class="grid3"><div class="kpi"><div class="sub">Brier score</div><div class="v">${f(p.brier)}</div></div><div class="kpi"><div class="sub">Reliability (lower is better)</div><div class="v">${f(p.reliability, 4)}</div></div><div class="kpi"><div class="sub">Resolution (higher is better)</div><div class="v">${f(p.resolution, 4)}</div></div></div>
      <div class="sub">Uncertainty ${f(p.uncertainty, 3)} (base rate ${pct(p.base_rate)}). Brier = reliability - resolution + uncertainty, up to a binning residual of ${f(p.binning_residual, 4)}. Circle area grows with the cases in the bin; dashed line is perfect calibration. ${p.n} pairs.</div>`;
    return `${fzTxt}<h4 style="margin:10px 0 2px">Synthetic forecast and outcome pairs</h4>${body}`;
  }

  function driftCard(d) {
    if (d.abstain) return abst(d.reason);
    const cls = { stable: 'p-teal', 'moderate shift': 'p-gold', 'large shift': 'p-red' };
    const rows = d.rows.map(r => r.abstain ? `<tr><td>${esc(r.name)}</td><td colspan="3"><span class="sub">abstained: ${esc(r.reason)}</span></td></tr>` : `<tr><td>${esc(r.name)}</td><td>${f(r.psi)}</td><td><span class="pill ${cls[r.band] || 'p-grey'}">${esc(r.band)}</span></td><td>${r.n_reference} vs ${r.n_current}${r.floored_bins ? `, ${r.floored_bins} empty bin(s) floored` : ''}</td></tr>`).join('');
    return `<div class="sub">Population stability index of each metric, season ${esc(d.reference_season)} (reference) against ${esc(d.current_season)}, five quantile bins from the reference season.</div><table style="margin-top:6px"><thead><tr><th>Metric</th><th>PSI</th><th>Band</th><th>Players (reference vs current)</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  PY.register('uncertainty', 'Small-Sample Lab', 58, 'Prove', async () => {
    const o = await PY.api('/uncertainty/overview'), sh = o.shrinkage;
    PY.shell('uncertainty', `${PY.head('Small-Sample Lab', 'Honest uncertainty for thin data: shrinkage, conformal intervals, return curves, calibration and drift. Every part abstains when its gate is not met.')}
    <div class="banner" style="border-color:rgba(110,168,255,.5);color:var(--blue)">${PY.syn} ${esc(o.label)}</div>
    <div class="card"><h3>1. Raw rate versus shrunk rate ${PY.syn}</h3><div class="sub">Empirical-Bayes beta-binomial: a player with few trials is pulled toward the league rate, and the interval stays wide. Computed by lib/uncertainty.js.</div>${sh.sets.map(shrinkSet).join('')}${note(sh.not_shown)}</div>
    <div class="card"><h3>2. Split conformal interval demo ${PY.syn}</h3>${conformalCard(o.conformal)}${note(o.conformal.not_shown)}</div>
    <div class="card"><h3>3. Return-from-absence curve ${PY.syn}</h3>${survivalCard(o.survival)}${note(o.survival.not_shown)}</div>
    <div class="card"><h3>4. Reliability diagram and Brier decomposition ${PY.syn}</h3>${reliabilityCard(o.reliability)}${note(o.reliability.not_shown)}</div>
    <div class="card"><h3>5. Drift between seasons (PSI) ${PY.syn}</h3>${driftCard(o.drift)}${note(o.drift.not_shown)}</div>`);
  });
})();
