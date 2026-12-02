(() => {
  const { $, esc } = PY;
  const COL = { 'built (method only)': 'p-teal', 'partly built': 'p-teal', 'adapter built, disabled': 'p-gold', 'adapter built, not run live': 'p-gold', planned: 'p-blue', 'candidate, blocked on terms': 'p-red', 'reference only': 'p-grey' };
  const href = (u) => (/^https:\/\//.test(u) ? esc(u) : '#');
  PY.register('methods', 'Methods Library', 57, 'Data', async () => {
    const [r, x, sy] = await Promise.all([PY.api('/methods'), PY.api('/methods/xt-example'), PY.api('/methods/xt-synthetic')]);
    const m = x.model, max = Math.max(0.0001, ...m.values.filter(v => v != null));
    const grid = m.values.map(v => `<div title="${v == null ? 'no data' : v.toFixed(3)}" style="aspect-ratio:1.4;display:flex;align-items:center;justify-content:center;font-size:12px;border:1px solid rgba(255,255,255,.08);background:${v == null ? 'transparent' : `rgba(110,168,255,${(0.1 + 0.8 * v / max).toFixed(2)})`}">${v == null ? 'n/a' : v.toFixed(2)}</div>`).join('');
    const sm = sy.model, smax = Math.max(0.0001, ...sm.values.filter(v => v != null));
    const sgrid = sm.values.map(v => `<div title="${v == null ? 'no data' : v.toFixed(3)}" style="aspect-ratio:1.2;border:1px solid rgba(255,255,255,.05);background:${v == null ? 'transparent' : `rgba(110,168,255,${(0.05 + 0.9 * v / smax).toFixed(2)})`}"></div>`).join('');
    PY.shell('methods', `${PY.head('Methods Library', 'Open-source projects and methods found on GitHub, what each one does, its licence as seen, and how Pythia uses it')}
    <div class="banner" style="border-color:rgba(110,168,255,.5);color:var(--blue)">Reference research dated ${esc(r.checked_on)}. ${esc(r.note)}</div>
    <div class="card"><h3>Expected Threat (xT): worked example</h3><div class="sub">${esc(x.label)} Attack runs left to right; each cell shows the value of holding the ball there, computed by the tested code in lib/xt.js (${m.iterations} iterations).</div>
    <div style="display:grid;grid-template-columns:repeat(${m.cols},1fr);gap:2px;max-width:420px;margin-top:10px">${grid}</div></div>
    <div class="card"><h3>xT on synthetic matches <span class="pill p-gold">Synthetic sample</span></h3><div class="sub">${esc(sy.label)}</div>
    <div class="sub">${sy.matches} simulated matches, ${sy.events} events, ${sy.valued_actions} valued ball-moving actions, ${sy.unknown_actions} in zones with no data (left out, not counted as zero).</div>
    <div style="display:grid;grid-template-columns:repeat(${sm.cols},1fr);gap:1px;max-width:560px;margin-top:10px">${sgrid}</div>
    <table style="margin-top:12px"><thead><tr><th>Synthetic player</th><th>Ball-moving actions</th><th>xT added</th></tr></thead><tbody>${sy.table.map(t => `<tr><td>${esc(t.name)}</td><td>${t.actions}</td><td>${t.xt_added.toFixed(2)}</td></tr>`).join('')}</tbody></table></div>
    <div class="card"><table><thead><tr><th>Project</th><th>Type</th><th>What it does</th><th>Licence as seen</th><th>In Pythia</th></tr></thead><tbody>${r.rows.map(p => `<tr><td><b>${esc(p.name)}</b><div><a class="hash" href="${href(p.url)}" target="_blank" rel="noopener">source ↗</a></div></td><td>${esc(p.kind)}</td><td>${esc(p.what)}</td><td>${esc(p.licence_seen)}${p.terms_note ? `<div class="sub">${esc(p.terms_note)}</div>` : ''}${p.terms_read ? '' : '<div class="sub">terms not fully read</div>'}</td><td><span class="pill ${COL[p.pythia_status] || 'p-grey'}">${esc(p.pythia_status)}</span><div class="sub">${esc(p.pythia_use)}</div></td></tr>`).join('')}</tbody></table></div>`);
  });
})();
