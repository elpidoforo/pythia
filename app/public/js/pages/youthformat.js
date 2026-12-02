// Youth Formats: match lengths by season, age category and competition, and a calculator for the share of a match a player played.
// No length is built in. A length is shown only if it is cited or typed by a user as a labelled assumption. Synthetic sample in the demo workspace.
(function () {
  if (!document.getElementById('ratings-css')) { const l = document.createElement('link'); l.id = 'ratings-css'; l.rel = 'stylesheet'; l.href = '/css/ratings.css'; document.head.appendChild(l); }
  const { $, esc, api, msg, syn, dt } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { result: null, form: { season: '2025/26', category: 'U15', competition: '', played: '60', assumed: '' } };
  const LABEL = { cited_handoff: ['Cited in the handoff sources, not independently verified', 'Παρατίθεται στις πηγές του φακέλου, δεν έχει επαληθευτεί ανεξάρτητα'], cited_user: ['Cited by a user (source typed in)', 'Παρατίθεται από χρήστη (πηγή καταχωρισμένη)'], assumption: ['User assumption, not a verified rule', 'Υπόθεση χρήστη, όχι επαληθευμένος κανόνας'] };
  const L = (k) => (LABEL[k] ? T(LABEL[k][0], LABEL[k][1]) : k);
  const REASON = {
    length_unknown: ['The match length is unknown, so no share is computed.', 'Η διάρκεια του αγώνα είναι άγνωστη, οπότε δεν υπολογίζεται ποσοστό.'],
    played_invalid: ['Played minutes must be a number from 0 upward.', 'Τα λεπτά συμμετοχής πρέπει να είναι αριθμός από 0 και πάνω.'],
    assumed_length_invalid: ['An assumed length must be a whole number from 10 to 120.', 'Η υποθετική διάρκεια πρέπει να είναι ακέραιος αριθμός από 10 έως 120.'],
  };
  const FIELD = { season: ['Season must look like 2025/26 (two consecutive years).', 'Η σεζόν πρέπει να μοιάζει με 2025/26 (δύο διαδοχικά έτη).'], category: ['Age category must look like U15 (U5 to U23).', 'Η ηλικιακή κατηγορία πρέπει να μοιάζει με U15 (U5 έως U23).'] };
  const NOT_SHOWN_EL = {
    'No match length is built in. A length appears only if it was found in a cited source or typed by a user as a labelled assumption.': 'Καμία διάρκεια αγώνα δεν είναι ενσωματωμένη. Μια διάρκεια εμφανίζεται μόνο αν βρέθηκε σε πηγή ή καταχωρίστηκε από χρήστη ως επισημασμένη υπόθεση.',
    'When no rule is stored for the season and category the answer is "unknown: no rule for this season/category" and no share is computed.': 'Όταν δεν υπάρχει αποθηκευμένος κανόνας για τη σεζόν και την κατηγορία, η απάντηση είναι "άγνωστο: δεν υπάρχει κανόνας για αυτή τη σεζόν/κατηγορία" και δεν υπολογίζεται ποσοστό.',
    'The 70 and 80 minute lengths come from two Cyprus FA youth regulations quoted in the handoff (source ids 5.5 and 5.6). The regulations themselves were not read here, and the handoff does not name the competition, so check the rulebook before relying on them.': 'Οι διάρκειες των 70 και 80 λεπτών προέρχονται από δύο κανονισμούς νέων της ΚΟΠ που παρατίθενται στον φάκελο (πηγές 5.5 και 5.6). Οι ίδιοι οι κανονισμοί δεν διαβάστηκαν εδώ και ο φάκελος δεν κατονομάζει το πρωτάθλημα, οπότε ελέγξτε τον κανονισμό πριν βασιστείτε σε αυτές.',
    'Current rules for each competition, including girls\' competitions, are not stored. They are the open question of this feature.': 'Οι τρέχοντες κανόνες κάθε διοργάνωσης, συμπεριλαμβανομένων των διοργανώσεων κοριτσιών, δεν είναι αποθηκευμένοι. Είναι το ανοιχτό ερώτημα αυτής της λειτουργίας.',
    'The share is played minutes divided by the scheduled match length. Extra time, a shortened or abandoned match and film coverage are not modelled. Film coverage is a separate measure.': 'Το ποσοστό είναι τα λεπτά συμμετοχής δια της προγραμματισμένης διάρκειας. Παράταση, μειωμένος ή διακοπείς αγώνας και κάλυψη βίντεο δεν μοντελοποιούνται. Η κάλυψη βίντεο είναι ξεχωριστό μέτρο.',
    'Played minutes above the match length are flagged and no share is shown.': 'Λεπτά συμμετοχής πάνω από τη διάρκεια του αγώνα επισημαίνονται και δεν εμφανίζεται ποσοστό.',
    'An assumed length typed into the calculator is used for that calculation only, is labelled as an assumption and is not saved.': 'Μια υποθετική διάρκεια που πληκτρολογείται στο εργαλείο χρησιμοποιείται μόνο για τον συγκεκριμένο υπολογισμό, επισημαίνεται ως υπόθεση και δεν αποθηκεύεται.',
    'Saved rows cannot be edited or deleted. A newer row for the same season, category and competition supersedes the older one; the older stays in the table.': 'Οι αποθηκευμένες γραμμές δεν τροποποιούνται ούτε διαγράφονται. Μια νεότερη γραμμή για την ίδια σεζόν, κατηγορία και διοργάνωση αντικαθιστά την παλαιότερη· η παλαιότερη παραμένει στον πίνακα.',
  };
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() !== 'el') return x; return NOT_SHOWN_EL[x] || x; };
  trs.codes = {}; PY.greek = PY.greek || {}; PY.greek.youthformat = trs;
  const num = (v) => (Math.round(v * 10) / 10).toString();

  function resultBox(r) {
    if (!r) return `<div class="sub">${esc(T('Enter a season, a category and the played minutes, then press Calculate.', 'Εισάγετε σεζόν, κατηγορία και λεπτά συμμετοχής και πατήστε Υπολογισμός.'))}</div>`;
    const f = r.format || {};
    if (r.status === 'invalid') return `<div class="err">${esc(FIELD[f.field] ? T(FIELD[f.field][0], FIELD[f.field][1]) : f.message)}</div>`;
    if (r.status === 'ambiguous') return `<div class="banner">${esc(T('Several competitions have different lengths for this season and category. Name the competition.', 'Διάφορες διοργανώσεις έχουν διαφορετικές διάρκειες για αυτή τη σεζόν και κατηγορία. Δηλώστε τη διοργάνωση.'))} <span class="sub">${esc((f.competitions_with_rules || []).join(' · '))}</span></div>`;
    if (r.status === 'unknown') return `<div class="banner"><b>${esc(T('Unknown: no rule for this season/category.', 'Άγνωστο: δεν υπάρχει κανόνας για αυτή τη σεζόν/κατηγορία.'))}</b> ${esc(T('No share is computed and no length is guessed. Add a cited format below, or type an assumed length to see a labelled assumption.', 'Δεν υπολογίζεται ποσοστό και δεν μαντεύεται διάρκεια. Προσθέστε μορφή με πηγή παρακάτω ή πληκτρολογήστε υποθετική διάρκεια για επισημασμένη υπόθεση.'))}
      ${f.competitions_with_rules && f.competitions_with_rules.length ? `<div class="sub">${esc(T('Rules exist for this season and category under: ', 'Υπάρχουν κανόνες για αυτή τη σεζόν και κατηγορία στις διοργανώσεις: '))}${esc(f.competitions_with_rules.join(' · '))}</div>` : ''}</div>`;
    const basis = r.length_basis === 'rule' ? `${esc(T('Rule', 'Κανόνας'))}: ${esc(f.row.competition)} · ${esc(L(f.row.evidence_label))} · ${esc(f.row.source)}${f.row.is_synthetic ? ' ' + syn : ''}` : `<span class="pill p-gold">${esc(T('Assumption', 'Υπόθεση'))}</span> ${esc(r.assumption_note ? T(r.assumption_note, 'Υποθετική διάρκεια που πληκτρολόγησε ο χρήστης για αυτόν τον υπολογισμό. Δεν είναι κανόνας και δεν αποθηκεύεται.') : '')}`;
    if (r.status === 'refused') return `<div class="err">${esc(REASON[r.reason] ? T(REASON[r.reason][0], REASON[r.reason][1]) : r.message)}</div>`;
    if (r.status === 'flagged') return `<div class="err"><b>${esc(T('Flagged:', 'Επισήμανση:'))}</b> ${esc(T(`Played minutes (${r.played}) are more than the match length (${r.length_minutes}). Check the season, category, competition and minutes. No share is shown.`, `Τα λεπτά συμμετοχής (${r.played}) είναι περισσότερα από τη διάρκεια του αγώνα (${r.length_minutes}). Ελέγξτε τη σεζόν, την κατηγορία, τη διοργάνωση και τα λεπτά. Δεν εμφανίζεται ποσοστό.`))}</div><div class="sub">${basis}</div>`;
    return `<div class="card"><div style="font-size:28px;font-weight:700">${esc(num(r.share_percent))}%</div><div>${esc(T(`${r.played} played minutes of a ${r.length_minutes}-minute match`, `${r.played} λεπτά συμμετοχής σε αγώνα ${r.length_minutes} λεπτών`))} · ${esc(f.season || '')} ${esc(f.category || '')}</div><div class="sub">${basis}</div>
      ${f.note ? `<div class="sub">${esc(f.note)}</div>` : ''}<div class="sub">${esc(T('Played share only. Film coverage is a separate measure.', 'Μόνο ποσοστό συμμετοχής. Η κάλυψη βίντεο είναι ξεχωριστό μέτρο.'))}</div></div>`;
  }
  function calc(o) {
    const fm = ui.form;
    return `<div class="card"><h3>${esc(T('Played share calculator', 'Υπολογισμός ποσοστού συμμετοχής'))}</h3>
      <div class="sub">${esc(T('Season and category are checked first. If no rule is stored, nothing is computed.', 'Πρώτα ελέγχονται η σεζόν και η κατηγορία. Αν δεν υπάρχει αποθηκευμένος κανόνας, δεν υπολογίζεται τίποτα.'))}</div>
      <div class="rt-ctl"><label>${esc(T('Season (e.g. 2025/26)', 'Σεζόν (π.χ. 2025/26)'))} <input id="yf-s" maxlength="9" value="${esc(fm.season)}"></label>
      <label>${esc(T('Age category (e.g. U15)', 'Ηλικιακή κατηγορία (π.χ. U15)'))} <input id="yf-c" maxlength="10" value="${esc(fm.category)}"></label>
      <label>${esc(T('Competition (optional)', 'Διοργάνωση (προαιρετικό)'))} <input id="yf-k" maxlength="120" value="${esc(fm.competition)}" list="yf-comps"></label>
      <datalist id="yf-comps">${[...new Set(o.rows.map(r => r.competition))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      <label>${esc(T('Played minutes', 'Λεπτά συμμετοχής'))} <input id="yf-p" type="number" min="0" step="1" value="${esc(fm.played)}"></label>
      <label>${esc(T('Assumed length, only if no rule exists (optional)', 'Υποθετική διάρκεια, μόνο αν δεν υπάρχει κανόνας (προαιρετικό)'))} <input id="yf-a" type="number" min="10" max="120" step="1" value="${esc(fm.assumed)}"></label></div>
      <div class="row" style="gap:8px;margin-top:6px"><button class="btn" id="yf-go">${esc(T('Calculate', 'Υπολογισμός'))}</button><span id="yf-e0"></span></div>
      <div id="yf-res" style="margin-top:8px" aria-live="polite">${resultBox(ui.result)}</div></div>`;
  }
  function table(o) {
    if (o.empty) return `<div class="banner">${esc(T('No youth formats have been recorded in this workspace. Nothing is invented to fill the gap: add a format with its source, or enter an assumed length in the calculator.', 'Δεν έχουν καταγραφεί μορφές νέων σε αυτόν τον χώρο εργασίας. Δεν επινοείται τίποτα: προσθέστε μορφή με πηγή ή πληκτρολογήστε υποθετική διάρκεια στο εργαλείο.'))}</div>`;
    return `<div class="card"><h3>${esc(T('Recorded formats', 'Καταγεγραμμένες μορφές'))} <span class="pill">${o.total}</span></h3>
      <table><thead><tr><th>${esc(T('Season', 'Σεζόν'))}</th><th>${esc(T('Category', 'Κατηγορία'))}</th><th>${esc(T('Competition', 'Διοργάνωση'))}</th><th>${esc(T('Length (minutes)', 'Διάρκεια (λεπτά)'))}</th><th>${esc(T('Evidence', 'Τεκμήριο'))}</th><th>${esc(T('Source', 'Πηγή'))}</th><th>${esc(T('Added', 'Προστέθηκε'))}</th></tr></thead><tbody>
      ${o.rows.map(r => `<tr><td>${esc(r.season)}</td><td>${esc(r.category)}</td><td>${esc(r.competition)}</td><td class="rt-num">${r.length_minutes}</td><td>${esc(L(r.evidence_label))}${r.is_synthetic ? ' ' + syn : ''}</td><td class="sub">${esc(r.source)}${r.note ? `<div>${esc(r.note)}</div>` : ''}</td><td class="sub">${esc(dt(r.created_at))}</td></tr>`).join('')}</tbody></table>
      ${o.truncated ? `<div class="sub">${esc(T(`Showing ${o.rows.length} of ${o.total} rows.`, `Εμφανίζονται ${o.rows.length} από ${o.total} γραμμές.`))}</div>` : ''}</div>`;
  }
  function form(o) {
    if (!o.can_write) return '';
    return `<div class="card"><h3>${esc(T('Add a format', 'Προσθήκη μορφής'))}</h3>
      <div class="sub">${esc(T('Rows cannot be edited later; a newer row for the same season, category and competition replaces the older one in the calculator. Cite a document and page, or label it as an assumption.', 'Οι γραμμές δεν τροποποιούνται αργότερα· μια νεότερη γραμμή για την ίδια σεζόν, κατηγορία και διοργάνωση αντικαθιστά την παλαιότερη στο εργαλείο. Παραθέστε έγγραφο και σελίδα ή επισημάνετε ως υπόθεση.'))}</div>
      <div class="rt-ctl"><label>${esc(T('Season', 'Σεζόν'))} <input id="yf-ns" maxlength="9" placeholder="2025/26"></label><label>${esc(T('Age category', 'Ηλικιακή κατηγορία'))} <input id="yf-nc" maxlength="10" placeholder="U15"></label>
      <label>${esc(T('Competition (write Unspecified if the rule names none)', 'Διοργάνωση (γράψτε Unspecified αν ο κανόνας δεν αναφέρει)'))} <input id="yf-nk" maxlength="120"></label>
      <label>${esc(T('Length in minutes', 'Διάρκεια σε λεπτά'))} <input id="yf-nl" type="number" min="${o.length_bounds.min}" max="${o.length_bounds.max}" step="1"></label>
      <label>${esc(T('Evidence', 'Τεκμήριο'))} <select id="yf-ne">${o.user_labels.map(k => `<option value="${esc(k)}">${esc(L(k))}</option>`).join('')}</select></label>
      <label>${esc(T('Source (document and page) or who assumed it and why', 'Πηγή (έγγραφο και σελίδα) ή ποιος το υπέθεσε και γιατί'))} <input id="yf-nr" maxlength="300"></label>
      <label>${esc(T('Note (optional)', 'Σημείωση (προαιρετικό)'))} <input id="yf-nn" maxlength="300"></label></div>
      <div class="row" style="gap:8px;margin-top:6px"><button class="btn" id="yf-add">${esc(T('Save format', 'Αποθήκευση μορφής'))}</button><span id="yf-e1"></span></div></div>`;
  }
  PY.register('youthformat', 'Youth Formats', 72, 'Pathways', async () => {
    const o = await api('/youthformat');
    PY.shell('youthformat', `${PY.head(T('Youth Formats', 'Μορφές Νέων'), T('How long a youth match lasts depends on the season, the age category and the competition. Check those first, then see what share of the match a player played.', 'Η διάρκεια ενός αγώνα νέων εξαρτάται από τη σεζόν, την ηλικιακή κατηγορία και τη διοργάνωση. Ελέγξτε πρώτα αυτά και μετά δείτε ποιο ποσοστό του αγώνα έπαιξε ο παίκτης.'))}
    <div class="rt-wrap">${o.is_synthetic ? `<div class="row" style="gap:8px">${syn}</div><div class="banner">${esc(T('Synthetic sample workspace: the 70 and 80 minute lengths are quoted from the handoff sources (Cyprus FA youth rules 2018/19 and 2025/26, ids 5.5 and 5.6); none is invented, and the competition is not named there. Check the rulebook before relying on them.', 'Συνθετικός χώρος εργασίας: οι διάρκειες των 70 και 80 λεπτών παρατίθενται από τις πηγές του φακέλου (κανονισμοί νέων ΚΟΠ 2018/19 και 2025/26, πηγές 5.5 και 5.6)· καμία δεν είναι επινοημένη και η διοργάνωση δεν κατονομάζεται εκεί. Ελέγξτε τον κανονισμό πριν βασιστείτε σε αυτές.'))}</div>` : ''}
      ${calc(o)}${table(o)}${form(o)}
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${o.not_shown.map(x => `<li>${esc(trs(x))}</li>`).join('')}</ul></div></div>`);
    const read = () => { ui.form = { season: $('#yf-s').value, category: $('#yf-c').value, competition: $('#yf-k').value, played: $('#yf-p').value, assumed: $('#yf-a').value }; return ui.form; };
    $('#yf-go').onclick = async () => {
      const f = read(), qs = new URLSearchParams({ season: f.season, category: f.category, competition: f.competition, played: f.played, assumed_length: f.assumed });
      try { ui.result = await api('/youthformat/calc?' + qs.toString()); $('#yf-res').innerHTML = resultBox(ui.result); $('#yf-e0').innerHTML = ''; } catch (e) { msg($('#yf-e0'), e); }
    };
    if ($('#yf-add')) $('#yf-add').onclick = async () => {
      try { await api('/youthformat', { season: $('#yf-ns').value, category: $('#yf-nc').value, competition: $('#yf-nk').value, length_minutes: $('#yf-nl').value, evidence_label: $('#yf-ne').value, source: $('#yf-nr').value, note: $('#yf-nn').value }); ui.result = null; PY.render(); } catch (e) { msg($('#yf-e1'), e); }
    };
  });
})();
