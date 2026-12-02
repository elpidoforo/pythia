// TOOLS B / Availability (module 72). Club-approved operational status only. No medical detail is stored or shown.
(function () {
  if (!document.getElementById('toolsB-css')) { const l = document.createElement('link'); l.id = 'toolsB-css'; l.rel = 'stylesheet'; l.href = '/css/toolsB.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, dt } = PY;
  const ui = { sel: null };
  const LABEL = { available: 'Available', doubtful: 'Doubtful', injured: 'Injured', suspended: 'Suspended', unknown: 'Unknown' }, PILL = { available: 'p-teal', doubtful: 'p-gold', injured: 'p-red', suspended: 'p-violet', unknown: 'p-grey' };
  const card = (c) => `<div class="tb-pc ${ui.sel === c.player_id ? 'sel' : ''}" data-p="${c.player_id}"><b>${esc(c.name)}</b> <span class="sub">${esc(c.position)} · ${c.age.toFixed(0)}y</span>
    ${c.window_text ? `<div class="m" style="color:#C9D5E6">${esc(c.window_text)}</div>` : ''}<div class="m">${c.entered ? `${esc(c.source)} · ${esc(c.entered_by)}<br>${esc(dt(c.entered_at))}${c.stale ? ` <span class="stale">· stale (${c.age_days} d)</span>` : ''}` : 'Not yet entered by club staff'}</div></div>`;
  async function page() {
    const b = await api('/availability'), sel = ui.sel; let hist = null;
    if (sel) { try { hist = await api(`/availability/${sel}/history`); } catch { ui.sel = null; } }
    PY.shell('availability', `${PY.head('Availability', 'Club-approved operational status per player. Who set it, when, and from which source.')}
    <div class="banner">${esc(b.no_medical_note)} Statuses older than ${b.stale_days} days are marked stale. Players with no entry are Unknown, never assumed available.</div>
    <div class="tb-lanes">${b.statuses.map(s => `<div class="tb-lane ${s}"><h3><span>${LABEL[s]}</span><span class="pill ${PILL[s]}">${b.counts[s]}</span></h3>${b.lanes[s].map(card).join('') || '<div class="sub">None</div>'}</div>`).join('')}</div>
    <div class="grid2"><div class="card"><h3>${hist ? 'History: ' + esc(hist.player.name) : 'History'}</h3>${hist ? `<table><tr><th>When</th><th>Status</th><th>Window</th><th>Source</th><th>By</th></tr>${hist.history.map(h => `<tr><td>${esc(dt(h.entered_at))}</td><td><span class="pill ${PILL[h.status]}">${h.status}</span></td><td>${h.window_from || h.window_to ? esc((h.window_from || '?') + ' to ' + (h.window_to || '?')) : (h.status === 'injured' ? 'unknown' : '·')}</td><td>${esc(h.source)}</td><td>${esc(h.entered_by)}<div class="sub">${esc(h.entered_by_role)}</div></td></tr>`).join('') || '<tr><td colspan="5" class="sub">No entries yet.</td></tr>'}</table>` : '<p class="sub">Click a player card to see their status history.</p>'}</div>
    <div class="card"><h3>Set status ${hist ? 'for ' + esc(hist.player.name) : ''}</h3>${!b.can_edit ? '<p class="sub">Only authorised club roles (sporting director, head coach) can enter statuses. Your role can view the board.</p>' : !hist ? '<p class="sub">Select a player first.</p>' : `<div class="form"><label>Status<select id="st">${b.statuses.map(s => `<option value="${s}">${LABEL[s]}</option>`).join('')}</select></label><label>Window from<input id="wf" type="date"></label><label>Window to / return by<input id="wt" type="date"></label><label>Source<select id="sr">${Object.entries(b.sources).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label><button class="btn" id="sv">Save status</button></div><div id="e1"></div><p class="sub" style="margin-top:8px">A window applies to injured, suspended or doubtful. Leave it empty if unknown. There is no free-text or diagnosis field by design.</p>`}</div></div>`);
    document.querySelectorAll('[data-p]').forEach(el => el.onclick = () => { ui.sel = el.dataset.p; page(); });
    if ($('#sv')) $('#sv').onclick = async () => { try { await api('/availability', { player_id: ui.sel, status: $('#st').value, window_from: $('#wf').value || null, window_to: $('#wt').value || null, source_label: $('#sr').value }); page(); } catch (e) { msg($('#e1'), e); } };
  }
  PY.register('availability', 'Availability', 85, 'Decide', page);
})();
