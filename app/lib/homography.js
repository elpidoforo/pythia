'use strict';
// Planar homography from point pairs (image pixels -> pitch metres), plain JS, no libraries.
// Method: direct linear transform with Hartley point normalisation (published maths: Hartley and Zisserman,
// "Multiple View Geometry", ch. 4), solved as the 8-parameter system (h33 = 1) by least squares through the normal
// equations with partial-pivot Gaussian elimination. Reimplemented from the maths only.
// Honesty: this returns abstain with a reason rather than a bad answer. With exactly 4 pairs the fit is exact, so the
// RMS error says nothing about mistyped points; that case is flagged (error_informative:false).

// Pitch size is a parameter. 105 x 68 m is the common recommended size and is only an ASSUMPTION unless the club measured its ground:
// Cypriot grounds differ, and a wrong size moves every mapped coordinate in a way the reprojection error cannot reveal (the error is
// measured against the size you typed). Fixed markings keep their laws-of-the-game size: centre circle radius 9.15 m, penalty box 16.5 m deep
// and 40.32 m wide, six-yard box 5.5 m deep and 18.32 m wide, penalty spot 11 m; all are centred on the goal.
const PITCH = { length: 105, width: 68, assumed: true };
const PITCH_LIMITS = { length: [90, 120], width: [45, 90] }; // wide bounds: the laws of the game allow 90-120 m by 45-90 m
const R = 9.15;
// pitchSize(length, width): validated size; a missing value falls back to the assumed default. Returns {length, width, assumed} or {error}.
function pitchSize(length, width) {
  const none = (v) => v == null || v === '';
  if (none(length) && none(width)) return { ...PITCH };
  const l = none(length) ? PITCH.length : Number(length), w = none(width) ? PITCH.width : Number(width);
  if (!fin(l) || !fin(w)) return { error: 'Pitch length and width must be numbers in metres.' };
  if (l < PITCH_LIMITS.length[0] || l > PITCH_LIMITS.length[1]) return { error: `Pitch length must be ${PITCH_LIMITS.length[0]} to ${PITCH_LIMITS.length[1]} m.` };
  if (w < PITCH_LIMITS.width[0] || w > PITCH_LIMITS.width[1]) return { error: `Pitch width must be ${PITCH_LIMITS.width[0]} to ${PITCH_LIMITS.width[1]} m.` };
  if (!(l > w)) return { error: 'Pitch length must be greater than width.' };
  return { length: +l.toFixed(2), width: +w.toFixed(2), assumed: l === PITCH.length && w === PITCH.width ? true : false };
}
function landmarksFor(length = PITCH.length, width = PITCH.width) {
  const L = [], cy = width / 2, cx = length / 2;
  const add = (id, label, x, y) => L.push({ id, label, x: +x.toFixed(2), y: +y.toFixed(2) });
  add('corner_tl', 'Corner flag, top-left', 0, 0); add('corner_tr', 'Corner flag, top-right', length, 0);
  add('corner_bl', 'Corner flag, bottom-left', 0, width); add('corner_br', 'Corner flag, bottom-right', length, width);
  add('halfway_top', 'Halfway line, top touchline', cx, 0); add('halfway_bottom', 'Halfway line, bottom touchline', cx, width);
  add('centre_spot', 'Centre spot', cx, cy);
  add('circle_n', 'Centre circle, top', cx, cy - R); add('circle_s', 'Centre circle, bottom', cx, cy + R);
  add('circle_w', 'Centre circle, left', cx - R, cy); add('circle_e', 'Centre circle, right', cx + R, cy);
  for (const [s, x0, dir] of [['l', 0, 1], ['r', length, -1]]) {
    const side = s === 'l' ? 'left' : 'right';
    add(`pen_${s}_goalline_top`, `Penalty box ${side}, goal-line top`, x0, cy - 20.16); add(`pen_${s}_goalline_bottom`, `Penalty box ${side}, goal-line bottom`, x0, cy + 20.16);
    add(`pen_${s}_corner_top`, `Penalty box ${side}, top corner`, x0 + dir * 16.5, cy - 20.16); add(`pen_${s}_corner_bottom`, `Penalty box ${side}, bottom corner`, x0 + dir * 16.5, cy + 20.16);
    add(`six_${s}_goalline_top`, `Six-yard box ${side}, goal-line top`, x0, cy - 9.16); add(`six_${s}_goalline_bottom`, `Six-yard box ${side}, goal-line bottom`, x0, cy + 9.16);
    add(`six_${s}_corner_top`, `Six-yard box ${side}, top corner`, x0 + dir * 5.5, cy - 9.16); add(`six_${s}_corner_bottom`, `Six-yard box ${side}, bottom corner`, x0 + dir * 5.5, cy + 9.16);
    add(`pen_${s}_spot`, `Penalty spot ${side}`, x0 + dir * 11, cy);
  }
  return L;
}
const landmarks = landmarksFor();
const LANDMARK_BY_ID = Object.fromEntries(landmarks.map(l => [l.id, l]));

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const isPt = (p) => Array.isArray(p) && p.length === 2 && fin(p[0]) && fin(p[1]);

// Hartley normalisation: centroid to origin, mean distance sqrt(2). Returns {T, pts}.
function normalise(pts) {
  const n = pts.length; let cx = 0, cy = 0; for (const p of pts) { cx += p[0]; cy += p[1]; } cx /= n; cy /= n;
  let md = 0; for (const p of pts) md += Math.hypot(p[0] - cx, p[1] - cy); md /= n;
  if (!(md > 1e-12)) return null;
  const s = Math.SQRT2 / md;
  return { T: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1], pts: pts.map(p => [s * (p[0] - cx), s * (p[1] - cy)]) };
}
function mul3(A, B) { const C = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j]; return C; }
function inv3(M) {
  const [a, b, c, d, e, f, g, h, i] = M, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  if (!fin(det) || Math.abs(det) < 1e-300) return null;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
// Solve M x = y (n x n) by Gaussian elimination with partial pivoting. Returns null when singular.
function solve(M, y) {
  const n = y.length, A = M.map((r, i) => [...r, y[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-10) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; if (f) for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = A[r][n]; for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k]; x[r] = s / A[r][r]; }
  return x;
}
// 2 * signed triangle area.
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
// A triple is "nearly collinear" when its area is tiny relative to its longest side squared.
function nearCollinear(a, b, c, tol = 0.02) {
  const l2 = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1]), Math.hypot(c[0] - a[0], c[1] - a[1])) ** 2;
  return !(l2 > 0) || Math.abs(orient(a, b, c)) / l2 < tol;
}
// Are there four points, no three collinear, in BOTH point sets? Needed for a unique homography.
function hasGeneralFour(src, dst) {
  const n = src.length, ok3 = (i, j, k) => !nearCollinear(src[i], src[j], src[k]) && !nearCollinear(dst[i], dst[j], dst[k]);
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) {
    if (!ok3(a, b, c)) continue;
    for (let d = c + 1; d < n; d++) if (ok3(a, b, d) && ok3(a, c, d) && ok3(b, c, d)) return true;
  }
  return false;
}
function applyHomography(H, p) {
  if (!Array.isArray(H) || H.length !== 9 || !isPt(p)) return null;
  const w = H[6] * p[0] + H[7] * p[1] + H[8];
  if (!fin(w) || Math.abs(w) < 1e-12) return null;
  const x = (H[0] * p[0] + H[1] * p[1] + H[2]) / w, y = (H[3] * p[0] + H[4] * p[1] + H[5]) / w;
  return fin(x) && fin(y) ? [x, y] : null;
}
const abstain = (reason, extra) => ({ abstain: true, reason, ...(extra || {}) });

// pointPairs: [{src:[x,y], dst:[X,Y]}] (or [[x,y],[X,Y]]). dst assumed metres, so rms_m is metres.
// opts.maxRmsM: reprojection gate in metres (default 1.0; a pragmatic gate, not a validated one).
function computeHomography(pointPairs, opts = {}) {
  const maxRms = opts.maxRmsM ?? 1.0;
  if (!Array.isArray(pointPairs)) return abstain('Landmark pairs missing.');
  const src = [], dst = [];
  for (const pr of pointPairs) {
    const s = Array.isArray(pr) ? pr[0] : pr && pr.src, d = Array.isArray(pr) ? pr[1] : pr && pr.dst;
    if (!isPt(s) || !isPt(d)) return abstain('Every pair needs finite numeric src and dst points.');
    src.push(s); dst.push(d);
  }
  const n = src.length;
  if (n < 4) return abstain(`Need at least 4 landmark pairs, got ${n}.`, { n });
  const seen = new Set(); for (const p of src) { const k = p[0] + ',' + p[1]; if (seen.has(k)) return abstain('Two landmarks share the same image point.', { n }); seen.add(k); }
  const seenD = new Set(); for (const p of dst) { const k = p[0] + ',' + p[1]; if (seenD.has(k)) return abstain('The same pitch point is used twice.', { n }); seenD.add(k); }
  if (!hasGeneralFour(src, dst)) return abstain('Landmarks are collinear or nearly so: need four points, no three on one line, in both the image and on the pitch.', { n });
  const ns = normalise(src), nd = normalise(dst);
  if (!ns || !nd) return abstain('Landmarks collapse to a single point.', { n });
  const M = Array.from({ length: 8 }, () => new Array(8).fill(0)), y = new Array(8).fill(0);
  const acc = (row, rhs) => { for (let i = 0; i < 8; i++) { y[i] += row[i] * rhs; for (let j = 0; j < 8; j++) M[i][j] += row[i] * row[j]; } };
  for (let i = 0; i < n; i++) {
    const [x, yy] = ns.pts[i], [u, v] = nd.pts[i];
    acc([x, yy, 1, 0, 0, 0, -u * x, -u * yy], u); acc([0, 0, 0, x, yy, 1, -v * x, -v * yy], v);
  }
  const h = solve(M, y);
  if (!h) return abstain('The landmark layout is degenerate (singular system).', { n });
  const Tinv = inv3(nd.T); if (!Tinv) return abstain('Normalisation failed.', { n });
  let H = mul3(mul3(Tinv, [...h, 1]), ns.T);
  if (!H.every(fin) || !fin(H[8]) || Math.abs(H[8]) < 1e-300) return abstain('Numerical failure while solving.', { n });
  const sc = H[8]; H = H.map(v => v / sc); // h33 = 1 where possible
  if (!inv3(H)) return abstain('The fitted transform is not invertible.', { n });
  // Physical sanity: the image-side denominator must not change sign over the landmarks (no point behind the camera plane).
  const ws = src.map(p => H[6] * p[0] + H[7] * p[1] + H[8]); if (!(ws.every(w => w > 0) || ws.every(w => w < 0))) return abstain('Landmarks straddle the horizon of the fitted transform: at least one pair is probably mismatched.', { n });
  // Orientation consistency: every well-formed triple must keep or flip its turn direction together. Catches swapped points.
  let pos = 0, neg = 0;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) {
    if (nearCollinear(src[a], src[b], src[c]) || nearCollinear(dst[a], dst[b], dst[c])) continue;
    if (orient(src[a], src[b], src[c]) * orient(dst[a], dst[b], dst[c]) > 0) pos++; else neg++;
  }
  if (pos && neg) return abstain('Landmark order is inconsistent between image and pitch (crossed or swapped pair).', { n, same_turn: pos, opposite_turn: neg });
  let se = 0, mx = 0; const errs = [];
  for (let i = 0; i < n; i++) { const m = applyHomography(H, src[i]); if (!m) return abstain('A landmark maps to infinity.', { n }); const e = Math.hypot(m[0] - dst[i][0], m[1] - dst[i][1]); errs.push(e); se += e * e; if (e > mx) mx = e; }
  const rms = Math.sqrt(se / n);
  if (rms > maxRms) return abstain(`Reprojection error ${rms.toFixed(2)} m RMS is above the ${maxRms} m gate: re-check the clicked or typed landmark positions.`, { n, rms_m: rms, max_err_m: mx, per_point_err_m: errs });
  const informative = n > 4;
  return { ok: true, H, n, rms_m: rms, max_err_m: mx, per_point_err_m: errs, error_informative: informative, max_rms_m: maxRms,
    warnings: informative ? [] : ['Exactly 4 pairs fit exactly, so the RMS error is about zero whatever you typed. Add a fifth landmark to get a real check.'] };
}
// offPitch(point, size, margin): where a mapped point sits relative to the touch and goal lines. outside_m is the distance to the
// pitch rectangle (0 when inside). A point is in_bounds when it is on or inside the lines.
function offPitch(pt, size = PITCH, margin = 0) {
  if (!isPt(pt)) return { in_bounds: null, outside_m: null, off_pitch: null };
  const dx = Math.max(0 - pt[0], 0, pt[0] - size.length), dy = Math.max(0 - pt[1], 0, pt[1] - size.width), d = Math.hypot(dx, dy);
  return { in_bounds: d === 0, outside_m: +d.toFixed(2), off_pitch: d > margin };
}
module.exports = { computeHomography, applyHomography, invert: inv3, landmarks, landmarksFor, pitchSize, offPitch, PITCH_LIMITS, LANDMARK_BY_ID, PITCH };
