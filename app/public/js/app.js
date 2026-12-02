'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const USERS = [['u_sd', 'Sporting Director'], ['u_an', 'Analyst'], ['u_s1', 'Scout 1'], ['u_s2', 'Scout 2'], ['u_hc', 'Head Coach'], ['u_ad', 'Admin']];
const me = () => (document.cookie.match(/pythia_user=([^;]+)/) || [])[1] || 'u_sd';
async function api(path, body, method) {
  const r = await fetch('/api' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': me() }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!r.ok) { const e = new Error(j.error || r.statusText); e.data = j; throw e; } return j;
}
const NAV = []; // filled by PY.register: [key, label, order, group]
const BASE = [['home', 'Home', 0, 'Start'], ['brief', 'Brief Builder', 10, 'Recruit'], ['scouting', 'Scouting', 20, 'Recruit'], ['forecast', 'Forecast & Fees', 30, 'Decide'], ['decisions', 'Funnel & Decisions', 40, 'Decide'], ['vortex', 'Recruitment Vortex', 50, 'Recruit'], ['sources', 'Sources & Rights', 60, 'Data'], ['ledger', 'Validation Ledger', 70, 'Prove'], ['chat', 'Pythia Chat', 90, 'Start']];
BASE.forEach(b => NAV.push(b));
const syn = '<span class="syn">Synthetic sample</span>';
let state = { brief: null, player: null };
const pages = {};
const msg = (el, e) => { el.innerHTML = e ? `<div class="err">${esc(e.message)}${e.data?.missing ? ' — missing: ' + e.data.missing.join(', ') : ''}${e.data?.reasons ? ' — ' + e.data.reasons.join('; ') : ''}</div>` : ''; };
function shell(route, inner) {
  $('#app').innerHTML = `<aside class="side"><img src="/logo_full.svg" alt="Pythia">${[...NAV].sort((a, b) => a[2] - b[2]).map(([k, l, , g]) => `<a class="nav ${k === route ? 'on' : ''}" href="#/${k}" title="${esc(g || '')}"><i></i><span>${l}</span></a>`).join('')}
  <div style="margin-top:auto"><div class="sub">Viewing as</div><select id="who">${USERS.map(([id, n]) => `<option value="${id}" ${id === me() ? 'selected' : ''}>${n}</option>`).join('')}</select></div></aside><main class="main" id="main">${inner}</main>`;
  $('#who').onchange = (e) => { document.cookie = 'pythia_user=' + e.target.value + ';path=/'; render(); };
}
const head = (t, s) => `<div class="top"><div><h1>${t}</h1><div class="sub">${s || ''}</div></div>${syn}</div>`;
const dt = (s) => s ? new Date(s).toLocaleString() : '—';

pages.home = async () => {
  const [g, briefs, a] = await Promise.all([api('/guide'), api('/briefs'), api('/audit')]);
  const pl = await api('/players');
  shell('home', `${head('Welcome to Pythia', 'Independent football recruitment intelligence — concept build')}
  <div class="card"><h3>Mission</h3><p>${esc(g.mission)}</p><div class="sub">${esc(g.note)}</div></div>
  <div class="grid3"><div class="card kpi"><b>${briefs.length}</b><span>Briefs</span></div><div class="card kpi"><b>${pl.length}</b><span>Centre-backs in demo pool</span></div><div class="card kpi"><b>${a.verify.ok ? 'Intact' : 'BROKEN'}</b><span>Audit chain (${a.events.length} recent events)</span></div></div>
  <div class="card"><h3>Your missions (${esc(g.role.replace('_', ' '))})</h3>${g.missions.map(m => `<p><a class="pill p-teal" href="${m.href}">${esc(m.title)}</a></p>`).join('') || '<span class="sub">None for this role.</span>'}</div>
  <div class="banner">Everything in this workspace is synthetic demo data. The guide and chat are scripted, not a live AI model. Forecast scores shown are not evidence the method works on real football data.</div>`);
};

pages.brief = async () => {
  const [briefs, targets, clubs] = await Promise.all([api('/briefs'), api('/targets'), api('/clubs')]);
  const b = briefs.find(x => x.id === state.brief) || briefs[0]; if (b) state.brief = b.id;
  const cur = b?.current, sp = cur?.spec || {};
  shell('brief', `${head('Brief Builder', 'Lock a brief, version it, then seal the club list')}
  <div class="card"><h3>New brief</h3><div class="form"><label>Title<input id="nt" value="Centre-back, first team"></label><label>Role<input id="nr" value="CB" size="4"></label><button class="btn" id="nb">Create</button></div><div id="e1"></div></div>
  ${b ? `<div class="card"><h3>${esc(b.title)} <span class="pill ${cur.status === 'locked' ? 'p-teal' : 'p-gold'}">v${cur.version} ${cur.status === 'locked' ? 'locked' : 'draft'}</span></h3>
   <div class="form"><label>Success target<select id="st"><option value="">— unresolved —</option>${Object.entries(targets).map(([k, t]) => `<option value="${k}" ${sp.success_target === k ? 'selected' : ''}>${k}: ${t.label}</option>`).join('')}</select></label>
   <label>Budget €<input id="bu" type="number" value="${sp.budget_eur ?? ''}"></label><label>Max age<input id="ag" type="number" value="${sp.age_max ?? ''}" style="width:80px"></label><label>Wage ceiling €/yr<input id="wc" type="number" value="${sp.wage_ceiling_eur ?? ''}"></label>
   <button class="btn ghost" id="sv">${cur.status === 'locked' ? 'Save as new version' : 'Save draft'}</button><button class="btn" id="lk">Lock</button></div><div id="e2"></div>
   <p class="sub">Locked versions are never edited. Editing creates a new draft version. Lock requires success target, budget and max age.</p>
   <table><tr><th>Version</th><th>Status</th><th>Locked at</th><th>Hash</th></tr>${b.versions.map(v => `<tr><td>v${v.version}</td><td>${v.status}</td><td>${dt(v.locked_at)}</td><td class="hash">${esc(v.lock_hash || '—')}</td></tr>`).join('')}</table></div>
   <div class="card"><h3>Sealed club list</h3>${b.club_list ? `<p class="sub">Sealed ${dt(b.club_list.sealed_at)} · <span class="hash">${b.club_list.seal_hash}</span></p><p>${JSON.parse(b.club_list.clubs).map(c => `<span class="pill">${esc(c)}</span>`).join(' ')}</p>` : '<p class="sub">Not sealed. Requires a locked brief.</p>'}
   <div class="form"><label>Pick clubs (multi-select)<select id="cl" multiple size="6">${clubs.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.competition)}</option>`).join('')}</select></label><button class="btn" id="sl">Seal list</button></div><div id="e3"></div></div>` : ''}`);
  $('#nb').onclick = async () => { try { const n = await api('/briefs', { title: $('#nt').value, role: $('#nr').value }); state.brief = n.id; render(); } catch (e) { msg($('#e1'), e); } };
  if (!b) return;
  const num = (id) => $(id).value === '' ? null : Number($(id).value);
  $('#sv').onclick = async () => { try { await api(`/briefs/${b.id}/edit`, { spec: { success_target: $('#st').value || null, budget_eur: num('#bu'), age_max: num('#ag'), wage_ceiling_eur: num('#wc') } }); render(); } catch (e) { msg($('#e2'), e); } };
  $('#lk').onclick = async () => { try { await api(`/briefs/${b.id}/edit`, { spec: { success_target: $('#st').value || null, budget_eur: num('#bu'), age_max: num('#ag'), wage_ceiling_eur: num('#wc') } }); await api(`/briefs/${b.id}/lock`, {}); render(); } catch (e) { msg($('#e2'), e); } };
  $('#sl').onclick = async () => { try { await api(`/briefs/${b.id}/club-list`, { clubs: [...$('#cl').selectedOptions].map(o => o.value) }); render(); } catch (e) { msg($('#e3'), e); } };
};

pages.scouting = async () => {
  const [briefs, players] = await Promise.all([api('/briefs'), api('/players')]);
  const b = briefs.find(x => x.id === state.brief) || briefs[0]; if (b) state.brief = b.id;
  const pid = state.player || players[0]?.id; state.player = pid;
  const [det, arb, vs] = await Promise.all([api('/players/' + pid), b ? api(`/briefs/${b.id}/arbitration`) : [], api(`/players/${pid}/verdicts`).catch(() => [])]);
  const m = det.model;
  shell('scouting', `${head('Independent-first scoring', 'Scouts score before they see the model. Large disagreements go to arbitration.')}
  ${b ? '' : '<div class="banner">Create a brief first (Brief Builder).</div>'}
  <div class="grid2"><div class="card" style="max-height:60vh;overflow:auto"><h3>Centre-backs</h3><table><tr><th>Player</th><th>Club</th><th>Wage</th></tr>${players.map(p => `<tr class="click" data-p="${p.id}"><td>${p.id === pid ? '▶ ' : ''}${esc(p.name)}</td><td>${esc(p.club)}</td><td>${p.wage_eur ? '€' + p.wage_eur.toLocaleString() : 'unknown'}</td></tr>`).join('')}</table></div>
  <div class="col"><div class="card"><h3>${esc(det.player.name)}</h3><p class="sub">${esc(det.player.role)} · foot ${esc(det.player.foot)} · contract to ${esc(det.player.contract_end)} · wage ${det.player.wage_eur ? '€' + det.player.wage_eur.toLocaleString() + ' (' + det.player.wage_status + ')' : 'unknown (not zero)'}</p>
   ${m?.hidden ? `<div class="banner">Model score hidden. ${esc(m.reason)}</div>` : m ? `<p>Baseline model score <b>${m.score}</b> / 100 <span class="sub">(${m.minutes} min, ${m.season})</span></p><p class="sub">${esc(m.method)}</p>` : '<p class="sub">No season data.</p>'}
   <div class="form"><label>Your score 0–100<input id="sc" type="number" min="0" max="100"></label><label>Note<input id="sn"></label><button class="btn" id="ss" ${b ? '' : 'disabled'}>Submit score</button></div><div id="e1"></div></div>
   <div class="card"><h3>Flag / dossier</h3><div class="form"><label>Kind<input id="fk" value="injury-history"></label><label>Evidence label<select id="fl">${['club-confirmed', 'vendor-described', 'research-method', 'proposed', 'unknown'].map(l => `<option>${l}</option>`).join('')}</select></label><label>Detail<input id="fd"></label><button class="btn ghost" id="fb">Raise flag</button></div><div id="e2"></div>
   ${det.flags.map(f => `<p><span class="pill p-gold">${esc(f.evidence_label)}</span> ${esc(f.kind)}: ${esc(f.detail)}</p>`).join('')}
   <h3 style="margin-top:12px">Video verdict</h3><div class="form"><label>Clip ref<input id="vc" value="clip-001"></label><label>Verdict<select id="vv"><option>pass</option><option>watch</option><option>reject</option></select></label><button class="btn ghost" id="vb">Save</button></div>${vs.map(v => `<p class="sub">${esc(v.clip_ref)}: ${v.verdict}</p>`).join('')}<div id="e3"></div></div>
   <div class="card"><h3>Arbitration log</h3>${arb.length ? `<table><tr><th>Player</th><th>Spread</th><th>Resolution</th></tr>${arb.map(a => `<tr><td>${esc(a.name)}</td><td>${a.spread}</td><td>${a.resolution ? esc(a.resolution) : `<input class="res" data-a="${a.id}" placeholder="resolution"> <button class="btn ghost rb" data-a="${a.id}">Resolve</button>`}</td></tr>`).join('')}</table>` : '<p class="sub">No disagreements ≥ 15 points yet.</p>'}</div></div></div>`);
  document.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => { state.player = tr.dataset.p; render(); });
  $('#ss').onclick = async () => { try { await api(`/briefs/${b.id}/scores`, { player_id: pid, score: $('#sc').value, note: $('#sn').value }); render(); } catch (e) { msg($('#e1'), e); } };
  $('#fb').onclick = async () => { try { await api(`/players/${pid}/flags`, { kind: $('#fk').value, evidence_label: $('#fl').value, detail: $('#fd').value }); render(); } catch (e) { msg($('#e2'), e); } };
  $('#vb').onclick = async () => { try { await api(`/players/${pid}/verdicts`, { clip_ref: $('#vc').value, verdict: $('#vv').value }); render(); } catch (e) { msg($('#e3'), e); } };
  document.querySelectorAll('.rb').forEach(btn => btn.onclick = async () => { try { await api(`/arbitration/${btn.dataset.a}/resolve`, { resolution: $(`.res[data-a="${btn.dataset.a}"]`).value }); render(); } catch (e) { alert(e.message); } });
};

pages.forecast = async () => {
  const [players, clubs, tr] = await Promise.all([api('/players'), api('/clubs'), api('/translations')]);
  shell('forecast', `${head('Forecast & Fees', 'Destination forecaster abstains when evidence is thin. Fee range is kept apart from the club ceiling.')}
  <div class="card"><h3>Destination forecast</h3><div class="form"><label>Target<select id="ft"><option value="A">A: 450 min / 180 d</option><option value="B">B: 900 min / 12 m</option></select></label><label>Player<select id="fp">${players.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><label>Destination club<select id="fc">${clubs.map(c => `<option value="${c.id}">${esc(c.name)} · ${esc(c.competition)}</option>`).join('')}</select></label><button class="btn" id="fg">Forecast</button></div><div id="fo"></div></div>
  <div class="grid2"><div class="card"><h3>Fee &amp; wage scenario</h3><div class="form"><label>Age<input id="fa" type="number" value="25" style="width:70px"></label><label>Wage €/yr (blank = unknown)<input id="fw" type="number"></label><label>Years<input id="fy" type="number" value="3" style="width:60px"></label><label>Club ceiling €<input id="fx" type="number"></label><button class="btn ghost" id="fe">Run</button></div><div id="feo"></div></div>
  <div class="card" style="max-height:40vh;overflow:auto"><h3>Opponent-adjusted record (league translation)</h3><p class="sub">Shrunk log-change, prior weight 10. Rows with n&lt;30 flagged.</p><table><tr><th>From → To</th><th>n</th><th>Factor</th></tr>${tr.map(t => `<tr><td>${esc(t.from_name)} → ${esc(t.to_name)}</td><td>${t.n}</td><td>${t.factor}${t.low_sample ? ' <span class="pill p-gold">low n</span>' : ''}</td></tr>`).join('')}</table></div></div>`);
  $('#fg').onclick = async () => {
    const f = await api(`/forecast?target=${$('#ft').value}&player_id=${$('#fp').value}&club_id=${$('#fc').value}`);
    $('#fo').innerHTML = f.abstain ? `<div class="banner" style="margin-top:10px">ABSTAINS: ${f.reasons.map(esc).join('; ')}</div>` : `<div class="grid3" style="margin-top:10px"><div class="card kpi"><b>${f.predicted_minutes}</b><span>Predicted minutes (${esc(f.target_label)})</span></div><div class="card kpi"><b>${f.interval_90[0]}–${f.interval_90[1]}</b><span>90% interval</span></div><div class="card kpi"><b>${Math.round(f.p_success * 100)}%</b><span>P(success) · baseline ${Math.round(f.baseline_p_success * 100)}%</span></div></div><p class="sub">${esc(f.label)} ${esc(f.note)}</p><p class="sub">Calibration MAE: model ${f.mae_model} vs baseline ${f.mae_baseline} min.</p><button class="btn ghost" id="fz">Freeze in ledger</button><div id="fze"></div>`;
    const z = $('#fz'); if (z) z.onclick = async () => { try { await api('/ledger/freeze', { target: $('#ft').value, player_id: $('#fp').value, club_id: $('#fc').value, brief_id: state.brief }); $('#fze').innerHTML = '<div class="ok">Frozen. See Validation Ledger.</div>'; } catch (e) { msg($('#fze'), e); } };
  };
  $('#fe').onclick = async () => {
    const f = await api(`/fees?age=${$('#fa').value}&wage_eur=${$('#fw').value}&years=${$('#fy').value}&ceiling_eur=${$('#fx').value}`);
    const e = (v) => v == null ? 'unknown' : '€' + Math.round(v).toLocaleString();
    $('#feo').innerHTML = `<p>Market range (25/50/75th pct): ${f.market_range_eur ? `${e(f.market_range_eur.low)} / ${e(f.market_range_eur.mid)} / ${e(f.market_range_eur.high)}` : 'unknown (too few disclosed fees)'}</p><p class="sub">${f.market_basis.disclosed} disclosed, ${f.market_basis.undisclosed} undisclosed. ${esc(f.market_basis.note)}</p><p>Club ceiling: ${e(f.club_ceiling_eur)} ${f.within_ceiling ? `· low ${f.within_ceiling.low ? 'within' : 'over'}, mid ${f.within_ceiling.mid ? 'within' : 'over'}, high ${f.within_ceiling.high ? 'within' : 'over'}` : ''}</p><p>Wage: ${esc(f.wage_status)}</p><p>Total cost: ${typeof f.total_cost_eur === 'string' ? esc(f.total_cost_eur) : `${e(f.total_cost_eur.low)} – ${e(f.total_cost_eur.high)}`}</p>`;
  };
};

pages.decisions = async () => {
  const [briefs, players] = await Promise.all([api('/briefs'), api('/players')]);
  const b = briefs.find(x => x.id === state.brief) || briefs[0]; if (b) state.brief = b.id;
  if (!b) return shell('decisions', head('Funnel & Decisions') + '<div class="banner">Create a brief first.</div>');
  const [fn, ds] = await Promise.all([api(`/briefs/${b.id}/funnel`), api(`/briefs/${b.id}/decisions`)]);
  const opts = players.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  shell('decisions', `${head('Funnel & Decisions', esc(b.title))}
  <div class="card"><h3>Funnel</h3><div class="row">${fn.stages.map(s => `<div class="card grow kpi"><b>${fn.counts[s]}</b><span>${s.replace('_', ' ')}</span></div>`).join('')}</div>
  <div class="form" style="margin-top:12px"><label>Player<select id="mp">${opts}</select></label><label>Stage<select id="ms">${fn.stages.map(s => `<option>${s}</option>`).join('')}</select></label><label>Owner (required)<input id="mo"></label><button class="btn" id="mb">Move</button></div><div id="e1"></div>
  <table><tr><th>Player</th><th>Stage</th><th>Owner</th></tr>${fn.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.stage}</td><td>${esc(r.owner)}</td></tr>`).join('')}</table></div>
  <div class="card"><h3>Decision log</h3><div class="form"><label>Player<select id="dp">${opts}</select></label><label>State<select id="dst">${['shown', 'recommended', 'approached', 'signed', 'rejected'].map(s => `<option>${s}</option>`).join('')}</select></label><label>Reason (required for reject)<input id="dr"></label><button class="btn" id="db">Log</button></div><div id="e2"></div>
  <table><tr><th>When</th><th>Player</th><th>State</th><th>Reason</th><th>By</th></tr>${ds.map(d => `<tr><td>${dt(d.ts)}</td><td>${esc(d.name)}</td><td>${d.state}</td><td>${esc(d.reason || '')}</td><td>${d.actor}</td></tr>`).join('')}</table></div>`);
  $('#mb').onclick = async () => { try { await api(`/briefs/${b.id}/funnel`, { player_id: $('#mp').value, stage: $('#ms').value, owner: $('#mo').value }); render(); } catch (e) { msg($('#e1'), e); } };
  $('#db').onclick = async () => { try { await api(`/briefs/${b.id}/decisions`, { player_id: $('#dp').value, state: $('#dst').value, reason: $('#dr').value }); render(); } catch (e) { msg($('#e2'), e); } };
};

pages.vortex = async () => {
  const v = await api('/vortex');
  shell('vortex', `${head('Recruitment Vortex', 'One dot per centre-back record. Position = funnel stage. No decorative data.')}<canvas id="vortex"></canvas><div class="row">${v.stages.map(s => `<span class="pill">${s.replace('_', ' ')}: ${v.dots.filter(d => d.stage === s).length}</span>`).join('')}</div><div id="vi" class="sub">Hover a dot.</div>`);
  const cv = $('#vortex'), W = cv.width = cv.clientWidth * 2, H = cv.height = cv.clientHeight * 2, ctx = cv.getContext('2d');
  const col = { long_list: '#6EA8FF', shortlist: '#A78BFA', approached: '#F2B84B', negotiating: '#34D3B5', signed: '#5BE08A', rejected: '#FF6B6B' };
  const idx = Object.fromEntries(v.stages.map((s, i) => [s, i]));
  const dots = v.dots.map((d, i) => ({ ...d, a: (i * 2.399963) % 6.283, r0: 0.25 + 0.75 * ((i * 37 % 100) / 100) }));
  let t = 0, hover = null;
  const pos = (d) => { const k = idx[d.stage] / 5, cy = d.stage === 'long_list' ? H * (0.08 + 0.38 * d.r0) : H * (0.52 + 0.4 * ((idx[d.stage] - 1) / 4)), rad = (W * 0.42) * (1 - k * 0.8) * d.r0, an = d.a + t * (0.25 + k * 0.6); return [W / 2 + Math.cos(an) * rad, cy + Math.sin(an) * rad * 0.28]; };
  (function frame() { if (!$('#vortex')) return; t += 0.008; ctx.clearRect(0, 0, W, H);
    dots.forEach(d => { const [x, y] = pos(d); d.x = x; d.y = y; ctx.beginPath(); ctx.fillStyle = col[d.stage]; ctx.globalAlpha = hover === d ? 1 : 0.75; ctx.arc(x, y, hover === d ? 11 : 6, 0, 7); ctx.fill(); });
    requestAnimationFrame(frame); })();
  cv.onmousemove = (e) => { const r = cv.getBoundingClientRect(), mx = (e.clientX - r.left) * 2, my = (e.clientY - r.top) * 2; hover = dots.find(d => Math.hypot(d.x - mx, d.y - my) < 14) || null; $('#vi').textContent = hover ? `${hover.name} · ${hover.stage.replace('_', ' ')} (${hover.id})` : 'Hover a dot.'; };
};

pages.sources = async () => {
  const [src, cov, held] = await Promise.all([api('/sources'), api('/coverage'), api('/identity/held')]);
  shell('sources', `${head('Sources & Rights', 'Unknown licence terms are treated as not exportable.')}
  <div class="card"><h3>Source register</h3><table><tr><th>Source</th><th>Kind</th><th>Commercial use</th><th>Export</th><th>Renewal</th><th></th></tr>${src.map(s => `<tr><td>${esc(s.name)}<div class="sub">${esc(s.notes || '')}</div></td><td>${s.kind}</td><td>${esc(s.commercial_use)}</td><td>${s.export_allowed ? '<span class="pill p-teal">allowed</span>' : '<span class="pill p-red">restricted</span>'}</td><td>${esc(s.renewal_date || '—')}</td><td><button class="btn ghost del" data-s="${s.id}">Delete</button></td></tr>`).join('')}</table>
  <div class="form" style="margin-top:12px"><label>Name<input id="sn"></label><label>Kind<select id="sk"><option>licensed</option><option>club-owned</option><option>open</option><option>scraped</option></select></label><button class="btn" id="sa">Add (export off by default)</button></div><div id="e1"></div></div>
  <div class="grid2"><div class="card"><h3>Coverage auditor</h3><p class="sub">${esc(cov.note)}</p><table><tr><th>Competition</th><th>Players</th><th>≥900 min seasons</th></tr>${cov.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.players}</td><td>${r.with_900 || 0}</td></tr>`).join('')}</table></div>
  <div class="card"><h3>Club-owned export</h3><p class="sub">Only rows from exportable sources. Restricted sources are named and withheld.</p><button class="btn" id="ex">Run export</button><div id="exo"></div><h3 style="margin-top:14px">Identity resolver</h3><p class="sub">Unmatched or ambiguous records are held, never guessed. Held now: ${held.length}</p><div class="form"><label>Name<input id="in" value="Player A1"></label><label>DOB<input id="id"></label><button class="btn ghost" id="ir">Resolve</button></div><div id="iro"></div></div></div>`);
  document.querySelectorAll('.del').forEach(b => b.onclick = async () => { try { await api('/sources/' + b.dataset.s, null, 'DELETE'); render(); } catch (e) { msg($('#e1'), e); } });
  $('#sa').onclick = async () => { try { await api('/sources', { name: $('#sn').value, kind: $('#sk').value }); render(); } catch (e) { msg($('#e1'), e); } };
  $('#ex').onclick = async () => { try { const x = await api('/export/players'); $('#exo').innerHTML = `<p>${x.exported_rows} rows exported. Withheld sources: ${x.withheld_sources.map(esc).join(', ') || 'none'}.</p>`; } catch (e) { msg($('#exo'), e); } };
  $('#ir').onclick = async () => { try { const o = await api('/identity/resolve', { records: [{ name: $('#in').value, dob: $('#id').value || undefined, source_id: 'manual' }] }); $('#iro').innerHTML = o.map(r => `<p>${esc(r.name)}: <b>${r.status}</b> ${esc(r.reason || r.player_id || '')}</p>`).join(''); } catch (e) { msg($('#iro'), e); } };
};

pages.ledger = async () => {
  const [l, a] = await Promise.all([api('/ledger'), api('/audit')]);
  shell('ledger', `${head('Validation Ledger', 'Frozen forecasts are scored against a baseline once outcomes mature.')}
  <div class="grid3"><div class="card kpi"><b>${l.frozen}</b><span>Frozen forecasts</span></div><div class="card kpi"><b>${l.matured}</b><span>Matured outcomes (${l.destination_clubs} clubs)</span></div><div class="card kpi"><b>${l.releasable ? 'Yes' : 'No'}</b><span>Release gate met</span></div></div>
  <div class="card"><h3>Scores</h3>${l.scores ? `<p>Brier model ${l.scores.brier_model} vs baseline ${l.scores.brier_baseline} · interval coverage ${l.scores.interval_coverage} (target 0.80–0.98 for nominal 0.90)</p>` : `<p class="sub">${esc(l.scores_note)}</p>`}<p class="sub">Gate: ≥${l.gate.min_matured} matured outcomes, ≥${l.gate.min_dest_clubs} destination clubs, coverage ${l.gate.coverage_lo}–${l.gate.coverage_hi}. This is our proposal, not an industry standard.</p></div>
  <div class="card"><h3>Entries</h3><table><tr><th>Frozen</th><th>Player → Club</th><th>Predicted</th><th>Outcome</th><th></th></tr>${l.entries.map(e => `<tr><td>${dt(e.frozen_at)}<div class="hash">${e.hash.slice(0, 16)}…</div></td><td>${e.player_id} → ${e.dest_club_id}</td><td>${e.predicted} (${e.interval[0]}–${e.interval[1]})</td><td>${e.outcome_minutes ?? 'pending'}</td><td>${e.outcome_minutes == null ? `<input class="om" data-i="${e.id}" type="number" style="width:80px" placeholder="min"> <button class="btn ghost ob" data-i="${e.id}">Record</button>` : ''}</td></tr>`).join('')}</table></div>
  <div class="card"><h3>Audit chain: ${a.verify.ok ? '<span class="pill p-teal">intact</span>' : '<span class="pill p-red">BROKEN at ' + a.verify.brokenAt + '</span>'}</h3><table>${a.events.slice(0, 15).map(e => `<tr><td>${e.seq}</td><td>${dt(e.ts)}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td class="hash">${e.hash.slice(0, 12)}</td></tr>`).join('')}</table></div>`);
  document.querySelectorAll('.ob').forEach(b => b.onclick = async () => { try { await api(`/ledger/${b.dataset.i}/outcome`, { minutes: $(`.om[data-i="${b.dataset.i}"]`).value }); render(); } catch (e) { alert(e.message); } });
};

pages.chat = async () => {
  shell('chat', `${head('Pythia Chat', 'Simulated assistant: keyword answers from this workspace. Not a language model.')}<div class="card"><div class="chatlog" id="cl"></div><div class="form" style="margin-top:10px"><input id="cm" size="50" placeholder="Ask about briefs, forecasts, sources, ledger"><button class="btn" id="cs">Send</button></div></div>`);
  const send = async () => { const t = $('#cm').value.trim(); if (!t) return; $('#cl').insertAdjacentHTML('beforeend', `<div class="msg me">${esc(t)}</div>`); $('#cm').value = ''; const r = await api('/chat', { message: t }); $('#cl').insertAdjacentHTML('beforeend', `<div class="msg">${esc(r.answer)}</div>`); };
  $('#cs').onclick = send; $('#cm').onkeydown = (e) => { if (e.key === 'Enter') send(); };
};

async function render() {
  const r = (location.hash.replace('#/', '') || 'home'); const p = pages[r] || pages.home;
  try { await p(); } catch (e) { shell(r, `<div class="err">${esc(e.message)}</div>`); }
}
// Plug-in contract: files in public/js/pages/*.js call PY.register(key, label, order, group, asyncPageFn).
window.PY = { $, esc, dt, syn, head, shell, api, state, msg, USERS, me, render,
  register(key, label, order, group, fn) { pages[key] = fn; if (!NAV.find(n => n[0] === key)) NAV.push([key, label, order, group]); } };
(async () => {
  try { const list = await (await fetch('/js/pages.json')).json(); for (const f of list) await new Promise(r => { const sc = document.createElement('script'); sc.src = '/js/pages/' + f; sc.onload = sc.onerror = r; document.body.appendChild(sc); }); } catch {}
  addEventListener('hashchange', render); render();
})();
