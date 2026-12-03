/* Pythia Home hero: a cinematic funnel of record particles over a glowing pitch, fed by source cards on the left and feeding output cards on the right.
   Technique follows the Nemesis cinema engine (GPU points, additive light, a 2D overlay for beams and HUD) written from scratch with no dependency.
   Everything drawn here is decoration: the real numbers sit on the DOM cards and in the HUD line, which is passed in from the API.
   Modes: WebGL (thousands of particles, motion computed in the vertex shader) and a lean 2D canvas fallback. Reduced motion draws one still frame. */
(function () {
  'use strict';
  const reduce = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const COL = { teal: [0.365, 0.941, 0.824], blue: [0.431, 0.659, 1], violet: [0.655, 0.545, 0.98], amber: [0.949, 0.722, 0.294], green: [0.357, 0.878, 0.541], rose: [1, 0.478, 0.612] };
  const css = (c, a) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
  const LANE_COLS = [COL.blue, COL.violet, COL.teal, COL.amber, COL.blue, COL.green, COL.violet, COL.rose]; // 3 in, 5 out, same order as the cards
  const NLANE = 8, FLOOR = -1.25, TOP = 1.25, NECK = -0.65;
  let seed0 = 20261203; const rnd = () => { seed0 |= 0; seed0 = (seed0 + 0x6D2B79F5) | 0; let t = Math.imul(seed0 ^ (seed0 >>> 15), 1 | seed0); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  /* The same projection the shader uses, so beams and lanes meet the funnel exactly. */
  function proj(p, yaw, tilt) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw); let x = cy * p[0] + sy * p[2], y = p[1], z = -sy * p[0] + cy * p[2];
    const ct = Math.cos(tilt), st = Math.sin(tilt); const y2 = ct * y - st * z, z2 = st * y + ct * z;
    const s = 3.4 / (3.4 + z2); return [x * s, y2 * s, s];
  }
  /* Pitch lines (105 x 68 style proportions) as segments on the floor plane y = FLOOR. */
  function pitchSegs() {
    const L = 1.9, W = 1.2, out = [], seg = (a, b, c, d) => out.push(a, FLOOR, b, c, FLOOR, d);
    seg(-L, -W, L, -W); seg(L, -W, L, W); seg(L, W, -L, W); seg(-L, W, -L, -W); seg(0, -W, 0, W);
    [-1, 1].forEach((k) => { seg(k * L, -0.55, k * (L - 0.62), -0.55); seg(k * (L - 0.62), -0.55, k * (L - 0.62), 0.55); seg(k * (L - 0.62), 0.55, k * L, 0.55); seg(k * L, -0.26, k * (L - 0.22), -0.26); seg(k * (L - 0.22), -0.26, k * (L - 0.22), 0.26); seg(k * (L - 0.22), 0.26, k * L, 0.26); });
    const n = 56; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, b = (i + 1) / n * 6.2832; seg(Math.cos(a) * 0.3, Math.sin(a) * 0.3, Math.cos(b) * 0.3, Math.sin(b) * 0.3); }
    return new Float32Array(out);
  }
  function ringSegs(y, n) { const o = []; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, b = (i + 1) / n * 6.2832; o.push(Math.cos(a), y, Math.sin(a), Math.cos(b), y, Math.sin(b)); } return new Float32Array(o); }

  const VS_COMMON = `
    precision highp float;
    uniform float uYaw, uTilt, uScale, uDpr; uniform vec2 uRes, uCenter;
    vec2 proj(vec3 p, out float s) {
      float cy = cos(uYaw), sy = sin(uYaw); p = vec3(cy * p.x + sy * p.z, p.y, -sy * p.x + cy * p.z);
      float ct = cos(uTilt), st = sin(uTilt); p = vec3(p.x, ct * p.y - st * p.z, st * p.y + ct * p.z);
      s = 3.4 / (3.4 + p.z); return vec2(p.x, p.y) * s;
    }
    vec4 toClip(vec2 px) { return vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0); }`;
  const VS_PTS = VS_COMMON + `
    attribute vec4 aA; attribute vec4 aB;
    uniform float uT, uIntro, uPoint, uAlpha; uniform vec4 uLane[8]; uniform vec3 uLaneC[8]; uniform float uBoost[8];
    varying vec3 vC; varying float vA;
    const float PI = 3.14159265;
    void main() {
      float kind = aB.x; vec2 px; float size; vec3 col; float alpha;
      if (kind < 1.5) {
        float u; vec3 p;
        if (kind < 0.5) { u = fract(aA.y + uT * 0.04 * aA.z); float r = (0.13 + 1.37 * pow(1.0 - u, 1.8)) * (0.82 + 0.3 * aA.w); float ang = aA.x + uT * (0.22 + 2.3 * u * u); p = vec3(cos(ang) * r, ${TOP.toFixed(2)} - u * 1.9, sin(ang) * r); }
        else { float v = fract(aA.y + uT * 0.14 * aA.z); float r = (0.025 + 0.02 * aA.w) * (1.0 + v * 3.0); float ang = aA.x + uT * 6.0; p = vec3(cos(ang) * r, ${NECK.toFixed(2)} - v * 0.6, sin(ang) * r); u = 0.96; }
        vec3 sc = normalize(vec3(sin(aA.x * 3.1 + aB.y * 9.0), cos(aB.z * 12.0) * 0.8, sin(aA.x * 1.7 + aB.z * 7.0))) * (2.2 + 2.6 * aB.y);
        float k = clamp(uIntro / 2.2 * 1.5 - aB.y * 0.5, 0.0, 1.0); k = k * k * (3.0 - 2.0 * k); p = mix(sc, p, k);
        float s; vec2 q = proj(p, s); px = uCenter + vec2(q.x, -q.y) * uScale;
        size = (0.9 + 2.0 * aB.z + 2.6 * u * u) * s;
        col = mix(vec3(0.365, 0.941, 0.824), vec3(0.62, 0.55, 0.98), smoothstep(0.0, 0.55, u)); col = mix(col, vec3(0.95, 0.72, 0.29), smoothstep(0.6, 0.92, u)); col = mix(col, vec3(1.0), smoothstep(0.94, 1.0, u));
        alpha = (kind < 0.5 ? 1.0 : 0.45) * (0.30 + 0.7 * aB.z) * (0.25 + 0.75 * k) * (0.55 + 0.45 * sin(uT * 2.0 + aB.y * 50.0)) * (0.55 + 0.9 * u * u * u);
      } else {
        int lane = int(aB.w + 0.5); vec4 L = uLane[lane]; float bst = uBoost[lane];
        float u = fract(aA.y + uT * (0.09 + 0.06 * aA.z)); float xm = (L.x + L.z) * 0.5, a = 1.0 - u;
        vec2 pos = vec2(a * a * a * L.x + 3.0 * a * a * u * xm + 3.0 * a * u * u * xm + u * u * u * L.z, a * a * a * L.y + 3.0 * a * a * u * L.y + 3.0 * a * u * u * L.w + u * u * u * L.w);
        pos.y += (aA.w - 0.5) * 7.0 * sin(PI * u); px = pos; size = (1.5 + 2.0 * aB.z) * (1.0 + 0.8 * bst);
        col = uLaneC[lane]; alpha = sin(PI * u) * (0.45 + 0.55 * aB.z) * (0.45 + 0.9 * bst) * clamp((uIntro - 2.0) / 1.0, 0.0, 1.0);
      }
      gl_Position = toClip(px); gl_PointSize = max(1.0, size * uPoint * uDpr); vC = col; vA = alpha * uAlpha;
    }`;
  const FS_PTS = `precision mediump float; varying vec3 vC; varying float vA; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(1.0 - clamp(d, 0.0, 1.0), 2.0); gl_FragColor = vec4(vC * vA * a, vA * a); }`;
  const VS_LINE = VS_COMMON + `attribute vec3 aP; uniform vec3 uS; uniform float uOffY; void main() { float s; vec2 q = proj(aP * uS + vec3(0.0, uOffY, 0.0), s); gl_Position = toClip(uCenter + vec2(q.x, -q.y) * uScale); }`;
  const FS_LINE = `precision mediump float; uniform vec3 uCol; uniform float uAl; void main() { gl_FragColor = vec4(uCol * uAl, uAl); }`;

  function mount(stage, o) {
    o = o || {};
    const cv2 = stage.querySelector('canvas.hm-cv'); if (!cv2) return null;
    const ctx = cv2.getContext('2d');
    const narrow0 = stage.getBoundingClientRect().width < 860;
    const NF = narrow0 ? 3600 : 9000, NS = NLANE * (narrow0 ? 60 : 130), NPART = NF + NS;
    stage.classList.add('hm-gl');
    let seen = false; try { seen = sessionStorage.getItem('pythia_hero_seen') === '1'; } catch { /* private mode */ }
    const still = reduce();
    let introT = (seen || still) ? 3.4 : 0, tStart = performance.now(), W = 0, H = 0, raf = 0, vis = true, off = false;
    const dpr = Math.min(1.75, window.devicePixelRatio || 1), narrow = () => W < 860;
    if (!seen && !still) { stage.classList.add('hm-pre'); try { sessionStorage.setItem('pythia_hero_seen', '1'); } catch { /* private mode */ } setTimeout(() => stage.classList.remove('hm-pre'), 350); }
    const stats = (window.__PYHERO = { mode: 'init', n: NF, avgMs: 0, frames: 0, intro: !seen && !still });

    /* ---- particle attributes ---- */
    const A = new Float32Array(NPART * 4), B = new Float32Array(NPART * 4);
    for (let i = 0; i < NF; i++) { A.set([rnd() * 6.2832, rnd(), 0.6 + rnd() * 0.8, rnd()], i * 4); B.set([rnd() < 0.025 ? 1 : 0, rnd(), rnd(), 0], i * 4); }
    for (let i = 0; i < NS; i++) { const j = NF + i; A.set([rnd() * 6.2832, rnd(), 0.6 + rnd() * 0.8, rnd()], j * 4); B.set([2, rnd(), rnd(), Math.floor(i / (NS / NLANE))], j * 4); }

    /* ---- scene state ---- */
    const lanes = [], boost = new Float32Array(NLANE), boostT = new Float32Array(NLANE); let core = { x: 0, y: 0, scale: 100 }, hoverAt = -99, hoverLane = -1, mx = 0, my = 0, smx = 0, smy = 0;
    const cards = Array.from(stage.querySelectorAll('.hm-src, .hm-out'));
    cards.forEach((el, i) => { el.addEventListener('pointerenter', () => { boostT[i] = 1; hoverLane = i; hoverAt = (performance.now() - tStart) / 1000; }); el.addEventListener('pointerleave', () => { boostT[i] = 0; if (hoverLane === i) hoverLane = -1; }); });
    const view = (t) => ({ yaw: 0.32 * Math.sin(t * 0.11) + smx * 0.3, tilt: 0.46 + smy * 0.08 });
    function measure() {
      const sr = stage.getBoundingClientRect(); W = sr.width; H = sr.height;
      [cv2, glc].forEach((c) => { if (!c) return; c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; });
      const ce = stage.querySelector('.hm-core'); if (!ce) return; const cr = ce.getBoundingClientRect();
      const sc = Math.min(cr.width / 3.0, cr.height * 1.0 / 2.7); core = { x: cr.left - sr.left + cr.width / 2, y: cr.top - sr.top + cr.height / 2 - 0.03 * cr.height, scale: sc, w: cr.width, h: cr.height };
      const v = view(0), top = proj([-1.35, TOP, 0], v.yaw, v.tilt), out = proj([0.7, FLOOR, 0.0], v.yaw, v.tilt);
      lanes.length = 0;
      cards.forEach((el, i) => { const r = el.getBoundingClientRect(), isIn = el.classList.contains('hm-src'), cy = r.top - sr.top + r.height / 2;
        if (isIn) lanes.push([r.right - sr.left, cy, core.x + top[0] * sc, core.y - top[1] * sc + (i - 1) * 5]);
        else lanes.push([core.x + out[0] * sc, core.y - out[1] * sc + (i - 4) * 4, r.left - sr.left, cy]); });
      while (lanes.length < NLANE) lanes.push([0, 0, 0, 0]);
      if (gl) gl.viewport(0, 0, glc.width, glc.height);
    }

    /* ---- WebGL ---- */
    let gl = null, glc = null, pp = null, lp = null, U = {}, UL = {}, bufs = {}, lines = {};
    function initGL() {
      glc = document.createElement('canvas'); glc.className = 'hm-glc'; glc.setAttribute('aria-hidden', 'true'); stage.insertBefore(glc, cv2);
      gl = glc.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' });
      if (!gl) { glc.remove(); glc = null; return false; }
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const prog = (v, f) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, v)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
      pp = prog(VS_PTS, FS_PTS); lp = prog(VS_LINE, FS_LINE);
      const un = (p, names) => { const r = {}; names.forEach((n) => { r[n] = gl.getUniformLocation(p, n); }); return r; };
      U = un(pp, ['uYaw', 'uTilt', 'uScale', 'uDpr', 'uRes', 'uCenter', 'uT', 'uIntro', 'uPoint', 'uAlpha', 'uLane', 'uLaneC', 'uBoost']);
      UL = un(lp, ['uYaw', 'uTilt', 'uScale', 'uDpr', 'uRes', 'uCenter', 'uS', 'uOffY', 'uCol', 'uAl']);
      const mk = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
      bufs = { A: mk(A), B: mk(B) };
      const ps = pitchSegs(), rg = ringSegs(0, 64), rim = ringSegs(TOP, 72);
      lines = { pitch: [mk(ps), ps.length / 3], ring: [mk(rg), rg.length / 3], rim: [mk(rim), rim.length / 3] };
      glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); goFallback(); });
      return true;
    }
    function goFallback() { if (glc) { glc.remove(); glc = null; } gl = null; stats.mode = 'canvas2d'; stage.classList.add('hm-2d'); }
    const laneArr = new Float32Array(NLANE * 4), laneC = new Float32Array(NLANE * 3);
    LANE_COLS.forEach((c, i) => laneC.set(c, i * 3));
    let drawN = NF;

    function drawGL(t) {
      const v = view(t); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      const common = (u) => { gl.uniform1f(u.uYaw, v.yaw); gl.uniform1f(u.uTilt, v.tilt); gl.uniform1f(u.uScale, core.scale); gl.uniform1f(u.uDpr, dpr); gl.uniform2f(u.uRes, W, H); gl.uniform2f(u.uCenter, core.x, core.y); };
      // pitch, rim rings, pulse rings
      gl.useProgram(lp); common(UL);
      const aP = gl.getAttribLocation(lp, 'aP'); const bindL = (l) => { gl.bindBuffer(gl.ARRAY_BUFFER, l[0]); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0); };
      const introK = Math.min(1, introT / 2.2);
      gl.uniform3f(UL.uS, 1, 1, 1); gl.uniform1f(UL.uOffY, 0); gl.uniform3f(UL.uCol, 0.365, 0.941, 0.824); gl.uniform1f(UL.uAl, 0.34 * introK); bindL(lines.pitch); gl.drawArrays(gl.LINES, 0, lines.pitch[1]);
      [0, 0.25, 0.5, 0.75].forEach((f) => { const u = f, r = 0.13 + 1.37 * Math.pow(1 - u, 1.8); gl.uniform3f(UL.uS, r, 1, r); gl.uniform1f(UL.uOffY, TOP - u * 1.9 - TOP); gl.uniform1f(UL.uAl, (0.28 - 0.18 * u) * introK); gl.uniform3f(UL.uCol, 0.62, 0.55, 0.98); bindL(lines.rim); gl.drawArrays(gl.LINES, 0, lines.rim[1]); });
      const ringAt = (k, al, col) => { gl.uniform3f(UL.uS, k, 1, k * 0.62); gl.uniform1f(UL.uOffY, FLOOR); gl.uniform1f(UL.uAl, al); gl.uniform3f(UL.uCol, col[0], col[1], col[2]); bindL(lines.ring); const n = lines.ring[1]; gl.drawArrays(gl.LINES, 0, n); };
      if (introT > 2.0) { for (let i = 0; i < 3; i++) { const ph = ((t * 0.28 + i / 3) % 1); ringAt(0.2 + ph * 1.7, (1 - ph) * 0.5, COL.teal); }
        const hp = (t - hoverAt); if (hp > 0 && hp < 1.4 && hoverAt > 0) { const lc = LANE_COLS[Math.max(0, hoverLane)] || COL.teal; ringAt(0.15 + hp * 1.9, (1 - hp / 1.4) * 0.9, lc); } }
      gl.disableVertexAttribArray(aP);
      // particles: a wide dim pass for glow, then the sharp pass
      gl.useProgram(pp); common(U); gl.uniform1f(U.uT, t); gl.uniform1f(U.uIntro, introT);
      laneArr.fill(0); lanes.forEach((l, i) => laneArr.set(l, i * 4)); gl.uniform4fv(U.uLane, laneArr); gl.uniform3fv(U.uLaneC, laneC); gl.uniform1fv(U.uBoost, boost);
      const aA = gl.getAttribLocation(pp, 'aA'), aB = gl.getAttribLocation(pp, 'aB');
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.A); gl.enableVertexAttribArray(aA); gl.vertexAttribPointer(aA, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.B); gl.enableVertexAttribArray(aB); gl.vertexAttribPointer(aB, 4, gl.FLOAT, false, 0, 0);
      gl.uniform1f(U.uPoint, 4.2); gl.uniform1f(U.uAlpha, 0.09); gl.drawArrays(gl.POINTS, 0, drawN);
      gl.uniform1f(U.uPoint, 1.0); gl.uniform1f(U.uAlpha, 1.0); gl.drawArrays(gl.POINTS, 0, drawN); gl.drawArrays(gl.POINTS, NF, NS);
      gl.uniform1f(U.uPoint, 3.2); gl.uniform1f(U.uAlpha, 0.28); gl.drawArrays(gl.POINTS, NF, NS);
      gl.disableVertexAttribArray(aA); gl.disableVertexAttribArray(aB);
    }

    /* ---- 2D fallback: a lean funnel with the same projection ---- */
    const F2 = Array.from({ length: 1800 }, () => ({ a: rnd() * 6.2832, s: rnd(), v: 0.6 + rnd() * 0.8, j: rnd(), z: rnd() }));
    function draw2DFallback(t) {
      const v = view(t), k = Math.min(1, introT / 2.2);
      ctx.globalCompositeOperation = 'lighter';
      const line = (a, b, c, al) => { const p = proj(a, v.yaw, v.tilt), q = proj(b, v.yaw, v.tilt); ctx.strokeStyle = css(c, al); ctx.beginPath(); ctx.moveTo(core.x + p[0] * core.scale, core.y - p[1] * core.scale); ctx.lineTo(core.x + q[0] * core.scale, core.y - q[1] * core.scale); ctx.stroke(); };
      const ps = pitchSegs(); ctx.lineWidth = 1; for (let i = 0; i < ps.length; i += 6) line([ps[i], ps[i + 1], ps[i + 2]], [ps[i + 3], ps[i + 4], ps[i + 5]], COL.teal, 0.3 * k);
      F2.forEach((p) => { const u = (p.s + t * 0.04 * p.v) % 1, r = (0.13 + 1.37 * Math.pow(1 - u, 1.8)) * (0.82 + 0.3 * p.j), an = p.a + t * (0.22 + 2.3 * u * u), q = proj([Math.cos(an) * r, TOP - u * 1.9, Math.sin(an) * r], v.yaw, v.tilt);
        const c = u > 0.7 ? COL.amber : u > 0.3 ? COL.violet : COL.teal; ctx.fillStyle = css(c, (0.25 + 0.6 * p.z) * k); const s = (1 + 2.2 * u * u + p.z) * q[2]; ctx.fillRect(core.x + q[0] * core.scale - s / 2, core.y - q[1] * core.scale - s / 2, s, s); });
      lanes.forEach((l, i) => { if (i >= cards.length) return; for (let j = 0; j < 14; j++) { const u = ((j / 14) + t * 0.09 + i * 0.07) % 1, xm = (l[0] + l[2]) / 2, a = 1 - u; const x = a * a * a * l[0] + 3 * a * a * u * xm + 3 * a * u * u * xm + u * u * u * l[2], y = a * a * a * l[1] + 3 * a * a * u * l[1] + 3 * a * u * u * l[3] + u * u * u * l[3]; ctx.fillStyle = css(LANE_COLS[i], Math.sin(u * Math.PI) * 0.8 * k); ctx.fillRect(x - 1.5, y - 1.5, 3, 3); } });
      ctx.globalCompositeOperation = 'source-over';
    }

    /* ---- 2D overlay: beams, bezel ticks, lettering, HUD line, scan sweep ---- */
    const word = o.word || 'PYTHIA', counts = o.counts || [];
    function overlay(t) {
      const sc = core.scale, cx = core.x, cy = core.y;
      // beams: hairlines under the particles, brighter when a card is hovered
      lanes.forEach((l, i) => { if (i >= cards.length) return; const xm = (l[0] + l[2]) / 2, b = boost[i]; const g = ctx.createLinearGradient(l[0], 0, l[2], 0); const c = LANE_COLS[i]; g.addColorStop(0, css(c, 0.08 + 0.4 * b)); g.addColorStop(0.5, css(c, 0.26 + 0.5 * b)); g.addColorStop(1, css(c, 0.08 + 0.4 * b));
        ctx.strokeStyle = g; ctx.lineWidth = 1 + 1.4 * b; ctx.globalAlpha = Math.min(1, Math.max(0, (introT - 1.6) / 0.9)); ctx.beginPath(); ctx.moveTo(l[0], l[1]); ctx.bezierCurveTo(xm, l[1], xm, l[3], l[2], l[3]); ctx.stroke(); ctx.globalAlpha = 1; });
      // bezel: two rings of ticks turning against each other
      const R = Math.min(core.w * 0.5, core.h * 0.5) * 0.96, bi = Math.min(1, introT / 2.4);
      ctx.save(); ctx.translate(cx, cy + core.h * 0.01); ctx.scale(1, 0.9); ctx.lineWidth = 1;
      for (let ring = 0; ring < 2; ring++) { const rr = R * (ring ? 0.93 : 1), n = ring ? 90 : 60, dir = ring ? -1 : 1; for (let i = 0; i < n; i++) { const a = i / n * 6.2832 + dir * t * (ring ? 0.03 : 0.05), len = (i % 5 === 0 ? 9 : 4) * (ring ? 0.8 : 1); ctx.strokeStyle = `rgba(150,200,255,${(i % 5 === 0 ? 0.34 : 0.14) * bi})`; ctx.beginPath(); ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); ctx.lineTo(Math.cos(a) * (rr - len), Math.sin(a) * (rr - len)); ctx.stroke(); } }
      ctx.lineWidth = 2; [[0.4, 1.1, COL.teal], [2.9, 0.8, COL.violet], [4.6, 0.6, COL.amber]].forEach(([a0, span, c], i) => { ctx.strokeStyle = css(c, 0.5 * bi); ctx.beginPath(); ctx.arc(0, 0, R * 1.035, a0 + t * (0.12 + i * 0.04) * (i % 2 ? -1 : 1), a0 + span + t * (0.12 + i * 0.04) * (i % 2 ? -1 : 1)); ctx.stroke(); });
      ctx.restore();
      // arc lettering that draws in letter by letter, with a glow
      const reveal = Math.min(1, Math.max(0, (introT - 1.1) / 1.7)) * word.length; ctx.save(); ctx.translate(cx, cy); ctx.font = `800 ${Math.max(13, Math.round(sc * 0.2))}px Montserrat, Inter, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const span = 0.27 * word.length, rad = Math.min(core.h * 0.5, R) * 0.95 + 4; ctx.shadowColor = 'rgba(93,240,210,.9)'; ctx.shadowBlur = 16;
      [...word].forEach((ch, i) => { const al = Math.min(1, Math.max(0, reveal - i)); if (!al) return; const a = -Math.PI / 2 - span / 2 + (i + 0.5) * (span / word.length); ctx.save(); ctx.rotate(a + Math.PI / 2); ctx.translate(0, -rad); ctx.fillStyle = `rgba(214,244,238,${0.95 * al})`; ctx.fillText(ch, 0, 0); ctx.restore(); });
      ctx.restore();
      // HUD line under the pitch: real numbers from the API, counting up
      const hk = Math.min(1, Math.max(0, (introT - 1.6) / 1.4)), parts = counts.filter((c) => c && c.n != null).map((c) => `${Math.round(c.n * hk).toLocaleString()} ${c.label}`);
      if (parts.length) { ctx.save(); ctx.font = `600 ${Math.max(11, Math.round(sc * 0.085))}px ui-monospace, Menlo, Consolas, monospace`; ctx.textAlign = 'center'; ctx.fillStyle = `rgba(170,215,230,${0.9 * hk})`; ctx.fillText(parts.join('  ·  '), cx, Math.min(H - 14, cy + core.h * 0.5 + 4)); ctx.restore(); }
      // scan sweep: a soft band that crosses the stage every few seconds
      const per = 11, ph = ((t - 3) % per) / per; if (t > 3 && ph < 0.4) { const x = (ph / 0.4) * (W + 240) - 120, g = ctx.createLinearGradient(x - 90, 0, x + 90, 0); g.addColorStop(0, 'rgba(93,240,210,0)'); g.addColorStop(0.5, 'rgba(93,240,210,.07)'); g.addColorStop(1, 'rgba(93,240,210,0)'); ctx.fillStyle = g; ctx.fillRect(x - 90, 0, 180, H); }
    }

    /* ---- loop with adaptive quality ---- */
    let last = 0, ema = 16, slow = 0;
    function frame(now) {
      raf = 0; if (off) return; if (!stage.isConnected) return destroy();
      const dt = last ? now - last : 16; last = now; const t = still ? 5 : (now - tStart) / 1000; introT = still || seen ? 3.4 : Math.min(3.4, Math.max(introT, t));
      ema = ema * 0.9 + dt * 0.1; stats.avgMs = Math.round(ema * 10) / 10; stats.frames++;
      if (!still) { if (ema > 24 && ++slow > 30 && drawN > 2200) { drawN = Math.round(drawN * 0.75); slow = 0; stats.n = drawN; } else if (ema <= 24) slow = 0; }
      smx += (mx - smx) * 0.05; smy += (my - smy) * 0.05; for (let i = 0; i < NLANE; i++) boost[i] += (boostT[i] - boost[i]) * 0.12;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      if (gl) { try { drawGL(t); } catch (e) { console.warn('hero gl failed', e); goFallback(); } } else draw2DFallback(t);
      overlay(t);
      if (vis && !still && !document.hidden) raf = requestAnimationFrame(frame);
    }
    const kick = () => { if (!raf && !off && stage.isConnected) { last = 0; raf = requestAnimationFrame(frame); } };
    let ok = false; try { ok = initGL(); } catch (e) { console.warn('hero webgl unavailable', e); if (glc) { glc.remove(); glc = null; } gl = null; }
    stats.mode = ok ? 'webgl' : 'canvas2d'; if (!ok) stage.classList.add('hm-2d');
    const ro = new ResizeObserver(() => { measure(); kick(); if (still) frame(performance.now()); }); ro.observe(stage);
    const io = new IntersectionObserver((es) => { vis = es[0].isIntersecting; if (vis) kick(); }); io.observe(stage);
    const onVis = () => kick(); document.addEventListener('visibilitychange', onVis);
    const onMove = (e) => { const r = stage.getBoundingClientRect(); mx = ((e.clientX - r.left) / r.width - 0.5) * 2; my = ((e.clientY - r.top) / r.height - 0.5) * 2; };
    const onLeave = () => { mx = 0; my = 0; };
    const onClick = (e) => { if (e.target.closest && e.target.closest('a')) return; if (introT < 3.4) { tStart = performance.now() - 3400; introT = 3.4; stage.classList.remove('hm-pre'); } };
    stage.addEventListener('pointermove', onMove); stage.addEventListener('pointerleave', onLeave); stage.addEventListener('click', onClick);
    function destroy() { off = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', onVis); stage.removeEventListener('pointermove', onMove); stage.removeEventListener('pointerleave', onLeave); stage.removeEventListener('click', onClick); if (glc) { const ext = gl && gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); glc.remove(); } stage.classList.remove('hm-gl', 'hm-pre', 'hm-2d'); }
    measure(); kick(); if (still) frame(performance.now());
    return { destroy, redraw() { measure(); kick(); } };
  }
  window.PYHERO = { mount };
})();
