// Similar Player Finder: per-90 profiles z-scored within position and league group, ranked by cosine similarity. Synthetic players only.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn } = PY;
  // EN and GR strings come from T(en, el). Server notes are English; trs() gives the Greek for the fixed and the patterned ones and leaves the rest as sent.
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  // Greek is a machine draft: a native Greek-speaking scout must review it in context before it is called reviewed. Unknown text stays English.
  const MKEY = { m_prog_passes: 'προωθητικές πάσες', m_aerials_won: 'κερδισμένες αερομαχίες', m_def_actions: 'αμυντικές ενέργειες', m_final_third_passes: 'πάσες στο τελευταίο τρίτο', m_av90: 'AV90' };
  const RULES = [
    [/^Synthetic sample: invented players/, () => 'Συνθετικό δείγμα: επινοημένοι παίκτες και αριθμοί, όχι πραγματικά πρόσωπα'],
    [/^Cross-league comparison ignores league strength/, () => 'Η σύγκριση μεταξύ πρωταθλημάτων αγνοεί τη δύναμη του πρωταθλήματος: κάθε παίκτης τυποποιείται έναντι της δικής του θέσης και ομάδας πρωταθλημάτων, άρα υψηλό z σε πιο αδύναμο πρωτάθλημα μετράει όσο σε πιο δυνατό.'],
    [/^Cosine similarity compares the shape/, () => 'Η ομοιότητα συνημιτόνου συγκρίνει το σχήμα του προφίλ z, όχι το μέγεθός του.'],
    [/^Low-contrast profile: the target is close to the group average \(root-mean-square z ([\d.]+), below ([\d.]+)\)/, (m) => `Προφίλ χαμηλής αντίθεσης: ο στόχος είναι κοντά στον μέσο όρο της ομάδας (τετραγωνική ρίζα του μέσου τετραγώνου z ${m[1]}, κάτω από ${m[2]}), άρα η κατεύθυνση του προφίλ είναι κυρίως θόρυβος και το συνημίτονο μπορεί να φαίνεται υψηλό τυχαία. Διαβάστε την απόσταση, όχι μόνο το συνημίτονο.`],
    [/^Some neighbours are flagged low-contrast/, () => 'Μερικοί γείτονες σημειώνονται ως χαμηλής αντίθεσης: το μέγεθος του προφίλ τους διαφέρει από του στόχου περισσότερο από 2 φορές ή είναι κοντά στον μέσο όρο. Το συνημίτονο αγνοεί το μέγεθος· η απόσταση φαίνεται δίπλα του.'],
    [/^(\w+) and (\w+) are strongly correlated in this group \(r = ([-\d.]+), (\d+) players/, (m) => `Οι ${m[1]} και ${m[2]} έχουν ισχυρή συσχέτιση σε αυτή την ομάδα (r = ${m[3]}, ${m[4]} παίκτες, υπολογισμένο στον κώδικα): συσχετισμένες, όχι ανεξάρτητες, άρα η ίδια πληροφορία μετράει δύο φορές στην ομοιότητα.`],
    [/^Only (\d+) comparable players were available, fewer than the (\d+) requested/, (m) => `Ήταν διαθέσιμοι μόνο ${m[1]} συγκρίσιμοι παίκτες, λιγότεροι από τους ${m[2]} που ζητήθηκαν.`],
    [/^Similarity says two players have alike/, () => 'Η ομοιότητα λέει ότι δύο παίκτες έχουν παρόμοια προφίλ ανά 90. Δεν λέει ότι παίζουν παρόμοια ή ότι ο ένας μπορεί να αντικαταστήσει τον άλλον.'],
    [/^The metrics are the five stored per-90/, () => 'Οι μετρικές είναι μόνο οι πέντε αποθηκευμένοι αριθμοί ανά 90: χωρίς τακτικό ρόλο, φυσικά δεδομένα, ηλικία ή βίντεο.'],
    [/^Cross-league matches ignore league strength/, () => 'Οι ταυτίσεις μεταξύ πρωταθλημάτων αγνοούν τη δύναμη του πρωταθλήματος: τα z υπολογίζονται εντός θέσης και ομάδας πρωταθλημάτων και μετά συγκρίνονται σαν να ήταν σε μία κλίμακα.'],
    [/^The five metrics are outfield per-90/, () => 'Οι πέντε μετρικές είναι αριθμοί ανά 90 για παίκτες πεδίου· για τερματοφύλακες λένε λίγα, γι\' αυτό διαβάστε αυτές τις ομάδες με προσοχή.'],
    [/^Players below the minutes threshold/, () => 'Παίκτες κάτω από το όριο λεπτών ή με ελλείπουσα μετρική δεν βαθμολογούνται· εμφανίζονται χωριστά με τον λόγο.'],
    [/^Action value \(AV90\) is highly correlated/, () => 'Η αξία ενεργειών (AV90) έχει υψηλή συσχέτιση με τις προωθητικές πάσες: συσχετισμένες, όχι ανεξάρτητες, άρα η προωθητική πάσα μετράει περίπου δύο φορές. Η συσχέτιση για την εμφανιζόμενη ομάδα υπολογίζεται στον κώδικα και αναφέρεται σε κάθε αποτέλεσμα.'],
    [/^Cosine compares the shape of a profile/, () => 'Το συνημίτονο συγκρίνει το σχήμα ενός προφίλ, όχι το μέγεθός του. Στόχος κοντά στον μέσο όρο ή γείτονας με πολύ διαφορετικό μέγεθος σημειώνεται ως "προφίλ χαμηλής αντίθεσης" και η απόστασή του φαίνεται δίπλα στο συνημίτονο.'],
    [/^Not validated on real football data/, () => 'Δεν έχει επικυρωθεί σε πραγματικά δεδομένα ποδοσφαίρου. Το δείγμα εδώ είναι συνθετικό.'],
    [/^proposed for our product \(idea from the MIT-licensed Paulj1989\/player-similarities; no code copied\)$/, () => 'προτεινόμενο για το προϊόν μας (ιδέα από το Paulj1989/player-similarities με άδεια MIT· δεν αντιγράφηκε κώδικας)'],
    [/^(\d+) min is below the (\d+) min threshold$/, (m) => `${m[1]} λεπτά, κάτω από το όριο των ${m[2]} λεπτών`],
    [/^only (\d+) usable players in group "([^"]*)"; at least (\d+) are needed to standardise$/, (m) => `μόνο ${m[1]} αξιοποιήσιμοι παίκτες στην ομάδα "${m[2]}"· χρειάζονται τουλάχιστον ${m[3]} για τυποποίηση`],
    [/^missing metric: (.+)$/, (m) => 'λείπει μετρική: ' + m[1].split(', ').map(k => MKEY[k] || k).join(', ')],
    [/^(.+) has no season row for (.+), so no similarity is shown\.$/, (m) => `Ο παίκτης ${m[1]} δεν έχει γραμμή σεζόν για ${m[2]}, άρα δεν εμφανίζεται ομοιότητα.`],
    [/^No other usable player/, () => 'Δεν υπάρχει άλλος αξιοποιήσιμος παίκτης στην ίδια θέση για σύγκριση.'],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() === 'el') for (const [re, fn] of RULES) { const m = re.exec(x); if (m) return fn(m); } return x; };
  PY.greek = PY.greek || {}; PY.greek.similar = trs;
  const ui = { id: null, k: 5, min: 900 };
  const SHORT = (k) => ({ m_prog_passes: T('Prog. passes', 'Προωθ. πάσες'), m_aerials_won: T('Aerials won', 'Κερδισμένα αερ.'), m_def_actions: T('Def. actions', 'Αμυντ. ενέργειες'), m_final_third_passes: T('Final-3rd passes', 'Πάσες τελ. τρίτου'), m_av90: 'AV/90' })[k];
  const zs = (v) => (v == null ? `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>` : (v > 0 ? '+' : '') + v.toFixed(2));
  function result(r) {
    if (r.abstain) return `<div class="banner">${esc(T('Abstains', 'Δεν υπολογίστηκε'))}: ${esc(trs(r.reason))}</div>`;
    const keys = r.metrics, t = r.target;
    return `<div class="sub">${esc(t.name)} · ${esc(t.position)} · ${esc(t.league || '')} · ${t.minutes} ${esc(T('min', 'λεπτά'))}. ${esc(T('Values are z-scores within position and league group.', 'Οι τιμές είναι z-scores εντός θέσης και ομάδας πρωταθλημάτων.'))}${t.low_contrast ? ` <span class="pill p-gold">${esc(T('low-contrast profile', 'προφίλ χαμηλής αντίθεσης'))}</span>` : ''}</div>
    <table style="margin-top:8px"><thead><tr><th>#</th><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('League', 'Πρωτάθλημα'))}</th><th class="rt-num">${esc(T('Min', 'Λεπτά'))}</th><th class="rt-num">${esc(T('Cosine', 'Συνημίτονο'))}</th><th class="rt-num" title="${esc(T('Euclidean distance between the z profiles; smaller is closer, and it shows size differences that cosine hides', 'Ευκλείδεια απόσταση των προφίλ z· μικρότερη σημαίνει πιο κοντά και δείχνει διαφορές μεγέθους που κρύβει το συνημίτονο'))}">${esc(T('Distance', 'Απόσταση'))}</th>${keys.map(k => `<th class="rt-num">${esc(SHORT(k))}<div class="sub">z (${esc(T('raw', 'ακατ.'))})</div></th>`).join('')}</tr></thead><tbody>
    <tr style="background:rgba(52,211,181,.1)"><td></td><td><b>${esc(t.name)}</b> <span class="sub">${esc(T('selected', 'επιλεγμένος'))}</span></td><td>${esc(t.league || '')}</td><td class="rt-num">${t.minutes}</td><td class="rt-num">-</td><td class="rt-num">-</td>${keys.map(k => `<td class="rt-num">${zs(t.z[k])}<div class="sub">(${t.raw[k]})</div></td>`).join('')}</tr>
    ${r.neighbours.map(n => `<tr><td>${n.rank}</td><td>${esc(n.name)}<div class="sub">${esc(n.club || '')}</div></td><td>${esc(n.league || '')}${n.cross_league ? ` <span class="pill p-gold" title="${esc(T('Different league: league strength is ignored', 'Διαφορετικό πρωτάθλημα: η δύναμη του πρωταθλήματος αγνοείται'))}">${esc(T('cross-league', 'άλλο πρωτάθλημα'))}</span>` : ''}</td><td class="rt-num">${n.minutes}</td>
      <td class="rt-num"><span class="rt-bar" style="width:${Math.max(2, Math.round(Math.max(0, n.similarity) * 50))}px"></span> ${n.similarity.toFixed(3)}${(n.flags || []).length ? ` <span class="pill p-gold" title="${esc(T('Cosine ignores profile size; read the distance', 'Το συνημίτονο αγνοεί το μέγεθος του προφίλ· διαβάστε την απόσταση'))}">${esc(T('low-contrast profile', 'προφίλ χαμηλής αντίθεσης'))}</span>` : ''}</td><td class="rt-num">${n.distance == null ? '-' : n.distance.toFixed(2)}</td>${keys.map(k => `<td class="rt-num">${zs(n.z[k])}<div class="sub">(${n.raw[k]})</div></td>`).join('')}</tr>`).join('')}</tbody></table>
    ${r.notes.map(n => `<div class="sub" style="margin-top:6px">${esc(trs(n))}</div>`).join('')}`;
  }
  function excluded(list) {
    if (!list.length) return `<span class="sub">${esc(T('None.', 'Κανένας.'))}</span>`;
    return `<div class="ta-insuff" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px 14px;font-size:12px">${list.slice(0, 18).map(x => `<div style="padding:5px 8px;border-radius:8px;border:1px dashed rgba(242,184,75,.35);color:var(--mut)"><b style="color:var(--text)">${esc(x.name)}</b> ${x.minutes ?? esc(T('unknown', 'άγνωστο'))} ${esc(T('min', 'λεπτά'))}<br>${esc(trs(x.reasons[0]))}</div>`).join('')}</div>${list.length > 18 ? `<div class="sub">+${list.length - 18} ${esc(T('more not shown', 'ακόμη δεν εμφανίζονται'))}</div>` : ''}`;
  }
  PY.register('similar', 'Similar Players', 62, 'Recruit', async () => {
    const o = await api('/similar/overview?min_minutes=' + ui.min), usable = o.players.filter(p => p.usable);
    if (!usable.find(p => p.id === ui.id)) ui.id = (o.example && o.example.player_id) || (usable[0] && usable[0].id) || null;
    PY.shell('similar', `${PY.head(T('Similar Player Finder', 'Εύρεση Παρόμοιων Παικτών'), T('Find players with a similar per-90 profile, standardised within position and league group. Treat a match as a place to start looking, never as a replacement verdict.', 'Βρείτε παίκτες με παρόμοιο προφίλ ανά 90, τυποποιημένο εντός θέσης και ομάδας πρωταθλημάτων. Μια ταύτιση είναι σημείο εκκίνησης της αναζήτησης, ποτέ ετυμηγορία αντικατάστασης.'))}
    <div class="rt-wrap"><div class="row" style="gap:8px"><span class="pill p-violet">${esc(trs(o.evidence_label))}</span>${syn}</div>
      <div class="card"><div class="rt-ctl"><label>${esc(T('Player', 'Παίκτης'))} <select id="sm-p">${usable.map(p => `<option value="${esc(p.id)}" ${p.id === ui.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.position)}, ${esc(p.league_group || '')})</option>`).join('')}</select></label>
        <label>${esc(T('Neighbours', 'Γείτονες'))} <select id="sm-k">${[3, 5, 8, 12].map(k => `<option ${k === ui.k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label>${esc(T('Minimum minutes', 'Ελάχιστα λεπτά'))} <input id="sm-m" type="number" min="0" max="5000" step="100" value="${ui.min}" style="width:90px"></label>
        <span class="pill p-teal">${o.n_usable} ${esc(T('comparable', 'συγκρίσιμοι'))}</span><span class="pill p-gold">${o.n_excluded} ${esc(T('not scored', 'χωρίς βαθμό'))}</span><span class="pill">${esc(o.season)}</span></div><div id="sm-err"></div></div>
      <div class="card"><h3>${esc(T('Most similar players', 'Πιο παρόμοιοι παίκτες'))}</h3><div id="sm-res"><div class="sub">${esc(T('Loading', 'Φόρτωση'))}</div></div></div>
      <div class="card"><h3>${esc(T('Not scored', 'Χωρίς βαθμό'))} <span class="sub">(${esc(T('below the minutes threshold, a missing metric, or a group too small to standardise; never scored as zero', 'κάτω από το όριο λεπτών, ελλείπουσα μετρική ή ομάδα πολύ μικρή για τυποποίηση· ποτέ δεν βαθμολογούνται ως μηδέν'))})</span></h3>${excluded(o.excluded)}</div>
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει αυτό'))}</b><ul>${o.not_shown.map(n => `<li>${esc(trs(n))}</li>`).join('')}</ul></div></div>`);
    const run = async () => { try { msg($('#sm-err'), null); const r = await api(`/similar?player_id=${encodeURIComponent(ui.id)}&k=${ui.k}&min_minutes=${ui.min}`); $('#sm-res').innerHTML = result(r); } catch (e) { msg($('#sm-err'), e); } };
    $('#sm-p').onchange = (e) => { ui.id = e.target.value; run(); };
    $('#sm-k').onchange = (e) => { ui.k = Number(e.target.value); run(); };
    $('#sm-m').onchange = (e) => { const v = Math.max(0, Math.min(5000, Math.round(Number(e.target.value) || 0))); ui.min = v; PY.render(); };
    if (ui.id) run(); else $('#sm-res').innerHTML = `<div class="banner">${esc(T('Abstains: no player meets the evidence rules at this minutes threshold.', 'Δεν υπολογίστηκε: κανένας παίκτης δεν πληροί τους κανόνες τεκμηρίων σε αυτό το όριο λεπτών.'))}</div>`;
  });
})();
