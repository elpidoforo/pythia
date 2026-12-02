// Scout AI (module 82). An optional language model words rows already in the platform; code checks every claim. Green = verified against a row, red = unsupported.
(function () {
  if (!document.getElementById('sa-css')) { const l = document.createElement('link'); l.id = 'sa-css'; l.rel = 'stylesheet'; l.href = '/css/scoutai.css'; document.head.appendChild(l); }
  const { $, esc, api, msg } = PY;
  // EN and GR strings come from T(en, el). Report sentences, evidence and server notices are produced by code in English and shown as sent, except the fixed notices below.
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  // Greek for fixed server text, keyed by the exact English string; numbers inside reasons are handled by RULES. Unknown text stays English.
  // Machine draft: a native Greek-speaking scout must review it in context before it is called reviewed.
  const SRV = {
    'Keyword rules extract what the note claims; percentiles among same-position peers are computed in code. No language model is used.': 'Κανόνες λέξεων-κλειδιών εξάγουν τι ισχυρίζεται η σημείωση· τα ποσοστημόρια έναντι συναδέλφων της ίδιας θέσης υπολογίζονται στον κώδικα. Δεν χρησιμοποιείται γλωσσικό μοντέλο.',
    'Check this, not a verdict. Humans decide.': 'Ελέγξτε το, δεν είναι ετυμηγορία. Αποφασίζουν οι άνθρωποι.',
    'Synthetic sample data. A language model (when on) only words rows already in the platform; code checks every claim. Not a forecast.': 'Συνθετικά δεδομένα δείγματος. Ένα γλωσσικό μοντέλο (όταν είναι ανοιχτό) απλώς διατυπώνει γραμμές που υπάρχουν ήδη στην πλατφόρμα· ο κώδικας ελέγχει κάθε ισχυρισμό. Δεν είναι πρόβλεψη.',
    'AI-written, not a forecast': 'Γραμμένο από ΤΝ, όχι πρόβλεψη',
    'Template report written by code from the rows. No AI model was used.': 'Αναφορά-πρότυπο γραμμένη από κώδικα με βάση τις γραμμές. Δεν χρησιμοποιήθηκε μοντέλο ΤΝ.',
    'Check this (not a verdict): a scout note and the numbers may differ for good reasons.': 'Ελέγξτε το (δεν είναι ετυμηγορία): μια σημείωση σκάουτ και οι αριθμοί μπορεί να διαφέρουν για καλούς λόγους.',
    'This metric is unknown for the player (unknown is not zero), so nothing can be compared.': 'Η μετρική αυτή είναι άγνωστη για τον παίκτη (το άγνωστο δεν είναι μηδέν), άρα δεν υπάρχει τίποτα να συγκριθεί.',
  };
  const RULES = [
    [/^Only (\d+) comparable peers \(need (\d+)\): no percentile is computed\.$/, (m) => `Μόνο ${m[1]} συγκρίσιμοι συνάδελφοι της ίδιας θέσης (χρειάζονται ${m[2]}): δεν υπολογίζεται ποσοστημόριο.`],
    [/^Player has (\d+) minutes in the latest season \(need (\d+)\): sample too thin to compare\.$/, (m) => `Ο παίκτης έχει ${m[1]} λεπτά στην τελευταία σεζόν (χρειάζονται ${m[2]}): το δείγμα είναι πολύ μικρό για σύγκριση.`],
    [/^Note says strong, but the player is at percentile ([\d.]+) among (\d+) peers\.$/, (m) => `Η σημείωση λέει δυνατό, αλλά ο παίκτης βρίσκεται στο ποσοστημόριο ${m[1]} μεταξύ ${m[2]} συναδέλφων.`],
    [/^Note says weak, but the player is at percentile ([\d.]+) among (\d+) peers\.$/, (m) => `Η σημείωση λέει αδύνατο, αλλά ο παίκτης βρίσκεται στο ποσοστημόριο ${m[1]} μεταξύ ${m[2]} συναδέλφων.`],
    [/^Note and numbers point the same way \(percentile ([\d.]+) among (\d+) peers\)\.$/, (m) => `Η σημείωση και οι αριθμοί συμφωνούν (ποσοστημόριο ${m[1]} μεταξύ ${m[2]} συναδέλφων).`],
    [/^percentile ([\d.]+) among (\d+) peers: neither clearly for nor against the note\.$/, (m) => `ποσοστημόριο ${m[1]} μεταξύ ${m[2]} συναδέλφων: ούτε υπέρ ούτε κατά της σημείωσης με σαφήνεια.`],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() !== 'el') return x; if (SRV[x]) return SRV[x]; for (const [re, fn] of RULES) { const m = re.exec(x); if (m) return fn(m); } return x; };
  PY.greek = PY.greek || {}; PY.greek.scoutai = trs;
  const ui = { pos: 'CB', player: '', report: null, chk: null, busy: false };
  const REASON = () => ({ disabled: T('AI is off (no key)', 'Η ΤΝ είναι κλειστή (χωρίς κλειδί)'), cap_reached: T('Daily AI call cap reached', 'Συμπληρώθηκε το ημερήσιο όριο κλήσεων ΤΝ'), timeout: T('The model timed out', 'Το μοντέλο έληξε χρονικά'), canary_leak: T('Output rejected: it tried to reveal a protected token', 'Η έξοδος απορρίφθηκε: προσπάθησε να αποκαλύψει προστατευμένο διακριτικό'), not_json: T('Model did not return JSON', 'Το μοντέλο δεν επέστρεψε JSON'), schema: T('Model output did not match the schema', 'Η έξοδος του μοντέλου δεν ταίριαζε με το σχήμα'), no_verified_claims: T('No claim could be verified', 'Καμία διαπίστωση δεν επαληθεύτηκε'), bad_response: T('Bad model response', 'Κακή απάντηση μοντέλου'), network_error: T('Network error', 'Σφάλμα δικτύου') });
  const why = (r) => REASON()[r] || (r ? T('AI unavailable (', 'Η ΤΝ δεν είναι διαθέσιμη (') + r + ')' : '');
  const fmt = (v) => (v === null || v === undefined ? T('unknown', 'άγνωστο') : String(v));
  function banner(s) {
    return s.enabled
      ? `<div class="sa-banner on" role="status"><b>${esc(T('AI is ON', 'Η ΤΝ είναι ΑΝΟΙΧΤΗ'))}</b> ${esc(T('model', 'μοντέλο'))} ${esc(s.model)} · ${s.used_today} ${esc(T('of', 'από'))} ${s.daily_cap} ${esc(T('calls used today', 'κλήσεις σήμερα'))} <span>${esc(T('The key is never shown. The model only words rows already in the platform and every claim is checked.', 'Το κλειδί δεν εμφανίζεται ποτέ. Το μοντέλο διατυπώνει μόνο γραμμές που υπάρχουν ήδη στην πλατφόρμα και κάθε διαπίστωση ελέγχεται.'))}</span></div>`
      : `<div class="sa-banner off" role="status"><b>${esc(T('AI is OFF', 'Η ΤΝ είναι ΚΛΕΙΣΤΗ'))}</b> ${esc(T('reports are written by code from the rows', 'οι αναφορές γράφονται από κώδικα με βάση τις γραμμές'))} <span>${esc(T('No key is set on the server. Everything below still works, without a language model.', 'Δεν υπάρχει κλειδί στον διακομιστή. Όλα παρακάτω δουλεύουν, χωρίς γλωσσικό μοντέλο.'))}</span></div>`;
  }
  function reportCard(r) {
    if (!r) return `<div class="card"><h3>${esc(T('Report', 'Αναφορά'))}</h3><p class="sub">${esc(T('Pick a player and write a report. Each sentence is a claim tied to a row; it turns green when the number matches the row and red when it does not.', 'Διαλέξτε παίκτη και γράψτε αναφορά. Κάθε πρόταση είναι διαπίστωση δεμένη με μια γραμμή· γίνεται πράσινη όταν ο αριθμός ταιριάζει με τη γραμμή και κόκκινη όταν δεν ταιριάζει.'))}</p></div>`;
    const tag = r.source === 'ai' ? `<span class="sa-ai">${esc(T('AI-written, not a forecast', 'Γραμμένο από ΤΝ, όχι πρόβλεψη'))} · ${esc(r.model)}</span>` : `<span class="pill">${esc(trs(r.label))}</span>`;
    return `<div class="card"><h3>${esc(T('Report', 'Αναφορά'))} ${r.is_synthetic ? PY.syn : ''} ${tag}</h3>
      ${r.ai && r.ai.enabled && !r.ai.used ? `<p class="sub">${esc(T('The AI answer was not used (', 'Η απάντηση της ΤΝ δεν χρησιμοποιήθηκε ('))}${esc(why(r.ai.reason))}${esc(T('); this is the code-written template instead.', '). Εμφανίζεται το πρότυπο που γράφεται από κώδικα.'))}</p>` : ''}
      <p class="sub">${r.counts.verified} ${esc(T('verified', 'επαληθευμένες'))} · ${r.counts.unsupported} ${esc(T('unsupported', 'χωρίς υποστήριξη'))} · ${r.counts.dropped} ${esc(T('dropped (text not tied to a claim)', 'απορρίφθηκαν (κείμενο χωρίς δέσιμο σε διαπίστωση)'))}. ${esc(r.notice)}</p>
      ${r.claims.map(c => `<div class="sa-claim ${c.status === 'verified' ? 'ok' : 'bad'}"><span class="sa-tag ${c.status === 'verified' ? 'ok' : 'bad'}">${esc(c.status === 'verified' ? T('VERIFIED', 'ΕΠΑΛΗΘΕΥΤΗΚΕ') : T('UNSUPPORTED', 'ΧΩΡΙΣ ΥΠΟΣΤΗΡΙΞΗ'))}</span>${esc(c.text)}<div><code>${esc(c.row_id)} · ${esc(c.field)} · ${esc(T('claimed', 'ισχυρισμός'))} ${esc(fmt(c.value))} · ${esc(T('row says', 'η γραμμή λέει'))} ${esc(fmt(c.evidence_value))}${c.reason ? ' · ' + esc(c.reason) : ''}</code></div></div>`).join('') || `<p class="sub">${esc(T('No claims.', 'Καμία διαπίστωση.'))}</p>`}
      ${r.dropped.length ? `<p class="sub">${esc(T('Dropped', 'Απορρίφθηκαν'))}: ${r.dropped.map(d => esc(d.kind + (d.key ? ' (' + d.key + ')' : ''))).join(', ')}</p>` : ''}
      <details><summary class="sub">${esc(T('Evidence rows given to the writer', 'Γραμμές τεκμηρίων που δόθηκαν στον συντάκτη'))} (${r.evidence.length})</summary>${r.evidence.map(e => `<div class="sub"><b>${esc(e.row_id)}</b> ${esc(JSON.stringify(e.fields))}</div>`).join('')}</details></div>`;
  }
  function chkCard(c) {
    if (!c) return '';
    return `<div class="card"><h3>${esc(T('Note versus numbers', 'Σημείωση έναντι αριθμών'))} ${c.is_synthetic ? PY.syn : ''}</h3><p class="sub">${esc(trs(c.method))} ${esc(trs(c.notice))}</p>
      ${c.results.length ? c.results.map(r => `<div class="sa-chk ${r.status}"><b>${esc(r.status === 'check_this' ? T('CHECK THIS', 'ΕΛΕΓΞΤΕ ΤΟ') : r.status === 'abstain' ? T('ABSTAIN', 'ΧΩΡΙΣ ΥΠΟΛΟΓΙΣΜΟ') : r.status === 'consistent' ? T('CONSISTENT', 'ΣΥΜΦΩΝΕΙ') : r.status === 'inconclusive' ? T('INCONCLUSIVE', 'ΑΣΥΜΠΕΡΑΣΤΟ') : r.status.toUpperCase())}</b> · ${esc(T('note says', 'η σημείωση λέει ότι'))} ${esc(r.metric)} ${esc(T('is', 'είναι'))} ${esc(r.direction === 'high' ? T('strong', 'δυνατό') : T('weak', 'αδύνατο'))} ("${esc(r.phrase)}")<div class="sub">${esc(trs(r.reason))}</div></div>`).join('') 
        : `<div class="sa-chk abstain"><b>${esc(T('NO CLAIMS EXTRACTED', 'ΔΕΝ ΕΞΗΧΘΗΚΕ ΔΙΑΠΙΣΤΩΣΗ'))}</b>${c.no_claims_reason ? `<div class="sub">${esc(T(c.no_claims_reason.en, c.no_claims_reason.el))}</div>` : ''}</div>`}</div>`;
  }
  async function page() {
    const [s, players] = await Promise.all([api('/scoutai/status'), api('/players?position=' + ui.pos).catch(() => [])]);
    if (!ui.player && players.length) ui.player = players[0].id;
    PY.shell('scoutai', `${PY.head(T('Scout AI', 'Scout ΤΝ'), T('Plain-language reports on one player, with every claim checked against the rows. Synthetic sample data. Use it as a reading aid, then look at the numbers yourself.', 'Αναφορές σε απλή γλώσσα για έναν παίκτη, με κάθε διαπίστωση ελεγμένη έναντι των γραμμών. Συνθετικά δεδομένα δείγματος. Χρησιμοποιήστε το ως βοήθημα ανάγνωσης και μετά κοιτάξτε μόνοι σας τους αριθμούς.'))}
      ${banner(s)}
      <div class="card"><div class="sa-run">
        <label>${esc(T('Position', 'Θέση'))}<select id="sapos">${['GK', 'CB', 'FB', 'CM', 'ST'].map(p => `<option ${p === ui.pos ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label>${esc(T('Player', 'Παίκτης'))}<select id="sap">${players.map(p => `<option value="${esc(p.id)}" ${p.id === ui.player ? 'selected' : ''}>${esc(p.name)} · ${esc(p.club || '')}</option>`).join('') || `<option value="">${esc(T('No players', 'Κανένας παίκτης'))}</option>`}</select></label>
        <button class="sa-btn" id="sago" ${players.length ? '' : 'disabled'}>${esc(T('Write report', 'Γράψε αναφορά'))}</button></div><div id="saerr"></div></div>
      ${reportCard(ui.report)}
      <div class="card"><h3>${esc(T('Does the scout note match the numbers?', 'Ταιριάζει η σημείωση του σκάουτ με τους αριθμούς;'))}</h3><p class="sub">${esc(T('Paste a note. Keyword rules find claims like "excellent in the air" and compare them with percentiles computed in code. It says "check this", never a verdict, and abstains when the peer sample is small. No AI is used. English wording only: a note in Greek or Greeklish is not read, and the result says so.', 'Επικολλήστε μια σημείωση. Κανόνες λέξεων-κλειδιών βρίσκουν διαπιστώσεις όπως "excellent in the air" και τις συγκρίνουν με ποσοστημόρια που υπολογίζονται στον κώδικα. Λέει "ελέγξτε το", ποτέ ετυμηγορία, και δεν υπολογίζει όταν το δείγμα συναδέλφων είναι μικρό. Δεν χρησιμοποιείται ΤΝ. Διαβάζει μόνο αγγλική διατύπωση: σημείωση στα ελληνικά ή σε Greeklish δεν διαβάζεται και το αποτέλεσμα το λέει ρητά.'))}</p>
        <textarea class="sa-note" id="sanote" maxlength="2000" aria-label="${esc(T('Scout note', 'Σημείωση σκάουτ'))}" placeholder="${esc(T('e.g. Excellent in the air but poor passing range.', 'π.χ. Excellent in the air but poor passing range. (αγγλικά)'))}">${esc(ui.note || '')}</textarea>
        <p><button class="sa-btn" id="sachk" ${players.length ? '' : 'disabled'}>${esc(T('Check note', 'Έλεγχος σημείωσης'))}</button></p><div id="saerr2"></div></div>
      ${chkCard(ui.chk)}`);
    $('#sapos').onchange = (e) => { ui.pos = e.target.value; ui.player = ''; ui.report = null; ui.chk = null; page(); };
    $('#sap').onchange = (e) => { ui.player = e.target.value; ui.report = null; ui.chk = null; };
    $('#sago').onclick = async () => { if (ui.busy) return; ui.busy = true; $('#sago').disabled = true; try { ui.report = await api('/scoutai/report', { player_id: $('#sap').value }); ui.busy = false; await page(); } catch (e) { ui.busy = false; $('#sago').disabled = false; msg($('#saerr'), e); } };
    $('#sachk').onclick = async () => { ui.note = $('#sanote').value; try { ui.chk = await api('/scoutai/contradictions', { player_id: $('#sap').value, note: ui.note }); await page(); } catch (e) { msg($('#saerr2'), e); } };
  }
  PY.register('scoutai', 'Scout AI', 59, 'Recruit', page);
})();
