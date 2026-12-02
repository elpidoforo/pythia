// TOOLS B / Alerts (module 70). Rule-based, no ML. Every alert shows the rows that triggered it.
(function () {
  if (!document.getElementById('toolsB-css')) { const l = document.createElement('link'); l.id = 'toolsB-css'; l.rel = 'stylesheet'; l.href = '/css/toolsB.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn } = PY;
  const ui = { status: 'open', severity: '', kind: '', rules: false, edit: null };
  const SEV = { high: 'p-red', warn: 'p-gold', info: 'p-blue' }, COL = { high: '#FF6B6B', warn: '#F2B84B', info: '#6EA8FF' };
  const KIND_SHORT = { contract_end: 'Contract', availability_change: 'Availability', minutes_drop: 'Minutes', licence_renewal: 'Licence', forecast_due: 'Forecast due' };
  const dayOf = (s) => s ? String(s).slice(0, 10) : 'undated';
  function evidenceHtml(a) {
    const e = a.evidence, skip = new Set(['caveat']), out = Object.entries(e).filter(([k, v]) => !skip.has(k) && v !== null && v !== undefined).map(([k, v]) => `<span>${esc(k.replace(/_/g, ' '))} <b>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</b></span>`);
    return `<div class="tb-ev">${out.join('')}</div>${e.caveat ? `<div class="tb-ev"><span>${esc(e.caveat)}</span></div>` : ''}`;
  }
  function timeline(tl) {
    const W = 640, H = 120, padL = 14, padR = 14, base = 86;
    if (!tl.length) return '<div class="sub" style="padding:26px 0">No open alerts to place on a timeline. Press Evaluate now.</div>';
    const months = tl.map(t => t.month), max = Math.max(...tl.map(t => t.high + t.warn + t.info)), step = Math.min(70, (W - padL - padR) / months.length), bw = Math.min(34, step - 10);
    let s = `<svg class="tb-tl" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Open alerts by event month"><line x1="${padL}" x2="${W - padR}" y1="${base}" y2="${base}" stroke="rgba(255,255,255,.18)"/>`;
    tl.forEach((t, i) => { const x = padL + i * step + 4; let y = base; for (const sv of ['high', 'warn', 'info']) { const h = t[sv] / max * 60; if (h) { y -= h; s += `<rect x="${x}" y="${y}" width="${bw}" height="${h}" rx="3" fill="${COL[sv]}" opacity=".9"><title>${t.month} ${sv}: ${t[sv]}</title></rect>`; } }
      s += `<text x="${x + bw / 2}" y="${base + 14}" text-anchor="middle">${t.month === 'undated' ? 'undated' : t.month.slice(2)}</text><text x="${x + bw / 2}" y="${y - 4}" text-anchor="middle" style="fill:#EAF0F8">${t.high + t.warn + t.info}</text>`; });
    return s + `</svg><div class="tb-legend"><span><i style="background:${COL.high}"></i>high</span><span><i style="background:${COL.warn}"></i>warn</span><span><i style="background:${COL.info}"></i>info</span><span>Month of the event that triggered the alert (contract end, status entry, renewal or outcome due date). Month label is YY-MM.</span></div>`;
  }
  function paramText(r) { const p = r.params; return Object.entries(p).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join('/') : v}`).join(', '); }
  async function page() {
    const q = new URLSearchParams(); if (ui.status) q.set('status', ui.status); if (ui.severity) q.set('severity', ui.severity); if (ui.kind) q.set('kind', ui.kind);
    const [f, rules] = await Promise.all([api('/alerts?' + q), api('/alerts/rules')]);
    const c = f.counts, maxr = Math.max(1, ...f.by_rule.map(r => r.total));
    PY.shell('alerts', `${PY.head('Alerts', 'Rule-based checks over this workspace. No model, no guessing: each alert lists the rows that triggered it.')}
    <div class="tb-kpis"><div class="card kpi"><b>${c.open}</b><span>Open alerts</span></div><div class="card kpi"><b style="color:var(--red)">${c.high_open}</b><span>High severity open</span></div><div class="card kpi"><b>${c.acknowledged}</b><span>Acknowledged</span></div><div class="card kpi"><b>${c.snoozed}</b><span>Snoozed</span></div></div>
    <div class="tb-grid"><div class="card"><h3>Timeline of open alerts</h3>${timeline(f.timeline)}</div>
    <div class="card"><h3>Counts by rule <span class="sub">(open / total)</span></h3><div class="tb-bars">${f.by_rule.map(r => `<div class="tb-bar ${r.enabled ? '' : 'off'}" title="${esc(r.name)}"><span class="nm">${esc(r.name)}</span><span class="tr"><i class="sev-${r.severity}" style="width:${r.total / maxr * 100}%"></i></span><span>${r.open}/${r.total}</span></div>`).join('') || '<span class="sub">No rules visible to your role.</span>'}</div></div></div>
    <div class="card"><div class="top"><h3>Alert feed</h3><div class="form">${f.can.manage ? '<button class="btn" id="ev">Evaluate now</button>' : ''}<button class="btn ghost" id="rl">${ui.rules ? 'Hide' : 'Show'} rules (${rules.length})</button></div></div><div id="e1"></div>
    <div class="tb-chips" style="margin-bottom:10px">${[['open', 'Open'], ['acknowledged', 'Acknowledged'], ['snoozed', 'Snoozed'], ['', 'All']].map(([v, l]) => `<button class="tb-chip ${ui.status === v ? 'on' : ''}" data-st="${v}">${l}</button>`).join('')}<span style="width:14px"></span>
      ${[['', 'Any severity'], ['high', 'High'], ['warn', 'Warn'], ['info', 'Info']].map(([v, l]) => `<button class="tb-chip ${ui.severity === v ? 'on' : ''}" data-sv="${v}">${l}</button>`).join('')}<span style="width:14px"></span>
      <select id="kf"><option value="">All rule kinds</option>${Object.entries(f.kinds).map(([k, v]) => `<option value="${k}" ${ui.kind === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div>
    <div class="tb-feed">${f.alerts.map(a => `<div class="tb-alert ${a.severity} ${a.status}"><div><span class="pill ${SEV[a.severity]}">${a.severity}</span><div class="sub" style="margin-top:6px">${esc(KIND_SHORT[a.kind])}</div></div>
      <div><h4>${esc(a.title)}</h4><div class="sub">${esc(a.rule_name)} · event ${esc(dayOf(a.event_date))} · first seen ${esc(dayOf(a.first_seen))}${a.status === 'snoozed' ? ' · snoozed until ' + esc(dayOf(a.snooze_until)) : ''}${a.status === 'acknowledged' ? ' · acknowledged by ' + esc(a.acked_by) : ''}</div>${evidenceHtml(a)}</div>
      <div class="tb-btns">${f.can.ack ? (a.status === 'open' ? `<button class="btn" data-ack="${a.id}">Acknowledge</button><button class="btn ghost" data-sn="${a.id}">Snooze 7d</button>` : `<button class="btn ghost" data-ro="${a.id}">Reopen</button>`) : ''}</div></div>`).join('') || `<div class="sub" style="padding:24px 0;text-align:center">No alerts in this view. ${c.open + c.acknowledged + c.snoozed === 0 ? 'Press Evaluate now to run the enabled rules.' : ''}</div>`}</div></div>
    ${ui.rules ? rulesCard(rules, f) : ''}`);
    wire(f, rules);
  }
  function rulesCard(rules, f) {
    return `<div class="card"><h3>Rules for this tenant</h3><table><tr><th>On</th><th>Rule</th><th>Kind</th><th>Parameters</th><th>Severity</th><th></th></tr>${rules.map(r => `<tr><td><input type="checkbox" data-en="${r.id}" ${r.enabled ? 'checked' : ''} ${f.can.manage ? '' : 'disabled'}></td><td>${esc(r.name)}</td><td>${esc(r.label)}</td><td class="sub">${esc(paramText(r))}</td><td><span class="pill ${SEV[r.severity]}">${r.severity}</span></td><td>${f.can.manage ? `<button class="btn ghost" data-del="${r.id}">Delete</button>` : ''}</td></tr>`).join('')}</table>
    ${f.can.manage ? `<h3 style="margin-top:14px">Add a rule</h3><div class="form"><label>Kind<select id="nk">${Object.entries(f.kinds).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></label><label>Name<input id="nn" size="30" placeholder="optional"></label><label>Parameters (JSON)<input id="np" size="40"></label><label>Severity<select id="ns"><option>info</option><option selected>warn</option><option>high</option></select></label><button class="btn" id="na">Add rule</button></div>
    <div class="sub" id="hint"></div><div id="e2"></div>` : ''}</div>`;
  }
  function wire(f, rules) {
    const go = () => PY.render(); const run = async (fn, el) => { try { await fn(); await page(); } catch (e) { msg($(el || '#e1'), e); } };
    document.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { ui.status = b.dataset.st; page(); }); document.querySelectorAll('[data-sv]').forEach(b => b.onclick = () => { ui.severity = b.dataset.sv; page(); });
    $('#kf').onchange = (e) => { ui.kind = e.target.value; page(); }; $('#rl').onclick = () => { ui.rules = !ui.rules; page(); };
    if ($('#ev')) $('#ev').onclick = () => run(async () => { const r = await api('/alerts/evaluate', {}); ui.status = 'open'; $('#e1').innerHTML = ''; ui.flash = r; });
    document.querySelectorAll('[data-ack]').forEach(b => b.onclick = () => run(() => api(`/alerts/${b.dataset.ack}/ack`, {})));
    document.querySelectorAll('[data-sn]').forEach(b => b.onclick = () => run(() => api(`/alerts/${b.dataset.sn}/snooze`, { days: 7 })));
    document.querySelectorAll('[data-ro]').forEach(b => b.onclick = () => run(() => api(`/alerts/${b.dataset.ro}/reopen`, {})));
    document.querySelectorAll('[data-en]').forEach(b => b.onchange = () => run(() => api(`/alerts/rules/${b.dataset.en}`, { enabled: b.checked })));
    document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => run(() => api(`/alerts/rules/${b.dataset.del}`, null, 'DELETE')));
    if ($('#na')) { const hint = () => { $('#hint').textContent = 'Defaults: ' + JSON.stringify(f.kinds[$('#nk').value].defaults) + ' (leave parameters empty to use them)'; }; $('#nk').onchange = hint; hint();
      $('#na').onclick = () => run(async () => { let params = {}; try { params = $('#np').value.trim() ? JSON.parse($('#np').value) : {}; } catch { throw new Error('Parameters must be valid JSON'); } await api('/alerts/rules', { kind: $('#nk').value, name: $('#nn').value || undefined, params, severity: $('#ns').value }); }, '#e2'); }
    if (ui.flash) { const r = ui.flash; ui.flash = null; $('#e1').innerHTML = `<div class="ok">Evaluated: ${r.created} new, ${r.refreshed} already known (deduplicated).</div>`; }
  }
  PY.register('alerts', 'Alerts', 75, 'Recruit', page);
})();
