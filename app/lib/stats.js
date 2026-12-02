'use strict';
const { quantile } = require('./util');
// Ridge regression via normal equations (tiny feature counts). X rows include intercept column.
function ridge(X, y, lambda = 1) {
  const p = X[0].length, A = Array.from({ length: p }, () => new Array(p + 1).fill(0));
  for (let i = 0; i < X.length; i++) for (let a = 0; a < p; a++) { for (let b = 0; b < p; b++) A[a][b] += X[i][a] * X[i][b]; A[a][p] += X[i][a] * y[i]; }
  for (let a = 1; a < p; a++) A[a][a] += lambda;
  for (let c = 0; c < p; c++) { let m = c; for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[m][c])) m = r; [A[c], A[m]] = [A[m], A[c]]; for (let r = 0; r < p; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k]; } }
  return A.map((row, i) => row[p] / row[i]);
}
const dot = (w, x) => w.reduce((s, v, i) => s + v * x[i], 0);
// Split-conformal half-width: finite-sample corrected quantile of |residuals| on a calibration set.
function conformalHalfWidth(absRes, alpha = 0.1) {
  if (!absRes.length) return null; const s = [...absRes].sort((a, b) => a - b);
  const k = Math.min(s.length - 1, Math.ceil((s.length + 1) * (1 - alpha)) - 1); return s[k];
}
const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
module.exports = { ridge, dot, conformalHalfWidth, mean, quantile };
