// Decision Pack: one page for the meeting. Up to three finalists for one locked brief, side by side, from records that already exist.
// No overall score and no ranking, on purpose. The last block (who to watch, why, what would change the call) is typed by a person.
// Print-friendly: use the Print button, or save as PDF from the print dialog.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  if (!document.getElementById('decisionpack-css')) {
    const s = document.createElement('style'); s.id = 'decisionpack-css';
    s.textContent = `.dp-sheet table{width:100%;border-collapse:collapse;table-layout:fixed}.dp-sheet th,.dp-sheet td{vertical-align:top;text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}
.dp-sheet th.dp-row{width:15%;font-weight:600;color:var(--mut);font-size:12px}.dp-sheet td ul{margin:4px 0 0 16px;padding:0}.dp-sheet .dp-name{font:600 15px Montserrat,Inter,sans-serif}.dp-print-head{display:none}
.dp-chip{display:inline-block;border:1px solid var(--line);border-radius:10px;padding:1px 7px;margin:1px 3px 1px 0;font-size:11px}.dp-unk{color:var(--gold)}.dp-pick label{display:flex;gap:8px;align-items:center;margin:4px 0}
.dp-call textarea{width:100%;min-height:70px}.dp-call-entry{border-top:1px solid var(--line);padding:8px 0}
th.dp-cmp{border:2px dashed var(--red)}@media print{html,body{background:#fff!important;color:#111!important}.side,.dp-noprint,.btn,.top .syn,nav,header .tabs{display:none!important}.screen{width:auto;height:auto;display:block;overflow:visible;background:#fff!important}.main{overflow:visible;padding:0}
.card,.rt-note,.banner{background:#fff!important;border:1px solid #999!important;color:#111!important;backdrop-filter:none;box-shadow:none}.sub,.dp-sheet th.dp-row,.mut{color:#333!important}.pill,.syn,.dp-chip{color:#111!important;border-color:#777!important;background:#fff!important}
.dp-unk{color:#111!important;font-style:italic}.dp-cmp{outline:2px dashed #111;background:#eee!important}.dp-print-head{display:block;border-bottom:2px solid #111;margin-bottom:8px;padding-bottom:4px;font-size:12px}.dp-sheet tr{break-inside:avoid}.dp-sheet th,.dp-sheet td{border-bottom:1px solid #999!important;font-size:11px}h1,h2,h3{color:#111!important}.dp-call-entry{break-inside:avoid;border-top:1px solid #999}@page{size:A4 landscape;margin:12mm}}`;
    document.head.appendChild(s);
  }
  const { $, esc, api, msg, syn, dt } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { pack: null, brief: null, picked: new Set() };
  const FILTER = { role: ['Role', 'Ρόλος'], style: ['Style', 'Στυλ'], age_min: ['Minimum age', 'Ελάχιστη ηλικία'], age_max: ['Maximum age', 'Μέγιστη ηλικία'], wage_ceiling_eur: ['Wage ceiling', 'Ανώτατος μισθός'], budget_eur: ['Fee budget', 'Προϋπολογισμός τιμήματος'] };
  const STAGE = { long_list: ['Long list', 'Μακρά λίστα'], shortlist: ['Shortlist', 'Βραχεία λίστα'], approached: ['Approached', 'Έγινε προσέγγιση'], negotiating: ['Negotiating', 'Σε διαπραγμάτευση'], signed: ['Signed', 'Υπογράφηκε'], rejected: ['Rejected', 'Απορρίφθηκε'] };
  const DSTATE = { shown: ['shown', 'παρουσιάστηκε'], recommended: ['recommended', 'προτάθηκε'], approached: ['approached', 'προσέγγιση'], signed: ['signed', 'υπογράφηκε'], rejected: ['rejected', 'απορρίφθηκε'], reopened: ['reopened', 'επαναλήφθηκε'] };
  const SCOUT = { none: ['None: nobody has recorded an opinion.', 'Καμία: κανείς δεν έχει καταγράψει γνώμη.'], one_opinion: ['One opinion only.', 'Μία μόνο γνώμη.'], agree: ['Agree.', 'Συμφωνούν.'], disagree: ['Disagree: someone is for and someone against.', 'Διαφωνούν: κάποιος είναι υπέρ και κάποιος κατά.'], partial: ['Partly: same direction, different strength.', 'Μερικώς: ίδια κατεύθυνση, διαφορετική ένταση.'] };
  const STANCE = { for: ['for', 'υπέρ'], against: ['against', 'κατά'], watch: ['keep watching', 'συνεχίστε την παρακολούθηση'] };
  const ACTION = { film_task_open: ['A missing-film task is open. Wait for the film.', 'Υπάρχει ανοιχτή εργασία για τα βίντεο που λείπουν. Περιμένετε το υλικό.'], request_film: ['No film is linked to this player and no film task is open: request film.', 'Δεν υπάρχει υλικό για τον παίκτη ούτε ανοιχτή εργασία: ζητήστε βίντεο.'],
    get_playable_link: ['Clips exist but none is playable and authorized: obtain footage the club may open, or request film.', 'Υπάρχουν κλιπ αλλά κανένα δεν είναι αναπαραγώγιμο με άδεια: βρείτε υλικό που μπορεί να ανοίξει η ομάδα ή ζητήστε βίντεο.'], review_for_decision: ['Review and decide whether to approach.', 'Επανεξέταση και απόφαση για προσέγγιση.'], follow_up_approach: ['Follow up the approach.', 'Παρακολούθηση της προσέγγισης.'], continue_negotiation: ['Continue the negotiation.', 'Συνέχιση της διαπραγμάτευσης.'] };
  const TASK = { open: ['open', 'ανοιχτή'], in_progress: ['in progress', 'σε εξέλιξη'], handed_over: ['handed over', 'παραδόθηκε'], done: ['done', 'ολοκληρώθηκε'] };
  const KIND = { missing_film: ['missing film', 'υλικό που λείπει'], other: ['task', 'εργασία'] };
  const EV_REASON = { real_workspace: ['The Evidence Profile is not computed for a real workspace yet, so no strength can be established.', 'Το Προφίλ Τεκμηρίωσης δεν υπολογίζεται ακόμη για πραγματικό χώρο εργασίας, άρα δεν μπορεί να τεκμηριωθεί δύναμη.'], no_season_rows: ['No season rows for this player, so the Evidence Profile has nothing to judge.', 'Δεν υπάρχουν γραμμές σεζόν για τον παίκτη, άρα το Προφίλ Τεκμηρίωσης δεν έχει τι να κρίνει.'] };
  const L = (m, k) => { const e = m[k]; return e ? T(e[0], e[1]) : k; };
  const eur = (v) => (v == null ? null : '€' + Math.round(Number(v)).toLocaleString(PY.lang() === 'el' ? 'el-GR' : 'en-GB'));
  const unk = (en, el) => `<span class="dp-unk">${esc(T(en || 'unknown', el || 'άγνωστο'))}</span>`;
  const user = (id) => esc(id === 'system' ? T('system', 'σύστημα') : PY.userName(id));
  const nm = (p) => esc(p.name || (p.name_hidden ? T('name hidden for your role', 'όνομα κρυφό για τον ρόλο σας') : p.id));
  const val = (v) => (v == null ? unk() : esc(v));
  const chip = (x) => `<span class="dp-chip">${x}</span>`;
  const filterName = (k) => esc(L(FILTER, k));
  const METRIC_EL = { m_prog_passes: 'Προωθητικές πάσες /90', m_aerials_won: 'Κερδισμένες αεροπορικές μονομαχίες /90', m_def_actions: 'Αμυντικές ενέργειες /90', m_final_third_passes: 'Πάσες στο τελευταίο τρίτο /90', m_av90: 'Αξία ενεργειών /90 (AV90)' };
  const VERDICT = { above: ['above average', 'πάνω από τον μέσο όρο'], below: ['below average', 'κάτω από τον μέσο όρο'] };
  const mlabel = (m) => esc(T(m.label, METRIC_EL[m.key] || m.label));
  const OLD_COST_NOTE_EL = 'Το κόστος συμφωνίας είναι το σενάριο του lib/deal.js: τα όρια και οι όροι του brief συν τον αποθηκευμένο μισθό του παίκτη. Είναι αριθμητική πάνω σε αυτά τα στοιχεία, όχι προσφορά ή ζητούμενο τίμημα. Αν λείπει δεδομένο, το σύνολο μένει άγνωστο, ποτέ μηδέν. Αν το brief δεν έχει τύπο συμφωνίας, δεν εμφανίζεται σενάριο.'; // notes of packs saved before the proposed-fee rule keep their original Greek
  const NOT_SHOWN_EL = ['Σκόπιμα δεν υπάρχει συνολικός βαθμός, κατάταξη ή "καλύτερος παίκτης" σε αυτό το πακέτο. Οι φιναλίστ παρατίθενται με βάση το id του παίκτη, όχι την προτίμηση.', 'Το "δεν τεκμηριώνεται" για δύναμη ή ανησυχία σημαίνει ότι καμία αποθηκευμένη εγγραφή δεν πληροί τα κριτήρια. Δεν σημαίνει ότι δεν υπάρχει.',
    'Δύναμη μετράει μόνο όταν η κρίση του Προφίλ Τεκμηρίωσης για μια μετρική είναι "πάνω από τον μέσο όρο"· ανησυχία μετρικής μόνο όταν είναι "κάτω από τον μέσο όρο". Το "δεν ξεχωρίζει από τον μέσο όρο" και τα "ανεπαρκή λεπτά" δεν μετράνε ούτε ως δύναμη ούτε ως ανησυχία.', 'Το άγνωστο εμφανίζεται ως άγνωστο. Άγνωστος μισθός, τίμημα, ηλικία ή ημερομηνία δεν αντιμετωπίζεται ποτέ ως μηδέν ή ως επιτυχία.',
    'Εύρος τιμημάτων: γνωστές μεταγραφές για την ίδια θέση και ηλικιακή ζώνη συν ή πλην 3 ετών, μόνο όταν υπάρχουν τουλάχιστον 10 γνωστά τιμήματα. Τα άγνωστα τιμήματα παραλείπονται, άρα το εύρος γέρνει προς τις γνωστές συμφωνίες. Δεν αποθηκεύεται ζητούμενο τίμημα ανά παίκτη, άρα το τίμημα δεν ελέγχεται ανά παίκτη.',
    'Κόστος συμφωνίας, προτεινόμενοι όροι: το σενάριο του lib/deal.js από το προτεινόμενο τίμημα μεταγραφής του brief (το 0 σημαίνει ελεύθερη μεταγραφή, το κενό σημαίνει άγνωστο), τους όρους συμβολαίου και τον αποθηκευμένο μισθό του παίκτη. Το τίμημα θεωρείται ότι καταβάλλεται ολόκληρο εξαρχής στο πρώτο έτος. Ο προϋπολογισμός τιμήματος είναι ανώτατο όριο και ελέγχει μόνο τη δυνατότητα κάλυψης· δεν μπαίνει ποτέ στα ταμειακά ποσά, εκτός αν το brief ζητά ρητά το σενάριο στο όριο, που τότε επισημαίνεται. Το εύρος τιμημάτων αγοράς είναι εκτίμηση και εμφανίζεται χωριστά. Είναι αριθμητική, όχι προσφορά ή ζητούμενο τίμημα. Αν λείπει δεδομένο, το σύνολο μένει άγνωστο, ποτέ μηδέν. Αν το brief δεν έχει τύπο συμφωνίας, δεν εμφανίζεται σενάριο.',
    'Κλιπ προς αναπαραγωγή: ένα κλιπ θεωρείται αναπαραγώσιμο μόνο όταν έχει την κατάσταση playable_authorized: μια άδεια του Tagged Playback το επιτρέπει τη στιγμή του αιτήματος ΚΑΙ υπάρχει αποθηκευμένος σύνδεσμος. Δεσμευμένη ή συνθετική διεύθυνση (.invalid, example.com, localhost, ένδειξη synthetic-sample) είναι δείγμα επίδειξης και δεν μετράει ποτέ. Αποθηκευμένος σύνδεσμος χωρίς άδεια είναι μη επαληθευμένος και δεν μετράει. Κλιπ με ανακληθείσα άδεια ή πηγή που δεν εξάγεται παραλείπονται. Το Pythia δεν παίζει ούτε ελέγχει βίντεο και ένας σύνδεσμος μπορεί να είναι παλιός. Πακέτα που αποθηκεύτηκαν πριν από τις 2 Δεκ 2026 μετρούσαν οποιονδήποτε αποθηκευμένο σύνδεσμο ως αναπαραγώσιμο· δεν ξαναγράφονται και φέρουν χρονολογημένη σημείωση.',
    'Η διαφωνία σκάουτ συγκρίνει την τελευταία γνώμη κάθε προσώπου στο αρχείο αποφάσεων (προτάθηκε ή απορρίφθηκε) και στις κρίσεις βίντεο (pass, watch, reject). Οι άλλες καταστάσεις (παρουσιάστηκε, προσέγγιση, υπογράφηκε) είναι ενέργειες, όχι γνώμες, και παραλείπονται. Μια κρίση βίντεο μετράει μόνο όταν το κλιπ της συνδέεται με τον παίκτη· κρίση για κλιπ άλλου παίκτη ή κανενός αναφέρεται ως μη μετρημένη και μένει στο αρχείο.',
    'Τα τρία τελικά πεδία (ποιον να παρακολουθήσουμε, γιατί, τι θα άλλαζε την κρίση) τα πληκτρολογεί άνθρωπος. Το Pythia δεν τα προτείνει ούτε τα συμπληρώνει. Κάθε καταχώριση διατηρείται· η νέα προστίθεται δίπλα στις προηγούμενες.',
    'Ένα αποθηκευμένο πακέτο δεν αλλάζει ποτέ. Η νέα δημιουργία φτιάχνει νέα έκδοση από τις εγγραφές όπως είναι τότε· η παλιά έκδοση μένει όπως ήταν, με τον κατακερματισμό περιεχομένου της.',
    'Παίκτης που έχει επισημανθεί ως ανήλικος εμφανίζεται μόνο με αρχικά και η ηλικία, ο μισθός και τα τιμήματα για αυτόν αποκρύπτονται, εκτός αν ο ρόλος σας βλέπει ανηλίκους (αθλητικός διευθυντής).',
    'Χωρίς το δικαίωμα player.view (admin) δεν εμφανίζονται ονόματα, θέσεις, τιμές ή ελεύθερο κείμενο, μόνο καταστάσεις και μετρήσεις. Οι αμοιβές απαιτούν fees.view. Οι τίτλοι εργασιών απαιτούν assignments.view.'];
  const metricLine = (m) => `${mlabel(m)} <span class="sub">(${esc(L(VERDICT, m.verdict_code))}${m.minutes != null ? ', ' + esc(m.minutes) + ' ' + esc(T('minutes', 'λεπτά')) : ''})</span>`;

  function fitCell(f) {
    const c = f.fit.counts, names = (keys) => keys.map(k => chip(filterName(k))).join('');
    const reasonNote = f.fit.filters.some(x => x.status === 'withheld') ? `<div class="sub">${esc(T('A filter is withheld for your role (fees), so it counts as unknown here.', 'Ένα φίλτρο αποκρύπτεται για τον ρόλο σας (αμοιβές), άρα μετράει ως άγνωστο εδώ.'))}</div>` : '';
    return `<div><b>${c.met}</b> ${esc(T('met', 'ικανοποιούνται'))} · <b>${c.failed}</b> ${esc(T('hard failures', 'σκληρές αποτυχίες'))} · <b>${c.unknown}</b> ${esc(T('unknown inputs (not failures)', 'άγνωστα δεδομένα (όχι αποτυχίες)'))}</div>
      ${c.failed ? `<div class="sub"><b>${esc(T('Hard failure: criterion not met', 'Σκληρή αποτυχία: το κριτήριο δεν πληρούται'))}</b>: ${names(c.failed_keys)}</div>` : ''}${c.unknown ? `<div class="sub">${esc(T('Unknown input: not checked, not a failure', 'Άγνωστο δεδομένο: δεν ελέγχθηκε, όχι αποτυχία'))}: ${names(c.unknown_keys)}</div>` : ''}
      ${c.not_checked ? `<div class="sub">${esc(T('Not checkable per player', 'Δεν ελέγχεται ανά παίκτη'))}: ${names(c.not_checked_keys)}</div>` : ''}${reasonNote}`;
  }
  function costCell(f) {
    const c = f.cost;
    if (c.withheld) return unk(c.reason_code === 'minor' ? 'withheld for minors' : 'withheld: needs the fees permission', c.reason_code === 'minor' ? 'αποκρύπτεται για ανηλίκους' : 'αποκρύπτεται: απαιτεί δικαίωμα αμοιβών');
    const sc = c.scenario, parts = [];
    if (sc) {
      const fb = sc.fee_basis, head = T(sc.deal_type === 'loan' ? 'Loan' : 'Purchase', sc.deal_type === 'loan' ? 'Δανεισμός' : 'Αγορά');
      const basis = fb === 'at_ceiling_scenario' ? `<div><b>${esc(T('AT-CEILING SCENARIO: the fee below is the club ceiling, not an offer', 'ΣΕΝΑΡΙΟ ΣΤΟ ΟΡΙΟ: το τίμημα παρακάτω είναι το όριο της ομάδας, όχι προσφορά'))}</b></div>`
        : fb === 'proposed' ? `<div class="sub">${esc(T('Proposed terms', 'Προτεινόμενοι όροι'))}: ${esc(T(sc.deal_type === 'loan' ? 'loan fee' : 'transfer fee', sc.deal_type === 'loan' ? 'τίμημα δανεισμού' : 'τίμημα μεταγραφής'))} ${esc(eur(sc.fee_used_eur))}${sc.fee_used_eur === 0 ? ' (' + esc(T('free transfer', 'ελεύθερη μεταγραφή')) + ')' : ''}</div>`
        : fb === 'unknown' ? `<div class="sub">${esc(T(sc.deal_type === 'loan' ? 'Loan fee' : 'Proposed transfer fee', sc.deal_type === 'loan' ? 'Τίμημα δανεισμού' : 'Προτεινόμενο τίμημα μεταγραφής'))}: ${unk()}</div>`
        : `<div class="sub">${esc(T('Saved before the proposed fee was separated from the ceiling: for a purchase, the fee used here was the fee budget (ceiling), not an offer.', 'Αποθηκεύτηκε πριν διαχωριστεί το προτεινόμενο τίμημα από το όριο: στην αγορά, το τίμημα που χρησιμοποιήθηκε ήταν ο προϋπολογισμός (όριο), όχι προσφορά.'))}</div>`;
      parts.push(`<div>${esc(head)}: ${esc(T('total commitment', 'συνολική δέσμευση'))} ${sc.total_commitment_eur === 'unknown' ? unk() : esc(eur(sc.total_commitment_eur))}</div>${basis}
      <div class="sub">${esc(T('first-year cash', 'μετρητά πρώτου έτους'))} ${sc.first_year_cash_eur === 'unknown' ? unk() : esc(eur(sc.first_year_cash_eur))}${sc.payment_schedule ? ' · ' + esc(T('fee assumed paid in full upfront in year one', 'το τίμημα θεωρείται ότι καταβάλλεται ολόκληρο εξαρχής στο πρώτο έτος')) : ''}</div>
      ${sc.fee_within_ceiling != null ? `<div class="sub">${esc(T('Affordability (fee against the club ceiling only)', 'Δυνατότητα κάλυψης (μόνο τίμημα έναντι ορίου ομάδας)'))}: ${esc(sc.fee_within_ceiling ? T('within the ceiling of', 'εντός του ορίου των') : T('above the ceiling of', 'πάνω από το όριο των'))} ${esc(eur(sc.transfer_fee_ceiling_eur))}</div>` : ''}${sc.unknown_inputs.length ? `<div class="sub">${esc(T('Missing input', 'Λείπει'))}: ${esc(sc.unknown_inputs.join(', '))}</div>` : ''}`);
    }
    else parts.push(`<div class="sub">${esc(T('No deal type in the brief, so no scenario.', 'Δεν υπάρχει τύπος συμφωνίας στο brief, άρα δεν υπάρχει σενάριο.'))}</div>`);
    parts.push(`<div>${esc(T('Stored wage', 'Αποθηκευμένος μισθός'))}: ${c.wage.known ? esc(eur(c.wage.eur_per_year)) + ' ' + esc(T('a year', 'ετησίως')) : unk()}</div>`);
    const r = c.fee.range_eur;
    parts.push(r ? `<div>${esc(T('Estimate, not the proposed fee: market fee range', 'Εκτίμηση, όχι το προτεινόμενο τίμημα: εύρος τιμημάτων αγοράς'))}: ${esc(eur(r.low))} - ${esc(eur(r.high))} <span class="sub">(${esc(T('middle', 'μέσο'))} ${esc(eur(r.mid))}; ${esc(c.fee.basis.disclosed)} ${esc(T('disclosed fees', 'γνωστά τιμήματα'))})</span></div>`
      : `<div>${esc(T('Estimate, not the proposed fee: market fee range', 'Εκτίμηση, όχι το προτεινόμενο τίμημα: εύρος τιμημάτων αγοράς'))}: ${unk()}</div>`);
    if (c.within_budget) parts.push(`<div class="sub">${esc(T('Within the brief fee budget', 'Εντός προϋπολογισμού'))}: ${['low', 'mid', 'high'].map(k => esc(T(k, { low: 'χαμηλό', mid: 'μέσο', high: 'υψηλό' }[k])) + ' ' + esc(c.within_budget[k] ? T('yes', 'ναι') : T('no', 'όχι'))).join(' · ')}</div>`);
    return parts.join('');
  }
  function strengthCell(f) {
    const s = f.strength;
    if (s.code !== 'established') return `<div>${esc(T('None established', 'Δεν τεκμηριώνεται'))}</div>${f.evidence.status !== 'ok' ? `<div class="sub">${esc(L(EV_REASON, f.evidence.reason_code))}</div>` : `<div class="sub">${esc(T('No metric is above average on the Evidence Profile.', 'Καμία μετρική δεν είναι πάνω από τον μέσο όρο στο Προφίλ Τεκμηρίωσης.'))}</div>`}`;
    return `<div>${metricLine(s.headline)}</div>${s.items.length > 1 ? `<div class="sub">${esc(T('Also above average', 'Επίσης πάνω από τον μέσο όρο'))}: ${s.items.slice(1).map(m => mlabel(m)).join(', ')}</div>` : ''}<div class="sub">${esc(T('Source: Evidence Profile verdict', 'Πηγή: κρίση Προφίλ Τεκμηρίωσης'))}</div>`;
  }
  function concernLine(c) {
    if (c.kind === 'metric') return `${metricLine(c)} <span class="sub">${esc(T('Evidence Profile', 'Προφίλ Τεκμηρίωσης'))}</span>`;
    if (c.kind === 'no_clips') return esc(T('No clip is linked to this player.', 'Κανένα κλιπ δεν συνδέεται με τον παίκτη.'));
    if (c.kind === 'no_playable_link') return esc(T('Clips exist but none is playable and authorized.', 'Υπάρχουν κλιπ αλλά κανένα δεν είναι αναπαραγώγιμο με άδεια.'));
    const txt = c.reason_withheld ? unk('text withheld for your role', 'κείμενο κρυφό για τον ρόλο σας') : esc([c.reason, c.objection].filter(Boolean).join(' / ') || '-');
    return `${esc(T('Recorded', 'Καταγράφηκε'))} ${esc(L(DSTATE, c.state))} <span class="sub">${esc(dt(c.ts))}, ${user(c.by)}${c.superseded ? ', ' + esc(T('later reopened', 'επαναλήφθηκε αργότερα')) : ''}</span>: ${txt}`;
  }
  function concernCell(f) {
    const c = f.concern;
    if (c.code !== 'recorded') return `<div>${esc(T('None established', 'Δεν τεκμηριώνεται'))}</div><div class="sub">${esc(T('No recorded objection, below-average metric or film gap.', 'Καμία καταγεγραμμένη ένσταση, μετρική κάτω του μέσου ή έλλειψη βίντεο.'))}</div>`;
    return `<div>${concernLine(c.headline)}</div>${c.items.length > 1 ? `<details><summary class="sub">${esc(T(`${c.items.length - 1} more`, `${c.items.length - 1} ακόμη`))}</summary><ul>${c.items.slice(1).map(x => `<li>${concernLine(x)}</li>`).join('')}</ul></details>` : ''}`;
  }
  const FILM = { metadata_only: ['Metadata only', 'Μόνο μεταδεδομένα'], demonstration_placeholder: ['Demonstration placeholder', 'Δείγμα επίδειξης'], unverified_link: ['Unverified link', 'Μη επαληθευμένος σύνδεσμος'], playable_authorized: ['Playable, authorized', 'Αναπαραγώγιμο με άδεια'], unavailable: ['Unavailable', 'Μη διαθέσιμο'] };
  const FILM_HELP = { metadata_only: ['A clip is on record but no link is stored.', 'Υπάρχει κλιπ αλλά δεν υπάρχει αποθηκευμένος σύνδεσμος.'], demonstration_placeholder: ['The stored address is reserved or synthetic and never resolves. It illustrates a workflow only.', 'Η αποθηκευμένη διεύθυνση είναι δεσμευμένη ή συνθετική και δεν λειτουργεί ποτέ. Απεικονίζει μόνο μια ροή εργασίας.'], unverified_link: ['A link is stored but no current grant allows opening it.', 'Υπάρχει σύνδεσμος αλλά καμία ισχύουσα άδεια δεν επιτρέπει το άνοιγμα.'], playable_authorized: ['A current grant allows it and a link is stored.', 'Ισχύουσα άδεια το επιτρέπει και υπάρχει αποθηκευμένος σύνδεσμος.'], unavailable: ['No clip is on record for this player.', 'Δεν υπάρχει κλιπ για αυτόν τον παίκτη.'] };
  const filmLabel = (k) => T(...(FILM[k] || [k, k]));
  function filmCell(f, p) {
    const c = f.clips, openOk = p.can_open_film, reqOk = p.can_request_film, pid = f.player.id;
    if (c.legacy) return `<div><b>${c.count}</b> ${esc(T('clips', 'κλιπ'))} · <b>${c.with_link}</b> ${esc(T('with a stored link (old count, not verified playable)', 'με αποθηκευμένο σύνδεσμο (παλιά μέτρηση, όχι επαληθευμένα αναπαραγώγιμα)'))}</div>
      <div class="banner">${esc(T('Dated note', 'Χρονολογημένη σημείωση'))} ${esc(c.clarification.dated)}: ${esc(T(c.clarification.note, 'Αυτό το πακέτο αποθηκεύτηκε πριν υπάρξουν καταστάσεις βίντεο. Η μέτρηση "με σύνδεσμο" σήμαινε οποιονδήποτε αποθηκευμένο σύνδεσμο, και δεσμευμένες ή συνθετικές διευθύνσεις, και δεν σημαίνει αναπαραγώγιμο υλικό. Η αποθηκευμένη εγγραφή δεν έχει αλλάξει.'))}</div>
      ${c.refs.length ? `<div class="sub">${c.refs.map(r => chip(esc(r.clip_ref))).join('')}</div>` : ''}${reqBtn(f, c, reqOk, pid)}`;
    const by = (c.by_status || []).filter(x => x.n > 0).map(x => chip(`${esc(filmLabel(x.status))}: ${x.n}`)).join('');
    return `<div><b>${c.playable}</b> ${esc(T('playable and authorized', 'αναπαραγώγιμα με άδεια'))} · <b>${c.count}</b> ${esc(T('clips on record', 'κλιπ στα αρχεία'))}</div>
      <div class="sub">${by || esc(filmLabel(c.count ? c.player_status : 'unavailable'))}</div>
      ${c.refs.length ? `<div class="sub">${c.refs.map(r => chip(esc(r.clip_ref) + ' (' + esc(filmLabel(r.film_status)) + ')') + (r.film_status === 'playable_authorized' && r.playback_item_id && openOk ? ` <button class="btn dp-open" data-id="${esc(r.playback_item_id)}">${esc(T('Open at saved time', 'Άνοιγμα στη σημειωμένη στιγμή'))}</button>` : '')).join('')}</div>` : ''}
      ${c.playable === 0 ? `<div class="sub">${esc(T('No clip is playable and authorized. A placeholder or an unverified link is not footage the club may use.', 'Κανένα κλιπ δεν είναι αναπαραγώγιμο με άδεια. Ένα δείγμα επίδειξης ή ένας μη επαληθευμένος σύνδεσμος δεν είναι υλικό που μπορεί να χρησιμοποιήσει η ομάδα.'))}</div>` : ''}
      ${c.restricted_omitted ? `<div class="sub">${esc(T(`${c.restricted_omitted} restricted clip(s) omitted.`, `${c.restricted_omitted} περιορισμένο(α) κλιπ παραλείπονται.`))}</div>` : ''}${c.playable === 0 ? reqBtn(f, c, reqOk, pid) : ''}`;
  }
  // Missing or unusable footage offers the existing request-film workflow (POST /players/:id/film-request, a missing-film task in Assignments).
  function reqBtn(f, c, reqOk, pid) {
    const open = f.next_action && f.next_action.open_film_tasks > 0;
    if (open) return `<div class="sub"><span class="pill p-gold">${esc(T('Film requested', 'Ζητήθηκε βίντεο'))}</span> <a href="#/assignments">${esc(T('open in Assignments', 'άνοιγμα στις Αναθέσεις'))}</a></div>`;
    return reqOk ? `<div class="dp-noprint" style="margin-top:4px"><button class="btn ghost dp-req" data-pid="${esc(pid)}">${esc(T('Request film', 'Αίτημα βίντεο'))}</button></div>` : '';
  }
  function scoutCell(f) {
    const s = f.scouts;
    return `<div>${esc(L(SCOUT, s.code))}</div>${s.opinions.length ? `<ul class="sub">${s.opinions.map(o => `<li>${user(o.by)}: ${esc(L(STANCE, o.stance))} <span class="sub">(${esc(o.source === 'video_verdict' ? T('video verdict', 'κρίση βίντεο') : T('decision log', 'αρχείο αποφάσεων'))}, ${esc(dt(o.ts))})</span>${o.reason ? ' - ' + esc(o.reason) : ''}${o.legacy_not_tied ? ` <span class="pill p-red">${esc(T('clip not tied to this player', 'το κλιπ δεν συνδέεται με αυτόν τον παίκτη'))}</span> <span class="sub">${esc(T('Counted when this pack was saved; a new pack does not count it.', 'Μετρήθηκε όταν αποθηκεύτηκε αυτό το πακέτο· ένα νέο πακέτο δεν το μετράει.'))} (${esc(o.legacy_note_dated)})</span>` : ''}</li>`).join('')}</ul>` : ''}
      ${(s.excluded || []).length ? `<div class="sub"><b>${esc(T('Not counted: verdict on a clip not tied to this player (kept in the record)', 'Δεν μετράνε: κρίση για κλιπ που δεν συνδέεται με τον παίκτη (μένουν στο αρχείο)'))}</b><ul>${s.excluded.map(o => `<li>${user(o.by)}: ${esc(L(STANCE, o.stance))} <span class="sub">(${esc(T('video verdict', 'κρίση βίντεο'))}, ${esc(dt(o.ts))})</span> ${o.reason_withheld ? '' : o.reason ? '- ' + esc(o.reason) : ''}</li>`).join('')}</ul></div>` : ''}`;
  }
  function actionCell(f) {
    const a = f.next_action;
    return `<div>${esc(L(ACTION, a.code))}</div><div class="sub">${esc(T('Owner', 'Υπεύθυνος'))}: ${a.owner ? user(a.owner) : unk()}</div>
      <div class="sub">${esc(T('Next review date', 'Επόμενη ημερομηνία επανεξέτασης'))}: ${a.next_review_known ? esc(a.next_review_date) + (a.next_review_overdue ? ' (' + esc(T('overdue', 'εκπρόθεσμη')) + ')' : '') : unk()}</div>
      ${a.tasks.length ? `<ul class="sub">${a.tasks.map(t => `<li>${esc(L(KIND, t.kind))}: ${t.title_withheld ? unk('title withheld', 'τίτλος κρυφός') : esc(t.title || '-')} (${esc(L(TASK, t.status))}, ${esc(T('due', 'προθεσμία'))} ${t.due_date ? esc(t.due_date) : unk()})</li>`).join('')}</ul>` : ''}`;
  }
  function whoCell(f) {
    const p = f.player, d = f.funnel.latest_decision;
    return `<div class="dp-name">${nm(p)}</div><div class="sub">${p.position ? esc(p.position) : ''}${p.club ? ' · ' + esc(p.club) : ''}${p.age_on_pack_date != null ? ' · ' + esc(T('age', 'ηλικία')) + ' ' + esc(p.age_on_pack_date) : ''}</div>
      <div class="sub">${esc(T('Funnel', 'Χοάνη'))}: ${esc(L(STAGE, f.funnel.stage || ''))}${f.funnel.owner ? ', ' + user(f.funnel.owner) : ''}</div>
      <div class="sub">${esc(T('Latest club decision', 'Τελευταία απόφαση ομάδας'))}: ${d ? esc(L(DSTATE, d.state)) + ' ' + esc(dt(d.ts)) + (d.reason ? ' - ' + esc(d.reason) : '') : unk('none recorded', 'καμία καταγραμμένη')}</div>`;
  }
  function sheet(p) {
    const row = (label, fn) => `<tr><th class="dp-row" scope="row">${esc(label)}</th>${p.finalists.map(f => `<td>${fn(f)}</td>`).join('')}</tr>`;
    return `<div class="card dp-sheet" id="dp-sheet">
      <div class="dp-print-head"><b>${esc(T('Decision Pack', 'Πακέτο Απόφασης'))}</b> · ${esc(p.brief.title)} (${esc(T('brief version', 'έκδοση brief'))} ${p.brief.version}) · ${esc(T('pack version', 'έκδοση πακέτου'))} ${p.version} · ${esc(dt(p.created_at))} · ${esc(T('content hash', 'κατακερματισμός περιεχομένου'))} ${esc(p.content_hash.slice(0, 16))}${p.is_synthetic ? ' · ' + esc(T('Synthetic sample', 'Συνθετικό δείγμα')) : ''}</div>
      <div class="row dp-noprint" style="justify-content:space-between;gap:8px"><h3>${esc(p.brief.title)} ${p.is_synthetic ? syn : ''}</h3><button class="btn" id="dp-print">${esc(T('Print or save as PDF', 'Εκτύπωση ή αποθήκευση PDF'))}</button></div>
      <div class="sub">${esc(T('Brief version', 'Έκδοση brief'))} ${p.brief.version} (${esc(T('locked', 'κλειδωμένο'))}) · ${esc(T('pack version', 'έκδοση πακέτου'))} ${p.version} ${esc(T('of', 'από'))} ${p.latest_version} · ${esc(T('made', 'δημιουργήθηκε'))} ${esc(dt(p.created_at))} ${esc(T('by', 'από'))} ${user(p.created_by)} · ${esc(T('content hash', 'κατακερματισμός'))} <code>${esc(p.content_hash.slice(0, 16))}</code> ${p.hash_verified ? esc(T('(matches the saved pack)', '(ταιριάζει με το αποθηκευμένο πακέτο)')) : `<b class="dp-unk">${esc(T('DOES NOT MATCH: the saved pack was changed', 'ΔΕΝ ΤΑΙΡΙΑΖΕΙ: το αποθηκευμένο πακέτο άλλαξε'))}</b>`}</div>
      <div class="sub">${esc(p.order_note ? T(p.order_note, 'Παρατίθενται με βάση το id του παίκτη. Η σειρά δεν έχει σημασία και δεν υπάρχει κατάταξη.') : '')}</div>
      <table><thead><tr><th class="dp-row"></th>${p.finalists.map((f, i) => roleOf(f) === 'comparator' ? `<th class="dp-cmp" data-pack-role="comparator">${esc(T('COMPARATOR', 'ΣΥΓΚΡΙΤΗΣ'))} ${i + 1}<div class="sub">${esc(T('Rejected, reference only. Not a candidate.', 'Απορριφθείς, μόνο αναφορά. Όχι υποψήφιος.'))}</div></th>` : `<th data-pack-role="active">${esc(T('Finalist', 'Φιναλίστ'))} ${i + 1}</th>`).join('')}</tr></thead><tbody>
        ${row(T('Player', 'Παίκτης'), whoCell)}${row(T('Meeting summary', 'Σύνοψη συνάντησης'), summaryCell)}${row(T('Eligibility', 'Επιλεξιμότητα'), eligCell)}${row(T('Fit with the brief', 'Ταίριασμα με το brief'), fitCell)}${row(T('Deal cost', 'Κόστος συμφωνίας'), costCell)}${row(T('One strength', 'Μία δύναμη'), strengthCell)}${row(T('One concern', 'Μία ανησυχία'), concernCell)}
        ${row(T('Playable film', 'Βίντεο προς αναπαραγωγή'), f => filmCell(f, p))}${row(T('Scout disagreement', 'Διαφωνία σκάουτ'), scoutCell)}${row(T('Next action', 'Επόμενη ενέργεια'), actionCell)}
      </tbody></table></div>`;
  }
  function closing(p, canWrite) {
    const l = p.calls, last = l[l.length - 1];
    const entry = (c, current) => `<div class="dp-call-entry"><div><b>${esc(T('Who to watch', 'Ποιον να παρακολουθήσουμε'))}:</b> ${esc(c.watch_player_name || (c.watch_player_id))}${current ? '' : ''}</div>
      <div><b>${esc(T('Why', 'Γιατί'))}:</b> ${c.text_withheld ? unk('text withheld for your role', 'κείμενο κρυφό για τον ρόλο σας') : esc(c.why)}</div><div><b>${esc(T('What evidence would change that call', 'Ποια στοιχεία θα άλλαζαν αυτή την κρίση'))}:</b> ${c.text_withheld ? unk('text withheld for your role', 'κείμενο κρυφό για τον ρόλο σας') : esc(c.evidence_change)}</div>
      <div class="sub">${esc(T('typed by', 'από'))} ${user(c.created_by)}, ${esc(dt(c.created_at))} (#${c.seq})</div></div>`;
    return `<div class="card"><h3>${esc(T('Closing call, typed by the director', 'Τελική κρίση, από τον διευθυντή'))}</h3>
      <div class="sub">${esc(T('Pythia does not fill these. Each entry is kept; a new entry sits beside the earlier ones.', 'Το Pythia δεν τα συμπληρώνει. Κάθε καταχώριση διατηρείται· μια νέα μπαίνει δίπλα στις προηγούμενες.'))}</div>
      ${last ? entry(last) : `<div class="banner" style="margin-top:6px">${esc(T('Nobody has typed a closing call for this pack yet.', 'Κανείς δεν έχει πληκτρολογήσει ακόμη τελική κρίση για αυτό το πακέτο.'))}</div>`}
      ${l.length > 1 ? `<details><summary class="sub">${esc(T(`Earlier entries (${l.length - 1})`, `Προηγούμενες καταχωρίσεις (${l.length - 1})`))}</summary>${l.slice(0, -1).reverse().map(c => entry(c)).join('')}</details>` : ''}
      ${canWrite ? `<div class="dp-call dp-noprint" style="margin-top:10px"><div class="rt-ctl"><label>${esc(T('Who to watch', 'Ποιον να παρακολουθήσουμε'))} <select id="dp-w">${p.finalists.map(f => `<option value="${esc(f.player.id)}">${esc(f.player.name || f.player.id)}</option>`).join('')}</select></label></div>
        <label>${esc(T('Why', 'Γιατί'))}<textarea id="dp-why" maxlength="1500"></textarea></label><label>${esc(T('What evidence would change that call', 'Ποια στοιχεία θα άλλαζαν αυτή την κρίση'))}<textarea id="dp-chg" maxlength="1500"></textarea></label>
        <div class="row" style="margin-top:6px"><button class="btn" id="dp-save">${esc(T('Save entry', 'Αποθήκευση καταχώρισης'))}</button></div><div id="dp-e2"></div></div>` : ''}</div>`;
  }

  // ---- P2/P8: shared eligibility, meeting summary, meeting outcome ----
  const ELIGL = { active_target: ['Active target', 'Ενεργός στόχος'], reopened: ['Reopened, active again', 'Άνοιξε ξανά, ενεργός'], rejected: ['Rejected, not reopened', 'Απορρίφθηκε, δεν άνοιξε ξανά'], rejected_comparator: ['COMPARATOR: rejected, reference only, not a candidate', 'ΣΥΓΚΡΙΤΗΣ: απορριφθείς, μόνο αναφορά, όχι υποψήφιος'], unknown: ['Eligibility unknown', 'Άγνωστη επιλεξιμότητα'] };
  const ACTL = { yes: ['Yes', 'Ναι'], no: ['No', 'Όχι'], conditional: ['Conditional', 'Υπό όρους'] };
  const MISSL = { rejected_not_reopened: ['Rejected and not reopened', 'Απορρίφθηκε και δεν άνοιξε ξανά'], eligibility_unknown: ['Eligibility unknown', 'Άγνωστη επιλεξιμότητα'], failed_criterion: ['Hard failure', 'Σκληρή αποτυχία'], unknown_input: ['Unknown input', 'Άγνωστο δεδομένο'],
    film_not_verified: ['Film not verified as playable', 'Το βίντεο δεν έχει επαληθευτεί ως αναπαραγώγιμο'], film_status_unavailable: ['Film status unavailable', 'Η κατάσταση βίντεο δεν είναι διαθέσιμη'], cost_input_missing: ['Cost input missing', 'Λείπει δεδομένο κόστους'] };
  const NEXTL = { reference_only: ['Reference only: no action on this player', 'Μόνο αναφορά: καμία ενέργεια για τον παίκτη'], reopen_or_return_to_search: ['Reopen with a reason and an owner, or return to search', 'Άνοιγμα ξανά με λόγο και υπεύθυνο, ή επιστροφή στην αναζήτηση'], record_decision: ['Record a club decision', 'Καταγραφή απόφασης της ομάδας'],
    record_exception_or_return_to_search: ['Record who approves an exception and why, or return to search', 'Καταγραφή ποιος εγκρίνει εξαίρεση και γιατί, ή επιστροφή στην αναζήτηση'], confirm_input: ['Confirm the missing input', 'Επιβεβαίωση του δεδομένου που λείπει'], wait_for_film: ['Wait for the requested film', 'Αναμονή για το βίντεο που ζητήθηκε'],
    request_film: ['Request film', 'Αίτημα βίντεο'], get_verified_film: ['Get film the club may use', 'Εξασφάλιση βίντεο που μπορεί να χρησιμοποιήσει η ομάδα'], complete_deal_terms: ['Complete the deal terms', 'Συμπλήρωση των όρων της συμφωνίας'] };
  const COSTB = { proposed_deal: ['Proposed deal (the fee is the offer entered in the brief)', 'Προτεινόμενη συμφωνία (το τίμημα είναι η προσφορά στο brief)'], ceiling_scenario: ['CEILING SCENARIO (the fee is the club ceiling, not an offer)', 'ΣΕΝΑΡΙΟ ΟΡΙΟΥ (το τίμημα είναι το όριο της ομάδας, όχι προσφορά)'], no_scenario: ['No cost scenario (the brief has no deal type)', 'Κανένα σενάριο κόστους (το brief δεν έχει τύπο συμφωνίας)'],
    unknown: ['Unknown: no proposed fee and no at-ceiling scenario', 'Άγνωστη: ούτε προτεινόμενο τίμημα ούτε σενάριο ορίου'], withheld: ['Withheld for your role', 'Αποκρύπτεται για τον ρόλο σας'] };
  const ownerTxt = (o) => (o && o.owner ? `${user(o.owner)} <span class="sub">(${esc(o.owner_source === 'task' ? T('task owner', 'υπεύθυνος εργασίας') : T('funnel owner', 'υπεύθυνος χοάνης'))})</span>` : unk('unknown', 'άγνωστος'));
  const roleOf = (f) => f.pack_role || 'active';
  function eligPill(code, cls) { return `<span class="pill ${cls || ''}" data-elig="${esc(code)}">${esc(L(ELIGL, code))}</span>`; }
  function eligCell(f) {
    const e = f.eligibility, live = f.live_eligibility, cmp = roleOf(f) === 'comparator', parts = [];
    if (!e) parts.push(`<div class="banner">${esc(T('Saved before the shared eligibility rule: this pack did not store a state.', 'Αποθηκεύτηκε πριν από τον κοινό κανόνα επιλεξιμότητας: το πακέτο δεν αποθήκευσε κατάσταση.'))}</div>`);
    else parts.push(`<div>${cmp ? eligPill('rejected_comparator', 'p-red') : eligPill(e.state, e.state === 'rejected' ? 'p-red' : '')}</div>`);
    if (e && e.rejection) parts.push(`<div class="sub">${esc(T('Rejected', 'Απορρίφθηκε'))} ${esc(dt(e.rejection.ts))}, ${user(e.rejection.by)}: ${e.reason_withheld ? unk('text withheld for your role', 'κείμενο κρυφό για τον ρόλο σας') : esc(e.rejection.reason || '-')}</div>`);
    if (e && e.reopening) parts.push(`<div class="sub">${esc(T('Reopened', 'Άνοιξε ξανά'))} ${esc(dt(e.reopening.ts))}, ${user(e.reopening.by)}; ${esc(T('owner', 'υπεύθυνος'))} ${e.reopening.owner ? user(e.reopening.owner) : unk()}: ${e.reopening.reason ? esc(e.reopening.reason) : unk()}</div>`);
    if (e && e.stage_conflict) parts.push(`<div class="sub dp-unk">${esc(T('The funnel stage and the decision log disagreed when this pack was made.', 'Το στάδιο χοάνης και το αρχείο αποφάσεων διαφωνούσαν όταν έγινε το πακέτο.'))}</div>`);
    if (live && (!e || live.state !== e.state)) parts.push(`<div class="sub">${esc(T('Now', 'Τώρα'))}: ${esc(L(ELIGL, live.state))}</div>`);
    (f.exceptions || []).forEach(x => parts.push(`<div class="sub"><b>${esc(T('Exception recorded', 'Καταγράφηκε εξαίρεση'))}</b> (${filterName(x.criterion)}): ${esc(T('approved by', 'εγκρίθηκε από'))} ${x.text_withheld ? unk('withheld', 'κρυφό') : esc(x.approved_by)}, ${esc(T('because', 'επειδή'))} ${x.text_withheld ? unk('withheld', 'κρυφό') : esc(x.reason)} <span class="sub">(${esc(dt(x.ts))})</span></div>`));
    return parts.join('');
  }
  function summaryCell(f) {
    const m = f.summary; if (!m) return `<div class="sub">${esc(T('This saved pack has no meeting summary. Make a new version to get one; the saved pack stays as it was.', 'Αυτό το αποθηκευμένο πακέτο δεν έχει σύνοψη συνάντησης. Δημιουργήστε νέα έκδοση· το αποθηκευμένο μένει όπως ήταν.'))}</div>`;
    const miss = m.missing.map(x => `<li>${esc(L(MISSL, x.code))}${x.key ? ' (' + filterName(x.key) + ')' : ''}${x.film_status ? ' <span class="sub">(' + esc(filmLabel(x.film_status)) + ')</span>' : ''}${x.inputs ? ' <span class="sub">(' + esc(x.inputs.join(', ')) + ')</span>' : ''}: ${esc(L(NEXTL, x.action))}. <span class="sub">${esc(T('Can resolve', 'Μπορεί να λύσει'))}: ${ownerTxt(x)}</span></li>`).join('');
    return `<div data-actionable="${esc(m.actionable)}"><b>${esc(T('Actionable', 'Εφικτός'))}: ${esc(L(ACTL, m.actionable))}</b></div>
      ${m.comparator ? `<div class="sub"><b>${esc(T('Comparator: reference only, not a candidate.', 'Συγκριτής: μόνο αναφορά, όχι υποψήφιος.'))}</b></div>` : ''}
      <div class="sub"><b>${esc(T('Eligibility', 'Επιλεξιμότητα'))}</b>: ${esc(L(ELIGL, m.comparator ? 'rejected_comparator' : (f.eligibility ? f.eligibility.state : 'unknown')))}</div>
      <div class="sub"><b>${esc(T('Hard failures', 'Σκληρές αποτυχίες'))}</b>: ${m.hard_failures.length ? m.hard_failures.map(k => chip(filterName(k) + (m.excepted.some(e => e.criterion === k) ? ' (' + esc(T('exception', 'εξαίρεση')) + ')' : ''))).join('') : esc(T('none', 'καμία'))}</div>
      <div class="sub"><b>${esc(T('Unknown inputs (not failures)', 'Άγνωστα δεδομένα (όχι αποτυχίες)'))}</b>: ${m.unknown_inputs.length ? m.unknown_inputs.map(k => chip(filterName(k))).join('') : esc(T('none', 'κανένα'))}</div>
      ${m.missing.length ? `<div class="sub"><b>${esc(T('Missing, and who can resolve it', 'Τι λείπει και ποιος μπορεί να το λύσει'))}</b><ul>${miss}</ul></div>` : `<div class="sub">${esc(T('Nothing missing.', 'Δεν λείπει τίποτα.'))}</div>`}
      <div class="sub"><b>${esc(T('Cost basis', 'Βάση κόστους'))}</b>: ${esc(L(COSTB, m.cost_basis))}</div>
      <div class="sub"><b>${esc(T('Film', 'Βίντεο'))}</b>: ${m.film_status === 'unavailable' ? esc(T('Film status unavailable', 'Η κατάσταση βίντεο δεν είναι διαθέσιμη')) : esc(filmLabel(m.film_status))}</div>
      <div class="sub"><b>${esc(T('Next owner', 'Επόμενος υπεύθυνος'))}</b>: ${ownerTxt(m.next_owner)}</div>`;
  }
  function outcomeCard(p, canWrite) {
    const o = p.outcomes || [], none = !o.length;
    return `<div class="card" id="dp-outcome"><h3>${esc(T('Meeting outcome', 'Αποτέλεσμα συνάντησης'))}</h3>
      ${none ? `<div class="sub">${esc(T('No meeting outcome is recorded for this pack.', 'Δεν έχει καταγραφεί αποτέλεσμα συνάντησης για αυτό το πακέτο.'))}</div>` : o.map(x => `<div class="dp-call-entry" data-outcome="${esc(x.outcome)}"><div><b>${esc(T('RETURN TO SEARCH: nobody is selected from this pack.', 'ΕΠΙΣΤΡΟΦΗ ΣΤΗΝ ΑΝΑΖΗΤΗΣΗ: κανένας δεν επιλέγεται από αυτό το πακέτο.'))}</b></div>
        <div><b>${esc(T('Reason', 'Λόγος'))}:</b> ${x.text_withheld ? unk('text withheld for your role', 'κείμενο κρυφό για τον ρόλο σας') : esc(x.reason)}</div><div class="sub">${esc(T('typed by', 'από'))} ${user(x.created_by)}, ${esc(dt(x.created_at))} (#${x.seq})</div></div>`).join('')}
      <div class="sub" style="margin-top:6px"><a href="#/brief" id="dp-reopen" data-brief="${esc(p.brief.id)}">${esc(T('Reopen the brief in Brief Builder', 'Άνοιγμα του brief στο Brief Builder'))}</a> ${esc(p.reopen_brief ? T(p.reopen_brief.how, 'Η επεξεργασία κλειδωμένου brief δημιουργεί νέα προσχέδια έκδοση· η κλειδωμένη έκδοση που χρησιμοποίησε αυτό το πακέτο δεν αλλάζει ποτέ.') : '')}</div>
      ${canWrite ? `<div class="dp-call dp-noprint" style="margin-top:8px"><label>${esc(T('Why nobody is selected (typed by you; Pythia never fills this)', 'Γιατί δεν επιλέγεται κανείς (το πληκτρολογείτε εσείς· το Pythia δεν το συμπληρώνει)'))}<textarea id="dp-out-why" maxlength="1500"></textarea></label>
        <div class="row" style="margin-top:6px"><button class="btn" id="dp-out-save">${esc(T('Return to search (nobody selected)', 'Επιστροφή στην αναζήτηση (κανένας δεν επιλέγεται)'))}</button></div><div id="dp-e3"></div></div>` : ''}</div>`;
  }
  function exceptionCard(p, o) {
    if (!o.can_record_exception) return '';
    const withFail = p.finalists.filter(f => roleOf(f) === 'active' && f.fit.counts.failed_keys.length);
    if (!withFail.length) return '';
    return `<div class="card dp-noprint" id="dp-exc"><h3>${esc(T('Record an exception', 'Καταγραφή εξαίρεσης'))}</h3><div class="sub">${esc(T('Only where the club allows it. The failure stays visible; the exception records who approved it and why. A saved pack never changes: make a new version to show it.', 'Μόνο όπου το επιτρέπει η ομάδα. Η αποτυχία παραμένει ορατή· η εξαίρεση καταγράφει ποιος την ενέκρινε και γιατί. Ένα αποθηκευμένο πακέτο δεν αλλάζει ποτέ· δημιουργήστε νέα έκδοση για να εμφανιστεί.'))}</div>
      <div class="form"><label>${esc(T('Player', 'Παίκτης'))}<select id="dp-x-p">${withFail.map(f => `<option value="${esc(f.player.id)}" data-fail="${esc(f.fit.counts.failed_keys.join(','))}">${esc(f.player.name || f.player.id)}</option>`).join('')}</select></label>
        <label>${esc(T('Criterion', 'Κριτήριο'))}<select id="dp-x-c">${withFail[0].fit.counts.failed_keys.map(k => `<option value="${esc(k)}">${filterName(k)}</option>`).join('')}</select></label>
        <label>${esc(T('Approved by (name)', 'Εγκρίθηκε από (όνομα)'))}<input id="dp-x-by" maxlength="120"></label><label>${esc(T('Why', 'Γιατί'))}<input id="dp-x-why" maxlength="500"></label>
        <button class="btn" id="dp-x-save">${esc(T('Record the exception', 'Καταγραφή εξαίρεσης'))}</button></div><div id="dp-e4"></div></div>`;
  }
  function picker(o) {
    if (!o.can_write) return '';
    const br = o.briefs; if (!br.length) return `<div class="card dp-noprint"><h3>${esc(T('Make a pack', 'Δημιουργία πακέτου'))}</h3><div class="banner">${esc(T('No locked brief exists in this workspace. Lock a brief in Brief Builder first.', 'Δεν υπάρχει κλειδωμένο brief σε αυτόν τον χώρο εργασίας. Κλειδώστε πρώτα ένα brief στο Brief Builder.'))}</div></div>`;
    const cur = br.find(b => b.id === ui.brief) || br[0], cands = o.candidates.filter(c => c.brief_id === cur.id);
    // The label comes from the shared eligibility rule, never from the funnel stage alone: a rejected player is not offered as a plain "Shortlist" entry.
    const line = (c) => { const el = c.eligibility, rej = el.state === 'rejected', sub = `${esc(c.position || '')} · ${rej ? esc(T('Rejected, not reopened', 'Απορρίφθηκε, δεν άνοιξε ξανά')) + (el.since ? ' ' + esc(String(el.since).slice(0, 10)) : '') + (el.reason ? ': ' + esc(el.reason) : '') : esc(L(ELIGL, el.state)) + ' · ' + esc(L(STAGE, c.stage))}`;
      return `<label data-elig="${esc(el.state)}">${c.can_be_active ? `<input type="checkbox" class="dp-c" value="${esc(c.player_id)}" ${ui.picked.has(c.player_id) ? 'checked' : ''}>` : `<input type="checkbox" class="dp-cmp" value="${esc(c.player_id)}" ${ui.picked.has(c.player_id) ? 'checked' : ''}>`} ${esc(c.name || c.player_id)} <span class="sub">${sub}</span>
        ${c.can_be_active ? '' : `<span class="pill p-red">${esc(T('add as COMPARATOR only: reference, not a candidate', 'προσθήκη ΜΟΝΟ ως ΣΥΓΚΡΙΤΗΣ: αναφορά, όχι υποψήφιος'))}</span>`}</label>`; };
    return `<div class="card dp-noprint"><h3>${esc(T('Make a new pack', 'Δημιουργία νέου πακέτου'))}</h3>
      <div class="sub">${esc(T(`Pick up to ${o.max_finalists} players for one locked brief. An active finalist must be an active target. A rejected player cannot be an active finalist; add them as a comparator, or reopen them with a reason and an owner in Funnel & Decisions. Making a pack again creates a new version.`, `Επιλέξτε έως ${o.max_finalists} παίκτες για ένα κλειδωμένο brief. Ένας ενεργός φιναλίστ πρέπει να είναι ενεργός στόχος. Ένας απορριφθείς παίκτης δεν μπορεί να είναι ενεργός φιναλίστ· προσθέστε τον ως συγκριτή, ή ανοίξτε τον ξανά με λόγο και υπεύθυνο στη Χοάνη & Αποφάσεις. Νέα δημιουργία φτιάχνει νέα έκδοση.`))}</div>
      <div class="rt-ctl"><label>${esc(T('Brief', 'Brief'))} <select id="dp-b">${br.map(b => `<option value="${esc(b.id)}" ${b.id === cur.id ? 'selected' : ''}>${esc(b.title)} (v${b.version})</option>`).join('')}</select></label></div>
      <div class="dp-pick">${cands.length ? cands.map(line).join('') : `<div class="banner">${esc(T('No player on the shortlist of this brief.', 'Κανένας παίκτης στη βραχεία λίστα αυτού του brief.'))}</div>`}</div>
      <div class="row" style="margin-top:6px"><button class="btn" id="dp-make">${esc(T('Make the pack', 'Δημιουργία πακέτου'))}</button></div><div id="dp-e1"></div></div>`;
  }
  PY.register('decisionpack', 'Decision Pack', 70, 'Decide', async () => {
    const o = await api('/decisionpack'), curSum = o.packs.find(x => x.id === ui.pack) || o.packs[0] || null, full = curSum ? await api('/decisionpack/' + encodeURIComponent(curSum.id)) : null;
    PY.shell('decisionpack', `${PY.head(T('Decision Pack', 'Πακέτο Απόφασης'), T('One page for the meeting: up to three finalists for one locked brief, side by side, from records that already exist. There is no overall score and no ranking.', 'Μία σελίδα για τη συνάντηση: έως τρεις φιναλίστ για ένα κλειδωμένο brief, δίπλα-δίπλα, από εγγραφές που υπάρχουν ήδη. Δεν υπάρχει συνολικός βαθμός ούτε κατάταξη.'))}
    <div class="rt-wrap">${o.is_synthetic ? `<div class="row dp-noprint" style="gap:8px">${syn}</div><div class="banner dp-noprint">${esc(T('Synthetic sample: invented players, clubs and records, not real people.', 'Συνθετικό δείγμα: επινοημένοι παίκτες, ομάδες και εγγραφές, όχι πραγματικά πρόσωπα.'))}</div>` : ''}
      ${o.empty ? `<div class="banner">${esc(T('No decision pack has been made in this workspace. A pack needs a locked brief and up to three finalists from its shortlist. Nothing is invented to fill the gap.', 'Δεν έχει δημιουργηθεί πακέτο απόφασης σε αυτόν τον χώρο εργασίας. Ένα πακέτο χρειάζεται κλειδωμένο brief και έως τρεις φιναλίστ από τη βραχεία λίστα του. Δεν επινοείται τίποτα για να καλυφθεί το κενό.'))}</div>` : ''}
      ${picker(o)}
      ${o.packs.length ? `<div class="card dp-noprint"><h3>${esc(T('Saved packs', 'Αποθηκευμένα πακέτα'))} <span class="pill">${o.total}</span></h3>${o.truncated ? `<div class="banner">${esc(T(`Showing ${o.packs.length} of ${o.total} packs (newest first).`, `Εμφανίζονται ${o.packs.length} από ${o.total} πακέτα (τα νεότερα πρώτα).`))}</div>` : ''}
        <table><thead><tr><th>${esc(T('Brief', 'Brief'))}</th><th>${esc(T('Version', 'Έκδοση'))}</th><th>${esc(T('Made', 'Δημιουργήθηκε'))}</th><th>${esc(T('Finalists', 'Φιναλίστ'))}</th><th>${esc(T('Closing call', 'Τελική κρίση'))}</th></tr></thead><tbody>
        ${o.packs.map(x => `<tr class="dp-row-pick" data-id="${esc(x.id)}" style="cursor:pointer;${curSum && x.id === curSum.id ? 'background:rgba(52,211,181,.1)' : ''}"><td>${esc(x.brief.title)} ${x.is_synthetic ? syn : ''}</td><td>${x.version}</td><td>${esc(dt(x.created_at))}<div class="sub">${user(x.created_by)}</div></td><td>${x.finalists.map(f => nm(f.player) + (f.pack_role === 'comparator' ? ' (' + esc(T('comparator', 'συγκριτής')) + ')' : '')).join(', ')}</td><td>${x.calls_total ? esc(T('typed', 'συμπληρώθηκε')) + ' (' + x.calls_total + ')' : unk('not yet', 'όχι ακόμη')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${full ? sheet(full) + outcomeCard(full, o.can_write) + exceptionCard(full, o) + closing(full, o.can_write) + (full.versions.length > 1 ? `<div class="card dp-noprint"><h3>${esc(T('Versions of this pack', 'Εκδόσεις αυτού του πακέτου'))}</h3><div class="sub">${esc(T('Older versions stay as they were.', 'Οι παλαιότερες εκδόσεις μένουν όπως ήταν.'))}</div>${full.versions.map(v => `<div><a href="#" class="dp-ver" data-id="${esc(v.id)}">v${v.version}</a> ${esc(dt(v.created_at))}${v.current ? ' (' + esc(T('shown', 'εμφανίζεται')) + ')' : ''}</div>`).join('')}</div>` : '') : ''}
      <div class="rt-note dp-noprint"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${(full ? full.not_shown : o.not_shown).map((x, i) => `<li>${esc(T(x, (i === 5 && x.startsWith('Deal cost is the scenario') ? OLD_COST_NOTE_EL : NOT_SHOWN_EL[i]) || x))}</li>`).join('')}</ul></div></div>`);
    document.querySelectorAll('.dp-row-pick').forEach(r => { r.onclick = () => { ui.pack = r.dataset.id; PY.render(); }; });
    document.querySelectorAll('.dp-ver').forEach(a => { a.onclick = (e) => { e.preventDefault(); ui.pack = a.dataset.id; PY.render(); }; });
    if ($('#dp-print')) $('#dp-print').onclick = () => window.print();
    // The link is never in the listing: the open route re-decides at this moment and returns it only when a current grant allows it.
    document.querySelectorAll('.dp-open').forEach(b => { b.onclick = async () => { try { const r = await api('/playback/items/' + encodeURIComponent(b.dataset.id) + '/open', {}); if (!r.allow || !r.playable || !/^https?:\/\//i.test(r.link || '')) { alert(r.allow ? r.note : r.detail); return; } window.open(r.link + (r.open_at && r.open_at.ok ? '#t=' + Math.floor(r.open_at.open_at_s) : ''), '_blank', 'noopener,noreferrer'); } catch (e) { alert(e.message); } }; });
    document.querySelectorAll('.dp-req').forEach(b => { b.onclick = async () => { try { await api('/players/' + encodeURIComponent(b.dataset.pid) + '/film-request', {}); PY.render(); } catch (e) { alert(e.message); } }; });
    if ($('#dp-b')) $('#dp-b').onchange = () => { ui.brief = $('#dp-b').value; ui.picked.clear(); PY.render(); };
    document.querySelectorAll('.dp-c, .dp-cmp').forEach(c => { c.onchange = () => { if (c.checked) ui.picked.add(c.value); else ui.picked.delete(c.value); if (ui.picked.size > o.max_finalists) { ui.picked.delete(c.value); c.checked = false; msg($('#dp-e1'), new Error(T(`At most ${o.max_finalists} finalists`, `Το πολύ ${o.max_finalists} φιναλίστ`))); } }; });
    if ($('#dp-make')) $('#dp-make').onclick = async () => { try { const act = [...document.querySelectorAll('.dp-c:checked')].map(c => c.value), cmp = [...document.querySelectorAll('.dp-cmp:checked')].map(c => c.value); const r = await api('/decisionpack', { brief_id: $('#dp-b').value, player_ids: [...act, ...cmp], comparator_ids: cmp }); ui.pack = r.id; ui.picked.clear(); PY.render(); } catch (e) { msg($('#dp-e1'), e); } };
    if ($('#dp-reopen')) $('#dp-reopen').onclick = () => { PY.state.brief = $('#dp-reopen').dataset.brief; localStorage.setItem('pythia_brief', $('#dp-reopen').dataset.brief); };
    if ($('#dp-out-save')) $('#dp-out-save').onclick = async () => { try { await api('/decisionpack/' + encodeURIComponent(full.id) + '/outcome', { outcome: 'return_to_search', reason: $('#dp-out-why').value }); PY.render(); } catch (e) { msg($('#dp-e3'), e); } };
    if ($('#dp-x-p')) { $('#dp-x-p').onchange = () => { const fails = ($('#dp-x-p').selectedOptions[0].dataset.fail || '').split(',').filter(Boolean); $('#dp-x-c').innerHTML = fails.map(k => `<option value="${k}">${esc((FILTER[k] || [k, k])[PY.lang() === 'el' ? 1 : 0])}</option>`).join(''); };
      $('#dp-x-save').onclick = async () => { try { await api('/briefs/' + encodeURIComponent(full.brief.id) + '/exceptions', { player_id: $('#dp-x-p').value, criterion: $('#dp-x-c').value, approved_by: $('#dp-x-by').value, reason: $('#dp-x-why').value }); $('#dp-e4').innerHTML = `<div class="banner">${esc(T('Exception recorded. Make a new pack version to show it.', 'Η εξαίρεση καταγράφηκε. Δημιουργήστε νέα έκδοση πακέτου για να εμφανιστεί.'))}</div>`; } catch (e) { msg($('#dp-e4'), e); } }; }
    if ($('#dp-save')) $('#dp-save').onclick = async () => { try { await api('/decisionpack/' + encodeURIComponent(full.id) + '/call', { watch_player_id: $('#dp-w').value, why: $('#dp-why').value, evidence_change: $('#dp-chg').value }); PY.render(); } catch (e) { msg($('#dp-e2'), e); } };
  });
})();
