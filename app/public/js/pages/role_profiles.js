// TOOLS A / Role Profile Studio. Plug-in page: PY.register(key,label,order,group,fn).
(function () {
  if (!document.getElementById('toolsA-css')) { const l = document.createElement('link'); l.id = 'toolsA-css'; l.rel = 'stylesheet'; l.href = '/css/toolsA.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn } = PY;
  const ui = { profile: null, version: null, sel: null, spec: null, res: null, seq: 0 };
  const SHORT = { m_prog_passes: 'Prog. passes', m_aerials_won: 'Aerials won', m_def_actions: 'Def. actions', m_final_third_passes: 'Final-3rd passes', m_av90: 'AV/90' };
  function radar(res, player) {
    const used = res.metrics.filter(m => m.weight > 0); const n = used.length;
    if (n < 3) return '<div class="sub" style="padding:30px 0;text-align:center">Give at least three metrics a weight above zero to draw the radar.</div>';
    const W = 360, C = W / 2, R = 98, LO = -2.5, HI = 2.5, ang = (i) => -Math.PI / 2 + i * 2 * Math.PI / n;
    const pt = (i, f) => [C + Math.cos(ang(i)) * R * f, C - 4 + Math.sin(ang(i)) * R * f];
    const zf = (z) => Math.max(0, Math.min(1, (z - LO) / (HI - LO)));
    const wmax = Math.max(...used.map(m => m.weight));
    const poly = (fs) => fs.map((f, i) => pt(i, f).join(',')).join(' ');
    let s = `<svg viewBox="0 36 ${W} 270" width="100%" role="img" aria-label="Radar chart">`;
    for (const z of [-2, -1, 0, 1, 2]) s += `<polygon points="${poly(used.map(() => zf(z)))}" fill="none" stroke="rgba(255,255,255,${z === 0 ? .28 : .1})" ${z === 0 ? 'stroke-dasharray="3 3"' : ''}/>`;
    used.forEach((m, i) => { const [x, y] = pt(i, 1), [lx, ly] = pt(i, 1.2); s += `<line x1="${C}" y1="${C - 4}" x2="${x}" y2="${y}" stroke="rgba(255,255,255,.1)"/><text x="${lx}" y="${ly}" fill="#93A1B5" font-size="10" text-anchor="${Math.abs(lx - C) < 8 ? 'middle' : lx > C ? 'start' : 'end'}" dominant-baseline="middle">${SHORT[m.key]}${m.direction === 'lower' ? ' (low=good)' : ''}</text>`; });
    s += `<polygon points="${poly(used.map(m => 0.15 + 0.85 * m.weight / wmax))}" fill="rgba(167,139,250,.12)" stroke="#A78BFA" stroke-width="1.5" stroke-dasharray="5 3"/>`;
    s += `<polygon points="${poly(used.map(m => zf(res.pool.medians_z[m.key])))}" fill="rgba(147,161,181,.10)" stroke="#93A1B5" stroke-width="1.5"/>`;
    if (player) { s += `<polygon points="${poly(used.map(m => zf(player.z[m.key])))}" fill="rgba(52,211,181,.22)" stroke="#34D3B5" stroke-width="2.2"/>`; used.forEach((m, i) => { const [x, y] = pt(i, zf(player.z[m.key])); s += `<circle cx="${x}" cy="${y}" r="3" fill="#34D3B5"><title>${esc(SHORT[m.key])}: z ${player.z[m.key]}</title></circle>`; }); }
    return s + '</svg>';
  }
  const specFromUi = () => ({ metrics: ui.spec.metrics.map(m => ({ ...m })), min_minutes: ui.spec.min_minutes });
  let timer = null;
  function live() { clearTimeout(timer); timer = setTimeout(async () => { const my = ++ui.seq; try { const r = await api('/roleprofiles/preview', specFromUi()); if (my !== ui.seq) return; ui.res = r; drawResults(); } catch (e) { msg($('#rp-err'), e); } }, 120); }
  function drawResults() {
    const r = ui.res; if (!r) return;
    const top = Math.max(0.01, ...r.ranked.map(x => Math.abs(x.score)));
    if (!r.ranked.find(x => x.player_id === ui.sel)) ui.sel = r.ranked[0]?.player_id || null;
    const sel = r.ranked.find(x => x.player_id === ui.sel);
    $('#rp-list').innerHTML = r.abstain ? `<div class="banner">Abstains: ${esc(r.abstain_reason)}</div>` : `<table class="ta-rank"><tr><th>#</th><th>Player</th><th>Club</th><th>Min</th><th>Weighted z</th></tr>${r.ranked.slice(0, 14).map(x => `<tr class="click ${x.player_id === ui.sel ? 'sel' : ''}" data-p="${x.player_id}"><td>${x.rank}</td><td>${esc(x.name)}</td><td class="mut">${esc(x.club || '')}</td><td>${x.minutes}</td><td><div class="sc"><div class="bar"><i style="width:${Math.max(3, 50 + 50 * x.score / top)}%;${x.score < 0 ? 'background:linear-gradient(90deg,#F2B84B,#FF6B6B)' : ''}"></i></div><span>${x.score > 0 ? '+' : ''}${x.score.toFixed(2)}</span></div></td></tr>`).join('')}</table>`;
    $('#rp-count').innerHTML = `<span class="pill p-teal">${r.n_eligible} scored</span> <span class="pill p-gold">${r.insufficient.length} insufficient evidence</span> <span class="pill">pool ${r.n_pool} CBs · ${esc(r.season)}</span>`;
    $('#rp-insuff').innerHTML = r.insufficient.length ? r.insufficient.slice(0, 15).map(x => `<div><b>${esc(x.name)}</b> <span class="mut">${x.minutes ?? '–'} min</span><br>${esc(x.reasons[0])}</div>`).join('') + (r.insufficient.length > 15 ? `<div>+${r.insufficient.length - 15} more</div>` : '') : '<span class="sub">None.</span>';
    $('#rp-radar').innerHTML = radar(r, sel);
    $('#rp-who').textContent = sel ? `${sel.name} · rank ${sel.rank}` : 'No player scored';
    document.querySelectorAll('#rp-list tr.click').forEach(tr => tr.onclick = () => { ui.sel = tr.dataset.p; drawResults(); });
  }
  PY.register('roleprofiles', 'Role Profiles', 15, 'Recruit', async () => {
    const [profiles, meta] = await Promise.all([api('/roleprofiles'), api('/roleprofiles/metrics')]);
    const p = profiles.find(x => x.id === ui.profile) || profiles[0];
    const canWrite = PY.me() !== 'u_s1' && PY.me() !== 'u_s2' && PY.me() !== 'u_hc' && PY.me() !== 'u_ad';
    if (!p) { PY.shell('roleprofiles', PY.head('Role Profile Studio', 'No profiles yet') + '<div class="card"><div class="form"><label>Name<input id="np"></label><button class="btn" id="npb">Create</button></div><div id="rp-err"></div></div>');
      $('#npb').onclick = async () => { try { const x = await api('/roleprofiles', { name: $('#np').value, metrics: meta.metrics.map(m => ({ key: m.key, direction: 'higher', weight: 20 })) }); ui.profile = x.id; PY.render(); } catch (e) { msg($('#rp-err'), e); } }; return; }
    if (ui.profile !== p.id) { ui.profile = p.id; ui.version = null; ui.spec = null; }
    const vs = p.versions, cur = vs[vs.length - 1], shown = vs.find(v => v.version === ui.version) || cur;
    ui.version = shown.version;
    ui.spec = { metrics: meta.metrics.map(m => shown.metrics.find(x => x.key === m.key) || { key: m.key, direction: 'higher', weight: 0 }), min_minutes: shown.min_minutes };
    const locked = cur.status === 'locked';
    PY.shell('roleprofiles', `<div class="top"><div><h1>Role Profile Studio</h1><div class="sub">Define what a role needs as weighted metrics, then rank the centre-back pool. Players without enough evidence are listed apart, never scored as zero.</div></div><div class="row" style="gap:8px"><span class="pill p-violet" title="Evidence label">${esc(p.evidence_label)}</span>${syn}</div></div>
    <div class="ta-wrap"><div class="ta-bar ta-noprint"><select id="rp-sel">${profiles.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <div class="ta-chips">${vs.map(v => `<span class="ta-chip ${v.version === shown.version ? 'on' : ''}" data-v="${v.version}">v${v.version} ${v.status === 'locked' ? 'locked' : 'draft'}</span>`).join('')}</div>
      <span class="pill ${shown.status === 'locked' ? 'p-teal' : 'p-gold'}">${shown.status === 'locked' ? 'Locked ' + PY.dt(shown.locked_at) : 'Draft: not locked'}</span>${shown.lock_hash ? `<span class="hash" title="Lock hash">${shown.lock_hash.slice(0, 14)}…</span>` : ''}
      <span class="grow"></span><input id="np" placeholder="New profile name" size="18"><button class="btn ghost" id="npb">New profile</button></div>
    <div class="ta-cols rp">
      <div class="card"><h3>Weights</h3>${ui.spec.metrics.map((m, i) => `<div class="ta-slider ${m.weight ? '' : 'off'}" data-i="${i}"><div class="lab"><span>${esc(meta.metrics[i].label)}</span><select class="dir"><option value="higher" ${m.direction === 'higher' ? 'selected' : ''}>higher is better</option><option value="lower" ${m.direction === 'lower' ? 'selected' : ''}>lower is better</option></select><b class="wv">${m.weight}</b></div><input class="w" type="range" min="0" max="100" step="5" value="${m.weight}"></div>`).join('')}
        <div class="ta-slider"><div class="lab"><span>Minutes threshold</span><b id="mmv">${ui.spec.min_minutes}</b></div><input id="mm" type="range" min="0" max="2500" step="50" value="${ui.spec.min_minutes}"></div>
        <div class="ta-bar ta-noprint" style="margin-top:6px">${canWrite ? (locked && shown.version === cur.version ? '<button class="btn" id="rp-new">Save as new version</button>' : shown.version !== cur.version ? '<button class="btn" id="rp-new">Save as new version</button>' : '<button class="btn ghost" id="rp-save">Save draft</button>' + (PY.me() === 'u_sd' ? '<button class="btn" id="rp-lock">Lock v' + cur.version + '</button>' : '<span class="sub">Locking needs the Sporting Director.</span>')) : '<span class="sub">Your role can explore weights but not save.</span>'}</div><div id="rp-err"></div>
        <p class="sub" style="margin-top:8px">${locked ? 'v' + cur.version + ' is locked and never changes. Saving creates the next draft.' : 'Draft versions can be saved over. Lock freezes it with a hash.'}</p></div>
      <div class="card"><div class="ta-bar" style="justify-content:space-between"><h3 style="margin:0">Ranked centre-backs</h3><div id="rp-count"></div></div><div class="ta-card-scroll" id="rp-list" style="margin-top:8px;max-height:330px"></div></div>
      <div class="card"><h3>Radar: <span id="rp-who" class="mut"></span></h3><div id="rp-radar"></div>
        <div class="ta-legend"><span><i style="background:#34D3B5"></i>Selected player</span><span><i style="background:#93A1B5"></i>Pool median</span><span><i style="background:#A78BFA"></i>Profile emphasis</span></div>
        <p class="sub" style="margin-top:8px">Axes are z-scores (centre ring = pool average, range -2.5 to +2.5). Profile emphasis shows relative weights, not a target value.</p></div></div>
    <div class="card"><h3>Insufficient evidence <span class="sub">(below the minutes threshold or missing a weighted metric; not scored)</span></h3><div class="ta-insuff" id="rp-insuff"></div></div>
    <div class="sub">Synthetic data. Weighted z-scores rank a pool; they are not a forecast and have not been validated on real football data.</div></div>`);
    $('#rp-sel').onchange = (e) => { ui.profile = e.target.value; ui.version = null; ui.res = null; PY.render(); };
    document.querySelectorAll('.ta-chip').forEach(c => c.onclick = () => { ui.version = Number(c.dataset.v); PY.render(); });
    document.querySelectorAll('.ta-slider[data-i]').forEach(el => { const i = Number(el.dataset.i), m = ui.spec.metrics[i];
      el.querySelector('.w').oninput = (e) => { m.weight = Number(e.target.value); el.querySelector('.wv').textContent = m.weight; el.classList.toggle('off', !m.weight); live(); };
      el.querySelector('.dir').onchange = (e) => { m.direction = e.target.value; live(); }; });
    $('#mm').oninput = (e) => { ui.spec.min_minutes = Number(e.target.value); $('#mmv').textContent = e.target.value; live(); };
    $('#npb').onclick = async () => { try { const x = await api('/roleprofiles', { name: $('#np').value, ...specFromUi() }); ui.profile = x.id; ui.version = null; PY.render(); } catch (e) { msg($('#rp-err'), e); } };
    const act = (id, fn) => { const b = $(id); if (b) b.onclick = async () => { try { await fn(); ui.version = null; PY.render(); } catch (e) { msg($('#rp-err'), e); } }; };
    act('#rp-save', () => api(`/roleprofiles/${p.id}/edit`, specFromUi()));
    act('#rp-new', () => api(`/roleprofiles/${p.id}/edit`, specFromUi()));
    act('#rp-lock', async () => { await api(`/roleprofiles/${p.id}/edit`, specFromUi()); await api(`/roleprofiles/${p.id}/lock`, {}); });
    ui.res = null; ui.seq++; const my = ui.seq; ui.res = await api('/roleprofiles/preview', specFromUi()); if (my === ui.seq) drawResults();
  });
})();
