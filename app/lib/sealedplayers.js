'use strict';
// Sealed player shortlist (P6): pure logic. The buying club's pre-existing player candidates for a locked brief are sealed as a timestamped, versioned snapshot,
// then compared with the final shortlist so the pilot can report which names were already on the club's list, which were introduced and which could not be resolved.
// No database and no network here. Matching is exact on a player id or on a normalised name; there is no fuzzy matching, so an uncertain entry stays unresolved.

// Case-, accent-, punctuation- and spacing-insensitive form of a typed name. Greek final sigma is folded so the same name typed either way matches.
function normName(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ς/g, 'σ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
// players: [{id, name}] of the workspace. entry: {name, player_id}. Returns {resolution, player_id, candidates}.
//  player_id given and found      -> 'player_id'
//  player_id given but not found  -> 'unresolved' (never falls back to the name: the typed id is the club's claim and it did not match)
//  exactly one exact name match   -> 'exact_name'
//  two or more name matches       -> 'ambiguous' (unresolved, candidates kept for a person to pick)
//  none                           -> 'unmatched' (unresolved)
function resolveEntry(entry, players) {
  const id = entry.player_id == null || entry.player_id === '' ? null : String(entry.player_id);
  if (id) { const p = players.find(x => x.id === id); return p ? { resolution: 'player_id', player_id: p.id, candidates: [] } : { resolution: 'unmatched', player_id: null, candidates: [], note: 'player id not found in this workspace' }; }
  const n = normName(entry.name); if (!n) return { resolution: 'unmatched', player_id: null, candidates: [] };
  const hits = players.filter(p => normName(p.name) === n);
  if (hits.length === 1) return { resolution: 'exact_name', player_id: hits[0].id, candidates: [] };
  if (hits.length > 1) return { resolution: 'ambiguous', player_id: null, candidates: hits.map(h => h.id).sort() };
  return { resolution: 'unmatched', player_id: null, candidates: [] };
}
const RESOLVED = new Set(['player_id', 'exact_name']);
const isResolved = (r) => RESOLVED.has(r);

// entries: [{pos, entered_name, player_id (resolved or null), resolution}] of one sealed version. finalIds: player ids on the final shortlist.
//  existing   final players who were on the sealed list (overlap)
//  introduced final players who were not on the resolved part of the sealed list
//  dropped    sealed players who are not on the final list
//  unresolved sealed entries that could not be tied to one player: recorded separately, never counted as existing or dropped
// If anything is unresolved, an introduced name could in fact be one of those entries; the flag says so and no claim is made either way.
function compare(entries, finalIds) {
  const fin = [...new Set(finalIds)].sort(), resolved = entries.filter(e => isResolved(e.resolution) && e.player_id);
  const listed = new Set(resolved.map(e => e.player_id)), finalSet = new Set(fin);
  const dupEntries = resolved.length - listed.size;
  const existing = fin.filter(id => listed.has(id)), introduced = fin.filter(id => !listed.has(id)), dropped = [...listed].filter(id => !finalSet.has(id)).sort();
  const unresolved = entries.filter(e => !isResolved(e.resolution));
  return { existing, introduced, dropped, unresolved, counts: { sealed_entries: entries.length, sealed_identities: listed.size, duplicate_entries: dupEntries, final: fin.length, existing: existing.length, introduced: introduced.length, dropped: dropped.length, unresolved: unresolved.length },
    introduced_may_include_unresolved: unresolved.length > 0 && introduced.length > 0 };
}

// CSV with quotes doubled and a leading apostrophe on cells that a spreadsheet would read as a formula.
function csvCell(v) { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function toCsv(cols, rows) { return [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\r\n') + '\r\n'; }

module.exports = { normName, resolveEntry, isResolved, compare, csvCell, toCsv };
