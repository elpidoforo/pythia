'use strict';
// Data Feeds: real open football data (tenant t_open), kept apart from the synthetic demo workspace.
PY.register('feeds', 'Data Feeds', 55, 'Data', async () => {
  const { $, esc, dt, api, shell, msg } = PY;
  const live = PY.live(); // P7: a response that arrives after the person left this page must not touch the page now shown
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
  <div id="odata"></div><div id="orec"></div><div id="ocov"></div>`);
  document.querySelectorAll('.run').forEach(b => b.onclick = async () => {
    const id = b.dataset.f, out = $('#m_' + id); b.disabled = true; out.textContent = 'Running…';
    try {
      const params = id === 'official_upload' ? { format: $('#uf').value, text: $('#ut').value, source_label: $('#ul').value, competition: $('#uc').value || undefined, rights_confirmed: $('#ur').checked } : {};
      const r = await api(`/feeds/${id}/run`, { params }); out.textContent = `Done: ${r.rows} rows (${r.rows_new} new, ${r.rows_updated} updated). ${r.detail || ''}`; setTimeout(() => PY.render(), 1500);
    } catch (e) { out.textContent = ''; msg(out, e); b.disabled = false; }
  });
  try {
    const [fx, pl] = await Promise.all([api('/open/fixtures?limit=15'), api('/open/players?limit=10')]); if (!live()) return;
    $('#odata').innerHTML = `<div class="grid2"><div class="card"><h3>Latest open fixtures <span class="pill p-teal">real</span></h3>${fx.rows.length ? `<table><tr><th>Date</th><th>Match</th><th>Score</th><th>Source</th></tr>${fx.rows.map(r => `<tr><td>${esc(r.match_date || '?')}</td><td>${esc(r.home)} v ${esc(r.away)}</td><td>${r.home_goals == null ? 'unknown' : r.home_goals + '–' + r.away_goals}</td><td class="small" title="${esc(r.licence)}">${esc(r.source)}</td></tr>`).join('')}</table>` : '<p class="sub">No open fixtures ingested yet.</p>'}</div>
    <div class="card"><h3>Open players (per-90 from event data) <span class="pill p-teal">real</span></h3>${pl.rows.length ? `<table><tr><th>Player</th><th>Min</th><th>Goals/90</th><th>Shots/90</th><th>Source</th></tr>${pl.rows.map(r => `<tr><td>${esc(r.name)}<div class="sub">${esc(r.team || '')}</div></td><td>${r.minutes}${r.low_sample ? ' <span class="pill p-gold">low sample</span>' : ''}</td><td>${r.per90.goals ?? 'n/a'}</td><td>${r.per90.shots ?? 'n/a'}</td><td class="small">${esc(r.source)}</td></tr>`).join('')}</table><p class="sub">${esc(pl.note)}</p>` : '<p class="sub">No open player data yet. Enable and run StatsBomb.</p>'}</div></div>`;
  } catch (e) { if (live()) msg($('#odata'), e); }
  // Reconciliation per source, season and stage, and the five availability fields with permitted use (P5).
  try {
    const T = (en, el) => (PY.lang() === 'el' ? el : en);
    const rc = await api('/open/reconciliation'); if (!live()) return;
    const cell = (v) => v == null ? `<span class="pill p-gold">${esc(T('unknown', 'άγνωστο'))}</span>` : v;
    const SN = { regular: T('Regular', 'Κανονική'), championship: T('Championship', 'Πρωταθλήματος'), relegation: T('Relegation', 'Υποβιβασμού'), unclassified: T('Unclassified', 'Αταξινόμητο') };
    const FN = { result: T('Result', 'Αποτέλεσμα'), lineup: T('Lineup', 'Ενδεκάδα'), minutes: T('Player minutes', 'Λεπτά παικτών'), event: T('Events', 'Γεγονότα'), film: T('Film', 'Βίντεο') };
    const IS = { 'none imported': T('none imported', 'τίποτα εισηγμένο'), 'partly imported': T('partly imported', 'εν μέρει εισηγμένο'), 'all imported': T('all imported', 'όλα εισηγμένα') };
    const FL = { fewer_than_reference: T('fewer than the reference', 'λιγότεροι από την αναφορά'), more_than_reference: T('more than the reference', 'περισσότεροι από την αναφορά'), duplicates: T('duplicates', 'διπλότυπα'), stage_unclassified: T('stage not named by the source', 'το στάδιο δεν δηλώνεται στην πηγή'), header_mismatch: T('file header count differs', 'το πλήθος της κεφαλίδας διαφέρει'), no_reference_for_stage: T('no reference for this stage', 'καμία αναφορά για αυτό το στάδιο'), status_unknown: T('status unclear', 'ασαφής κατάσταση') };
    const ds = (src, d) => { const r = d.reconciliation, ls = d.last_snapshot;
      return `<div style="margin-top:12px"><h4>${esc(src.name)} · ${esc(d.dataset)} · ${esc(d.season || '?')}</h4>
      <p class="small mut">${esc(T('Expected counts', 'Αναμενόμενα'))}: ${d.expectation ? esc(d.expectation.label) + ` <span class="pill p-gold">${esc(d.expectation.evidence_label)}</span>` : esc(T('none stored: missing is unknown, not zero', 'δεν υπάρχουν: τα ελλείποντα είναι άγνωστα, όχι μηδέν'))}</p>
      <table><tr><th>${esc(T('Stage', 'Στάδιο'))}</th><th>${esc(T('Expected', 'Αναμενόμενοι'))}</th><th>${esc(T('Imported', 'Εισηγμένοι'))}</th><th>${esc(T('Duplicate', 'Διπλότυποι'))}</th><th>${esc(T('Missing', 'Ελλείποντες'))}</th><th>${esc(T('Awarded', 'Επιδικασμένοι'))}</th><th>${esc(T('Review flags', 'Σημάνσεις ελέγχου'))}</th></tr>
      ${r.stages.map(s => `<tr><td>${esc(SN[s.stage] || s.stage)}</td><td>${cell(s.expected)}</td><td>${s.imported}</td><td>${s.duplicate}</td><td>${cell(s.missing)}</td><td>${s.awarded}</td><td>${s.flags.length ? s.flags.map(f => `<span class="pill p-red" title="${esc(f.detail)}">${esc(FL[f.code] || f.code)}</span>`).join(' ') : '<span class="pill p-teal">0</span>'}</td></tr>`).join('')}
      <tr><td><b>${esc(T('Total', 'Σύνολο'))}</b></td><td>${cell(r.total.expected)}</td><td>${r.total.imported}</td><td>${r.total.duplicate}</td><td>${cell(r.total.missing)}</td><td>${r.total.awarded}</td><td>${r.review_required ? `<span class="pill p-red">${esc(T('review needed', 'απαιτείται έλεγχος'))}</span>` : `<span class="pill p-teal">${esc(T('no flags', 'χωρίς σημάνσεις'))}</span>`}</td></tr></table>
      ${r.flags.filter(f => !f.stage || !r.stages.some(s => s.stage === f.stage)).map(f => `<p class="small"><span class="pill p-red">${esc(FL[f.code] || f.code)}</span> ${esc(f.detail)}</p>`).join('')}
      ${r.total.awarded ? `<p class="small mut">${esc(T('An awarded result keeps its scoreline. It does not mean anyone played 90 minutes: lineup, minutes and events are not available for it.', 'Ένα επιδικασμένο αποτέλεσμα κρατά το σκορ. Δεν σημαίνει ότι κάποιος έπαιξε 90 λεπτά: ενδεκάδα, λεπτά και γεγονότα δεν είναι διαθέσιμα.'))}</p>` : ''}
      <table style="margin-top:8px"><tr><th>${esc(T('Field', 'Πεδίο'))}</th><th>${esc(T('Known', 'Γνωστό'))}</th><th>${esc(T('Unknown', 'Άγνωστο'))}</th><th>${esc(T('Not available', 'Μη διαθέσιμο'))}</th><th>${esc(T('State', 'Κατάσταση'))}</th><th>${esc(T('Permitted use', 'Επιτρεπόμενη χρήση'))}</th></tr>
      ${['result', 'lineup', 'minutes', 'event', 'film'].map(k => { const f = d.fields[k]; return `<tr><td>${esc(FN[k])}</td><td>${f.known}</td><td>${f.unknown}</td><td>${f.not_available}</td><td>${esc(IS[f.import_state] || f.import_state)}<div class="small mut">${esc(T('not independently verified', 'δεν έχει επαληθευτεί ανεξάρτητα'))}</div></td><td class="small">${esc(f.permitted_use)}</td></tr>`; }).join('')}</table>
      <p class="small mut">${ls ? `${esc(T('Last successful run', 'Τελευταία επιτυχής εκτέλεση'))}: ${esc(src.connector.last_successful_run ? src.connector.last_successful_run.id : ls.feed_run_id)} · ${dt(ls.taken_at)} · ${ls.stable_vs_previous == null ? esc(T('first snapshot', 'πρώτο στιγμιότυπο')) : ls.stable_vs_previous ? esc(T('same fixture ids as the previous import', 'ίδια αναγνωριστικά αγώνων με την προηγούμενη εισαγωγή')) : `${esc(T('fixture ids changed', 'άλλαξαν τα αναγνωριστικά'))}: +${ls.ids_added} / -${ls.ids_removed}`}` : esc(T('No snapshot yet.', 'Κανένα στιγμιότυπο ακόμη.'))}</p></div>`; };
    $('#orec').innerHTML = `<div class="card"><h3>${esc(T('Fixture reconciliation by source, season and stage', 'Συμφωνία αγώνων ανά πηγή, σεζόν και στάδιο'))} <span class="pill p-teal">${esc(T('real open data', 'πραγματικά ανοιχτά δεδομένα'))}</span></h3>
      ${rc.notes.map(n => `<p class="small mut">${esc(n)}</p>`).join('')}
      ${rc.sources.map(src => src.datasets.length ? src.datasets.map(d => ds(src, d)).join('') : `<p class="small" style="margin-top:10px"><b>${esc(src.name)}</b>: <span class="pill ${src.connector.enabled ? 'p-gold' : 'p-grey'}">${esc(src.connector.enabled ? T('enabled', 'ενεργή') : T('disabled', 'ανενεργή'))}</span> <span class="pill p-grey">${esc(T('nothing imported: no coverage', 'τίποτα εισηγμένο: καμία κάλυψη'))}</span> ${src.connector.last_successful_run ? '' : esc(T('never run', 'δεν έχει εκτελεστεί'))}</p>`).join('')}</div>`;
  } catch (e) { if (live()) msg($('#orec'), e); }
  // Per-fixture coverage auditor: each field is known, unknown or not available on its own, never zero.
  try {
    const T = (en, el) => (PY.lang() === 'el' ? el : en);
    const cv = await api('/open/coverage?limit=200'); if (!live()) return;
    const S = { known: [T('known', 'γνωστό'), 'p-teal'], unknown: [T('unknown', 'άγνωστο'), 'p-gold'], not_available: [T('not available', 'μη διαθέσιμο'), 'p-grey'] };
    const pill = (f) => `<span class="pill ${S[f.state][1]}" ${f.why ? `title="${esc(f.why)}"` : ''}>${esc(S[f.state][0])}</span>`;
    const stl = (f) => f.state === 'known' ? esc({ played: T('played', 'διεξήχθη'), awarded: T('awarded', 'επιδικάστηκε'), postponed: T('postponed', 'αναβλήθηκε') }[f.value] || f.value) : pill(f);
    const sc = (r) => r.score.state === 'unknown' ? pill(r.score) : `${r.score.home}–${r.score.away}${r.score.basis !== 'played' ? ` <span class="small mut">(${esc(T('awarded result, no minutes', 'επιδικασμένο αποτέλεσμα, χωρίς λεπτά'))})</span>` : ''}`;
    const sm = cv.summary, tot = cv.total;
    $('#ocov').innerHTML = `<div class="card"><h3>${esc(T('Fixture coverage', 'Κάλυψη ανά αγώνα'))} <span class="pill p-teal">${esc(T('real open data', 'πραγματικά ανοιχτά δεδομένα'))}</span></h3>
      <p class="sub">${esc(T('One row per fixture. Each field is marked on its own as known, unknown or not available. Unknown is never shown as zero. An awarded result keeps its scoreline but has no player minutes.', 'Μία γραμμή ανά αγώνα. Κάθε πεδίο σημειώνεται χωριστά ως γνωστό, άγνωστο ή μη διαθέσιμο. Το άγνωστο δεν εμφανίζεται ποτέ ως μηδέν. Ένα επιδικασμένο αποτέλεσμα κρατά το σκορ αλλά δεν έχει λεπτά παικτών.'))}</p>
      ${cv.datasets.length ? `<table><tr><th>${esc(T('File', 'Αρχείο'))}</th><th>${esc(T('Matches declared by the file header', 'Αγώνες που δηλώνει η κεφαλίδα'))}</th><th>${esc(T('Read', 'Διαβάστηκαν'))}</th><th>${esc(T('Stored', 'Αποθηκευμένοι'))}</th><th>${esc(T('Last successful import', 'Τελευταία επιτυχής εισαγωγή'))}</th></tr>${cv.datasets.map(d => `<tr><td class="small">${esc(d.dataset)}</td><td>${d.declared_matches == null ? pill({ state: 'unknown' }) : d.declared_matches}</td><td>${d.parsed_matches}</td><td>${d.stored}</td><td>${dt(d.last_ok_at)}</td></tr>`).join('')}</table>` : ''}
      ${tot ? `<p class="small">${esc(T('Fixtures', 'Αγώνες'))}: ${tot} · ${['lineups', 'minutes', 'events', 'video_rights'].map(k => `${esc({ lineups: T('lineups', 'ενδεκάδες'), minutes: T('minutes', 'λεπτά'), events: T('events', 'γεγονότα'), video_rights: T('video rights', 'δικαιώματα βίντεο') }[k])}: ${sm[k].known} ${esc(S.known[0])} / ${sm[k].unknown} ${esc(S.unknown[0])} / ${sm[k].not_available} ${esc(S.not_available[0])}`).join(' · ')}</p>
      <div style="max-height:50vh;overflow:auto"><table><tr><th>${esc(T('Fixture', 'Αγώνας'))}</th><th>${esc(T('Date', 'Ημερομηνία'))}</th><th>${esc(T('Status', 'Κατάσταση'))}</th><th>${esc(T('Score', 'Σκορ'))}</th><th>${esc(T('Lineups', 'Ενδεκάδες'))}</th><th>${esc(T('Minutes', 'Λεπτά'))}</th><th>${esc(T('Events', 'Γεγονότα'))}</th><th>${esc(T('Video rights', 'Δικαιώματα βίντεο'))}</th><th>${esc(T('Last import', 'Τελευταία εισαγωγή'))}</th></tr>${cv.rows.map(r => `<tr><td title="${esc(r.fixture_id)}">${esc(r.home)} v ${esc(r.away)}<div class="small mut">${esc(r.source)}</div></td><td>${esc(r.match_date || '?')}</td><td>${stl(r.status)}</td><td>${sc(r)}</td><td>${pill(r.lineups)}</td><td>${pill(r.minutes)}</td><td>${pill(r.events)}</td><td>${pill(r.video_rights)}</td><td class="small">${r.last_import ? dt(r.last_import) : pill({ state: 'unknown' })}</td></tr>`).join('')}</table></div>${tot > cv.rows.length ? `<p class="sub">${esc(T('Showing the first', 'Εμφανίζονται οι πρώτοι'))} ${cv.rows.length} ${esc(T('of', 'από'))} ${tot}.</p>` : ''}` : `<p class="sub">${esc(T('No fixtures imported yet. Run a feed above.', 'Δεν έχουν εισαχθεί αγώνες. Τρέξτε μια πηγή παραπάνω.'))}</p>`}</div>`;
  } catch (e) { if (live()) msg($('#ocov'), e); }
});
