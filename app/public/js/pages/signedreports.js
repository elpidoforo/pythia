// Frozen Reports (module 86, feature F31; menu name before 2 Dec 2026 was Signed Reports, keys and routes keep 'signedreports'). Frozen dated player reports in a hash chain; export rights rechecked at retrieval; one correction per recipient.
// A hash-chained database record, not a cryptographic signature. EN and GR strings come from T(en, el); there is no el.json in this app, so Greek lives here.
(function () {
  const { $, esc, api, msg, syn } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  // Greek for the English text the server sends (not_shown list, notes, verification reasons, rights reasons). Keyed by the exact English string; unknown text stays English.
  // The Greek is a machine draft: a native Greek-speaking scout must review it in context before it is treated as reviewed.
  const EL = {
    'The report freezes the stored rows as they were at the creation time. It does not say they are correct, only what the platform held.': 'Η αναφορά παγώνει τις αποθηκευμένες γραμμές όπως ήταν τη στιγμή της δημιουργίας. Δεν λέει ότι είναι σωστές, μόνο τι κρατούσε η πλατφόρμα.',
    'A missing figure is stored as unknown (null). It is never filled with zero.': 'Ένα στοιχείο που λείπει αποθηκεύεται ως άγνωστο (null). Ποτέ δεν συμπληρώνεται με μηδέν.',
    'The hash chain shows edits made without rebuilding the chain. It is not a cryptographic signature and does not prove who wrote the report.': 'Η αλυσίδα κατακερματισμού δείχνει αλλαγές που έγιναν χωρίς να ξαναχτιστεί η αλυσίδα. Δεν είναι κρυπτογραφική υπογραφή και δεν αποδεικνύει ποιος έγραψε την αναφορά.',
    'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director). The stored body keeps the full name; only the display is masked.': 'Παίκτης που σημειώνεται ως ανήλικος εμφανίζεται μόνο με αρχικά, εκτός αν ο ρόλος σας μπορεί να βλέπει ανηλίκους (αθλητικός διευθυντής). Το αποθηκευμένο κείμενο κρατά το πλήρες όνομα· μόνο η εμφάνιση αποκρύπτεται.',
    'Export rights are rechecked against the current source register at each retrieval. The check reads the licence flag only, not the agreement text.': 'Τα δικαιώματα εξαγωγής ελέγχονται ξανά με το τρέχον μητρώο πηγών σε κάθε ανάκτηση. Ο έλεγχος διαβάζει μόνο την ένδειξη άδειας, όχι το κείμενο της συμφωνίας.',
    'Hash-chained database record. Not a cryptographic signature unless a report key is configured on the server.': 'Εγγραφή βάσης δεδομένων με αλυσίδα κατακερματισμού. Δεν είναι κρυπτογραφική υπογραφή, εκτός αν έχει οριστεί κλειδί αναφορών στον διακομιστή.',
    'This original stays retrievable, but a correction exists. Use the linked correction.': 'Το πρωτότυπο παραμένει διαθέσιμο, αλλά υπάρχει διόρθωση. Χρησιμοποιήστε τη συνδεδεμένη διόρθωση.',
    'hash only, unsigned': 'μόνο κατακερματισμός, χωρίς υπογραφή', 'hmac-sha256': 'υπογραφή HMAC-SHA256',
    'Unsigned: hash only, no key was configured when this report was made.': 'Χωρίς υπογραφή: μόνο κατακερματισμός· δεν είχε οριστεί κλειδί όταν έγινε αυτή η αναφορά.',
    'Signed with HMAC, but PYTHIA_REPORT_KEY is not set on this server, so the signature cannot be checked now.': 'Υπογράφηκε με HMAC, αλλά το PYTHIA_REPORT_KEY δεν είναι ορισμένο σε αυτόν τον διακομιστή, άρα η υπογραφή δεν μπορεί να ελεγχθεί τώρα.',
    'HMAC matches (symmetric key: this shows the key holder signed it, not who).': 'Το HMAC ταιριάζει (συμμετρικό κλειδί: δείχνει ότι υπέγραψε κάποιος που έχει το κλειδί, όχι ποιος).',
    'HMAC does not match.': 'Το HMAC δεν ταιριάζει.',
    'Stored body no longer matches its content hash.': 'Το αποθηκευμένο περιεχόμενο δεν ταιριάζει πια με τον κατακερματισμό του.',
    'Chain hash does not match the stored fields.': 'Ο κατακερματισμός αλυσίδας δεν ταιριάζει με τα αποθηκευμένα πεδία.',
    'Previous hash does not match the report before it (a report was edited, removed or inserted).': 'Ο προηγούμενος κατακερματισμός δεν ταιριάζει με την αναφορά που προηγείται (αναφορά τροποποιήθηκε, αφαιρέθηκε ή προστέθηκε).',
    'Signature check failed.': 'Ο έλεγχος υπογραφής απέτυχε.',
    'The report lists no season rows, so its export rights are unknown.': 'Η αναφορά δεν έχει γραμμές σεζόν, άρα τα δικαιώματα εξαγωγής είναι άγνωστα.',
    'Retrieval blocked: this report failed its integrity check. No body is delivered.': 'Η ανάκτηση μπλοκαρίστηκε: η αναφορά απέτυχε στον έλεγχο ακεραιότητας. Δεν παραδίδεται περιεχόμενο.',
    'Synthetic sample: invented players and numbers, not real people': 'Συνθετικό δείγμα: επινοημένοι παίκτες και αριθμοί, όχι πραγματικά πρόσωπα',
    'No reports yet. Create one from a player.': 'Δεν υπάρχουν αναφορές ακόμη. Δημιουργήστε μία από έναν παίκτη.',
    'No frozen reports exist in this workspace yet. Nothing is shown until a report is created from real player rows; no sample data is mixed in.': 'Δεν υπάρχουν ακόμη παγωμένες αναφορές σε αυτόν τον χώρο εργασίας. Δεν εμφανίζεται τίποτα μέχρι να δημιουργηθεί αναφορά από πραγματικές γραμμές παικτών· δεν αναμιγνύονται δεδομένα δείγματος.',
    'Real tenant: no sample data': 'Πραγματικός χώρος: χωρίς δεδομένα δείγματος',
  };
  const RULES = [
    [/^Source ([^\s]+) is no longer in the source register, so its export rights are unknown and treated as not exportable\.$/, (m) => `Η πηγή ${m[1]} δεν υπάρχει πια στο μητρώο πηγών, άρα τα δικαιώματα εξαγωγής είναι άγνωστα και θεωρείται ότι δεν εξάγεται.`],
    [/^Source "(.*)" is not exportable under the current rights register\.$/, (m) => `Η πηγή "${m[1]}" δεν εξάγεται σύμφωνα με το τρέχον μητρώο δικαιωμάτων.`],
    [/^(\d+) row\(s\) have no recorded source, so their export rights are unknown and treated as not exportable\.$/, (m) => `${m[1]} γραμμή/ές δεν έχουν καταγεγραμμένη πηγή, άρα τα δικαιώματα εξαγωγής είναι άγνωστα και θεωρείται ότι δεν εξάγονται.`],
    [/^Export blocked: (.*)$/, (m) => 'Η εξαγωγή μπλοκαρίστηκε: ' + trs(m[1])],
    [/^Real tenant data: figures are stored rows as held at creation time$/, () => 'Δεδομένα πραγματικού χώρου: τα στοιχεία είναι οι αποθηκευμένες γραμμές όπως ήταν τη στιγμή της δημιουργίας'],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() !== 'el') return x; if (EL[x]) return EL[x]; for (const [re, fn] of RULES) { const m = re.exec(x); if (m) return fn(m); } return x; };
  PY.greek = PY.greek || {}; PY.greek.signedreports = trs;
  const ui = { sel: null, recipient: '', out: null, ver: null, vopen: false };
  const short = (h) => (h ? esc(String(h).slice(0, 12)) + '…' : '');
  const val = (v) => (v == null ? `<span class="sub">${esc(T('unknown', 'άγνωστο'))}</span>` : esc(v));
  const when = (t) => esc(String(t || '').replace('T', ' ').slice(0, 16));
  const link = (id, label) => `<a href="#/signedreports" data-open="${esc(id)}">${esc(label)}</a>`;
  // Status badges: a superseded original names the correction version and links to it; a correction names the version it corrects and links back.
  function statusPill(r) {
    if (r.kind === 'correction') return `<span class="pill p-teal">${esc(T('Correction', 'Διόρθωση'))}</span> <span class="pill p-gold">${esc(T('Corrects version', 'Διορθώνει την έκδοση'))} ${r.supersedes_version != null ? esc(r.supersedes_version) : ''} ${link(r.supersedes, r.supersedes)}</span>`;
    if (!r.superseded) return `<span class="pill p-violet">${esc(T('Current', 'Τρέχουσα'))}</span>`;
    return r.superseded_by.map(c => `<span class="pill p-gold">${esc(T('Superseded by version', 'Αντικαταστάθηκε από την έκδοση'))} ${esc(c.version)} ${link(c.id, c.id)}</span>`).join(' ');
  }
  function latestCorrection(r) {
    const c = r.kind === 'correction' ? { version: r.version, recipient: r.correction_recipient, created_at: r.created_at, correction_reason: r.correction_reason } : (r.superseded_by || [])[r.superseded_by.length - 1];
    if (!c) return `<span class="sub">${esc(T('none', 'καμία'))}</span>`;
    return `<span class="sub">${esc(T('v', 'έκδ.'))}${esc(c.version)} · ${esc(c.recipient || '')} · ${when(c.created_at)}</span><div>${esc(String(c.correction_reason || '').slice(0, 140))}</div>`;
  }
  function summary(r) {
    if (!r) return '';
    return `<div class="banner" style="margin-bottom:8px"><div><b>${esc(r.player_name != null ? r.player_name : r.player_id)}</b> · ${esc(T('author', 'συντάκτης'))} <b>${esc(PY.userName(r.author))}</b> · ${esc(T('date', 'ημερομηνία'))} <b>${when(r.created_at)}</b> · ${esc(T('version', 'έκδοση'))} <b>${esc(r.version)}</b> ${statusPill(r)}</div>
      <div style="margin-top:4px">${esc(T('Latest correction', 'Τελευταία διόρθωση'))}: ${latestCorrection(r)}</div></div>`;
  }
  function bodyView(b) {
    return `<div class="sub">${esc(b.player.name)} · ${esc(b.player.position)} · ${val(b.player.club)}</div>
    <table style="margin-top:8px"><thead><tr><th>${esc(T('Season', 'Σεζόν'))}</th><th>${esc(T('Club', 'Σύλλογος'))}</th><th>${esc(T('Minutes', 'Λεπτά'))}</th>${b.metric_labels.map(m => `<th>${esc(m.label)}</th>`).join('')}<th>${esc(T('Evidence', 'Τεκμήριο'))}</th></tr></thead><tbody>
    ${b.seasons.map(s => `<tr><td>${esc(s.season)}</td><td>${val(s.club)}</td><td>${val(s.minutes)}</td>${b.metric_labels.map(m => `<td>${val(s.metrics[m.key])}</td>`).join('')}<td class="sub">${esc(s.evidence_label)}</td></tr>`).join('')}</tbody></table>
    ${b.correction ? `<div class="banner" style="margin-top:8px">${esc(T('Correction for', 'Διόρθωση για'))} ${esc(b.correction.recipient)}: ${esc(b.correction.reason)}</div>` : ''}`;
  }
  function outView(o) {
    if (!o) return '';
    if (o.error) return `<div class="err">${esc(trs(o.error))}${(o.reasons || []).map(x => `<div>${esc(trs(x))}</div>`).join('')}</div>`;
    const r = o.report;
    return `<div class="banner">${esc(T('Export rights rechecked just now: allowed.', 'Τα δικαιώματα εξαγωγής ελέγχθηκαν τώρα: επιτρέπεται.'))} ${esc(T('Retrieval recorded for', 'Η ανάκτηση καταγράφηκε για'))} <b>${esc(o.retrieval.recipient)}</b>.</div>
      ${o.status.superseded ? `<div class="banner" style="margin-top:6px"><b>${esc(T('Superseded: a correction exists.', 'Έχει αντικατασταθεί: υπάρχει διόρθωση.'))}</b> ${o.status.superseded_by.map(c => `${esc(T('Superseded by version', 'Αντικαταστάθηκε από την έκδοση'))} ${esc(c.version)}: ${link(c.id, c.id)} (${esc(c.recipient)})`).join(', ')}<div class="sub">${esc(trs(o.status.note))}</div></div>` : ''}
      <div class="sub" style="margin:6px 0">${esc(r.id)} · ${esc(T('version', 'έκδοση'))} ${r.version} · ${esc(PY.userName(r.author))} · ${when(r.created_at)}</div>${bodyView(o.body)}`;
  }
  function verifyView(v) {
    if (!v) return '';
    return `<div class="${v.tamper ? 'err' : 'banner'}"><b>${esc(v.tamper ? T('Tamper detected', 'Εντοπίστηκε παραποίηση') : T('No tamper found', 'Δεν βρέθηκε παραποίηση'))}</b> · ${esc(T('content hash', 'κατακερματισμός περιεχομένου'))}: ${v.content_hash_ok ? 'ok' : 'FAIL'} · ${esc(T('chain hash', 'κατακερματισμός αλυσίδας'))}: ${v.chain_hash_ok ? 'ok' : 'FAIL'} · ${esc(T('link to previous', 'σύνδεση με προηγούμενη'))}: ${v.link_ok ? 'ok' : 'FAIL'}<div class="sub">${esc(trs(v.signature.mode))}: ${esc(trs(v.signature.note))}</div>${v.reasons.map(x => `<div>${esc(trs(x))}</div>`).join('')}</div>`;
  }
  // Technical verification stays out of the way: collapsed by default, one level down from author, date, version and correction.
  function verification(r) {
    if (!r) return '';
    return `<details id="sr-vd" ${ui.vopen ? 'open' : ''} style="margin-top:10px"><summary><b>${esc(T('Verification details', 'Λεπτομέρειες επαλήθευσης'))}</b> <span class="sub">${esc(T('content hash, chain, signature status', 'κατακερματισμός περιεχομένου, αλυσίδα, κατάσταση υπογραφής'))}</span></summary>
      <table style="margin-top:6px"><tbody><tr><td>${esc(T('Content hash (SHA-256)', 'Κατακερματισμός περιεχομένου (SHA-256)'))}</td><td class="sub" style="overflow-wrap:anywhere">${esc(r.content_hash)}</td></tr>
      <tr><td>${esc(T('Chain hash', 'Κατακερματισμός αλυσίδας'))}</td><td class="sub" style="overflow-wrap:anywhere">${esc(r.chain_hash)}</td></tr>
      <tr><td>${esc(T('Previous report hash', 'Κατακερματισμός προηγούμενης αναφοράς'))}</td><td class="sub" style="overflow-wrap:anywhere">${esc(r.previous_hash)}</td></tr>
      <tr><td>${esc(T('Signature status', 'Κατάσταση υπογραφής'))}</td><td class="sub">${esc(trs(r.signature_mode))}</td></tr></tbody></table>
      <div class="rt-ctl" style="margin-top:6px"><button class="btn ghost" id="sr-ver" type="button">${esc(T('Verify hash', 'Επαλήθευση κατακερματισμού'))}</button></div><div id="sr-vout">${verifyView(ui.ver)}</div></details>`;
  }
  PY.register('signedreports', 'Frozen Reports', 64, 'Prove', async () => {
    const [list, pl] = await Promise.all([api('/signedreports'), api('/signedreports/players').catch(() => ({ players: [], message: T('Your role cannot view player details.', 'Ο ρόλος σας δεν μπορεί να δει στοιχεία παικτών.') }))]);
    const notes = list.not_shown.map(n => `<li>${esc(trs(n))}</li>`).join('');
    const signLabel = list.signing === 'hmac-sha256' ? T('HMAC-signed (server key set)', 'Υπογραφή HMAC (ορισμένο κλειδί διακομιστή)') : T('Hash only, unsigned', 'Μόνο κατακερματισμός, χωρίς υπογραφή');
    const sel = ui.sel ? (list.reports.find(r => r.id === ui.sel) || null) : null;
    PY.shell('signedreports', `${PY.head(T('Frozen Reports', 'Παγωμένες Αναφορές'), T('Dated player reports with version history: author, date, current version and latest correction first. A hash-chained record, unsigned unless PYTHIA_REPORT_KEY is set on the server. Export rights are rechecked at retrieval; one correction per recipient.', 'Χρονολογημένες αναφορές παικτών με ιστορικό εκδόσεων: πρώτα συντάκτης, ημερομηνία, τρέχουσα έκδοση και τελευταία διόρθωση. Εγγραφή με αλυσίδα κατακερματισμού, χωρίς υπογραφή αν δεν οριστεί το PYTHIA_REPORT_KEY στον διακομιστή. Τα δικαιώματα εξαγωγής ελέγχονται ξανά στην ανάκτηση· μία διόρθωση ανά παραλήπτη.'))}
    <div class="rt-wrap"><div class="row" style="gap:8px">${list.is_synthetic ? syn : `<span class="pill">${esc(T('Real tenant', 'Πραγματικός χώρος'))}</span>`}<span class="pill p-gold">${esc(signLabel)}</span><span class="pill">${esc(T('hash-chained record, not a cryptographic signature', 'εγγραφή με αλυσίδα κατακερματισμού, όχι κρυπτογραφική υπογραφή'))}</span></div>
      <div class="card"><h3>${esc(T('New report', 'Νέα αναφορά'))}</h3><div class="rt-ctl"><label>${esc(T('Player', 'Παίκτης'))} <select id="sr-p">${pl.players.map(p => `<option value="${esc(p.id)}" ${p.id === (() => { try { return localStorage.getItem('pythia_player'); } catch { return null; } })() ? 'selected' : ''}>${esc(p.name)} (${esc(p.position)})</option>`).join('')}</select></label>
        <button class="btn" id="sr-new" type="button" ${pl.players.length ? '' : 'disabled'}>${esc(T('Freeze report', 'Δημιουργία αναφοράς'))}</button></div>${pl.players.length ? '' : `<div class="sub">${esc(pl.message || '')}</div>`}<div id="sr-err"></div></div>
      <div class="card"><h3>${esc(T('Reports', 'Αναφορές'))}</h3>${list.truncated ? `<div class="banner">${esc(T('Showing ' + list.reports.length + ' of ' + list.total + ' reports (newest first).', 'Εμφανίζονται ' + list.reports.length + ' από ' + list.total + ' αναφορές (οι νεότερες πρώτα).'))}</div>` : ''}${list.empty ? `<div class="banner">${esc(trs(list.message))}</div>` : `<table><thead><tr><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('Author', 'Συντάκτης'))}</th><th>${esc(T('Date', 'Ημερομηνία'))}</th><th>${esc(T('Version', 'Έκδοση'))}</th><th>${esc(T('Status', 'Κατάσταση'))}</th><th>${esc(T('Latest correction', 'Τελευταία διόρθωση'))}</th><th>ID</th><th></th></tr></thead><tbody>
        ${list.reports.map(r => `<tr><td>${r.player_name != null ? esc(r.player_name) : esc(r.player_id)}</td><td>${esc(PY.userName(r.author))}</td><td>${when(r.created_at)}</td><td>${esc(r.version)}</td><td>${statusPill(r)}</td><td>${latestCorrection(r)}</td><td class="sub">${esc(r.id)}</td><td><button class="btn ghost" type="button" data-sel="${esc(r.id)}">${esc(T('Open', 'Άνοιγμα'))}</button></td></tr>`).join('')}</tbody></table>`}</div>
      <div class="card" id="sr-detail" style="${ui.sel ? '' : 'display:none'}"><h3>${esc(T('Report detail: retrieve and correct', 'Λεπτομέρειες αναφοράς: ανάκτηση και διόρθωση'))} <span class="sub" id="sr-sel">${esc(ui.sel || '')}</span></h3>
        ${summary(sel)}
        <div class="rt-ctl"><label>${esc(T('Recipient', 'Παραλήπτης'))} <input id="sr-rec" maxlength="120" value="${esc(ui.recipient)}" placeholder="${esc(T('who receives this copy', 'ποιος λαμβάνει αυτό το αντίγραφο'))}"></label>
          <button class="btn" id="sr-get" type="button">${esc(T('Retrieve (rechecks rights)', 'Ανάκτηση (επανελέγχει δικαιώματα)'))}</button></div>
        <div class="rt-ctl"><label>${esc(T('Correction reason', 'Αιτιολογία διόρθωσης'))} <input id="sr-why" maxlength="1000" style="width:320px"></label><button class="btn ghost" id="sr-cor" type="button">${esc(T('Issue correction to this recipient', 'Έκδοση διόρθωσης σε αυτόν τον παραλήπτη'))}</button></div>
        <div id="sr-out">${outView(ui.out)}</div>${verification(sel)}</div>
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${notes}</ul></div></div>`);
    const show = (o) => { ui.out = o; $('#sr-out').innerHTML = outView(o); bindLinks(); };
    const rec = () => { ui.recipient = $('#sr-rec').value; return ui.recipient.trim(); };
    const errOf = (e) => ({ error: e.message, reasons: (e.data && e.data.reasons) || [] });
    const select = (id) => { ui.sel = id; ui.out = null; ui.ver = null; ui.vopen = false; PY.render(); };
    const bindLinks = () => { document.querySelectorAll('[data-open]').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); select(a.dataset.open); }; }); };
    document.querySelectorAll('[data-sel]').forEach(b => { b.onclick = () => select(b.dataset.sel); });
    bindLinks();
    $('#sr-new').onclick = async () => { try { msg($('#sr-err'), null); const r = await api('/signedreports', { player_id: $('#sr-p').value }); select(r.id); } catch (e) { msg($('#sr-err'), e); } };
    if (ui.sel) {
      const vd = $('#sr-vd'); if (vd) vd.addEventListener('toggle', () => { ui.vopen = vd.open; });
      $('#sr-get').onclick = async () => { const r = rec(); if (!r) return show({ error: T('Enter a recipient first.', 'Εισάγετε πρώτα παραλήπτη.') }); try { show(await api(`/signedreports/${encodeURIComponent(ui.sel)}?recipient=${encodeURIComponent(r)}`)); } catch (e) { show(errOf(e)); } };
      $('#sr-ver').onclick = async () => { ui.vopen = true; try { ui.ver = await api(`/signedreports/${encodeURIComponent(ui.sel)}/verify`); } catch (e) { ui.ver = { tamper: true, content_hash_ok: false, chain_hash_ok: false, link_ok: false, signature: { mode: '', note: e.message }, reasons: [] }; } $('#sr-vout').innerHTML = verifyView(ui.ver); };
      $('#sr-cor').onclick = async () => { const r = rec(); if (!r) return show({ error: T('Enter a recipient first.', 'Εισάγετε πρώτα παραλήπτη.') }); try { const c = await api(`/signedreports/${encodeURIComponent(ui.sel)}/correct`, { recipient: r, reason: $('#sr-why').value }); select(c.id); } catch (e) { show(errOf(e)); } };
    }
  });
})();
