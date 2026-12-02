// Clip Tagger and Pitch Calibrator (module 85). Manual tagging only. No video is stored or fetched.
(function () {
  const { $, esc, api, msg, syn } = PY;
  // EN and GR strings come from T(en, el). Server notes and warnings are English; trs() gives the Greek for the known ones and leaves the rest as sent.
  const T = (en, el) => (PY.lang() === 'el' ? el : en);
  // The same film status as Scouting, Tagged Playback and the Decision Pack (lib/filmstatus.js). The stored link is never listed here.
  const FILM = { metadata_only: ['Metadata only', 'Μόνο μεταδεδομένα'], demonstration_placeholder: ['Demonstration placeholder', 'Δείγμα επίδειξης'], unverified_link: ['Unverified link', 'Μη επαληθευμένος σύνδεσμος'], playable_authorized: ['Playable, authorized', 'Αναπαραγώγιμο με άδεια'], unavailable: ['Unavailable', 'Μη διαθέσιμο'] };
  const filmName = (k) => (FILM[k] ? T(FILM[k][0], FILM[k][1]) : T('unknown status', 'άγνωστη κατάσταση'));
  // Greek is a machine draft: a native Greek-speaking scout must review it in context before it is called reviewed. Unknown text stays English.
  const RULES = [
    [/^No video is stored or shipped/, () => 'Δεν αποθηκεύεται ούτε αποστέλλεται βίντεο. Ένα κλιπ είναι μεταδεδομένα και μια αναφορά που πληκτρολογείτε· ο διακομιστής δεν το ανοίγει ποτέ.'],
    [/^Tags are entered by people/, () => 'Οι ετικέτες εισάγονται από ανθρώπους και σημειώνονται club-tagged. Τίποτα δεν επιβεβαιώνεται αυτόματα.'],
    [/^Automatic player tracking/, () => 'Η αυτόματη παρακολούθηση και ανίχνευση παικτών είναι ερευνητικού επιπέδου (ο ανοιχτός κώδικας απαιτεί GPU, κάποιος χωρίς άδεια) και είναι εκτός πεδίου προς το παρόν.'],
    [/^A calibration maps one camera view/, () => 'Μια βαθμονόμηση αντιστοιχίζει μία μόνο όψη κάμερας. Κινούμενη κάμερα χρειάζεται νέα βαθμονόμηση για κάθε όψη.'],
    [/^Pitch size assumed: 105 x 68/, () => 'Το μέγεθος γηπέδου είναι υπόθεση: 105 x 68 μ. Βάλτε το πραγματικό μέγεθος του γηπέδου αν το γνωρίζετε· λάθος μέγεθος μετατοπίζει κάθε σημείο και το σφάλμα βαθμονόμησης δεν μπορεί να το δείξει.'],
    [/^Pitch size set by the user: ([\d.]+) x ([\d.]+) m/, (m) => `Μέγεθος γηπέδου που όρισε ο χρήστης: ${m[1]} x ${m[2]} μ.`],
    [/^Pitch size is assumed \(105 x 68 m\)/, () => 'Το μέγεθος γηπέδου είναι υπόθεση (105 x 68 μ.). Διαφορετικό πραγματικό μέγεθος μετατοπίζει κάθε σημείο και αυτό το σφάλμα δεν μπορεί να το δείξει.'],
    [/^Exactly 4 pairs fit exactly/, () => 'Ακριβώς 4 ζεύγη προσαρμόζονται τέλεια, άρα το σφάλμα RMS είναι περίπου μηδέν ό,τι κι αν πληκτρολογήσατε. Προσθέστε πέμπτο σημείο αναφοράς για πραγματικό έλεγχο.'],
    [/^(\d+) of (\d+) test points? maps? outside the ([\d.]+) x ([\d.]+) m pitch/, (m) => `${m[1]} από ${m[2]} σημεία δοκιμής αντιστοιχίζονται έξω από το γήπεδο ${m[3]} x ${m[4]} μ. Ελέγξτε το σημείο εικόνας ή τα σημεία αναφοράς της βαθμονόμησης.`],
    [/^proposed for our product$/, () => 'προτεινόμενο για το προϊόν μας'],
    [/^Calibration refused: (.*)$/, (m) => 'Η βαθμονόμηση απορρίφθηκε: ' + trs(m[1])],
    [/^Landmark pairs missing\.$/, () => 'Λείπουν τα ζεύγη σημείων αναφοράς.'],
    [/^Every pair needs finite numeric src and dst points\.$/, () => 'Κάθε ζεύγος χρειάζεται αριθμητικά σημεία εικόνας και γηπέδου.'],
    [/^Need at least 4 landmark pairs, got (\d+)\.$/, (m) => `Χρειάζονται τουλάχιστον 4 ζεύγη σημείων αναφοράς, δόθηκαν ${m[1]}.`],
    [/^Two landmarks share the same image point\.$/, () => 'Δύο σημεία αναφοράς έχουν το ίδιο σημείο εικόνας.'],
    [/^The same pitch point is used twice\.$/, () => 'Το ίδιο σημείο του γηπέδου χρησιμοποιείται δύο φορές.'],
    [/^Landmarks are collinear or nearly so/, () => 'Τα σημεία αναφοράς είναι συνευθειακά ή σχεδόν: χρειάζονται τέσσερα σημεία, χωρίς τρία στην ίδια ευθεία, τόσο στην εικόνα όσο και στο γήπεδο.'],
    [/^Landmarks collapse to a single point\.$/, () => 'Τα σημεία αναφοράς συμπίπτουν σε ένα σημείο.'],
    [/^The landmark layout is degenerate \(singular system\)\.$/, () => 'Η διάταξη των σημείων αναφοράς είναι εκφυλισμένη (ιδιάζον σύστημα).'],
    [/^Normalisation failed\.$/, () => 'Η κανονικοποίηση απέτυχε.'],
    [/^Numerical failure while solving\.$/, () => 'Αριθμητική αποτυχία κατά την επίλυση.'],
    [/^The fitted transform is not invertible\.$/, () => 'Ο μετασχηματισμός που προσαρμόστηκε δεν αντιστρέφεται.'],
    [/^Landmarks straddle the horizon/, () => 'Τα σημεία αναφοράς βρίσκονται εκατέρωθεν του ορίζοντα του μετασχηματισμού: τουλάχιστον ένα ζεύγος μάλλον είναι λάθος.'],
    [/^Landmark order is inconsistent between image and pitch/, () => 'Η σειρά των σημείων αναφοράς δεν συμφωνεί μεταξύ εικόνας και γηπέδου (ζεύγος σταυρωμένο ή αντεστραμμένο).'],
    [/^A landmark maps to infinity\.$/, () => 'Ένα σημείο αναφοράς αντιστοιχίζεται στο άπειρο.'],
    [/^Reprojection error ([\d.]+) m RMS is above the ([\d.]+) m gate: re-check the clicked or typed landmark positions\.$/, (m) => `Το σφάλμα επαναπροβολής ${m[1]} μ. RMS είναι πάνω από το όριο των ${m[2]} μ.: ελέγξτε ξανά τις θέσεις των σημείων αναφοράς που πατήσατε ή πληκτρολογήσατε.`],
    [/^A test point cannot be mapped/, () => 'Ένα σημείο δοκιμής δεν μπορεί να αντιστοιχιστεί (βρίσκεται στον ορίζοντα της βαθμονόμησης).'],
  ];
  const trs = (x) => { x = String(x ?? ''); if (PY.lang() === 'el') for (const [re, fn] of RULES) { const m = re.exec(x); if (m) return fn(m); } return x; };
  PY.greek = PY.greek || {}; PY.greek.cliptag = trs;
  const ui = { clip: null, tag: null, rows: [], test: null, last: null, len: '', wid: '' };
  const CSS = '.ct-cols{display:grid;grid-template-columns:300px minmax(0,1fr);gap:14px;align-items:start}.ct-list{max-height:520px;overflow:auto}.ct-clip{display:block;width:100%;text-align:left;padding:7px 9px;margin-bottom:5px;border-radius:9px;border:1px solid var(--line);background:var(--glass);color:var(--text);cursor:pointer;font-size:12px}.ct-clip.on{border-color:var(--teal)}.ct-keys{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.ct-key{padding:6px 9px;border-radius:9px;border:1px solid var(--line);background:var(--glass);color:var(--text);cursor:pointer;font-size:12px}.ct-key.on{border-color:var(--teal);background:rgba(52,211,181,.15)}.ct-key kbd{font-family:Montserrat,sans-serif;font-weight:700;color:var(--teal);margin-right:5px}.ct-pitch{width:100%;max-width:720px;border-radius:12px;background:#0b2a2a}.ct-pitch .lm{cursor:pointer}.ct-pitch .lm:hover{r:1.6}.ct-rows input{width:80px}.ct-note{border:1px dashed rgba(242,184,75,.6);border-radius:10px;padding:8px 10px;font-size:12px;color:var(--mut)}';
  if (!document.getElementById('ct-css')) { const s = document.createElement('style'); s.id = 'ct-css'; s.textContent = CSS; document.head.appendChild(s); }
  const num = (v) => { const s = String(v ?? '').trim(); if (s === '') return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
  function pitchSvg(meta, rows, test) {
    const used = new Set(rows.map(r => r.landmark)), L = meta.pitch.length, W = meta.pitch.width, lm = (id) => meta.landmarks.find(l => l.id === id);
    let s = `<svg class="ct-pitch" viewBox="-4 -4 ${L + 8} ${W + 8}" role="img" aria-label="${esc(T('Pitch with landmark points; click a point to add it to the calibration', 'Γήπεδο με σημεία αναφοράς· πατήστε σε ένα σημείο για να το προσθέσετε στη βαθμονόμηση'))}"><g fill="none" stroke="rgba(255,255,255,.4)" stroke-width=".3"><rect x="0" y="0" width="${L}" height="${W}"/><line x1="${L / 2}" y1="0" x2="${L / 2}" y2="${W}"/><circle cx="${L / 2}" cy="${W / 2}" r="9.15"/>
      <rect x="0" y="${W / 2 - 20.16}" width="16.5" height="40.32"/><rect x="${L - 16.5}" y="${W / 2 - 20.16}" width="16.5" height="40.32"/><rect x="0" y="${W / 2 - 9.16}" width="5.5" height="18.32"/><rect x="${L - 5.5}" y="${W / 2 - 9.16}" width="5.5" height="18.32"/></g>`;
    for (const l of meta.landmarks) { const on = used.has(l.id); s += `<circle class="lm" data-lm="${esc(l.id)}" cx="${l.x}" cy="${l.y}" r="1.1" fill="${on ? '#34D3B5' : 'rgba(255,255,255,.55)'}" stroke="#04141A" stroke-width=".25" tabindex="0" role="button" aria-label="${esc(l.label)}"><title>${esc(l.label)} (${l.x}, ${l.y} m)</title></circle>`; }
    rows.forEach((r, i) => { const l = lm(r.landmark); if (l) s += `<text x="${l.x + 1.6}" y="${l.y - 1.2}" font-size="2.6" fill="#34D3B5" font-family="Montserrat,sans-serif">${i + 1}</text>`; });
    if (test && test.pitch) s += `<circle cx="${test.pitch[0]}" cy="${test.pitch[1]}" r="1.4" fill="#F2B84B" stroke="#04141A" stroke-width=".3"><title>${esc(T('Mapped point', 'Αντιστοιχισμένο σημείο'))} ${test.pitch[0]}, ${test.pitch[1]} m</title></circle>`;
    return s + '</svg>';
  }
  async function page() {
    const meta = await api('/cliptag/overview' + (ui.len || ui.wid ? `?length=${encodeURIComponent(ui.len)}&width=${encodeURIComponent(ui.wid)}` : ''));
    const canW = ['u_an', 'u_s1', 'u_s2'].includes(PY.me()), canX = ['u_sd', 'u_an', 'u_ad'].includes(PY.me());
    if (!ui.clip && meta.clips.length) ui.clip = meta.clips[0].clip_ref;
    const clip = meta.clips.find(c => c.clip_ref === ui.clip) || null, anySyn = meta.clips.some(c => c.is_synthetic) || meta.recent_tags.some(t => t.is_synthetic);
    const key = Object.fromEntries(meta.vocabulary.map(v => [v.hotkey, v.key]));
    PY.shell('cliptag', `${PY.head(T('Clip Tagger', 'Επισήμανση Κλιπ'), T('Tag moments in a clip by hand and calibrate the pitch from landmarks. Every tag is labelled club-tagged and nothing is confirmed automatically. Enter the real pitch size if you know it.', 'Επισημάνετε στιγμές σε κλιπ με το χέρι και βαθμονομήστε το γήπεδο από σημεία αναφοράς. Κάθε ετικέτα σημειώνεται club-tagged και τίποτα δεν επιβεβαιώνεται αυτόματα. Βάλτε το πραγματικό μέγεθος γηπέδου αν το γνωρίζετε.'))}
    <div class="ct-note" style="margin-bottom:12px">${meta.notes.map(n => esc(trs(n))).join(' ')} ${anySyn ? syn : ''}</div>
    <div class="ct-cols"><div class="card"><h3>${esc(T('Clips', 'Κλιπ'))}</h3><div class="ct-list">${meta.clips.map(c => `<button class="ct-clip ${c.clip_ref === ui.clip ? 'on' : ''}" data-c="${esc(c.clip_ref)}"><b>${esc(c.clip_ref)}</b> <span class="pill">${esc(filmName(c.film_status))}</span> ${c.is_synthetic ? `<span class="pill p-gold">${esc(T('Synthetic sample', 'Συνθετικό δείγμα'))}</span>` : ''}<br><span class="mut">${c.minute != null ? esc(T('min ', 'λεπ. ')) + c.minute + ' · ' : ''}${esc(c.tag || c.source)} · ${c.tags} ${esc(T('tags', 'ετικέτες'))} · ${c.calibration ? esc(T('calibrated, RMS ', 'βαθμονομημένο, RMS ')) + c.calibration.rms_m.toFixed(2) + ' m' : esc(T('not calibrated', 'μη βαθμονομημένο'))}</span></button>`).join('') || `<div class="sub">${esc(T('No clips yet. Type a clip reference below to start one.', 'Δεν υπάρχουν ακόμη κλιπ. Πληκτρολογήστε μια αναφορά κλιπ παρακάτω για να ξεκινήσετε.'))}</div>`}</div>
      ${canX ? `<button class="btn ghost" id="ctx" style="margin-top:8px">${esc(T('Export event log (JSON)', 'Εξαγωγή αρχείου συμβάντων (JSON)'))}</button>` : ''}<div id="cte"></div></div>
    <div class="col"><div class="card" id="ct-form"><h3>${esc(T('Tag a moment', 'Επισήμανση στιγμής'))}</h3>
      <div class="form"><label>${esc(T('Clip reference', 'Αναφορά κλιπ'))}<input id="cr" value="${esc(ui.clip || '')}" placeholder="${esc(T('e.g. match12-first-half', 'π.χ. match12-first-half'))}"></label><label>${esc(T('Video reference (optional, stored as text, never opened)', 'Αναφορά βίντεο (προαιρετική, αποθηκεύεται ως κείμενο, δεν ανοίγει ποτέ)'))}<input id="cu" size="28" placeholder="${esc(T('local file name or https address', 'όνομα τοπικού αρχείου ή διεύθυνση https'))}"></label></div>
      <div class="form"><label>${esc(T('Minute', 'Λεπτό'))}<input id="cm" type="number" min="0" max="130" style="width:80px"></label><label>${esc(T('Player (optional)', 'Παίκτης (προαιρετικό)'))}<select id="cp"><option value="">${esc(T('none', 'κανένας'))}</option>${meta.players.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`).join('')}</select></label>
        <label>${esc(T('Image point x,y (optional, needs calibration)', 'Σημείο εικόνας x,y (προαιρετικό, απαιτεί βαθμονόμηση)'))}<span><input id="cx" style="width:70px" placeholder="x"> <input id="cy" style="width:70px" placeholder="y"></span></label></div>
      <div class="ct-keys" id="keys">${meta.vocabulary.map(v => `<button type="button" class="ct-key ${ui.tag === v.key ? 'on' : ''}" data-k="${v.key}"><kbd>${esc(v.hotkey.toUpperCase())}</kbd>${esc(v.label)}</button>`).join('')}</div>
      <div class="sub">${esc(T('Press a hotkey to choose the tag, then Enter to save. Selected:', 'Πατήστε συντόμευση για να διαλέξετε ετικέτα και μετά Enter για αποθήκευση. Επιλεγμένη:'))} <b id="sel">${ui.tag ? esc(meta.vocabulary.find(v => v.key === ui.tag).label) : esc(T('none', 'καμία'))}</b></div>
      ${canW ? `<button class="btn" id="ctb" style="margin-top:8px">${esc(T('Save tag (club-tagged)', 'Αποθήκευση ετικέτας (club-tagged)'))}</button>` : `<div class="sub">${esc(T('Your role can read tags but not add them.', 'Ο ρόλος σας διαβάζει ετικέτες αλλά δεν μπορεί να προσθέσει.'))}</div>`}<div id="cte2"></div>
      ${clip ? `<div class="sub" style="margin-top:8px">${esc(T('Recent tags in this clip', 'Πρόσφατες ετικέτες σε αυτό το κλιπ'))}: ${meta.recent_tags.filter(t => t.clip_ref === clip.clip_ref).slice(0, 6).map(t => `${esc(t.tag)} @${t.minute}${t.pitch_point ? ` (${t.pitch_point.x}, ${t.pitch_point.y} m)` : ''}`).join(' · ') || esc(T('none yet', 'καμία ακόμη'))}</div>` : ''}</div>
    <div class="card"><h3>${esc(T('Pitch calibration helper', 'Βοηθός βαθμονόμησης γηπέδου'))}</h3><p class="sub">${esc(T('Click a landmark on the pitch to add it, then type where you see that same landmark in the video frame (pixels from the top-left corner). Use four or more, spread out, with no three in a line. Five or more give a real error check.', 'Πατήστε ένα σημείο αναφοράς στο γήπεδο για να το προσθέσετε και μετά πληκτρολογήστε πού βλέπετε το ίδιο σημείο στο καρέ του βίντεο (εικονοστοιχεία από πάνω αριστερά). Χρησιμοποιήστε τέσσερα ή περισσότερα, απλωμένα, χωρίς τρία στην ίδια ευθεία. Πέντε ή περισσότερα δίνουν πραγματικό έλεγχο σφάλματος.'))}</p>
      <div class="form"><label>${esc(T('Pitch length (m)', 'Μήκος γηπέδου (μ.)'))}<input id="plen" type="number" min="90" max="120" step="0.5" style="width:80px" value="${esc(ui.len || '')}" placeholder="105"></label><label>${esc(T('Pitch width (m)', 'Πλάτος γηπέδου (μ.)'))}<input id="pwid" type="number" min="45" max="90" step="0.5" style="width:80px" value="${esc(ui.wid || '')}" placeholder="68"></label><button class="btn ghost" id="psz" type="button">${esc(T('Apply size', 'Εφαρμογή μεγέθους'))}</button></div>
      <div class="sub" id="pnote">${esc(trs(meta.pitch_note))}</div>
      <div id="psvg"></div><div class="ct-rows" id="rows"></div>
      <div class="form" style="margin-top:8px"><label>${esc(T('Test image point x,y', 'Σημείο εικόνας δοκιμής x,y'))}<span><input id="tx" style="width:70px"> <input id="ty" style="width:70px"></span></label><button class="btn ghost" id="cck" type="button">${esc(T('Check calibration', 'Έλεγχος βαθμονόμησης'))}</button>${canW ? `<button class="btn" id="csv" type="button">${esc(T('Save calibration for this clip', 'Αποθήκευση βαθμονόμησης για αυτό το κλιπ'))}</button>` : ''}</div>
      <div id="cres" class="sub" style="margin-top:8px"></div><div id="cte3"></div></div></div></div>`);
    document.querySelectorAll('.ct-clip').forEach(b => b.onclick = () => { ui.clip = b.dataset.c; ui.rows = []; ui.test = null; PY.render(); });
    const setTag = (k) => { ui.tag = k; $('#sel').textContent = meta.vocabulary.find(v => v.key === k).label; document.querySelectorAll('.ct-key').forEach(b => b.classList.toggle('on', b.dataset.k === k)); };
    document.querySelectorAll('.ct-key').forEach(b => b.onclick = () => setTag(b.dataset.k));
    const save = async () => { try {
      const body = { clip_ref: $('#cr').value, clip_url: $('#cu').value || undefined, minute: num($('#cm').value), tag: ui.tag, player_id: $('#cp').value || undefined };
      const ix = num($('#cx').value), iy = num($('#cy').value); if (ix != null && iy != null) body.image_point = [ix, iy];
      await api('/cliptag/tag', body); ui.clip = body.clip_ref.trim(); PY.render(); } catch (e) { msg($('#cte2'), e); } };
    if ($('#ctb')) $('#ctb').onclick = save;
    if (!window.__ctKeys) { window.__ctKeys = true; document.addEventListener('keydown', (e) => {
      if (!document.getElementById('ct-form') || e.ctrlKey || e.metaKey || e.altKey) return; const t = e.target, typing = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if (e.key === 'Enter' && typing && t.closest && t.closest('#ct-form') && document.getElementById('ctb')) { e.preventDefault(); document.getElementById('ctb').click(); return; }
      if (typing) return; const k = window.__ctKey && window.__ctKey[e.key.toLowerCase()]; if (k) { document.querySelector(`.ct-key[data-k="${k}"]`)?.click(); e.preventDefault(); } }); }
    window.__ctKey = key;
    function drawRows() {
      $('#psvg').innerHTML = pitchSvg(meta, ui.rows, ui.test);
      $('#psvg').querySelectorAll('.lm').forEach(c => { const add = () => { if (!ui.rows.find(r => r.landmark === c.dataset.lm)) { syncRows(); ui.rows.push({ landmark: c.dataset.lm, x: '', y: '' }); drawRows(); } }; c.onclick = add; c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); add(); } }; });
      $('#rows').innerHTML = ui.rows.length ? `<table class="table"><tr><th>#</th><th>${esc(T('Landmark', 'Σημείο αναφοράς'))}</th><th>${esc(T('Image x', 'Εικόνα x'))}</th><th>${esc(T('Image y', 'Εικόνα y'))}</th><th></th></tr>${ui.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(meta.landmarks.find(l => l.id === r.landmark).label)}</td><td><input data-i="${i}" data-f="x" value="${esc(r.x)}"></td><td><input data-i="${i}" data-f="y" value="${esc(r.y)}"></td><td><button class="btn ghost" data-rm="${i}" type="button">${esc(T('Remove', 'Αφαίρεση'))}</button></td></tr>`).join('')}</table>` : `<div class="sub">${esc(T('No landmarks chosen yet.', 'Δεν έχουν επιλεγεί ακόμη σημεία αναφοράς.'))}</div>`;
      $('#rows').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { syncRows(); ui.rows.splice(+b.dataset.rm, 1); drawRows(); });
    }
    function syncRows() { document.querySelectorAll('#rows input').forEach(i => { ui.rows[+i.dataset.i][i.dataset.f] = i.value; }); }
    const pairs = () => { syncRows(); return ui.rows.map(r => ({ landmark: r.landmark, image: [num(r.x), num(r.y)] })); };
    async function calibrate(store) { const el = $('#cres'); try {
      const tx = num($('#tx').value), ty = num($('#ty').value), body = { clip_ref: $('#cr').value || ui.clip || 'unnamed', pairs: pairs(), dry_run: !store, ...(ui.len ? { pitch_length_m: num(ui.len) } : {}), ...(ui.wid ? { pitch_width_m: num(ui.wid) } : {}), map_points: tx != null && ty != null ? [[tx, ty]] : [] };
      if (body.pairs.some(p => p.image.some(v => v == null))) { el.innerHTML = `<span style="color:var(--gold)">${esc(T('Fill in image x and y for every chosen landmark.', 'Συμπληρώστε εικόνα x και y για κάθε επιλεγμένο σημείο αναφοράς.'))}</span>`; return; }
      const r = await api('/cliptag/calibrate', body); const m = r.mapped[0];
      ui.test = m && m.pitch ? { pitch: m.pitch } : null; drawRows();
      el.innerHTML = `<div><span class="pill p-teal">${esc(store ? T('Saved', 'Αποθηκεύτηκε') : T('Not saved', 'Δεν αποθηκεύτηκε'))}</span> ${r.n_pairs} ${esc(T('pairs', 'ζεύγη'))} · ${esc(T('RMS error', 'Σφάλμα RMS'))} <b>${r.rms_m.toFixed(3)} m</b> (${esc(T('max', 'μέγ.'))} ${r.max_err_m.toFixed(3)} m, ${esc(T('gate', 'όριο'))} ${r.max_rms_m} m) · ${esc(T('pitch', 'γήπεδο'))} ${r.pitch.length} x ${r.pitch.width} m${r.pitch.assumed ? ` <span class="pill p-gold">${esc(T('size assumed', 'μέγεθος υποθετικό'))}</span>` : ''}${r.error_informative ? '' : ` <span class="pill p-gold">${esc(T('error not informative with 4 pairs', 'το σφάλμα δεν είναι ενδεικτικό με 4 ζεύγη'))}</span>`}</div>${(r.warnings || []).map(w => `<div style="color:var(--gold)">${esc(trs(w))}</div>`).join('')}${m ? `<div>${esc(T('Mapped point', 'Αντιστοιχισμένο σημείο'))}: ${m.pitch ? `<b>${m.pitch[0]}, ${m.pitch[1]} m</b> ${esc(T('on the pitch', 'στο γήπεδο'))}${m.off_pitch ? ` <span class="pill p-red">${esc(T('OFF PITCH by', 'ΕΚΤΟΣ ΓΗΠΕΔΟΥ κατά'))} ${m.outside_m} m</span>` : ''}` : esc(T('cannot be mapped (unknown)', 'δεν μπορεί να αντιστοιχιστεί (άγνωστο)'))}</div>` : ''}`;
      if (store) setTimeout(() => PY.render(), 700);
    } catch (e) { el.innerHTML = e.message ? `<span class="pill p-red">${esc(e.message.startsWith('Calibration refused') ? T('Refused', 'Απορρίφθηκε') : T('Error', 'Σφάλμα'))}</span> ${esc(trs(e.message))}` : T('Error', 'Σφάλμα'); } }
    $('#psz').onclick = () => { ui.len = String($('#plen').value || '').trim(); ui.wid = String($('#pwid').value || '').trim(); ui.test = null; PY.render(); };
    $('#cck').onclick = () => calibrate(false); if ($('#csv')) $('#csv').onclick = () => calibrate(true);
    if ($('#ctx')) $('#ctx').onclick = async () => { try { const d = await api('/cliptag/export'), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })); a.download = 'pythia-cliptag-events.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); } catch (e) { msg($('#cte'), e); } };
    drawRows();
  }
  PY.register('cliptag', 'Clip Tagger', 63, 'Recruit', page);
})();
