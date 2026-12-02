// Scout AI (module 82). An optional language model words rows already in the platform; code checks every claim. Green = verified against a row, red = unsupported.
(function () {
  if (!document.getElementById('sa-css')) { const l = document.createElement('link'); l.id = 'sa-css'; l.rel = 'stylesheet'; l.href = '/css/scoutai.css'; document.head.appendChild(l); }
  const { $, esc, api, msg } = PY;
  const ui = { pos: 'CB', player: '', report: null, chk: null, busy: false };
  const REASON = { disabled: 'AI is off (no key)', cap_reached: 'Daily AI call cap reached', timeout: 'The model timed out', canary_leak: 'Output rejected: it tried to reveal a protected token', not_json: 'Model did not return JSON', schema: 'Model output did not match the schema', no_verified_claims: 'No claim could be verified', bad_response: 'Bad model response', network_error: 'Network error' };
  const why = (r) => REASON[r] || (r ? 'AI unavailable (' + r + ')' : '');
  const fmt = (v) => (v === null || v === undefined ? 'unknown' : String(v));
  function banner(s) {
    return s.enabled
      ? `<div class="sa-banner on" role="status"><b>AI is ON</b> model ${esc(s.model)} · ${s.used_today} of ${s.daily_cap} calls used today <span>The key is never shown. The model only words rows already in the platform and every claim is checked.</span></div>`
      : `<div class="sa-banner off" role="status"><b>AI is OFF</b> reports are written by code from the rows <span>No key is set on the server. Everything below still works, without a language model.</span></div>`;
  }
  function reportCard(r) {
    if (!r) return '<div class="card"><h3>Report</h3><p class="sub">Pick a player and write a report. Each sentence is a claim tied to a row; it turns green when the number matches the row and red when it does not.</p></div>';
    const tag = r.source === 'ai' ? `<span class="sa-ai">AI-written, not a forecast · ${esc(r.model)}</span>` : `<span class="pill">${esc(r.label)}</span>`;
    return `<div class="card"><h3>Report ${r.is_synthetic ? PY.syn : ''} ${tag}</h3>
      ${r.ai && r.ai.enabled && !r.ai.used ? `<p class="sub">The AI answer was not used (${esc(why(r.ai.reason))}); this is the code-written template instead.</p>` : ''}
      <p class="sub">${r.counts.verified} verified · ${r.counts.unsupported} unsupported · ${r.counts.dropped} dropped (text not tied to a claim). ${esc(r.notice)}</p>
      ${r.claims.map(c => `<div class="sa-claim ${c.status === 'verified' ? 'ok' : 'bad'}"><span class="sa-tag ${c.status === 'verified' ? 'ok' : 'bad'}">${c.status === 'verified' ? 'VERIFIED' : 'UNSUPPORTED'}</span>${esc(c.text)}<div><code>${esc(c.row_id)} · ${esc(c.field)} · claimed ${esc(fmt(c.value))} · row says ${esc(fmt(c.evidence_value))}${c.reason ? ' · ' + esc(c.reason) : ''}</code></div></div>`).join('') || '<p class="sub">No claims.</p>'}
      ${r.dropped.length ? `<p class="sub">Dropped: ${r.dropped.map(d => esc(d.kind + (d.key ? ' (' + d.key + ')' : ''))).join(', ')}</p>` : ''}
      <details><summary class="sub">Evidence rows given to the writer (${r.evidence.length})</summary>${r.evidence.map(e => `<div class="sub"><b>${esc(e.row_id)}</b> ${esc(JSON.stringify(e.fields))}</div>`).join('')}</details></div>`;
  }
  function chkCard(c) {
    if (!c) return '';
    return `<div class="card"><h3>Note versus numbers ${c.is_synthetic ? PY.syn : ''}</h3><p class="sub">${esc(c.method)} ${esc(c.notice)}</p>
      ${c.results.length ? c.results.map(r => `<div class="sa-chk ${r.status}"><b>${r.status === 'check_this' ? 'CHECK THIS' : r.status === 'abstain' ? 'ABSTAIN' : r.status.toUpperCase()}</b> · note says ${esc(r.metric)} is ${r.direction === 'high' ? 'strong' : 'weak'} ("${esc(r.phrase)}")<div class="sub">${esc(r.reason)}</div></div>`).join('') : '<p class="sub">No checkable claim found in the note (the rules know aerial, progressive passing, defensive, final-third and overall-output wording).</p>'}</div>`;
  }
  async function page() {
    const [s, players] = await Promise.all([api('/scoutai/status'), api('/players?position=' + ui.pos).catch(() => [])]);
    if (!ui.player && players.length) ui.player = players[0].id;
    PY.shell('scoutai', `${PY.head('Scout AI', 'Plain-language reports on one player, with every claim checked against the rows. Synthetic sample data.')}
      ${banner(s)}
      <div class="card"><div class="sa-run">
        <label>Position<select id="sapos">${['GK', 'CB', 'FB', 'CM', 'ST'].map(p => `<option ${p === ui.pos ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label>Player<select id="sap">${players.map(p => `<option value="${esc(p.id)}" ${p.id === ui.player ? 'selected' : ''}>${esc(p.name)} · ${esc(p.club || '')}</option>`).join('') || '<option value="">No players</option>'}</select></label>
        <button class="sa-btn" id="sago" ${players.length ? '' : 'disabled'}>Write report</button></div><div id="saerr"></div></div>
      ${reportCard(ui.report)}
      <div class="card"><h3>Does the scout note match the numbers?</h3><p class="sub">Paste a note. Keyword rules find claims like "excellent in the air" and compare them with percentiles computed in code. It says "check this", never a verdict, and abstains when the peer sample is small. No AI is used.</p>
        <textarea class="sa-note" id="sanote" maxlength="2000" aria-label="Scout note" placeholder="e.g. Excellent in the air but poor passing range.">${esc(ui.note || '')}</textarea>
        <p><button class="sa-btn" id="sachk" ${players.length ? '' : 'disabled'}>Check note</button></p><div id="saerr2"></div></div>
      ${chkCard(ui.chk)}`);
    $('#sapos').onchange = (e) => { ui.pos = e.target.value; ui.player = ''; ui.report = null; ui.chk = null; page(); };
    $('#sap').onchange = (e) => { ui.player = e.target.value; ui.report = null; ui.chk = null; };
    $('#sago').onclick = async () => { if (ui.busy) return; ui.busy = true; $('#sago').disabled = true; try { ui.report = await api('/scoutai/report', { player_id: $('#sap').value }); ui.busy = false; await page(); } catch (e) { ui.busy = false; $('#sago').disabled = false; msg($('#saerr'), e); } };
    $('#sachk').onclick = async () => { ui.note = $('#sanote').value; try { ui.chk = await api('/scoutai/contradictions', { player_id: $('#sap').value, note: ui.note }); await page(); } catch (e) { msg($('#saerr2'), e); } };
  }
  PY.register('scoutai', 'Scout AI', 59, 'Recruit', page);
})();
