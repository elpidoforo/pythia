/* Pythia laptop layer (behaviour). Dependency-free, loaded after the other shell scripts.
   1. Vertical navigation: a page change starts at the top and puts focus on the page heading; a re-render of the SAME page (Save, Lock, Refresh)
      keeps the scroll position instead of jumping to the top; the main area is focusable so PageUp, PageDown, Home and End work at once.
   2. A back-to-top button that appears after 600 px.
   3. Tables: wrapped in a horizontal scroll box (long ones get a sticky header), numeric columns right-aligned.
   It never changes data and never touches a page's own hash handling. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const isEl = () => document.documentElement.lang === 'el';
  const pathKey = () => { const h = location.hash.replace(/^#\/?/, ''); const i = h.indexOf('?'); return (i < 0 ? h : h.slice(0, i)) || 'home'; };

  let curMain = null, lastTop = 0, lastPath = null, restoringUntil = 0, userScrolled = false, timer = 0, busy = false, topBtn = null;
  const NUM = /^[\s−+\-–€$£]*\d[\d\s.,'’]*\s?(%|€|min|d|days|m|km|yrs|y|x)?\s*$/i;

  function ensureButton() {
    if (topBtn && document.body.contains(topBtn)) return topBtn;
    topBtn = document.createElement('button'); topBtn.id = 'lt-top'; topBtn.type = 'button';
    topBtn.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    topBtn.onclick = () => {
      const m = $('#main'); if (!m) return;
      m.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
      const h = $('#page h1'); if (h) { h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch { /* old browser */ } }
    };
    document.body.appendChild(topBtn); return topBtn;
  }
  function labelButton() { const b = ensureButton(); const l = isEl() ? 'Επιστροφή στην κορυφή' : 'Back to top'; if (b.getAttribute('aria-label') !== l) { b.setAttribute('aria-label', l); b.title = l; } }
  function updateButton() { const m = $('#main'); ensureButton().classList.toggle('on', !!m && m.scrollTop > 600); }

  function focusHeading(m) {
    const a = document.activeElement; if (a && a !== document.body && document.body.contains(a)) return; // never steal focus from a control, the guide or a search box
    const h = m.querySelector('#page > .top h1') || m.querySelector('#page h1'); if (!h) return;
    h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch { /* old browser */ }
  }
  function restore(m, target) {
    // Apply a few times because the page may fill in after the first paint. Never push the page up, never fight a person who is scrolling.
    const apply = () => { if (userScrolled || m !== curMain) return; if (m.scrollTop < target) m.scrollTop = target; };
    apply(); requestAnimationFrame(apply); setTimeout(apply, 250); setTimeout(apply, 700);
  }
  function onNewMain(m) {
    curMain = m; userScrolled = false; restoringUntil = performance.now() + 1500;
    m.setAttribute('tabindex', '-1');
    m.addEventListener('scroll', () => { if (!(performance.now() < restoringUntil && m.scrollTop < lastTop)) lastTop = m.scrollTop; updateButton(); }, { passive: true }); // while a restore is settling, a clamped smaller value never replaces the remembered place
    const p = pathKey();
    if (p === lastPath && lastTop > 0) restore(m, lastTop);       // same page drawn again: keep the place
    else { lastTop = 0; lastPath = p; m.scrollTop = 0; focusHeading(m); } // another page: start at the top
    updateButton();
  }

  function tdText(c) { return (c.textContent || '').replace(/\s+/g, ' ').trim(); }
  function alignNumbers(t) {
    if (t.querySelector('[colspan],[rowspan]')) return;
    const rows = [...t.tBodies].flatMap(b => [...b.rows]).slice(0, 40); if (!rows.length) return;
    const heads = t.tHead && t.tHead.rows[0] ? [...t.tHead.rows[0].cells] : [];
    const cols = Math.max(...rows.map(r => r.cells.length));
    for (let i = 0; i < cols; i++) {
      let seen = 0, ok = true;
      for (const r of rows) {
        const c = r.cells[i]; if (!c) continue;
        if (c.querySelector('input,select,button,textarea,a')) { ok = false; break; }
        const s = tdText(c); if (!s || /^[—–-]$|^unknown$|^n\/a$/i.test(s)) continue;
        if (s.length > 16 || !NUM.test(s)) { ok = false; break; } seen++;
      }
      if (ok && seen >= 1) { rows.forEach(r => r.cells[i] && r.cells[i].classList.add('num')); if (heads[i]) heads[i].classList.add('num'); }
    }
  }
  function wrapTable(t) {
    if (t.dataset.lt) return; t.dataset.lt = '1';
    if (t.closest('.dp-sheet')) return;
    const par = t.parentElement; if (!par) return;
    if (!par.classList.contains('lt-wrap')) {
      const cs = getComputedStyle(par);
      if (!/(auto|scroll)/.test(cs.overflowX)) {
        const w = document.createElement('div'); w.className = 'lt-wrap'; par.insertBefore(w, t); w.appendChild(t);
        if ([...t.tBodies].reduce((n, b) => n + b.rows.length, 0) > 24) w.classList.add('lt-tall');
      }
    }
    try { alignNumbers(t); } catch { /* a table we cannot read stays as it is */ }
  }
  function tables() { document.querySelectorAll('#page table:not([data-lt])').forEach(wrapTable); }

  function tick() {
    timer = 0; busy = true;
    try { labelButton(); tables(); updateButton(); } finally { busy = false; }
  }
  function schedule() { if (!timer) timer = setTimeout(tick, 70); }

  function start() {
    const app = $('#app'); if (!app) return;
    ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(ev => document.addEventListener(ev, () => { userScrolled = true; }, { passive: true, capture: true }));
    new MutationObserver(() => {
      const m = $('#main'); if (m && m !== curMain) onNewMain(m);   // synchronous, before the browser paints the new page
      if (!busy) schedule();
    }).observe(app, { childList: true, subtree: true });
    const m = $('#main'); if (m) onNewMain(m);
    lastPath = pathKey(); schedule();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.PYLT = { tick, top: () => { const m = $('#main'); if (m) m.scrollTop = 0; } };
})();
