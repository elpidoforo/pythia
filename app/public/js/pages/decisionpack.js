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
@media print{html,body{background:#fff!important;color:#111!important}.side,.dp-noprint,.btn,.top .syn,nav,header .tabs{display:none!important}.screen{width:auto;height:auto;display:block;overflow:visible;background:#fff!important}.main{overflow:visible;padding:0}
.card,.rt-note,.banner{background:#fff!important;border:1px solid #999!important;color:#111!important;backdrop-filter:none;box-shadow:none}.sub,.dp-sheet th.dp-row,.mut{color:#333!important}.pill,.syn,.dp-chip{color:#111!important;border-color:#777!important;background:#fff!important}
.dp-unk{color:#111!important;font-style:italic}.dp-print-head{display:block;border-bottom:2px solid #111;margin-bottom:8px;padding-bottom:4px;font-size:12px}.dp-sheet tr{break-inside:avoid}.dp-sheet th,.dp-sheet td{border-bottom:1px solid #999!important;font-size:11px}h1,h2,h3{color:#111!important}.dp-call-entry{break-inside:avoid;border-top:1px solid #999}@page{size:A4 landscape;margin:12mm}}`;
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
    get_playable_link: ['Clips exist but none has a link: get a playable link.', 'Υπάρχουν κλιπ αλλά κανένα δεν έχει σύνδεσμο: βρείτε σύνδεσμο αναπαραγωγής.'], review_for_decision: ['Review and decide whether to approach.', 'Επανεξέταση και απόφαση για προσέγγιση.'], follow_up_approach: ['Follow up the approach.', 'Παρακολούθηση της προσέγγισης.'], continue_negotiation: ['Continue the negotiation.', 'Συνέχιση της διαπραγμάτευσης.'] };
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
  const NOT_SHOWN_EL = ['Σκόπιμα δεν υπάρχει συνολικός βαθμός, κατάταξη ή "καλύτερος παίκτης" σε αυτό το πακέτο. Οι φιναλίστ παρατίθενται με βάση το id του παίκτη, όχι την προτίμηση.', 'Το "δεν τεκμηριώνεται" για δύναμη ή ανησυχία σημαίνει ότι καμία αποθηκευμένη εγγραφή δεν πληροί τα κριτήρια. Δεν σημαίνει ότι δεν υπάρχει.',
    'Δύναμη μετράει μόνο όταν η κρίση του Προφίλ Τεκμηρίωσης για μια μετρική είναι "πάνω από τον μέσο όρο"· ανησυχία μετρικής μόνο όταν είναι "κάτω από τον μέσο όρο". Το "δεν ξεχωρίζει από τον μέσο όρο" και τα "ανεπαρκή λεπτά" δεν μετράνε ούτε ως δύναμη ούτε ως ανησυχία.', 'Το άγνωστο εμφανίζεται ως άγνωστο. Άγνωστος μισθός, τίμημα, ηλικία ή ημερομηνία δεν αντιμετωπίζεται ποτέ ως μηδέν ή ως επιτυχία.',
    'Εύρος τιμημάτων: γνωστές μεταγραφές για την ίδια θέση και ηλικιακή ζώνη συν ή πλην 3 ετών, μόνο όταν υπάρχουν τουλάχιστον 10 γνωστά τιμήματα. Τα άγνωστα τιμήματα παραλείπονται, άρα το εύρος γέρνει προς τις γνωστές συμφωνίες. Δεν αποθηκεύεται ζητούμενο τίμημα ανά παίκτη, άρα το τίμημα δεν ελέγχεται ανά παίκτη.',
    'Το κόστος συμφωνίας είναι το σενάριο του lib/deal.js: τα όρια και οι όροι του brief συν τον αποθηκευμένο μισθό του παίκτη. Είναι αριθμητική πάνω σε αυτά τα στοιχεία, όχι προσφορά ή ζητούμενο τίμημα. Αν λείπει δεδομένο, το σύνολο μένει άγνωστο, ποτέ μηδέν. Αν το brief δεν έχει τύπο συμφωνίας, δεν εμφανίζεται σενάριο.',
    'Κλιπ προς αναπαραγωγή: ένα κλιπ θεωρείται αναπαραγώσιμο όταν έχει αποθηκευμένο σύνδεσμο. Το Pythia δεν ανοίγει ούτε ελέγχει βίντεο και ένας σύνδεσμος μπορεί να είναι παλιός.',
    'Η διαφωνία σκάουτ συγκρίνει την τελευταία γνώμη κάθε προσώπου στο αρχείο αποφάσεων (προτάθηκε ή απορρίφθηκε) και στις κρίσεις βίντεο (pass, watch, reject). Οι άλλες καταστάσεις (παρουσιάστηκε, προσέγγιση, υπογράφηκε) είναι ενέργειες, όχι γνώμες, και παραλείπονται.',
    'Τα τρία τελικά πεδία (ποιον να παρακολουθήσουμε, γιατί, τι θα άλλαζε την κρίση) τα πληκτρολογεί άνθρωπος. Το Pythia δεν τα προτείνει ούτε τα συμπληρώνει. Κάθε καταχώριση διατηρείται· η νέα προστίθεται δίπλα στις προηγούμενες.',
    'Ένα αποθηκευμένο πακέτο δεν αλλάζει ποτέ. Η νέα δημιουργία φτιάχνει νέα έκδοση από τις εγγραφές όπως είναι τότε· η παλιά έκδοση μένει όπως ήταν, με τον κατακερματισμό περιεχομένου της.',
    'Παίκτης που έχει επισημανθεί ως ανήλικος εμφανίζεται μόνο με αρχικά και η ηλικία, ο μισθός και τα τιμήματα για αυτόν αποκρύπτονται, εκτός αν ο ρόλος σας βλέπει ανηλίκους (αθλητικός διευθυντής).',
    'Χωρίς το δικαίωμα player.view (admin) δεν εμφανίζονται ονόματα, θέσεις, τιμές ή ελεύθερο κείμενο, μόνο καταστάσεις και μετρήσεις. Οι αμοιβές απαιτούν fees.view. Οι τίτλοι εργασιών απαιτούν assignments.view.'];
  const metricLine = (m) => `${mlabel(m)} <span class="sub">(${esc(L(VERDICT, m.verdict_code))}${m.minutes != null ? ', ' + esc(m.minutes) + ' ' + esc(T('minutes', 'λεπτά')) : ''})</span>`;

  function fitCell(f) {
    const c = f.fit.counts, names = (keys) => keys.map(k => chip(filterName(k))).join('');
    const reasonNote = f.fit.filters.some(x => x.status === 'withheld') ? `<div class="sub">${esc(T('A filter is withheld for your role (fees), so it counts as unknown here.', 'Ένα φίλτρο αποκρύπτεται για τον ρόλο σας (αμοιβές), άρα μετράει ως άγνωστο εδώ.'))}</div>` : '';
    return `<div><b>${c.met}</b> ${esc(T('met', 'ικανοποιούνται'))} · <b>${c.failed}</b> ${esc(T('failed', 'αποτυγχάνουν'))} · <b>${c.unknown}</b> ${esc(T('unknown', 'άγνωστα'))}</div>
      ${c.failed ? `<div class="sub">${esc(T('Failed', 'Αποτυχία'))}: ${names(c.failed_keys)}</div>` : ''}${c.unknown ? `<div class="sub">${esc(T('Unknown', 'Άγνωστα'))}: ${names(c.unknown_keys)}</div>` : ''}
      ${c.not_checked ? `<div class="sub">${esc(T('Not checkable per player', 'Δεν ελέγχεται ανά παίκτη'))}: ${names(c.not_checked_keys)}</div>` : ''}${reasonNote}`;
  }
  function costCell(f) {
    const c = f.cost;
    if (c.withheld) return unk(c.reason_code === 'minor' ? 'withheld for minors' : 'withheld: needs the fees permission', c.reason_code === 'minor' ? 'αποκρύπτεται για ανηλίκους' : 'αποκρύπτεται: απαιτεί δικαίωμα αμοιβών');
    const sc = c.scenario, parts = [];
    if (sc) parts.push(`<div>${esc(T(sc.deal_type === 'loan' ? 'Loan' : 'Purchase', sc.deal_type === 'loan' ? 'Δανεισμός' : 'Αγορά'))}: ${esc(T('total commitment', 'συνολική δέσμευση'))} ${sc.total_commitment_eur === 'unknown' ? unk() : esc(eur(sc.total_commitment_eur))}</div>
      <div class="sub">${esc(T('first-year cash', 'μετρητά πρώτου έτους'))} ${sc.first_year_cash_eur === 'unknown' ? unk() : esc(eur(sc.first_year_cash_eur))}</div>${sc.unknown_inputs.length ? `<div class="sub">${esc(T('Missing input', 'Λείπει'))}: ${esc(sc.unknown_inputs.join(', '))}</div>` : ''}`);
    else parts.push(`<div class="sub">${esc(T('No deal type in the brief, so no scenario.', 'Δεν υπάρχει τύπος συμφωνίας στο brief, άρα δεν υπάρχει σενάριο.'))}</div>`);
    parts.push(`<div>${esc(T('Stored wage', 'Αποθηκευμένος μισθός'))}: ${c.wage.known ? esc(eur(c.wage.eur_per_year)) + ' ' + esc(T('a year', 'ετησίως')) : unk()}</div>`);
    const r = c.fee.range_eur;
    parts.push(r ? `<div>${esc(T('Market fee range', 'Εύρος τιμημάτων αγοράς'))}: ${esc(eur(r.low))} - ${esc(eur(r.high))} <span class="sub">(${esc(T('middle', 'μέσο'))} ${esc(eur(r.mid))}; ${esc(c.fee.basis.disclosed)} ${esc(T('disclosed fees', 'γνωστά τιμήματα'))})</span></div>`
      : `<div>${esc(T('Market fee range', 'Εύρος τιμημάτων αγοράς'))}: ${unk()}</div>`);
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
    if (c.kind === 'no_playable_link') return esc(T('Clips exist but none has a playable link.', 'Υπάρχουν κλιπ αλλά κανένα δεν έχει σύνδεσμο αναπαραγωγής.'));
    const txt = c.reason_withheld ? unk('text withheld for your role', 'κείμενο κρυφό για τον ρόλο σας') : esc([c.reason, c.objection].filter(Boolean).join(' / ') || '-');
    return `${esc(T('Recorded', 'Καταγράφηκε'))} ${esc(L(DSTATE, c.state))} <span class="sub">${esc(dt(c.ts))}, ${user(c.by)}${c.superseded ? ', ' + esc(T('later reopened', 'επαναλήφθηκε αργότερα')) : ''}</span>: ${txt}`;
  }
  function concernCell(f) {
    const c = f.concern;
    if (c.code !== 'recorded') return `<div>${esc(T('None established', 'Δεν τεκμηριώνεται'))}</div><div class="sub">${esc(T('No recorded objection, below-average metric or film gap.', 'Καμία καταγεγραμμένη ένσταση, μετρική κάτω του μέσου ή έλλειψη βίντεο.'))}</div>`;
    return `<div>${concernLine(c.headline)}</div>${c.items.length > 1 ? `<details><summary class="sub">${esc(T(`${c.items.length - 1} more`, `${c.items.length - 1} ακόμη`))}</summary><ul>${c.items.slice(1).map(x => `<li>${concernLine(x)}</li>`).join('')}</ul></details>` : ''}`;
  }
  function filmCell(f) {
    const c = f.clips;
    return `<div><b>${c.count}</b> ${esc(T('clips', 'κλιπ'))} · <b>${c.with_link}</b> ${esc(T('with a link', 'με σύνδεσμο'))}</div><div class="sub">${esc(c.any_link ? T('At least one clip can be played.', 'Τουλάχιστον ένα κλιπ μπορεί να αναπαραχθεί.') : T('No clip has a playable link.', 'Κανένα κλιπ δεν έχει σύνδεσμο αναπαραγωγής.'))}</div>
      ${c.refs.length ? `<div class="sub">${c.refs.map(r => chip(esc(r.clip_ref) + (r.has_link ? ' (' + esc(T('link', 'σύνδεσμος')) + ')' : ''))).join('')}</div>` : ''}`;
  }
  function scoutCell(f) {
    const s = f.scouts;
    return `<div>${esc(L(SCOUT, s.code))}</div>${s.opinions.length ? `<ul class="sub">${s.opinions.map(o => `<li>${user(o.by)}: ${esc(L(STANCE, o.stance))} <span class="sub">(${esc(o.source === 'video_verdict' ? T('video verdict', 'κρίση βίντεο') : T('decision log', 'αρχείο αποφάσεων'))}, ${esc(dt(o.ts))})</span>${o.reason ? ' - ' + esc(o.reason) : ''}</li>`).join('')}</ul>` : ''}`;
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
      <table><thead><tr><th class="dp-row"></th>${p.finalists.map((f, i) => `<th>${esc(T('Finalist', 'Φιναλίστ'))} ${i + 1}</th>`).join('')}</tr></thead><tbody>
        ${row(T('Player', 'Παίκτης'), whoCell)}${row(T('Fit with the brief', 'Ταίριασμα με το brief'), fitCell)}${row(T('Deal cost', 'Κόστος συμφωνίας'), costCell)}${row(T('One strength', 'Μία δύναμη'), strengthCell)}${row(T('One concern', 'Μία ανησυχία'), concernCell)}
        ${row(T('Playable film', 'Βίντεο προς αναπαραγωγή'), filmCell)}${row(T('Scout disagreement', 'Διαφωνία σκάουτ'), scoutCell)}${row(T('Next action', 'Επόμενη ενέργεια'), actionCell)}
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
  function picker(o) {
    if (!o.can_write) return '';
    const br = o.briefs; if (!br.length) return `<div class="card dp-noprint"><h3>${esc(T('Make a pack', 'Δημιουργία πακέτου'))}</h3><div class="banner">${esc(T('No locked brief exists in this workspace. Lock a brief in Brief Builder first.', 'Δεν υπάρχει κλειδωμένο brief σε αυτόν τον χώρο εργασίας. Κλειδώστε πρώτα ένα brief στο Brief Builder.'))}</div></div>`;
    const cur = br.find(b => b.id === ui.brief) || br[0], cands = o.candidates.filter(c => c.brief_id === cur.id);
    return `<div class="card dp-noprint"><h3>${esc(T('Make a new pack', 'Δημιουργία νέου πακέτου'))}</h3>
      <div class="sub">${esc(T(`Pick up to ${o.max_finalists} finalists from the funnel shortlist of one locked brief. Making a pack again creates a new version.`, `Επιλέξτε έως ${o.max_finalists} φιναλίστ από τη βραχεία λίστα ενός κλειδωμένου brief. Νέα δημιουργία φτιάχνει νέα έκδοση.`))}</div>
      <div class="rt-ctl"><label>${esc(T('Brief', 'Brief'))} <select id="dp-b">${br.map(b => `<option value="${esc(b.id)}" ${b.id === cur.id ? 'selected' : ''}>${esc(b.title)} (v${b.version})</option>`).join('')}</select></label></div>
      <div class="dp-pick">${cands.length ? cands.map(c => `<label><input type="checkbox" class="dp-c" value="${esc(c.player_id)}" ${ui.picked.has(c.player_id) ? 'checked' : ''}> ${esc(c.name || c.player_id)} <span class="sub">${esc(c.position || '')} · ${esc(L(STAGE, c.stage))}</span></label>`).join('') : `<div class="banner">${esc(T('No player on the shortlist of this brief.', 'Κανένας παίκτης στη βραχεία λίστα αυτού του brief.'))}</div>`}</div>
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
        ${o.packs.map(x => `<tr class="dp-row-pick" data-id="${esc(x.id)}" style="cursor:pointer;${curSum && x.id === curSum.id ? 'background:rgba(52,211,181,.1)' : ''}"><td>${esc(x.brief.title)} ${x.is_synthetic ? syn : ''}</td><td>${x.version}</td><td>${esc(dt(x.created_at))}<div class="sub">${user(x.created_by)}</div></td><td>${x.finalists.map(f => nm(f.player)).join(', ')}</td><td>${x.calls_total ? esc(T('typed', 'συμπληρώθηκε')) + ' (' + x.calls_total + ')' : unk('not yet', 'όχι ακόμη')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${full ? sheet(full) + closing(full, o.can_write) + (full.versions.length > 1 ? `<div class="card dp-noprint"><h3>${esc(T('Versions of this pack', 'Εκδόσεις αυτού του πακέτου'))}</h3><div class="sub">${esc(T('Older versions stay as they were.', 'Οι παλαιότερες εκδόσεις μένουν όπως ήταν.'))}</div>${full.versions.map(v => `<div><a href="#" class="dp-ver" data-id="${esc(v.id)}">v${v.version}</a> ${esc(dt(v.created_at))}${v.current ? ' (' + esc(T('shown', 'εμφανίζεται')) + ')' : ''}</div>`).join('')}</div>` : '') : ''}
      <div class="rt-note dp-noprint"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${(full ? full.not_shown : o.not_shown).map((x, i) => `<li>${esc(T(x, NOT_SHOWN_EL[i] || x))}</li>`).join('')}</ul></div></div>`);
    document.querySelectorAll('.dp-row-pick').forEach(r => { r.onclick = () => { ui.pack = r.dataset.id; PY.render(); }; });
    document.querySelectorAll('.dp-ver').forEach(a => { a.onclick = (e) => { e.preventDefault(); ui.pack = a.dataset.id; PY.render(); }; });
    if ($('#dp-print')) $('#dp-print').onclick = () => window.print();
    if ($('#dp-b')) $('#dp-b').onchange = () => { ui.brief = $('#dp-b').value; ui.picked.clear(); PY.render(); };
    document.querySelectorAll('.dp-c').forEach(c => { c.onchange = () => { if (c.checked) ui.picked.add(c.value); else ui.picked.delete(c.value); if (ui.picked.size > o.max_finalists) { ui.picked.delete(c.value); c.checked = false; msg($('#dp-e1'), new Error(T(`At most ${o.max_finalists} finalists`, `Το πολύ ${o.max_finalists} φιναλίστ`))); } }; });
    if ($('#dp-make')) $('#dp-make').onclick = async () => { try { const r = await api('/decisionpack', { brief_id: $('#dp-b').value, player_ids: [...document.querySelectorAll('.dp-c:checked')].map(c => c.value) }); ui.pack = r.id; ui.picked.clear(); PY.render(); } catch (e) { msg($('#dp-e1'), e); } };
    if ($('#dp-save')) $('#dp-save').onclick = async () => { try { await api('/decisionpack/' + encodeURIComponent(full.id) + '/call', { watch_player_id: $('#dp-w').value, why: $('#dp-why').value, evidence_change: $('#dp-chg').value }); PY.render(); } catch (e) { msg($('#dp-e2'), e); } };
  });
})();
