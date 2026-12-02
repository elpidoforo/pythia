'use strict';
// Season-specific youth match formats (F29). Pure functions, no database.
// RULES
//  * A match length is never defaulted, guessed or carried over from another season or category. If no rule is stored for the season and category the answer is
//    'unknown: no rule for this season/category' and no share is computed.
//  * Season and category are verified (parsed and matched) before any share is computed.
//  * played-share = played minutes / match length. It is refused when the length is unknown. Minutes above the length are flagged, not shown as a share.
//  * A user may supply an assumed length for one calculation only when no rule exists; the result is labelled as an assumption.
const UNKNOWN = 'unknown: no rule for this season/category';
const LENGTH_MIN = 10, LENGTH_MAX = 120; // sanity bounds for an entered length, not defaults
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

// '2018/19', '2018-19', '2018/2019' (also en dash) -> '2018/19'. The second year must follow the first. Anything else -> null.
function normSeason(s) {
  const m = /^(\d{4})\s*[\/\-‐-―]\s*(\d{2}|\d{4})$/.exec(clean(s)); if (!m) return null;
  const a = Number(m[1]), b = m[2].length === 4 ? Number(m[2]) : Math.floor(a / 100) * 100 + Number(m[2]);
  return b === a + 1 || (m[2].length === 2 && Number(m[2]) === (a + 1) % 100) ? `${a}/${String((a + 1) % 100).padStart(2, '0')}` : null;
}
// 'U15', 'u-15', 'Under 15' -> 'U15' (ages 5 to 23 only). Anything else -> null.
function normCategory(c) { const m = /^(?:u|under)[\s-]*(\d{1,2})$/i.exec(clean(c)); if (!m) return null; const n = Number(m[1]); return n >= 5 && n <= 23 ? 'U' + n : null; }
const compKey = (c) => clean(c).toLowerCase();
const validLength = (n) => Number.isInteger(n) && n >= LENGTH_MIN && n <= LENGTH_MAX;
const toLength = (v) => { if (v == null || v === '') return null; const n = typeof v === 'number' ? v : /^\d+$/.test(String(v).trim()) ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };

// rows: format table in append order (later rows are newer). A newer row for the same season, category and competition supersedes the older one; the older stays in the table.
// Returns { status: 'found' | 'unknown' | 'ambiguous' | 'invalid', ... }. Never a default length.
function findFormat({ season, category, competition } = {}, rows = []) {
  const s = normSeason(season), c = normCategory(category);
  if (!s) return { status: 'invalid', field: 'season', message: 'Season must look like 2025/26 (two consecutive years).', length_minutes: null };
  if (!c) return { status: 'invalid', field: 'category', message: 'Age category must look like U15 (U5 to U23).', length_minutes: null };
  const latest = new Map();
  (rows || []).forEach((r, i) => { if (normSeason(r.season) === s && normCategory(r.category) === c) { const k = compKey(r.competition), prev = latest.get(k); latest.set(k, { row: r, n: (prev ? prev.n : 0) + 1, i }); } });
  const base = { season: s, category: c };
  if (!latest.size) return { ...base, status: 'unknown', message: UNKNOWN, length_minutes: null, competitions_with_rules: [] };
  const comps = [...latest.values()].map(x => x.row.competition);
  const asked = clean(competition);
  const pick = (x, note) => ({ ...base, status: 'found', length_minutes: Number(x.row.length_minutes), row: x.row, competition: x.row.competition, earlier_rows_for_same_key: x.n - 1, note: note || null });
  if (asked) {
    const x = latest.get(compKey(asked));
    return x ? pick(x) : { ...base, status: 'unknown', message: UNKNOWN, length_minutes: null, competitions_with_rules: comps, note: 'Rules exist for this season and category, but not for the competition you named.' };
  }
  const all = [...latest.values()], lengths = new Set(all.map(x => Number(x.row.length_minutes)));
  if (all.length === 1) return pick(all[0], 'No competition was named; the only competition recorded for this season and category was used.');
  if (lengths.size === 1) return pick(all[all.length - 1], 'No competition was named; every recorded competition for this season and category has the same length.');
  return { ...base, status: 'ambiguous', message: 'Several competitions have different lengths for this season and category. Name the competition.', length_minutes: null, competitions_with_rules: comps };
}

// Share of the scheduled match the player was on the pitch. played and length are in minutes.
function playedShare(played, length) {
  if (!validLength(length)) return { status: 'refused', reason: 'length_unknown', share_percent: null, message: 'The match length is unknown, so no share is computed.' };
  const p = toLength(played);
  if (p == null || p < 0 || p > 1000) return { status: 'refused', reason: 'played_invalid', share_percent: null, message: 'Played minutes must be a number from 0 upward.' };
  if (p > length) return { status: 'flagged', reason: 'minutes_exceed_length', played: p, length_minutes: length, share_percent: null, message: `Played minutes (${p}) are more than the match length (${length}). Check the season, category, competition and minutes. No share is shown.` };
  return { status: 'ok', played: p, length_minutes: length, share_percent: Math.round(p * 1000 / length) / 10 };
}

// Verify season and category, find the format, then compute. assumed_length is used only when no rule is stored (unknown), and the result says so.
function compute({ season, category, competition, played, assumed_length } = {}, rows = []) {
  const f = findFormat({ season, category, competition }, rows);
  if (f.status === 'found') { const s = playedShare(played, f.length_minutes); return { ...s, format: f, length_basis: 'rule', length_minutes: f.length_minutes }; }
  const a = toLength(assumed_length);
  if (f.status === 'unknown' && a != null) {
    if (!validLength(a)) return { status: 'refused', reason: 'assumed_length_invalid', share_percent: null, format: f, length_basis: 'assumption', message: `An assumed length must be a whole number from ${LENGTH_MIN} to ${LENGTH_MAX}.` };
    const s = playedShare(played, a); return { ...s, format: f, length_basis: 'assumption', length_minutes: a, assumption_note: 'Assumed length typed by the user for this calculation. It is not a rule and is not saved.' };
  }
  return { status: f.status === 'found' ? 'ok' : f.status, share_percent: null, format: f, length_basis: null, length_minutes: null, message: f.message || UNKNOWN };
}
module.exports = { UNKNOWN, LENGTH_MIN, LENGTH_MAX, normSeason, normCategory, validLength, findFormat, playedShare, compute, clean };
