'use strict';
// Film status. ONE explicit status for a clip, used identically in Scouting, Tagged Playback, Clip Tagger and the Decision Pack (page, export and print).
// Pure functions: no database, no clock, no network. Nothing here opens, fetches or checks a video, and a URL that merely looks valid proves nothing.
//
//   metadata_only            a clip is on record (index row or tag) but no usable stored link exists: tag, minute and note only.
//   demonstration_placeholder the stored link is a reserved or synthetic address (.invalid, example.com/org/net, localhost, a synthetic-sample marker). It illustrates
//                            a workflow. It never resolves and is never playable, whatever grant exists.
//   unverified_link          a stored http(s) link that no currently valid Tagged Playback grant allows. Nobody has shown the club may open it.
//   playable_authorized      a Tagged Playback decision allows it at this moment AND a non-placeholder http(s) link is stored. The ONLY status that counts as playable.
//   unavailable              no clip is on record for the player at all.
// Idea of the reserved suffix: IANA special-use names (.invalid, RFC 2606 / 6761) are designed never to resolve.
const STATUSES = ['metadata_only', 'demonstration_placeholder', 'unverified_link', 'playable_authorized', 'unavailable'];
// Higher is better when several candidates exist for one clip (for example the same clip listed in two playlists).
const RANK = { playable_authorized: 4, unverified_link: 3, demonstration_placeholder: 2, metadata_only: 1, unavailable: 0 };
const EXAMPLE_DOMAINS = ['example.com', 'example.org', 'example.net'];
const RESERVED_TLDS = ['invalid', 'example', 'test', 'localhost'];
const LOOPBACK = ['127.0.0.1', '0.0.0.0', '::1', '[::1]'];
// A synthetic-sample marker anywhere in the text of the link (case-insensitive), for example "synthetic-sample-clip" or "synthetic-playback".
const SYNTHETIC_MARK = /synthetic[-_]/i;

// -> { kind: 'none' | 'not_http' | 'placeholder' | 'http', host, reason }
function classifyUrl(url) {
  if (url == null) return { kind: 'none', host: null, reason: null };
  const s = String(url).trim();
  if (!s) return { kind: 'none', host: null, reason: null };
  if (!/^https?:\/\//i.test(s)) return { kind: 'not_http', host: null, reason: 'not_http' };
  let host = null;
  try { host = new URL(s).hostname.toLowerCase().replace(/\.$/, ''); } catch { return { kind: 'not_http', host: null, reason: 'unreadable_url' }; }
  if (!host) return { kind: 'not_http', host: null, reason: 'unreadable_url' };
  const tld = host.split('.').pop();
  if (RESERVED_TLDS.includes(tld)) return { kind: 'placeholder', host, reason: tld === 'invalid' ? 'invalid_tld' : tld === 'localhost' ? 'localhost' : 'reserved_tld' };
  if (LOOPBACK.includes(host)) return { kind: 'placeholder', host, reason: 'localhost' };
  if (EXAMPLE_DOMAINS.some(d => host === d || host.endsWith('.' + d))) return { kind: 'placeholder', host, reason: 'example_domain' };
  if (SYNTHETIC_MARK.test(s)) return { kind: 'placeholder', host, reason: 'synthetic_marker' };
  return { kind: 'http', host, reason: null };
}
const isPlaceholderUrl = (url) => classifyUrl(url).kind === 'placeholder';

// One clip. exists: a clip row or tag exists. link: the stored text that would be opened. decision: a decidePlayback result of lib/playback.js, or null when no
// Tagged Playback item covers the clip. Order of the rules matters: a placeholder is never upgraded by a grant.
function classifyFilm({ exists, link, decision } = {}) {
  if (!exists) return { status: 'unavailable', reason: 'no_clip_on_record', placeholder_reason: null, has_link: false };
  const u = classifyUrl(link);
  if (u.kind === 'none' || u.kind === 'not_http') return { status: 'metadata_only', reason: u.kind === 'none' ? 'no_stored_link' : u.reason, placeholder_reason: null, has_link: false };
  if (u.kind === 'placeholder') return { status: 'demonstration_placeholder', reason: u.reason, placeholder_reason: u.reason, has_link: true };
  if (decision && decision.allow === true) return { status: 'playable_authorized', reason: 'grant_allows', placeholder_reason: null, has_link: true };
  return { status: 'unverified_link', reason: decision ? decision.reason : 'no_grant', placeholder_reason: null, has_link: true };
}
// Best of several candidates for one clip (first wins on a tie, so list the newest first).
function best(cands) {
  let b = null; for (const c of cands || []) if (!b || RANK[c.status] > RANK[b.status]) b = c;
  return b;
}
// Counts for a list of clips [{ status, restricted }]. Restricted clips are omitted from every status count and from exports; they are only counted apart.
// count = every clip on record. playable counts playable_authorized only: nothing else is ever counted as playable.
function summarise(clips) {
  const by = Object.fromEntries(STATUSES.map(s => [s, 0])); let restricted = 0;
  for (const c of clips || []) { if (c.restricted) { restricted++; continue; } by[c.status] = (by[c.status] || 0) + 1; }
  const count = (clips || []).length, top = best((clips || []).filter(c => !c.restricted));
  // player_status: the best status among the clips shown; with only restricted clips nothing may be shown, so it is metadata_only; with no clip at all, unavailable.
  return { count, restricted_omitted: restricted, by_status: by, playable: by.playable_authorized, player_status: top ? top.status : (count ? 'metadata_only' : 'unavailable') };
}
// Old verdict evidence. A verdict counts toward a CURRENT summary that needs verified player film only when its clip is tied to that player.
// tiedRefs: clip refs tied to the player. Excluded verdicts are returned, not dropped, so the historical record stays visible and labelled.
function splitVerdicts(verdicts, tiedRefs) {
  const tied = new Set(tiedRefs || []), counted = [], excluded = [];
  for (const v of verdicts || []) (tied.has(v.clip_ref) ? counted : excluded).push(tied.has(v.clip_ref) ? v : { ...v, excluded_reason: 'clip_not_tied_to_player' });
  return { counted, excluded };
}
module.exports = { STATUSES, RANK, classifyUrl, isPlaceholderUrl, classifyFilm, best, summarise, splitVerdicts };
