/* Pythia motion + floating UI. Owned by the UI shell agent. Dependency-free.
   Loaded BEFORE app.js; app.js calls PYM.after(route) at the end of every shell() render and PYM.ctx is set by app.js.
   Concept (not code) follows the Nemesis menu: gliding marker, staggered opening, cursor light, icon hovers, live badge,
   section boxes that float, state orbs and a legend. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* blocked */ } }, del(k) { try { localStorage.removeItem(k); } catch { /* blocked */ } } };
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const lang = () => (window.PY && PY.lang && PY.lang()) || 'en';

  /* ---------- strings (EN/EL) ---------- */
  const S = {
    en: {
      legend: 'Legend', legend_t: 'What the dots mean',
      o_done: 'Built', o_done_d: 'Works on the synthetic demo data.',
      o_needs: 'Needs real data', o_needs_d: 'The logic exists; it has not run on real football data.',
      o_watch: 'Scripted', o_watch_d: 'Canned answers, not a live model.',
      o_wait: 'Untested', o_wait_d: 'Status not declared yet.',
      legend_boxes: 'Section boxes: drag a header to float the box over every page, pin to keep it, fold to shrink it. Arrow keys nudge a focused pinned box by 10 px. Esc closes this panel.',
      legend_live: 'The number beside Agents counts approvals waiting for a person.',
      fb_fold: 'Fold', fb_unfold: 'Unfold', fb_pin: 'Pin as a floating panel', fb_unpin: 'Unpin', fb_drag: 'Drag to float. Enter folds. Arrow keys move a pinned box.',
      fb_reset: 'Reset floating boxes', live_aria: '{n} approvals waiting', close: 'Close'
    },
    el: {
      legend: 'Υπόμνημα', legend_t: 'Τι σημαίνουν οι κουκκίδες',
      o_done: 'Έτοιμο', o_done_d: 'Δουλεύει στα συνθετικά δεδομένα επίδειξης.',
      o_needs: 'Χρειάζεται πραγματικά δεδομένα', o_needs_d: 'Η λογική υπάρχει· δεν έχει τρέξει σε πραγματικά δεδομένα ποδοσφαίρου.',
      o_watch: 'Σεναριακό', o_watch_d: 'Έτοιμες απαντήσεις, όχι ζωντανό μοντέλο.',
      o_wait: 'Αδοκίμαστο', o_wait_d: 'Η κατάσταση δεν έχει δηλωθεί ακόμη.',
      legend_boxes: 'Κουτιά ενοτήτων: σύρετε μια κεφαλίδα για να επιπλεύσει το κουτί πάνω από κάθε σελίδα, καρφιτσώστε το για να μείνει, συμπτύξτε το για να μικρύνει. Τα βέλη μετακινούν ένα καρφιτσωμένο κουτί κατά 10 px. Το Esc κλείνει αυτό το πάνελ.',
      legend_live: 'Ο αριθμός δίπλα στο Agents μετρά εγκρίσεις που περιμένουν άνθρωπο.',
      fb_fold: 'Σύμπτυξη', fb_unfold: 'Ανάπτυξη', fb_pin: 'Καρφίτσωμα ως πλωτό πάνελ', fb_unpin: 'Ξεκαρφίτσωμα', fb_drag: 'Σύρετε για να επιπλεύσει. Το Enter συμπτύσσει. Τα βέλη μετακινούν ένα καρφιτσωμένο κουτί.',
      fb_reset: 'Επαναφορά πλωτών κουτιών', live_aria: '{n} εγκρίσεις σε αναμονή', close: 'Κλείσιμο'
    }
  };
  const s = (k) => (S[lang()] && S[lang()][k]) ?? S.en[k] ?? k;

  /* ---------- menu content: one question per section, one hint per entry ---------- */
  const QUESTIONS = {
    Start: ['Where do I begin?', 'Από πού να ξεκινήσω;'], Recruit: ['Who should we look at?', 'Ποιον να κοιτάξουμε;'],
    Decide: ['What can we afford and risk?', 'Τι αντέχουμε και τι ρισκάρουμε;'], Data: ['Where does the evidence come from?', 'Από πού προέρχονται τα στοιχεία;'],
    Agents: ['What is working for us?', 'Τι δουλεύει για εμάς;'], Prove: ['Can we check what we claimed?', 'Μπορούμε να ελέγξουμε όσα ισχυριστήκαμε;'],
    Other: ['What else is here?', 'Τι άλλο υπάρχει;']
  };
  const HINTS = {
    home: ['Your workspace at a glance', 'Ο χώρος εργασίας με μια ματιά'], brief: ['Lock what the role needs', 'Κλειδώστε τι χρειάζεται η θέση'],
    scouting: ['Score before seeing the model', 'Βαθμολογία πριν δείτε το μοντέλο'], forecast: ['Minutes and fee ranges', 'Λεπτά συμμετοχής και τιμήματα'],
    decisions: ['Move players, log the why', 'Μετακινήστε παίκτες, γράψτε το γιατί'], vortex: ['Every record by funnel stage', 'Κάθε εγγραφή ανά στάδιο χοάνης'],
    sources: ['Licences and export rights', 'Άδειες και δικαιώματα εξαγωγής'], ledger: ['Frozen forecasts, scored later', 'Παγωμένες προβλέψεις, βαθμολογία αργότερα'],
    chat: ['Scripted keyword helper', 'Σεναριακός βοηθός λέξεων-κλειδιών'], roleprofiles: ['Describe the position first', 'Περιγράψτε πρώτα τη θέση'],
    opposition: ['Prepare for the opponents', 'Προετοιμασία για τους αντιπάλους'], coachevidence: ['Coaches side by side, on evidence', 'Προπονητές δίπλα-δίπλα, με στοιχεία'],
    alerts: ['What changed and needs a look', 'Τι άλλαξε και θέλει προσοχή'], pitch: ['Layers over the pitch, per player', 'Στρώματα πάνω στον αγωνιστικό χώρο'],
    succession: ['Who can replace whom', 'Ποιος μπορεί να αντικαταστήσει ποιον'], availability: ['Player status, who set it, when', 'Κατάσταση παικτών, ποιος και πότε'],
    atlas: ['Real data sources and licences', 'Πραγματικές πηγές και άδειες'], feeds: ['Data feeds and their status', 'Τροφοδοσίες δεδομένων και κατάσταση'],
    bigpicture: ['Real counts flowing through the loop', 'Πραγματικοί αριθμοί μέσα στον κύκλο'], decisionroom: ['Seven seats review one decision', 'Επτά θέσεις εξετάζουν μία απόφαση'],
    agents: ['Work waiting for a human approval', 'Εργασίες που περιμένουν έγκριση']
  };
  function hint(k, blurb) {
    const i = lang() === 'el' ? 1 : 0;
    if (HINTS[k]) return HINTS[k][i];
    const b = blurb && blurb[lang()]; if (b) { const f = b.split(/[.:·]/)[0].trim(); return f.length > 42 ? f.slice(0, 41) + '…' : f; }
    return i ? 'Εργαλείο πλατφόρμας' : 'Platform tool';
  }
  const question = (g) => (QUESTIONS[g] || QUESTIONS.Other)[lang() === 'el' ? 1 : 0];

  /* ---------- icons: small inline SVGs, one per tool key; unknown keys get a dot ---------- */
  const P = {
    home: '<path d="M3 10l7-6 7 6M5 9v7h3.5v-4h3v4H15V9"/>',
    brief: '<path d="M6 3h8a2 2 0 012 2v10a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2zM7 8h6M7 11h6M7 14h3"/>',
    scouting: '<circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5L17 17"/>',
    forecast: '<path d="M3 16h14M4 13l4-4 3 3 5-6M12 6h4v4"/>',
    decisions: '<path d="M3 4h14l-5 6v6l-4-2v-4z"/>',
    vortex: '<circle cx="10" cy="10" r="7" stroke-dasharray="3 3"/><circle cx="10" cy="10" r="3.5"/><circle cx="10" cy="10" r=".9" fill="currentColor"/>',
    sources: '<ellipse cx="10" cy="5" rx="6" ry="2.5"/><path d="M4 5v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V5M4 10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5"/>',
    ledger: '<path d="M10 2.5l6 2.2v4.8c0 3.7-2.6 6.4-6 8-3.4-1.6-6-4.3-6-8V4.7zM7 10l2.2 2.2L13 8.4"/>',
    chat: '<path d="M3 4.5h14v9H9.5L6 16.5v-3H3z"/>',
    roleprofiles: '<circle cx="10" cy="7" r="3"/><path d="M4 17c0-3.2 2.7-5 6-5s6 1.8 6 5"/>',
    opposition: '<path d="M5 3v14M5 4h10l-2.2 3L15 10H5"/>',
    coachevidence: '<rect x="5" y="4" width="10" height="13" rx="2"/><path d="M8 4V3h4v1M8 9h4M8 12h4"/>',
    alerts: '<path d="M10 3a4 4 0 00-4 4v3l-2 3h12l-2-3V7a4 4 0 00-4-4zM8.4 16a1.7 1.7 0 003.2 0"/>',
    pitch: '<rect x="2.5" y="5" width="15" height="10" rx="1.5"/><path d="M10 5v10"/><circle cx="10" cy="10" r="2"/>',
    succession: '<path d="M3.5 16.5h4v-4h4v-4h5v-4"/>',
    availability: '<rect x="3" y="5" width="14" height="12" rx="2"/><path d="M3 9h14M7 3v3M13 3v3M7.5 13l2 2 3.5-3.5"/>',
    atlas: '<circle cx="10" cy="10" r="7"/><ellipse cx="10" cy="10" rx="3" ry="7"/><path d="M3 10h14"/>',
    feeds: '<path d="M4 4a12 12 0 0112 12M4 9a7 7 0 017 7"/><circle cx="5" cy="15" r="1.3" fill="currentColor"/>',
    bigpicture: '<circle cx="10" cy="10" r="3"/><path d="M3 10h4M13 10h4M10 3v4M10 13v4"/>',
    decisionroom: '<path d="M10 3v14M5 17h10M4 6h12M4 6l-2 5h4zM16 6l-2 5h4z"/>',
    agents: '<rect x="4" y="7" width="12" height="9" rx="3"/><path d="M10 7V4.5"/><circle cx="10" cy="3.6" r="1"/><circle cx="7.8" cy="11.3" r=".9" fill="currentColor"/><circle cx="12.2" cy="11.3" r=".9" fill="currentColor"/>'
  };
  const icon = (k) => `<span class="ic" aria-hidden="true"><svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${P[k] || '<circle cx="10" cy="10" r="3.2" fill="currentColor" stroke="none"/>'}</svg></span>`;

  /* ---------- menu motion: marker, stagger, cursor light, touch, live badge ---------- */
  const M = { y: null, opened: false, wired: false, route: null };
  function marker() {
    const nav = $('#navs'); if (!nav) return;
    nav.querySelector('.mk')?.remove();
    const on = nav.querySelector('.nav.on:not(.hide)'); if (!on) { M.y = null; return; }
    const mk = document.createElement('i'); mk.className = 'mk'; mk.setAttribute('aria-hidden', 'true'); nav.prepend(mk);
    const place = () => { const n = nav.getBoundingClientRect(), r = on.getBoundingClientRect(); return [r.top - n.top + nav.scrollTop, r.height]; };
    mk.style.setProperty('--mc', getComputedStyle(on).getPropertyValue('--gc') || '#34D3B5');
    const [y, h] = place(); mk.style.height = h + 'px';
    if (M.y == null || reduced()) mk.style.transform = `translateY(${y}px)`;
    else { mk.style.transition = 'none'; mk.style.transform = `translateY(${M.y}px)`; void mk.offsetWidth; mk.style.transition = ''; mk.style.transform = `translateY(${y}px)`; }
    M.y = y;
    const settle = () => { if (!mk.isConnected || !on.isConnected) return; const [y2, h2] = place(); if (Math.abs(y2 - M.y) > 1 || Math.abs(h2 - parseFloat(mk.style.height)) > 1) { mk.style.height = h2 + 'px'; mk.style.transform = `translateY(${y2}px)`; M.y = y2; } };
    M.settle = settle; requestAnimationFrame(settle); setTimeout(settle, 320); setTimeout(settle, 1400);
  }
  function wireMenu() {
    if (M.wired) return; M.wired = true;
    document.addEventListener('pointermove', (e) => { const a = e.target.closest && e.target.closest('.nav'); if (a) a.style.setProperty('--mx', (e.clientX - a.getBoundingClientRect().left) + 'px'); }, { passive: true });
    let hot = null, off = 0;
    const light = (a) => { if (a === hot) return; hot && hot.classList.remove('hot'); hot = a; a && a.classList.add('hot'); };
    const under = (e) => { const t = e.touches && e.touches[0]; if (!t || !e.target.closest || !e.target.closest('.navs')) return; clearTimeout(off); const el = document.elementFromPoint(t.clientX, t.clientY); light(el && el.closest ? el.closest('.navs .nav') : null); };
    document.addEventListener('touchstart', under, { passive: true }); document.addEventListener('touchmove', under, { passive: true });
    const go = () => { clearTimeout(off); off = setTimeout(() => light(null), 380); };
    document.addEventListener('touchend', go, { passive: true }); document.addEventListener('touchcancel', go, { passive: true });
    // tilt + light on cards (mouse only, never with reduced motion)
    let raf = 0, cur = null;
    const clear = () => { if (cur) { cur.classList.remove('lit'); if (cur.hasAttribute('data-tilt')) { cur.style.transform = ''; const c = cur; setTimeout(() => { if (!c.classList.contains('lit')) c.removeAttribute('data-tilt'); }, 180); } cur = null; } };
    document.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || reduced()) { clear(); return; }
      const c = e.target.closest && e.target.closest('.card');
      if (c !== cur) clear();
      if (!c) return;
      cur = c; const x = e.clientX, y = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; if (!cur || !cur.isConnected) return; const r = cur.getBoundingClientRect(); if (!r.width) return;
        const px = (x - r.left) / r.width, py = (y - r.top) / r.height;
        cur.style.setProperty('--lx', (x - r.left) + 'px'); cur.style.setProperty('--ly', (y - r.top) + 'px'); cur.classList.add('lit');
        if (r.width <= 560 && r.height <= 300 && !cur.querySelector('input:focus,select:focus,textarea:focus')) { cur.setAttribute('data-tilt', ''); cur.style.transform = `perspective(900px) rotateX(${((0.5 - py) * 5).toFixed(2)}deg) rotateY(${((px - 0.5) * 6).toFixed(2)}deg)`; } });
    }, { passive: true });
    document.addEventListener('pointerleave', clear, true);
    document.documentElement.addEventListener('mouseleave', clear);
  }
  function menu() {
    const nav = $('#navs'); if (!nav) return;
    nav.classList.add('mm');
    nav.querySelectorAll('.nav').forEach((a, i) => a.style.setProperty('--i', i % 25));
    nav.querySelectorAll('.gh').forEach((a, i) => a.style.setProperty('--i', i * 3));
    if (!M.opened) { M.opened = true; if (!reduced()) { nav.classList.add('mm-open'); setTimeout(() => nav.classList.remove('mm-open'), 1500); } }
    marker(); wireMenu(); wireDrawer();
  }
  /* the Menu: a glass overlay of section boxes; opens from the top bar, closes on Esc, outside click or after a choice */
  function isOpen() { const m = $('#pymenu'); return !!m && !m.hidden; }
  function openMenu() {
    const m = $('#pymenu'), b = $('#menubtn'); if (!m || !m.hidden) return;
    m.hidden = false; b && b.setAttribute('aria-expanded', 'true'); document.documentElement.classList.add('py-menu');
    const nav = $('#navs'); if (nav && !reduced()) { nav.classList.remove('mm-open'); void nav.offsetWidth; nav.classList.add('mm-open'); setTimeout(() => nav.classList.remove('mm-open'), 1500); }
    const on = m.querySelector('.nav.on'); on && on.scrollIntoView({ block: 'nearest' });
    const f = on || m.querySelector('a[href]'); if (f) { try { f.focus({ preventScroll: true }); } catch { /* */ } }
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !isOpen()) return;
    const m = $('#pymenu'); const L = [...m.querySelectorAll('a[href],button,input')].filter((x) => !x.disabled && x.getClientRects().length);
    if (!L.length) return; const a = L[0], z = L[L.length - 1];
    if (!m.contains(document.activeElement)) { e.preventDefault(); a.focus(); }
    else if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  });
  function closeMenu() {
    const m = $('#pymenu'), b = $('#menubtn'); document.documentElement.classList.remove('py-menu'); if (!m || m.hidden) { b && b.setAttribute('aria-expanded', 'false'); return; }
    m.hidden = true; b && b.setAttribute('aria-expanded', 'false'); document.documentElement.classList.remove('py-menu');
  }
  let drawerWired = false;
  function wireDrawer() {
    if (drawerWired) return; drawerWired = true;
    document.addEventListener('click', (e) => {
      const t = e.target; if (!t.closest) return;
      if (t.closest('#menubtn')) { isOpen() ? closeMenu() : openMenu(); return; }
      if (t.closest('#pymenubg')) { closeMenu(); return; }
      if (t.closest('#pymenu a.nav')) closeMenu();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) { closeMenu(); const b = $('#menubtn'); b && b.focus(); } });
    addEventListener('hashchange', closeMenu);
  }

  /* live badge on the agents entry */
  const live = { pending: null, timer: 0, at: 0 };
  function paintBadge(grew) {
    const a = $('#navs a[data-k="agents"]'); if (!a) return;
    let b = a.querySelector('.live');
    if (!live.pending) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'live'; a.appendChild(b); }
    b.textContent = live.pending > 99 ? '99+' : String(live.pending); b.setAttribute('aria-label', s('live_aria').replace('{n}', live.pending));
    if (grew && !reduced()) { b.classList.remove('fl'); void b.offsetWidth; b.classList.add('fl'); }
  }
  async function poll() {
    if (document.hidden || !$('#navs a[data-k="agents"]')) return;   // no agents page registered: do not ask the server
    live.at = Date.now();
    try {
      const r = await fetch('/api/agents/summary', { cache: 'no-store', headers: { 'x-pythia-user': (window.PY && PY.me && PY.me()) || 'u_sd' } });
      if (!r.ok) { live.pending = null; paintBadge(false); return; }
      const j = await r.json(), n = Number(j && j.pending); if (!isFinite(n)) return;
      const grew = live.pending != null && n > live.pending; live.pending = n; paintBadge(grew);
    } catch { /* no server or no endpoint: the menu simply shows no count */ }
  }
  function liveStart() {
    paintBadge(false); if (live.pending == null) poll();
    if (live.timer) return;
    live.timer = setInterval(poll, 45000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - live.at > 15000) poll(); });
  }

  /* ---------- state orbs ---------- */
  const ORB = { built: 'done', data: 'needs', script: 'watch', unknown: 'wait' };
  const orbOf = (blurbs, k) => ORB[(blurbs[k] && blurbs[k].s) || 'unknown'] || 'wait';
  const orb = (o) => `<span class="orb o-${o}" role="img" aria-label="${esc(s('o_' + o))}" title="${esc(s('o_' + o))}"></span>`;

  /* ---------- floating section boxes ---------- */
  const KEY = 'pythia_float_v1';
  let st = (() => { try { const j = JSON.parse(ls.get(KEY) || '{}'); return { pins: j.pins && typeof j.pins === 'object' ? j.pins : {}, fold: j.fold && typeof j.fold === 'object' ? j.fold : {} }; } catch { return { pins: {}, fold: {} }; } })();
  const save = () => ls.set(KEY, JSON.stringify(st));
  const ctx = () => (typeof PYM.ctx === 'function' ? PYM.ctx() : null);
  function layer() { let l = $('#pyfloat'); if (!l) { l = document.createElement('div'); l.id = 'pyfloat'; document.body.appendChild(l); } return l; }
  const chev = '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const pinSvg = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9.5 1.8l4.7 4.7-1.6.6-2.3 2.3.3 3-1 1-2.9-2.9-3.9 3.9-.7-.7 3.9-3.9L3.1 6.9l1-1 3 .3 2.3-2.3z" fill="currentColor"/></svg>';
  function boxHtml(c, g, i) {
    const items = (c.groups.find(x => x[0] === g) || [g, []])[1].filter(n => n[0] !== 'home'), pinned = !!st.pins[g], folded = !!st.fold[g], gl = c.glabel(g), q = question(g);
    const list = items.map(([k, l]) => { const b = c.blurbs[k], tip = b ? b[lang()] : ''; return `<li><a href="#/${esc(k)}" title="${esc(tip || '')}">${orb(orbOf(c.blurbs, k))}<span class="fb-n"><b>${esc(c.label(k, l))}</b><small>${esc(hint(k, b))}</small></span></a></li>`; }).join('');
    return `<section class="fbox gc-${esc(c.gcol[g] || 'blue')}${pinned ? ' pinned' : ''}${folded ? ' c' : ''}" data-g="${esc(g)}" style="--i:${i}"><header class="fb-h" tabindex="0" role="group" aria-label="${esc(gl + ': ' + q)}" title="${esc(s('fb_drag'))}"><span class="fb-dot"></span><div class="fb-t"><b>${esc(gl)}</b><small>${esc(q)}</small></div><button class="fb-b fb-fold" type="button" aria-expanded="${!folded}" aria-label="${esc(s(folded ? 'fb_unfold' : 'fb_fold'))}" title="${esc(s(folded ? 'fb_unfold' : 'fb_fold'))}">${chev}</button><button class="fb-b fb-pin" type="button" aria-pressed="${pinned}" aria-label="${esc(s(pinned ? 'fb_unpin' : 'fb_pin'))}" title="${esc(s(pinned ? 'fb_unpin' : 'fb_pin'))}">${pinSvg}</button></header><ul class="fb-l">${list}</ul></section>`;
  }
  const slot = () => {
    const x0 = 16, w = 198, cols = Math.max(1, Math.floor((innerWidth - x0 - 8) / w));
    const used = Object.values(st.pins);
    for (let r = 0; r < 6; r++) for (let c = 0; c < cols; c++) { const x = x0 + c * w, y = innerHeight - 50 - r * 46; if (!used.some(p => Math.abs(p.x - x) < 24 && Math.abs(p.y - y) < 20)) return { x, y }; }
    return { x: x0, y: innerHeight - 50 };
  };
  function place(el) {
    const p = st.pins[el.dataset.g]; if (!p) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(4, Math.min(innerWidth - w - 4, p.x)) + 'px'; el.style.top = Math.max(4, Math.min(innerHeight - h - 4, p.y)) + 'px';
  }
  function renderBoxes() {
    const c = ctx(); if (!c) return;
    const names = c.groups.map(x => x[0]);
    Object.keys(st.pins).forEach(g => { if (!names.includes(g)) delete st.pins[g]; });
    const home = $('#pyboxes');
    if (home) home.innerHTML = names.filter(g => !st.pins[g] && c.groups.find(x => x[0] === g)[1].some(n => n[0] !== 'home')).map((g, i) => boxHtml(c, g, i)).join('');
    const l = layer(); l.innerHTML = names.filter(g => st.pins[g]).map((g, i) => boxHtml(c, g, i)).join('');
    l.querySelectorAll('.fbox').forEach(place);
    document.body.classList.toggle('py-pinned', !!l.children.length);
  }
  function togglePin(g, focus) {
    if (st.pins[g]) { delete st.pins[g]; } else { st.pins[g] = slot(); st.fold[g] = true; }
    save(); renderBoxes();
    if (focus) { const e = $(`.fbox[data-g="${CSS.escape(g)}"] .fb-pin`); e && e.focus(); }
  }
  function wireBoxes() {
    let drag = null;
    document.addEventListener('click', (e) => {
      const f = e.target.closest && e.target.closest('.fb-fold'), p = e.target.closest && e.target.closest('.fb-pin');
      if (f) { const box = f.closest('.fbox'), g = box.dataset.g, c = !box.classList.contains('c'); box.classList.toggle('c', c); st.fold[g] = c; f.setAttribute('aria-expanded', String(!c)); f.setAttribute('aria-label', s(c ? 'fb_unfold' : 'fb_fold')); f.title = s(c ? 'fb_unfold' : 'fb_fold'); save(); if (st.pins[g]) place(box); }
      else if (p) togglePin(p.closest('.fbox').dataset.g, true);
    });
    document.addEventListener('pointerdown', (e) => {
      const h = e.target.closest && e.target.closest('.fb-h'); if (!h || e.target.closest('.fb-b') || (e.button && e.button !== 0)) return;
      const box = h.closest('.fbox'), r = box.getBoundingClientRect();
      drag = { g: box.dataset.g, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, on: false };
    });
    document.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!drag.on) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return; drag.on = true;
        if (!st.pins[drag.g]) { st.pins[drag.g] = { x: e.clientX - drag.ox, y: e.clientY - drag.oy }; save(); renderBoxes(); } }
      const el = $(`#pyfloat .fbox[data-g="${CSS.escape(drag.g)}"]`); if (!el) return;
      el.classList.add('drag'); st.pins[drag.g].x = e.clientX - drag.ox; st.pins[drag.g].y = e.clientY - drag.oy; place(el);
    });
    const end = () => { if (drag && drag.on) { const el = $(`#pyfloat .fbox[data-g="${CSS.escape(drag.g)}"]`); if (el) { el.classList.remove('drag'); const p = st.pins[drag.g]; p.x = parseFloat(el.style.left); p.y = parseFloat(el.style.top); } save(); } drag = null; };
    document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
    document.addEventListener('keydown', (e) => {
      const h = e.target.classList && e.target.classList.contains('fb-h') ? e.target : null; if (!h) return;
      const box = h.closest('.fbox'), g = box.dataset.g;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); box.querySelector('.fb-fold').click(); return; }
      const d = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
      if (d && st.pins[g]) { e.preventDefault(); const p = st.pins[g]; p.x = parseFloat(box.style.left) + d[0]; p.y = parseFloat(box.style.top) + d[1]; place(box); p.x = parseFloat(box.style.left); p.y = parseFloat(box.style.top); save(); }
    });
    let t = 0; addEventListener('resize', () => { cancelAnimationFrame(t); t = requestAnimationFrame(() => { layer().querySelectorAll('.fbox').forEach(place); closeLegend(); }); });
  }
  function resetFloat() { st = { pins: {}, fold: {} }; ls.del(KEY); renderBoxes(); }

  /* ---------- legend popover ---------- */
  let legendBtn = null;
  function closeLegend(focus) { const p = $('#pylegend'); if (!p) return; p.remove(); if (legendBtn) { legendBtn.setAttribute('aria-expanded', 'false'); focus && legendBtn.focus(); } }
  function openLegend(btn) {
    legendBtn = btn; btn.setAttribute('aria-expanded', 'true');
    const p = document.createElement('div'); p.id = 'pylegend'; p.className = 'legendpop glass'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', s('legend_t'));
    p.innerHTML = `<h3>${esc(s('legend_t'))}</h3><ul>${['done', 'needs', 'watch', 'wait'].map(o => `<li>${orb(o)}<span><b>${esc(s('o_' + o))}</b><small>${esc(s('o_' + o + '_d'))}</small></span></li>`).join('')}</ul><p>${esc(s('legend_boxes'))}</p><p>${esc(s('legend_live'))}</p>`;
    document.body.appendChild(p);
    const r = btn.getBoundingClientRect(); p.style.top = (r.bottom + 8) + 'px'; p.style.right = Math.max(8, innerWidth - r.right) + 'px';
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('#legendbtn');
    if (b) { $('#pylegend') ? closeLegend() : openLegend(b); return; }
    if ($('#pylegend') && !e.target.closest('#pylegend')) closeLegend();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#pylegend')) { e.stopPropagation(); closeLegend(true); } }, true);

  /* ---------- per-render hook ---------- */
  function after(route) {
    closeLegend();
    const page = $('#page');
    if (page && M.route !== route) { if (!reduced()) { page.classList.add('py-enter'); [...page.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, 9))); setTimeout(() => page.classList.remove('py-enter'), 1400); } }
    M.route = route;
    menu(); renderBoxes(); liveStart();
    if (!window.PYM._boxes) { window.PYM._boxes = true; wireBoxes(); }
  }

  window.PYM = { openMenu, closeMenu, isOpen, icon, hint, question, orbOf, after, resetFloat, settle() { M.settle && requestAnimationFrame(M.settle); }, ctx: null, s };
})();
