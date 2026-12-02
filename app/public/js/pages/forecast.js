'use strict';
// Forecast & Fees. The player, the locked brief version, the destination club and the target travel together from Scouting.
// Nothing is defaulted: a missing value is asked for (Player A1, Club BE1 or a 450-minute target are never assumed).
// Context lives in localStorage (pythia_player, pythia_brief, pythia_dest) and in URL hash params (#/forecast?player=..&brief=..&dest=..).
PY.register('forecast', 'Forecast & Fees', 30, 'Decide', async () => {
  const { $, esc, api, shell, head, msg, syn, state } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const put = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* storage blocked */ } };
  const [briefs, players, clubs, tr] = await Promise.all([api('/briefs'), api('/players'), api('/clubs'), api('/translations')]);
  // Only values that still exist are used; there is no fallback to the first row.
  const pid = get('pythia_player'), player = players.find(p => p.id === pid) || null;
  // Brief: the stored pick; with exactly one brief there is nothing to choose between, so that one is used.
  const bid = get('pythia_brief'), brief = briefs.find(b => b.id === bid) || (briefs.length === 1 ? briefs[0] : null);
  const did = get('pythia_dest'), dest = clubs.find(c => c.id === did) || null;
  const locked = brief ? brief.versions.filter(v => v.status === 'locked').pop() || null : null, spec = locked ? locked.spec : {};
  const TL = { A: T('A: 450 min within 180 days', 'Α: 450 λεπτά σε 180 ημέρες'), B: T('B: 900 min within 12 months', 'Β: 900 λεπτά σε 12 μήνες') };
  const target = locked && TL[spec.success_target] ? spec.success_target : null;
  const sealed = brief && brief.club_list ? new Set(JSON.parse(brief.club_list.clubs)) : new Set();
  const e = (v) => (v == null || v === 'unknown' ? T('unknown', 'άγνωστο') : '€' + Math.round(v).toLocaleString());
  const missing = [];
  if (!player) missing.push(T('Select the player (from Scouting, or here).', 'Επιλέξτε τον παίκτη (από το Σκάουτινγκ ή εδώ).'));
  if (!brief) missing.push(T('Select the brief.', 'Επιλέξτε το brief.'));
  else if (!locked) missing.push(T('This brief is not locked. Lock it in Brief Builder first.', 'Αυτό το brief δεν είναι κλειδωμένο. Κλειδώστε το πρώτα στο Brief Builder.'));
  else if (!target) missing.push(T('The locked brief has no success target.', 'Το κλειδωμένο brief δεν έχει στόχο επιτυχίας.'));
  if (!dest) missing.push(T('Select the destination club.', 'Επιλέξτε την ομάδα προορισμού.'));
  const ready = !missing.length;
  const q2 = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const ctxQs = q2({ player: player && player.id, brief: brief && brief.id, dest: dest && dest.id });
  if (history.replaceState) history.replaceState(null, '', '#/forecast' + (ctxQs ? '?' + ctxQs : '')); // shareable, no extra hashchange
  const age = player && player.dob ? Math.floor((Date.now() - new Date(player.dob).getTime()) / 3.15576e10) : '';
  const opt = (v, label, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;
  const ph = (txt, on) => `<option value="" ${on ? 'selected' : ''} disabled>${esc(txt)}</option>`;
  const clubOpts = clubs.filter(c => sealed.has(c.id)).concat(clubs.filter(c => !sealed.has(c.id)));
  const ctx = `<div class="card"><h3>${esc(T('Decision under review', 'Απόφαση υπό εξέταση'))} ${syn}</h3>
    <div class="form"><label>${esc(T('Player', 'Παίκτης'))}<select id="fp">${ph(T('Select a player…', 'Επιλέξτε παίκτη…'), !player)}${players.map(p => opt(p.id, p.name, player && p.id === player.id)).join('')}</select></label>
    <label>${esc(T('Brief', 'Brief'))}<select id="fb">${ph(T('Select a brief…', 'Επιλέξτε brief…'), !brief)}${briefs.map(b => opt(b.id, `${b.title} · v${b.current.version} ${b.current.status === 'locked' ? T('locked', 'κλειδωμένο') : T('draft', 'πρόχειρο')}`, brief && b.id === brief.id)).join('')}</select></label>
    <label>${esc(T('Destination club', 'Ομάδα προορισμού'))}<select id="fc">${ph(T('Select a destination club…', 'Επιλέξτε ομάδα προορισμού…'), !dest)}${clubOpts.map(c => opt(c.id, `${sealed.has(c.id) ? '★ ' : ''}${c.name} · ${c.competition}`, dest && c.id === dest.id)).join('')}</select></label></div>
    <p class="sub">${esc(T('Destination and target together', 'Προορισμός και στόχος μαζί'))}: <b>${esc(dest ? dest.name : T('destination not selected', 'δεν έχει επιλεγεί προορισμός'))}</b> · <b>${esc(target ? TL[target] : T('target not set', 'δεν έχει οριστεί στόχος'))}</b>${locked ? ` · ${esc(T('target taken from the locked brief', 'ο στόχος προέρχεται από το κλειδωμένο brief'))} v${locked.version}` : ''}</p>
    ${sealed.size ? `<p class="sub">★ ${esc(T('clubs on the sealed club list of this brief', 'ομάδες στη σφραγισμένη λίστα του brief'))}</p>` : ''}
    ${missing.length ? `<div class="banner">${missing.map(esc).join('<br>')}</div>` : `<p class="sub">${esc(T('Brief version', 'Έκδοση brief'))}: ${esc(brief.title)} v${locked.version} · <span class="hash">${esc(locked.lock_hash || '')}</span></p>`}</div>`;
  const dealSel = spec.deal_type || '';
  const fv = (v) => (v == null ? '' : v);
  const fees = `<div class="card"><h3>${esc(T('Fee & wage scenario', 'Σενάριο τιμήματος και μισθού'))}</h3>
    <p class="sub">${esc(brief && locked ? T('Prefilled from the locked brief v' + locked.version + '. Change a value here to try a scenario; the brief itself is not changed.', 'Προσυμπληρώνεται από το κλειδωμένο brief v' + locked.version + '. Αλλάξτε μια τιμή εδώ για δοκιμή σεναρίου· το brief δεν αλλάζει.') : T('Select a locked brief to prefill the ceilings. Blank means unknown, never zero.', 'Επιλέξτε κλειδωμένο brief για προσυμπλήρωση. Κενό σημαίνει άγνωστο, ποτέ μηδέν.'))}</p>
    <div class="form"><label>${esc(T('Deal type', 'Τύπος συμφωνίας'))}<select id="dtp">${ph(T('Select purchase or loan…', 'Επιλέξτε αγορά ή δανεισμό…'), !dealSel)}${opt('purchase', T('Purchase', 'Αγορά'), dealSel === 'purchase')}${opt('loan', T('Loan', 'Δανεισμός'), dealSel === 'loan')}</select></label>
    <label>${esc(T('Transfer-fee ceiling € (affordability only)', 'Ανώτατο τίμημα μεταγραφής € (μόνο για δυνατότητα κάλυψης)'))}<input id="dfc" type="number" min="0" value="${esc(fv(spec.budget_eur))}"></label>
    <label class="dp">${esc(T('Proposed transfer fee € (0 = free transfer, blank = unknown)', 'Προτεινόμενο τίμημα μεταγραφής € (0 = ελεύθερη μεταγραφή, κενό = άγνωστο)'))}<input id="dpf" type="number" min="0" value="${esc(fv(spec.proposed_fee_eur))}"></label>
    <label class="dp"><input id="dac" type="checkbox" ${spec.at_ceiling_scenario ? 'checked' : ''}> ${esc(T('Run the at-ceiling scenario (assume the fee equals the ceiling; not an offer)', 'Εκτέλεση σεναρίου στο όριο (το τίμημα θεωρείται ίσο με το όριο· όχι προσφορά)'))}</label>
    <label>${esc(T('Annual gross wage ceiling €', 'Ανώτατος ετήσιος μικτός μισθός €'))}<input id="dwc" type="number" min="0" value="${esc(fv(spec.wage_ceiling_eur))}"></label>
    <label>${esc(T('Annual gross wage offered € (blank = unknown)', 'Προσφερόμενος ετήσιος μικτός μισθός € (κενό = άγνωστο)'))}<input id="dwg" type="number" min="0"></label>
    <label class="dp">${esc(T('Contract years', 'Έτη συμβολαίου'))}<input id="dyr" type="number" min="0" step="0.5" value="${esc(fv(spec.contract_years))}" style="width:70px"></label>
    <label class="dl">${esc(T('Loan fee €', 'Τίμημα δανεισμού €'))}<input id="dlf" type="number" min="0" value="${esc(fv(spec.loan_fee_eur))}"></label>
    <label class="dl">${esc(T('Loan duration (months)', 'Διάρκεια δανεισμού (μήνες)'))}<input id="dlm" type="number" min="1" max="60" value="${esc(fv(spec.loan_months))}" style="width:70px"></label>
    <label class="dl">${esc(T('Wage share %', 'Ποσοστό μισθού %'))}<input id="dsh" type="number" min="0" max="100" value="${esc(fv(spec.wage_share_pct))}" style="width:70px"></label>
    <label>${esc(T('Age (for the market range only)', 'Ηλικία (μόνο για το εύρος αγοράς)'))}<input id="fa" type="number" value="${esc(age)}" style="width:70px"></label>
    <button class="btn ghost" id="fe">${esc(T('Calculate', 'Υπολογισμός'))}</button></div><div id="feo"></div></div>`;
  shell('forecast', `${head(T('Forecast & Fees', 'Πρόβλεψη & Τιμήματα'), esc(T('Destination forecaster abstains when evidence is thin. Fee range is kept apart from the club ceiling.', 'Ο προβλέπτης προορισμού απέχει όταν τα στοιχεία είναι λίγα. Το εύρος τιμημάτων μένει χωριστά από το όριο της ομάδας.')))}
  ${ctx}
  <div class="card"><h3>${esc(T('Destination forecast', 'Πρόβλεψη προορισμού'))}</h3><div class="form"><button class="btn" id="fg" ${ready ? '' : 'disabled title="' + esc(T('Select the missing values above first', 'Επιλέξτε πρώτα τις τιμές που λείπουν')) + '"'}>${esc(T('Forecast', 'Πρόβλεψη'))}</button></div><div id="fo"></div></div>
  <div class="grid2">${fees}
  <div class="card" style="max-height:40vh;overflow:auto"><h3>${esc(T('Opponent-adjusted record (league translation)', 'Προσαρμοσμένο στον αντίπαλο ιστορικό (μετάφραση πρωταθλήματος)'))}</h3><p class="sub">${esc(T('Shrunk log-change, prior weight 10. Rows with n<30 flagged.', 'Συρρικνωμένη λογαριθμική μεταβολή, βάρος 10. Σημειώνονται γραμμές με n<30.'))}</p><table><tr><th>${esc(T('From → To', 'Από → Προς'))}</th><th>n</th><th>${esc(T('Factor', 'Συντελεστής'))}</th></tr>${tr.map(t => `<tr><td>${esc(t.from_name)} → ${esc(t.to_name)}</td><td>${t.n}</td><td>${t.factor}${t.low_sample ? ` <span class="pill p-gold">${esc(T('low n', 'μικρό n'))}</span>` : ''}</td></tr>`).join('')}</table></div></div>`);
  const pick = (id, key, lsKey, stateKey) => { $(id).onchange = () => { const v = $(id).value; put(lsKey, v); if (stateKey) state[stateKey] = v; PY.render(); }; };
  pick('#fp', 'player', 'pythia_player', 'player'); pick('#fb', 'brief', 'pythia_brief', 'brief'); pick('#fc', 'dest', 'pythia_dest', 'dest');
  const showDeal = () => { const d = $('#dtp').value; document.querySelectorAll('.dp').forEach(x => { x.style.display = d === 'loan' ? 'none' : ''; }); document.querySelectorAll('.dl').forEach(x => { x.style.display = d === 'loan' ? '' : 'none'; }); };
  $('#dtp').addEventListener('change', showDeal); showDeal();
  const live = PY.live();
  $('#fg').onclick = async () => {
    if (!ready) return; const out = $('#fo');
    try {
      // The target is not sent: the server takes it from the locked brief version, so forecast and brief cannot disagree.
      const f = await api('/forecast?' + q2({ brief_id: brief.id, player_id: player.id, club_id: dest.id })), c = f.context || {}, cb = c.brief || {}; if (!live()) return;
      const who = `<div class="sub" id="fctx">${esc(T('Forecast for', 'Πρόβλεψη για'))} <b>${esc(c.player_name || '')}</b> → <b>${esc(c.dest_club_name || '')}</b> · ${esc(T('brief', 'brief'))} ${esc(cb.title || '')} <b>v${esc(cb.version)}</b> · ${esc(T('target', 'στόχος'))} ${esc(TL[c.target] || c.target || '')}</div>`;
      const links = `<p class="small"><a href="#/scouting?${esc(q2({ player: c.player_id, brief: cb.id }))}">${esc(T('Back to Scouting for this player', 'Επιστροφή στο Σκάουτινγκ για αυτόν τον παίκτη'))}</a> · <a href="#/signedreports?${esc(q2({ player: c.player_id, brief: cb.id, version: cb.version }))}">${esc(T('Open a signed report for this player', 'Άνοιγμα υπογεγραμμένης αναφοράς για αυτόν τον παίκτη'))}</a></p>`;
      out.innerHTML = who + (f.abstain ? `<div class="banner" style="margin-top:10px">${esc(T('ABSTAINS', 'ΑΠΟΧΗ'))}: ${f.reasons.map(esc).join('; ')}</div>` : `<div class="grid3" style="margin-top:10px"><div class="card kpi"><b>${f.predicted_minutes}</b><span>${esc(T('Predicted minutes', 'Προβλεπόμενα λεπτά'))} (${esc(f.target_label)})</span></div><div class="card kpi"><b>${f.interval_90[0]}–${f.interval_90[1]}</b><span>${esc(T('90% interval', 'Διάστημα 90%'))}</span></div><div class="card kpi"><b>${Math.round(f.p_success * 100)}%</b><span>P(${esc(T('success', 'επιτυχία'))}) · ${esc(T('baseline', 'βάση'))} ${Math.round(f.baseline_p_success * 100)}%</span></div></div><p class="sub">${esc(f.label)} ${esc(f.note)}</p><p class="sub">${esc(T('Calibration MAE: model', 'MAE βαθμονόμησης: μοντέλο'))} ${f.mae_model} ${esc(T('vs baseline', 'έναντι βάσης'))} ${f.mae_baseline} min.</p><button class="btn ghost" id="fz">${esc(T('Freeze in ledger', 'Πάγωμα στο μητρώο'))}</button><div id="fze"></div>`) + links;
      const z = $('#fz'); if (z) z.onclick = async () => { try { await api('/ledger/freeze', { brief_id: brief.id, player_id: player.id, club_id: dest.id }); if (!live() || !$('#fze')) return; $('#fze').innerHTML = `<div class="ok">${esc(T('Frozen with brief version', 'Πάγωσε με την έκδοση brief'))} v${esc(cb.version)}. <a href="#/ledger">${esc(T('See Validation Ledger', 'Δείτε το Μητρώο Επικύρωσης'))}</a></div>`; } catch (x) { msg($('#fze'), x); } };
    } catch (x) { msg(out, x); }
  };
  $('#fe').onclick = async () => {
    const out = $('#feo');
    try {
      const f = await api('/fees?' + q2({ brief_id: locked ? brief.id : '', deal_type: $('#dtp').value, ceiling_eur: $('#dfc').value, proposed_fee_eur: $('#dpf').value, at_ceiling: $('#dac').checked ? 'true' : '', wage_ceiling_eur: $('#dwc').value, wage_eur: $('#dwg').value, years: $('#dyr').value, loan_fee_eur: $('#dlf').value, loan_months: $('#dlm').value, wage_share_pct: $('#dsh').value, age: $('#fa').value }));
      if (!live()) return; const s = f.scenario, row = (k, v) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`;
      const sc = s ? `<table>${row(T('Deal type', 'Τύπος συμφωνίας'), s.deal_type === 'loan' ? T('Loan', 'Δανεισμός') : T('Purchase', 'Αγορά'))}
        ${s.deal_type === 'loan' ? row(T('Loan fee', 'Τίμημα δανεισμού'), e(s.loan_fee_eur)) + row(T('Loan duration (months)', 'Διάρκεια δανεισμού (μήνες)'), s.loan_months == null ? T('unknown', 'άγνωστο') : s.loan_months) + row(T('Wage share', 'Ποσοστό μισθού'), s.wage_share_pct == null ? T('unknown', 'άγνωστο') : s.wage_share_pct + '%') : row(T('Proposed transfer fee', 'Προτεινόμενο τίμημα μεταγραφής'), s.fee_basis === 'at_ceiling_scenario' ? T('AT-CEILING SCENARIO (fee = ceiling, not an offer)', 'ΣΕΝΑΡΙΟ ΣΤΟ ΟΡΙΟ (τίμημα = όριο, όχι προσφορά)') : s.proposed_fee_eur === 0 ? '0 (' + T('free transfer', 'ελεύθερη μεταγραφή') + ')' : e(s.proposed_fee_eur)) + row(T('Transfer-fee ceiling (affordability only)', 'Ανώτατο τίμημα μεταγραφής (μόνο δυνατότητα κάλυψης)'), e(s.transfer_fee_ceiling_eur)) + row(T('Contract years', 'Έτη συμβολαίου'), s.contract_years == null ? T('unknown', 'άγνωστο') : s.contract_years)}
        ${row(T('Annual gross wage ceiling', 'Ανώτατος ετήσιος μικτός μισθός'), e(s.annual_gross_wage_ceiling_eur))}${row(T('Annual gross wage offered', 'Προσφερόμενος ετήσιος μικτός μισθός'), e(s.annual_gross_wage_eur))}
        ${row(T('Guaranteed wages', 'Εγγυημένοι μισθοί'), e(s.guaranteed_wages_eur))}${row(T('First-year cash', 'Μετρητά πρώτου έτους') + (s.fee_basis === 'at_ceiling_scenario' ? ' [' + T('at-ceiling scenario', 'σενάριο στο όριο') + ']' : ''), e(s.first_year_cash_eur))}${row(T('Total commitment', 'Συνολική δέσμευση') + (s.fee_basis === 'at_ceiling_scenario' ? ' [' + T('at-ceiling scenario', 'σενάριο στο όριο') + ']' : ''), e(s.total_commitment_eur))}</table>
        <p class="sub">${esc(T('Payment schedule assumed: the whole fee is paid upfront in year one; wages are paid evenly over the contract. First-year cash is the fee plus the first twelve months of wages.', 'Χρονοδιάγραμμα που θεωρείται: ολόκληρο το τίμημα καταβάλλεται εξαρχής στο πρώτο έτος· οι μισθοί καταβάλλονται ισόποσα στη διάρκεια του συμβολαίου. Τα μετρητά πρώτου έτους είναι το τίμημα συν οι πρώτοι δώδεκα μήνες μισθών.'))}</p>
        ${s.fee_within_ceiling != null ? `<p class="sub">${esc(T('Affordability (fee against the ceiling only)', 'Δυνατότητα κάλυψης (μόνο τίμημα έναντι ορίου)'))}: ${esc(s.fee_within_ceiling ? T('within the ceiling', 'εντός του ορίου') : T('above the ceiling', 'πάνω από το όριο'))}</p>` : ''}
        ${s.wage_within_ceiling === false ? `<div class="banner">${esc(T('The wage offered is above the annual gross wage ceiling.', 'Ο προσφερόμενος μισθός υπερβαίνει το ανώτατο ετήσιο όριο.'))}</div>` : ''}
        ${s.unknown_inputs.length ? `<p class="sub">${esc(T('Unknown (not treated as zero)', 'Άγνωστα (δεν θεωρούνται μηδέν)'))}: ${s.unknown_inputs.map(k => esc(PY.fmt.label(k, PY.lang()))).join(', ')}</p>` : ''}
        <p class="sub">${esc(T('Arithmetic on the inputs above. Not a market price and not an offer.', 'Αριθμητική πάνω στις παραπάνω τιμές. Όχι τιμή αγοράς και όχι προσφορά.'))}</p>` : `<div class="banner">${esc(T('Select purchase or loan to see the proposed fee, first-year cash and total commitment.', 'Επιλέξτε αγορά ή δανεισμό για να δείτε το προτεινόμενο τίμημα, τα μετρητά πρώτου έτους και τη συνολική δέσμευση.'))}</div>`;
      const mk = f.market_range_eur ? `${e(f.market_range_eur.low)} / ${e(f.market_range_eur.mid)} / ${e(f.market_range_eur.high)}` : T('unknown (enter an age; too few disclosed fees otherwise)', 'άγνωστο (δώστε ηλικία· αλλιώς λίγα δημοσιοποιημένα τιμήματα)');
      out.innerHTML = `${sc}<p class="sub" style="margin-top:8px">${esc(T('Estimate, not a proposed term: market range, 25/50/75th percentile (kept apart from the ceiling and the proposed fee)', 'Εκτίμηση, όχι προτεινόμενος όρος: εύρος αγοράς, 25ο/50ό/75ο εκατοστημόριο (χωριστά από το όριο και το προτεινόμενο τίμημα)'))}: ${esc(mk)} · ${f.market_basis.disclosed} ${esc(T('disclosed', 'δημοσιοποιημένα'))}, ${f.market_basis.undisclosed} ${esc(T('undisclosed', 'μη δημοσιοποιημένα'))}. ${esc(f.market_basis.note)}</p>`;
    } catch (x) { msg(out, x); }
  };
});
