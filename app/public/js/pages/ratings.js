// Schedule-Adjusted Form: Dixon-Coles team ratings with bootstrap intervals, and how they would adjust a player's raw per-90 numbers.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { esc, api, syn } = PY;
  const f = (v, d = 2) => (v == null ? '<span class="rt-unk">unknown</span>' : Number(v).toFixed(d));
  const sg = (v, d = 2) => (v == null ? '<span class="rt-unk">unknown</span>' : (v > 0 ? '+' : '') + Number(v).toFixed(d));
  const ivs = (a) => (a ? `[${sg(a[0])}, ${sg(a[1])}]` : '<span class="rt-unk">n/a</span>');
  const SHORT = { m_prog_passes: 'Prog. passes', m_final_third_passes: 'Final-3rd passes', m_av90: 'AV/90', m_def_actions: 'Def. actions', m_aerials_won: 'Aerials won' };
  const ADJ = ['m_prog_passes', 'm_final_third_passes', 'm_av90'], RAW_ONLY = ['m_def_actions', 'm_aerials_won'];

  // Dot-and-whisker plot of attack or defence with the 90% bootstrap interval. Axis is in log-goals, centred at the league average (0).
  function forest(teams, key) {
    const iv = key + '_interval', vals = teams.flatMap(t => [t[key], ...(t[iv] || [])]).filter(v => v != null);
    const lim = Math.max(0.3, Math.ceil(Math.max(...vals.map(Math.abs)) * 10) / 10), W = 420, L = 86, R = 12, RH = 20, H = teams.length * RH + 26, x = (v) => L + (v + lim) / (2 * lim) * (W - L - R);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${key} ratings with 90 percent bootstrap intervals"><line x1="${x(0)}" y1="4" x2="${x(0)}" y2="${H - 22}" stroke="rgba(255,255,255,.3)" stroke-dasharray="3 3"/>`;
    teams.forEach((t, i) => { const y = 12 + i * RH; s += `<text x="${L - 6}" y="${y + 3}" fill="#93A1B5" font-size="10" text-anchor="end">${esc(t.team.replace('Club ', ''))}</text>`;
      if (t[iv]) s += `<line x1="${x(t[iv][0])}" y1="${y}" x2="${x(t[iv][1])}" y2="${y}" stroke="#6EA8FF" stroke-width="2" opacity=".7"/>`;
      s += `<circle cx="${x(t[key])}" cy="${y}" r="3.5" fill="#34D3B5"><title>${esc(t.team)} ${key} ${t[key]}</title></circle>`; });
    for (const v of [-lim, 0, lim]) s += `<text x="${x(v)}" y="${H - 8}" fill="#93A1B5" font-size="10" text-anchor="middle">${v > 0 ? '+' : ''}${v.toFixed(1)}</text>`;
    return s + '</svg>';
  }
  function fitBlock(r, title) {
    if (r.abstain) return `<div class="banner">Abstains: ${esc(r.reason)}</div>`;
    const ha = r.home_advantage;
    return `<div class="rt-kpis"><div class="k"><b>${r.n_matches}</b><span>matches used in ${r.n_teams} teams${r.excluded && (r.excluded.unknown_goals || r.excluded.invalid) ? ` (${r.excluded.unknown_goals + r.excluded.invalid} left out: score unknown or invalid)` : ''}</span></div>
      <div class="k"><b>${sg(ha)}</b><span>home advantage (log goals) ${ivs(r.home_advantage_interval)}</span></div>
      <div class="k"><b>${sg(r.rho, 3)}</b><span>low-score correction (rho)</span></div>
      <div class="k"><b>${r.effective_matches}</b><span>effective matches after time decay (${r.decay_per_day}/day)</span></div></div>
    <div class="sub" style="margin:8px 0">${esc(r.scale_note)} Intervals: ${r.interval ? Math.round(r.interval.level * 100) + '% bootstrap over matches, ' + r.interval.resamples + ' resamples' : 'not computed'}.</div>
    <div class="grid2"><div><div class="sub">Attack (right = scores more)</div>${forest(r.teams, 'attack')}</div><div><div class="sub">Defence (right = concedes less)</div>${forest(r.teams, 'defence')}</div></div>
    <table style="margin-top:10px"><thead><tr><th>#</th><th>Team</th><th class="rt-num">Matches</th><th class="rt-num">Attack</th><th class="rt-num">Defence</th><th class="rt-num">Net</th><th class="rt-num" title="above 1: faced stronger attacks than average">Opp. attack</th><th class="rt-num" title="above 1: faced leakier defences than average (easier for attacking numbers)">Opp. defence ease</th></tr></thead><tbody>
    ${r.teams.map(t => `<tr><td>${t.rank}</td><td>${esc(t.team)}</td><td class="rt-num">${t.matches}</td><td class="rt-num">${sg(t.attack)}<div class="sub">${ivs(t.attack_interval)}</div></td><td class="rt-num">${sg(t.defence)}<div class="sub">${ivs(t.defence_interval)}</div></td><td class="rt-num">${sg(t.net)}</td><td class="rt-num">${f(t.opp_attack_factor, 3)}</td><td class="rt-num">${f(t.opp_defence_factor, 3)}</td></tr>`).join('')}</tbody></table>`;
  }
  function adjBlock(a) {
    if (!a || a.abstain) return `<div class="banner">Abstains: ${esc((a && a.reason) || 'no adjustment available')}</div>`;
    const cell = (m) => `<td class="rt-num">${f(m.raw, 2)}</td><td class="rt-num">${m.adjusted == null ? '<span class="rt-unk" title="' + esc(m.reason || '') + '">unknown</span>' : m.adjusted.toFixed(2)}</td>`;
    return `<div class="sub">${esc(a.rule)} Season ${esc(a.season)}. Raw values are never replaced. Showing ${a.players.length} of ${a.n_players} League A players.</div>
    <div class="rt-scroll"><table><thead><tr><th rowspan="2">Player</th><th rowspan="2">Club</th><th rowspan="2" class="rt-num">Min</th><th rowspan="2" class="rt-num">Factor</th>${ADJ.map(k => `<th colspan="2" class="rt-num">${SHORT[k]}</th>`).join('')}${RAW_ONLY.map(k => `<th colspan="2" class="rt-num">${SHORT[k]}</th>`).join('')}</tr>
    <tr>${[...ADJ, ...RAW_ONLY].map(() => '<th class="rt-num">raw</th><th class="rt-num">adj.</th>').join('')}</tr></thead><tbody>
    ${a.players.map(p => `<tr><td>${esc(p.name)} <span class="sub">${esc(p.position)}</span></td><td>${esc(p.club || '')}</td><td class="rt-num">${p.minutes ?? '<span class="rt-unk">unknown</span>'}</td><td class="rt-num">${f(p.opp_defence_factor, 3)}</td>${[...ADJ, ...RAW_ONLY].map(k => cell(p.metrics[k])).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function realBlock(r) {
    if (!r.present) return `<div class="sub">${esc(r.note)}</div>`;
    return `<div class="sub">${r.n_fixtures} real fixtures in ${r.n_groups} competition-seasons; showing ${r.shown_groups}. Each is fitted on its own and abstains when the data cannot support a rating.</div>` + r.groups.map(g => `<div class="card" style="margin-top:10px"><h3>${esc(g.competition || g.dataset)} ${esc(g.season || '')} <span class="pill p-teal">real open data</span></h3>
      <div class="sub">Source ${esc(g.source)} · licence ${esc(g.licence)} · ${esc(g.attribution)} · ${g.n_fixtures} fixtures</div>${fitBlock(g)}</div>`).join('');
  }
  PY.register('ratings', 'Schedule-Adjusted Form', 61, 'Recruit', async () => {
    const o = await api('/ratings/overview'), s = o.synthetic;
    PY.shell('ratings', `${PY.head('Schedule-Adjusted Form', 'Team attack and defence ratings from results (Dixon-Coles), and how they would adjust a player\'s raw per-90 numbers')}
    <div class="rt-wrap"><div class="row" style="gap:8px"><span class="pill p-violet">${esc(o.evidence_labels.model)}</span><span class="pill p-violet">${esc(o.evidence_labels.adjustment)} (player adjustment)</span>${syn}</div>
      <div class="card"><h3>League A ratings <span class="pill p-gold">Synthetic sample</span></h3><div class="sub">${esc(s.label || s.reason || '')}</div>${s.abstain && !s.teams ? `<div class="banner">Abstains: ${esc(s.reason)}</div>` : fitBlock(s)}</div>
      <div class="card"><h3>Adjusting a player's raw per-90 numbers <span class="pill p-gold">Synthetic sample</span></h3>${adjBlock(s.player_adjustment)}</div>
      <div class="card"><h3>Real open fixtures <span class="pill p-teal">t_open, kept separate</span></h3><div class="sub">${esc(o.real.label)}</div>${realBlock(o.real)}</div>
      <div class="rt-note"><b>What this does not show</b><ul>${o.not_shown.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div></div>`);
  });
})();
