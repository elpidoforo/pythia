'use strict';
// Collection agents: they collect and propose; people approve. Nemesis-style cards, approvals queue, night shift.
PY.register('agents', 'Agents', 57, 'Agents', async () => {
  if (!document.getElementById('agents-css')) { const l = document.createElement('link'); l.id = 'agents-css'; l.rel = 'stylesheet'; l.href = '/css/agents.css'; document.head.appendChild(l); }
  const { $, esc, dt, api, shell, msg } = PY;
  const [ag, sm, rn, pr] = await Promise.all([api('/agents'), api('/agents/summary'), api('/agents/runs?limit=100'), api('/agents/proposals?limit=100')]);
  const name = Object.fromEntries(ag.agents.map(a => [a.key, a.name]));
  const can = ag.can;
  const every = (m) => m % 1440 === 0 ? `every ${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `every ${m / 60} h` : `every ${m} min`;
  const stateText = { running: 'Running', idle: 'Idle', error: 'Error', disabled: 'Disabled' };
  const runPill = (s) => s === 'ok' ? '<span class="pill p-teal">ok</span>' : s === 'running' ? '<span class="pill p-gold">running</span>' : '<span class="pill p-red">error</span>';
  const since = Date.now() - 864e5;
  const night = rn.runs.filter(r => Date.parse(r.started) >= since);
  const pending = pr.proposals.filter(p => p.status === 'pending'), decided = pr.proposals.filter(p => p.status !== 'pending').slice(0, 6);
  const lv = ag.live;
  const banner = lv.ran_on_live_data
    ? `<div class="banner" style="border-color:rgba(52,211,181,.5);color:var(--teal)"><b>Live collection recorded.</b> A network agent last finished OK with data on ${esc(dt(lv.last_ok_at))}. Local agents (licence, coverage, scout, alerts) work on workspace data.</div>`
    : `<div class="banner"><b>Agents have not run on live data yet.</b> No successful run of a network agent (Fixtures, Identity) with data is recorded. Their code is tested on fixtures only; the first live run is a human decision and may fail (the real error will show below). ${ag.scheduler.on ? 'The scheduler is on.' : 'The scheduler is off: set PYTHIA_AGENTS=on to run agents on their schedule.'}</div>`;

  const card = (a) => `<div class="card ag-card s-${a.state}"><div class="ag-head"><span class="ag-orb ${a.state}" title="${stateText[a.state]}"></span><div><h3>${esc(a.name)}</h3><div class="sub">${esc(a.kind)} · ${a.network ? 'uses network (allow-listed host)' : 'local only'}</div></div><span class="pill ${a.state === 'error' ? 'p-red' : a.state === 'running' ? 'p-gold' : a.state === 'idle' ? 'p-teal' : 'p-grey'}" style="margin-left:auto">${stateText[a.state]}</span></div>
    <div class="ag-desc">${esc(a.description)}</div>
    <dl class="ag-kv"><dt>Schedule</dt><dd>${esc(every(a.interval_min))}${a.enabled && a.next_due ? ` · next after ${esc(dt(a.next_due))}` : ''}${a.enabled && !ag.scheduler.on ? ' <span class="sub">(scheduler off)</span>' : ''}</dd>
    <dt>Last run</dt><dd>${a.last ? `${esc(dt(a.last.started))} ${runPill(a.last.status)}${a.last.error ? `<div class="ag-err">${esc(a.last.error)}</div>` : a.last.note ? `<div class="sub">${esc(a.last.note)}</div>` : ''}` : '<span class="sub">never run</span>'}</dd>
    <dt>Items</dt><dd>${a.items_total} new in ${a.runs_total} run${a.runs_total === 1 ? '' : 's'} · ${a.items_today} today${a.pending ? ` · <b>${a.pending}</b> pending approval` : ''}</dd></dl>
    <div class="ag-act">${can.run ? `<button class="btn run" data-k="${esc(a.key)}" ${a.state === 'running' ? 'disabled' : ''}>Run now</button>` : ''}
    ${can.decide ? `<label class="ag-sw"><input type="checkbox" class="tg" data-k="${esc(a.key)}" ${a.enabled ? 'checked' : ''}> Enabled</label>` : `<span class="sub">${a.enabled ? 'Enabled' : 'Disabled'}</span>`}<span class="small" id="m_${esc(a.key)}"></span></div></div>`;

  const prop = (p) => { const d = p.detail || {}; return `<div class="ag-prop ${p.status}"><h4>${esc(p.title)}</h4>
    <div class="row2"><span class="pill p-gold">evidence: ${esc(p.evidence_label)}</span><span class="pill">${esc(name[p.agent_key] || p.agent_key)}</span><span class="pill">${esc(p.kind)}</span>${p.status !== 'pending' ? `<span class="pill ${p.status === 'approved' ? 'p-teal' : 'p-red'}">${esc(p.status)} by ${esc(p.decided_by || '?')}</span>` : ''}</div>
    <p>${esc(d.text || '')}</p>${d.decision_reason ? `<p><b>Reason:</b> ${esc(d.decision_reason)}</p>` : ''}
    ${p.url ? `<p class="small"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.url)}</a></p>` : ''}
    ${p.status === 'pending' && can.decide ? `<div class="row2"><button class="btn ap" data-id="${esc(p.id)}">Approve</button><button class="btn ghost rj" data-id="${esc(p.id)}">Reject…</button></div>
      <div class="ag-rej" id="rj_${esc(p.id)}"><input placeholder="Reason (required)" aria-label="Reason for rejecting"><button class="btn rjgo" data-id="${esc(p.id)}">Confirm reject</button></div><span class="small" id="pm_${esc(p.id)}"></span>` : p.status === 'pending' ? '<p class="sub">Your role can view proposals but not decide them.</p>' : ''}</div>`; };

  const perAgent = ag.agents.map(a => ({ label: a.name, value: a.items_total, color: a.enabled ? '#34D3B5' : '#6EA8FF' }));
  shell('agents', `<div class="top"><div><h1>Agents</h1><div class="sub">Collection agents gather and propose; people decide</div></div><span class="pill p-gold">Nothing here decides anything</span></div>
  ${banner}
  <div class="ag-kpis"><div class="card kpi"><b>${sm.pending}</b><span>Proposals awaiting a human</span></div><div class="card kpi"><b>${sm.items_today}</b><span>New items today (UTC)</span></div><div class="card kpi"><b>${sm.agents_enabled} / ${ag.agents.length}</b><span>Agents enabled</span></div><div class="card kpi"><b style="font-size:16px">${sm.last_run ? esc(dt(sm.last_run)) : 'never'}</b><span>Last run started</span></div></div>
  <div class="ag-grid">${ag.agents.map(card).join('')}</div>
  <div class="ag-split"><div class="card"><h3>Approvals queue <span class="pill p-gold">${pending.length}</span></h3>${pending.length ? `<div class="ag-queue">${pending.map(prop).join('')}</div>` : '<p class="sub">Nothing is waiting. Agents propose; this list fills when one finds something.</p>'}
    ${decided.length ? `<h3 style="margin-top:14px">Recently decided</h3>${decided.map(prop).join('')}` : ''}<div id="qmsg"></div></div>
  <div><div class="card"><h3>Night shift <span class="sub">last 24 hours, from run records</span></h3>${night.length ? `<div class="ag-night">${night.map(r => `<div class="ag-nrow"><time>${esc(new Date(r.started).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</time><span>${esc(name[r.agent_key] || r.agent_key)}${r.error ? `<div class="ag-err">${esc(r.error)}</div>` : ''}</span><span>${runPill(r.status)} <b>${r.items_new}</b> new / ${r.items_seen} seen</span></div>`).join('')}</div>` : '<p class="sub">No agent has run in the last 24 hours.</p>'}</div>
  <div class="card" style="margin-top:14px"><h3>New items per agent <span class="sub">all time</span></h3><div id="ag_chart"></div></div></div></div>
  <div class="card" style="margin-top:14px"><h3>Run history</h3>${rn.runs.length ? `<div class="ag-hist"><table><tr><th>Started</th><th>Agent</th><th>Status</th><th>New</th><th>Seen</th><th>Note / error</th></tr>${rn.runs.slice(0, 40).map(r => `<tr><td>${esc(dt(r.started))}</td><td>${esc(name[r.agent_key] || r.agent_key)}</td><td>${runPill(r.status)}</td><td>${r.items_new}</td><td>${r.items_seen}</td><td class="small">${esc(r.error || r.note || '')}</td></tr>`).join('')}</table></div>` : '<p class="sub">No runs yet. Use Run now on an agent, or start the scheduler with PYTHIA_AGENTS=on.</p>'}</div>`);
  PY.charts.bar($('#ag_chart'), perAgent, { unit: 'new items', label: 'New items per agent' });

  document.querySelectorAll('.run').forEach(b => b.onclick = async () => {
    const k = b.dataset.k, out = $('#m_' + k); b.disabled = true; out.textContent = 'Running…';
    try { const r = await api(`/agents/${k}/run`, {}); out.textContent = `${r.items_new} new / ${r.items_seen} seen`; } catch (e) { out.textContent = ''; }
    PY.render();
  });
  document.querySelectorAll('.tg').forEach(c => c.onchange = async () => { try { await api(`/agents/${c.dataset.k}/toggle`, { enabled: c.checked }); } catch (e) { msg($('#m_' + c.dataset.k), e); c.checked = !c.checked; return; } PY.render(); });
  const decide = async (id, action, body) => { try { await api(`/agents/proposals/${id}/${action}`, body); PY.render(); } catch (e) { msg($('#pm_' + id), e); } };
  document.querySelectorAll('.ap').forEach(b => b.onclick = () => decide(b.dataset.id, 'approve', {}));
  document.querySelectorAll('.rj').forEach(b => b.onclick = () => { const r = $('#rj_' + b.dataset.id); r.classList.toggle('on'); r.querySelector('input').focus(); });
  document.querySelectorAll('.rjgo').forEach(b => b.onclick = () => { const v = $('#rj_' + b.dataset.id + ' input').value.trim(); if (v.length < 3) return msg($('#pm_' + b.dataset.id), new Error('A reason is required to reject a proposal')); decide(b.dataset.id, 'reject', { reason: v }); });
});
