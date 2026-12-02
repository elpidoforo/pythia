// Signed Reports (module 86, feature F31). Frozen dated player reports in a hash chain; export rights rechecked at retrieval; one correction per recipient.
// A hash-chained database record, not a cryptographic signature. EN and GR strings come from T(en, el); there is no el.json in this app, so Greek lives here.
(function () {
  const { $, esc, api, msg, syn } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { sel: null, recipient: '', out: null };
  const short = (h) => (h ? esc(String(h).slice(0, 12)) + '…' : '');
  const val = (v) => (v == null ? `<span class="sub">${esc(T('unknown', 'άγνωστο'))}</span>` : esc(v));
  const when = (t) => esc(String(t || '').replace('T', ' ').slice(0, 16));
  function statusPill(r) {
    if (r.kind === 'correction') return `<span class="pill p-teal">${esc(T('Correction of', 'Διόρθωση του'))} ${esc(r.supersedes)}</span>`;
    return r.superseded ? `<span class="pill p-gold">${esc(T('Superseded by', 'Αντικαταστάθηκε από'))} ${r.superseded_by.map(c => esc(c.id)).join(', ')}</span>` : `<span class="pill p-violet">${esc(T('Current', 'Τρέχουσα'))}</span>`;
  }
  function bodyView(b) {
    return `<div class="sub">${esc(b.player.name)} · ${esc(b.player.position)} · ${val(b.player.club)}</div>
    <table style="margin-top:8px"><thead><tr><th>${esc(T('Season', 'Σεζόν'))}</th><th>${esc(T('Club', 'Σύλλογος'))}</th><th>${esc(T('Minutes', 'Λεπτά'))}</th>${b.metric_labels.map(m => `<th>${esc(m.label)}</th>`).join('')}<th>${esc(T('Evidence', 'Τεκμήριο'))}</th></tr></thead><tbody>
    ${b.seasons.map(s => `<tr><td>${esc(s.season)}</td><td>${val(s.club)}</td><td>${val(s.minutes)}</td>${b.metric_labels.map(m => `<td>${val(s.metrics[m.key])}</td>`).join('')}<td class="sub">${esc(s.evidence_label)}</td></tr>`).join('')}</tbody></table>
    ${b.correction ? `<div class="banner" style="margin-top:8px">${esc(T('Correction for', 'Διόρθωση για'))} ${esc(b.correction.recipient)}: ${esc(b.correction.reason)}</div>` : ''}`;
  }
  function outView(o) {
    if (!o) return '';
    if (o.error) return `<div class="err">${esc(o.error)}${(o.reasons || []).map(x => `<div>${esc(x)}</div>`).join('')}</div>`;
    if (o.verify) { const v = o.verify; return `<div class="${v.tamper ? 'err' : 'banner'}"><b>${esc(v.tamper ? T('Tamper detected', 'Εντοπίστηκε παραποίηση') : T('No tamper found', 'Δεν βρέθηκε παραποίηση'))}</b> · ${esc(T('content hash', 'κατακερματισμός περιεχομένου'))}: ${v.content_hash_ok ? 'ok' : 'FAIL'} · ${esc(T('chain hash', 'κατακερματισμός αλυσίδας'))}: ${v.chain_hash_ok ? 'ok' : 'FAIL'} · ${esc(T('link to previous', 'σύνδεση με προηγούμενη'))}: ${v.link_ok ? 'ok' : 'FAIL'}<div class="sub">${esc(v.signature.mode)}: ${esc(v.signature.note)}</div>${v.reasons.map(x => `<div>${esc(x)}</div>`).join('')}</div>`; }
    const r = o.report;
    return `<div class="banner">${esc(T('Export rights rechecked just now: allowed.', 'Τα δικαιώματα εξαγωγής ελέγχθηκαν τώρα: επιτρέπεται.'))} ${esc(T('Retrieval recorded for', 'Η ανάκτηση καταγράφηκε για'))} <b>${esc(o.retrieval.recipient)}</b>.</div>
      ${o.status.superseded ? `<div class="banner" style="margin-top:6px">${esc(T('Superseded: a correction exists.', 'Έχει αντικατασταθεί: υπάρχει διόρθωση.'))} ${o.status.superseded_by.map(c => `<a href="#/signedreports" data-open="${esc(c.id)}">${esc(c.id)}</a> (${esc(c.recipient)})`).join(', ')}</div>` : ''}
      <div class="sub" style="margin:6px 0">${esc(r.id)} · v${r.version} · ${esc(PY.userName(r.author))} · ${when(r.created_at)} · SHA-256 ${short(r.content_hash)} · ${esc(r.signature_mode)}</div>${bodyView(o.body)}`;
  }
  PY.register('signedreports', 'Signed Reports', 64, 'Prove', async () => {
    const [list, pl] = await Promise.all([api('/signedreports'), api('/signedreports/players').catch(() => ({ players: [], message: T('Your role cannot view player details.', 'Ο ρόλος σας δεν μπορεί να δει στοιχεία παικτών.') }))]);
    const notes = list.not_shown.map(n => `<li>${esc(n)}</li>`).join('');
    const signLabel = list.signing === 'hmac-sha256' ? T('HMAC-signed (server key set)', 'Υπογραφή HMAC (ορισμένο κλειδί διακομιστή)') : T('Hash only, unsigned', 'Μόνο κατακερματισμός, χωρίς υπογραφή');
    PY.shell('signedreports', `${PY.head(T('Signed Reports', 'Υπογεγραμμένες Αναφορές'), T('Frozen, dated player reports with a hash chain, rights rechecked at retrieval, and one correction per recipient', 'Παγωμένες αναφορές παικτών με αλυσίδα κατακερματισμού, επανέλεγχο δικαιωμάτων κατά την ανάκτηση και μία διόρθωση ανά παραλήπτη'))}
    <div class="rt-wrap"><div class="row" style="gap:8px">${list.is_synthetic ? syn : `<span class="pill">${esc(T('Real tenant', 'Πραγματικός χώρος'))}</span>`}<span class="pill p-gold">${esc(signLabel)}</span><span class="pill">${esc(T('hash-chained record, not a cryptographic signature', 'εγγραφή με αλυσίδα κατακερματισμού, όχι κρυπτογραφική υπογραφή'))}</span></div>
      <div class="card"><h3>${esc(T('New report', 'Νέα αναφορά'))}</h3><div class="rt-ctl"><label>${esc(T('Player', 'Παίκτης'))} <select id="sr-p">${pl.players.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.position)})</option>`).join('')}</select></label>
        <button class="btn" id="sr-new" type="button" ${pl.players.length ? '' : 'disabled'}>${esc(T('Freeze report', 'Δημιουργία αναφοράς'))}</button></div>${pl.players.length ? '' : `<div class="sub">${esc(pl.message || '')}</div>`}<div id="sr-err"></div></div>
      <div class="card"><h3>${esc(T('Reports', 'Αναφορές'))}</h3>${list.truncated ? `<div class="banner">${esc(T('Showing ' + list.reports.length + ' of ' + list.total + ' reports (newest first).', 'Εμφανίζονται ' + list.reports.length + ' από ' + list.total + ' αναφορές (οι νεότερες πρώτα).'))}</div>` : ''}${list.empty ? `<div class="banner">${esc(list.message)}</div>` : `<table><thead><tr><th>ID</th><th>${esc(T('Player', 'Παίκτης'))}</th><th>v</th><th>${esc(T('Created', 'Δημιουργήθηκε'))}</th><th>${esc(T('Author', 'Συντάκτης'))}</th><th>SHA-256</th><th>${esc(T('Status', 'Κατάσταση'))}</th><th></th></tr></thead><tbody>
        ${list.reports.map(r => `<tr><td>${esc(r.id)}</td><td>${r.player_name != null ? esc(r.player_name) : esc(r.player_id)}</td><td>${r.version}</td><td>${when(r.created_at)}</td><td>${esc(PY.userName(r.author))}</td><td class="sub" title="${esc(r.content_hash)}">${short(r.content_hash)}</td><td>${statusPill(r)}</td><td><button class="btn ghost" type="button" data-sel="${esc(r.id)}">${esc(T('Open', 'Άνοιγμα'))}</button></td></tr>`).join('')}</tbody></table>`}</div>
      <div class="card" id="sr-detail" style="${ui.sel ? '' : 'display:none'}"><h3>${esc(T('Retrieve, verify, correct', 'Ανάκτηση, επαλήθευση, διόρθωση'))} <span class="sub" id="sr-sel">${esc(ui.sel || '')}</span></h3>
        <div class="rt-ctl"><label>${esc(T('Recipient', 'Παραλήπτης'))} <input id="sr-rec" maxlength="120" value="${esc(ui.recipient)}" placeholder="${esc(T('who receives this copy', 'ποιος λαμβάνει αυτό το αντίγραφο'))}"></label>
          <button class="btn" id="sr-get" type="button">${esc(T('Retrieve (rechecks rights)', 'Ανάκτηση (επανελέγχει δικαιώματα)'))}</button><button class="btn ghost" id="sr-ver" type="button">${esc(T('Verify hash', 'Επαλήθευση κατακερματισμού'))}</button></div>
        <div class="rt-ctl"><label>${esc(T('Correction reason', 'Αιτιολογία διόρθωσης'))} <input id="sr-why" maxlength="1000" style="width:320px"></label><button class="btn ghost" id="sr-cor" type="button">${esc(T('Issue correction to this recipient', 'Έκδοση διόρθωσης σε αυτόν τον παραλήπτη'))}</button></div>
        <div id="sr-out">${outView(ui.out)}</div></div>
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${notes}</ul></div></div>`);
    const show = (o) => { ui.out = o; $('#sr-out').innerHTML = outView(o); };
    const rec = () => { ui.recipient = $('#sr-rec').value; return ui.recipient.trim(); };
    const errOf = (e) => ({ error: e.message, reasons: (e.data && e.data.reasons) || [] });
    const select = (id) => { ui.sel = id; ui.out = null; PY.render(); };
    document.querySelectorAll('[data-sel]').forEach(b => { b.onclick = () => select(b.dataset.sel); });
    document.querySelectorAll('[data-open]').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); select(a.dataset.open); }; });
    $('#sr-new').onclick = async () => { try { msg($('#sr-err'), null); const r = await api('/signedreports', { player_id: $('#sr-p').value }); ui.sel = r.id; ui.out = null; PY.render(); } catch (e) { msg($('#sr-err'), e); } };
    if (ui.sel) {
      $('#sr-get').onclick = async () => { const r = rec(); if (!r) return show({ error: T('Enter a recipient first.', 'Εισάγετε πρώτα παραλήπτη.') }); try { show(await api(`/signedreports/${encodeURIComponent(ui.sel)}?recipient=${encodeURIComponent(r)}`)); } catch (e) { show(errOf(e)); } };
      $('#sr-ver').onclick = async () => { try { show({ verify: await api(`/signedreports/${encodeURIComponent(ui.sel)}/verify`) }); } catch (e) { show(errOf(e)); } };
      $('#sr-cor').onclick = async () => { const r = rec(); if (!r) return show({ error: T('Enter a recipient first.', 'Εισάγετε πρώτα παραλήπτη.') }); try { const c = await api(`/signedreports/${encodeURIComponent(ui.sel)}/correct`, { recipient: r, reason: $('#sr-why').value }); ui.sel = c.id; ui.out = null; PY.render(); } catch (e) { show(errOf(e)); } };
    }
  });
})();
