// Decision Room (module 77). Seven rule-based seats around a Chair. Reads /api/decisionroom/*. No language model: every figure comes from server code.
(function () {
  if (!document.getElementById('dr-css')) { const l = document.createElement('link'); l.id = 'dr-css'; l.rel = 'stylesheet'; l.href = '/css/decisionroom.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, dt } = PY;
  const ui = { sid: null, seat: null, brief: '', pos: 'CB', player: '', club: '', busy: false };
  const COL = { support: '#4ADE80', concern: '#F2B84B', block: '#FF6B6B', abstain: '#5C6B80' };
  const STL = { support: 'Support', concern: 'Concern', block: 'Block', abstain: 'Abstain' };
  const REC = { proceed: 'Proceed', proceed_with_conditions: 'Proceed with conditions', hold: 'Hold', do_not_proceed: 'Do not proceed' };
  const RECCOL = { proceed: '#4ADE80', proceed_with_conditions: '#34D3B5', hold: '#F2B84B', do_not_proceed: '#FF6B6B' };
  const STATUS = { awaiting_approval: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', overridden: 'Overridden' };
  const SPILL = { awaiting_approval: 'p-gold', approved: 'p-teal', rejected: 'p-red', overridden: 'p-violet' };
  const ABBR = { scouting: 'SC', data: 'DA', forecast: 'FO', finance: 'FI', rights: 'RI', squad: 'SQ', medical: 'ME' };
  const SEATS = ['scouting', 'data', 'forecast', 'finance', 'rights', 'squad', 'medical'];
  const NAMES = { scouting: 'Scouting', data: 'Data', forecast: 'Forecast', finance: 'Finance', rights: 'Rights', squad: 'Squad', medical: 'Medical-availability' };
  const NOTICE = 'Rule-based seats, not an AI model. Demo data is synthetic.';

  function table(d) {
    const W = 600, H = 470, cx = 300, cy = 235, rx = 218, ry = 168, by = d ? Object.fromEntries(d.seats.map(s => [s.seat, s])) : {};
    const rc = d ? RECCOL[d.verdict.final_recommendation || d.verdict.recommendation] : '#5C6B80', awaiting = d && d.verdict.status === 'awaiting_approval';
    let g = `<svg class="dr-svg" viewBox="0 0 ${W} ${H}" role="group" aria-label="Round table: seven rule-based seats around the Chair"><defs><filter id="drg" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter></defs>
      <ellipse class="dr-rim" cx="${cx}" cy="${cy}" rx="${rx + 34}" ry="${ry + 30}"/><ellipse class="dr-rim2" cx="${cx}" cy="${cy}" rx="${rx - 70}" ry="${ry - 60}"/>`;
    const pos = SEATS.map((s, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / 7; return [s, cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
    pos.forEach(([s, x, y]) => { const st = by[s] ? by[s].stance : null; g += `<line class="dr-spoke" x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${st ? COL[st] : '#2A3447'}"/>`; });
    g += `<g class="dr-chair"><circle cx="${cx}" cy="${cy}" r="62" fill="${rc}" opacity=".16" filter="url(#drg)"/><circle class="core" cx="${cx}" cy="${cy}" r="54" stroke="${rc}"/>
      <text class="t1" x="${cx}" y="${cy - 14}">CHAIR</text>${d ? chairText(d, cx, cy) : `<text class="t2" x="${cx}" y="${cy + 6}">Idle</text><text x="${cx}" y="${cy + 22}" style="font-size:10px;fill:#93A1B5">no session</text>`}</g>`;
    pos.forEach(([s, x, y]) => {
      const r = by[s], st = r ? r.stance : null, c = st ? COL[st] : '#3A465A', sel = ui.seat === s;
      g += `<g class="dr-seat ${sel ? 'sel' : ''}" data-seat="${s}" tabindex="0" role="button" aria-label="${NAMES[s]} seat${st ? ', stance ' + STL[st] : ', no session yet'}. Open findings." transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
        <circle class="halo" r="40" fill="${c}" opacity=".3" filter="url(#drg)"/><circle class="ring" r="35" stroke="${c}"/><text class="ab" y="5">${ABBR[s]}</text>
        <circle class="dr-orb ${awaiting && st && st !== 'abstain' ? 'pulse' : ''}" cx="25" cy="-25" r="7" fill="${c}" stroke="#0C1320" stroke-width="2"/>
        <text class="nm" y="55">${NAMES[s]}</text><text class="st" y="68" fill="${c}">${st ? STL[st] : 'Idle'}</text></g>`;
    });
    return g + '</svg>';
  }
  function chairText(d, cx, cy) {
    const v = d.verdict, rec = v.final_recommendation || v.recommendation, w = { proceed: ['Proceed', ''], proceed_with_conditions: ['Proceed', 'with conditions'], hold: ['Hold', ''], do_not_proceed: ['Do not', 'proceed'] }[rec];
    return `<text class="t2" x="${cx}" y="${cy + 4}" style="fill:${RECCOL[rec]}">${w[0]}</text>${w[1] ? `<text class="t2" x="${cx}" y="${cy + 19}" style="fill:${RECCOL[rec]};font-size:11px">${w[1]}</text>` : ''}<text x="${cx}" y="${cy + 36}" style="font-size:9px;fill:#93A1B5;letter-spacing:.1em">${v.status === 'awaiting_approval' ? 'AWAITING' : (STATUS[v.status] || '').toUpperCase()}</text>`;
  }
  function seatPanel(d) {
    if (!d) return `<div class="dr-empty">Run a session to see what each seat found. Each seat reads real workspace data and returns findings with evidence labels.</div>`;
    const s = d.seats.find(x => x.seat === (ui.seat || '')) ;
    if (!s) return `<h3>Seats</h3><p class="sub">Click a seat on the table to read its findings.</p>${d.seats.map(x => `<button class="dr-sess" data-seat="${x.seat}"><span class="l1"><span>${esc(x.name)}</span><span class="pill" style="color:${COL[x.stance]};border-color:${COL[x.stance]}66">${STL[x.stance]}</span></span><span class="l2">${x.findings.length} finding(s) · ${x.missing.length} missing</span></button>`).join('')}`;
    return `<h3>${esc(s.name)} seat <span class="pill" style="color:${COL[s.stance]};border-color:${COL[s.stance]}66;background:${COL[s.stance]}1A">${STL[s.stance]}</span></h3>
      ${s.findings.map(f => `<div class="dr-find ${f.flag || ''}">${esc(f.text)}<div class="dr-ev"><span class="dr-lab">${esc(f.evidence_label)}</span><code>${esc(f.evidence_ref)}</code>${f.flag ? `<span style="color:${COL[f.flag]}">${esc(f.flag)}</span>` : ''}</div></div>`).join('') || '<p class="sub">No findings.</p>'}
      ${s.missing.length ? `<div class="dr-miss"><b>Missing or not available (never counted as zero)</b><ul>${s.missing.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
      <p style="margin-top:10px"><button class="dr-btn ghost" id="drback">All seats</button></p>`;
  }
  function stateBanner(v) {
    if (v.status === 'awaiting_approval') return `<div class="dr-state awaiting" role="status"><b>Awaiting human approval</b>This is a recommendation from rule-based seats. Nothing has been decided. A sporting director must approve, reject or override it with a written reason.</div>`;
    const who = `${esc(v.decided_by)} (${esc(v.decided_by_role)}) on ${esc(dt(v.decided_at))}`;
    if (v.status === 'approved') return `<div class="dr-state approved"><b>Approved</b>Approved by ${who}. Reason: ${esc(v.decision_reason)}</div>`;
    if (v.status === 'rejected') return `<div class="dr-state rejected"><b>Rejected</b>Rejected by ${who}. Reason: ${esc(v.decision_reason)}</div>`;
    return `<div class="dr-state overridden"><b>Overridden: Chair said ${esc(REC[v.recommendation])}, human decided ${esc(REC[v.final_recommendation])}</b>By ${who}. Reason: ${esc(v.decision_reason)}. Recorded in the audit chain.</div>`;
  }
  function verdictCard(d) {
    if (!d) return `<h3>Verdict</h3><div class="dr-empty">No verdict yet. The Chair combines the seven seats with the written rules and always waits for a human.</div>`;
    const v = d.verdict, s = d.session, list = (a, empty) => a.length ? `<ul class="dr-list">${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="sub">${empty}</p>`;
    const decide = v.status !== 'awaiting_approval' ? '' : d.can_decide ? `<div class="dr-decide"><div class="dr-h">Your decision (reason required)</div><textarea id="drreason" placeholder="Why are you approving, rejecting or overriding? This is written to the audit chain." aria-label="Decision reason"></textarea>
        <div class="btns"><button class="dr-btn" id="drap">Approve</button><button class="dr-btn red" id="drrj">Reject</button><span class="sub">or</span><select id="drovr" aria-label="Override to">${Object.keys(REC).filter(k => k !== v.recommendation).map(k => `<option value="${k}">${REC[k]}</option>`).join('')}</select><button class="dr-btn violet" id="drov">Override</button></div><div id="drerr"></div></div>`
      : `<p class="sub" style="margin-top:10px">Only the sporting director (permission decision.write) can approve, reject or override. Your role can read this verdict.</p>`;
    return `<div class="dr-verdict"><div><h3>Verdict: ${esc(s.player_name)} to ${esc(s.club_name)} ${s.is_synthetic ? '<span class="syn">synthetic</span>' : ''}</h3>
      <span class="dr-rec ${v.recommendation}">${esc(REC[v.recommendation])}</span> <span class="pill ${SPILL[v.status]}">${STATUS[v.status]}</span>
      ${stateBanner(v)}
      <div class="dr-h">Reasons</div>${list(v.reasons, 'None.')}
      <div class="dr-h">Conditions</div>${list(v.conditions, 'No conditions.')}
      <div class="dr-h">Unresolved (missing, not zero)</div>${list(v.unresolved, 'Nothing unresolved.')}
      <div class="dr-h">Confidence note</div><p class="sub" style="line-height:1.5">${esc(v.confidence_note)}</p>${decide}</div>
      <div><div class="dr-h" style="margin-top:0">Decision history for this session</div>${d.history.map(h => `<div class="dr-find ${h.status === 'approved' ? 'support' : h.status === 'rejected' ? 'block' : h.status === 'overridden' ? '' : 'concern'}"><b>#${h.seq} ${STATUS[h.status]}</b> · Chair: ${esc(REC[h.recommendation])}${h.final_recommendation && h.final_recommendation !== h.recommendation ? ` → ${esc(REC[h.final_recommendation])}` : ''}<div class="dr-ev"><span>${esc(dt(h.decided_at || h.created_at))}</span>${h.decided_by ? `<span>${esc(h.decided_by)} · ${esc(h.decided_by_role)}</span>` : ''}</div>${h.decision_reason ? `<div class="sub" style="margin-top:4px">${esc(h.decision_reason)}</div>` : ''}</div>`).join('')}
        <div class="dr-h">Chair rules (fixed, in code)</div><ol class="dr-rules">${d.rules.map(r => `<li${v.rules_fired.includes(r.id) ? ' style="color:#EAF0F8"' : ''}><b>${r.id}</b> ${esc(r.text)}${v.rules_fired.includes(r.id) ? ' <span class="pill p-teal">fired</span>' : ''}</li>`).join('')}</ol></div></div>`;
  }
  async function page() {
    const [list, briefs, clubs] = await Promise.all([api('/decisionroom/sessions'), api('/briefs').catch(() => []), api('/clubs').catch(() => [])]);
    const players = await api('/players?position=' + ui.pos).catch(() => []);
    if (!ui.sid && list.sessions.length) ui.sid = list.sessions[0].id;
    let d = null; if (ui.sid) { try { d = await api('/decisionroom/sessions/' + ui.sid); } catch { ui.sid = null; } }
    if (!ui.brief && briefs.length) ui.brief = briefs[0].id; if (!ui.player && players.length) ui.player = players[0].id;
    PY.shell('decisionroom', `${PY.head('Decision Room', 'Seven rule-based seats review one recruitment decision against real workspace data. The Chair writes a verdict and waits for a human.')}
      <div class="dr-notice" role="note"><i></i>${NOTICE}<span>No language model runs here: every seat is a fixed rule over workspace data, and every number is computed in tested code.</span></div>
      <div class="card"><div class="dr-run">
        <label>Brief<select id="drb">${briefs.map(b => `<option value="${b.id}" ${b.id === ui.brief ? 'selected' : ''}>${esc(b.title)} (${b.current.status})</option>`).join('') || '<option value="">No briefs yet</option>'}</select></label>
        <label>Position<select id="drpos">${['GK', 'CB', 'FB', 'CM', 'ST'].map(p => `<option ${p === ui.pos ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label>Player<select id="drp">${players.map(p => `<option value="${p.id}" ${p.id === ui.player ? 'selected' : ''}>${esc(p.name)} · ${esc(p.club || '')}</option>`).join('') || '<option value="">No players</option>'}</select></label>
        <label>Destination club<select id="drc"><option value="">Our squad club (default)</option>${clubs.map(c => `<option value="${c.id}" ${c.id === ui.club ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <button class="dr-btn" id="drgo" ${briefs.length && players.length ? '' : 'disabled'}>Run decision room</button><button class="dr-btn ghost" id="drdemo">Run on demo player</button></div><div id="drrunerr"></div></div>
      <div class="dr-main"><div class="card dr-table-card">${table(d)}<div class="dr-legend">${Object.keys(COL).map(k => `<span><i style="background:${COL[k]}"></i>${STL[k]}</span>`).join('')}<span>Click a seat to read its findings</span></div></div>
        <div class="card dr-panel" id="drseat" style="max-height:620px;overflow:auto">${seatPanel(d)}</div></div>
      <div class="grid2" style="grid-template-columns:minmax(0,2.2fr) minmax(0,1fr);align-items:start"><div class="card">${verdictCard(d)}</div>
        <div class="card"><h3>Sessions (history kept)</h3>${list.sessions.map(s => `<button class="dr-sess ${s.id === ui.sid ? 'sel' : ''}" data-sid="${s.id}"><span class="l1"><span>${esc(s.player_name)} → ${esc(s.club_name)}</span><span class="pill ${SPILL[s.status]}">${STATUS[s.status]}</span></span><span class="l2">${esc(REC[s.final_recommendation || s.recommendation])}${s.final_recommendation && s.final_recommendation !== s.recommendation ? ' (human override)' : ''} · ${esc(dt(s.created_at))} · ${esc(s.created_by_role)}${s.is_synthetic ? ' · synthetic' : ''}</span></button>`).join('') || '<div class="dr-empty">No sessions yet. Run one, or use the demo player.</div>'}</div></div>`);
    wire(d);
  }
  const go = async (path, body, errEl) => { if (ui.busy) return; ui.busy = true; try { const r = await api(path, body); ui.sid = r.session.id; ui.seat = null; ui.busy = false; await page(); } catch (e) { ui.busy = false; msg($(errEl), e); } };
  function wire(d) {
    document.querySelectorAll('[data-seat]').forEach(el => { const open = () => { ui.seat = el.dataset.seat; page(); }; el.onclick = open; el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }; });
    document.querySelectorAll('[data-sid]').forEach(el => el.onclick = () => { ui.sid = el.dataset.sid; ui.seat = null; page(); });
    if ($('#drback')) $('#drback').onclick = () => { ui.seat = null; page(); };
    $('#drb').onchange = (e) => ui.brief = e.target.value; $('#drp').onchange = (e) => ui.player = e.target.value; $('#drc').onchange = (e) => ui.club = e.target.value;
    $('#drpos').onchange = (e) => { ui.pos = e.target.value; ui.player = ''; page(); };
    $('#drgo').onclick = () => go('/decisionroom/sessions', { brief_id: $('#drb').value, player_id: $('#drp').value, club_id: $('#drc').value || undefined }, '#drrunerr');
    $('#drdemo').onclick = () => go('/decisionroom/demo', {}, '#drrunerr');
    if (!d) return;
    const dec = async (kind, extra) => { try { await api(`/decisionroom/sessions/${d.session.id}/${kind}`, { reason: $('#drreason').value, ...extra }); await page(); } catch (e) { msg($('#drerr'), e); } };
    if ($('#drap')) { $('#drap').onclick = () => dec('approve'); $('#drrj').onclick = () => dec('reject'); $('#drov').onclick = () => dec('override', { recommendation: $('#drovr').value }); }
  }
  PY.register('decisionroom', 'Decision Room', 38, 'Decide', page);
})();
