// Pythia big picture (module 75). PY.reactor.mount(el, opts) draws real counts and titles flowing
// from collecting ports into a core and out along the loop Brief -> Score -> Forecast -> Decide -> Prove.
// Honest by design: counts and titles are real rows, the replay order is illustrative. Plain canvas, no libraries.
// Pauses when off screen or hidden; one still frame with reduced motion.
(function () {
  if (!document.getElementById('reactor-css')) { const l = document.createElement('link'); l.id = 'reactor-css'; l.rel = 'stylesheet'; l.href = '/css/reactor.css'; document.head.appendChild(l); }
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const L = () => ((window.PY && PY.lang && PY.lang()) === 'el' ? 1 : 0);
  const T = (p) => p[L()];
  const KCOL = { open: '#34D3B5', official: '#6EA8FF', paid: '#A78BFA', club: '#5BE08A', synthetic: '#F2B84B' };
  const KNAME = { open: ['Open data', 'Ανοιχτά δεδομένα'], official: ['Official / register', 'Επίσημο / μητρώο'], paid: ['Paid vendor', 'Εμπορικός πάροχος'], club: ['Club-owned', 'Δεδομένα συλλόγου'], synthetic: ['Synthetic sample', 'Συνθετικό δείγμα'] };
  const STAGE_EL = { brief: 'Σχέδιο', score: 'Βαθμολόγηση', forecast: 'Πρόβλεψη', decide: 'Απόφαση', prove: 'Απόδειξη' };
  const WHAT_EL = { briefs: 'σχέδια', 'scout scores': 'βαθμολογίες', 'frozen forecasts': 'παγωμένες προβλέψεις', decisions: 'αποφάσεις', 'matured outcomes': 'ώριμα αποτελέσματα' };
  const S = {
    title: ['Big picture: data in, decisions out', 'Συνολική εικόνα: δεδομένα μέσα, αποφάσεις έξω'],
    cap: ['Replay order is illustrative; counts and titles are real.', 'Η σειρά της επανάληψης είναι ενδεικτική· οι αριθμοί και οι τίτλοι είναι πραγματικοί.'],
    idle: ['Idle: nothing ingested in the last 7 days.', 'Ηρεμία: καμία εισαγωγή τις τελευταίες 7 ημέρες.'],
    active: ['Active: {n} items in the last 7 days.', 'Ενεργό: {n} στοιχεία τις τελευταίες 7 ημέρες.'],
    nodata: ['no data yet', 'δεν υπάρχουν δεδομένα'],
    on: ['on', 'ενεργό'], off: ['off', 'ανενεργό'],
    real: ['real', 'πραγματικά'], synth: ['synthetic', 'συνθετικά'], records: ['records', 'εγγραφές'],
    synpill: ['Synthetic sample', 'Συνθετικό δείγμα'],
    audit: ['Audit chain', 'Αλυσίδα ελέγχου'], auditok: ['intact', 'ακέραιη'], auditbad: ['BROKEN', 'ΔΙΑΚΟΠΗ'],
    noports: ['No collecting ports are available.', 'Δεν υπάρχουν διαθέσιμες πηγές συλλογής.'],
    failed: ['Could not load the reactor data.', 'Δεν φορτώθηκαν τα δεδομένα.'],
    lastrun: ['Last run', 'Τελευταία εκτέλεση'], never: ['never', 'ποτέ'], items: ['Items', 'Στοιχεία'], unknown: ['unknown', 'άγνωστο'], at: ['Time', 'Ώρα'],
    port: ['Port', 'Πηγή'], open: ['Click to open', 'Κλικ για άνοιγμα'], stage: ['Loop stage', 'Στάδιο κύκλου'], blocked: ['loop stops where no data yet', 'ο κύκλος σταματά όπου δεν υπάρχουν δεδομένα'],
    reason: ['Reason', 'Αιτία'], recent: ['Last 7 days', 'Τελευταίες 7 ημέρες'],
  };
  const t = (k, v) => { let s = T(S[k]); if (v) for (const x in v) s = s.replace('{' + x + '}', v[x]); return s; };
  const nf = (n) => (n == null ? '' : Number(n).toLocaleString(L() ? 'el-GR' : 'en-GB'));
  const when = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : null);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const clipTxt = (c, s, w) => { if (c.measureText(s).width <= w) return s; while (s.length > 1 && c.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };
  const stageName = (s) => (L() ? STAGE_EL[s.id] || s.label : s.label);
  const stageWhat = (s) => (L() ? WHAT_EL[s.what] || s.what : s.what) + (s.locked != null ? (L() ? ` · ${nf(s.locked)} κλειδωμένα` : ` · ${nf(s.locked)} locked`) : '');
  const portName = (p) => (p.id === 'synthetic' ? (L() ? 'Χώρος επίδειξης' : p.label) : p.id === 'sources' ? (L() ? 'Μητρώο πηγών' : p.label) : p.label);

  async function fetchModel() { return PY.api('/reactor'); }

  function mount(el, opts) {
    opts = opts || {};
    el.innerHTML = '';
    const root = document.createElement('div'); root.className = 'rxp';
    const cvw = document.createElement('div'); cvw.className = 'rxp-cv'; cvw.style.height = (opts.height || 460) + 'px';
    const cv = document.createElement('canvas'); cv.setAttribute('role', 'img'); cvw.appendChild(cv);
    const tip = document.createElement('div'); tip.className = 'rxp-tip'; cvw.appendChild(tip);
    const sr = document.createElement('div'); sr.className = 'rxp-sr'; cvw.appendChild(sr);
    const cap = document.createElement('div'); cap.className = 'rxp-cap';
    root.append(cvw, cap); el.appendChild(root);
    const ctx = cv.getContext('2d');
    const RM = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
    let M = opts.data || null, err = null, W = 0, H = 0, raf = 0, visible = true, destroyed = false, last = 0, nextLaunch = 0, cursor = 0;
    let lay = null, packs = [], pulses = [], still = [], hover = null, mx = -1, my = -1, ang = 0, breath = 0, flash = 0;
    const flashPort = {};

    function setCaption() {
      const act = M && M.activity && M.activity.items_7d;
      const st = M ? (act ? t('active', { n: nf(act) }) : t('idle')) : '';
      const au = M && M.core && M.core.audit && M.core.audit.ok != null ? `${t('audit')}: <em>${M.core.audit.ok ? t('auditok') : t('auditbad')}</em>` : '';
      cap.innerHTML = `<span><em>${esc(t('cap'))}</em></span><span class="rxp-state ${act ? '' : 'idle'}"><i></i>${esc(st)}</span><span>${au}</span>`;
      cv.setAttribute('aria-label', t('title') + '. ' + t('cap') + ' ' + st);
      sr.innerHTML = M ? M.stages.map((s) => `<a href="${esc(s.href)}">${esc(stageName(s))}: ${s.count == null ? esc(t('nodata')) : nf(s.count) + ' ' + esc(stageWhat(s))}</a>`).join('') : '';
    }

    function layout() {
      const r = cvw.getBoundingClientRect(); if (!r.width) return false;
      const need = 80 + (((M && M.ports) || []).length) * 22; // keep at least 22px between port rows
      if (r.height < need) { cvw.style.height = need + 'px'; return layout(); }
      const dpr = Math.min(2, window.devicePixelRatio || 1); W = r.width; H = r.height;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const ports = (M && M.ports) || [], n = ports.length, top = 38, bot = H - 40;
      const px = 26, labW = clamp(W * 0.17, 120, 230), sw = clamp(W * 0.15, 120, 190);
      const stageX = W - sw - 26, zoneL = px + labW + 12, cx = zoneL + (stageX - zoneL) * 0.5, cy = H * 0.5;
      const R = clamp(Math.min(stageX - zoneL, H) * 0.2, 42, 96);
      const pp = ports.map((p, i) => ({ p, x: px, y: n === 1 ? cy : top + (bot - top) * (i / (n - 1)), r: 6 }));
      const stages = ((M && M.stages) || []).map((s, i, a) => ({ s, x: stageX + Math.sin(i / Math.max(1, a.length - 1) * Math.PI) * Math.min(26, W * 0.02), y: 58 + (H - 116) * (i / Math.max(1, a.length - 1)), r: 9 }));
      lay = { px, labW, sw, stageX, cx, cy, R, pp, stages, tight: n > 1 && (bot - top) / (n - 1) < 34 };
      return true;
    }
    // geometry: port curve and loop chain
    const bez = (a, b, c, d, t_) => { const u = 1 - t_; return [u * u * u * a[0] + 3 * u * u * t_ * b[0] + 3 * u * t_ * t_ * c[0] + t_ * t_ * t_ * d[0], u * u * u * a[1] + 3 * u * u * t_ * b[1] + 3 * u * t_ * t_ * c[1] + t_ * t_ * t_ * d[1]]; };
    function portCurve(pp) { const a = [pp.x + 8, pp.y], d = [lay.cx - lay.R * 0.96, lay.cy + (pp.y - lay.cy) * 0.12]; return [a, [a[0] + (d[0] - a[0]) * 0.5, a[1]], [d[0] - (d[0] - a[0]) * 0.3, d[1]], d]; }
    const loopPts = () => { const c = [lay.cx + lay.R, lay.cy]; const s0 = lay.stages[0]; return { c, ctrl: [[c[0] + (lay.stageX - c[0]) * 0.55, c[1]], [lay.stageX - 40, s0 ? s0.y : c[1]]] }; };
    function loopPos(u) { // u in [0, 1+n]: 0..1 core->stage0 curve, then straight between stages
      const st = lay.stages; if (!st.length) return [lay.cx, lay.cy];
      if (u <= 1) { const lp = loopPts(); return bez(lp.c, lp.ctrl[0], lp.ctrl[1], [st[0].x - 12, st[0].y], u); }
      const k = Math.min(st.length - 2, Math.floor(u - 1)), f = Math.min(1, u - 1 - k); if (st.length < 2) return [st[0].x, st[0].y];
      return [st[k].x + (st[k + 1].x - st[k].x) * f, st[k].y + (st[k + 1].y - st[k].y) * f];
    }
    const packPos = (pk) => bez(...pk.cv, pk.t);

    function poolItems() { return ((M && M.items) || []).filter((i) => lay && lay.pp.some((q) => q.p.id === i.port)); }
    function launch() {
      const pool = poolItems(); if (!pool.length) return;
      const it = pool[cursor++ % pool.length], pp = lay.pp.find((q) => q.p.id === it.port); if (!pp) return;
      packs.push({ it, pp, cv: portCurve(pp), t: 0 }); flashPort[pp.p.id] = 1;
    }
    function buildStill() {
      const pool = poolItems(); still = []; if (!pool.length) return;
      const n = Math.min(6, pool.length);
      for (let i = 0; i < n; i++) { const it = pool[Math.floor(i * pool.length / n)], pp = lay.pp.find((q) => q.p.id === it.port); still.push({ it, pp, cv: portCurve(pp), t: 0.28 + 0.5 * ((i * 0.618) % 1) }); }
    }

    function draw(now) {
      if (!lay) return; ctx.clearRect(0, 0, W, H);
      const { cx, cy, R } = lay, act = !!(M && M.activity && M.activity.items_7d);
      // loop path
      ctx.lineWidth = 1.2;
      const st = lay.stages;
      if (st.length) {
        const lp = loopPts(); ctx.strokeStyle = 'rgba(147,161,181,.35)'; ctx.beginPath(); ctx.moveTo(...lp.c); ctx.bezierCurveTo(...lp.ctrl[0], ...lp.ctrl[1], st[0].x - 12, st[0].y); ctx.stroke();
        for (let i = 0; i < st.length - 1; i++) { const dead = st[i].s.count == null; ctx.strokeStyle = dead ? 'rgba(147,161,181,.18)' : 'rgba(52,211,181,.45)'; ctx.setLineDash(dead ? [3, 5] : []); ctx.beginPath(); ctx.moveTo(st[i].x, st[i].y); ctx.lineTo(st[i + 1].x, st[i + 1].y); ctx.stroke(); ctx.setLineDash([]); }
      }
      // port curves
      for (const q of lay.pp) { const c = portCurve(q), col = q.p.enabled ? KCOL[q.p.kind] || '#34D3B5' : '#93A1B5'; ctx.strokeStyle = col; ctx.globalAlpha = q.p.enabled ? 0.2 : 0.08; ctx.beginPath(); ctx.moveTo(...c[0]); ctx.bezierCurveTo(...c[1], ...c[2], ...c[3]); ctx.stroke(); ctx.globalAlpha = 1; }
      // core glow
      const pulse = 1 + (act ? 0.04 : 0.025) * Math.sin(breath);
      const g = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 2.3); g.addColorStop(0, `rgba(52,211,181,${0.28 + flash * 0.3})`); g.addColorStop(1, 'rgba(52,211,181,0)'); ctx.fillStyle = g; ctx.fillRect(cx - R * 2.4, cy - R * 2.4, R * 4.8, R * 4.8);
      ctx.strokeStyle = 'rgba(190,205,222,.16)'; ctx.lineWidth = 0.8;
      for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.ellipse(cx, cy + k * R * 0.28, R * Math.cos(k * 0.45) * pulse, R * 0.22 * Math.cos(k * 0.3), 0, 0, 7); ctx.stroke(); }
      for (let m = 0; m < 3; m++) { ctx.beginPath(); ctx.ellipse(cx, cy, R * Math.abs(Math.cos(ang + m * 1.05)) * pulse, R * pulse, 0, 0, 7); ctx.stroke(); }
      ctx.fillStyle = 'rgba(8,16,26,.82)'; ctx.beginPath(); ctx.arc(cx, cy, R * 0.8 * pulse, 0, 7); ctx.fill();
      // real vs synthetic ring
      const c0 = M && M.core || {}, re = c0.records_real || 0, sy = c0.records_synthetic || 0, tot = re + sy;
      ctx.lineWidth = 5; ctx.shadowColor = '#34D3B5'; ctx.shadowBlur = 10 + flash * 16;
      if (tot) { const a0 = -Math.PI / 2, a1 = a0 + re / tot * Math.PI * 2; ctx.strokeStyle = '#34D3B5'; if (re) { ctx.beginPath(); ctx.arc(cx, cy, R * 0.86 * pulse, a0, a1); ctx.stroke(); } ctx.strokeStyle = '#F2B84B'; ctx.shadowColor = '#F2B84B'; if (sy) { ctx.beginPath(); ctx.arc(cx, cy, R * 0.86 * pulse, a1, a0 + Math.PI * 2); ctx.stroke(); } }
      else { ctx.strokeStyle = 'rgba(147,161,181,.4)'; ctx.shadowBlur = 0; ctx.setLineDash([4, 6]); ctx.beginPath(); ctx.arc(cx, cy, R * 0.86 * pulse, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
      ctx.shadowBlur = 0;
      // core text
      ctx.textAlign = 'center'; ctx.fillStyle = '#EAF0F8';
      if (c0.records_real) { ctx.font = `700 ${Math.round(R * 0.36)}px Montserrat,Inter,sans-serif`; ctx.fillText(nf(c0.records_real), cx, cy + R * 0.04); ctx.font = `600 ${Math.max(10, Math.round(R * 0.13))}px Inter,sans-serif`; ctx.fillStyle = '#34D3B5'; ctx.fillText(t('real') + ' ' + t('records'), cx, cy + R * 0.24); }
      else { ctx.font = `600 ${Math.max(11, Math.round(R * 0.17))}px Inter,sans-serif`; ctx.fillStyle = '#93A1B5'; ctx.fillText(t('nodata'), cx, cy - R * 0.02); ctx.font = `500 ${Math.max(10, Math.round(R * 0.12))}px Inter,sans-serif`; ctx.fillText(t('real') + ' ' + t('records'), cx, cy + R * 0.18); }
      ctx.font = `500 ${Math.max(10, Math.round(R * 0.13))}px Inter,sans-serif`; ctx.fillStyle = '#F2B84B';
      ctx.fillText(sy ? `+ ${nf(sy)} ${t('synth')}` : '', cx, cy + R * 0.42);
      // orbiting dots
      ctx.fillStyle = 'rgba(234,240,248,.7)';
      for (let i = 0; i < 6; i++) { const a = ang * 1.4 + i * 1.047; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * R * 1.12, cy + Math.sin(a) * R * 0.42, 1.8, 0, 7); ctx.fill(); }
      ctx.textAlign = 'left';
      // ports
      for (const q of lay.pp) {
        const p = q.p, col = KCOL[p.kind] || '#34D3B5', on = p.enabled, hv = hover && hover.type === 'port' && hover.id === p.id, fl = flashPort[p.id] || 0;
        ctx.shadowColor = col; ctx.shadowBlur = on ? 10 + fl * 14 : 0;
        ctx.beginPath(); ctx.arc(q.x, q.y, q.r + (hv ? 2 : 0) + fl * 2, 0, 7);
        if (on) { ctx.fillStyle = col; ctx.fill(); } else { ctx.strokeStyle = '#93A1B5'; ctx.lineWidth = 1.5; ctx.stroke(); }
        ctx.shadowBlur = 0;
        ctx.font = `600 12px Inter,sans-serif`; ctx.fillStyle = on ? '#EAF0F8' : '#93A1B5';
        const sub = (on ? t('on') : t('off')), nm = clipTxt(ctx, portName(p), lay.labW - 8);
        ctx.fillText(nm, q.x + 14, q.y + (p.is_synthetic && !lay.tight ? -1 : 0) + 1);
        const nmW = ctx.measureText(nm).width;
        ctx.font = '500 10px Inter,sans-serif'; ctx.fillStyle = on ? col : '#93A1B5'; ctx.fillText(sub, q.x + 14 + nmW + 6, q.y + 1);
        if (p.is_synthetic) { const txt = t('synpill'); ctx.font = '600 9.5px Inter,sans-serif'; const w = ctx.measureText(txt).width + 12, tight = lay.tight, x = tight ? q.x + 14 + nmW + 6 + ctx.measureText(sub).width + 14 : q.x + 14, y = tight ? q.y - 7 : q.y + 6; ctx.setLineDash([3, 2]); ctx.strokeStyle = 'rgba(242,184,75,.7)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(x, y, w, 15, 8); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = '#F2B84B'; ctx.fillText(txt, x + 6, y + 11); }
        else if (p.items_total != null) { ctx.font = '500 10px Inter,sans-serif'; ctx.fillStyle = '#93A1B5'; ctx.fillText(nf(p.items_total), q.x + 14, q.y + 14); }
      }
      // stages
      for (const s of st) {
        const has = s.s.count != null, hv = hover && hover.type === 'stage' && hover.id === s.s.id, col = has ? '#34D3B5' : '#93A1B5';
        ctx.shadowColor = col; ctx.shadowBlur = has ? 12 : 0; ctx.beginPath(); ctx.arc(s.x, s.y, s.r + (hv ? 2 : 0), 0, 7);
        if (has) { ctx.fillStyle = col; ctx.fill(); } else { ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke(); } ctx.shadowBlur = 0;
        ctx.font = '700 13px Montserrat,Inter,sans-serif'; ctx.fillStyle = hv ? '#34D3B5' : '#EAF0F8'; ctx.fillText(stageName(s.s), s.x + 18, s.y - 2);
        ctx.font = has ? '600 12px Inter,sans-serif' : '500 11px Inter,sans-serif'; ctx.fillStyle = has ? '#EAF0F8' : '#93A1B5';
        ctx.fillText(has ? `${nf(s.s.count)} ${stageWhat(s.s)}` : t('nodata'), s.x + 18, s.y + 13);
      }
      // packets
      const list = RM ? still : packs, taken = [];
      for (const pk of list) {
        const col = pk.it.is_synthetic ? '#F2B84B' : KCOL[pk.it.kind] || '#34D3B5';
        ctx.lineWidth = 1.6; ctx.strokeStyle = col; ctx.globalAlpha = 0.5; ctx.beginPath(); for (let k = 0; k < 14; k++) { const o = bez(...pk.cv, Math.max(0, pk.t - k * 0.012)); k ? ctx.lineTo(...o) : ctx.moveTo(...o); } ctx.stroke(); ctx.globalAlpha = 1;
        const [x, y] = packPos(pk); ctx.fillStyle = '#fff'; ctx.shadowColor = col; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        pk._x = x; pk._y = y;
        if (RM || pk.t > 0.12 && pk.t < 0.7) { ctx.font = '500 10px Inter,sans-serif'; ctx.globalAlpha = RM ? 0.8 : Math.min(1, (pk.t - 0.12) * 8, (0.7 - pk.t) * 8); ctx.fillStyle = '#EAF0F8'; const lt = clipTxt(ctx, pk.it.title, 150), lw = ctx.measureText(lt).width, rc = [x + 7, y - 16, x + 7 + lw, y - 2]; if (!taken.some((o) => rc[0] < o[2] && rc[2] > o[0] && rc[1] < o[3] && rc[3] > o[1])) { taken.push(rc); ctx.fillText(lt, x + 7, y - 6); } ctx.globalAlpha = 1; }
      }
      for (const u of pulses) { const [x, y] = loopPos(u.u); ctx.fillStyle = '#fff'; ctx.shadowColor = '#34D3B5'; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 7); ctx.fill(); ctx.shadowBlur = 0; }
      if (!M && !err) { ctx.fillStyle = '#93A1B5'; ctx.font = '12px Inter,sans-serif'; ctx.textAlign = 'center'; ctx.fillText('…', W / 2, H / 2); ctx.textAlign = 'left'; }
      if (err) { ctx.fillStyle = '#FF6B6B'; ctx.font = '13px Inter,sans-serif'; ctx.textAlign = 'center'; ctx.fillText(t('failed'), W / 2, H / 2); ctx.textAlign = 'left'; }
      if (M && !lay.pp.length) { ctx.fillStyle = '#93A1B5'; ctx.font = '12px Inter,sans-serif'; ctx.fillText(t('noports'), 26, H / 2); }
    }

    function step(now) {
      const dt = last ? Math.min(80, now - last) : 16; last = now;
      ang += dt * 0.0004; breath += dt * 0.0022; flash *= 0.94; for (const k in flashPort) flashPort[k] *= 0.93;
      const act = M && M.activity && M.activity.items_7d;
      const interval = act ? clamp(2400 - 60 * act, 700, 2400) : 5200, dur = act ? clamp(3000 - 40 * act, 1800, 3000) : 5200;
      if (now >= nextLaunch && lay) { launch(); nextLaunch = now + interval; }
      for (let i = packs.length - 1; i >= 0; i--) { const p = packs[i]; p.t += dt / dur; if (p.t >= 1) { flash = 1; packs.splice(i, 1); if (lay && lay.stages.length && lay.stages[0].s.count != null) pulses.push({ u: 0 }); } }
      for (let i = pulses.length - 1; i >= 0; i--) { const u = pulses[i]; u.u += dt / 700; const idx = Math.floor(u.u - 1), n = lay.stages.length; if (idx >= n - 1 || (idx >= 1 && lay.stages[idx].s.count == null)) pulses.splice(i, 1); }
      draw(now);
    }
    const loop = (now) => { if (destroyed) return; if (!el.isConnected) { destroy(); return; } step(now); raf = requestAnimationFrame(loop); };
    const start = () => { if (raf || RM || !visible || document.hidden || destroyed) return; last = 0; raf = requestAnimationFrame(loop); };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; };
    const redraw = () => { if (RM || !raf) draw(performance.now()); };

    // hover and click
    function hit(x, y) {
      if (!lay) return null;
      for (const s of lay.stages) if (x >= s.x - 14 && x <= s.x + lay.sw && Math.abs(y - s.y) < 20) return { type: 'stage', id: s.s.id, s: s.s, x: s.x + 10, y: s.y };
      for (const pk of (RM ? still : packs)) if (pk._x != null && Math.hypot(pk._x - x, pk._y - y) < 11) return { type: 'item', it: pk.it, x: pk._x, y: pk._y };
      for (const q of lay.pp) if (x >= q.x - 10 && x <= q.x + lay.labW && Math.abs(y - q.y) < 13) return { type: 'port', id: q.p.id, p: q.p, x: q.x + 20, y: q.y };
      return null;
    }
    function tipHtml(h) {
      if (h.type === 'item') { const it = h.it, pp = lay.pp.find((q) => q.p.id === it.port); return `<b>${esc(it.title)}</b><span>${esc(t('port'))}: ${esc(pp ? portName(pp.p) : it.port)} · ${esc(T(KNAME[it.kind] || KNAME.open))}${it.is_synthetic ? ' · ' + esc(t('synpill')) : ''}<br>${esc(t('at'))}: ${esc(when(it.at) || t('unknown'))}</span>`; }
      if (h.type === 'port') { const p = h.p; return `<b>${esc(portName(p))}</b><span>${esc(T(KNAME[p.kind] || KNAME.open))} · ${esc(p.enabled ? t('on') : t('off'))}${p.is_synthetic ? ' · ' + esc(t('synpill')) : ''}<br>${esc(t('items'))}: ${p.items_total == null ? esc(t('unknown')) : nf(p.items_total)}<br>${esc(t('recent'))}: ${p.recent_7d == null ? esc(t('unknown')) : nf(p.recent_7d)}<br>${esc(t('lastrun'))}: ${esc(when(p.last_run) || t('never'))}${p.last_status ? ' (' + esc(p.last_status) + ')' : ''}</span>`; }
      const s = h.s; return `<b>${esc(stageName(s))}</b><span>${s.count == null ? esc(t('nodata')) + (s.reason ? ' (' + esc(s.reason) + ')' : '') : nf(s.count) + ' ' + esc(stageWhat(s))}<br>${esc(t('open'))}</span>`;
    }
    function onMove(ev) {
      const r = cv.getBoundingClientRect(); mx = ev.clientX - r.left; my = ev.clientY - r.top; const h = hit(mx, my); hover = h;
      cv.style.cursor = h && h.type === 'stage' ? 'pointer' : 'default';
      if (h) { tip.innerHTML = tipHtml(h); tip.classList.add('on'); const tw = tip.offsetWidth, th = tip.offsetHeight; tip.style.left = clamp(mx + 14, 4, W - tw - 4) + 'px'; tip.style.top = clamp(my - th - 8 < 4 ? my + 16 : my - th - 8, 4, H - th - 4) + 'px'; } else tip.classList.remove('on');
      if (RM) redraw();
    }
    const onLeave = () => { hover = null; tip.classList.remove('on'); if (RM) redraw(); };
    const onClick = (ev) => { const r = cv.getBoundingClientRect(), h = hit(ev.clientX - r.left, ev.clientY - r.top); if (h && h.type === 'stage') location.hash = h.s.href; };
    cv.addEventListener('pointermove', onMove); cv.addEventListener('pointerleave', onLeave); cv.addEventListener('click', onClick);

    const ro = new ResizeObserver(() => { if (layout()) { buildStill(); redraw(); } }); ro.observe(cvw);
    const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; visible ? start() : stop(); }); io.observe(root);
    const vis = () => (document.hidden ? stop() : start()); document.addEventListener('visibilitychange', vis);
    function apply(model) { M = model; err = null; setCaption(); if (layout()) { buildStill(); if (!raf) draw(performance.now()); } if (opts.onData) opts.onData(M); }
    async function refresh() { try { apply(await fetchModel()); } catch { if (!M) { err = true; setCaption(); draw(performance.now()); } } }
    let poll = 0;
    function destroy() { destroyed = true; stop(); ro.disconnect(); io.disconnect(); clearInterval(poll); document.removeEventListener('visibilitychange', vis); cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerleave', onLeave); cv.removeEventListener('click', onClick); }
    setCaption(); layout();
    if (M) apply(M); else refresh();
    if (!RM) { start(); poll = setInterval(() => { if (visible && !document.hidden) refresh(); }, 60000); }
    return { destroy, refresh, redraw };
  }

  window.PY = window.PY || {};
  PY.reactor = { mount };

  // ---- Big Picture page ----
  const BP = {
    head: ['Big Picture', 'Συνολική εικόνα'], sub: ['How Pythia works: collecting ports feed one core of records, which move through the recruitment loop. Counts and titles are real rows from this workspace.', 'Πώς λειτουργεί το Pythia: οι πηγές τροφοδοτούν έναν πυρήνα εγγραφών που κινείται στον κύκλο στρατολόγησης. Οι αριθμοί και οι τίτλοι είναι πραγματικές εγγραφές.'],
    ports: ['Collecting ports', 'Πηγές συλλογής'], stages: ['Loop stages', 'Στάδια κύκλου'],
    c_port: ['Port', 'Πηγή'], c_kind: ['Kind', 'Είδος'], c_state: ['State', 'Κατάσταση'], c_run: ['Last run', 'Τελευταία εκτέλεση'], c_items: ['Items', 'Στοιχεία'], c_status: ['Status', 'Κατάσταση εκτέλεσης'],
    c_stage: ['Stage', 'Στάδιο'], c_count: ['Count', 'Πλήθος'], c_why: ['Note', 'Σημείωση'],
    lg_on: ['enabled port', 'ενεργή πηγή'], lg_off: ['disabled port (hollow)', 'ανενεργή πηγή (κούφια)'], lg_ring: ['core ring: real (teal) vs synthetic (gold)', 'δακτύλιος πυρήνα: πραγματικά (τιρκουάζ) έναντι συνθετικών (χρυσό)'], lg_dash: ['dashed link: stage with no data yet', 'διακεκομμένη γραμμή: στάδιο χωρίς δεδομένα'],
    err: ['Could not load the big picture.', 'Δεν φορτώθηκε η συνολική εικόνα.'],
  };
  const b = (k) => BP[k][L()];
  function tables(M) {
    const dash = '<span class="none">—</span>';
    const pr = M.ports.map((p) => `<tr><td>${esc(portName(p))}${p.is_synthetic ? ' ' + PY.syn : ''}</td><td><span class="pill" style="color:${KCOL[p.kind]}">${esc(T(KNAME[p.kind] || KNAME.open))}</span></td><td>${esc(p.enabled ? t('on') : t('off'))}</td><td>${esc(when(p.last_run) || (p.kind === 'synthetic' || p.id === 'sources' ? '' : t('never'))) || dash}</td><td class="n">${p.items_total == null ? `<span class="none">${esc(t('unknown'))}</span>` : nf(p.items_total)}</td><td>${p.last_status ? esc(p.last_status) : dash}</td></tr>`).join('') || `<tr><td colspan="6" class="none">${esc(t('noports'))}</td></tr>`;
    const sr = M.stages.map((s) => `<tr><td><a href="${esc(s.href)}">${esc(stageName(s))}</a></td><td class="n">${s.count == null ? `<span class="none">${esc(t('nodata'))}</span>` : nf(s.count)}</td><td>${s.count == null ? `<span class="none">${esc(s.reason || '')}</span>` : esc(stageWhat(s))}</td></tr>`).join('');
    return `<div class="card"><h3>${esc(b('ports'))}</h3><table><tr><th>${esc(b('c_port'))}</th><th>${esc(b('c_kind'))}</th><th>${esc(b('c_state'))}</th><th>${esc(b('c_run'))}</th><th class="n">${esc(b('c_items'))}</th><th>${esc(b('c_status'))}</th></tr>${pr}</table></div>
    <div class="card"><h3>${esc(b('stages'))}</h3><table><tr><th>${esc(b('c_stage'))}</th><th class="n">${esc(b('c_count'))}</th><th>${esc(b('c_why'))}</th></tr>${sr}</table></div>`;
  }
  if (PY.register) PY.register('bigpicture', 'Big Picture', 1, 'Start', async () => {
    PY.shell('bigpicture', `${PY.head(b('head'), b('sub'))}<div id="bp-m"></div><div class="bp-legend" id="bp-lg"></div><div class="bp-tables" id="bp-t"></div><div id="bp-e"></div>`);
    const host = document.getElementById('bp-m'); if (!host) return;
    document.getElementById('bp-lg').innerHTML = `<span><i style="background:${KCOL.open}"></i>${esc(b('lg_on'))}</span><span><i class="off" style="color:#93A1B5"></i>${esc(b('lg_off'))}</span><span><i style="background:${KCOL.official}"></i>${esc(T(KNAME.official))}</span><span><i style="background:${KCOL.synthetic}"></i>${esc(T(KNAME.synthetic))}</span><span>${esc(b('lg_ring'))}</span><span>${esc(b('lg_dash'))}</span>`;
    try {
      const M = await fetchModel();
      document.getElementById('bp-t').innerHTML = tables(M);
      PY.reactor.mount(host, { data: M, height: Math.max(480, Math.min(640, 150 + M.ports.length * 38)) });
    } catch (e) { document.getElementById('bp-e').innerHTML = `<div class="banner">${esc(b('err'))} ${esc(e && e.message || '')}</div>`; }
  });
})();
