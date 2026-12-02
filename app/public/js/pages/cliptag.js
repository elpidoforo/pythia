// Clip Tagger and Pitch Calibrator (module 85). Manual tagging only. No video is stored or fetched.
(function () {
  const { $, esc, api, msg, syn } = PY;
  const ui = { clip: null, tag: null, rows: [], test: null, last: null };
  const CSS = '.ct-cols{display:grid;grid-template-columns:300px minmax(0,1fr);gap:14px;align-items:start}.ct-list{max-height:520px;overflow:auto}.ct-clip{display:block;width:100%;text-align:left;padding:7px 9px;margin-bottom:5px;border-radius:9px;border:1px solid var(--line);background:var(--glass);color:var(--text);cursor:pointer;font-size:12px}.ct-clip.on{border-color:var(--teal)}.ct-keys{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.ct-key{padding:6px 9px;border-radius:9px;border:1px solid var(--line);background:var(--glass);color:var(--text);cursor:pointer;font-size:12px}.ct-key.on{border-color:var(--teal);background:rgba(52,211,181,.15)}.ct-key kbd{font-family:Montserrat,sans-serif;font-weight:700;color:var(--teal);margin-right:5px}.ct-pitch{width:100%;max-width:720px;border-radius:12px;background:#0b2a2a}.ct-pitch .lm{cursor:pointer}.ct-pitch .lm:hover{r:1.6}.ct-rows input{width:80px}.ct-note{border:1px dashed rgba(242,184,75,.6);border-radius:10px;padding:8px 10px;font-size:12px;color:var(--mut)}';
  if (!document.getElementById('ct-css')) { const s = document.createElement('style'); s.id = 'ct-css'; s.textContent = CSS; document.head.appendChild(s); }
  const num = (v) => { const s = String(v ?? '').trim(); if (s === '') return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
  function pitchSvg(meta, rows, test) {
    const used = new Set(rows.map(r => r.landmark)), L = meta.pitch.length, W = meta.pitch.width, lm = (id) => meta.landmarks.find(l => l.id === id);
    let s = `<svg class="ct-pitch" viewBox="-4 -4 ${L + 8} ${W + 8}" role="img" aria-label="Pitch with landmark points; click a point to add it to the calibration"><g fill="none" stroke="rgba(255,255,255,.4)" stroke-width=".3"><rect x="0" y="0" width="${L}" height="${W}"/><line x1="${L / 2}" y1="0" x2="${L / 2}" y2="${W}"/><circle cx="${L / 2}" cy="${W / 2}" r="9.15"/>
      <rect x="0" y="13.84" width="16.5" height="40.32"/><rect x="${L - 16.5}" y="13.84" width="16.5" height="40.32"/><rect x="0" y="24.84" width="5.5" height="18.32"/><rect x="${L - 5.5}" y="24.84" width="5.5" height="18.32"/></g>`;
    for (const l of meta.landmarks) { const on = used.has(l.id); s += `<circle class="lm" data-lm="${esc(l.id)}" cx="${l.x}" cy="${l.y}" r="1.1" fill="${on ? '#34D3B5' : 'rgba(255,255,255,.55)'}" stroke="#04141A" stroke-width=".25" tabindex="0" role="button" aria-label="${esc(l.label)}"><title>${esc(l.label)} (${l.x}, ${l.y} m)</title></circle>`; }
    rows.forEach((r, i) => { const l = lm(r.landmark); if (l) s += `<text x="${l.x + 1.6}" y="${l.y - 1.2}" font-size="2.6" fill="#34D3B5" font-family="Montserrat,sans-serif">${i + 1}</text>`; });
    if (test && test.pitch) s += `<circle cx="${test.pitch[0]}" cy="${test.pitch[1]}" r="1.4" fill="#F2B84B" stroke="#04141A" stroke-width=".3"><title>Mapped point ${test.pitch[0]}, ${test.pitch[1]} m</title></circle>`;
    return s + '</svg>';
  }
  async function page() {
    const meta = await api('/cliptag/overview');
    const canW = ['u_an', 'u_s1', 'u_s2'].includes(PY.me()), canX = ['u_sd', 'u_an', 'u_ad'].includes(PY.me());
    if (!ui.clip && meta.clips.length) ui.clip = meta.clips[0].clip_ref;
    const clip = meta.clips.find(c => c.clip_ref === ui.clip) || null, anySyn = meta.clips.some(c => c.is_synthetic) || meta.recent_tags.some(t => t.is_synthetic);
    const key = Object.fromEntries(meta.vocabulary.map(v => [v.hotkey, v.key]));
    PY.shell('cliptag', `${PY.head('Clip Tagger', 'Tag moments in a clip by hand and calibrate the pitch from landmarks. Every tag is labelled club-tagged and nothing is confirmed automatically.')}
    <div class="ct-note" style="margin-bottom:12px">${meta.notes.map(esc).join(' ')} ${anySyn ? syn : ''}</div>
    <div class="ct-cols"><div class="card"><h3>Clips</h3><div class="ct-list">${meta.clips.map(c => `<button class="ct-clip ${c.clip_ref === ui.clip ? 'on' : ''}" data-c="${esc(c.clip_ref)}"><b>${esc(c.clip_ref)}</b> ${c.is_synthetic ? '<span class="pill p-gold">Synthetic sample</span>' : ''}<br><span class="mut">${c.minute != null ? 'min ' + c.minute + ' · ' : ''}${esc(c.tag || c.source)} · ${c.tags} tags · ${c.calibration ? 'calibrated, RMS ' + c.calibration.rms_m.toFixed(2) + ' m' : 'not calibrated'}</span></button>`).join('') || '<div class="sub">No clips yet. Type a clip reference below to start one.</div>'}</div>
      ${canX ? '<button class="btn ghost" id="ctx" style="margin-top:8px">Export event log (JSON)</button>' : ''}<div id="cte"></div></div>
    <div class="col"><div class="card" id="ct-form"><h3>Tag a moment</h3>
      <div class="form"><label>Clip reference<input id="cr" value="${esc(ui.clip || '')}" placeholder="e.g. match12-first-half"></label><label>Video reference (optional, stored as text, never opened)<input id="cu" size="28" placeholder="local file name or https address"></label></div>
      <div class="form"><label>Minute<input id="cm" type="number" min="0" max="130" style="width:80px"></label><label>Player (optional)<select id="cp"><option value="">none</option>${meta.players.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`).join('')}</select></label>
        <label>Image point x,y (optional, needs calibration)<span><input id="cx" style="width:70px" placeholder="x"> <input id="cy" style="width:70px" placeholder="y"></span></label></div>
      <div class="ct-keys" id="keys">${meta.vocabulary.map(v => `<button type="button" class="ct-key ${ui.tag === v.key ? 'on' : ''}" data-k="${v.key}"><kbd>${esc(v.hotkey.toUpperCase())}</kbd>${esc(v.label)}</button>`).join('')}</div>
      <div class="sub">Press a hotkey to choose the tag, then Enter to save. Selected: <b id="sel">${ui.tag ? esc(meta.vocabulary.find(v => v.key === ui.tag).label) : 'none'}</b></div>
      ${canW ? '<button class="btn" id="ctb" style="margin-top:8px">Save tag (club-tagged)</button>' : '<div class="sub">Your role can read tags but not add them.</div>'}<div id="cte2"></div>
      ${clip ? `<div class="sub" style="margin-top:8px">Recent tags in this clip: ${meta.recent_tags.filter(t => t.clip_ref === clip.clip_ref).slice(0, 6).map(t => `${esc(t.tag)} @${t.minute}${t.pitch_point ? ` (${t.pitch_point.x}, ${t.pitch_point.y} m)` : ''}`).join(' · ') || 'none yet'}</div>` : ''}</div>
    <div class="card"><h3>Pitch calibration helper</h3><p class="sub">Click a landmark on the pitch to add it, then type where you see that same landmark in the video frame (pixels from the top-left corner). Use four or more, spread out, with no three in a line. Five or more give a real error check.</p>
      <div id="psvg"></div><div class="ct-rows" id="rows"></div>
      <div class="form" style="margin-top:8px"><label>Test image point x,y<span><input id="tx" style="width:70px"> <input id="ty" style="width:70px"></span></label><button class="btn ghost" id="cck" type="button">Check calibration</button>${canW ? '<button class="btn" id="csv" type="button">Save calibration for this clip</button>' : ''}</div>
      <div id="cres" class="sub" style="margin-top:8px"></div><div id="cte3"></div></div></div></div>`);
    document.querySelectorAll('.ct-clip').forEach(b => b.onclick = () => { ui.clip = b.dataset.c; ui.rows = []; ui.test = null; PY.render(); });
    const setTag = (k) => { ui.tag = k; $('#sel').textContent = meta.vocabulary.find(v => v.key === k).label; document.querySelectorAll('.ct-key').forEach(b => b.classList.toggle('on', b.dataset.k === k)); };
    document.querySelectorAll('.ct-key').forEach(b => b.onclick = () => setTag(b.dataset.k));
    const save = async () => { try {
      const body = { clip_ref: $('#cr').value, clip_url: $('#cu').value || undefined, minute: num($('#cm').value), tag: ui.tag, player_id: $('#cp').value || undefined };
      const ix = num($('#cx').value), iy = num($('#cy').value); if (ix != null && iy != null) body.image_point = [ix, iy];
      await api('/cliptag/tag', body); ui.clip = body.clip_ref.trim(); PY.render(); } catch (e) { msg($('#cte2'), e); } };
    if ($('#ctb')) $('#ctb').onclick = save;
    if (!window.__ctKeys) { window.__ctKeys = true; document.addEventListener('keydown', (e) => {
      if (!document.getElementById('ct-form') || e.ctrlKey || e.metaKey || e.altKey) return; const t = e.target, typing = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if (e.key === 'Enter' && typing && t.closest && t.closest('#ct-form') && document.getElementById('ctb')) { e.preventDefault(); document.getElementById('ctb').click(); return; }
      if (typing) return; const k = window.__ctKey && window.__ctKey[e.key.toLowerCase()]; if (k) { document.querySelector(`.ct-key[data-k="${k}"]`)?.click(); e.preventDefault(); } else if (e.key === 'Enter' && document.getElementById('ctb')) document.getElementById('ctb').click(); }); }
    window.__ctKey = key;
    function drawRows() {
      $('#psvg').innerHTML = pitchSvg(meta, ui.rows, ui.test);
      $('#psvg').querySelectorAll('.lm').forEach(c => { const add = () => { if (!ui.rows.find(r => r.landmark === c.dataset.lm)) { syncRows(); ui.rows.push({ landmark: c.dataset.lm, x: '', y: '' }); drawRows(); } }; c.onclick = add; c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); add(); } }; });
      $('#rows').innerHTML = ui.rows.length ? `<table class="table"><tr><th>#</th><th>Landmark</th><th>Image x</th><th>Image y</th><th></th></tr>${ui.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(meta.landmarks.find(l => l.id === r.landmark).label)}</td><td><input data-i="${i}" data-f="x" value="${esc(r.x)}"></td><td><input data-i="${i}" data-f="y" value="${esc(r.y)}"></td><td><button class="btn ghost" data-rm="${i}" type="button">Remove</button></td></tr>`).join('')}</table>` : '<div class="sub">No landmarks chosen yet.</div>';
      $('#rows').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { syncRows(); ui.rows.splice(+b.dataset.rm, 1); drawRows(); });
    }
    function syncRows() { document.querySelectorAll('#rows input').forEach(i => { ui.rows[+i.dataset.i][i.dataset.f] = i.value; }); }
    const pairs = () => { syncRows(); return ui.rows.map(r => ({ landmark: r.landmark, image: [num(r.x), num(r.y)] })); };
    async function calibrate(store) { const el = $('#cres'); try {
      const tx = num($('#tx').value), ty = num($('#ty').value), body = { clip_ref: $('#cr').value || ui.clip || 'unnamed', pairs: pairs(), dry_run: !store, map_points: tx != null && ty != null ? [[tx, ty]] : [] };
      if (body.pairs.some(p => p.image.some(v => v == null))) { el.innerHTML = '<span style="color:var(--gold)">Fill in image x and y for every chosen landmark.</span>'; return; }
      const r = await api('/cliptag/calibrate', body); const m = r.mapped[0];
      ui.test = m && m.pitch ? { pitch: m.pitch } : null; drawRows();
      el.innerHTML = `<div><span class="pill p-teal">${store ? 'Saved' : 'Not saved'}</span> ${r.n_pairs} pairs · RMS error <b>${r.rms_m.toFixed(3)} m</b> (max ${r.max_err_m.toFixed(3)} m, gate ${r.max_rms_m} m)${r.error_informative ? '' : ' <span class="pill p-gold">error not informative with 4 pairs</span>'}</div>${(r.warnings || []).map(w => `<div style="color:var(--gold)">${esc(w)}</div>`).join('')}${m ? `<div>Mapped point: ${m.pitch ? `<b>${m.pitch[0]}, ${m.pitch[1]} m</b> on the pitch` : 'cannot be mapped (unknown)'}</div>` : ''}`;
      if (store) setTimeout(() => PY.render(), 700);
    } catch (e) { el.innerHTML = e.message ? `<span class="pill p-red">${e.message.startsWith('Calibration refused') ? 'Refused' : 'Error'}</span> ${esc(e.message)}` : 'Error'; } }
    $('#cck').onclick = () => calibrate(false); if ($('#csv')) $('#csv').onclick = () => calibrate(true);
    if ($('#ctx')) $('#ctx').onclick = async () => { try { const d = await api('/cliptag/export'), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })); a.download = 'pythia-cliptag-events.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); } catch (e) { msg($('#cte'), e); } };
    drawRows();
  }
  PY.register('cliptag', 'Clip Tagger', 63, 'Recruit', page);
})();
