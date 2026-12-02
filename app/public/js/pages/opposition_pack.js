// TOOLS A / Opposition Pack. Built only from analyst-entered, evidence-labelled observations.
(function () {
  if (!document.getElementById('toolsA-css')) { const l = document.createElement('link'); l.id = 'toolsA-css'; l.rel = 'stylesheet'; l.href = '/css/toolsA.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn } = PY;
  const ui = { opp: null };
  const THIRDS = ['att', 'mid', 'def'], LANES = ['left', 'half-left', 'centre', 'half-right', 'right'];
  function pitch(zones) {
    const W = 380, H = 520, m = 14, pw = W - 2 * m, ph = H - 2 * m, cw = pw / 5, rh = ph / 3;
    let s = `<svg class="ta-pitch" viewBox="0 0 ${W} ${H + 8}" role="img" aria-label="Pitch zones from the opponent's view"><defs><pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="rgba(242,184,75,.10)"/><line x1="0" y1="0" x2="0" y2="7" stroke="rgba(242,184,75,.8)" stroke-width="2.4"/></pattern></defs>
      <rect x="0" y="0" width="${W}" height="${H + 8}" rx="14" fill="#0b2a2a"/><rect x="${m}" y="${m}" width="${pw}" height="${ph}" fill="none" stroke="rgba(255,255,255,.35)"/>`;
    THIRDS.forEach((t, r) => LANES.forEach((l, c) => {
      const z = zones[`${t}-${l}`] || { verified: 0, unverified: 0 }, x = m + c * cw, y = m + r * rh, v = z.verified, u = z.unverified;
      const fill = v ? `rgba(52,211,181,${Math.min(.78, .22 + .17 * v)})` : u ? 'url(#hatch)' : 'rgba(255,255,255,.025)';
      s += `<rect x="${x + 2}" y="${y + 2}" width="${cw - 4}" height="${rh - 4}" rx="8" fill="${fill}" stroke="${v ? 'rgba(52,211,181,.9)' : u ? 'rgba(242,184,75,.6)' : 'rgba(255,255,255,.08)'}" ${!v && u ? 'stroke-dasharray="4 3"' : ''}><title>${t}-${l}: ${v} verified, ${u} unverified</title></rect>`;
      if (v || u) s += `<text x="${x + cw / 2}" y="${y + rh / 2 + 5}" text-anchor="middle" font-size="15" font-weight="700" fill="#fff" font-family="Montserrat,sans-serif">${v ? v : ''}${u ? `<tspan fill="#F2B84B" font-size="11">${v ? ' ' : ''}+${u}?</tspan>` : ''}</text>`;
    }));
    s += `<line x1="${m}" y1="${H / 2}" x2="${W - m}" y2="${H / 2}" stroke="rgba(255,255,255,.18)" stroke-dasharray="2 4"/><circle cx="${W / 2}" cy="${H / 2}" r="34" fill="none" stroke="rgba(255,255,255,.18)"/>
      <rect x="${W / 2 - 70}" y="${m}" width="140" height="48" fill="none" stroke="rgba(255,255,255,.3)"/><rect x="${W / 2 - 70}" y="${H - m - 48}" width="140" height="48" fill="none" stroke="rgba(255,255,255,.3)"/>
      <text x="${W / 2}" y="${H + 3}" text-anchor="middle" font-size="9" fill="#93A1B5">own defensive third (their goal)</text><text x="${W / 2}" y="9" text-anchor="middle" font-size="9" fill="#93A1B5">their attacking third</text>
      <g transform="translate(${W - 24},${H / 2})" fill="#93A1B5"><path d="M0 14 L0 -14 M-5 -8 L0 -15 L5 -8" stroke="#93A1B5" fill="none" stroke-width="1.5"/></g></svg>`;
    return s;
  }
  const obsCard = (o, canW) => `<div class="ta-obs ${o.verified ? 'v' : 'u'}"><div class="tx">${esc(o.pattern)}</div><div class="meta">
    ${o.verified ? '<span class="pill p-teal">Manually verified: yes</span>' : '<span class="pill p-gold">Manually verified: no</span>'}<span class="pill p-grey">${esc(o.phase)}</span><span class="pill p-violet">${esc(o.evidence_label)}</span>
    <span class="mut small">match ${esc(o.match_ref || '–')} · clip ${esc(o.clip_ref || 'none')}</span>${o.zones.map(z => `<span class="pill">${esc(z)}</span>`).join('')}
    ${canW ? `<button class="btn ghost ta-noprint vf" data-o="${o.id}" data-v="${o.verified ? 'no' : 'yes'}">${o.verified ? 'Remove verification' : 'Mark verified'}</button>` : ''}</div>
    ${o.verified ? '' : '<div class="small" style="color:var(--gold);margin-top:6px">Unverified: do not rely on this until an analyst has checked the clip.</div>'}</div>`;
  PY.register('opposition', 'Opposition Pack', 25, 'Decide', async () => {
    const [list, meta] = await Promise.all([api('/opposition'), api('/opposition/meta')]);
    const sel = list.find(x => x.id === ui.opp) || list[0];
    const canW = !['u_s1', 'u_s2', 'u_hc', 'u_ad'].includes(PY.me());
    if (!sel) { PY.shell('opposition', PY.head('Opposition Pack', 'No opponents yet') + '<div class="card"><div class="form"><label>Opponent<input id="on"></label><button class="btn" id="ob">Add</button></div><div id="e0"></div></div>');
      $('#ob').onclick = async () => { try { const o = await api('/opposition', { name: $('#on').value }); ui.opp = o.opponent.id; PY.render(); } catch (e) { msg($('#e0'), e); } }; return; }
    ui.opp = sel.id; const pk = await api(`/opposition/${sel.id}/pack`);
    const fieldRows = Object.entries(meta.field_keys).map(([k, lab]) => { const f = pk.fields[k]; return `<div class="ta-field"><span class="k">${esc(lab)}</span><span>${f ? esc(f.value) : '<span class="mut">not entered</span>'}</span>${f ? `<span class="pill p-violet">${esc(f.evidence_label)}</span>` : '<span></span>'}</div>`; }).join('');
    PY.shell('opposition', `<div class="top"><div><h1>Opposition Pack</h1><div class="sub">Only what analysts have entered and labelled. Verified patterns first; nothing is inferred.</div></div><div class="row" style="gap:8px"><button class="btn ghost ta-noprint" id="pr">Print pack</button>${pk.is_synthetic ? syn : ''}</div></div>
    <div class="ta-wrap"><div class="ta-print-head"><b>${esc(pk.opponent.name)}</b> · Opposition pack · printed ${new Date().toLocaleDateString()} · built only from analyst-entered observations${pk.is_synthetic ? ' · SYNTHETIC SAMPLE' : ''}</div>
    <div class="ta-bar ta-noprint"><select id="os">${list.map(o => `<option value="${o.id}" ${o.id === sel.id ? 'selected' : ''}>${esc(o.name)} (${o.verified}/${o.observations} verified)</option>`).join('')}</select>
      <span class="pill p-teal">${pk.counts.verified} verified</span><span class="pill p-gold">${pk.counts.unverified} unverified</span><span class="grow"></span>${canW ? '<input id="on" placeholder="New opponent name" size="18"><button class="btn ghost" id="ob">Add opponent</button>' : ''}</div>
    <div class="ta-cols op"><div class="col"><div class="card"><h3>Zones from tagged observations</h3>${pitch(pk.zones)}
      <div class="ta-legend"><span><i style="background:#34D3B5"></i>Verified (count)</span><span><i style="background:repeating-linear-gradient(45deg,#F2B84B 0 2px,transparent 2px 5px)"></i>Unverified only (+n?)</span></div>
      <p class="sub" style="margin-top:6px">${esc(meta.orientation)} Counts are coded observations, not shares of all play.</p></div>
      <div class="ta-ne"><b>Lineup likelihood: ${esc(pk.lineup_likelihood.status)}</b><div class="small" style="margin-top:6px;color:var(--mut)">${esc(pk.lineup_likelihood.reason)}</div></div>
      <div class="card"><h3>Shape and set pieces</h3>${fieldRows}${canW ? `<div class="form ta-noprint" style="margin-top:10px"><label>Field<select id="kk">${Object.entries(meta.field_keys).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label><label style="flex:1">Value (blank clears)<input id="kv"></label><label>Label<select id="kl">${meta.labels.map(p => `<option>${esc(p)}</option>`).join('')}</select></label><button class="btn ghost" id="kb">Save</button></div><div id="e2"></div>` : ''}</div></div>
    <div class="col"><div class="card"><h3>Patterns, verified first</h3>${pk.patterns.verified.map(o => obsCard(o, canW)).join('') || '<div class="sub">No manually verified patterns yet.</div>'}
      ${pk.patterns.unverified.length ? `<h3 style="margin-top:14px;color:var(--gold)">Unverified: flagged</h3>${pk.patterns.unverified.map(o => obsCard(o, canW)).join('')}` : ''}</div>
      ${canW ? `<div class="card ta-noprint"><h3>Add observation</h3><div class="form" style="flex-direction:column;align-items:stretch">
        <label>Pattern<input id="fp" placeholder="What the opponent does"></label>
        <div class="form"><label>Phase<select id="fph">${meta.phases.map(p => `<option>${esc(p)}</option>`).join('')}</select></label><label>Evidence label<select id="fl">${meta.labels.map(p => `<option>${esc(p)}</option>`).join('')}</select></label></div>
        <div class="form"><label>Match ref<input id="fm" size="10"></label><label>Clip ref<input id="fc" size="10"></label></div>
        <label>Zones (hold Ctrl to pick several)<select id="fz" multiple size="4">${meta.zones.map(z => `<option>${z}</option>`).join('')}</select></label>
        <button class="btn" id="fa">Add (starts unverified)</button><div id="e1"></div></div></div>` : ''}</div></div></div>
    <div class="sub ta-noprint">Evidence base: ${esc(pk.built_only_from)}. ${esc(pk.completeness_note)}</div></div>`);
    $('#os').onchange = (e) => { ui.opp = e.target.value; PY.render(); };
    $('#pr').onclick = () => window.print();
    const run = (fn, el) => async () => { try { await fn(); PY.render(); } catch (e) { msg($(el), e); } };
    if ($('#ob')) $('#ob').onclick = run(async () => { const o = await api('/opposition', { name: $('#on').value }); ui.opp = o.opponent.id; }, '#e1');
    if ($('#fa')) $('#fa').onclick = run(() => api(`/opposition/${sel.id}/observations`, { pattern: $('#fp').value, phase: $('#fph').value, evidence_label: $('#fl').value, match_ref: $('#fm').value, clip_ref: $('#fc').value, zones: [...$('#fz').selectedOptions].map(o => o.value) }), '#e1');
    if ($('#kb')) $('#kb').onclick = run(() => api(`/opposition/${sel.id}/fields`, { key: $('#kk').value, value: $('#kv').value, evidence_label: $('#kl').value }), '#e2');
    document.querySelectorAll('.vf').forEach(b => b.onclick = async () => { try { await api(`/opposition/observations/${b.dataset.o}/verify`, { verified: b.dataset.v === 'yes' }); PY.render(); } catch (e) { alert(e.message); } });
  });
})();
