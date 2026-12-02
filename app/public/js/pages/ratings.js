// Schedule-Adjusted Form: Dixon-Coles team ratings with bootstrap intervals, and how they would adjust a player's raw per-90 numbers.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { esc, api, syn } = PY;
  // EN and GR strings come from T(en, el). Server text (labels, scale note, not-shown list) is English; trs() gives the Greek for the fixed ones and leaves the rest as sent.
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const SRV = [
    ['Synthetic sample: invented League A results', 'Συνθετικό δείγμα: επινοημένα αποτελέσματα του Πρωταθλήματος Α (η γεννήτρια δεν δίνει σε καμία ομάδα ενσωματωμένη δύναμη, άρα οι διαφορές βαθμολογίας είναι τυχαίες), όχι πραγματικοί αγώνες'],
    ['Real open fixtures from t_open', 'Πραγματικές ανοιχτές αναμετρήσεις από το t_open, προσαρμοσμένες ξεχωριστά από το συνθετικό δείγμα. Κάθε ομάδα δηλώνει την πηγή και την άδειά της.'],
    ['No real open fixtures ingested', 'Δεν έχουν εισαχθεί ακόμη πραγματικές ανοιχτές αναμετρήσεις (τρέξτε την τροφοδοσία αναμετρήσεων). Τίποτα δεν εμφανίζεται στη θέση τους.'],
    ['attack > 0 scores more', 'attack > 0 σκοράρει περισσότερο από τον μέσο όρο, defence > 0 δέχεται λιγότερα· και τα δύο σε λογαριθμική κλίμακα γκολ. net = attack + defence.'],
    ['Attacking per-90 metrics', 'Επιθετικές μετρικές ανά 90: προσαρμοσμένο = ακατέργαστο / opp_defence_factor (παράγοντας > 1 σημαίνει ότι η ομάδα αντιμετώπισε πιο ευάλωτες άμυνες από τον μέσο όρο, άρα οι ακατέργαστοι αριθμοί υποβαθμίζονται). Οι παράγοντες χρησιμοποιούν τους αγώνες της προσαρμογής· τα λεπτά και οι αγώνες στις γραμμές παικτών μπορεί να διαφέρουν.'],
    ['Ratings come from final scores', 'Οι βαθμολογίες προκύπτουν μόνο από τελικά σκορ. Δεν βλέπουν ποιότητα ευκαιριών, συνθέσεις, τραυματισμούς, τακτική ή κόκκινες κάρτες.'],
    ['A rating describes the results', 'Μια βαθμολογία περιγράφει τα αποτελέσματα αυτών των δεδομένων. Δεν είναι πρόβλεψη δύναμης για την επόμενη σεζόν και δεν έχει επικυρωθεί σε πραγματικά δεδομένα ποδοσφαίρου.'],
    ['Intervals are bootstrap intervals', 'Τα διαστήματα είναι bootstrap πάνω στους αγώνες αυτών των δεδομένων: θόρυβος δειγματοληψίας υπό το μοντέλο μόνο. Αγνοούν το σφάλμα του μοντέλου.'],
    ['The player adjustment is', 'Η προσαρμογή παίκτη είναι διαφανής κλιμάκωση με βάση τη δυσκολία προγράμματος, όχι μετρημένη αιτιώδης επίδραση. Οι ακατέργαστοι αριθμοί φαίνονται πάντα.'],
    ['A score prediction for two named clubs', 'Πρόβλεψη σκορ για δύο ονομασμένες ομάδες δίνεται μόνο όταν τα διαστήματα bootstrap για τους ρυθμούς σκοραρίσματος των δύο πλευρών ξεχωρίζουν· αν επικαλύπτονται, η υπηρεσία δεν υπολογίζει και το λέει, αντί να δώσει πιθανότητα νίκης που τα δεδομένα δεν στηρίζουν.'],
    ['Defensive per-90 metrics are not adjusted', 'Οι αμυντικές μετρικές ανά 90 δεν προσαρμόζονται: η κατεύθυνση της επίδρασης του προγράμματος δεν έχει τεκμηριωθεί εδώ, γι\' αυτό η προσαρμοσμένη τιμή μένει άγνωστη αντί να μαντευτεί.'],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() === 'el') for (const [k, v] of SRV) if (x.startsWith(k)) return v; return x; };
  const unk = () => `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>`;
  const f = (v, d = 2) => (v == null ? unk() : Number(v).toFixed(d));
  const sg = (v, d = 2) => (v == null ? unk() : (v > 0 ? '+' : '') + Number(v).toFixed(d));
  const ivs = (a) => (a ? `[${sg(a[0])}, ${sg(a[1])}]` : `<span class="rt-unk">${esc(T('n/a', 'δ/α'))}</span>`);
  const SHORT = (k) => ({ m_prog_passes: T('Prog. passes', 'Προωθ. πάσες'), m_final_third_passes: T('Final-3rd passes', 'Πάσες τελ. τρίτου'), m_av90: T('AV/90', 'AV/90'), m_def_actions: T('Def. actions', 'Αμυντ. ενέργειες'), m_aerials_won: T('Aerials won', 'Κερδισμένα αερ.') })[k];
  const ADJ = ['m_prog_passes', 'm_final_third_passes', 'm_av90'], RAW_ONLY = ['m_def_actions', 'm_aerials_won'];

  // Dot-and-whisker plot of attack or defence with the 90% bootstrap interval. Axis is in log-goals, centred at the league average (0).
  function forest(teams, key) {
    const iv = key + '_interval', vals = teams.flatMap(t => [t[key], ...(t[iv] || [])]).filter(v => v != null);
    const lim = Math.max(0.3, Math.ceil(Math.max(...vals.map(Math.abs)) * 10) / 10), W = 420, L = 86, R = 12, RH = 20, H = teams.length * RH + 26, x = (v) => L + (v + lim) / (2 * lim) * (W - L - R);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(key === 'attack' ? T('attack', 'επίθεση') : T('defence', 'άμυνα'))} ${esc(T('ratings with 90 percent bootstrap intervals', 'βαθμολογίες με διαστήματα bootstrap 90 τοις εκατό'))}"><line x1="${x(0)}" y1="4" x2="${x(0)}" y2="${H - 22}" stroke="rgba(255,255,255,.3)" stroke-dasharray="3 3"/>`;
    teams.forEach((t, i) => { const y = 12 + i * RH; s += `<text x="${L - 6}" y="${y + 3}" fill="#93A1B5" font-size="10" text-anchor="end">${esc(t.team.replace('Club ', ''))}</text>`;
      if (t[iv]) s += `<line x1="${x(t[iv][0])}" y1="${y}" x2="${x(t[iv][1])}" y2="${y}" stroke="#6EA8FF" stroke-width="2" opacity=".7"/>`;
      s += `<circle cx="${x(t[key])}" cy="${y}" r="3.5" fill="#34D3B5"><title>${esc(t.team)} ${key} ${t[key]}</title></circle>`; });
    for (const v of [-lim, 0, lim]) s += `<text x="${x(v)}" y="${H - 8}" fill="#93A1B5" font-size="10" text-anchor="middle">${v > 0 ? '+' : ''}${v.toFixed(1)}</text>`;
    return s + '</svg>';
  }
  function fitBlock(r, title) {
    if (r.abstain) return `<div class="banner">${esc(T('Abstains', 'Δεν υπολογίστηκε'))}: ${esc(r.reason)}</div>`;
    const ha = r.home_advantage;
    return `<div class="rt-kpis"><div class="k"><b>${r.n_matches}</b><span>${esc(T('matches used in', 'αγώνες σε'))} ${r.n_teams} ${esc(T('teams', 'ομάδες'))}${r.excluded && (r.excluded.unknown_goals || r.excluded.invalid) ? ` (${r.excluded.unknown_goals + r.excluded.invalid} ${esc(T('left out: score unknown or invalid', 'εκτός: άγνωστο ή άκυρο σκορ'))})` : ''}</span></div>
      <div class="k"><b>${sg(ha)}</b><span>${esc(T('home advantage (log goals)', 'πλεονέκτημα έδρας (λογ. γκολ)'))} ${ivs(r.home_advantage_interval)}</span></div>
      <div class="k"><b>${sg(r.rho, 3)}</b><span>${esc(T('low-score correction (rho)', 'διόρθωση χαμηλών σκορ (rho)'))}</span></div>
      <div class="k"><b>${r.effective_matches}</b><span>${esc(T('effective matches after time decay', 'ισοδύναμοι αγώνες μετά τη φθορά χρόνου'))} (${r.decay_per_day}/${esc(T('day', 'ημέρα'))})</span></div></div>
    <div class="sub" style="margin:8px 0">${esc(trs(r.scale_note))} ${esc(T('Intervals', 'Διαστήματα'))}: ${r.interval ? Math.round(r.interval.level * 100) + T('% bootstrap over matches, ', '% bootstrap πάνω στους αγώνες, ') + r.interval.resamples + T(' resamples', ' επαναδειγματοληψίες') : T('not computed', 'δεν υπολογίστηκαν')}. ${esc(T('Gaps between teams smaller than the intervals are within noise.', 'Διαφορές μεταξύ ομάδων μικρότερες από τα διαστήματα είναι εντός θορύβου.'))}</div>
    <div class="grid2"><div><div class="sub">${esc(T('Attack (right = scores more)', 'Επίθεση (δεξιά = σκοράρει περισσότερο)'))}</div>${forest(r.teams, 'attack')}</div><div><div class="sub">${esc(T('Defence (right = concedes less)', 'Άμυνα (δεξιά = δέχεται λιγότερα)'))}</div>${forest(r.teams, 'defence')}</div></div>
    <table style="margin-top:10px"><thead><tr><th>#</th><th>${esc(T("Team", "Ομάδα"))}</th><th class="rt-num">${esc(T('Matches', 'Αγώνες'))}</th><th class="rt-num">${esc(T('Attack', 'Επίθεση'))}</th><th class="rt-num">${esc(T('Defence', 'Άμυνα'))}</th><th class="rt-num">${esc(T('Net', 'Καθαρό'))}</th><th class="rt-num" title="${esc(T('above 1: faced stronger attacks than average', 'πάνω από 1: αντιμετώπισε ισχυρότερες επιθέσεις από τον μέσο όρο'))}">${esc(T('Opp. attack', 'Επίθεση αντιπάλων'))}</th><th class="rt-num" title="${esc(T('above 1: faced leakier defences than average (easier for attacking numbers)', 'πάνω από 1: αντιμετώπισε πιο ευάλωτες άμυνες από τον μέσο όρο (ευκολότερο για επιθετικούς αριθμούς)'))}">${esc(T('Opp. defence ease', 'Ευκολία αντίπαλης άμυνας'))}</th></tr></thead><tbody>
    ${r.teams.map(t => `<tr><td>${t.rank}</td><td>${esc(t.team)}</td><td class="rt-num">${t.matches}</td><td class="rt-num">${sg(t.attack)}<div class="sub">${ivs(t.attack_interval)}</div></td><td class="rt-num">${sg(t.defence)}<div class="sub">${ivs(t.defence_interval)}</div></td><td class="rt-num">${sg(t.net)}</td><td class="rt-num">${f(t.opp_attack_factor, 3)}</td><td class="rt-num">${f(t.opp_defence_factor, 3)}</td></tr>`).join('')}</tbody></table>`;
  }
  function adjBlock(a) {
    if (!a || a.abstain) return `<div class="banner">${esc(T('Abstains', 'Δεν υπολογίστηκε'))}: ${esc((a && a.reason) || T('no adjustment available', 'δεν υπάρχει διαθέσιμη προσαρμογή'))}</div>`;
    const cell = (m) => `<td class="rt-num">${f(m.raw, 2)}</td><td class="rt-num">${m.adjusted == null ? '<span class="rt-unk" title="' + esc(m.reason || '') + '">' + esc(T('unknown', 'άγνωστο')) + '</span>' : m.adjusted.toFixed(2)}</td>`;
    return `<div class="sub">${esc(trs(a.rule))} ${esc(T('Season', 'Σεζόν'))} ${esc(a.season)}. ${esc(T('Raw values are never replaced. Showing', 'Οι ακατέργαστες τιμές δεν αντικαθίστανται ποτέ. Εμφανίζονται'))} ${a.players.length} ${esc(T('of', 'από'))} ${a.n_players} ${esc(T('League A players.', 'παίκτες του Πρωταθλήματος Α.'))}</div>
    <div class="rt-scroll"><table><thead><tr><th rowspan="2">${esc(T('Player', 'Παίκτης'))}</th><th rowspan="2">${esc(T('Club', 'Σύλλογος'))}</th><th rowspan="2" class="rt-num">${esc(T('Min', 'Λεπτά'))}</th><th rowspan="2" class="rt-num">${esc(T('Factor', 'Παράγοντας'))}</th>${ADJ.map(k => `<th colspan="2" class="rt-num">${esc(SHORT(k))}</th>`).join('')}${RAW_ONLY.map(k => `<th colspan="2" class="rt-num">${esc(SHORT(k))}</th>`).join('')}</tr>
    <tr>${[...ADJ, ...RAW_ONLY].map(() => `<th class="rt-num">${esc(T('raw', 'ακατ.'))}</th><th class="rt-num">${esc(T('adj.', 'προσ.'))}</th>`).join('')}</tr></thead><tbody>
    ${a.players.map(p => `<tr><td>${esc(p.name)} <span class="sub">${esc(p.position)}</span></td><td>${esc(p.club || '')}</td><td class="rt-num">${p.minutes ?? unk()}</td><td class="rt-num">${f(p.opp_defence_factor, 3)}</td>${[...ADJ, ...RAW_ONLY].map(k => cell(p.metrics[k])).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function realBlock(r) {
    if (!r.present) return `<div class="sub">${esc(trs(r.note))}</div>`;
    return `<div class="sub">${r.n_fixtures} ${esc(T('real fixtures in', 'πραγματικές αναμετρήσεις σε'))} ${r.n_groups} ${esc(T('competition-seasons; showing', 'διοργανώσεις-σεζόν· εμφανίζονται'))} ${r.shown_groups}. ${esc(T('Each is fitted on its own and abstains when the data cannot support a rating.', 'Κάθε μία προσαρμόζεται χωριστά και δεν υπολογίζεται όταν τα δεδομένα δεν στηρίζουν βαθμολογία.'))}</div>` + r.groups.map(g => `<div class="card" style="margin-top:10px"><h3>${esc(g.competition || g.dataset)} ${esc(g.season || '')} <span class="pill p-teal">${esc(T('real open data', 'πραγματικά ανοιχτά δεδομένα'))}</span></h3>
      <div class="sub">${esc(T('Source', 'Πηγή'))} ${esc(g.source)} · ${esc(T('licence', 'άδεια'))} ${esc(g.licence)} · ${esc(g.attribution)} · ${g.n_fixtures} ${esc(T('fixtures', 'αναμετρήσεις'))}</div>${fitBlock(g)}</div>`).join('');
  }
  PY.register('ratings', 'Schedule-Adjusted Form', 61, 'Recruit', async () => {
    const o = await api('/ratings/overview'), s = o.synthetic;
    PY.shell('ratings', `${PY.head(T('Schedule-Adjusted Form', 'Φόρμα Προσαρμοσμένη στο Πρόγραμμα'), T('Team attack and defence ratings from results (Dixon-Coles), and how they would adjust a player\'s raw per-90 numbers. Read the intervals first: gaps smaller than them are noise.', 'Βαθμολογίες επίθεσης και άμυνας ομάδων από αποτελέσματα (Dixon-Coles) και πώς θα προσάρμοζαν τους ακατέργαστους αριθμούς ανά 90 ενός παίκτη. Διαβάστε πρώτα τα διαστήματα: διαφορές μικρότερες από αυτά είναι θόρυβος.'))}
    <div class="rt-wrap"><div class="row" style="gap:8px"><span class="pill p-violet">${esc(o.evidence_labels.model)}</span><span class="pill p-violet">${esc(o.evidence_labels.adjustment)} (${esc(T('player adjustment', 'προσαρμογή παίκτη'))})</span>${syn}</div>
      <div class="card"><h3>${esc(T('League A ratings', 'Βαθμολογίες Πρωταθλήματος Α'))} <span class="pill p-gold">${esc(T('Synthetic sample', 'Συνθετικό δείγμα'))}</span></h3><div class="sub">${esc(trs(s.label || s.reason || ''))}</div>${s.abstain && !s.teams ? `<div class="banner">${esc(T('Abstains', 'Δεν υπολογίστηκε'))}: ${esc(s.reason)}</div>` : fitBlock(s)}</div>
      <div class="card"><h3>${esc(T('Adjusting a player\'s raw per-90 numbers', 'Προσαρμογή των ακατέργαστων αριθμών ανά 90 ενός παίκτη'))} <span class="pill p-gold">${esc(T('Synthetic sample', 'Συνθετικό δείγμα'))}</span></h3>${adjBlock(s.player_adjustment)}</div>
      <div class="card"><h3>${esc(T('Real open fixtures', 'Πραγματικές ανοιχτές αναμετρήσεις'))} <span class="pill p-teal">${esc(T('t_open, kept separate', 't_open, διατηρούνται χωριστά'))}</span></h3><div class="sub">${esc(trs(o.real.label))}</div>${realBlock(o.real)}</div>
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει αυτό'))}</b><ul>${o.not_shown.map(n => `<li>${esc(trs(n))}</li>`).join('')}</ul></div></div>`);
  });
})();
