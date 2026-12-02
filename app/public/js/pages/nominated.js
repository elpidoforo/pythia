// Nominated Players: a club nominates a named player against a brief; the brief's filters are re-run, failed filters become an explicit exception
// recorded beside the search result (never changing it). Response cadence by club. Synthetic sample in the demo workspace.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn, dt } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { brief: '', open: null };
  const FILTER = { role: ['Role', 'Ρόλος'], style: ['Style', 'Στυλ'], age_min: ['Minimum age', 'Ελάχιστη ηλικία'], age_max: ['Maximum age', 'Μέγιστη ηλικία'], wage_ceiling_eur: ['Wage ceiling (EUR per year)', 'Ανώτατο μισθολογικό όριο (EUR ετησίως)'], budget_eur: ['Fee budget (EUR)', 'Προϋπολογισμός τιμήματος (EUR)'] };
  const STATUS = { pass: ['Pass', 'Πέρασε', 'p-teal'], fail: ['Fail', 'Απέτυχε', 'p-red'], unknown: ['Unknown', 'Άγνωστο', 'p-gold'], withheld: ['Withheld for your role', 'Αποκρύπτεται για τον ρόλο σας', 'p-gold'], not_set: ['Not set in brief', 'Δεν ορίζεται στο brief', ''], not_checked: ['Not checked per player', 'Δεν ελέγχεται ανά παίκτη', ''] };
  const WHY = { no_value: ['No value stored for this player. Not counted as a pass or a fail.', 'Δεν υπάρχει αποθηκευμένη τιμή για τον παίκτη. Δεν μετράται ως επιτυχία ή αποτυχία.'], wage_unknown: ['Wage is unknown. Not counted as a pass or a fail.', 'Ο μισθός είναι άγνωστος. Δεν μετράται ως επιτυχία ή αποτυχία.'], no_fees_view: ['Your role cannot view wages, so this filter is not shown.', 'Ο ρόλος σας δεν βλέπει μισθούς, οπότε το φίλτρο δεν εμφανίζεται.'], fee_not_per_player: ['No asking fee is stored per player. Fee ranges are checked in the Decision Room.', 'Δεν αποθηκεύεται τίμημα ανά παίκτη. Τα εύρη τιμήματος ελέγχονται στην Αίθουσα Αποφάσεων.'] };
  const VERDICT = { pass: ['All set filters passed', 'Όλα τα φίλτρα πέρασαν', 'p-teal'], fail: ['Fails at least one filter', 'Αποτυγχάνει σε τουλάχιστον ένα φίλτρο', 'p-red'], unknown: ['No fail, some unknown', 'Καμία αποτυχία, κάποια άγνωστα', 'p-gold'], no_filters: ['Brief sets no filters', 'Το brief δεν ορίζει φίλτρα', ''] };
  const STATE = { pending: ['Awaiting response', 'Αναμένει απάντηση', 'p-gold'], assessed: ['Assessed', 'Αξιολογήθηκε', 'p-teal'], declined: ['Declined', 'Απορρίφθηκε', 'p-violet'] };
  const L = (m, k) => { const e = m[k]; return e ? T(e[0], e[1]) : esc(k); };
  const pill = (m, k) => { const e = m[k]; return e ? `<span class="pill ${e[2]}">${esc(T(e[0], e[1]))}</span>` : esc(k); };
  const val = (f) => { if (f.status === 'withheld' || f.status === 'not_set' || f.status === 'not_checked') return '-'; return f.value == null ? `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>` : esc(f.value); };
  const rule = (f) => (f.rule == null ? '-' : esc(f.key === 'age_min' ? '>= ' + f.rule : f.key === 'age_max' || f.key === 'wage_ceiling_eur' ? '<= ' + f.rule : f.rule));
  function filtersTable(n) {
    return `<table style="margin-top:6px"><thead><tr><th>${esc(T('Filter', 'Φίλτρο'))}</th><th>${esc(T('Brief rule', 'Κανόνας brief'))}</th><th>${esc(T('Player value', 'Τιμή παίκτη'))}</th><th>${esc(T('Result', 'Αποτέλεσμα'))}</th></tr></thead><tbody>
    ${n.filters.map(f => `<tr><td>${esc(T(...(FILTER[f.key] || [f.key, f.key])))}</td><td class="rt-num">${rule(f)}</td><td class="rt-num">${val(f)}</td><td>${pill(STATUS, f.status)}${f.why && WHY[f.why] ? `<div class="sub">${esc(T(...WHY[f.why]))}</div>` : ''}</td></tr>`).join('')}</tbody></table>`;
  }
  function scoreBox(n) {
    const s = n.score || {};
    const body = s.hidden ? esc(trs(s.reason)) : s.abstain ? `${esc(T('Abstains', 'Δεν απαντά'))}: ${esc(trs(s.reason))}` : s.score == null ? esc(T('No season data: score unknown.', 'Χωρίς δεδομένα σεζόν: βαθμολογία άγνωστη.')) : `<b>${esc(s.score)}</b> <span class="sub">${esc(s.season)} · ${esc(s.minutes)} min · ${esc(trs(s.method))}</span>`;
    return `<div class="sub">${esc(T('Model score (unchanged by any exception)', 'Βαθμολογία μοντέλου (δεν αλλάζει από καμία εξαίρεση)'))}: ${body}</div><div class="sub">${esc(T('Evidence label', 'Ετικέτα τεκμηρίου'))}: <span class="pill p-violet">${esc(trs(n.evidence_label))}</span></div>`;
  }
  function exceptionBox(n, canWrite) {
    const e = n.exception, r = n.response; if (!e) return '';
    const fl = e.failed_filters.map(k => T(...(FILTER[k] || [k, k]))).join(', ');
    return `<div class="rt-note" style="border-color:rgba(255,107,107,.5)"><b>${esc(T('Exception', 'Εξαίρεση'))}</b> ${esc(T('for failed filters', 'για φίλτρα που απέτυχαν'))}: ${esc(fl)}
      <div style="margin-top:6px"><b>${esc(T('Club stated reason', 'Δηλωμένος λόγος της ομάδας'))}</b> <span class="sub">(${esc(T('club-stated, not verified by Pythia', 'δήλωση της ομάδας, δεν έχει επαληθευτεί από την Pythia'))})</span><br>${esc(e.club_reason || T('none recorded', 'δεν καταγράφηκε'))}</div>
      <div style="margin-top:6px"><b>${esc(T('Analyst assessment', 'Αξιολόγηση αναλυτή'))}</b><br>${r ? esc(e.analyst_assessment) : `<span class="sub">${esc(T('Not yet assessed.', 'Δεν έχει αξιολογηθεί ακόμη.'))}</span>`}</div>
      <div style="margin-top:6px"><b>${esc(T('Decision', 'Απόφαση'))}</b>: ${r ? `${pill(STATE, n.status)} ${esc(T('by', 'από'))} ${esc(PY.userName(r.decided_by))} · ${esc(dt(r.decided_at))}` : `<span class="sub">${esc(T('Pending', 'Σε αναμονή'))}</span>`}</div>
      <div class="sub" style="margin-top:6px">${esc(T('Recorded beside the search result. It does not change the filters, the score or the rank.', 'Καταγράφεται δίπλα στο αποτέλεσμα αναζήτησης. Δεν αλλάζει τα φίλτρα, τη βαθμολογία ή την κατάταξη.'))}</div></div>`;
  }
  function respondForm(n, canWrite) {
    if (n.response) return n.exception ? '' : `<div class="sub">${esc(T('Response', 'Απάντηση'))}: ${pill(STATE, n.status)} ${esc(PY.userName(n.response.decided_by))} · ${esc(dt(n.response.decided_at))}<br>${esc(n.response.assessment)}</div>`;
    if (!canWrite) return `<div class="sub">${esc(T('Awaiting an analyst response. Your role can view only.', 'Αναμένει απάντηση αναλυτή. Ο ρόλος σας μπορεί μόνο να βλέπει.'))}</div>`;
    return `<div class="card" style="margin-top:8px"><h3>${esc(T('Respond', 'Απάντηση'))}</h3><div class="rt-ctl"><label>${esc(T('Decision', 'Απόφαση'))} <select id="nm-d"><option value="assess">${esc(T('Assess', 'Αξιολόγηση'))}</option><option value="decline">${esc(T('Decline', 'Απόρριψη'))}</option></select></label></div>
      <label style="display:block;margin-top:6px">${esc(T('Assessment (required)', 'Αξιολόγηση (υποχρεωτική)'))}<textarea id="nm-a" rows="3" maxlength="4000" style="width:100%"></textarea></label>
      <div class="row" style="margin-top:6px"><button class="btn" id="nm-r">${esc(T('Record decision', 'Καταγραφή απόφασης'))}</button></div><div id="nm-e2"></div></div>`;
  }
  function detail(n, canWrite) {
    return `<div class="card"><h3>${esc(n.player.name || n.player.id)} <span class="sub">${esc(n.player.position || '')} · ${esc(T('nominated by', 'προτάθηκε από'))} ${esc(n.club)} · ${esc(dt(n.nominated_at))}</span></h3>
      <div class="sub">${esc(T('Brief', 'Brief'))}: ${esc(n.brief ? n.brief.title : '-')} (v${esc(n.brief ? n.brief.version : '-')}) · ${esc(T('age at nomination', 'ηλικία κατά την πρόταση'))}: ${n.player.age_at_nomination == null ? esc(T('unknown', 'άγνωστη')) : esc(n.player.age_at_nomination)}</div>
      <div style="margin-top:6px"><b>${esc(T('Search result', 'Αποτέλεσμα αναζήτησης'))}</b>: ${pill(VERDICT, n.search_result.verdict)}</div>${filtersTable(n)}<div style="margin-top:6px">${scoreBox(n)}</div>
      ${n.exception ? '' : n.club_reason ? `<div class="sub" style="margin-top:6px">${esc(T('Club reason', 'Λόγος ομάδας'))}: ${esc(n.club_reason)}</div>` : ''}
      <div style="margin-top:8px">${exceptionBox(n, canWrite)}</div>${respondForm(n, canWrite)}</div>`;
  }
  // Greek for the server's not-shown list, evidence label and reasons, keyed by the exact English string; unknown text stays English.
  // Machine draft: a native Greek-speaking scout must review it in context before it is called reviewed.
  const EL = {
    'A nomination exception does not change the player\'s search result, score or rank. It is a record beside them.': 'Η εξαίρεση μιας πρότασης δεν αλλάζει το αποτέλεσμα αναζήτησης, τη βαθμολογία ή την κατάταξη του παίκτη. Είναι καταγραφή δίπλα τους.',
    'A filter with missing data is shown as unknown. It is not counted as a pass and not as a fail.': 'Φίλτρο με ελλιπή δεδομένα εμφανίζεται ως άγνωστο. Δεν μετράει ούτε ως επιτυχία ούτε ως αποτυχία.',
    'The fee budget is not checked per player: no asking fee is stored. The Decision Room checks fee ranges.': 'Το budget αμοιβής μεταγραφής δεν ελέγχεται ανά παίκτη: δεν αποθηκεύεται ζητούμενο ποσό. Η Αίθουσα Αποφάσεων ελέγχει τα εύρη αμοιβών.',
    'The club reason is the nominator\'s own words. Pythia has not verified it.': 'Ο λόγος της ομάδας είναι τα δικά της λόγια που πρότεινε τον παίκτη. Η Pythia δεν τον έχει επαληθεύσει.',
    'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director).': 'Παίκτης που σημειώνεται ως ανήλικος εμφανίζεται μόνο με αρχικά, εκτός αν ο ρόλος σας μπορεί να βλέπει ανηλίκους (αθλητικός διευθυντής).',
    'Response cadence is days from nomination to the analyst response; it is not a measure of the quality of the assessment.': 'Ο ρυθμός απάντησης είναι οι ημέρες από την πρόταση έως την απάντηση του αναλυτή· δεν μετρά την ποιότητα της αξιολόγησης.',
    'proposed for our product (filter re-check on the brief spec; club reason is club-stated and not verified by Pythia)': 'προτεινόμενο για το προϊόν μας (επανέλεγχος φίλτρων με βάση τις προδιαγραφές του brief· ο λόγος της ομάδας είναι δήλωση της ομάδας και δεν επαληθεύεται από την Pythia)',
    'Club-stated; not verified by Pythia.': 'Δήλωση της ομάδας· δεν επαληθεύεται από την Pythia.',
    'Recorded beside the search result. It does not change the filters, the score or the rank.': 'Καταγράφεται δίπλα στο αποτέλεσμα αναζήτησης. Δεν αλλάζει τα φίλτρα, τη βαθμολογία ή την κατάταξη.',
    'Transparent z-score baseline of 4 role metrics (synthetic data). Not a forecast.': 'Διαφανής βάση z-score σε 4 μετρικές ρόλου (συνθετικά δεδομένα). Δεν είναι πρόβλεψη.',
    'Your role cannot view player scores.': 'Ο ρόλος σας δεν μπορεί να βλέπει βαθμολογίες παικτών.',
  };
  const RULES = [
    [/^Only (\d+) responses?; a median needs at least (\d+)\. No figure is shown\.$/, (m) => `Μόνο ${m[1]} ${m[1] === '1' ? 'απάντηση' : 'απαντήσεις'}· η διάμεσος χρειάζεται τουλάχιστον ${m[2]}. Δεν εμφανίζεται αριθμός.`],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() !== 'el') return x; if (EL[x]) return EL[x]; for (const [re, fn] of RULES) { const m = re.exec(x); if (m) return fn(m); } return x; };
  PY.greek = PY.greek || {}; PY.greek.nominated = trs;
  const num = (v) => (v == null ? esc(T('unknown', 'άγνωστο')) : esc(v));
  function cadenceCard(c) {
    const row = (name, x) => `<tr><td>${name}</td><td class="rt-num">${x.responded}</td><td class="rt-num">${x.pending}</td><td class="rt-num">${x.abstain ? `<span class="rt-unk">${esc(T('abstains', 'δεν απαντά'))}</span>` : esc(x.median_days)}</td><td class="rt-num">${x.abstain ? '-' : esc(x.min_days) + ' to ' + esc(x.max_days)}</td><td class="sub">${x.abstain ? esc(T(`Only ${x.responded} response${x.responded === 1 ? '' : 's'}; at least ${c.min_responses} are needed.`, `Μόνο ${x.responded} ${x.responded === 1 ? 'απάντηση' : 'απαντήσεις'}· χρειάζονται τουλάχιστον ${c.min_responses}.`)) : ''}${x.invalid ? ' ' + esc(T(`${x.invalid} with an invalid date left out.`, `${x.invalid} με άκυρη ημερομηνία εξαιρέθηκαν.`)) : ''}</td></tr>`;
    return `<div class="card"><h3>${esc(T('Response cadence by club', 'Ρυθμός απάντησης ανά ομάδα'))} <span class="sub">${esc(T('days from nomination to analyst response; median shown from 3 responses', 'ημέρες από την πρόταση έως την απάντηση αναλυτή· διάμεσος από 3 απαντήσεις'))}</span></h3>
      <table><thead><tr><th>${esc(T('Club', 'Ομάδα'))}</th><th class="rt-num">${esc(T('Responses', 'Απαντήσεις'))}</th><th class="rt-num">${esc(T('Pending', 'Σε αναμονή'))}</th><th class="rt-num">${esc(T('Median days', 'Διάμεσος (ημέρες)'))}</th><th class="rt-num">${esc(T('Range', 'Εύρος'))}</th><th></th></tr></thead><tbody>
      ${c.by_club.map(x => row(esc(x.club), x)).join('') || `<tr><td colspan="6" class="sub">${esc(T('No nominations yet.', 'Δεν υπάρχουν προτάσεις ακόμη.'))}</td></tr>`}${row('<b>' + esc(T('All clubs', 'Όλες οι ομάδες')) + '</b>', c.overall)}</tbody></table></div>`;
  }
  function nominateCard(o) {
    if (!o.can_write) return '';
    if (!o.briefs.length) return `<div class="card"><h3>${esc(T('Record a nomination', 'Καταγραφή πρότασης'))}</h3><div class="sub">${esc(T('Create a brief first: a nomination is made against a brief.', 'Δημιουργήστε πρώτα ένα brief: η πρόταση γίνεται απέναντι σε brief.'))}</div></div>`;
    return `<div class="card"><h3>${esc(T('Record a nomination', 'Καταγραφή πρότασης'))}</h3><div class="rt-ctl">
      <label>${esc(T('Brief', 'Brief'))} <select id="nm-b">${o.briefs.map(b => `<option value="${esc(b.id)}" ${b.id === (ui.brief || o.briefs[0].id) ? 'selected' : ''}>${esc(b.title)}</option>`).join('')}</select></label>
      <label>${esc(T('Player', 'Παίκτης'))} <select id="nm-p">${o.players.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.position)})</option>`).join('')}</select></label>
      <label>${esc(T('Nominating club', 'Ομάδα που προτείνει'))} <input id="nm-c" maxlength="120"></label></div>
      <label style="display:block;margin-top:6px">${esc(T('Club stated reason (required if the player fails a filter)', 'Δηλωμένος λόγος της ομάδας (υποχρεωτικός αν ο παίκτης αποτυγχάνει σε φίλτρο)'))}<textarea id="nm-s" rows="2" maxlength="2000" style="width:100%"></textarea></label>
      <div class="row" style="margin-top:6px"><button class="btn" id="nm-n">${esc(T('Record nomination', 'Καταγραφή πρότασης'))}</button></div><div id="nm-e1"></div></div>`;
  }
  PY.register('nominated', 'Nominated Players', 66, 'Recruit', async () => {
    const o = await api('/nominated' + (ui.brief ? '?brief_id=' + encodeURIComponent(ui.brief) : '')), cur = o.nominations.find(n => n.id === ui.open) || o.nominations[0] || null;
    PY.shell('nominated', `${PY.head(T('Nominated Players', 'Προτεινόμενοι παίκτες'), T('A club names a player for a brief. The brief filters are re-run and any exception is recorded beside the result.', 'Μια ομάδα προτείνει παίκτη για ένα brief. Τα φίλτρα του brief εκτελούνται ξανά και κάθε εξαίρεση καταγράφεται δίπλα στο αποτέλεσμα.'))}
    <div class="rt-wrap"><div class="row" style="gap:8px"><span class="pill p-violet">${esc(trs(o.evidence_label))}</span>${o.is_synthetic ? syn : ''}</div>
      ${o.is_synthetic ? `<div class="banner">${esc(T('Synthetic sample: invented players, clubs and nominations, not real people.', 'Συνθετικό δείγμα: επινοημένοι παίκτες, ομάδες και προτάσεις, όχι πραγματικά πρόσωπα.'))}</div>` : ''}
      ${o.empty ? `<div class="banner">${esc(T('No nominations have been recorded in this workspace. Nothing is invented to fill the gap.', 'Δεν έχουν καταγραφεί προτάσεις σε αυτόν τον χώρο εργασίας. Δεν επινοείται τίποτα για να καλυφθεί το κενό.'))}</div>` : ''}
      <div class="card"><div class="rt-ctl"><label>${esc(T('Brief', 'Brief'))} <select id="nm-f"><option value="">${esc(T('All briefs', 'Όλα τα brief'))}</option>${o.briefs.map(b => `<option value="${esc(b.id)}" ${b.id === ui.brief ? 'selected' : ''}>${esc(b.title)}</option>`).join('')}</select></label><span class="pill">${o.nominations.length} ${esc(T('nominations', 'προτάσεις'))}</span></div>
      ${o.truncated ? `<div class="banner">${esc(T('Showing ' + o.nominations.length + ' of ' + o.total + ' nominations (newest first). Cadence covers all of them.', 'Εμφανίζονται ' + o.nominations.length + ' από ' + o.total + ' προτάσεις (οι νεότερες πρώτα). Η καταγραφή ρυθμού καλύπτει όλες.'))}</div>` : ''}
      ${o.nominations.length ? `<table style="margin-top:8px"><thead><tr><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('Nominated by', 'Προτάθηκε από'))}</th><th>${esc(T('Search result', 'Αποτέλεσμα αναζήτησης'))}</th><th>${esc(T('Exception', 'Εξαίρεση'))}</th><th>${esc(T('Status', 'Κατάσταση'))}</th></tr></thead><tbody>
      ${o.nominations.map(n => `<tr class="nm-row" data-id="${esc(n.id)}" style="cursor:pointer;${cur && n.id === cur.id ? 'background:rgba(52,211,181,.1)' : ''}"><td>${esc(n.player.name || n.player.id)}<div class="sub">${esc(n.player.position || '')}</div></td><td>${esc(n.club)}<div class="sub">${esc(dt(n.nominated_at))}</div></td><td>${pill(VERDICT, n.search_result.verdict)}</td><td>${n.exception ? `<span class="pill p-red">${esc(T('Exception', 'Εξαίρεση'))}</span>` : '-'}</td><td>${pill(STATE, n.status)}</td></tr>`).join('')}</tbody></table>` : ''}</div>
      ${cur ? detail(cur, o.can_write) : ''}${nominateCard(o)}${cadenceCard(o.cadence)}
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${o.not_shown.map(x => `<li>${esc(trs(x))}</li>`).join('')}</ul></div></div>`);
    $('#nm-f').onchange = (e) => { ui.brief = e.target.value; ui.open = null; PY.render(); };
    document.querySelectorAll('.nm-row').forEach(r => { r.onclick = () => { ui.open = r.dataset.id; PY.render(); }; });
    if ($('#nm-n')) $('#nm-n').onclick = async () => { try { const n = await api('/nominated', { brief_id: $('#nm-b').value, player_id: $('#nm-p').value, club: $('#nm-c').value, reason: $('#nm-s').value }); ui.open = n.id; PY.render(); } catch (e) { msg($('#nm-e1'), e); } };
    if ($('#nm-r')) $('#nm-r').onclick = async () => { try { await api('/nominated/' + encodeURIComponent(cur.id) + '/respond', { decision: $('#nm-d').value, assessment: $('#nm-a').value }); PY.render(); } catch (e) { msg($('#nm-e2'), e); } };
  });
})();
