// Evidence Profile: for one player, each stored per-90 metric as raw value, minutes behind it, a shrunken estimate with an interval, and a plain verdict.
// No overall rating on purpose. Synthetic sample in the demo workspace; a real workspace shows an honest empty state.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { id: null, other: '', level: 0.9, min: 450 };
  const MET = { m_prog_passes: ['Progressive passes /90', 'Προωθητικές πάσες /90'], m_aerials_won: ['Aerials won /90', 'Κερδισμένα αεροπορικά /90'], m_def_actions: ['Defensive actions /90', 'Αμυντικές ενέργειες /90'], m_final_third_passes: ['Final-third passes /90', 'Πάσες τελευταίου τρίτου /90'], m_av90: ['Action value /90 (AV90)', 'Αξία ενεργειών /90 (AV90)'] };
  const VERDICT = { above: ['Above average', 'Πάνω από τον μέσο όρο', 'p-teal'], below: ['Below average', 'Κάτω από τον μέσο όρο', 'p-red'], indistinguishable: ['Cannot be told apart from average', 'Δεν ξεχωρίζει από τον μέσο όρο', 'p-gold'], insufficient_minutes: ['Insufficient minutes', 'Ανεπαρκή λεπτά', 'p-violet'], unknown: ['Unknown', 'Άγνωστο', 'p-gold'] };
  const COMPARE = { cannot_separate: ['Cannot be separated', 'Δεν μπορούν να διαχωριστούν', 'p-gold'], separated: ['Intervals do not overlap', 'Τα διαστήματα δεν επικαλύπτονται', 'p-teal'] };
  const pill = (m, k) => { const e = m[k]; return e ? `<span class="pill ${e[2]}">${esc(T(e[0], e[1]))}</span>` : esc(k); };
  const mlabel = (k, fallback) => (MET[k] ? T(MET[k][0], MET[k][1]) : fallback || k);
  const f2 = (v) => (v == null ? `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>` : Number(v).toFixed(2));
  const nm = (p) => (p.name ? esc(p.name) : esc(p.id) + ` <span class="sub">${esc(T('name hidden for your role', 'όνομα κρυφό για τον ρόλο σας'))}</span>`);
  // Server reasons are English; the common patterns get Greek here, anything else is shown as sent.
  // Greek is a machine draft: a native Greek-speaking scout must review it in context before it is called reviewed. Unknown text stays English.
  const RS = [
    [/^research method \(idea from Mahmudlu/, () => 'μέθοδος έρευνας (ιδέα από Mahmudlu et al. arXiv 2511.23072 και Andorra and Goebel arXiv 2412.05911· δεν δημοσιεύθηκε κώδικας, επαναϋλοποιήθηκε από τη γενική μέθοδο, οι εξισώσεις δεν έχουν επαληθευτεί με τις εργασίες)'],
    [/^no stored value for this metric/, () => 'Δεν υπάρχει αποθηκευμένη τιμή για αυτή τη μετρική (άγνωστο, όχι μηδέν): δεν γίνεται εκτίμηση.'],
    [/^(\d+) minutes is below the (\d+) minute threshold/, (m) => `${m[1]} λεπτά είναι κάτω από το όριο των ${m[2]} λεπτών: εμφανίζεται η ακατέργαστη τιμή, χωρίς εκτίμηση ή κρίση.`],
    [/^group prior not fitted: only (\d+) players with this metric in the group; need (\d+)/, (m) => `Το προηγούμενο της ομάδας δεν προσαρμόστηκε: μόνο ${m[1]} παίκτες με αυτή τη μετρική στην ομάδα· χρειάζονται ${m[2]}.`],
    [/^group prior not fitted: only (\d+) players in the group have two seasons/, (m) => `Το προηγούμενο της ομάδας δεν προσαρμόστηκε: μόνο ${m[1]} παίκτες έχουν δύο σεζόν για να εκτιμηθεί ο θόρυβος.`],
    [/^group prior not fitted: group spread is no larger/, () => 'Το προηγούμενο της ομάδας δεν προσαρμόστηκε: η διασπορά της ομάδας δεν είναι μεγαλύτερη από τον θόρυβο μεταξύ σεζόν, άρα δεν εφαρμόζεται συρρίκνωση.'],
    [/^group prior not fitted/, () => 'Το προηγούμενο της ομάδας δεν προσαρμόστηκε, άρα δεν εφαρμόζεται συρρίκνωση.'],
    [/^This player has no season row/, () => 'Ο παίκτης δεν έχει γραμμή σεζόν, άρα δεν εμφανίζεται προφίλ (άγνωστο, όχι μηδέν).'],
    [/^at least one player has no interval/, () => 'Τουλάχιστον ένας παίκτης δεν έχει διάστημα για αυτή τη μετρική (άγνωστο ή πολύ λίγα λεπτά).'],
    [/^The two players are in different position/, () => 'Οι δύο παίκτες ανήκουν σε διαφορετική θέση ή κατηγορία πρωταθλήματος, άρα ο καθένας συρρικνώνεται προς διαφορετικό μέσο όρο· η σύγκριση γίνεται στην κλίμακα ανά 90 και αγνοεί τη δύναμη του πρωταθλήματος.'],
    [/^Nothing is shown for this workspace/, () => 'Τίποτα δεν εμφανίζεται για αυτόν τον χώρο εργασίας. Η μέθοδος δεν έχει επικυρωθεί σε πραγματικά δεδομένα και δεν έχει επιβεβαιωθεί πάροχος στατιστικών για την Κύπρο, άρα δεν υπολογίζεται προφίλ. Δεν επινοείται τίποτα για να γεμίσει το κενό.'],
    [/^There is deliberately no overall rating/, () => 'Σκόπιμα δεν υπάρχει συνολική βαθμολογία, σύνολο ή κατάταξη παικτών. Κάθε μετρική κρίνεται χωριστά.'],
    [/^The model is normal-normal/, () => 'Το μοντέλο είναι κανονικό-κανονικό σε ρυθμούς ανά 90: ο παίκτης έχει ένα πραγματικό επίπεδο ανά μετρική, οι παρατηρήσεις έχουν θόρυβο που κλιμακώνεται με 1 / λεπτά, και η ομάδα με την ίδια θέση και πρωτάθλημα μοιράζεται ένα προηγούμενο. Το προηγούμενο προσαρμόζεται από αυτή τη δεξαμενή με απλές ροπές, χωρίς επικύρωση σε πραγματικά δεδομένα.'],
    [/^Season-to-season change/, () => 'Η αλλαγή του πραγματικού επιπέδου από σεζόν σε σεζόν μετράει ως θόρυβος, άρα τα διαστήματα μπορεί να είναι πλατύτερα από όσο χρειάζεται. Ο μέσος και οι διασπορές της δεξαμενής θεωρούνται γνωστοί, άρα τα διαστήματα είναι λίγο στενά.'],
    [/^"Cannot be told apart/, () => '"Δεν ξεχωρίζει από τον μέσο όρο" σημαίνει ότι το διάστημα περιέχει τον μέσο όρο της ομάδας. Δεν σημαίνει ότι ο παίκτης είναι μέσος.'],
    [/^A shrunken estimate/, () => 'Η εκτίμηση με συρρίκνωση είναι προσεκτική εικασία, όχι μέτρηση. Τραβιέται προς τον μέσο όρο της ομάδας περισσότερο όπου τα λεπτά είναι λίγα.'],
    [/^Comparing two players/, () => 'Σύγκριση δύο παικτών: διαστήματα που επικαλύπτονται σημαίνουν ότι δεν μπορούν να διαχωριστούν. Η μη επικάλυψη είναι χονδρικός έλεγχος, όχι στατιστικός έλεγχος σημαντικότητας, και κανείς δεν κατατάσσεται.'],
    [/^Groups are position by league tier/, () => 'Οι ομάδες είναι θέση ανά κατηγορία πρωταθλήματος· η δύναμη του πρωταθλήματος μέσα στην κατηγορία αγνοείται.'],
    [/^The five metrics are outfield/, () => 'Οι πέντε μετρικές είναι αριθμοί ανά 90 για παίκτες πεδίου, άρα διαβάστε τους τερματοφύλακες με προσοχή. Σεζόν χωρίς αποθηκευμένες μετρικές παραλείπεται: άγνωστο, όχι μηδέν.'],
    [/^Minutes needed for a narrower/, () => 'Τα λεπτά για στενότερο διάστημα αφορούν μόνο το πλάτος· το επίπεδο του παίκτη, άρα και η κρίση, μπορεί να πάει προς οποιαδήποτε κατεύθυνση.'],
    [/^A player flagged as a minor/, () => 'Παίκτης που σημειώνεται ως ανήλικος εμφανίζεται μόνο με αρχικά, εκτός αν ο ρόλος σας μπορεί να βλέπει ανηλίκους (αθλητικός διευθυντής). Ο διαχειριστής δεν βλέπει ονόματα.'],
    [/^A player whose seasons span more than one league tier/, () => 'Παίκτης με σεζόν σε περισσότερες από μία κατηγορίες πρωταθλήματος συγκεντρώνεται και συγκρίνεται με βάση την κατηγορία της τελευταίας σεζόν μόνο· οι προηγούμενες σεζόν σε άλλη κατηγορία μετράνε στα λεπτά και στην ακατέργαστη τιμή. Ένα τέτοιο προφίλ σημαίνεται ως "μικτές κατηγορίες".'],
    [/^Per-player rows and values need the player.view permission\. A role/, () => 'Οι γραμμές και οι τιμές ανά παίκτη απαιτούν το δικαίωμα player.view. Ρόλος χωρίς αυτό βλέπει μόνο την περιγραφή της μεθόδου, χωρίς κωδικούς παικτών, θέσεις ή αριθμούς.'],
    [/^Per-player values need the player.view permission; your role/, () => 'Οι τιμές ανά παίκτη απαιτούν το δικαίωμα player.view· ο ρόλος σας δεν το έχει, άρα δεν εμφανίζονται γραμμές, κωδικοί, θέσεις ή αριθμοί παικτών (άγνωστο σε εσάς, όχι μηδέν).'],
    [/^Not validated on real football data/, () => 'Δεν έχει επικυρωθεί σε πραγματικά δεδομένα ποδοσφαίρου. Το δείγμα εδώ είναι συνθετικό.'],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() === 'el') for (const [re, fn] of RS) { const m = re.exec(x); if (m) return fn(m); } return x; };
  PY.greek = PY.greek || {}; PY.greek.evidenceprofile = trs;

  // Interval bar as inline SVG. Each row has its own scale. Line = interval, filled dot = shrunken estimate, hollow ring = raw value, dashed vertical = group mean.
  function bar(m) {
    const W = 300, H = 34, PAD = 10; if (m.shrunk == null) { if (m.raw == null) return `<span class="sub">-</span>`; return `<span class="sub">${esc(T('raw only', 'μόνο ακατέργαστη'))}</span>`; }
    const vals = [m.lower, m.upper, m.raw, m.pool_mean], lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1, x = (v) => PAD + (W - 2 * PAD) * (v - lo) / span;
    const title = T(`${Math.round(m.level * 100)}% interval ${m.lower.toFixed(2)} to ${m.upper.toFixed(2)}; estimate ${m.shrunk.toFixed(2)}; raw ${m.raw.toFixed(2)}; group mean ${m.pool_mean.toFixed(2)}`, `Διάστημα ${Math.round(m.level * 100)}% ${m.lower.toFixed(2)} έως ${m.upper.toFixed(2)}· εκτίμηση ${m.shrunk.toFixed(2)}· ακατέργαστη ${m.raw.toFixed(2)}· μέσος ομάδας ${m.pool_mean.toFixed(2)}`);
    return `<svg role="img" aria-label="${esc(title)}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><title>${esc(title)}</title>
      <line x1="${x(m.pool_mean)}" x2="${x(m.pool_mean)}" y1="2" y2="${H - 2}" stroke="var(--mut)" stroke-width="1.5" stroke-dasharray="3 3"/>
      <line x1="${x(m.lower)}" x2="${x(m.upper)}" y1="${H / 2}" y2="${H / 2}" stroke="var(--teal)" stroke-width="4" stroke-linecap="round" opacity=".55"/>
      <line x1="${x(m.lower)}" x2="${x(m.lower)}" y1="${H / 2 - 6}" y2="${H / 2 + 6}" stroke="var(--teal)" stroke-width="2"/><line x1="${x(m.upper)}" x2="${x(m.upper)}" y1="${H / 2 - 6}" y2="${H / 2 + 6}" stroke="var(--teal)" stroke-width="2"/>
      <circle cx="${x(m.raw)}" cy="${H / 2}" r="5" fill="none" stroke="var(--gold)" stroke-width="2"/><circle cx="${x(m.shrunk)}" cy="${H / 2}" r="3.5" fill="var(--teal)"/></svg>`;
  }
  const legend = () => `<div class="sub" style="margin-top:6px">${esc(T('Bar: line = interval, filled dot = shrunken estimate, ring = raw value, dashed line = group mean. Each row has its own scale.', 'Μπάρα: γραμμή = διάστημα, γεμάτη κουκκίδα = εκτίμηση με συρρίκνωση, δαχτυλίδι = ακατέργαστη τιμή, διακεκομμένη = μέσος ομάδας. Κάθε γραμμή έχει δική της κλίμακα.'))}</div>`;
  function profile(r) {
    if (r.empty) return `<div class="banner">${esc(trs(r.empty_note))}</div>`;
    if (r.withheld) return `<div class="banner">${esc(trs(r.reason))}</div>`;
    if (r.abstain) return `<div class="banner">${esc(T('Abstains', 'Δεν υπολογίστηκε'))}: ${esc(trs(r.reason))}</div>`;
    const pc = Math.round(r.level * 100);
    const flags = (r.mixed_tiers ? `<div class="banner">${esc(T('Mixed tiers: this player has seasons in more than one league tier. The comparison pool is chosen by the tier of the latest season only.', 'Μικτές κατηγορίες: ο παίκτης έχει σεζόν σε περισσότερες από μία κατηγορίες πρωταθλήματος. Η δεξαμενή σύγκρισης επιλέγεται μόνο από την κατηγορία της τελευταίας σεζόν.'))}</div>` : '') + (r.truncated ? `<div class="banner">${esc(T('Truncated: the data limit cut some season rows, so the pools and this profile may be incomplete.', 'Περικοπή: το όριο δεδομένων έκοψε γραμμές σεζόν, άρα οι δεξαμενές και αυτό το προφίλ μπορεί να είναι ελλιπή.'))}</div>` : '');
    const okN = r.metrics.filter(m => m.verdict_code !== 'insufficient_minutes' && m.minutes != null && m.minutes >= r.min_minutes).length, peers = Math.max(0, ...r.metrics.map(m => m.group_n || 0));
    const scopeLine = `<div class="sub" data-min-scope="player" style="margin-top:4px"><b>${esc(T('Minimum minutes', 'Ελάχιστα λεπτά'))}: ${r.min_minutes}.</b> ${esc(T('It applies to this player\'s own minutes behind each metric, not to the peer group (' + peers + ' players in the pool, all counted). Below it, no estimate or verdict is shown. ' + okN + ' of ' + r.metrics.length + ' metrics meet it.', 'Ισχύει για τα δικά τους λεπτά του παίκτη πίσω από κάθε μετρική, όχι για την ομάδα αναφοράς (' + peers + ' παίκτες στη δεξαμενή, όλοι μετρούν). Κάτω από αυτό δεν εμφανίζεται εκτίμηση ή κρίση. ' + okN + ' από ' + r.metrics.length + ' μετρικές το πληρούν.'))}</div>`;
    return `${flags}<div class="sub">${nm(r.player)} · ${esc(r.player.position || '')} · ${esc(r.player.league_group || '')}. ${esc(T('Compared with the pool of players in the same position and league group.', 'Σύγκριση με τη δεξαμενή παικτών της ίδιας θέσης και κατηγορίας πρωταθλήματος.'))}</div>${scopeLine}
    <table style="margin-top:8px"><thead><tr><th>${esc(T('Metric', 'Μετρική'))}</th><th class="rt-num">${esc(T('Raw', 'Ακατέργαστη'))}</th><th class="rt-num">${esc(T('Minutes', 'Λεπτά'))}</th><th class="rt-num">${esc(T('Estimate', 'Εκτίμηση'))}</th><th>${esc(T(pc + '% interval', 'Διάστημα ' + pc + '%'))}</th><th>${esc(T('Verdict', 'Κρίση'))}</th></tr></thead><tbody>
    ${r.metrics.map(m => `<tr><td>${esc(mlabel(m.key, m.label))}<div class="sub">${esc(T(m.coverage, covEl(m)))}</div></td><td class="rt-num">${f2(m.raw)}</td><td class="rt-num">${m.minutes == null ? `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>` : m.minutes}</td>
      <td class="rt-num">${m.shrunk == null ? '-' : f2(m.shrunk) + `<div class="sub">${esc(T('data weight', 'βάρος δεδομένων'))} ${Math.round(m.weight_on_data * 100)}%</div>`}</td><td>${bar(m)}${m.shrunk == null ? '' : `<div class="sub">${f2(m.lower)} – ${f2(m.upper)}</div>`}</td>
      <td>${pill(VERDICT, m.verdict_code)}${m.reason ? `<div class="sub">${esc(trs(m.reason))}</div>` : ''}${m.minutes_to_halve != null ? `<div class="sub"><b>${esc(T('What would change this', 'Τι θα το άλλαζε'))}:</b> ${esc(halveText(m))}</div>` : m.minutes_to_threshold != null ? `<div class="sub"><b>${esc(T('What would change this', 'Τι θα το άλλαζε'))}:</b> ${esc(T(`${m.minutes_to_threshold} more minutes would reach the ${r.min_minutes} minute threshold.`, `${m.minutes_to_threshold} επιπλέον λεπτά θα έφταναν το όριο των ${r.min_minutes} λεπτών.`))}</div>` : ''}</td></tr>`).join('')}</tbody></table>${legend()}
    <div class="sub" style="margin-top:6px">${esc(T('There is no overall rating or total, on purpose: each metric stands on its own evidence.', 'Σκόπιμα δεν υπάρχει συνολική βαθμολογία ή σύνολο: κάθε μετρική στηρίζεται στα δικά της τεκμήρια.'))}</div>`;
  }
  // Exact minutes stay in the API (tested); people get seasons (about 2500 minutes each), and a count above 10 seasons is said to be out of reach.
  const halveText = (m) => { const h = m.halve_in_seasons, tail = T(' (the verdict could still go either way)', ' (η κρίση μπορεί να πάει σε οποιαδήποτε κατεύθυνση)');
    if (!h) return T('more minutes would halve the interval width', 'περισσότερα λεπτά θα υποδιπλασίαζαν το πλάτος του διαστήματος') + tail;
    if (!h.reachable) return T('halving the interval width is not realistically reachable (it would take more than ' + h.max_seasons + ' more seasons of play)', 'ο υποδιπλασιασμός του πλάτους του διαστήματος δεν είναι ρεαλιστικά εφικτός (θα χρειάζονταν πάνω από ' + h.max_seasons + ' επιπλέον σεζόν συμμετοχής)') + tail;
    if (h.seasons < 1) return T('less than one more season of play would halve the interval width', 'λιγότερο από μία επιπλέον σεζόν συμμετοχής θα υποδιπλασίαζε το πλάτος του διαστήματος') + tail;
    return T('about ' + h.seasons + ' more season' + (h.seasons === 1 ? '' : 's') + ' of play (about ' + h.per_season + ' minutes each) would halve the interval width', 'περίπου ' + h.seasons + ' επιπλέον σεζόν συμμετοχής (περίπου ' + h.per_season + ' λεπτά η καθεμία) θα υποδιπλασίαζαν το πλάτος του διαστήματος') + tail; };
  const covEl = (m) => (m.seasons ? `${m.minutes} λεπτά σε ${m.seasons} σεζόν` : 'χωρίς λεπτά: η μετρική δεν είναι αποθηκευμένη για τον παίκτη');
  function compare(r) {
    if (r.empty) return `<div class="banner">${esc(trs(r.empty_note))}</div>`;
    if (r.withheld) return `<div class="banner">${esc(trs(r.reason))}</div>`;
    if (r.abstain) return `<div class="banner">${esc(T('Abstains', 'Δεν υπολογίστηκε'))}: ${esc(trs(r.reason))}</div>`;
    return `<div class="sub">${nm(r.a)} ${esc(T('and', 'και'))} ${nm(r.b)}. ${esc(T('Overlapping intervals mean the two cannot be separated on that metric. Nobody is ranked.', 'Διαστήματα που επικαλύπτονται σημαίνουν ότι οι δύο δεν διαχωρίζονται σε αυτή τη μετρική. Κανείς δεν κατατάσσεται.'))}</div>
    <div class="sub" data-min-scope="compare" style="margin-top:4px"><b>${esc(T('Minimum minutes', 'Ελάχιστα λεπτά'))}: ${r.min_minutes}.</b> ${esc(T('It applies to each player\'s own minutes per metric. A: ' + r.rows.filter(x => x.a.minutes != null && x.a.minutes >= r.min_minutes).length + ' of ' + r.rows.length + ' metrics meet it; B: ' + r.rows.filter(x => x.b.minutes != null && x.b.minutes >= r.min_minutes).length + ' of ' + r.rows.length + '. A metric below it for either player is not compared.', 'Ισχύει για τα δικά τους λεπτά κάθε παίκτη ανά μετρική. Α: ' + r.rows.filter(x => x.a.minutes != null && x.a.minutes >= r.min_minutes).length + ' από ' + r.rows.length + ' μετρικές το πληρούν· Β: ' + r.rows.filter(x => x.b.minutes != null && x.b.minutes >= r.min_minutes).length + ' από ' + r.rows.length + '. Μετρική κάτω από το όριο για οποιονδήποτε παίκτη δεν συγκρίνεται.'))}</div>
    ${r.group_note ? `<div class="sub" style="margin-top:4px">${esc(trs(r.group_note))}</div>` : ''}
    <table style="margin-top:8px"><thead><tr><th>${esc(T('Metric', 'Μετρική'))}</th><th>${esc(T('Interval A', 'Διάστημα Α'))}</th><th>${esc(T('Interval B', 'Διάστημα Β'))}</th><th>${esc(T('Result', 'Αποτέλεσμα'))}</th></tr></thead><tbody>
    ${r.rows.map(x => { const iv = (s) => (s.lower == null ? `<span class="rt-unk">${esc(T('none', 'κανένα'))}</span>` : `${f2(s.lower)} – ${f2(s.upper)}`) + `<div class="sub">${s.minutes == null ? esc(T('unknown', 'άγνωστο')) : s.minutes} ${esc(T('min', 'λεπτά'))}</div>`; return `<tr><td>${esc(mlabel(x.key, x.label))}</td><td class="rt-num">${iv(x.a)}</td><td class="rt-num">${iv(x.b)}</td><td>${x.abstain ? `<span class="sub">${esc(trs(x.reason))}</span>` : pill(COMPARE, x.verdict_code) + (x.overlap ? '' : `<div class="sub">${esc(T(x.higher === 'a' ? 'A lies above B' : 'B lies above A', x.higher === 'a' ? 'Το Α είναι πάνω από το Β' : 'Το Β είναι πάνω από το Α'))}</div>`)}</td></tr>`; }).join('')}</tbody></table>`;
  }
  PY.register('evidenceprofile', 'Evidence Profile', 68, 'Prove', async () => {
    const o = await api('/evidenceprofile/overview');
    if (!ui.id || !o.players.find(p => p.id === ui.id)) ui.id = (o.players.find(p => p.metrics_known === 5) || o.players[0] || {}).id || null;
    if (ui.other && (!o.players.find(p => p.id === ui.other) || ui.other === ui.id)) ui.other = '';
    const opt = (p, sel) => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name || p.id)} (${esc(p.position || '')}, ${esc(p.league_group || '')})</option>`;
    PY.shell('evidenceprofile', `${PY.head(T('Evidence Profile', 'Προφίλ Τεκμηρίων'), T('How much does the evidence behind each per-90 number really support? Each metric is shown with the minutes behind it, a cautious estimate, an interval and a plain verdict. There is no overall rating.', 'Πόσο στηρίζουν πραγματικά τα τεκμήρια κάθε αριθμό ανά 90; Κάθε μετρική εμφανίζεται με τα λεπτά πίσω της, μια προσεκτική εκτίμηση, ένα διάστημα και μια απλή κρίση. Δεν υπάρχει συνολική βαθμολογία.'))}
    <div class="rt-wrap"><div class="row" style="gap:8px"><span class="pill p-violet" style="white-space:normal;max-width:100%;height:auto;line-height:1.35;overflow-wrap:anywhere">${esc(trs(o.evidence_label))}</span>${o.is_synthetic ? syn : ''}</div>
      ${o.is_synthetic ? `<div class="banner">${esc(T('Synthetic sample: invented players and numbers, not real people. The method is real; the numbers show it working, nothing more.', 'Συνθετικό δείγμα: επινοημένοι παίκτες και αριθμοί, όχι πραγματικά πρόσωπα. Η μέθοδος είναι πραγματική· οι αριθμοί δείχνουν ότι λειτουργεί, τίποτα περισσότερο.'))}</div>` : ''}
      ${o.empty ? `<div class="banner">${esc(trs(o.empty_note))}</div>` : `
      <div class="card"><div class="rt-ctl"><label>${esc(T('Player', 'Παίκτης'))} <select id="ep-p">${o.players.map(p => opt(p, ui.id)).join('')}</select></label>
        <label>${esc(T('Interval level', 'Επίπεδο διαστήματος'))} <select id="ep-l">${[0.8, 0.9, 0.95].map(l => `<option value="${l}" ${l === ui.level ? 'selected' : ''}>${Math.round(l * 100)}%</option>`).join('')}</select></label>
        <label>${esc(T('Minimum minutes', 'Ελάχιστα λεπτά'))} <input id="ep-m" type="number" min="0" max="5000" step="50" value="${ui.min}" style="width:90px"></label></div>
        ${o.players_hidden ? `<div class="banner">${esc(trs(o.withheld_note))}</div>` : ''}${o.pool_truncated ? `<div class="banner">${esc(T('Truncated: the data limit cut some season rows, so pools and profiles may be incomplete.', 'Περικοπή: το όριο δεδομένων έκοψε γραμμές σεζόν, άρα οι δεξαμενές και τα προφίλ μπορεί να είναι ελλιπή.'))}</div>` : ''}${o.truncated ? `<div class="sub">${esc(T('Showing ' + o.players.length + ' of ' + o.total + ' players.', 'Εμφανίζονται ' + o.players.length + ' από ' + o.total + ' παίκτες.'))}</div>` : ''}<div id="ep-err"></div></div>
      <div class="card"><h3>${esc(T('Profile', 'Προφίλ'))}</h3><div id="ep-res"><div class="sub">${esc(T('Loading', 'Φόρτωση'))}</div></div></div>
      <div class="card"><h3>${esc(T('Compare with another player', 'Σύγκριση με άλλον παίκτη'))}</h3><div class="rt-ctl"><label>${esc(T('Other player', 'Άλλος παίκτης'))} <select id="ep-o"><option value="">${esc(T('None', 'Κανένας'))}</option>${o.players.filter(p => p.id !== ui.id).map(p => opt(p, ui.other)).join('')}</select></label></div><div id="ep-cmp" style="margin-top:8px"></div></div>`}
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει αυτό'))}</b><ul>${o.not_shown.map(n => `<li>${esc(trs(n))}</li>`).join('')}</ul></div></div>`);
    if (o.empty) return;
    const qs = () => `level=${ui.level}&min_minutes=${ui.min}`;
    const run = async () => { try { msg($('#ep-err'), null); $('#ep-res').innerHTML = profile(await api(`/evidenceprofile?player_id=${encodeURIComponent(ui.id)}&${qs()}`)); } catch (e) { msg($('#ep-err'), e); } };
    const cmp = async () => { if (!ui.other) { $('#ep-cmp').innerHTML = ''; return; } try { msg($('#ep-err'), null); $('#ep-cmp').innerHTML = compare(await api(`/evidenceprofile/compare?a=${encodeURIComponent(ui.id)}&b=${encodeURIComponent(ui.other)}&${qs()}`)); } catch (e) { msg($('#ep-err'), e); } };
    $('#ep-p').onchange = (e) => { ui.id = e.target.value; PY.render(); };
    $('#ep-l').onchange = (e) => { ui.level = Number(e.target.value); run(); cmp(); };
    const setMin = (e) => { ui.min = Math.max(0, Math.min(5000, Math.round(Number(e.target.value) || 0))); run(); cmp(); };
    let mt; $('#ep-m').oninput = (e) => { clearTimeout(mt); mt = setTimeout(() => setMin(e), 300); }; $('#ep-m').onchange = setMin;
    $('#ep-o').onchange = (e) => { ui.other = e.target.value; cmp(); };
    if (ui.id) { run(); cmp(); } else $('#ep-res').innerHTML = o.players_hidden ? '' : `<div class="banner">${esc(T('Abstains: no players in this workspace.', 'Δεν υπολογίστηκε: δεν υπάρχουν παίκτες σε αυτόν τον χώρο εργασίας.'))}</div>`;
  });
})();
