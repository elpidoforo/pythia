(() => {
  const { $, esc } = PY;
  const COL = { permitted: 'p-teal', restricted: 'p-gold', 'by-contract': 'p-blue', prohibited: 'p-red', unknown: 'p-grey' };
  PY.register('atlas', 'Data Atlas', 56, 'Data', async () => {
    const r = await PY.api('/registry'); const rows = r.rows;
    const count = (k) => rows.reduce((m, x) => (m[x[k]] = (m[x[k]] || 0) + 1, m), {});
    const cov = count('cyprus_coverage_status'), lic = count('commercial_use'), cat = count('category');
    PY.shell('atlas', `${PY.head('Data Atlas', 'Real data sources researched on ' + r.checked_on + ': what they hold, Cyprus coverage, and what the licence lets a platform do')}
    <div class="banner" style="border-color:rgba(110,168,255,.5);color:var(--blue)">Reference research, not workspace data. ${esc(r.note)}</div>
    <div class="grid3"><div class="card"><h3>Cyprus coverage</h3><div id="c1"></div></div><div class="card"><h3>Commercial use of the data</h3><div id="c2"></div></div><div class="card"><h3>Source type</h3><div id="c3"></div></div></div>
    <div class="card"><div class="form"><label>Filter<input id="q" placeholder="name, data type…"></label><label>Type<select id="ct"><option value="">all</option>${Object.keys(cat).map(k => `<option>${k}</option>`).join('')}</select></label><label>Commercial use<select id="cu"><option value="">all</option>${Object.keys(lic).map(k => `<option>${k}</option>`).join('')}</select></label><label>Cyprus<select id="cy"><option value="">all</option>${Object.keys(cov).map(k => `<option>${k}</option>`).join('')}</select></label></div>
    <table><thead><tr><th>Source</th><th>Type</th><th>Data</th><th>Cyprus</th><th>Commercial use</th><th>Export default</th></tr></thead><tbody id="tb"></tbody></table></div>`);
    if (PY.charts) { PY.charts.donut($('#c1'), Object.entries(cov).map(([label, value]) => ({ label, value }))); PY.charts.donut($('#c2'), Object.entries(lic).map(([label, value]) => ({ label, value }))); PY.charts.bar($('#c3'), Object.entries(cat).map(([label, value]) => ({ label, value }))); }
    const draw = () => {
      const q = $('#q').value.toLowerCase(), a = $('#ct').value, b = $('#cu').value, c = $('#cy').value;
      $('#tb').innerHTML = rows.filter(x => (!a || x.category === a) && (!b || x.commercial_use === b) && (!c || x.cyprus_coverage_status === c) && (!q || (x.name + ' ' + x.data_types.join(' ')).toLowerCase().includes(q)))
        .map(x => `<tr><td><b>${esc(x.name)}</b><div class="sub">${esc(x.notes || '')}</div>${x.terms_url ? `<a class="hash" href="${esc(x.terms_url)}" target="_blank" rel="noopener">terms / source ↗</a>` : ''}</td><td>${x.category}</td><td class="sub">${esc(x.data_types.join(', '))}</td><td><span class="pill ${x.cyprus_coverage_status === 'confirmed' ? 'p-teal' : 'p-grey'}">${x.cyprus_coverage_status}</span></td><td><span class="pill ${COL[x.commercial_use] || ''}">${esc(x.commercial_use)}</span></td><td>${x.export_allowed_default ? '<span class="pill p-teal">allowed</span>' : '<span class="pill p-red">no</span>'}</td></tr>`).join('');
    };
    ['#q', '#ct', '#cu', '#cy'].forEach(s => $(s).oninput = draw); draw();
  });
})();
