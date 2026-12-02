// Claim Reconciler: what an agent, a CV or a club says about a player, checked against the rows already in the workspace.
// Three states, each with a word as well as a colour. No score. Synthetic sample in the demo workspace.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn, dt } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { open: null, rows: 3 };
  const STATUS = { supported: ['Supported', 'Επιβεβαιώνεται', 'p-teal', '[+]'], contradicted: ['Contradicted', 'Αντικρούεται', 'p-red', '[x]'], not_checkable: ['Not checkable', 'Δεν ελέγχεται', 'p-gold', '[?]'] };
  const KIND = { agent_pitch: ['Agent pitch', 'Πρόταση ατζέντη'], trialist_cv: ['Trialist CV', 'Βιογραφικό δοκιμαζόμενου'], club_statement: ['Club statement', 'Δήλωση ομάδας'], other: ['Other source', 'Άλλη πηγή'] };
  const TYPE = { starts: ['Starts', 'Βασικός (αγώνες)'], appearances: ['Appearances', 'Συμμετοχές'], minutes: ['Minutes', 'Λεπτά'], goals: ['Goals', 'Γκολ'], assists: ['Assists', 'Ασίστ'], clean_sheets: ['Clean sheets', 'Παιχνίδια χωρίς γκολ'], club: ['Club played for', 'Ομάδα που έπαιξε'], position: ['Position', 'Θέση'], age: ['Age (on the source date)', 'Ηλικία (κατά την ημερομηνία της πηγής)'], dob: ['Date of birth', 'Ημερομηνία γέννησης'], other: ['Other (free text)', 'Άλλο (ελεύθερο κείμενο)'] };
  const RULE_EL = {
    starts: 'Το πεδίο "starts" της γραμμής σεζόν ίσο με τον ισχυρισμό. Δεν αποθηκεύεται τέτοιο πεδίο σήμερα, άρα δεν ελέγχεται.', appearances: 'Το πεδίο "appearances" της γραμμής σεζόν ίσο με τον ισχυρισμό. Δεν αποθηκεύεται τέτοιο πεδίο σήμερα, άρα δεν ελέγχεται.',
    minutes: 'Τα λεπτά της σεζόν (άθροισμα των γραμμών της σεζόν) πρέπει να ισούνται ακριβώς με τον ισχυρισμό (συν ή πλην 0). Απαιτείται σεζόν.', goals: 'Το πεδίο "goals" της γραμμής σεζόν ίσο με τον ισχυρισμό. Δεν αποθηκεύεται ανά σεζόν σήμερα, άρα δεν ελέγχεται.',
    assists: 'Το πεδίο "assists" ίσο με τον ισχυρισμό. Δεν αποθηκεύεται σήμερα, άρα δεν ελέγχεται.', clean_sheets: 'Το πεδίο "clean_sheets" ίσο με τον ισχυρισμό. Δεν αποθηκεύεται σήμερα, άρα δεν ελέγχεται.',
    club: 'Με σεζόν: υπάρχει γραμμή για τη σεζόν στη συγκεκριμένη ομάδα (αγνοούνται κεφαλαία και κενά). Γραμμές της σεζόν μόνο σε άλλες ομάδες: αντικρούεται. Χωρίς σεζόν: επιβεβαιώνεται αν κάποια γραμμή είναι στην ομάδα, αλλιώς δεν ελέγχεται, επειδή οι γραμμές μπορεί να μην καλύπτουν κάθε ομάδα.',
    position: 'Ίση με τον αποθηκευμένο κωδικό θέσης του παίκτη (αγνοούνται κεφαλαία). Χρησιμοποιήστε τους αποθηκευμένους κωδικούς, π.χ. CB.', age: 'Ηλικία σε ολοκληρωμένα έτη κατά την ημερομηνία της πηγής (από την αποθηκευμένη ημερομηνία γέννησης), ίση με τον ισχυρισμό.',
    dob: 'Ημερομηνία γέννησης ίση με την αποθηκευμένη (ΕΕΕΕ-ΜΜ-ΗΗ).', other: 'Ελεύθερο κείμενο όπως "μεγάλος ηγέτης" δεν έχει πεδίο δεδομένων. Αποθηκεύεται ως μη ελέγξιμο.' };
  const REASON_EL = { no_data_field: 'Δεν αποθηκεύεται πεδίο δεδομένων για αυτόν τον τύπο ισχυρισμού. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.', season_required: 'Χρειάζεται σεζόν για να ελεγχθεί αυτός ο τύπος. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.', no_row: 'Δεν υπάρχει αποθηκευμένη γραμμή για τον παίκτη και τη σεζόν. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.',
    value_unknown: 'Η αποθηκευμένη τιμή είναι άγνωστη (null). Το άγνωστο δεν είναι μηδέν ούτε ασυμφωνία. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.', club_not_in_rows: 'Η ομάδα δεν βρίσκεται στις αποθηκευμένες γραμμές σεζόν, που μπορεί να μην καλύπτουν κάθε ομάδα. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.',
    no_player_record: 'Δεν υπάρχει εγγραφή παίκτη για αυτή την πηγή. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.', invalid_claim: 'Ο ισχυρισμός δεν μπόρεσε να διαβαστεί. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.', club_name_unrecognised: 'Χωρίς αντιστοίχιση: το όνομα της ομάδας δεν αναγνωρίζεται, πιθανή διαφορά στην ορθογραφία. Δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.', value_mismatch: 'Υπάρχει αποθηκευμένη τιμή και διαφέρει από τον ισχυρισμό.' };
  // Greek for the server's 'what this does not show' list, keyed by the exact English string (not by position), so reordering or adding items cannot mismatch.
  // Machine draft: a native Greek-speaking scout must review it in context before it is called reviewed. Unknown English text falls back to English (and fails test/greek.test.js).
  const NOT_SHOWN_EL = {
    'Not checkable is not a finding that the claim is false. It means the workspace has no row or field to compare with.': 'Το "δεν ελέγχεται" δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής. Σημαίνει ότι ο χώρος εργασίας δεν έχει γραμμή ή πεδίο για σύγκριση.',
    'Unknown stored values are never treated as zero and never as a mismatch.': 'Οι άγνωστες αποθηκευμένες τιμές δεν αντιμετωπίζονται ποτέ ως μηδέν ούτε ως ασυμφωνία.',
    'No trust score is given. With fewer than 3 checkable claims the tool says the source cannot be judged.': 'Δεν δίνεται βαθμός εμπιστοσύνης. Με λιγότερους από 3 ελέγξιμους ισχυρισμούς το εργαλείο λέει ότι η πηγή δεν μπορεί να κριθεί.',
    'Starts, appearances, goals, assists and clean sheets are not stored per season in this workspace today, so those claims are not checkable.': 'Οι συμμετοχές, οι βασικές συμμετοχές, τα γκολ, οι ασίστ και τα παιχνίδια χωρίς γκολ δεν αποθηκεύονται ανά σεζόν σε αυτόν τον χώρο εργασίας σήμερα, άρα αυτοί οι ισχυρισμοί δεν ελέγχονται.',
    'A contradicted claim shows both values. It can still be the stored row that is wrong; check the source of the row before concluding.': 'Ένας ισχυρισμός που αντικρούεται δείχνει και τις δύο τιμές. Μπορεί να είναι λάθος η αποθηκευμένη γραμμή· ελέγξτε την πηγή της γραμμής πριν καταλήξετε.',
    'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director).': 'Παίκτης που έχει επισημανθεί ως ανήλικος εμφανίζεται μόνο με αρχικά, εκτός αν ο ρόλος σας μπορεί να βλέπει ανηλίκους (αθλητικός διευθυντής).',
    'Saved sources and checks cannot be edited or deleted. A re-check adds a new check beside the earlier ones.': 'Οι αποθηκευμένες πηγές και έλεγχοι δεν μπορούν να τροποποιηθούν ή να διαγραφούν. Ο επανέλεγχος προσθέτει νέο έλεγχο δίπλα στους προηγούμενους.',
    'Date of birth and age claims about a minor cannot be entered or checked by a role that may not view minors. A role that cannot view players sees no source name and no free-text values, only the statuses.': 'Οι ισχυρισμοί ημερομηνίας γέννησης και ηλικίας για ανήλικο δεν μπορούν να καταχωριστούν ή να ελεγχθούν από ρόλους που δεν βλέπουν ανηλίκους. Όποιος δεν βλέπει τους παίκτες δεν βλέπει ούτε το όνομα της πηγής ούτε ελεύθερα κείμενα, ενώ οι καταστάσεις παραμένουν ορατές.',
    'A club name that matches no known club of this workspace is not checkable (possible spelling difference); it is never counted as a contradiction.': 'Όνομα ομάδας που δεν ταιριάζει με καμία γνωστή ομάδα του χώρου εργασίας δεν ελέγχεται (πιθανή διαφορά ορθογραφίας) και δεν αντικρούεται ποτέ.'};
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() !== 'el') return x; return NOT_SHOWN_EL[x] || x; };
  trs.codes = REASON_EL; PY.greek = PY.greek || {}; PY.greek.claimrec = trs; // reasons arrive with a stable reason_code; the test checks every code has Greek
  const L = (m, k) => { const e = m[k]; return e ? T(e[0], e[1]) : k; };
  const pill = (k) => { const e = STATUS[k]; return e ? `<span class="pill ${e[2]}">${esc(e[3])} ${esc(T(e[0], e[1]))}</span>` : esc(k); };
  const reasonText = (r) => (r.reason_code && REASON_EL[r.reason_code] ? T(r.reason || '', REASON_EL[r.reason_code]) : '');
  const cv = (c) => (c.value_withheld ? `<span class="rt-unk">${esc(T('withheld for your role', 'αποκρύπτεται για τον ρόλο σας'))}</span>` : esc(c.value));
  const rv = (r) => (r.row_value_withheld ? `<span class="rt-unk">${esc(T('withheld for your role', 'αποκρύπτεται για τον ρόλο σας'))}</span>` : r.row_value == null ? `<span class="rt-unk">${esc(T('none', 'καμία'))}</span>` : esc(r.row_value));
  const srcName = (s) => (s.source_name_withheld ? esc(T('Source name withheld', 'Το όνομα της πηγής αποκρύπτεται')) : esc(s.source_name));
  const who = (p) => esc(p.name || (p.name_hidden ? T('name hidden for your role', 'όνομα κρυφό για τον ρόλο σας') : p.id));
  function summaryBox(s) {
    const cnt = `<div class="row" style="gap:8px;flex-wrap:wrap"><span class="pill p-teal">${esc(T('Supported', 'Επιβεβαιώνονται'))}: ${s.supported}</span><span class="pill p-red">${esc(T('Contradicted', 'Αντικρούονται'))}: ${s.contradicted}</span><span class="pill p-gold">${esc(T('Not checkable', 'Δεν ελέγχονται'))}: ${s.not_checkable}</span></div>`;
    const note = s.judged ? T('Counts only. No score is given: look at each contradicted claim yourself.', 'Μόνο μετρήσεις. Δεν δίνεται βαθμός: δείτε μόνοι σας κάθε ισχυρισμό που αντικρούεται.') : T('Too few checkable claims to judge the source.', 'Πολύ λίγοι ελέγξιμοι ισχυρισμοί για να κριθεί η πηγή.');
    return `${cnt}<div class="${s.judged ? 'sub' : 'banner'}" style="margin-top:6px">${esc(note)} <span class="sub">(${esc(T(`${s.checkable} checkable; at least ${s.min_checkable} are needed to judge a source`, `${s.checkable} ελέγξιμοι· χρειάζονται τουλάχιστον ${s.min_checkable} για να κριθεί μια πηγή`))})</span></div>
      <div class="sub">${esc(T('Not checkable is not a finding that the claim is false.', 'Το "δεν ελέγχεται" δεν σημαίνει ότι ο ισχυρισμός είναι ψευδής.'))}</div>`;
  }
  function claimTable(src, check) {
    return `<table style="margin-top:6px"><thead><tr><th>${esc(T('Claim', 'Ισχυρισμός'))}</th><th>${esc(T('Season', 'Σεζόν'))}</th><th>${esc(T('Source says', 'Η πηγή λέει'))}</th><th>${esc(T('Our rows say', 'Οι γραμμές μας λένε'))}</th><th>${esc(T('Result', 'Αποτέλεσμα'))}</th></tr></thead><tbody>
    ${src.claims.map((c, i) => { const r = check.results[i] || {}; return `<tr><td>${esc(L(TYPE, c.type))}</td><td>${esc(c.season || '-')}</td><td class="rt-num">${cv(c)}</td><td class="rt-num">${rv(r)}${r.row_ref ? `<div class="sub">${esc(r.row_ref)}</div>` : ''}</td><td>${pill(r.status)}<div class="sub">${esc(reasonText(r))}</div></td></tr>`; }).join('')}</tbody></table>`;
  }
  function history(src) {
    return `<div class="card" style="margin-top:8px"><h3>${esc(T('Check history', 'Ιστορικό ελέγχων'))} <span class="sub">${esc(T('earlier checks are kept and never changed', 'οι προηγούμενοι έλεγχοι διατηρούνται και δεν αλλάζουν'))}</span></h3>
      <table><thead><tr><th>#</th><th>${esc(T('When', 'Πότε'))}</th><th>${esc(T('By', 'Από'))}</th><th>${esc(T('Counts', 'Μετρήσεις'))}</th><th>${esc(T('Changed since the check before', 'Αλλαγές από τον προηγούμενο έλεγχο'))}</th></tr></thead><tbody>
      ${src.checks.map(k => `<tr><td>${k.seq}</td><td>${esc(dt(k.checked_at))}<div class="sub">${esc(k.trigger === 'recheck' ? T('re-check', 'επανέλεγχος') : k.trigger === 'seed' ? T('sample', 'δείγμα') : T('first check', 'πρώτος έλεγχος'))}</div></td><td>${esc(k.checked_by === 'system' ? T('system', 'σύστημα') : PY.userName(k.checked_by))}</td>
      <td class="sub">${esc(T('supported', 'επιβεβαιώνονται'))} ${k.summary.supported} · ${esc(T('contradicted', 'αντικρούονται'))} ${k.summary.contradicted} · ${esc(T('not checkable', 'δεν ελέγχονται'))} ${k.summary.not_checkable}</td>
      <td class="sub">${k.changes && k.changes.length ? k.changes.map(c => { const i = src.claims.findIndex(x => x.id === c.claim_id); return esc(L(TYPE, src.claims[i].type) + (src.claims[i].season ? ' ' + src.claims[i].season : '') + ': ') + esc(L(STATUS, c.from)) + ' &rarr; ' + esc(L(STATUS, c.to)); }).join('<br>') : esc('-')}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function detail(s, canWrite) {
    const k = s.checks[0];
    return `<div class="card"><h3>${srcName(s)} ${s.is_synthetic ? syn : ''}</h3>
      <div class="sub">${esc(L(KIND, s.source_kind))} · ${esc(T('dated', 'με ημερομηνία'))} ${esc(s.source_date)} · ${esc(T('about', 'για τον'))} ${who(s.player)}${s.player.position ? ' (' + esc(s.player.position) + ')' : ''} · ${esc(T('entered by', 'καταχωρήθηκε από'))} ${esc(s.created_by === 'system' ? T('system', 'σύστημα') : PY.userName(s.created_by))}</div>
      <div style="margin-top:6px"><b>${esc(T('Latest check', 'Τελευταίος έλεγχος'))}</b> #${k.seq} · ${esc(dt(k.checked_at))}</div><div style="margin-top:6px">${summaryBox(k.summary)}</div>${claimTable(s, k)}
      ${canWrite ? `<div class="row" style="margin-top:8px"><button class="btn" id="cr-re">${esc(T('Re-check against current rows', 'Επανέλεγχος με τις τρέχουσες γραμμές'))}</button><span class="sub">${esc(T('Adds a new check; the earlier ones stay.', 'Προσθέτει νέο έλεγχο· οι προηγούμενοι παραμένουν.'))}</span></div><div id="cr-e2"></div>` : ''}</div>${history(s)}`;
  }
  function claimRow(o, i) {
    return `<div class="rt-ctl cr-row" data-i="${i}"><label>${esc(T('Claim type', 'Τύπος ισχυρισμού'))} <select class="cr-t">${o.claim_types.map(t => `<option value="${esc(t.type)}">${esc(L(TYPE, t.type))}${t.checkable === false ? ' ' + esc(T('(not checkable today)', '(δεν ελέγχεται σήμερα)')) : ''}</option>`).join('')}</select></label>
      <label>${esc(T('Value', 'Τιμή'))} <input class="cr-v" maxlength="300"></label><label>${esc(T('Season (e.g. 2025/26)', 'Σεζόν (π.χ. 2025/26)'))} <input class="cr-s" maxlength="20"></label></div>`;
  }
  function form(o) {
    if (!o.can_write) return '';
    const today = new Date().toISOString().slice(0, 10);
    return `<div class="card"><h3>${esc(T('Enter a source and its claims', 'Καταχώριση πηγής και ισχυρισμών'))}</h3>
      <div class="sub">${esc(T('Saved sources cannot be edited. Use "other" only for statements that have no data field, such as "great leader".', 'Οι αποθηκευμένες πηγές δεν τροποποιούνται. Χρησιμοποιήστε το "άλλο" μόνο για δηλώσεις χωρίς πεδίο δεδομένων, όπως "μεγάλος ηγέτης".'))}</div>
      <div class="rt-ctl"><label>${esc(T('Player', 'Παίκτης'))} <select id="cr-p">${o.players.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.position)})</option>`).join('')}</select></label>
      <label>${esc(T('Source type', 'Είδος πηγής'))} <select id="cr-k">${o.source_kinds.map(k => `<option value="${esc(k)}">${esc(L(KIND, k))}</option>`).join('')}</select></label>
      <label>${esc(T('Source name', 'Όνομα πηγής'))} <input id="cr-n" maxlength="120"></label><label>${esc(T('Source date', 'Ημερομηνία πηγής'))} <input id="cr-d" type="date" value="${today}"></label></div>
      <div id="cr-rows">${Array.from({ length: ui.rows }, (_, i) => claimRow(o, i)).join('')}</div>
      <div class="row" style="margin-top:6px;gap:8px"><button class="btn" id="cr-add" type="button">${esc(T('Add a claim row', 'Προσθήκη γραμμής ισχυρισμού'))}</button><button class="btn" id="cr-save">${esc(T('Save and check', 'Αποθήκευση και έλεγχος'))}</button></div><div id="cr-e1"></div></div>`;
  }
  PY.register('claimrec', 'Claim Reconciler', 67, 'Prove', async () => {
    const o = await api('/claimrec'), cur = o.sources.find(s => s.id === ui.open) || o.sources[0] || null, full = cur ? await api('/claimrec/' + encodeURIComponent(cur.id)) : null;
    const rules = o.claim_types.map(t => `<tr><td>${esc(L(TYPE, t.type))}${t.checkable === false ? `<div class="sub">${esc(T('(not checkable today)', '(δεν ελέγχεται σήμερα)'))}</div>` : ''}</td><td>${esc(T(t.rule, RULE_EL[t.type] || t.rule))}</td></tr>`).join('');
    PY.shell('claimrec', `${PY.head(T('Claim Reconciler', 'Έλεγχος Ισχυρισμών'), T('What an agent, a CV or a club says about a player, checked against the rows already in the workspace. Each claim is supported, contradicted or not checkable.', 'Όσα λέει ένας ατζέντης, ένα βιογραφικό ή μια ομάδα για έναν παίκτη, ελεγμένα με τις γραμμές που υπάρχουν ήδη στον χώρο εργασίας. Κάθε ισχυρισμός επιβεβαιώνεται, αντικρούεται ή δεν ελέγχεται.'))}
    <div class="rt-wrap">${o.is_synthetic ? `<div class="row" style="gap:8px">${syn}</div><div class="banner">${esc(T('Synthetic sample: invented sources, claims and players, not real people.', 'Συνθετικό δείγμα: επινοημένες πηγές, ισχυρισμοί και παίκτες, όχι πραγματικά πρόσωπα.'))}</div>` : ''}
      ${o.empty ? `<div class="banner">${esc(T('No sources have been recorded in this workspace. Nothing is invented to fill the gap.', 'Δεν έχουν καταγραφεί πηγές σε αυτόν τον χώρο εργασίας. Δεν επινοείται τίποτα για να καλυφθεί το κενό.'))}</div>` : `
      <div class="card"><h3>${esc(T('Sources', 'Πηγές'))} <span class="pill">${o.total}</span></h3>
      ${o.truncated ? `<div class="banner">${esc(T(`Showing ${o.sources.length} of ${o.total} sources (newest first).`, `Εμφανίζονται ${o.sources.length} από ${o.total} πηγές (οι νεότερες πρώτα).`))}</div>` : ''}
      <table><thead><tr><th>${esc(T('Source', 'Πηγή'))}</th><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('Date', 'Ημερομηνία'))}</th><th>${esc(T('Latest check', 'Τελευταίος έλεγχος'))}</th></tr></thead><tbody>
      ${o.sources.map(s => { const m = s.latest.summary; return `<tr class="cr-src" data-id="${esc(s.id)}" style="cursor:pointer;${cur && s.id === cur.id ? 'background:rgba(52,211,181,.1)' : ''}"><td>${srcName(s)}<div class="sub">${esc(L(KIND, s.source_kind))}</div></td><td>${who(s.player)}</td><td>${esc(s.source_date)}</td>
        <td class="sub">${esc(T('supported', 'επιβεβαιώνονται'))} ${m.supported} · ${esc(T('contradicted', 'αντικρούονται'))} ${m.contradicted} · ${esc(T('not checkable', 'δεν ελέγχονται'))} ${m.not_checkable}${m.judged ? '' : `<div>${esc(T('Too few checkable claims to judge the source.', 'Πολύ λίγοι ελέγξιμοι ισχυρισμοί για να κριθεί η πηγή.'))}</div>`}</td></tr>`; }).join('')}</tbody></table></div>`}
      ${full ? detail(full, o.can_write) : ''}${form(o)}
      <div class="card"><h3>${esc(T('How each claim is checked', 'Πώς ελέγχεται κάθε ισχυρισμός'))}</h3><table><thead><tr><th>${esc(T('Claim type', 'Τύπος ισχυρισμού'))}</th><th>${esc(T('Rule', 'Κανόνας'))}</th></tr></thead><tbody>${rules}</tbody></table></div>
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${o.not_shown.map(x => `<li>${esc(trs(x))}</li>`).join('')}</ul></div></div>`);
    document.querySelectorAll('.cr-src').forEach(r => { r.onclick = () => { ui.open = r.dataset.id; PY.render(); }; });
    if ($('#cr-add')) $('#cr-add').onclick = () => { ui.rows = Math.min(30, ui.rows + 1); const d = document.createElement('div'); d.innerHTML = claimRow(o, ui.rows - 1); $('#cr-rows').appendChild(d.firstElementChild); };
    if ($('#cr-save')) $('#cr-save').onclick = async () => {
      const claims = [...document.querySelectorAll('.cr-row')].map(r => ({ type: r.querySelector('.cr-t').value, value: r.querySelector('.cr-v').value, season: r.querySelector('.cr-s').value })).filter(c => String(c.value).trim() !== '');
      try { const s = await api('/claimrec', { player_id: $('#cr-p').value, source_kind: $('#cr-k').value, source_name: $('#cr-n').value, source_date: $('#cr-d').value, claims }); ui.open = s.id; PY.render(); } catch (e) { msg($('#cr-e1'), e); }
    };
    if ($('#cr-re')) $('#cr-re').onclick = async () => { try { await api('/claimrec/' + encodeURIComponent(cur.id) + '/recheck', {}); PY.render(); } catch (e) { msg($('#cr-e2'), e); } };
  });
})();
