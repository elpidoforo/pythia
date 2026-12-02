'use strict';
// Data Feeds: real open football data (tenant t_open), kept apart from the synthetic demo workspace.
PY.register('feeds', 'Data Feeds', 55, 'Data', async () => {
  const { $, esc, dt, api, shell, msg } = PY;
  const [fd, rn] = await Promise.all([api('/feeds'), api('/feeds/runs?limit=30')]);
  const canRun = PY.me() === 'u_an' || PY.me() === 'u_ad';
  const name = Object.fromEntries(fd.feeds.map(f => [f.id, f.name]));
  const st = (r) => !r ? '<span class="pill p-grey">never run</span>' : r.status === 'ok' ? '<span class="pill p-teal">ok</span>' : r.status === 'running' ? '<span class="pill p-gold">running</span>' : '<span class="pill p-red">error</span>';
  const comm = (c) => /^yes/.test(c) ? 'p-teal' : 'p-gold';
  const maxRows = Math.max(1, ...fd.feeds.map(f => (f.coverage.fixtures || 0) + (f.coverage.player_match_rows || 0)));
  const chart = (() => {
    const W = 560, rowH = 30, H = fd.feeds.length * rowH + 10, L = 150;
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Rows ingested per feed">${fd.feeds.map((f, i) => {
      const n = (f.coverage.fixtures || 0) + (f.coverage.player_match_rows || 0), w = Math.round((W - L - 60) * n / maxRows), y = i * rowH + 5;
      return `<text x="0" y="${y + 16}" fill="#93A1B5" font-size="12">${esc(f.name.length > 22 ? f.name.slice(0, 21) + '…' : f.name)}</text><rect x="${L}" y="${y + 4}" width="${Math.max(n ? 2 : 0, w)}" height="16" rx="4" fill="${f.enabled ? '#34D3B5' : '#6EA8FF'}" opacity="${f.enabled ? 1 : .55}"/><text x="${L + Math.max(n ? 2 : 0, w) + 6}" y="${y + 17}" fill="#EAF0F8" font-size="12">${n}</text>`;
    }).join('')}</svg>`;
  })();
  const card = (f) => `<div class="card"><h3>${esc(f.name)} ${st(f.last_run)} <span class="pill ${f.enabled ? 'p-teal' : 'p-gold'}">${f.enabled ? 'enabled' : 'disabled'}</span> <span class="pill ${comm(f.commercial_use)}">commercial: ${esc(f.commercial_use)}</span></h3>
    <p class="small"><b>Licence:</b> ${esc(f.licence)}</p>
    <p class="small"><b>Attribution shown with data:</b> ${esc(f.attribution)}</p>
    ${f.terms_url ? `<p class="small mut">Terms: <a href="${esc(f.terms_url)}" target="_blank" rel="noopener noreferrer">${esc(f.terms_url)}</a></p>` : ''}
    <p class="small mut">${esc(f.note)}</p>
    <p class="small">Last run: ${f.last_run ? `${dt(f.last_run.started)} · ${f.last_run.rows} rows (${f.last_run.rows_new} new, ${f.last_run.rows_updated} updated)${f.last_run.error ? ' · ' + esc(f.last_run.error) : ''}` : 'never'}</p>
    ${f.id === 'official_upload' ? `<div class="form"><label>Format<select id="uf"><option>csv</option><option>json</option></select></label><label>Source label (required)<input id="ul" placeholder="e.g. CFA fixtures export 2026-12-01"></label><label>Competition (optional)<input id="uc"></label></div>
      <textarea id="ut" rows="5" style="width:100%;margin-top:8px" placeholder="date,home,away,home_goals,away_goals,round"></textarea>
      <label class="small"><input type="checkbox" id="ur"> I confirm I have the right to use this data here</label>` : ''}
    ${canRun ? `<div style="margin-top:10px"><button class="btn run" data-f="${esc(f.id)}" ${f.enabled ? "" : "disabled style=\"opacity:.4;cursor:not-allowed\" title=\"Disabled until the terms are confirmed\""}>Run now</button> <span class="small" id="m_${esc(f.id)}"></span></div>` : '<p class="small mut">Your role can view feeds but not run them.</p>'}</div>`;
  shell('feeds', `<div class="top"><div><h1>Data Feeds</h1><div class="sub">Open real football data, ingested into its own tenant (t_open)</div></div><span class="pill p-teal">Real open data</span></div>
  <div class="banner"><b>Real vs synthetic.</b> Everything on this page is real data from open sources, labelled with its source and licence. The rest of the workspace (briefs, scouting, forecasts) still runs on <b>synthetic demo data</b> and is not mixed with these tables. Having open data here does not mean any forecast has been validated on it.</div>
  <div class="grid2">${fd.feeds.map(card).join('')}</div>
  <div class="grid2"><div class="card"><h3>Rows ingested per feed</h3>${chart}<p class="small mut">Fixtures plus player-match rows currently stored. Pale bars: feed disabled.</p></div>
  <div class="card"><h3>Coverage by feed</h3><table><tr><th>Feed</th><th>Fixtures</th><th>With events</th><th>Players</th><th>Dates</th></tr>${fd.feeds.map(f => `<tr><td>${esc(f.name)}</td><td>${f.coverage.fixtures}</td><td>${f.coverage.matches_with_events}</td><td>${f.coverage.players}</td><td>${f.coverage.date_from ? esc(f.coverage.date_from + ' → ' + f.coverage.date_to) : 'none yet'}</td></tr>`).join('')}</table></div></div>
  <div class="card"><h3>Run history</h3>${rn.runs.length ? `<table><tr><th>Started</th><th>Feed</th><th>Status</th><th>Rows</th><th>New</th><th>Updated</th><th>By</th><th>Error</th></tr>${rn.runs.map(r => `<tr><td>${dt(r.started)}</td><td>${esc(name[r.feed_id] || r.feed_id)}</td><td>${st(r)}</td><td>${r.rows}</td><td>${r.rows_new}</td><td>${r.rows_updated}</td><td>${esc(r.actor)}</td><td class="small">${esc(r.error || '')}</td></tr>`).join('')}</table>` : '<p class="sub">No runs yet.</p>'}</div>
  <div id="odata"></div>`);
  document.querySelectorAll('.run').forEach(b => b.onclick = async () => {
    const id = b.dataset.f, out = $('#m_' + id); b.disabled = true; out.textContent = 'Running…';
    try {
      const params = id === 'official_upload' ? { format: $('#uf').value, text: $('#ut').value, source_label: $('#ul').value, competition: $('#uc').value || undefined, rights_confirmed: $('#ur').checked } : {};
      const r = await api(`/feeds/${id}/run`, { params }); out.textContent = `Done: ${r.rows} rows (${r.rows_new} new, ${r.rows_updated} updated). ${r.detail || ''}`; setTimeout(() => PY.render(), 1500);
    } catch (e) { out.textContent = ''; msg(out, e); b.disabled = false; }
  });
  try {
    const [fx, pl] = await Promise.all([api('/open/fixtures?limit=15'), api('/open/players?limit=10')]);
    $('#odata').innerHTML = `<div class="grid2"><div class="card"><h3>Latest open fixtures <span class="pill p-teal">real</span></h3>${fx.rows.length ? `<table><tr><th>Date</th><th>Match</th><th>Score</th><th>Source</th></tr>${fx.rows.map(r => `<tr><td>${esc(r.match_date || '?')}</td><td>${esc(r.home)} v ${esc(r.away)}</td><td>${r.home_goals == null ? 'unknown' : r.home_goals + '–' + r.away_goals}</td><td class="small" title="${esc(r.licence)}">${esc(r.source)}</td></tr>`).join('')}</table>` : '<p class="sub">No open fixtures ingested yet.</p>'}</div>
    <div class="card"><h3>Open players (per-90 from event data) <span class="pill p-teal">real</span></h3>${pl.rows.length ? `<table><tr><th>Player</th><th>Min</th><th>Goals/90</th><th>Shots/90</th><th>Source</th></tr>${pl.rows.map(r => `<tr><td>${esc(r.name)}<div class="sub">${esc(r.team || '')}</div></td><td>${r.minutes}${r.low_sample ? ' <span class="pill p-gold">low sample</span>' : ''}</td><td>${r.per90.goals ?? 'n/a'}</td><td>${r.per90.shots ?? 'n/a'}</td><td class="small">${esc(r.source)}</td></tr>`).join('')}</table><p class="sub">${esc(pl.note)}</p>` : '<p class="sub">No open player data yet. Enable and run StatsBomb.</p>'}</div></div>`;
  } catch (e) { msg($('#odata'), e); }
});
