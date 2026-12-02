// TOOLS B / Squad Succession (module 71). Contract expiry waterfall, depth by position, wage constraint (unknown stays unknown), what-if.
(function () {
  if (!document.getElementById('toolsB-css')) { const l = document.createElement('link'); l.id = 'toolsB-css'; l.rel = 'stylesheet'; l.href = '/css/toolsB.css'; document.head.appendChild(l); }
  const { $, esc, api, msg } = PY;
  const POSC = { GK: '#F2B84B', CB: '#34D3B5', FB: '#6EA8FF', CM: '#A78BFA', ST: '#FF8FA3' };
  const ui = { minDepth: '', rm: new Set(), add: [], wo: {}, result: null, candPos: 'CB', cands: [] };
  const eur = (n) => n == null ? 'unknown' : '€' + Math.round(n).toLocaleString();
  function totalText(t) { if (!t) return 'n/a'; if (t.kind === 'known') return eur(t.low); if (t.kind === 'range') return `${eur(t.low)} to ${eur(t.high)}`; return `unknown (at least ${eur(t.at_least)})`; }
  function waterfall(d) {
    const W = 700, H = 280, L = 40, B = 36, T = 14, R = 12, ss = d.waterfall.seasons, P = d.positions.map(p => p.position);
    const totals = ss.map((_, i) => P.reduce((a, p) => a + d.waterfall.by_position[p][i], 0)), max = Math.max(3, ...totals), bw = (W - L - R) / ss.length, y = (v) => T + (H - T - B) * (1 - v / max);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Contract expiries by season, stacked by position">`;
    for (let g = 0; g <= max; g += Math.ceil(max / 5)) s += `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" stroke="rgba(255,255,255,.08)"/><text x="${L - 6}" y="${y(g) + 3}" text-anchor="end" fill="#93A1B5" font-size="10">${g}</text>`;
    ss.forEach((sn, i) => { let acc = 0; const x = L + i * bw + bw * 0.18, w = bw * 0.64;
      P.forEach(p => { const v = d.waterfall.by_position[p][i]; if (!v) return; const y1 = y(acc + v), h = y(acc) - y1; s += `<rect x="${x}" y="${y1}" width="${w}" height="${h - 1}" rx="3" fill="${POSC[p]}" opacity=".92"><title>${sn} ${p}: ${v} contract(s) end</title></rect>${h > 13 ? `<text x="${x + w / 2}" y="${y1 + h / 2 + 3}" text-anchor="middle" font-size="10" fill="#04141A" font-weight="700">${v}</text>` : ''}`; acc += v; });
      s += `<text x="${x + w / 2}" y="${y(acc) - 5}" text-anchor="middle" font-size="11" fill="#EAF0F8" font-weight="600">${acc || ''}</text><text x="${x + w / 2}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#93A1B5">${sn}</text>`; });
    s += '</svg>';
    return s + `<div class="tb-legend">${P.map(p => `<span><i style="background:${POSC[p]}"></i>${p}</span>`).join('')}<span>Bars = contracts ending in that season (1 Jul to 30 Jun).</span><span>Not on the chart: ${d.waterfall.later} later than ${ss[4]}, ${d.waterfall.lapsed} lapsed, ${d.waterfall.unknown_contract} with no contract date</span></div>`;
  }
  function depth(d) {
    const byId = Object.fromEntries(d.players.map(p => [p.id, p]));
    return `<div class="tb-depth">${d.positions.map(p => {
      const ps = p.players.map(id => byId[id]).sort((a, b) => (b.under_contract_next_season - a.under_contract_next_season) || String(b.contract_end).localeCompare(String(a.contract_end)));
      const added = (ui.result?.added || []).filter(a => a.position === p.position);
      return `<div class="tb-drow ${p.flagged ? 'flag' : ''}"><div class="pos">${p.position}<small>${p.count_now} now · ${p.count_next_season} next season${p.flagged ? ` · <span class="tb-bad">short by ${p.shortfall}</span>` : ''}<br>need ${p.min_required}</small></div>
      <div class="tb-slots">${ps.map(x => `<div class="tb-slot b-${x.age_band} ${x.under_contract_next_season ? '' : 'nonext'} ${ui.rm.has(x.id) ? 'rm' : ''}" data-rm="${x.id}" title="Click to toggle remove in the what-if. Age ${x.age_next_season} next season (${x.age_band}). ${x.under_contract_next_season ? 'Under contract next season' : 'Contract ends before next season'}."><b>${esc(x.name.replace('Squad Player', 'SP'))}</b><span>${esc(x.contract_end || 'no date')} · ${x.age_next_season.toFixed(0)}y · ${x.wage_status === 'hidden' ? 'wage hidden' : x.wage_eur == null ? 'wage unknown' : eur(x.wage_eur)}</span></div>`).join('')}
      ${added.map(a => `<div class="tb-slot add"><b>+ ${esc(a.name)}</b><span>target (assumed signing)</span></div>`).join('')}
      ${Array.from({ length: Math.max(0, p.shortfall - added.length) }, () => '<div class="tb-gap">open slot</div>').join('')}</div></div>`; }).join('')}</div>
      <div class="tb-legend"><span><i style="background:var(--blue)"></i>developing (21 or under)</span><span><i style="background:var(--teal)"></i>prime (22-28)</span><span><i style="background:var(--gold)"></i>ageing watch (29-31)</span><span><i style="background:var(--red)"></i>decline risk (32+)</span><span>Dashed = contract ends before next season. Ages are at 1 July next season.</span></div>`;
  }
  function whatifHtml(d) {
    const r = ui.result;
    return `<div class="card"><h3>What-if</h3><p class="sub">Click player chips in the depth chart to remove them. Pick a target from the pool to add. Nothing is saved.</p>
    <div class="form"><label>Target position<select id="cp">${['GK', 'CB', 'FB', 'CM', 'ST'].map(p => `<option ${ui.candPos === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label><label>Target<select id="ct">${ui.cands.map(c => `<option value="${c.id}">${esc(c.name)} · ${c.age.toFixed(0)}y · ${c.wage_eur == null ? 'wage unknown' : eur(c.wage_eur)}</option>`).join('')}</select></label>
    <label>Wage scenario €/yr (optional)<input id="cw" type="number" min="0" style="width:120px"></label><button class="btn ghost" id="ca">Add target</button><button class="btn" id="cr">Reset</button></div>
    <div class="tb-chips" style="margin-top:8px">${[...ui.rm].map(id => `<span class="pill p-red">remove ${esc(id)}</span>`).join('')}${ui.add.map(id => `<span class="pill p-teal">add ${esc(id)}</span>`).join('') || ''}${!ui.rm.size && !ui.add.length ? '<span class="sub">No changes yet.</span>' : ''}</div><div id="e3"></div>
    ${r ? `<table style="margin-top:10px"><tr><th>Position</th><th>Next season before</th><th>After</th><th>Need</th></tr>${r.delta.map(x => `<tr><td>${x.position}</td><td>${x.before}${x.flagged_before ? ' <span class="pill p-red">short</span>' : ''}</td><td>${x.after}${x.flagged_after ? ' <span class="pill p-red">short</span>' : ' <span class="pill p-teal">ok</span>'}</td><td>${x.min_required}</td></tr>`).join('')}</table>
    <table style="margin-top:8px"><tr><th>Wages next season</th><th>Before</th><th>After</th></tr><tr><td>Total</td><td>${esc(totalText(r.before.wages.next_season?.total))}</td><td>${esc(totalText(r.after.wages.next_season?.total))}</td></tr><tr><td>Unknown wages</td><td>${r.before.wages.next_season?.unknown_count ?? '-'}</td><td>${r.after.wages.next_season?.unknown_count ?? '-'}</td></tr><tr><td>Budget check</td><td class="sub">${esc(r.before.wages.budget_check_next_season?.text || '')}</td><td class="sub">${esc(r.after.wages.budget_check_next_season?.text || '')}</td></tr></table>
    ${r.added.map(a => `<div class="sub">${esc(a.name)}: ${esc(a.assumption)}</div>`).join('')}` : ''}</div>`;
  }
  async function runWhatIf() { if (!ui.rm.size && !ui.add.length) { ui.result = null; return; } ui.result = await api('/succession/whatif', { remove: [...ui.rm], add: ui.add, wage_overrides: ui.wo }); }
  async function page() {
    const d = await api('/succession' + (ui.minDepth !== '' ? '?min_depth=' + ui.minDepth : '')); ui.cands = await api('/succession/candidates?position=' + ui.candPos);
    try { await runWhatIf(); } catch (e) { ui.result = null; ui.err = e; }
    const w = d.wages, nx = w.next_season, flagged = d.positions.filter(p => p.flagged), s = d.settings, vc = w.budget_check_next_season;
    PY.shell('succession', `${PY.head('Squad Succession', `${esc(d.club.name)} · ${esc(d.club.competition)} · now ${d.current_season}, next ${d.next_season}`)}
    <div class="tb-kpis"><div class="card kpi"><b>${d.players.length}</b><span>Players on the books</span></div><div class="card kpi"><b class="${flagged.length ? 'tb-bad' : 'tb-ok'}">${flagged.length}</b><span>Positions short next season (${flagged.map(p => p.position).join(', ') || 'none'})</span></div>
      <div class="card kpi"><b>${d.players.filter(p => p.under_contract_next_season).length}</b><span>Under contract for ${d.next_season}</span></div><div class="card kpi"><b style="font-size:17px;line-height:30px">${w.hidden ? 'hidden' : esc(totalText(nx.total))}</b><span>Wages ${d.next_season}${w.hidden ? ' (needs fees permission)' : nx.unknown_count ? ` · ${nx.unknown_count} wage(s) unknown` : ''}</span></div></div>
    <div class="card"><div class="form"><label>Minimum players under contract next season (all positions)<input id="md" type="number" min="0" max="15" value="${ui.minDepth}" placeholder="per position: ${['GK', 'CB', 'FB', 'CM', 'ST'].map(p => p + ' ' + s.min_depth[p]).join(', ')}" style="width:300px"></label>
      <label>Wage budget €/yr (blank = unknown)<input id="wb" type="number" min="0" value="${s.wage_budget_eur ?? ''}" ${d.can_edit ? '' : 'disabled'}></label><label>Assume unknown wage low €<input id="al" type="number" min="0" value="${s.assume_low_eur ?? ''}" style="width:110px" ${d.can_edit ? '' : 'disabled'}></label><label>high €<input id="ah" type="number" min="0" value="${s.assume_high_eur ?? ''}" style="width:110px" ${d.can_edit ? '' : 'disabled'}></label>
      ${d.can_edit ? '<button class="btn" id="sv">Save budget</button>' : ''}<button class="btn ghost" id="ap">Apply depth rule</button></div><div id="e1"></div>
      <div class="sub" style="margin-top:6px">${w.hidden ? esc(w.note) : `Budget check for ${d.next_season}: <b class="${vc.state === 'over' ? 'tb-bad' : vc.state === 'within' ? 'tb-ok' : 'tb-warnc'}">${esc(vc.text)}</b> The assumption range is your input, not data; leave it blank and the total stays unknown.`}</div></div>
    <div class="tb-split"><div class="card"><h3>Contract expiry waterfall</h3>${waterfall(d)}</div><div class="card"><h3>Age-curve risk bands</h3><table><tr><th>Pos</th>${d.age_bands.map(b => `<th>${b.band.replace('-', ' ')}</th>`).join('')}</tr>${d.positions.map(p => `<tr><td>${p.position}</td>${d.age_bands.map(b => `<td>${p.bands[b.band] || '·'}</td>`).join('')}</tr>`).join('')}</table><div class="sub" style="margin-top:8px">${esc(d.age_note)}</div></div></div>
    <div class="tb-split"><div class="card"><h3>Depth chart by position</h3>${depth(d)}</div>${whatifHtml(d)}</div>`);
    wire(d);
  }
  function wire(d) {
    const rerun = () => page();
    $('#ap').onclick = () => { ui.minDepth = $('#md').value; rerun(); };
    if ($('#sv')) $('#sv').onclick = async () => { try { const v = (id) => $(id).value === '' ? null : Number($(id).value); await api('/succession/settings', { wage_budget_eur: v('#wb'), assume_low_eur: v('#al'), assume_high_eur: v('#ah') }); rerun(); } catch (e) { msg($('#e1'), e); } };
    document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const id = b.dataset.rm; ui.rm.has(id) ? ui.rm.delete(id) : ui.rm.add(id); rerun(); });
    $('#cp').onchange = (e) => { ui.candPos = e.target.value; rerun(); };
    $('#ca').onclick = () => { const id = $('#ct').value; if (id && !ui.add.includes(id)) { ui.add.push(id); if ($('#cw').value !== '') ui.wo[id] = Number($('#cw').value); } rerun(); };
    $('#cr').onclick = () => { ui.rm = new Set(); ui.add = []; ui.wo = {}; ui.result = null; rerun(); };
    if (ui.err) { msg($('#e3'), ui.err); ui.err = null; }
  }
  PY.register('succession', 'Squad Succession', 45, 'Decide', page);
})();
