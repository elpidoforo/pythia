(() => {
  const { $, esc } = PY;
  const COL = { runnable: 'p-teal', blocked: 'p-red', 'club-owned': 'p-blue' };
  PY.register('catalogue', 'Data Catalogue', 54, 'Data', async () => {
    const c = await PY.api('/catalogue'); const nm = Object.fromEntries(c.datasets.map(d => [d.key, d.name]));
    const rows = c.datasets.map(d => { const total = Object.values(d.synthetic_rows).reduce((s, n) => s + (n || 0), 0);
      return `<tr><td><b>${esc(d.name)}</b><div class="sub">${esc(d.synthetic)}</div></td><td>${d.tools.map(t => `<span class="pill">${esc(t)}</span>`).join(' ')}</td><td>${total.toLocaleString()}<div class="sub">${Object.entries(d.synthetic_rows).map(([t, n]) => `${esc(t)} ${n ?? 'n/a'}`).join(', ')}</div><span class="pill p-gold">Synthetic sample</span></td>
      <td><span class="pill ${COL[d.real.status] || 'p-grey'}">${esc(d.real.status)}</span><div class="sub">${esc(d.real.source)}${d.real.blocked_by ? '<br>Blocked by: ' + esc(d.real.blocked_by) : ''}</div></td><td>${esc(d.agent.key)}<div class="sub">${d.agent.enabled ? 'enabled' : 'disabled'}${d.agent.last_run ? ', last run ' + esc(String(d.agent.last_run).slice(0, 16)) : ', not run yet'}</div></td></tr>`; }).join('');
    const tools = Object.entries(c.tools).map(([k, t]) => `<tr><td><b>${esc(k)}</b></td><td>${t.datasets.length ? t.datasets.map(x => esc(nm[x] || x)).join(', ') : '<span class="sub">none: ' + esc(t.reason || '') + '</span>'}</td></tr>`).join('');
    PY.shell('catalogue', `${PY.head('Data Catalogue', 'Every tool, the data it needs, the synthetic version we can show now, and the plan and agent for collecting it for real')}
    <div class="banner" style="border-color:rgba(110,168,255,.5);color:var(--blue)">${esc(c.rule)}</div>
    <div class="card"><table><thead><tr><th>Dataset</th><th>Tools that use it</th><th>Synthetic rows</th><th>Real source today</th><th>Collector agent</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="card"><h3>Tools and their datasets</h3><table><thead><tr><th>Tool</th><th>Datasets</th></tr></thead><tbody>${tools}</tbody></table></div>`);
  });
})();
