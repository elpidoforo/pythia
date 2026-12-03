/* Pythia Guide: a scripted, speaking guide with a red pointer. Scripted, not a live model: the optional /api/guide/ask service answers questions.
   Dependency-free. Loaded after app.js. Public hooks: window.PYG_ASK(question), window.PYG (open/close/feedback), event 'pyg:explain-open'. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* blocked */ } } };
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const lang = () => (window.PY && PY.lang && PY.lang()) || 'en';
  const L = (en, el) => (lang() === 'el' ? el : en);
  const route = () => (location.hash.replace('#/', '').split(/[?/]/)[0] || 'home');
  const PT = (k) => { try { return (window.PY && PY.t && PY.t(k)) || ''; } catch { return ''; } };

  const S = {
    name: 'Pythia Guide', open: ['Open Pythia Guide', 'Άνοιγμα του Pythia Guide'], min: ['Fold the guide', 'Σύμπτυξη του οδηγού'],
    scripted: ['Scripted guide. Answers come from the platform guides, not from a person.', 'Σενάριο οδηγού. Οι απαντήσεις προέρχονται από τους οδηγούς της πλατφόρμας, όχι από άνθρωπο.'],
    greet: ['Hello. I am Pythia Guide. I will show you where to click with a red dot. First I ask a few quick questions so that I can adapt. I do not ask for your name.',
      'Γεια σας. Είμαι ο Pythia Guide. Θα σας δείξω πού να κάνετε κλικ με μια κόκκινη κουκκίδα. Πρώτα θα κάνω λίγες σύντομες ερωτήσεις για να προσαρμοστώ. Δεν ζητώ το όνομά σας.'],
    roleq: ['Who are you here as?', 'Με ποια ιδιότητα είστε εδώ;'],
    roles: { director: ['Club director', 'Διευθυντής ομάδας'], coach: ['Coach', 'Προπονητής'], scout: ['Scout', 'Σκάουτ'], other: ['Other', 'Άλλο'] },
    notpick: ['Pythia does not pick a player for you. Everything you see here is synthetic demo data, so it shows how the workflow runs, not how well it predicts on real football.',
      'Η Pythia δεν επιλέγει παίκτη για εσάς. Όλα όσα βλέπετε εδώ είναι συνθετικά δεδομένα επίδειξης, άρα δείχνουν πώς λειτουργεί η ροή, όχι πόσο καλά προβλέπει στο πραγματικό ποδόσφαιρο.'],
    why: ['Why Pythia exists', 'Γιατί υπάρχει η Pythia'],
    offer: ['Shall I show you the main flow: brief, scouting, forecast, decision pack?', 'Θέλετε να σας δείξω την κύρια ροή: brief, σκάουτινγκ, πρόβλεψη, πακέτο απόφασης;'],
    tour: ['Start the tour', 'Ξεκινήστε την περιήγηση'], skip: ['Not now', 'Όχι τώρα'], next: ['Next', 'Επόμενο'], stop: ['Stop tour', 'Τέλος περιήγησης'],
    click: ['Click the red dot.', 'Κάντε κλικ στην κόκκινη κουκκίδα.'],
    fb: ['Give feedback', 'Δώστε σχόλια'], report: ['Show my report', 'Δείτε την αναφορά μου'], ask: ['Ask a question', 'Κάντε μια ερώτηση'], send: ['Send', 'Αποστολή'],
    ph: ['Ask about this page', 'Ρωτήστε για αυτή τη σελίδα'], talk: ['Hold to talk', 'Κρατήστε για να μιλήσετε'], mute: ['Mute voice', 'Σίγαση φωνής'], unmute: ['Voice on', 'Ενεργοποίηση φωνής'],
    listening: ['Listening…', 'Ακούω…'], nospeech: ['Speech input is not available in this browser. Type your question.', 'Η φωνητική εισαγωγή δεν είναι διαθέσιμη σε αυτό το πρόγραμμα περιήγησης. Πληκτρολογήστε την ερώτηση.'],
    offline: ['The live answer service is not reachable now. Use Explain this on the page for the written guide.', 'Η υπηρεσία ζωντανών απαντήσεων δεν είναι διαθέσιμη τώρα. Χρησιμοποιήστε το Εξήγησέ το στη σελίδα για τον γραπτό οδηγό.'],
    fq1: ['What was confusing?', 'Τι ήταν μπερδεμένο;'], fq2: ['What is missing?', 'Τι λείπει;'], fq3: ['How useful was this, from 1 to 5?', 'Πόσο χρήσιμο ήταν, από 1 έως 5;'],
    thanks: ['Thank you. Your feedback is saved for the platform owner. Free text is stored as typed, so please do not type personal details.', 'Ευχαριστούμε. Τα σχόλιά σας αποθηκεύτηκαν για τον ιδιοκτήτη της πλατφόρμας. Το ελεύθερο κείμενο αποθηκεύεται όπως γράφτηκε, γι αυτό μην πληκτρολογείτε προσωπικά στοιχεία.'],
    skipq: ['Skip', 'Παράλειψη'], saved: ['Saved', 'Αποθηκεύτηκε'], done: ['That was the main flow. May I ask three short questions about it?', 'Αυτή ήταν η κύρια ροή. Μπορώ να σας κάνω τρεις σύντομες ερωτήσεις;'],
    yes: ['Yes', 'Ναι'], handle: ['Guide', 'Οδηγός'],
    fberr: ['That could not be saved just now. The guide service is busy or offline. Try again later.', 'Δεν ήταν δυνατή η αποθήκευση αυτή τη στιγμή. Η υπηρεσία του οδηγού είναι απασχολημένη ή εκτός σύνδεσης. Δοκιμάστε ξανά αργότερα.'],
    thanksPart: ['Thank you. Some of your answers could not be saved.', 'Ευχαριστούμε. Ορισμένες απαντήσεις δεν αποθηκεύτηκαν.']
  };
  const tx = (k) => { const v = S[k]; return v ? (lang() === 'el' ? v[1] : v[0]) : ''; };

  const DEFAULT_STAGES = {
    brief: ['Start with the Brief Builder. A brief is locked before anyone scores a player, so the target cannot move later.', 'Ξεκινήστε από το Brief Builder. Το brief κλειδώνει πριν βαθμολογήσει κάποιος παίκτη, ώστε ο στόχος να μην αλλάζει εκ των υστέρων.'],
    scouting: ['Scouting comes next. Scouts score a player before they see the model, and large gaps go to arbitration.', 'Ακολουθεί το Σκάουτινγκ. Οι σκάουτ βαθμολογούν πριν δουν το μοντέλο και οι μεγάλες διαφορές πάνε σε διαιτησία.'],
    forecast: ['Forecast and Fees. A forecast abstains when evidence is thin, and says why. No number is better than a made-up number.', 'Πρόβλεψη και Τιμήματα. Η πρόβλεψη απέχει όταν τα στοιχεία είναι λίγα και λέει γιατί. Κανένας αριθμός είναι καλύτερος από επινοημένο αριθμό.'],
    decisionpack: ['The Decision Pack records what the club decided and who acts next. Pythia does not pick a player.', 'Το Πακέτο Απόφασης καταγράφει τι αποφάσισε η ομάδα και ποιος ενεργεί στη συνέχεια. Η Pythia δεν επιλέγει παίκτη.']
  };
  const ROLE_STAGES = { director: ['brief', 'scouting', 'forecast', 'decisionpack'], coach: ['scouting', 'decisionpack', 'brief'], scout: ['scouting', 'brief'], other: ['brief', 'scouting', 'forecast', 'decisionpack'] };

  const st = { role: ls.get('pyg_role') || '', mute: ls.get('pyg_mute') === '1', sid: null, open: false, tour: null, ti: 0, explainOpens: 0, fb: null, stuckSent: {}, guides: null, rec: null, listening: false };
  let root, cap, body, dot, waitT, speakTok = 0;

  /* ---------- API (defensive: worker C may be absent) ---------- */
  async function call(path, bodyObj) {
    try {
      const u = (window.PY && PY.me && PY.me()) || '';
      const r = await fetch('/api/guide' + path, { method: bodyObj ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-pythia-user': u }, body: bodyObj ? JSON.stringify(bodyObj) : undefined });
      if (!r.ok) return null; return await r.json().catch(() => null);
    } catch { return null; }
  }
  /* One session per visit, kept in sessionStorage. The role goes in the first call. A failed attempt is retried after 30 s (a busy service may recover); nothing is posted without a real session id. */
  const SESS_RE = /^gs_[0-9a-f]{32}$/;
  try { const o = sessionStorage.getItem('pyg_sid'); if (o && SESS_RE.test(o)) st.sid = o; } catch { /* blocked */ }
  const ROLE_API = { director: 'club', coach: 'coach', scout: 'scout', other: 'other' };
  let sidBusy = null;
  async function ensureSession() {
    if (st.sid) return st.sid; if (st.sidFail && Date.now() - st.sidFail < 30000) return null;
    if (sidBusy) return sidBusy;
    sidBusy = (async () => {
      const j = await call('/session', { lang: lang(), role: ROLE_API[st.role] || null });
      if (j && SESS_RE.test(String(j.session_id || ''))) { st.sid = j.session_id; st.sidFail = 0; try { sessionStorage.setItem('pyg_sid', st.sid); } catch { /* blocked */ } return st.sid; }
      st.sidFail = Date.now(); return null;
    })();
    try { return await sidBusy; } finally { sidBusy = null; }
  }
  const KIND_OK = { confusing: 'confusing', missing: 'wish', wish: 'wish', liked: 'liked', bug: 'bug', rating: 'rating' };
  async function sendFb(kind, payload) {
    const sid = await ensureSession(); if (!sid) return null; const k = KIND_OK[kind]; if (!k) return null; const p = payload || {};
    const body = { session_id: sid, route: route(), kind: k };
    if (k === 'rating') { if (Number.isInteger(p.rating)) body.rating = p.rating; else return null; } else { const t = String(p.text || '').trim().slice(0, 1900); if (!t) return null; body.text = t; }
    if (p.element) body.element = String(p.element).slice(0, 120);
    return call('/feedback', body);
  }
  async function loadGuides() { if (st.guides) return st.guides; try { const r = await fetch('/data/guides.json'); st.guides = r.ok ? await r.json() : {}; } catch { st.guides = {}; } return st.guides; }

  /* ---------- speech ---------- */
  function pickVoice() {
    try {
      const vs = speechSynthesis.getVoices() || [], l = lang() === 'el' ? 'el' : 'en';
      const m = vs.filter(v => (v.lang || '').toLowerCase().startsWith(l)); if (!m.length) return null;
      return m.find(v => /male|daniel|george|david|nikos|stefanos|google uk english male/i.test(v.name) && !/female/i.test(v.name)) || m[0];
    } catch { return null; }
  }
  function speak(text) {
    const tok = ++speakTok; try { speechSynthesis.cancel(); } catch { /* none */ }
    if (st.mute || !text || !('speechSynthesis' in window)) return Promise.resolve();
    return new Promise((res) => {
      try { const u = new SpeechSynthesisUtterance(text); const v = pickVoice(); if (v) u.voice = v; u.lang = lang() === 'el' ? 'el-GR' : 'en-GB'; u.rate = 0.92; u.pitch = 0.85; u.onend = u.onerror = () => res(); speechSynthesis.speak(u); } catch { res(); }
      setTimeout(() => { if (tok === speakTok) res(); }, 45000);
    });
  }
  function say(text, opt) { cap.textContent = text; if (!(opt && opt.silent)) return speak(text); return Promise.resolve(); }

  /* ---------- UI ---------- */
  const ROBOT = `<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true" focusable="false"><line x1="24" y1="4" x2="24" y2="10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="24" cy="4" r="2.2" fill="#e24b4a"/><rect x="8" y="10" width="32" height="26" rx="8" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="13" y="19" width="22" height="7" rx="3.5" fill="currentColor" opacity=".9"/><circle cx="19" cy="22.5" r="1.6" fill="#fff"/><circle cx="29" cy="22.5" r="1.6" fill="#fff"/><path d="M17 41h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  function build() {
    if ($('#pyg')) return;
    root = document.createElement('div'); root.id = 'pyg'; root.setAttribute('data-pyg', '1');
    root.innerHTML = `<button type="button" class="pyg-fab" id="pyg-fab" aria-expanded="false" aria-controls="pyg-panel">${ROBOT}<span class="pyg-fab-t"></span></button>
    <section class="pyg-panel" id="pyg-panel" role="dialog" aria-label="${esc(S.name)}" hidden>
      <button type="button" class="pyg-handle" id="pyg-handle" aria-label=""><i></i></button>
      <header class="pyg-h"><span class="pyg-av">${ROBOT}</span><div class="pyg-ht"><b>${esc(S.name)}</b><small id="pyg-sc"></small></div>
        <button type="button" class="pyg-ib" id="pyg-mute" aria-pressed="false"></button><button type="button" class="pyg-ib" id="pyg-min" aria-label="">&minus;</button></header>
      <div class="pyg-cap" id="pyg-cap" role="status" aria-live="polite"></div>
      <div class="pyg-body" id="pyg-body"></div>
      <form class="pyg-ask" id="pyg-ask" autocomplete="off"><input id="pyg-q" type="text" maxlength="400"><button type="button" class="pyg-ib" id="pyg-talk"></button><button type="submit" class="pyg-send" id="pyg-send"></button></form>
      <footer class="pyg-f"><button type="button" class="pyg-lk" id="pyg-fb"></button><button type="button" class="pyg-lk" id="pyg-rep"></button></footer>
    </section>`;
    document.body.appendChild(root);
    dot = document.createElement('div'); dot.className = 'pyg-dot'; dot.id = 'pyg-dot'; dot.hidden = true; dot.setAttribute('aria-hidden', 'true'); dot.innerHTML = '<i></i>'; document.body.appendChild(dot);
    cap = $('#pyg-cap'); body = $('#pyg-body');
    $('#pyg-fab').onclick = () => (st.open ? close() : open());
    $('#pyg-min').onclick = () => close(); $('#pyg-handle').onclick = () => close();
    root.addEventListener('pointerdown', () => { st.touched = true; }, true); root.addEventListener('keydown', () => { st.touched = true; }, true);
    $('#pyg-mute').onclick = () => { st.mute = !st.mute; ls.set('pyg_mute', st.mute ? '1' : '0'); if (st.mute) { speakTok++; try { speechSynthesis.cancel(); } catch { /* */ } } labels(); live(); };
    $('#pyg-fb').onclick = startFeedback; $('#pyg-rep').onclick = () => { location.hash = '#/guidereport'; };
    $('#pyg-ask').onsubmit = (e) => { e.preventDefault(); const q = $('#pyg-q').value.trim(); if (!q) { $('#pyg-q').focus(); return; } $('#pyg-q').value = ''; if (st.fb) answerFb(q); else ask(q); };
    const talk = $('#pyg-talk');
    const down = (e) => { e.preventDefault(); startListen(); }, up = () => stopListen();
    talk.addEventListener('pointerdown', down); talk.addEventListener('pointerup', up); talk.addEventListener('pointerleave', up);
    talk.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startListen(); } });
    talk.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') stopListen(); });
    root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.open) close(); });
    try { new ResizeObserver(() => pad()).observe($('#pyg-panel')); } catch { /* old browser: resize listener only */ }
    labels();
  }
  function labels() {
    if (!root) return;
    $('#pyg-fab').setAttribute('aria-label', tx('open')); $('.pyg-fab-t', root).textContent = tx('handle'); $('#pyg-sc').textContent = tx('scripted');
    $('#pyg-min').setAttribute('aria-label', tx('min')); $('#pyg-handle').setAttribute('aria-label', tx('min'));
    const m = $('#pyg-mute'); m.textContent = st.mute ? tx('unmute') : tx('mute'); m.setAttribute('aria-pressed', String(st.mute)); m.classList.add('pyg-txt');
    $('#pyg-q').placeholder = tx('ph'); $('#pyg-q').setAttribute('aria-label', tx('ask')); $('#pyg-send').textContent = tx('send');
    const t = $('#pyg-talk'); t.textContent = st.listening ? tx('listening') : tx('talk'); t.setAttribute('aria-label', tx('talk')); t.classList.add('pyg-txt');
    $('#pyg-fb').textContent = tx('fb'); $('#pyg-rep').textContent = tx('report');
  }
  function btns(list) { body.innerHTML = list.map((b, i) => `<button type="button" class="pyg-b ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join(''); body.querySelectorAll('.pyg-b').forEach(el => el.onclick = () => list[+el.dataset.i].on()); }
  function pad() { if (!root) return; const h = st.open && matchMedia('(max-width:720px)').matches ? $('#pyg-panel').offsetHeight : 0; document.documentElement.style.setProperty('--pyg-pad', h + 'px'); document.body.classList.toggle('pyg-open', st.open); }
  const isPhone = () => { try { return matchMedia('(max-width:720px)').matches; } catch { return false; } };
  function voiceOn() { return !st.mute && 'speechSynthesis' in window; }
  function live() { if (cap) cap.setAttribute('aria-live', voiceOn() ? 'off' : 'polite'); } // the voice reads the caption; do not announce it twice
  function open(focus = true) { build(); st.open = true; $('#pyg-panel').hidden = false; $('#pyg-fab').setAttribute('aria-expanded', 'true'); root.classList.add('is-open'); pad(); live(); if (focus) { const f = $('#pyg-panel').querySelector('.pyg-b, #pyg-q, #pyg-min'); if (f) try { f.focus({ preventScroll: true }); } catch { /* */ } } }
  function close(focusFab = true) { if (!root) return; const had = root.contains(document.activeElement); st.open = false; speakTok++; try { speechSynthesis.cancel(); } catch { /* */ } $('#pyg-panel').hidden = true; $('#pyg-fab').setAttribute('aria-expanded', 'false'); root.classList.remove('is-open'); pad(); ls.set('pyg_seen', '1'); if (focusFab && had) try { $('#pyg-fab').focus({ preventScroll: true }); } catch { /* */ } }

  /* ---------- scripted opening ---------- */
  async function intro() {
    open(false); const g = say(tx('greet')); roleStep(); await g;
    if (!isPhone()) setTimeout(() => { if (!st.touched && st.open && !st.fb && !st.tour) close(false); }, 12000); // desktop: fold to the small button so the page stays uncovered
  }
  function roleStep() {
    cap.textContent = tx('greet');
    const list = Object.keys(S.roles).map(k => ({ label: S.roles[k][lang() === 'el' ? 1 : 0], on: () => setRole(k) }));
    body.innerHTML = `<div class="pyg-q">${esc(tx('roleq'))}</div><div class="pyg-row" id="pyg-roles"></div>`;
    const row = $('#pyg-roles'); list.forEach(b => { const el = document.createElement('button'); el.type = 'button'; el.className = 'pyg-b'; el.textContent = b.label; el.onclick = b.on; row.appendChild(el); });
    }
  async function setRole(k) { st.role = k; ls.set('pyg_role', k); await explain(); }
  async function explain() {
    const parts = [PT('w_mission'), [1, 2, 3].map(i => PT('w_p' + i + 't') + ': ' + PT('w_p' + i)).join(' '), tx('notpick')].filter(Boolean);
    const text = parts.join(' ');
    body.innerHTML = `<div class="pyg-q">${esc(tx('why'))}</div>`;
    const sp = say(text); await Promise.race([sp, new Promise(r => setTimeout(r, 60000))]);
    offerTour();
  }
  function offerTour() {
    say(tx('offer'), { silent: false });
    btns([{ label: tx('tour'), cls: 'pri', on: startTour }, { label: tx('ask'), on: () => { $('#pyg-q').focus(); } }, { label: tx('skip'), on: () => { cap.textContent = tx('scripted'); body.innerHTML = ''; if (!isPhone()) close(); } }]);
  }

  /* ---------- tour ---------- */
  async function buildSteps() {
    const g = await loadGuides(); const pages = (g && (g.pages || g)) || {}; const stages = ROLE_STAGES[st.role] || ROLE_STAGES.other; const steps = [];
    stages.forEach(k => {
      const d = DEFAULT_STAGES[k]; steps.push({ route: k, sel: `#navs a[href="#/${k}"]`, say: lang() === 'el' ? d[1] : d[0], nav: true });
      const cl = ((pages[k] && pages[k].clicks) || []).filter(c => c && typeof c === 'object' && c.sel).slice(0, 2);
      cl.forEach(c => steps.push({ route: k, sel: c.sel, say: (lang() === 'el' ? (c.el || c.en) : (c.en || c.el)) || '', nav: false }));
    });
    return steps;
  }
  async function startTour() { st.tour = await buildSteps(); st.ti = 0; runStep(); }
  function stopTour(finished) { st.tour = null; hideDot(); clearTimeout(waitT); if (finished) { say(tx('done')); btns([{ label: tx('yes'), cls: 'pri', on: startFeedback }, { label: tx('skip'), on: () => { cap.textContent = tx('scripted'); body.innerHTML = ''; } }]); } else { cap.textContent = tx('scripted'); body.innerHTML = ''; } }
  function runStep() {
    const s = st.tour && st.tour[st.ti]; if (!s) return stopTour(true);
    say(s.say + ' ' + tx('click'));
    btns([{ label: tx('next'), on: advance }, { label: tx('stop'), on: () => stopTour(false) }]);
    seek(s, 0);
  }
  function advance() { if (!st.tour) return; st.ti++; hideDot(); runStep(); }
  function target(s) { let el = null; try { el = document.querySelector(s.sel); } catch { /* bad selector */ } if (!el || !el.getClientRects().length) { try { el = document.querySelector(`#navs a[href="#/${s.route}"]`); } catch { el = null; } } return el; }
  function seek(s, n) {
    clearTimeout(waitT); const el = target(s);
    if (!el) { if (n < 12) waitT = setTimeout(() => seek(s, n + 1), 500); return; }
    try { el.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' }); } catch { /* */ }
    st.cur = { s, el }; place(); setTimeout(place, 350);
    const onClick = () => { el.removeEventListener('click', onClick, true); setTimeout(() => { if (st.tour && st.tour[st.ti] === s) advance(); }, 150); };
    el.addEventListener('click', onClick, true);
  }
  function place() { if (!st.cur || !dot) return; const el = st.cur.el; if (!document.contains(el)) { st.cur.el = target(st.cur.s); if (!st.cur.el) return; } const r = st.cur.el.getBoundingClientRect(); if (!r.width && !r.height) return; dot.hidden = false; dot.style.transform = `translate(${Math.round(r.left + Math.min(r.width, 60) / 2 - 11)}px,${Math.round(r.top + r.height / 2 - 11)}px)`; }
  function hideDot() { if (dot) dot.hidden = true; st.cur = null; }
  addEventListener('resize', () => { place(); pad(); }); addEventListener('scroll', () => place(), true);
  addEventListener('hashchange', () => { setTimeout(place, 250); if (st.tour) { const s = st.tour[st.ti]; if (s && s.nav && route() === s.route) { setTimeout(() => { if (st.tour && st.tour[st.ti] === s) advance(); }, 200); } else if (s) seek(s, 0); } });

  /* ---------- questions ---------- */
  async function ask(q) {
    cap.textContent = q; const sid = await ensureSession();
    const j = sid ? await call('/ask', { session_id: sid, question: q, route: route(), lang: lang(), screen: (document.querySelector('.page, main, #app') || document.body).innerText.slice(0, 4000) }) : null;
    const a = j && (j.answer || j.reply || j.text); const out = a ? String(a) : tx('offline');
    await say(out); return out;
  }
  /* Quiet question for the Explain box: no panel, no speech. Returns the answer text, or null when the service cannot answer (the caller then uses its own keyword fallback). */
  async function askQuiet(q, ctx) {
    const sid = await ensureSession(); if (!sid) return null;
    const j = await call('/ask', { session_id: sid, question: q, route: (ctx && ctx.route) || route(), lang: (ctx && ctx.lang) || lang() });
    const a = j && j.answer; return a ? String(a) : null;
  }
  window.PYG_ASK = (q, ctx) => askQuiet(String(q || ''), ctx);
  let SR = null; try { SR = window.SpeechRecognition || window.webkitSpeechRecognition; } catch { /* */ }
  function startListen() {
    if (!SR) { say(tx('nospeech'), { silent: true }); $('#pyg-q').focus(); return; }
    try { speakTok++; speechSynthesis.cancel(); } catch { /* */ }
    try { const r = new SR(); r.lang = lang() === 'el' ? 'el-GR' : 'en-GB'; r.interimResults = false; r.maxAlternatives = 1; st.rec = r; st.listening = true; labels();
      r.onresult = (e) => { const t = e.results[0] && e.results[0][0] && e.results[0][0].transcript; if (t) { if (st.fb) answerFb(t); else ask(t); } };
      r.onend = r.onerror = () => { st.listening = false; labels(); }; r.start(); } catch { st.listening = false; labels(); $('#pyg-q').focus(); }
  }
  function stopListen() { try { if (st.rec) st.rec.stop(); } catch { /* */ } }

  /* ---------- feedback ---------- */
  function startFeedback() { open(); st.fb = { i: 0 }; fbAsk(); }
  const FQ = [['fq1', 'confusing'], ['fq2', 'missing'], ['fq3', 'rating']];
  function fbAsk() {
    const i = st.fb.i; if (i >= FQ.length) { const failed = st.fb.failed; st.fb = null; say(tx(failed ? 'thanksPart' : 'thanks')); btns([{ label: tx('report'), on: () => { location.hash = '#/guidereport'; } }]); return; }
    say(tx(FQ[i][0]));
    if (FQ[i][1] === 'rating') btns([1, 2, 3, 4, 5].map(n => ({ label: String(n), on: () => answerFb(String(n)) })).concat([{ label: tx('skipq'), on: () => answerFb('') }]));
    else btns([{ label: tx('skipq'), on: () => answerFb('') }]);
    const q = $('#pyg-q'); q.placeholder = tx(FQ[i][0]);
  }
  async function answerFb(text) {
    const k = FQ[st.fb.i][1]; const t = String(text || '').trim().slice(0, 600);
    let res = true; if (t) { if (k === 'rating') { const n = parseInt(t, 10); if (n >= 1 && n <= 5) res = await sendFb('rating', { rating: n }); } else res = await sendFb(k, { text: t }); }
    if (!res) { st.fb.failed = true; say(tx('fberr')); }
    st.fb.i++; labels(); fbAsk();
  }

  /* No automatic idle or repeat-help events: nothing is recorded unless the visitor chooses to give feedback. */

  /* ---------- boot ---------- */
  function boot() {
    build(); try { speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', () => {}); } catch { /* */ }
    const seen = ls.get('pyg_seen') === '1' && !/[?&]guide=1/.test(location.search);
    setTimeout(() => { if (seen) { cap.textContent = tx('scripted'); return; } intro(); }, 1000);
    addEventListener('pythia:lang', labels);
  }
  window.PYG = { open: () => { build(); open(); }, close, feedback: startFeedback, tour: () => { build(); open(); startTour(); }, intro: () => { build(); intro(); }, state: st };
  let langSeen = lang(); setInterval(() => { if (lang() !== langSeen) { langSeen = lang(); labels(); } }, 800);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
