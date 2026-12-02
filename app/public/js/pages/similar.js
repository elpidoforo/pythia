// Similar Player Finder: per-90 profiles z-scored within position and league group, ranked by cosine similarity. Synthetic players only.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn } = PY;
  const ui = { id: null, k: 5, min: 900 };
  const SHORT = { m_prog_passes: 'Prog. passes', m_aerials_won: 'Aerials won', m_def_actions: 'Def. actions', m_final_third_passes: 'Final-3rd passes', m_av90: 'AV/90' };
  const zs = (v) => (v == null ? '<span class="rt-unk">unknown</span>' : (v > 0 ? '+' : '') + v.toFixed(2));
  function result(r) {
    if (r.abstain) return `<div class="banner">Abstains: ${esc(r.reason)}</div>`;
    const keys = r.metrics, t = r.target;
    return `<div class="sub">${esc(t.name)} · ${esc(t.position)} · ${esc(t.league || '')} · ${t.minutes} min. Values are z-scores within position and league group.</div>
    <table style="margin-top:8px"><thead><tr><th>#</th><th>Player</th><th>League</th><th class="rt-num">Min</th><th class="rt-num">Cosine</th>${keys.map(k => `<th class="rt-num">${SHORT[k]}<div class="sub">z (raw)</div></th>`).join('')}</tr></thead><tbody>
    <tr style="background:rgba(52,211,181,.1)"><td></td><td><b>${esc(t.name)}</b> <span class="sub">selected</span></td><td>${esc(t.league || '')}</td><td class="rt-num">${t.minutes}</td><td class="rt-num">-</td>${keys.map(k => `<td class="rt-num">${zs(t.z[k])}<div class="sub">(${t.raw[k]})</div></td>`).join('')}</tr>
    ${r.neighbours.map(n => `<tr><td>${n.rank}</td><td>${esc(n.name)}<div class="sub">${esc(n.club || '')}</div></td><td>${esc(n.league || '')}${n.cross_league ? ' <span class="pill p-gold" title="Different league: league strength is ignored">cross-league</span>' : ''}</td><td class="rt-num">${n.minutes}</td>
      <td class="rt-num"><span class="rt-bar" style="width:${Math.max(2, Math.round(Math.max(0, n.similarity) * 50))}px"></span> ${n.similarity.toFixed(3)}</td>${keys.map(k => `<td class="rt-num">${zs(n.z[k])}<div class="sub">(${n.raw[k]})</div></td>`).join('')}</tr>`).join('')}</tbody></table>
    ${r.notes.map(n => `<div class="sub" style="margin-top:6px">${esc(n)}</div>`).join('')}`;
  }
  function excluded(list) {
    if (!list.length) return '<span class="sub">None.</span>';
    return `<div class="ta-insuff" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px 14px;font-size:12px">${list.slice(0, 18).map(x => `<div style="padding:5px 8px;border-radius:8px;border:1px dashed rgba(242,184,75,.35);color:var(--mut)"><b style="color:var(--text)">${esc(x.name)}</b> ${x.minutes ?? 'unknown'} min<br>${esc(x.reasons[0])}</div>`).join('')}</div>${list.length > 18 ? `<div class="sub">+${list.length - 18} more not shown</div>` : ''}`;
  }
  PY.register('similar', 'Similar Players', 62, 'Recruit', async () => {
    const o = await api('/similar/overview?min_minutes=' + ui.min), usable = o.players.filter(p => p.usable);
    if (!usable.find(p => p.id === ui.id)) ui.id = (o.example && o.example.player_id) || (usable[0] && usable[0].id) || null;
    PY.shell('similar', `${PY.head('Similar Player Finder', 'Find players with a similar per-90 profile, standardised within position and league group')}
    <div class="rt-wrap"><div class="row" style="gap:8px"><span class="pill p-violet">${esc(o.evidence_label)}</span>${syn}</div>
      <div class="card"><div class="rt-ctl"><label>Player <select id="sm-p">${usable.map(p => `<option value="${esc(p.id)}" ${p.id === ui.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.position)}, ${esc(p.league_group || '')})</option>`).join('')}</select></label>
        <label>Neighbours <select id="sm-k">${[3, 5, 8, 12].map(k => `<option ${k === ui.k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label>Minimum minutes <input id="sm-m" type="number" min="0" max="5000" step="100" value="${ui.min}" style="width:90px"></label>
        <span class="pill p-teal">${o.n_usable} comparable</span><span class="pill p-gold">${o.n_excluded} not scored</span><span class="pill">${esc(o.season)}</span></div><div id="sm-err"></div></div>
      <div class="card"><h3>Most similar players</h3><div id="sm-res"><div class="sub">Loading</div></div></div>
      <div class="card"><h3>Not scored <span class="sub">(below the minutes threshold, a missing metric, or a group too small to standardise; never scored as zero)</span></h3>${excluded(o.excluded)}</div>
      <div class="rt-note"><b>What this does not show</b><ul>${o.not_shown.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div></div>`);
    const run = async () => { try { msg($('#sm-err'), null); const r = await api(`/similar?player_id=${encodeURIComponent(ui.id)}&k=${ui.k}&min_minutes=${ui.min}`); $('#sm-res').innerHTML = result(r); } catch (e) { msg($('#sm-err'), e); } };
    $('#sm-p').onchange = (e) => { ui.id = e.target.value; run(); };
    $('#sm-k').onchange = (e) => { ui.k = Number(e.target.value); run(); };
    $('#sm-m').onchange = (e) => { const v = Math.max(0, Math.min(5000, Math.round(Number(e.target.value) || 0))); ui.min = v; PY.render(); };
    if (ui.id) run(); else $('#sm-res').innerHTML = '<div class="banner">Abstains: no player meets the evidence rules at this minutes threshold.</div>';
  });
})();
