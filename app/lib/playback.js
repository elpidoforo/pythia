'use strict';
// Tagged playback decisions. Pure functions: no database, no clock (now is passed in), no network. Nothing here opens, fetches or checks a video.
// A grant (link, embed, clip or download) is something a person typed in for one source. It is never assumed, never inferred from a licence label,
// and one grant type never implies another (a download grant does not give an embed, and so on).
// Rule: the permitted text (tag, match time, note) always stays visible; only the playback of the stored link is allowed or denied.
// Unknown is never allowed: a missing or unreadable expiry (or start) denies playback, with its own reason code.
const GRANT_TYPES = ['link', 'embed', 'clip', 'download'];
const STATUSES = ['granted', 'withdrawn'];
const DAY = 86400000;
const MAX_IN_HALF = 60; // minutes shown within a half, stoppage time included (the stored 45-minute half plus up to 15)
const REASONS = {
  allowed: 'A grant of this type covers now, and a link is stored.',
  source_unknown: 'No source is stated for this clip, so no grant can be matched.',
  no_grant: 'No grant has been entered for this source.',
  grant_type_missing: 'Grants exist for this source, but none of the requested type.',
  withdrawn: 'The latest grant of this type was withdrawn.',
  start_unknown: 'The grant has no start date, so when it began is unknown.',
  expiry_unknown: 'The grant has no expiry date: unknown is treated as not permitted.',
  not_started: 'The grant has not started yet.',
  expired: 'The grant has expired.',
  no_stored_link: 'A grant covers this use, but no link is stored for the clip, so there is nothing to open.',
  invalid_use: 'The requested use is not one of link, embed, clip or download.',
};
// Date or timestamp -> ms, or null when unreadable. A bare date (YYYY-MM-DD) as a start is the start of that UTC day; as an expiry it runs to the end of that UTC day.
function toMs(v, endOfDay) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const t = Date.parse(s + 'T00:00:00.000Z'); if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s) return null; return endOfDay ? t + DAY - 1 : t; }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(s)) return null;
  const t = Date.parse(s); return Number.isFinite(t) ? t : null;
}
// The latest grant of the requested type for the source: later recorded_at wins, a tie goes to the later position in the list.
function latestGrant(grants, sourceKey, type) {
  let best = null, bi = -1;
  (grants || []).forEach((g, i) => {
    if (!g || g.source_key !== sourceKey || g.grant_type !== type) return;
    const t = toMs(g.recorded_at, false), bt = best ? toMs(best.recorded_at, false) : null;
    if (!best || (t != null && bt != null ? t >= bt : i > bi)) { best = g; bi = i; }
  });
  return best;
}
// decidePlayback({ source_key, use, link, grants, now }) -> { allow, reason, detail, grant, text_visible: true }
// The text stays visible in every case (text_visible is always true): a denial never removes the tag or the note.
function decidePlayback({ source_key, use, link, grants, now } = {}) {
  const out = (allow, reason, grant) => ({ allow, reason, detail: REASONS[reason], grant: grant ? { grant_type: grant.grant_type, status: grant.status, valid_from: grant.valid_from ?? null, expires_at: grant.expires_at ?? null, recorded_at: grant.recorded_at ?? null } : null, text_visible: true });
  if (!GRANT_TYPES.includes(use)) return out(false, 'invalid_use');
  const nowMs = typeof now === 'number' ? now : toMs(now, false);
  if (nowMs == null || !Number.isFinite(nowMs)) throw new Error('now must be a timestamp');
  if (!source_key) return out(false, 'source_unknown');
  const forSource = (grants || []).filter(g => g && g.source_key === source_key);
  if (!forSource.length) return out(false, 'no_grant');
  const g = latestGrant(grants, source_key, use);
  if (!g) return out(false, 'grant_type_missing');
  if (g.status !== 'granted') return out(false, 'withdrawn', g);
  const from = toMs(g.valid_from, false); if (from == null) return out(false, 'start_unknown', g);
  const to = toMs(g.expires_at, true); if (to == null) return out(false, 'expiry_unknown', g);
  if (nowMs < from) return out(false, 'not_started', g);
  if (nowMs > to) return out(false, 'expired', g);
  if (!link || !String(link).trim()) return out(false, 'no_stored_link', g);
  return out(true, 'allowed', g);
}
// Match time. The stored convention: first half 0..45 and second half 46..90 by absolute minute (45 is read as first half); a minute beyond 90 is not placed in a half.
function halfTime(absMinute) {
  if (!Number.isInteger(absMinute) || absMinute < 0) return { ok: false, reason: 'minute_unknown' };
  if (absMinute <= 45) return { ok: true, half: 1, minute_in_half: absMinute, label: `1H ${absMinute}'` };
  if (absMinute <= 90) return { ok: true, half: 2, minute_in_half: absMinute - 45, label: `2H ${absMinute - 45}'` };
  return { ok: false, reason: 'beyond_90' };
}
// half (1 or 2) and the minute within that half -> the match time as shown. Bounds: whole minute from 0 to MAX_IN_HALF.
function inHalf(half, minuteInHalf) {
  if (half == null && minuteInHalf == null) return { ok: false, reason: 'minute_unknown' };
  if (half !== 1 && half !== 2) return { ok: false, reason: 'half_invalid' };
  if (!Number.isInteger(minuteInHalf) || minuteInHalf < 0 || minuteInHalf > MAX_IN_HALF) return { ok: false, reason: 'minute_out_of_bounds', max: MAX_IN_HALF };
  return { ok: true, half, minute_in_half: minuteInHalf, abs_minute: half === 1 ? minuteInHalf : 45 + minuteInHalf, label: `${half === 1 ? '1H' : '2H'} ${minuteInHalf}'` };
}
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// Where to open inside the clip. offset_s must be a finite number from 0 up to the clip length; with an unknown clip length the bound cannot be checked, so no offset is offered.
function openOffset(offsetS, lengthS) {
  if (offsetS == null || offsetS === '') return { ok: false, reason: 'offset_unknown', open_at_s: null };
  if (typeof offsetS !== 'number' || !Number.isFinite(offsetS) || offsetS < 0) return { ok: false, reason: 'offset_invalid', open_at_s: null };
  if (lengthS == null || lengthS === '') return { ok: false, reason: 'length_unknown', open_at_s: null };
  if (typeof lengthS !== 'number' || !Number.isFinite(lengthS) || lengthS <= 0) return { ok: false, reason: 'length_invalid', open_at_s: null };
  if (offsetS > lengthS) return { ok: false, reason: 'offset_out_of_bounds', open_at_s: null, length_s: lengthS };
  return { ok: true, reason: 'in_bounds', open_at_s: offsetS, length_s: lengthS, label: mmss(offsetS) };
}
// One playlist item: the permitted text always, the decision, and where to open.
// item: { tag, note, half, minute_in_half, offset_s, clip_length_s, source_key, use, link }
function evaluateItem(item, grants, now) {
  const time = inHalf(item.half ?? null, item.minute_in_half ?? null);
  const decision = decidePlayback({ source_key: item.source_key, use: item.use, link: item.link, grants, now });
  const offset = openOffset(item.offset_s ?? null, item.clip_length_s ?? null);
  return { text: { tag: item.tag ?? null, note: item.note ?? null, match_time: time.ok ? time : null, match_time_reason: time.ok ? null : time.reason }, decision, open_at: decision.allow ? offset : { ok: false, reason: 'playback_denied', open_at_s: null }, second_half: time.ok ? time.half === 2 : null };
}
// Counts for a list of evaluated items, computed here so the page and the API never add up in prose.
function summarise(evals) {
  const by = {}; let allowed = 0;
  for (const e of evals) { by[e.decision.reason] = (by[e.decision.reason] || 0) + 1; if (e.decision.allow) allowed++; }
  return { items: evals.length, allowed, denied: evals.length - allowed, by_reason: by };
}
module.exports = { GRANT_TYPES, STATUSES, REASONS, MAX_IN_HALF, toMs, latestGrant, decidePlayback, halfTime, inHalf, openOffset, evaluateItem, summarise, mmss };
