// Observation Coverage: which minutes of a match we actually have footage of, as typed in by a person. Observed versus unknown, in plain words. No score.
// Unknown is never shown as zero, and nothing is scaled from the watched minutes to the minutes not watched.
(function () {
  const { $, esc, api, msg, syn, dt } = PY;
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  const ui = { open: null };
  if (!document.getElementById('observation-css')) {
    const s = document.createElement('style'); s.id = 'observation-css';
    s.textContent = '.ob-bar{position:relative;height:26px;border-radius:6px;overflow:hidden;border:1px solid rgba(160,170,190,.5);background:repeating-linear-gradient(135deg,rgba(160,170,190,.28) 0 6px,rgba(160,170,190,.08) 6px 12px)}'
      + '.ob-bar.sm{height:14px}.ob-seg{position:absolute;top:0;bottom:0;background:#2fb99a}.ob-half{position:absolute;top:-2px;bottom:-2px;width:0;border-left:2px dashed #e8ecf3}'
      + '.ob-axis{position:relative;height:16px;font-size:11px;opacity:.8}.ob-axis span{position:absolute;transform:translateX(-50%)}.ob-axis span:first-child{transform:none}.ob-axis span:last-child{transform:translateX(-100%)}'
      + '.ob-key{display:inline-block;width:14px;height:10px;border-radius:2px;vertical-align:middle;margin-right:4px}';
    document.head.appendChild(s);
  }
  // Greek for the server's list, keyed by the exact English string. Machine draft: a native Greek speaker must review it in context.
  const NOT_SHOWN_EL = {
    'Observed minutes are the minutes of the match you have footage of, as typed in by a person. They say nothing about how well the player played in those minutes.': 'Τα λεπτά παρατήρησης είναι τα λεπτά του αγώνα για τα οποία έχετε βίντεο, όπως τα πληκτρολόγησε άνθρωπος. Δεν λένε τίποτα για το πόσο καλά έπαιξε ο παίκτης σε αυτά τα λεπτά.',
    'Overlapping clips are counted once: clips at 0-20 and 15-30 give 30 minutes observed, not 35.': 'Τα κλιπ που επικαλύπτονται μετρούν μία φορά: κλιπ στα 0-20 και 15-30 δίνουν 30 λεπτά παρατήρησης, όχι 35.',
    'The tool does not know the clock offset of any clip or what a camera covered. Minutes are match-clock minutes as entered; the clock-aligned tick only records that the person aligned them.': 'Το εργαλείο δεν γνωρίζει τη μετατόπιση ρολογιού κανενός κλιπ ούτε τι κάλυπτε η κάμερα. Τα λεπτά είναι λεπτά αγώνα όπως καταχωρίστηκαν· το τικ "ρολόι ευθυγραμμισμένο" καταγράφει μόνο ότι τα ευθυγράμμισε ο χρήστης.',
    'Unknown is never zero. A half with no footage has unknown action totals, and a half watched only in part has an unknown total.': 'Το άγνωστο δεν είναι ποτέ μηδέν. Ένα ημίχρονο χωρίς βίντεο έχει άγνωστα σύνολα ενεργειών, και ένα ημίχρονο που είδαμε μόνο εν μέρει έχει άγνωστο σύνολο.',
    'An action count is only a count over the minutes watched. It is never scaled up to the minutes not watched, and no rate per observed minute is given.': 'Η μέτρηση ενεργειών αφορά μόνο τα λεπτά που είδαμε. Δεν πολλαπλασιάζεται ποτέ για τα λεπτά που δεν είδαμε και δεν δίνεται ρυθμός ανά λεπτό παρατήρησης.',
    'A match total exists only when both halves were watched in full and counted. Otherwise it is unknown.': 'Σύνολο αγώνα υπάρχει μόνο όταν και τα δύο ημίχρονα είδαμε ολόκληρα και μετρήθηκαν. Αλλιώς είναι άγνωστο.',
    'If the watched minutes of a half change after a count was entered, that count is marked out of date and the total becomes unknown until it is counted again.': 'Αν τα λεπτά που είδαμε σε ένα ημίχρονο αλλάξουν μετά την καταχώριση μέτρησης, η μέτρηση σημαίνεται ως παλιά και το σύνολο γίνεται άγνωστο μέχρι να μετρηθεί ξανά.',
    'Saved records, retractions and counts cannot be edited or deleted. A correction retracts the old record with a reason and adds a new one.': 'Οι αποθηκευμένες εγγραφές, οι ανακλήσεις και οι μετρήσεις δεν μπορούν να τροποποιηθούν ή να διαγραφούν. Μια διόρθωση ανακαλεί την παλιά εγγραφή με αιτιολογία και προσθέτει νέα.',
    'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director). A role that cannot view players sees no names, clip references or notes, only the minutes.': 'Παίκτης που έχει επισημανθεί ως ανήλικος εμφανίζεται μόνο με αρχικά, εκτός αν ο ρόλος σας μπορεί να βλέπει ανηλίκους (αθλητικός διευθυντής). Όποιος δεν βλέπει τους παίκτες δεν βλέπει ονόματα, αναφορές κλιπ ή σημειώσεις, μόνο τα λεπτά.'};
  const trs = (x) => { x = String(x ?? ''); return PY.lang() !== 'el' ? x : (NOT_SHOWN_EL[x] || x); };
  PY.greek = PY.greek || {}; PY.greek.observation = trs;
  const num = (n) => (n == null ? '' : String(Math.round(n * 100) / 100));
  const who = (p) => esc(p.name || (p.name_hidden ? T('name hidden for your role', 'όνομα κρυφό για τον ρόλο σας') : p.id));
  const STATUS = { full: ['Whole match watched', 'Είδαμε όλο τον αγώνα', 'p-teal'], partial: ['Part of the match watched', 'Είδαμε μέρος του αγώνα', 'p-gold'], no_footage: ['No footage entered', 'Δεν υπάρχει βίντεο', 'p-red'] };
  const HSTATE = { full: ['whole half watched', 'είδαμε ολόκληρο το ημίχρονο'], partial: ['part of the half watched', 'είδαμε μέρος του ημιχρόνου'], none: ['nothing watched', 'δεν είδαμε τίποτα'] };
  const ASTATE = { complete: ['total known (whole half watched and counted)', 'γνωστό σύνολο (είδαμε και μετρήσαμε ολόκληρο το ημίχρονο)'], partial: ['unknown total: counted only in the minutes watched', 'άγνωστο σύνολο: μετρήθηκε μόνο στα λεπτά που είδαμε'],
    unobserved: ['unknown: no footage of this half', 'άγνωστο: δεν υπάρχει βίντεο για αυτό το ημίχρονο'], not_counted: ['unknown: not counted yet', 'άγνωστο: δεν έχει μετρηθεί ακόμα'], stale: ['unknown: watched minutes changed since this count', 'άγνωστο: τα λεπτά που είδαμε άλλαξαν μετά τη μέτρηση'],
    no_half_boundary: ['unknown: half-time minute not entered', 'άγνωστο: δεν έχει καταχωριστεί το λεπτό του ημιχρόνου'] };
  const L = (m, k, i) => { const e = m[k]; return e ? T(e[0], e[1]) : k; };
  const pill = (k) => { const e = STATUS[k]; return e ? `<span class="pill ${e[2]}">${esc(T(e[0], e[1]))}</span>` : ''; };
  // timeline bar: solid = watched, hatched = unknown. The dashed line marks half-time when it was entered.
  function bar(cov, small) {
    const len = cov.match_length_min, pct = (v) => (v / len * 100).toFixed(3) + '%';
    const segs = cov.merged.map(m => `<div class="ob-seg" style="left:${pct(m.start)};width:${pct(m.end - m.start)}"></div>`).join(''), half = cov.half_at_min != null ? `<div class="ob-half" style="left:${pct(cov.half_at_min)}"></div>` : '';
    const label = T(`Watched ${num(cov.observed_min)} of ${num(len)} minutes`, `Είδαμε ${num(cov.observed_min)} από ${num(len)} λεπτά`);
    const axis = small ? '' : `<div class="ob-axis"><span style="left:0">0</span>${cov.half_at_min != null ? `<span style="left:${pct(cov.half_at_min)}">${esc(num(cov.half_at_min))}</span>` : ''}<span style="left:100%">${esc(num(len))}</span></div>`;
    return `<div class="ob-bar${small ? ' sm' : ''}" role="img" aria-label="${esc(label)}">${segs}${half}</div>${axis}`;
  }
  const minutesText = (c) => (c.observed_min == null ? esc(T('unknown', 'άγνωστα')) : esc(T(`${num(c.observed_min)} of ${num(c.match_length_min)} min watched`, `${num(c.observed_min)} από ${num(c.match_length_min)} λεπτά`)));
  function detail(g, canWrite) {
    const c = g.coverage, aligned = g.records_active ? (g.clock_aligned ? T('every clip is marked clock-aligned by the person who entered it', 'κάθε κλιπ έχει σημειωθεί ως ευθυγραμμισμένο στο ρολόι από όποιον το καταχώρισε') : T(`${g.clock_aligned_count} of ${g.records_active} clips are marked clock-aligned; for the others the match-clock minutes are as entered and not confirmed`, `${g.clock_aligned_count} από ${g.records_active} κλιπ σημειώνονται ως ευθυγραμμισμένα· στα υπόλοιπα τα λεπτά αγώνα είναι όπως καταχωρίστηκαν και δεν επιβεβαιώνονται`)) : '';
    const lead = c.status === 'no_footage' ? T('No active footage: minutes watched are unknown, not zero.', 'Δεν υπάρχει ενεργό βίντεο: τα λεπτά που είδαμε είναι άγνωστα, όχι μηδέν.')
      : T(`We have footage of ${num(c.observed_min)} of ${num(c.match_length_min)} minutes. The other ${num(c.unknown_min)} minutes are unknown.`, `Έχουμε βίντεο για ${num(c.observed_min)} από ${num(c.match_length_min)} λεπτά. Τα άλλα ${num(c.unknown_min)} λεπτά είναι άγνωστα.`);
    const overlap = c.overlap_min > 0 ? `<div class="sub">${esc(T(`The clips entered add up to ${num(c.entered_min)} minutes, but ${num(c.overlap_min)} minutes overlap, so the union is ${num(c.observed_min)}.`, `Τα κλιπ που καταχωρίστηκαν αθροίζουν ${num(c.entered_min)} λεπτά, αλλά ${num(c.overlap_min)} λεπτά επικαλύπτονται, άρα η ένωση είναι ${num(c.observed_min)}.`))}</div>` : '';
    const halves = c.halves ? `<table style="margin-top:8px"><thead><tr><th>${esc(T('Half', 'Ημίχρονο'))}</th><th>${esc(T('Minutes', 'Λεπτά'))}</th><th>${esc(T('Watched', 'Είδαμε'))}</th><th>${esc(T('Unknown', 'Άγνωστα'))}</th><th></th></tr></thead><tbody>${c.halves.map(h => `<tr><td>${esc(h.half === 'first' ? T('First', 'Πρώτο') : T('Second', 'Δεύτερο'))}</td><td class="rt-num">${esc(num(h.start))}-${esc(num(h.end))}</td><td class="rt-num">${esc(num(h.observed_min))}</td><td class="rt-num">${esc(num(h.unknown_min))}</td><td class="sub">${esc(L(HSTATE, h.status))}</td></tr>`).join('')}</tbody></table>`
      : `<div class="sub">${esc(T('Half-time minute not entered, so there are no per-half figures.', 'Δεν έχει καταχωριστεί το λεπτό του ημιχρόνου, άρα δεν υπάρχουν στοιχεία ανά ημίχρονο.'))}</div>`;
    const acts = g.actions.length ? `<table style="margin-top:8px"><thead><tr><th>${esc(T('Action', 'Ενέργεια'))}</th><th>${esc(T('First half', 'Πρώτο ημίχρονο'))}</th><th>${esc(T('Second half', 'Δεύτερο ημίχρονο'))}</th><th>${esc(T('Match total', 'Σύνολο αγώνα'))}</th></tr></thead><tbody>${g.actions.map(a => {
      const cell = (h) => { const x = a.halves[h]; return `${x.total != null ? `<b>${esc(x.total)}</b>` : x.observed_count != null ? `${esc(T('unknown', 'άγνωστο'))} <span class="sub">(${esc(T(`${x.observed_count} counted in the minutes watched`, `${x.observed_count} μετρήθηκαν στα λεπτά που είδαμε`))})</span>` : `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>`}<div class="sub">${esc(L(ASTATE, x.state))}</div>`; };
      return `<tr><td>${esc(a.label)}</td><td>${cell('first')}</td><td>${cell('second')}</td><td>${a.total != null ? `<b>${esc(a.total)}</b>` : `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>`}</td></tr>`; }).join('')}</tbody></table>` : `<div class="sub">${esc(T('No action counts entered. Action totals are unknown.', 'Δεν έχουν καταχωριστεί μετρήσεις ενεργειών. Τα σύνολα ενεργειών είναι άγνωστα.'))}</div>`;
    const recs = `<table style="margin-top:8px"><thead><tr><th>${esc(T('Clip', 'Κλιπ'))}</th><th>${esc(T('Match-clock minutes', 'Λεπτά αγώνα'))}</th><th>${esc(T('Clock aligned', 'Ρολόι ευθυγραμμισμένο'))}</th><th>${esc(T('Entered', 'Καταχωρίστηκε'))}</th><th></th></tr></thead><tbody>${g.records.map(r => `<tr${r.active ? '' : ' style="opacity:.55"'}><td>${r.clip_ref_withheld ? `<span class="rt-unk">${esc(T('withheld for your role', 'αποκρύπτεται για τον ρόλο σας'))}</span>` : esc(r.clip_ref)}${r.is_synthetic ? ' ' + syn : ''}${r.remark ? `<div class="sub">${esc(r.remark)}</div>` : ''}</td>
      <td class="rt-num">${esc(r.intervals.map(i => num(i.start) + '-' + num(i.end)).join(', '))}</td><td>${esc(r.clock_aligned ? T('yes', 'ναι') : T('no, as entered', 'όχι, όπως καταχωρίστηκε'))}</td><td class="sub">${esc(dt(r.created_at))}<br>${esc(r.created_by === 'system' ? T('system', 'σύστημα') : PY.userName(r.created_by))}</td>
      <td>${r.active ? (canWrite ? `<button class="btn ob-ret" data-id="${esc(r.id)}">${esc(T('Retract', 'Ανάκληση'))}</button>` : '') : `<span class="sub">${esc(T('retracted', 'ανακλήθηκε'))}${r.retracted_reason ? ': ' + esc(r.retracted_reason) : ''}</span>`}</td></tr>`).join('')}</tbody></table>`;
    const cform = canWrite && c.halves ? `<div class="rt-ctl" style="margin-top:8px"><label>${esc(T('Half', 'Ημίχρονο'))} <select id="ob-ch"><option value="first">${esc(T('First', 'Πρώτο'))}</option><option value="second">${esc(T('Second', 'Δεύτερο'))}</option></select></label>
      <label>${esc(T('Action (e.g. passes)', 'Ενέργεια (π.χ. πάσες)'))} <input id="ob-cl" maxlength="40"></label><label>${esc(T('Count over all watched minutes of that half', 'Μέτρηση σε όλα τα λεπτά που είδαμε στο ημίχρονο'))} <input id="ob-cn" inputmode="numeric" maxlength="4"></label><button class="btn" id="ob-cs">${esc(T('Save count', 'Αποθήκευση μέτρησης'))}</button></div><div id="ob-e3"></div>` : '';
    return `<div class="card"><h3>${who(g.player)} <span class="sub">${esc(g.match_label)}</span> ${g.is_synthetic ? syn : ''}</h3>
      <div style="margin:6px 0">${esc(lead)}</div>${c.status === 'no_footage' ? '' : bar(c, false)}
      <div class="sub"><span class="ob-key" style="background:#2fb99a"></span>${esc(T('watched', 'είδαμε'))} &nbsp; <span class="ob-key" style="background:repeating-linear-gradient(135deg,rgba(160,170,190,.6) 0 3px,rgba(160,170,190,.15) 3px 6px)"></span>${esc(T('unknown', 'άγνωστο'))} &nbsp; ${c.half_at_min != null ? esc(T('dashed line: half-time as entered', 'διακεκομμένη γραμμή: ημίχρονο όπως καταχωρίστηκε')) : ''}</div>${overlap}
      <div class="sub">${esc(aligned)}</div>${halves}${acts}${cform}<h3 style="margin-top:10px">${esc(T('Clips', 'Κλιπ'))}</h3>${recs}<div id="ob-e2"></div></div>`;
  }
  function form(o) {
    if (!o.can_write) return '';
    const fx = o.fixtures.length ? `<label>${esc(T('Fixture', 'Αγώνας'))} <select id="ob-f"><option value="">${esc(T('(none: use a match label)', '(κανένας: χρήση ετικέτας αγώνα)'))}</option>${o.fixtures.map(f => `<option value="${esc(f.id)}">${esc(f.label)} ${esc(f.match_date || '')}</option>`).join('')}</select></label>` : '';
    return `<div class="card"><h3>${esc(T('Add a clip', 'Προσθήκη κλιπ'))}</h3>
      <div class="sub">${esc(T('Type the minutes of the match clock that the clip shows. Nothing is converted for you and nothing is assumed: if you do not know the clock offset, leave "clock aligned" unticked. Write intervals like 0-20, 15-30.', 'Πληκτρολογήστε τα λεπτά του ρολογιού του αγώνα που δείχνει το κλιπ. Τίποτα δεν μετατρέπεται και τίποτα δεν υποτίθεται: αν δεν ξέρετε τη μετατόπιση του ρολογιού, αφήστε το "ρολόι ευθυγραμμισμένο" χωρίς τικ. Γράψτε διαστήματα όπως 0-20, 15-30.'))}</div>
      <div class="rt-ctl"><label>${esc(T('Player', 'Παίκτης'))} <select id="ob-p">${o.players.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.position)})</option>`).join('')}</select></label>${fx}
      <label>${esc(T('Match label (if no fixture)', 'Ετικέτα αγώνα (αν δεν υπάρχει αγώνας)'))} <input id="ob-l" maxlength="80"></label>
      <label>${esc(T('Match length, minutes (you enter it)', 'Διάρκεια αγώνα, λεπτά (την καταχωρίζετε εσείς)'))} <input id="ob-m" inputmode="decimal" maxlength="6" placeholder="${esc(T('e.g. 90', 'π.χ. 90'))}"></label>
      <label>${esc(T('Half-time minute (optional)', 'Λεπτό ημιχρόνου (προαιρετικό)'))} <input id="ob-h" inputmode="decimal" maxlength="6"></label>
      <label>${esc(T('Clip reference', 'Αναφορά κλιπ'))} <input id="ob-c" maxlength="120"></label><label>${esc(T('Intervals', 'Διαστήματα'))} <input id="ob-i" maxlength="400" placeholder="0-20, 15-30"></label>
      <label>${esc(T('Note (optional)', 'Σημείωση (προαιρετική)'))} <input id="ob-n" maxlength="200"></label><label><input type="checkbox" id="ob-a"> ${esc(T('Clock aligned (I converted the clip time to match-clock minutes)', 'Ρολόι ευθυγραμμισμένο (μετέτρεψα τον χρόνο του κλιπ σε λεπτά αγώνα)'))}</label></div>
      <div class="row" style="margin-top:6px"><button class="btn" id="ob-s">${esc(T('Save clip', 'Αποθήκευση κλιπ'))}</button></div><div id="ob-e1"></div></div>`;
  }
  function parseIntervals(text) {
    const parts = String(text).split(/[;,]/).map(s => s.trim()).filter(Boolean), out = [];
    for (const p of parts) { const m = /^(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)$/.exec(p); if (!m) throw new Error(T(`Cannot read "${p}". Write intervals like 0-20, 15-30.`, `Δεν διαβάζεται το "${p}". Γράψτε διαστήματα όπως 0-20, 15-30.`)); out.push({ start: m[1], end: m[2] }); }
    return out;
  }
  PY.register('observation', 'Observation Coverage', 53, 'Evidence', async () => {
    const o = await api('/observation'), cur = o.groups.find(g => g.match_key + '|' + g.player.id === ui.open) || o.groups[0] || null;
    const full = cur ? await api('/observation/coverage?player_id=' + encodeURIComponent(cur.player.id) + '&' + (cur.fixture_id != null ? 'fixture_id=' + cur.fixture_id : 'match_label=' + encodeURIComponent(cur.match_label))) : null;
    PY.shell('observation', `${PY.head(T('Observation Coverage', 'Κάλυψη Παρατήρησης'), T('Which minutes of a match we actually have footage of. The rest is unknown, not zero, and nothing is guessed for it.', 'Ποια λεπτά ενός αγώνα έχουμε πράγματι σε βίντεο. Τα υπόλοιπα είναι άγνωστα, όχι μηδέν, και τίποτα δεν εικάζεται γι\' αυτά.'))}
    <div class="rt-wrap">${o.is_synthetic ? `<div class="row" style="gap:8px">${syn}</div><div class="banner">${esc(T('Synthetic sample: invented players, matches and clips, not real footage.', 'Συνθετικό δείγμα: επινοημένοι παίκτες, αγώνες και κλιπ, όχι πραγματικό βίντεο.'))}</div>` : ''}
      ${o.empty ? `<div class="banner">${esc(T('No footage has been recorded in this workspace. Nothing is invented to fill the gap: minutes watched are unknown, not zero.', 'Δεν έχει καταγραφεί βίντεο σε αυτόν τον χώρο εργασίας. Δεν επινοείται τίποτα για να καλυφθεί το κενό: τα λεπτά που είδαμε είναι άγνωστα, όχι μηδέν.'))}</div>` : `
      <div class="card"><h3>${esc(T('Players and matches', 'Παίκτες και αγώνες'))} <span class="pill">${o.total}</span></h3>${o.truncated ? `<div class="banner">${esc(T(`Showing ${o.groups.length} of ${o.total}.`, `Εμφανίζονται ${o.groups.length} από ${o.total}.`))}</div>` : ''}
      <table><thead><tr><th>${esc(T('Player', 'Παίκτης'))}</th><th>${esc(T('Match', 'Αγώνας'))}</th><th>${esc(T('Watched', 'Είδαμε'))}</th><th style="width:30%">${esc(T('Timeline', 'Χρονολόγιο'))}</th></tr></thead><tbody>
      ${o.groups.map(g => `<tr class="ob-g" data-k="${esc(g.match_key + '|' + g.player.id)}" style="cursor:pointer;${cur && g === cur ? 'background:rgba(52,211,181,.1)' : ''}"><td>${who(g.player)}</td><td>${esc(g.match_label)}${g.is_synthetic ? ' ' + syn : ''}</td><td>${pill(g.coverage.status)}<div class="sub">${minutesText(g.coverage)}</div></td><td>${g.coverage.status === 'no_footage' ? `<span class="rt-unk">${esc(T('unknown', 'άγνωστο'))}</span>` : bar(g.coverage, true)}</td></tr>`).join('')}</tbody></table></div>`}
      ${full && full.records ? detail(full, o.can_write) : ''}${form(o)}
      <div class="rt-note"><b>${esc(T('What this does not show', 'Τι δεν δείχνει'))}</b><ul>${o.not_shown.map(x => `<li>${esc(trs(x))}</li>`).join('')}</ul></div></div>`);
    document.querySelectorAll('.ob-g').forEach(r => { r.onclick = () => { ui.open = r.dataset.k; PY.render(); }; });
    document.querySelectorAll('.ob-ret').forEach(b => { b.onclick = async () => { const reason = window.prompt(T('Reason for retracting this clip record (kept in the log):', 'Αιτιολογία ανάκλησης αυτής της εγγραφής (διατηρείται στο ιστορικό):')); if (!reason) return; try { await api('/observation/' + encodeURIComponent(b.dataset.id) + '/retract', { reason }); PY.render(); } catch (e) { msg($('#ob-e2'), e); } }; });
    if ($('#ob-s')) $('#ob-s').onclick = async () => {
      try {
        const body = { player_id: $('#ob-p').value, match_length_min: $('#ob-m').value, half_at_min: $('#ob-h').value, clip_ref: $('#ob-c').value, intervals: parseIntervals($('#ob-i').value), note: $('#ob-n').value, clock_aligned: $('#ob-a').checked };
        const f = $('#ob-f') ? $('#ob-f').value : ''; if (f) body.fixture_id = f; else body.match_label = $('#ob-l').value;
        const g = await api('/observation', body); ui.open = g.match_key + '|' + g.player.id; PY.render();
      } catch (e) { msg($('#ob-e1'), e); }
    };
    if ($('#ob-cs')) $('#ob-cs').onclick = async () => {
      try { const b = { player_id: full.player.id, half: $('#ob-ch').value, label: $('#ob-cl').value, count: $('#ob-cn').value }; if (full.fixture_id != null) b.fixture_id = full.fixture_id; else b.match_label = full.match_label; await api('/observation/counts', b); PY.render(); } catch (e) { msg($('#ob-e3'), e); }
    };
  });
})();
