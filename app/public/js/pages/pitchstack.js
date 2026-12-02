// TOOLS B / Pitch Stack (module 73 data endpoint). Every mark is one row of the players table. Layout inside a position zone is a visual choice, not tracking data.
(function () {
  if (!document.getElementById('toolsB-css')) { const l = document.createElement('link'); l.id = 'toolsB-css'; l.rel = 'stylesheet'; l.href = '/css/toolsB.css'; document.head.appendChild(l); }
  const { $, esc, api } = PY;
  const ZONES = { GK: [0.03, 0.10, 0.30, 0.70], CB: [0.12, 0.40, 0.06, 0.94], FB: [0.43, 0.54, 0.06, 0.94], CM: [0.57, 0.72, 0.06, 0.94], ST: [0.75, 0.96, 0.06, 0.94] }; // x0,x1,y0,y1 as fractions of the pitch
  const STAGE_COL = { long_list: '#6EA8FF', shortlist: '#A78BFA', approached: '#F2B84B', negotiating: '#34D3B5', signed: '#5BE08A', rejected: '#FF6B6B' };
  const BAND_COL = { unknown: '#5C6B80', '0-899': '#FF8A65', '900-1799': '#F2B84B', '1800-2699': '#6EA8FF', '2700+': '#34D3B5' };
  const LAYERS = [['strength', 'Position and club strength', 'Fill colour = strength of the player\'s club (synthetic clubs.strength). Marks sit in their position zone, strongest clubs first.'], ['minutes', 'Minutes band', 'Ring = latest season minutes in player_seasons. Grey dashed = no season row (unknown, not zero).'],
    ['stage', 'Shortlist stage', 'Pulsing halo = stage in the funnel table. Only players in a funnel have one.'], ['heat', 'Contract-end heat', 'Warm glow = contract ends within 24 months (players.contract_end). No glow = later or unknown.'], ['own', 'Own club', 'White core = player belongs to the club whose squad is analysed in Squad Succession.']];
  const hex = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => { const A = hex(a), B = hex(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`; };
  const ui = { on: { strength: true, minutes: false, stage: false, heat: false, own: false }, league: null, club: null, sel: null, hover: null };
  let raf = 0;
  async function page() {
    const d = await api('/pitch/data');
    const clubById = Object.fromEntries(d.clubs.map(c => [c.id, c])), leagueById = Object.fromEntries(d.leagues.map(l => [l.id, l]));
    const sMin = Math.min(...d.clubs.map(c => c.strength)), sMax = Math.max(...d.clubs.map(c => c.strength));
    const marks = d.players.map((p, i) => ({ p, club: clubById[p.club_id], i, x: 0, y: 0, tx: 0, ty: 0, a: 0, ta: 1, r: 6, sn: (sMax > sMin && clubById[p.club_id]) ? (clubById[p.club_id].strength - sMin) / (sMax - sMin) : 0.5, ph: (i * 2.399963) % 6.283, born: false }));
    const matches = (m) => (!ui.league || (m.club && m.club.competition_id === ui.league)) && (!ui.club || m.p.club_id === ui.club);
    const stageCount = {}, bandCount = {}; d.players.forEach(p => { if (p.stage) stageCount[p.stage] = (stageCount[p.stage] || 0) + 1; bandCount[p.minutes_band] = (bandCount[p.minutes_band] || 0) + 1; });
    const heatN = d.players.filter(p => p.months_to_contract_end != null && p.months_to_contract_end <= 24).length;
    PY.shell('pitch', `${PY.head('Pitch Stack', 'Layers over the pitch, one mark per player row. Toggle layers, drill from league to club to player, click a mark to inspect.')}
    <div class="tb-pitchwrap"><div class="col"><div class="tb-pitch" id="pw"><canvas id="pc"></canvas><div class="tb-tip" id="tip"></div></div><div class="card"><div class="tb-crumb" id="crumb"></div><div class="tb-chips" id="chips" style="margin-top:8px"></div></div></div>
    <div class="col"><div class="card"><h3>Layers</h3>${LAYERS.map(([k, l, desc]) => `<label class="tb-layer"><input type="checkbox" data-l="${k}" ${ui.on[k] ? 'checked' : ''}><div><b>${l}</b><div class="d">${desc}</div><div class="tb-legend" id="lg-${k}"></div></div></label>`).join('')}</div>
    <div class="card" id="insp"></div></div></div>
    <div class="sub">${d.notes.map(esc).join(' ')}</div>`);
    const cv = $('#pc'), ctx = cv.getContext('2d'), tip = $('#tip');
    // legends
    const sw = (c, t) => `<span><i style="background:${c}"></i>${esc(t)}</span>`;
    $('#lg-strength').innerHTML = `<span><i style="background:linear-gradient(90deg,#35507A,#34D3B5);width:34px"></i>weaker to stronger club</span>`;
    $('#lg-minutes').innerHTML = Object.entries(BAND_COL).map(([b, c]) => sw(c, `${b} (${bandCount[b] || 0})`)).join('');
    $('#lg-stage').innerHTML = Object.entries(STAGE_COL).map(([s, c]) => sw(c, `${s.replace('_', ' ')} (${stageCount[s] || 0})`)).join('');
    $('#lg-heat').innerHTML = sw('#FF6B6B', '6 months or less') + sw('#F2B84B', 'to 12') + sw('#34D3B5', 'to 24') + `<span>${heatN} players</span>`;
    $('#lg-own').innerHTML = sw('#fff', `own club (${d.players.filter(p => p.is_own_squad).length})`);
    document.querySelectorAll('[data-l]').forEach(i => i.onchange = () => { ui.on[i.dataset.l] = i.checked; });
    // layout: visible marks go into a grid per zone, sorted by club strength; hidden marks fade out where they are.
    function layout() {
      const W = cv.clientWidth, H = cv.clientHeight, px = 14, py = 14, PW = W - 2 * px, PH = H - 2 * py;
      for (const pos of d.positions) {
        const z = ZONES[pos], vis = marks.filter(m => m.p.position === pos && matches(m)).sort((a, b) => b.sn - a.sn || a.i - b.i);
        marks.filter(m => m.p.position === pos && !matches(m)).forEach(m => { m.ta = 0; });
        const zw = (z[1] - z[0]) * PW, zh = (z[3] - z[2]) * PH, n = vis.length; if (!n) continue;
        const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * zw / zh)))), rows = Math.ceil(n / cols), cw = zw / cols, ch = zh / rows, r = Math.max(3.5, Math.min(11, Math.min(cw, ch) / 2.5));
        vis.forEach((m, k) => { const c = Math.floor(k / rows), rr = k % rows; m.tx = px + z[0] * PW + cw * (c + 0.5); m.ty = py + z[2] * PH + ch * (rr + 0.5); m.r = r; m.ta = 1; });
      }
    }
    function sizeCanvas() { const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); return true; } return false; }
    function drawPitch(W, H) {
      ctx.fillStyle = '#07110F'; ctx.fillRect(0, 0, W, H); const px = 14, py = 14, PW = W - 2 * px, PH = H - 2 * py;
      for (let i = 0; i < 10; i += 2) { ctx.fillStyle = 'rgba(52,211,181,.035)'; ctx.fillRect(px + PW * i / 10, py, PW / 10, PH); }
      ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 1.2; ctx.strokeRect(px, py, PW, PH);
      ctx.beginPath(); ctx.moveTo(px + PW / 2, py); ctx.lineTo(px + PW / 2, py + PH); ctx.stroke(); ctx.beginPath(); ctx.arc(px + PW / 2, py + PH / 2, PH * 0.14, 0, 7); ctx.stroke();
      for (const s of [0, 1]) { const bx = s ? px + PW - PW * 0.11 : px, gx = s ? px + PW - PW * 0.04 : px; ctx.strokeRect(bx, py + PH * 0.25, PW * 0.11, PH * 0.5); ctx.strokeRect(gx, py + PH * 0.39, PW * 0.04, PH * 0.22); }
      ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.font = '600 10px Inter,sans-serif'; ctx.textAlign = 'center';
      for (const pos of d.positions) { const z = ZONES[pos]; ctx.fillText(pos, px + (z[0] + z[1]) / 2 * PW, py + PH + 1 - 3 + 0); }
      ctx.textAlign = 'right'; ctx.fillText('attack', W - px - 4, py + 12); ctx.textAlign = 'left'; ctx.fillText('own goal', px + 4, py + 12);
    }
    function frame(t) {
      if (!document.body.contains(cv)) return; // page left
      if (sizeCanvas() || ui.dirty) { layout(); ui.dirty = false; }
      const W = cv.clientWidth, H = cv.clientHeight; drawPitch(W, H);
      for (const m of marks) { if (!m.born) { m.x = W * (ZONES[m.p.position][0] + ZONES[m.p.position][1]) / 2; m.y = H / 2; m.a = 0; m.born = true; } const k = 0.085 + (m.i % 7) * 0.004; m.x += (m.tx - m.x) * k; m.y += (m.ty - m.y) * k; m.a += (m.ta - m.a) * 0.1; }
      const vis = marks.filter(m => m.a > 0.02), sec = t / 1000;
      if (ui.on.heat) { ctx.globalCompositeOperation = 'lighter'; for (const m of vis) { const mo = m.p.months_to_contract_end; if (mo == null || mo > 24) continue; const inten = mo <= 6 ? 1 : mo <= 12 ? 0.7 : 0.4, col = mo <= 6 ? '255,107,107' : mo <= 12 ? '242,184,75' : '52,211,181', R = m.r * 3.4, g = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, R); g.addColorStop(0, `rgba(${col},${0.55 * inten * m.a})`); g.addColorStop(1, `rgba(${col},0)`); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(m.x, m.y, R, 0, 7); ctx.fill(); } ctx.globalCompositeOperation = 'source-over'; }
      for (const m of vis) {
        ctx.globalAlpha = m.a;
        if (ui.on.stage && m.p.stage) { const pulse = 0.5 + 0.5 * Math.sin(sec * 2.2 + m.ph); ctx.strokeStyle = STAGE_COL[m.p.stage]; ctx.lineWidth = 2; ctx.globalAlpha = m.a * (0.35 + 0.5 * pulse); ctx.beginPath(); ctx.arc(m.x, m.y, m.r + 4 + pulse * 3.5, 0, 7); ctx.stroke(); ctx.globalAlpha = m.a; ctx.fillStyle = STAGE_COL[m.p.stage]; ctx.beginPath(); ctx.arc(m.x, m.y, m.r + 2.2, 0, 7); ctx.fill(); }
        ctx.fillStyle = ui.on.strength ? mix('#35507A', '#34D3B5', m.sn) : '#8FA0B8'; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 7); ctx.fill();
        if (ui.on.minutes) { ctx.strokeStyle = BAND_COL[m.p.minutes_band]; ctx.lineWidth = 2.4; ctx.setLineDash(m.p.minutes_band === 'unknown' ? [2.5, 2.5] : []); ctx.beginPath(); ctx.arc(m.x, m.y, m.r + 1.4, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
        if (ui.on.own && m.p.is_own_squad) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(m.x, m.y, Math.max(2, m.r * 0.38), 0, 7); ctx.fill(); }
        if (ui.sel === m.p.id || ui.hover === m.p.id) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(m.x, m.y, m.r + (ui.on.minutes ? 5 : 3.2), 0, 7); ctx.stroke(); }
      }
      ctx.globalAlpha = 1; raf = requestAnimationFrame(frame);
    }
    const hit = (e) => { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, bd = 1e9; for (const m of marks) { if (m.a < 0.5) continue; const dd = Math.hypot(m.x - x, m.y - y); if (dd < Math.max(9, m.r + 3) && dd < bd) { bd = dd; best = m; } } return best; };
    cv.onmousemove = (e) => { const m = hit(e); ui.hover = m ? m.p.id : null; if (m) { tip.style.display = 'block'; tip.style.left = Math.min(cv.clientWidth - 190, m.x + 14) + 'px'; tip.style.top = Math.max(4, m.y - 34) + 'px'; tip.innerHTML = `<b>${esc(m.p.name)}</b> · ${m.p.position}<br><span style="color:#93A1B5">${esc(m.club ? m.club.name : 'no club')}</span>`; } else tip.style.display = 'none'; };
    cv.onmouseleave = () => { ui.hover = null; tip.style.display = 'none'; };
    cv.onclick = (e) => { const m = hit(e); ui.sel = m ? m.p.id : null; inspect(); };
    function inspect() {
      const m = marks.find(x => x.p.id === ui.sel), el = $('#insp'); if (!m) { el.innerHTML = '<h3>Inspector</h3><p class="sub">Click a mark to see the record behind it.</p>'; return; }
      const p = m.p, lg = m.club ? leagueById[m.club.competition_id] : null;
      el.innerHTML = `<h3>${esc(p.name)} ${p.is_own_squad ? '<span class="pill p-teal">own club</span>' : ''}</h3><dl class="tb-kv"><dt>Record</dt><dd>players.${esc(p.id)}</dd><dt>Position</dt><dd>${esc(p.position)}${p.role ? ' · ' + esc(p.role) : ''}</dd><dt>Club</dt><dd>${esc(m.club ? m.club.name : 'none')} (strength ${m.club ? m.club.strength : 'unknown'})</dd><dt>League</dt><dd>${esc(lg ? lg.name : 'unknown')}</dd><dt>Age</dt><dd>${p.age.toFixed(1)}</dd>
      <dt>Contract end</dt><dd>${esc(p.contract_end || 'unknown')}${p.months_to_contract_end != null ? ` (${p.months_to_contract_end} months)` : ''}</dd><dt>Minutes</dt><dd>${p.minutes == null ? 'unknown (no season row)' : p.minutes.toLocaleString() + ' in ' + esc(p.minutes_season)}</dd><dt>Band</dt><dd>${esc(p.minutes_band)}</dd><dt>Funnel stage</dt><dd>${esc(p.stage ? p.stage.replace('_', ' ') : 'not in a funnel')}</dd></dl><div class="sub" style="margin-top:8px">Synthetic sample. Sources: players, player_seasons, clubs, funnel.</div>`;
    }
    function drill() {
      const lg = ui.league && leagueById[ui.league], cl = ui.club && clubById[ui.club];
      $('#crumb').innerHTML = `<a data-c="all">All leagues</a>${lg ? ` › <a data-c="league">${esc(lg.name)}</a>` : ''}${cl ? ` › <b style="color:var(--text)">${esc(cl.name)}</b>` : ''}<span style="margin-left:auto">${marks.filter(matches).length} player marks shown</span>`;
      const cnt = (f) => d.players.filter(f).length;
      $('#chips').innerHTML = !ui.league ? d.leagues.map(l => `<button class="tb-chip" data-lg="${l.id}">${esc(l.name)} · ${cnt(p => clubById[p.club_id] && clubById[p.club_id].competition_id === l.id)} · str ${l.strength}</button>`).join('')
        : d.clubs.filter(c => c.competition_id === ui.league).map(c => `<button class="tb-chip ${ui.club === c.id ? 'on' : ''}" data-cl="${c.id}">${esc(c.name)} · ${cnt(p => p.club_id === c.id)} · str ${c.strength}</button>`).join('');
      document.querySelectorAll('[data-lg]').forEach(b => b.onclick = () => { ui.league = b.dataset.lg; ui.club = null; ui.sel = null; ui.dirty = true; drill(); inspect(); });
      document.querySelectorAll('[data-cl]').forEach(b => b.onclick = () => { ui.club = ui.club === b.dataset.cl ? null : b.dataset.cl; ui.sel = null; ui.dirty = true; drill(); inspect(); });
      document.querySelectorAll('[data-c]').forEach(a => a.onclick = () => { if (a.dataset.c === 'all') ui.league = null; ui.club = null; ui.sel = null; ui.dirty = true; drill(); inspect(); });
    }
    cancelAnimationFrame(raf); drill(); inspect(); ui.dirty = true; raf = requestAnimationFrame(frame);
  }
  PY.register('pitch', 'Pitch Stack', 52, 'Recruit', page);
})();
