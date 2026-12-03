/* Pythia tile effects: every tool tile on Home gets a small looping picture of what the tool does, and tiles enter one after another.
   Pure SVG + CSS (css/tilefx.css), no dependencies. The pictures are decorative only: they show no figures and say nothing about real data.
   Concept follows the Nemesis menu; code is new. */
(function () {
  'use strict';
  const S = (b) => `<svg viewBox="0 0 56 28" width="56" height="28" aria-hidden="true" focusable="false">${b}</svg>`;
  const M = {
    bars: S('<rect class="b b1" x="6" y="4" width="30" height="4" rx="2"/><rect class="b b2" x="6" y="12" width="40" height="4" rx="2"/><rect class="b b3" x="6" y="20" width="22" height="4" rx="2"/>'),
    line: S('<path class="ax" d="M4 24H52M4 24V4"/><path class="ln" pathLength="1" d="M5 22C14 22 14 10 24 12S34 20 40 9 48 6 52 5"/><circle class="hd" cx="52" cy="5" r="2.2"/>'),
    seal: S('<rect class="pg" x="10" y="3" width="28" height="22" rx="3"/><path class="tx" d="M15 9H33M15 14H28M15 19H24"/><circle class="st" cx="40" cy="19" r="7"/><path class="ck" pathLength="1" d="M36.5 19l2.5 2.6 4.5-5"/>'),
    funnel: S('<path class="fn" d="M6 4H50L34 16V25H22V16Z"/><circle class="dp d1" cx="14" cy="1" r="1.8"/><circle class="dp d2" cx="28" cy="1" r="1.8"/><circle class="dp d3" cx="42" cy="1" r="1.8"/>'),
    band: S('<path class="ax" d="M4 14H52"/><rect class="bd" x="12" y="8" width="32" height="12" rx="6"/><circle class="pt" cx="28" cy="14" r="3"/>'),
    pips: S('<circle class="pp p1" cx="9" cy="14" r="4"/><circle class="pp p2" cx="21" cy="14" r="4"/><circle class="pp p3" cx="33" cy="14" r="4"/><circle class="pp p4" cx="45" cy="14" r="4"/>'),
    orbit: S('<circle class="ob" cx="28" cy="14" r="10"/><circle class="co" cx="28" cy="14" r="3"/><g class="sp"><circle class="sa" cx="38" cy="14" r="2.2"/></g><g class="sp s2"><circle class="sa" cx="18" cy="14" r="1.8"/></g>'),
    list: S('<g class="r r1"><rect class="bx" x="6" y="4" width="6" height="6" rx="1.5"/><path class="ck" pathLength="1" d="M7.4 7l1.6 1.7 2.4-3"/><path class="tx" d="M16 7H44"/></g><g class="r r2"><rect class="bx" x="6" y="12" width="6" height="6" rx="1.5"/><path class="ck" pathLength="1" d="M7.4 15l1.6 1.7 2.4-3"/><path class="tx" d="M16 15H38"/></g><g class="r r3"><rect class="bx" x="6" y="20" width="6" height="6" rx="1.5"/><path class="tx" d="M16 23H34"/></g>'),
    film: S('<rect class="pg" x="4" y="5" width="48" height="18" rx="3"/><path class="tx" d="M10 5V23M18 5V23M26 5V23M34 5V23M42 5V23" opacity=".35"/><rect class="sc" x="4" y="3" width="4" height="22" rx="2"/>'),
    nodes: S('<path class="ed" pathLength="1" d="M10 20L28 8L46 20M10 20H46"/><circle class="nd n1" cx="10" cy="20" r="3.2"/><circle class="nd n2" cx="28" cy="8" r="3.2"/><circle class="nd n3" cx="46" cy="20" r="3.2"/>'),
    pitch: S('<rect class="pg" x="4" y="3" width="48" height="22" rx="2"/><path class="tx" d="M28 3V25"/><circle class="tx" cx="28" cy="14" r="5"/><circle class="bl" cx="10" cy="20" r="2.2"/>'),
    rows: S('<g class="lr l1"><rect class="bx" x="5" y="4" width="46" height="5" rx="1.5"/></g><g class="lr l2"><rect class="bx" x="5" y="11.5" width="46" height="5" rx="1.5"/></g><g class="lr l3"><rect class="bx" x="5" y="19" width="46" height="5" rx="1.5"/></g><rect class="hl" x="5" y="4" width="46" height="5" rx="1.5"/>'),
    room: S('<circle class="rm q1" cx="12" cy="14" r="4"/><circle class="rm q2" cx="28" cy="7" r="4"/><circle class="rm q3" cx="44" cy="14" r="4"/><circle class="rm q4" cx="28" cy="21" r="4"/><path class="ed2" d="M16 14H24M28 11V17M32 14H40" />'),
    dots: S('<g class="dg"><circle cx="8" cy="8" r="2"/><circle cx="16" cy="8" r="2"/><circle cx="24" cy="8" r="2"/><circle cx="32" cy="8" r="2"/><circle cx="40" cy="8" r="2"/><circle cx="48" cy="8" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="16" cy="20" r="2"/><circle cx="24" cy="20" r="2"/><circle cx="32" cy="20" r="2"/><circle cx="40" cy="20" r="2"/><circle cx="48" cy="20" r="2"/></g><rect class="wn" x="5" y="3" width="22" height="22" rx="4"/>'),
    send: S('<rect class="pg" x="30" y="6" width="20" height="16" rx="3"/><path class="tx" d="M35 12H45M35 17H42"/><path class="ar" d="M4 14H24M19 9l5 5-5 5"/>')
  };
  const MAP = { scouting: 'bars', ratings: 'bars', forecast: 'line', succession: 'line', decisionpack: 'seal', signedreports: 'seal', sealedplayers: 'seal', vortex: 'funnel', decisions: 'funnel', evidenceprofile: 'band', uncertainty: 'band', availability: 'pips', alerts: 'pips', agents: 'orbit', scoutai: 'orbit', chat: 'orbit', brief: 'list', assignments: 'list', playback: 'film', cliptag: 'film', observation: 'film', coachevidence: 'film', linkage: 'nodes', leaguebridge: 'nodes', claimrec: 'nodes', similar: 'nodes', pitch: 'pitch', atlas: 'pitch', bigpicture: 'pitch', ledger: 'rows', sources: 'rows', catalogue: 'rows', feeds: 'rows', methods: 'rows', decisionroom: 'room', opposition: 'room', roleprofiles: 'room', cohortcoverage: 'dots', youthformat: 'dots', nominated: 'send', guidereport: 'list' };
  const motif = (k) => MAP[k] || 'rows';
  let io = null;
  if ('IntersectionObserver' in window) io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('tfx-off', !e.isIntersecting)), { rootMargin: '40px' });

  function decorate(root) {
    (root || document).querySelectorAll('.fb-l a[href^="#/"]').forEach((a) => {
      if (a.querySelector('.tfx')) return;
      const k = a.getAttribute('href').slice(2).split(/[/?]/)[0], m = motif(k);
      const s = document.createElement('span'); s.className = 'tfx tfx-' + m; s.dataset.fx = k; s.setAttribute('aria-hidden', 'true'); s.innerHTML = M[m];
      a.appendChild(s); if (io) io.observe(s);
    });
    document.querySelectorAll('.fb-l').forEach((ul) => ul.querySelectorAll('li').forEach((li, i) => { if (!li.style.getPropertyValue('--ti')) li.style.setProperty('--ti', i); }));
    document.querySelectorAll('.fboxes .fbox').forEach((b, i) => { if (!b.style.getPropertyValue('--bi')) b.style.setProperty('--bi', i); });
  }
  let t = 0; const queue = () => { cancelAnimationFrame(t); t = requestAnimationFrame(() => decorate()); };
  function start() {
    decorate();
    new MutationObserver(queue).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });
    // cursor light on tool rows: sets --tx/--ty so the glow follows the pointer
    document.addEventListener('pointermove', (e) => { const a = e.target.closest && e.target.closest('.fb-l a'); if (!a) return; const r = a.getBoundingClientRect(); a.style.setProperty('--tx', (e.clientX - r.left) + 'px'); a.style.setProperty('--ty', (e.clientY - r.top) + 'px'); }, { passive: true });
  }
  window.PYTFX = { decorate, motif, MAP };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
