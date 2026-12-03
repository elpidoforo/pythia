/* Explain this: a collapsible guide bar at the top of every Pythia page. Dependency-free.
   Loaded after motion.js and before app.js. It wraps PYM.after (called by app.js at the end of every shell() render), so the bar is
   re-added after every render and in the current language. Guide text lives in /data/guides.json (EN and EL, facts from the repository).
   Public hooks for the guide robot: PYX.guide(route), PYX.route(), PYX.highlight(selector), PYX.open(), PYX.close(), PYX.ask(question).
   The "Ask about this page" box calls window.PYG_ASK(question, ctx) if it exists (it may return a string, a promise, or {text}); with no
   such function, or when it fails or returns nothing, the answer comes from this page's own guide by keyword match, and says so. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } } };
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const lang = () => { try { if (window.PY && PY.lang) return PY.lang() === 'el' ? 'el' : 'en'; } catch { /* not ready */ } return document.documentElement.lang === 'el' ? 'el' : 'en'; };
  const KEY = 'pythia_explain_open';

  const S = {
    en: {
      title: 'Explain this', sub: 'What it shows, where the data comes from, what not to conclude', what: 'What it shows', source: 'Where the data comes from', caveat: 'What not to conclude',
      clicks: 'Click order', show: 'Show me', gone: 'Not on screen right now', faq: 'Common questions', ask: 'Ask about this page', ph: 'Type a question about this page', go: 'Ask',
      local: 'Answer taken from this page\'s guide by keyword match. It is not a language model.', guide: 'Answer from the guide.', none: 'This page\'s guide has no answer to that. Try one of the questions above.', err: 'Enter a question first.', thinking: 'Looking…',
      s_built: 'Built', s_data: 'Needs real data', s_script: 'Scripted', s_unknown: 'Untested'
    },
    el: {
      title: 'Εξήγησέ το', sub: 'Τι δείχνει, από πού προέρχονται τα δεδομένα, τι να μη συμπεράνετε', what: 'Τι δείχνει', source: 'Από πού προέρχονται τα δεδομένα', caveat: 'Τι να μη συμπεράνετε',
      clicks: 'Σειρά κλικ', show: 'Δείξε μου', gone: 'Δεν φαίνεται αυτή τη στιγμή', faq: 'Συχνές ερωτήσεις', ask: 'Ρωτήστε για αυτή τη σελίδα', ph: 'Πληκτρολογήστε μια ερώτηση για αυτή τη σελίδα', go: 'Ρωτήστε',
      local: 'Η απάντηση προέρχεται από τον οδηγό της σελίδας με αντιστοίχιση λέξεων-κλειδιών. Δεν είναι γλωσσικό μοντέλο.', guide: 'Απάντηση από τον οδηγό.', none: 'Ο οδηγός αυτής της σελίδας δεν έχει απάντηση σε αυτό. Δοκιμάστε μία από τις ερωτήσεις παραπάνω.', err: 'Πληκτρολογήστε πρώτα μια ερώτηση.', thinking: 'Αναζήτηση…',
      s_built: 'Έτοιμο', s_data: 'Χρειάζεται πραγματικά δεδομένα', s_script: 'Σεναριακό', s_unknown: 'Αδοκίμαστο'
    }
  };
  const s = (k) => S[lang()][k] || S.en[k] || k;
  const L = (o) => (o && (o[lang()] || o.en)) || '';

  /* ---------- guide data ---------- */
  let PAGES = null, loading = null;
  const load = () => {
    if (PAGES) return Promise.resolve(PAGES);
    if (!loading) loading = fetch('/data/guides.json').then(r => (r.ok ? r.json() : Promise.reject(new Error('guides ' + r.status)))).then(j => (PAGES = (j && j.pages) || {})).catch(() => { loading = null; return {}; });
    return loading;
  };
  const route = () => { const raw = location.hash.replace('#/', '') || 'home', i = raw.search(/[?\/]/); return (i < 0 ? raw : raw.slice(0, i)) || 'home'; };

  /* ---------- open/closed memory, per page ---------- */
  const openMap = () => { try { const j = JSON.parse(ls.get(KEY) || '{}'); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
  const remember = (r, on) => { const m = openMap(); if (on) m[r] = 1; else delete m[r]; ls.set(KEY, JSON.stringify(m)); };

  /* ---------- local answer: keyword match over this page's guide ---------- */
  const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ς/g, 'σ');
  const STOP = new Set(['the', 'and', 'for', 'this', 'that', 'what', 'how', 'why', 'does', 'did', 'can', 'are', 'was', 'with', 'from', 'about', 'page', 'τι', 'πως', 'γιατι', 'για', 'απο', 'που', 'και', 'τον', 'την', 'του', 'της', 'των', 'ειναι', 'μια', 'ενα', 'στη', 'στο', 'στον', 'σελιδα']);
  const stems = (t) => [...new Set(fold(t).split(/[^a-z0-9α-ω]+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.slice(0, 5)))];
  function localAnswer(g, q) {
    const qs = stems(q); if (!qs.length) return null;
    const cands = [];
    (g.faq || []).forEach(f => cands.push({ text: L(f.a), hay: L(f.q) + ' ' + L(f.a), w: 2 }));
    [['what', 'what'], ['source', 'source'], ['caveat', 'caveat']].forEach(([k]) => cands.push({ text: L(g[k]), hay: L(g[k]), w: 1 }));
    let best = null, bs = 0;
    for (const c of cands) { const hs = new Set(stems(c.hay)); const n = qs.filter(x => hs.has(x)).length; const sc = n * c.w; if (n && sc > bs) { bs = sc; best = c; } }
    return best && best.text;
  }
  async function ask(question) {
    const r = route(), g = (PAGES || {})[r], q = String(question || '').trim();
    if (!g || !q) return { text: '', via: 'none' };
    if (typeof window.PYG_ASK === 'function') {
      try { const out = await window.PYG_ASK(q, { route: r, lang: lang(), guide: g, from: 'explain' }); const text = typeof out === 'string' ? out : out && (out.text || out.answer); if (text && String(text).trim()) return { text: String(text), via: 'guide' }; } catch { /* fall back to the page guide */ }
    }
    const a = localAnswer(g, q); return a ? { text: a, via: 'local' } : { text: '', via: 'none' };
  }

  /* ---------- pointing at a control (the guide robot shares this) ---------- */
  function highlight(sel) {
    let el = null; try { el = $(sel, $('#page') || document) || $(sel); } catch { /* bad selector */ }
    if (!el) return false;
    try { el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' }); } catch { /* old browser */ }
    el.classList.remove('pyx-flash'); void el.offsetWidth; el.classList.add('pyx-flash'); setTimeout(() => el.classList.remove('pyx-flash'), 3600);
    if (/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(el.tagName)) { try { el.focus({ preventScroll: true }); } catch { /* not focusable */ } }
    return true;
  }

  /* ---------- the bar ---------- */
  const chev = '<svg class="pyx-ch" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function build(r, g) {
    const open = !!openMap()[r], st = g.status || 'unknown', id = 'pyx-' + r;
    const steps = (g.clicks || []).map((c, i) => `<li><span>${esc(L(c))}</span><button type="button" class="pyx-show" data-sel="${esc(c.sel)}" aria-label="${esc(s('show') + ': ' + (i + 1))}">${esc(s('show'))}</button></li>`).join('');
    const faq = (g.faq || []).map(f => `<details><summary>${esc(L(f.q))}</summary><p>${esc(L(f.a))}</p></details>`).join('');
    const el = document.createElement('section');
    el.className = 'pyx' + (open ? ' open' : ''); el.dataset.pyx = r; el.setAttribute('aria-label', s('title'));
    el.innerHTML = `<h2 class="pyx-h"><button type="button" class="pyx-b" aria-expanded="${open}" aria-controls="${id}"><span class="pyx-i" aria-hidden="true">?</span><span class="pyx-t">${esc(s('title'))}<small>${esc(s('sub'))}</small></span><span class="pyx-st s-${esc(st)}"><i aria-hidden="true"></i>${esc(s('s_' + st))}</span>${chev}</button></h2>
    <div class="pyx-p" id="${id}" role="region" aria-label="${esc(s('title'))}" ${open ? '' : 'inert aria-hidden="true"'}><div class="pyx-in">
      <div class="pyx-g"><div class="pyx-c"><h3>${esc(s('what'))}</h3>${esc(L(g.what))}</div><div class="pyx-c"><h3>${esc(s('source'))}</h3>${esc(L(g.source))}</div><div class="pyx-c warn"><h3>${esc(s('caveat'))}</h3>${esc(L(g.caveat))}</div></div>
      <div class="pyx-sec">${esc(s('clicks'))}</div><ol class="pyx-ol">${steps}</ol>
      <div class="pyx-sec">${esc(s('faq'))}</div><div class="pyx-faq">${faq}</div>
      <form class="pyx-ask" novalidate><input type="text" maxlength="300" autocomplete="off" aria-label="${esc(s('ask'))}" placeholder="${esc(s('ph'))}"><button type="submit">${esc(s('go'))}</button></form>
      <div class="pyx-ans" role="status" aria-live="polite" hidden></div>
    </div></div>`;
    const btn = $('.pyx-b', el), panel = $('.pyx-p', el);
    const toggle = (on) => { on = on === undefined ? !el.classList.contains('open') : !!on; el.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on)); if (on) { panel.removeAttribute('inert'); panel.removeAttribute('aria-hidden'); } else { panel.setAttribute('inert', ''); panel.setAttribute('aria-hidden', 'true'); } remember(r, on); };
    btn.addEventListener('click', () => toggle());
    el._toggle = toggle;
    el.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('.pyx-show'); if (!b) return; if (!highlight(b.dataset.sel)) { b.textContent = s('gone'); setTimeout(() => { b.textContent = s('show'); }, 2200); } });
    const form = $('.pyx-ask', el), inp = $('input', form), ans = $('.pyx-ans', el);
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); ans.hidden = false;
      if (!inp.value.trim()) { ans.textContent = s('err'); return; }
      ans.textContent = s('thinking'); const out = await ask(inp.value);
      ans.innerHTML = out.text ? `${esc(out.text)}<small>${esc(out.via === 'local' ? s('local') : s('guide'))}</small>` : esc(s('none'));
    });
    return el;
  }
  function inject(r) {
    const page = $('#page'); if (!page || page.querySelector('.pyx')) return;
    load().then(pages => {
      const pg = $('#page'); if (!pg || pg !== page || pg.querySelector('.pyx') || route() !== r) return; // the person moved on, or a newer render already has a bar
      const g = pages[r]; if (!g) return;
      const bar = build(r, g), top = pg.querySelector(':scope > .top');
      if (top) top.after(bar); else pg.prepend(bar);
    });
  }

  /* ---------- hook into the shell render ---------- */
  function hook() {
    const P = window.PYM; if (!P || P._pyx) return; P._pyx = true;
    const was = P.after;
    P.after = function (rt) { const out = typeof was === 'function' ? was.apply(this, arguments) : undefined; try { inject(rt || route()); } catch { /* the bar is optional */ } return out; };
  }
  hook();
  if (!window.PYM) document.addEventListener('DOMContentLoaded', hook);
  load(); // warm the cache so the first bar appears without a delay

  window.PYX = {
    guide: (r) => (PAGES || {})[r || route()] || null, route, highlight, ask, pages: () => PAGES,
    open: () => { const b = $('.pyx'); if (b && b._toggle) b._toggle(true); }, close: () => { const b = $('.pyx'); if (b && b._toggle) b._toggle(false); }
  };
})();
