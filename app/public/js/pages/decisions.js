// Funnel & Decisions (replaces the built-in page). The funnel shows the latest club decision, its date and reason next to the current stage;
// the decision log is append-only: a recommendation carries one reason and one evidence reference, and a reopening of a rejected player is
// its own dated entry with an owner and a reason. Labels are written as T(en, el) and follow the language switch.
(function () {
  const { $, esc, api, msg, dt, syn } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const STAGE = (s) => ({ long_list: T('long list', 'μακρά λίστα'), shortlist: T('shortlist', 'σύντομη λίστα'), approached: T('approached', 'επαφή'), negotiating: T('negotiating', 'διαπραγμάτευση'), signed: T('signed', 'υπογραφή'), rejected: T('rejected', 'απορρίφθηκε') }[s] || s);
  const STATE = (s) => ({ shown: T('shown', 'παρουσιάστηκε'), recommended: T('recommended', 'προτάθηκε'), approached: T('approached', 'επαφή'), signed: T('signed', 'υπογραφή'), rejected: T('rejected', 'απορρίφθηκε'), reopened: T('reopened', 'άνοιξε ξανά') }[s] || s);
  const ROLE = (r) => ({ sporting_director: T('Sporting Director', 'Αθλητικός Διευθυντής'), analyst: T('Analyst', 'Αναλυτής'), scout: T('Scout', 'Σκάουτ'), head_coach: T('Head Coach', 'Προπονητής'), admin: T('Admin', 'Διαχειριστής') }[r] || null);
  const KIND = (k) => ({ player: T('Player', 'Παίκτης'), clip: T('Clip', 'Κλιπ'), source: T('Source', 'Πηγή'), upload: T('Upload', 'Ανέβασμα') }[k] || k);
  // Staff name: the app's own user list first (language aware), then the workspace name, then the role label, never the raw id when something better exists.
  const who = (id, name, role) => { if (id == null || id === '') return T('unknown', 'άγνωστος'); const n = PY.userName(id); return esc(n && n !== id ? n : (name || ROLE(role) || id)); };
  // Shared eligibility rule (lib/eligibility.js): a stage of shortlist is not the same as an active target.
  const ELIG = (e) => { if (!e) return ''; const m = { active_target: [T('active target', 'ενεργός στόχος'), 'p-green'], reopened: [T('reopened, active again', 'άνοιξε ξανά, ενεργός'), 'p-green'], rejected: [T('rejected, not reopened: not an active target', 'απορρίφθηκε, δεν άνοιξε ξανά: όχι ενεργός στόχος'), 'p-red'], unknown: [T('eligibility unknown', 'άγνωστη επιλεξιμότητα'), ''] }[e.state] || [e.state, '']; return `<div><span class="pill ${m[1]}">${esc(m[0])}</span></div>`; };
  const dateOnly = (s) => (s ? esc(PY.dd(s)) : ''); // R3-09: month name, never 12/2/2026 (public/js/fmt.js)
  const unknown = () => `<span class="sub">${esc(T('unknown', 'άγνωστο'))}</span>`;
  const evidenceCell = (e) => { if (!e) return unknown(); const lbl = e.label_withheld ? T('restricted, label withheld', 'περιορισμένο, η ετικέτα αποκρύπτεται') : (e.label || e.ref_id); return `<span class="pill">${esc(KIND(e.kind))}</span> ${esc(lbl)}${e.exists ? '' : ` <span class="pill p-red">${esc(T('not found', 'δεν βρέθηκε'))}</span>`}`; };
  const briefChoice = (briefs) => { const want = PY.state.brief || localStorage.getItem('pythia_brief'); const b = briefs.find(x => x.id === want) || briefs[0]; if (b) PY.state.brief = b.id; return b; };

  function latestCell(r) {
    const d = r.latest_decision;
    if (!d) return `<span class="sub">${esc(T('No club decision logged', 'Καμία απόφαση της ομάδας δεν έχει καταγραφεί'))}</span>`;
    const bits = [`<b>${esc(STATE(d.state))}</b> · ${esc(dateOnly(d.ts))} · ${who(d.actor, d.actor_name, d.actor_role)}`];
    if (d.reason) bits.push(esc(d.reason));
    if (d.state === 'reopened' && d.owner) bits.push(esc(T('owner: ', 'υπεύθυνος: ')) + who(d.owner));
    if (r.reconciliation === 'conflict') bits.push(`<span class="pill p-red">${esc(T('Stage and latest decision disagree; no reopening explains it', 'Το στάδιο και η τελευταία απόφαση διαφωνούν· καμία επαναφορά δεν το εξηγεί'))}</span>`);
    return bits.join('<br>');
  }

  PY.register('decisions', 'Funnel & Decisions', 40, 'Decide', async () => {
    const [briefs, players] = await Promise.all([api('/briefs'), api('/players')]);
    const b = briefChoice(briefs);
    if (!b) return PY.shell('decisions', PY.head(T('Funnel & Decisions', 'Χοάνη & Αποφάσεις')) + `<div class="banner">${esc(T('Create a brief first.', 'Δημιουργήστε πρώτα ένα brief.'))}</div>`);
    const [fn, ds] = await Promise.all([api(`/briefs/${b.id}/funnel`), api(`/briefs/${b.id}/decisions`).catch(() => null)]);
    const canMove = fn.can ? fn.can.move : true, canDecide = fn.can ? fn.can.decide : true;
    const opts = players.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    const picker = briefs.length > 1 ? `<div class="card briefpick"><label>${esc(T('Brief', 'Brief'))} <select id="bsel">${briefs.map(x => `<option value="${esc(x.id)}" ${x.id === b.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></label></div>` : '';
    const conflicts = fn.rows.filter(r => r.reconciliation === 'conflict').length;
    const funnel = `<div class="card"><h3>${esc(T('Funnel', 'Χοάνη'))}</h3><div class="sub">${esc(fn.rows.length)} ${esc(T('players in funnel', 'παίκτες στη χοάνη'))}. ${esc(T('Each row shows the latest club decision beside the current stage.', 'Κάθε γραμμή δείχνει την τελευταία απόφαση της ομάδας δίπλα στο τρέχον στάδιο.'))}</div>
      <div class="row">${fn.stages.map(s => `<div class="card grow kpi"><b>${fn.counts[s]}</b><span>${esc(STAGE(s))}</span></div>`).join('')}</div>
      ${conflicts ? `<div class="banner" style="margin-top:10px">${esc(T(conflicts + ' player(s) have a stage that disagrees with the latest decision. Record a reopening or correct the stage.', conflicts + ' παίκτες έχουν στάδιο που διαφωνεί με την τελευταία απόφαση. Καταγράψτε επαναφορά ή διορθώστε το στάδιο.'))}</div>` : ''}
      ${canMove ? `<div class="form" style="margin-top:12px"><label>${esc(T('Player', 'Παίκτης'))}<select id="mp">${opts}</select></label><label>${esc(T('Stage', 'Στάδιο'))}<select id="ms">${fn.stages.map(s => `<option value="${s}">${esc(STAGE(s))}</option>`).join('')}</select></label><label>${esc(T('Owner (required)', 'Υπεύθυνος (απαιτείται)'))}<input id="mo"></label><button class="btn" id="mb">${esc(T('Move', 'Μετακίνηση'))}</button></div><div id="e1"></div>`
        : `<div class="banner" style="margin-top:12px"><b>${esc(T('Your role cannot move players in the funnel.', 'Ο ρόλος σας δεν μπορεί να μετακινεί παίκτες στη χοάνη.'))}</b></div>`}
      <table><tr><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('Stage', 'Στάδιο'))}</th><th>${esc(T('Owner', 'Υπεύθυνος'))}</th><th>${esc(T('Latest club decision', 'Τελευταία απόφαση ομάδας'))}</th></tr>
      ${fn.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(STAGE(r.stage))}<div class="sub">${dateOnly(r.updated_at)}</div>${ELIG(r.eligibility)}</td><td>${who(r.owner)}</td><td>${fn.can && fn.can.view_decisions === false ? unknown() : latestCell(r)}</td></tr>`).join('')}</table></div>`;
    const log = ds == null ? `<div class="card"><h3>${esc(T('Decision log', 'Αρχείο αποφάσεων'))}</h3><div class="banner">${esc(T('Your role cannot read the decision log.', 'Ο ρόλος σας δεν μπορεί να διαβάσει το αρχείο αποφάσεων.'))}</div></div>` :
      `<div class="card"><h3>${esc(T('Decision log', 'Αρχείο αποφάσεων'))}</h3><div class="sub">${esc(T('Append-only: a later decision never replaces an earlier one. A recommendation needs one reason and one evidence reference; a rejection needs a reason; reopening a rejected player needs an owner and a reason.', 'Μόνο προσθήκη: μια νεότερη απόφαση δεν αντικαθιστά την προηγούμενη. Η πρόταση χρειάζεται έναν λόγο και μία αναφορά τεκμηρίου· η απόρριψη χρειάζεται λόγο· το άνοιγμα ξανά χρειάζεται υπεύθυνο και λόγο.'))}</div>
      ${canDecide ? `<div class="form"><label>${esc(T('Player', 'Παίκτης'))}<select id="dp">${opts}</select></label>
        <label>${esc(T('State', 'Κατάσταση'))}<select id="dst">${['shown', 'recommended', 'approached', 'signed', 'rejected', 'reopened'].map(s => `<option value="${s}">${esc(STATE(s))}</option>`).join('')}</select></label>
        <label>${esc(T('Reason (required to recommend, reject or reopen)', 'Λόγος (απαιτείται για πρόταση, απόρριψη ή άνοιγμα ξανά)'))}<input id="dr"></label>
        <label>${esc(T('Evidence type (required to recommend)', 'Είδος τεκμηρίου (απαιτείται για πρόταση)'))}<select id="dek">${['clip', 'player', 'source', 'upload'].map(k => `<option value="${k}">${esc(KIND(k))}</option>`).join('')}</select></label>
        <label>${esc(T('Evidence reference', 'Αναφορά τεκμηρίου'))}<input id="der" list="dev" placeholder="${esc(T('id of an existing row', 'αναγνωριστικό υπάρχουσας εγγραφής'))}"><datalist id="dev"></datalist></label>
        <label>${esc(T('Unresolved objection (optional)', 'Ανοιχτή αντίρρηση (προαιρετικό)'))}<input id="dob"></label>
        <label>${esc(T('Next review date (optional)', 'Επόμενη ημερομηνία αναθεώρησης (προαιρετικό)'))}<input id="drd" type="date"></label>
        <label>${esc(T('Owner (required to reopen)', 'Υπεύθυνος (απαιτείται για άνοιγμα ξανά)'))}<input id="dow"></label>
        <label>${esc(T('Reopen into stage', 'Άνοιγμα στο στάδιο'))}<select id="dsg">${fn.stages.filter(s => s !== 'rejected').map(s => `<option value="${s}">${esc(STAGE(s))}</option>`).join('')}</select></label>
        <button class="btn" id="db">${esc(T('Log', 'Καταγραφή'))}</button></div><div id="e2"></div>` : `<div class="banner">${esc(T('Your role can read the log but not add decisions.', 'Ο ρόλος σας διαβάζει το αρχείο αλλά δεν προσθέτει αποφάσεις.'))}</div>`}
      <table><tr><th>${esc(T('When', 'Πότε'))}</th><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('State', 'Κατάσταση'))}</th><th>${esc(T('Reason', 'Λόγος'))}</th><th>${esc(T('Evidence', 'Τεκμήριο'))}</th><th>${esc(T('Unresolved objection', 'Ανοιχτή αντίρρηση'))}</th><th>${esc(T('Next review', 'Επόμενη αναθεώρηση'))}</th><th>${esc(T('By', 'Από'))}</th></tr>
      ${ds.map(d => `<tr><td>${esc(dt(d.ts))}</td><td>${esc(d.name)}</td><td>${esc(STATE(d.state))}${d.state === 'reopened' ? `<div class="sub">${esc(T('owner: ', 'υπεύθυνος: '))}${who(d.owner)}</div>` : ''}${d.is_synthetic ? ' ' + syn : ''}</td>
        <td>${d.reason ? esc(d.reason) : `<span class="sub">${esc(d.state === 'recommended' ? T('no reason recorded (earlier entry)', 'δεν καταγράφηκε λόγος (παλαιότερη εγγραφή)') : T('not required', 'δεν απαιτείται'))}</span>`}</td>
        <td>${d.evidence ? evidenceCell(d.evidence) : unknown()}</td><td>${d.objection ? esc(d.objection) : unknown()}</td><td>${d.review_date ? esc(PY.dd(d.review_date)) : unknown()}</td><td>${who(d.actor, d.actor_name, d.actor_role)}</td></tr>`).join('')}</table></div>`;
    PY.shell('decisions', `${PY.head(T('Funnel & Decisions', 'Χοάνη & Αποφάσεις'), esc(b.title))}${picker}${funnel}${log}`);
    const sel = $('#bsel'); if (sel) sel.onchange = () => { PY.state.brief = sel.value; localStorage.setItem('pythia_brief', sel.value); PY.render(); };
    if ($('#mb')) $('#mb').onclick = async () => { try { await api(`/briefs/${b.id}/funnel`, { player_id: $('#mp').value, stage: $('#ms').value, owner: $('#mo').value }); PY.render(); } catch (e) { msg($('#e1'), e); } };
    if ($('#db')) {
      const fill = async () => {
        const k = $('#dek').value, dl = $('#dev'); let items = [];
        try {
          if (k === 'player') items = players.map(p => [p.id, p.name]);
          else if (k === 'clip') items = ((await api(`/players/${$('#dp').value}/clips`)).clips || []).filter(c => c.id).map(c => [c.id, c.clip_ref]);
          else if (k === 'source') items = (await api('/sources')).map(s => [s.id, s.name]);
        } catch { items = []; }
        dl.innerHTML = items.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
      };
      $('#dek').onchange = fill; $('#dp').onchange = fill; fill();
      $('#db').onclick = async () => {
        const s = $('#dst').value, body = { player_id: $('#dp').value, state: s, reason: $('#dr').value, objection: $('#dob').value, review_date: $('#drd').value || null };
        if (s === 'recommended') { body.evidence_kind = $('#dek').value; body.evidence_ref = $('#der').value; }
        if (s === 'reopened') { body.owner = $('#dow').value; body.stage = $('#dsg').value; }
        try { await api(`/briefs/${b.id}/decisions`, body); PY.render(); } catch (e) { msg($('#e2'), e); }
      };
    }
  });
})();
