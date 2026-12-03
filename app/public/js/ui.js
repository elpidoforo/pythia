/* Pythia UI layer: friendlier controls, added on top of the native ones. Dependency-free.
   The visual language follows the Nemesis pickers (pill bar with a glowing active chip, glass trigger, glass popover with search).
   Rules:
   - The real <select>/<input> stays in the page, hidden, as the single source of truth. Choosing or stepping sets its value and fires input + change,
     so every page script, form reader and test keeps working. Programmatic writes (el.value = x) are picked up too.
   - Nothing here ever fills a value. Blank stays blank (unknown stays unknown); a number field only gets a value when the person acts on it.
   - Opt out with data-ui="off". Controls inside the guide, the welcome pop-up, the Explain bar and the top search box are left alone. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const SKIP = '#pyg,#welcome,[data-ui="off"],.pyx,.searchbox,.pk-pop';
  const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } } };
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const lang = () => (window.PY && PY.lang && PY.lang()) || ls.get('pythia_lang') || 'en';
  const S = {
    en: { inc: 'Increase', dec: 'Decrease', clear: 'Clear (unknown)', search: 'Search…', none: 'No match', unknown: 'unknown' },
    el: { inc: 'Αύξηση', dec: 'Μείωση', clear: 'Εκκαθάριση (άγνωστο)', search: 'Αναζήτηση…', none: 'Κανένα αποτέλεσμα', unknown: 'άγνωστο' }
  };
  const tr = (k) => (S[lang()] || S.en)[k];
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const fire = (el, types) => types.forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
  const clean = (t) => String(t == null ? '' : t).replace(/^[\s—–]+|[\s—–]+$/g, '').replace(/\s+/g, ' ').trim();
  const chevron = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'pk-chev'); s.setAttribute('viewBox', '0 0 12 8'); s.setAttribute('width', '12'); s.setAttribute('height', '8'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M1 1.5 6 6.5 11 1.5'); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '1.8'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); s.appendChild(p); return s; };
  const checkIcon = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 12 10'); s.setAttribute('width', '12'); s.setAttribute('height', '10'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M1 5.2 4.4 8.5 11 1.5'); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '1.9'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); s.appendChild(p); return s; };

  /* The accessible name of a control: its own aria-label, else the text of its label without the controls inside it. */
  function nameOf(el) {
    const a = el.getAttribute('aria-label'); if (a) return a;
    let lab = el.closest('label');
    if (!lab && el.id) { try { lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); } catch { lab = null; } }
    if (lab) { const c = lab.cloneNode(true); c.querySelectorAll('.ui-w,select,input,textarea,option').forEach((n) => n.remove()); const t = c.textContent.replace(/\s+/g, ' ').trim(); if (t) return t; }
    return el.title || el.getAttribute('placeholder') || '';
  }

  /* Hide the native control but keep it in the document and in the form. */
  function hideNative(el, widget, focusTarget) {
    el.classList.add('ui-native'); el.tabIndex = -1; el.setAttribute('aria-hidden', 'true');
    const lab = el.closest('label'); if (lab) lab.classList.add('ui-lab');
    el.focus = function (o) { const t = focusTarget(); if (t) t.focus(o); };
  }
  /* Programmatic writes to value / selectedIndex / valueAsNumber must repaint the widget. */
  function patch(el, proto, names, after) {
    names.forEach((n) => {
      const d = Object.getOwnPropertyDescriptor(proto, n); if (!d || !d.set) return;
      Object.defineProperty(el, n, { configurable: true, enumerable: d.enumerable, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); after(); } });
    });
  }
  function watch(el, init, fn) { try { const mo = new MutationObserver(fn); mo.observe(el, init); } catch { /* */ } }
  function plant(el, w) { const stale = el.nextElementSibling; if (stale && stale.classList && stale.classList.contains('ui-w')) stale.remove(); w.__for = el; el.after(w); }

  /* ---------- popover (one at a time) ---------- */
  let pop = null;
  function closePop(refocus) {
    if (!pop) return; const p = pop; pop = null;
    p.el.classList.remove('in'); p.anchor.setAttribute('aria-expanded', 'false'); p.anchor.classList.remove('open');
    document.removeEventListener('pointerdown', p.onDown, true); window.removeEventListener('resize', p.onClose); document.removeEventListener('scroll', p.onScroll, true);
    setTimeout(() => p.el.remove(), reduced() ? 0 : 150);
    if (refocus) { try { p.anchor.focus(); } catch { /* */ } }
  }
  function openPop(sel, anchor, q0) {
    closePop();
    const wrap = mk('div', 'pk-pop'); wrap.setAttribute('role', 'presentation');
    const sw = mk('div', 'pk-search'); const inp = mk('input'); inp.type = 'text'; inp.placeholder = tr('search'); inp.setAttribute('aria-label', tr('search')); inp.autocomplete = 'off'; inp.className = 'pk-q'; sw.appendChild(inp);
    const ul = mk('ul'); ul.setAttribute('role', 'listbox'); ul.id = 'pkl' + Math.random().toString(36).slice(2, 8); inp.setAttribute('aria-controls', ul.id);
    wrap.append(sw, ul); document.body.appendChild(wrap);
    const entries = []; // {t,i,off,grp}
    [...sel.children].forEach((c) => {
      if (c.tagName === 'OPTGROUP') { entries.push({ grp: true, t: c.label }); [...c.children].forEach((o) => entries.push({ i: o.index, t: clean(o.textContent) || '—', off: o.disabled || c.disabled })); }
      else if (c.tagName === 'OPTION') entries.push({ i: c.index, t: clean(c.textContent) || '—', off: c.disabled });
    });
    let query = '', act = -1, shown = [];
    const draw = () => {
      ul.textContent = ''; shown = [];
      const q = query.toLowerCase(); let pendingGrp = null;
      entries.forEach((e) => {
        if (e.grp) { pendingGrp = e; return; }
        if (q && !e.t.toLowerCase().includes(q)) return;
        if (pendingGrp) { const g = mk('li', 'grp', pendingGrp.t); g.setAttribute('role', 'presentation'); ul.appendChild(g); pendingGrp = null; }
        const li = mk('li'); li.setAttribute('role', 'option'); li.id = ul.id + '_' + shown.length; li.dataset.k = shown.length;
        const on = e.i === sel.selectedIndex; li.setAttribute('aria-selected', on ? 'true' : 'false'); if (on) li.classList.add('sel'); if (e.off) li.classList.add('off');
        li.append(mk('span', '', e.t), checkIcon()); ul.appendChild(li); shown.push({ e, li });
      });
      if (!shown.length) { const n = mk('li', 'none', tr('none')); n.setAttribute('role', 'presentation'); ul.appendChild(n); }
      const s = shown.findIndex((x) => x.e.i === sel.selectedIndex); setAct(!q && s >= 0 ? s : (shown.findIndex((x) => !x.e.off)), true);
    };
    const setAct = (k, scroll) => {
      shown.forEach((x) => x.li.classList.remove('act')); act = k;
      if (k >= 0 && shown[k]) { shown[k].li.classList.add('act'); inp.setAttribute('aria-activedescendant', shown[k].li.id); if (scroll) shown[k].li.scrollIntoView({ block: 'nearest' }); } else inp.removeAttribute('aria-activedescendant');
    };
    const move = (d) => { if (!shown.length) return; let k = act; for (let n = 0; n < shown.length; n++) { k = (k + d + shown.length) % shown.length; if (!shown[k].e.off) break; } setAct(k, true); };
    const choose = (k) => { const x = shown[k]; if (!x || x.e.off) return; closePop(true); if (sel.selectedIndex !== x.e.i) { sel.selectedIndex = x.e.i; fire(sel, ['input', 'change']); } };
    inp.addEventListener('input', () => { query = inp.value; draw(); });
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); move(1); } else if (ev.key === 'ArrowUp') { ev.preventDefault(); move(-1); }
      else if (ev.key === 'Home') { ev.preventDefault(); setAct(shown.findIndex((x) => !x.e.off), true); } else if (ev.key === 'End') { ev.preventDefault(); let k = shown.length - 1; while (k > 0 && shown[k].e.off) k--; setAct(k, true); }
      else if (ev.key === 'Enter') { ev.preventDefault(); choose(act); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePop(true); } else if (ev.key === 'Tab') closePop(false);
    });
    ul.addEventListener('mousemove', (ev) => { const li = ev.target.closest('li[data-k]'); if (li && +li.dataset.k !== act) setAct(+li.dataset.k, false); });
    ul.addEventListener('click', (ev) => { const li = ev.target.closest('li[data-k]'); if (li) choose(+li.dataset.k); });
    const place = () => {
      const r = anchor.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
      const w = Math.max(r.width, 240), left = Math.max(8, Math.min(r.left, vw - w - 8));
      const below = vh - r.bottom - 12, above = r.top - 12, up = below < 260 && above > below;
      wrap.style.left = left + 'px'; wrap.style.width = w + 'px'; wrap.classList.toggle('up', up);
      ul.style.maxHeight = Math.max(140, Math.min(320, (up ? above : below) - 64)) + 'px';
      if (up) { wrap.style.bottom = (vh - r.top + 6) + 'px'; wrap.style.top = 'auto'; } else { wrap.style.top = (r.bottom + 6) + 'px'; wrap.style.bottom = 'auto'; }
    };
    const onDown = (ev) => { if (wrap.contains(ev.target) || anchor.contains(ev.target)) return; closePop(false); };
    const onClose = () => closePop(false);
    const onScroll = (ev) => { if (wrap.contains(ev.target)) return; closePop(false); };
    pop = { el: wrap, anchor, onDown, onClose, onScroll };
    anchor.setAttribute('aria-expanded', 'true'); anchor.classList.add('open'); anchor.setAttribute('aria-controls', ul.id);
    document.addEventListener('pointerdown', onDown, true); window.addEventListener('resize', onClose); document.addEventListener('scroll', onScroll, true);
    if (q0) { query = q0; inp.value = q0; }
    draw(); place(); requestAnimationFrame(() => { wrap.classList.add('in'); inp.focus(); if (q0) inp.setSelectionRange(q0.length, q0.length); });
  }

  /* ---------- select: chips for a short list, popover for a long one ---------- */
  function upSelect(sel) {
    const st = (sel.__ui = { kind: 'select' });
    const w = mk('div', 'ui-w ui-sel'); plant(sel, w);
    let btn = null, seg = null;
    hideNative(sel, w, () => (seg ? seg.querySelector('button[tabindex="0"]') || seg.querySelector('button') : btn));
    const list = () => [...sel.options].map((o) => ({ t: clean(o.textContent), blank: o.value === '', off: o.disabled, grp: o.parentElement && o.parentElement.tagName === 'OPTGROUP' }));
    const choose = (i) => { if (sel.disabled || sel.selectedIndex === i || !sel.options[i] || sel.options[i].disabled) return; sel.selectedIndex = i; fire(sel, ['input', 'change']); };
    const paint = () => {
      const si = sel.selectedIndex;
      if (seg) {
        const bs = [...seg.children]; const focusable = bs.findIndex((b, i) => i === si && !b.disabled); const first = bs.findIndex((b) => !b.disabled);
        bs.forEach((b, i) => { const on = i === si; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.disabled = sel.disabled || !!(sel.options[i] && sel.options[i].disabled); b.tabIndex = i === (focusable >= 0 ? focusable : first) ? 0 : -1; });
      }
      if (btn) { const o = sel.options[si]; btn.firstChild.textContent = o ? (clean(o.textContent) || '—') : '—'; btn.disabled = sel.disabled; btn.classList.toggle('is-blank', !o || o.value === ''); }
    };
    const render = () => {
      closePop(false); w.textContent = ''; seg = btn = null;
      const L = list(); const name = nameOf(sel);
      const chips = real.dataset.ui !== "pop" && L.length >= 1 && L.length <= 6 && !L.some((o) => o.grp) && L.every((o) => o.t.length <= (o.blank ? 14 : 30));
      if (!L.length) { w.hidden = true; return; } w.hidden = false;
      if (chips) {
        seg = mk('div', 'pk-seg'); seg.setAttribute('role', 'radiogroup'); if (name) seg.setAttribute('aria-label', name);
        L.forEach((o, i) => { const b = mk('button', o.blank ? 'is-blank' : '', o.t || '—'); b.type = 'button'; b.setAttribute('role', 'radio'); b.addEventListener('click', () => choose(i)); seg.appendChild(b); });
        seg.addEventListener('keydown', (ev) => {
          const bs = [...seg.children].filter((b) => !b.disabled); const k = bs.indexOf(document.activeElement); if (k < 0) return;
          let n = -1; if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') n = (k + 1) % bs.length; else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') n = (k - 1 + bs.length) % bs.length; else if (ev.key === 'Home') n = 0; else if (ev.key === 'End') n = bs.length - 1;
          if (n < 0) return; ev.preventDefault(); const b = bs[n]; choose([...seg.children].indexOf(b)); b.focus();
        });
        w.appendChild(seg);
      } else {
        btn = mk('button', 'pk-btn'); btn.type = 'button'; btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false'); if (name) btn.setAttribute('aria-label', name);
        btn.append(mk('span', 'pk-txt'), chevron());
        btn.addEventListener('click', () => { if (pop && pop.anchor === btn) closePop(true); else if (!sel.disabled) openPop(sel, btn); });
        btn.addEventListener('keydown', (ev) => {
          if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); if (!sel.disabled) openPop(sel, btn); }
          else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key !== ' ') { ev.preventDefault(); if (!sel.disabled) openPop(sel, btn, ev.key); }
        });
        w.appendChild(btn);
      }
      paint();
    };
    patch(sel, HTMLSelectElement.prototype, ['value', 'selectedIndex'], paint);
    sel.addEventListener('change', paint); sel.addEventListener('input', paint);
    watch(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'label', 'selected'], characterData: true }, () => { if (st.raf) return; st.raf = requestAnimationFrame(() => { st.raf = 0; render(); }); });
    if (sel.form) sel.form.addEventListener('reset', () => setTimeout(paint, 0));
    render();
  }

  /* ---------- number: stepper (+ slider when the range is small) ---------- */
  function upNumber(real) {
    real.__ui = { kind: 'number' };
    const rv = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const w = mk('div', 'ui-w ui-num'); plant(real, w);
    const row = mk('div', 'ui-num-row');
    const dec = mk('button', 'ui-nb', '−'), inc = mk('button', 'ui-nb', '+'), clr = mk('button', 'ui-x', '×');
    [dec, inc, clr].forEach((b) => { b.type = 'button'; });
    dec.setAttribute('aria-label', tr('dec')); inc.setAttribute('aria-label', tr('inc')); clr.setAttribute('aria-label', tr('clear')); clr.title = tr('clear');
    const inner = mk('input', 'ui-inner'); inner.type = 'text'; inner.setAttribute('inputmode', 'decimal'); inner.autocomplete = 'off'; inner.setAttribute('role', 'spinbutton'); inner.spellcheck = false;
    const nm = nameOf(real); if (nm) inner.setAttribute('aria-label', nm);
    row.append(dec, inner, clr, inc);
    const sl = mk('input', 'ui-range'); sl.type = 'range'; if (nm) sl.setAttribute('aria-label', nm);
    w.append(row, sl);
    hideNative(real, w, () => inner);

    const num = (a) => { const v = real.getAttribute(a); if (v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
    const min = () => num('min'), max = () => num('max');
    const step = () => { const s = real.getAttribute('step'); if (!s || s === 'any') return 1; const n = Number(s); return n > 0 ? n : 1; };
    const cur = () => { const v = rv.get.call(real); if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
    const put = (s) => rv.set.call(real, s);
    const dp = (n) => { const s = String(n); const e = /e-(\d+)$/.exec(s); if (e) return +e[1]; return (s.split('.')[1] || '').length; };
    const fmt = (n) => { try { return new Intl.NumberFormat(lang() === 'el' ? 'el-GR' : 'en-GB', { maximumFractionDigits: 6, useGrouping: Math.abs(n) >= 1000 }).format(n); } catch { return String(n); } };
    let atFocus = '';

    const refresh = () => {
      const v = cur(), lo = min(), hi = max(), focused = document.activeElement === inner;
      if (!focused) inner.value = v == null ? '' : fmt(v);
      inner.placeholder = real.getAttribute('placeholder') || '—'; inner.disabled = real.disabled; inner.readOnly = real.readOnly;
      const off = real.disabled || real.readOnly;
      w.classList.toggle('is-blank', v == null); w.classList.toggle('is-bad', v != null && ((lo != null && v < lo) || (hi != null && v > hi)));
      dec.disabled = off || (v != null && lo != null && v <= lo); inc.disabled = off || (v != null && hi != null && v >= hi);
      clr.hidden = v == null || off || real.required;
      lo != null ? inner.setAttribute('aria-valuemin', lo) : inner.removeAttribute('aria-valuemin'); hi != null ? inner.setAttribute('aria-valuemax', hi) : inner.removeAttribute('aria-valuemax');
      if (v == null) { inner.removeAttribute('aria-valuenow'); inner.setAttribute('aria-valuetext', tr('unknown')); } else { inner.setAttribute('aria-valuenow', v); inner.removeAttribute('aria-valuetext'); }
      const wantS = lo != null && hi != null && hi > lo && hi - lo <= 1000 && !w.closest('td,th') && real.dataset.uiSlider !== 'off';
      sl.hidden = !wantS;
      if (wantS) {
        const sv = v == null ? lo : Math.min(hi, Math.max(lo, v));
        sl.min = lo; sl.max = hi; sl.step = step(); sl.value = sv; sl.disabled = off; sl.classList.toggle('blank', v == null);
        sl.style.setProperty('--p', ((sv - lo) / (hi - lo)) * 100 + '%'); sl.setAttribute('aria-valuetext', v == null ? tr('unknown') : String(v));
      }
    };
    /* One step up or down. A blank field starts at its minimum on "+", and stays blank on "-" (the person has not said a value yet). */
    const bump = (d) => {
      if (real.disabled || real.readOnly) return false;
      const v = cur(), lo = min(), hi = max(), st = step(); let n;
      if (v == null) { if (d < 0) return false; n = lo != null ? lo : 0; }
      else { const dpn = Math.max(dp(st), dp(v), lo != null ? dp(lo) : 0); n = Number((v + d * st).toFixed(dpn)); }
      if (lo != null && n < lo) n = lo; if (hi != null && n > hi) n = hi;
      if (v != null && n === v) return false;
      put(String(n)); refresh(); fire(real, ['input']); return true;
    };
    let timer = 0, iv = 0, moved = false;
    const stop = () => { clearTimeout(timer); clearInterval(iv); timer = iv = 0; if (moved) { moved = false; fire(real, ['change']); } };
    const hold = (b, d) => {
      b.addEventListener('pointerdown', (ev) => {
        if (ev.button > 0 || b.disabled) return; ev.preventDefault(); try { b.setPointerCapture(ev.pointerId); } catch { /* */ }
        if (bump(d)) moved = true; let n = 0;
        timer = setTimeout(() => { iv = setInterval(() => { if (!bump(d)) { stop(); return; } moved = true; n++; }, 85); }, 400);
      });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((e) => b.addEventListener(e, stop));
      b.addEventListener('click', (ev) => { if (ev.detail === 0 && bump(d)) fire(real, ['change']); });
    };
    hold(dec, -1); hold(inc, 1);
    clr.addEventListener('click', () => { if (cur() == null) return; put(''); refresh(); fire(real, ['input', 'change']); inner.focus(); });

    const commit = () => { const now = rv.get.call(real); if (now !== atFocus) { atFocus = now; fire(real, ['change']); } };
    inner.addEventListener('focus', () => { const v = cur(); atFocus = rv.get.call(real); inner.value = v == null ? '' : String(v); setTimeout(() => { try { inner.select(); } catch { /* */ } }, 0); });
    inner.addEventListener('blur', () => { commit(); refresh(); });
    inner.addEventListener('input', () => {
      let t = inner.value.replace(/[\s ]/g, '');
      if (/[^0-9.,\-]/.test(t)) { t = t.replace(/[^0-9.,\-]/g, ''); inner.value = t; }
      t = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
      if (t === '') { if (cur() != null) { put(''); fire(real, ['input']); } refresh(); return; }
      if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(t)) { refresh(); return; } // "12." or "-" is still being typed: keep the last whole number
      if (t.charAt(0) === '.') t = '0' + t; if (t.startsWith('-.')) t = '-0' + t.slice(1);
      if (Number(t) !== cur() || rv.get.call(real) === '') { put(t); fire(real, ['input']); }
      refresh();
    });
    inner.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); if (bump(ev.key === 'ArrowUp' ? 1 : -1)) { inner.value = String(cur()); fire(real, ['change']); atFocus = rv.get.call(real); } }
      else if (ev.key === 'Enter') { commit(); }
    });
    sl.addEventListener('input', () => { put(sl.value); refresh(); fire(real, ['input']); });
    sl.addEventListener('change', () => fire(real, ['change']));

    patch(real, HTMLInputElement.prototype, ['value', 'valueAsNumber'], refresh);
    real.addEventListener('change', refresh); real.addEventListener('input', refresh);
    watch(real, { attributes: true, attributeFilter: ['min', 'max', 'step', 'disabled', 'readonly', 'placeholder', 'required'] }, refresh);
    if (real.form) real.form.addEventListener('reset', () => setTimeout(refresh, 0));
    refresh();
  }

  /* ---------- scan ---------- */
  const TEXTY = /^(text|search|email|url|tel|password|date|time|datetime-local|month|week)$/;
  function upgrade(el) {
    const t = el.tagName;
    if (t === 'SELECT') { if (el.multiple || el.size > 1) { el.__ui = { kind: 'skip' }; return; } upSelect(el); return; }
    if (t === 'TEXTAREA') { el.__ui = { kind: 'text' }; el.classList.add('ui-field'); const l = el.closest('label'); if (l) l.classList.add('ui-lab'); return; }
    const ty = (el.getAttribute('type') || 'text').toLowerCase();
    if (ty === 'number') { upNumber(el); return; }
    if (ty === 'checkbox') { el.__ui = { kind: 'check' }; el.classList.add('ui-sw'); const l = el.closest('label'); if (l) l.classList.add('ui-sw-l'); return; }
    if (TEXTY.test(ty)) { el.__ui = { kind: 'text' }; el.classList.add('ui-field'); const l = el.closest('label'); if (l) l.classList.add('ui-lab'); return; }
    el.__ui = { kind: 'skip' };
  }
  function scan() {
    const root = $('#app'); if (!root) return;
    root.querySelectorAll('select,input,textarea').forEach((el) => {
      if (el.__ui || el.classList.contains('ui-inner') || el.classList.contains('ui-range') || el.closest(SKIP)) return;
      try { upgrade(el); } catch (e) { el.__ui = { kind: 'skip' }; }
    });
    document.querySelectorAll('.ui-w').forEach((w) => { if (w.__for && !w.__for.isConnected) w.remove(); });
    if (pop && !pop.anchor.isConnected) closePop(false);
  }
  let raf = 0; const schedule = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; scan(); }); };
  function boot() {
    const root = $('#app'); if (!root) return;
    try { new MutationObserver((recs) => { if (recs.every((r) => r.target.closest && r.target.closest('.ui-w'))) return; schedule(); }).observe(root, { childList: true, subtree: true }); } catch { /* */ }
    if (window.PYM && typeof PYM.after === 'function' && !PYM.after._ui) { const o = PYM.after; PYM.after = function () { const r = o.apply(this, arguments); schedule(); return r; }; PYM.after._ui = 1; }
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && pop) { closePop(true); } });
    scan();
  }
  window.PYUI = { scan, close: closePop };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
