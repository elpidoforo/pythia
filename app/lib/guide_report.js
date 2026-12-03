'use strict';
// Guide feedback report. Pure functions only (no database, no clock, no network): every count and mean the owner reads is computed here and tested.
// Agents and the browser interpret; they do not calculate. Visitor text is carried verbatim; escapers are provided for HTML and Markdown output.
const { sha256 } = require('./util');

const KINDS = ['stuck', 'liked', 'confusing', 'wish', 'bug', 'rating'];
const CHANGE_KINDS = ['stuck', 'confusing', 'wish', 'bug'];   // kinds that point at something to change
const ROLES = ['club', 'coach', 'scout', 'other'];

const round2 = (v) => Math.round(v * 100) / 100;
const mean = (xs) => (xs.length ? round2(xs.reduce((a, b) => a + b, 0) / xs.length) : null); // null = unknown, never 0

// Chain: each feedback row hashes the previous row's hash. Editing or removing a row breaks every later hash.
function rowHash(prev, r) {
  return sha256([prev || 'GENESIS', r.id, r.ts, r.session_id, r.route, r.kind, r.rating == null ? '' : r.rating, r.element || '', r.text || ''].join('|'));
}
function verifyChain(rows) {
  let prev = 'GENESIS';
  for (const r of rows) { if (r.prev_hash !== prev || r.hash !== rowHash(prev, r)) return { ok: false, broken_at: r.seq == null ? r.id : r.seq }; prev = r.hash; }
  return { ok: true };
}

const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Markdown: HTML-escape first (the owner may paste this into a page), then neutralise characters that change structure, and flatten line breaks.
const escMd = (s) => escHtml(s).replace(/\r?\n+/g, ' ').replace(/[\\`*_{}\[\]()#+!|~-]/g, (c) => '\\' + c).trim();

const emptyCounts = () => Object.fromEntries(KINDS.map((k) => [k, 0]));
const ratingOf = (rows) => {
  const vals = rows.filter((r) => r.kind === 'rating' && Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5).map((r) => r.rating);
  const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }; for (const v of vals) dist[v] += 1;
  return { n: vals.length, mean: mean(vals), distribution: dist };
};

// buildReport(rows, sessions?) -> the structure the page and the Markdown both render.
//   rows: feedback rows in chain order {id, session_id, route, kind, rating, element, text, ts}
//   sessions: optional [{id, created_at, lang, role}]
// Routes are ordered by the number of change-pointing entries (stuck + confusing + wish + bug), most first; ties by route name. Items inside a route: newest last.
function buildReport(rows, sessions) {
  rows = Array.isArray(rows) ? rows : []; sessions = Array.isArray(sessions) ? sessions : [];
  const by = new Map(); const totals = emptyCounts();
  for (const r of rows) {
    if (!KINDS.includes(r.kind)) continue;
    totals[r.kind] += 1;
    if (!by.has(r.route)) by.set(r.route, []);
    by.get(r.route).push(r);
  }
  const routes = [...by.entries()].map(([route, rs]) => {
    const counts = emptyCounts(); for (const r of rs) counts[r.kind] += 1;
    const change_count = CHANGE_KINDS.reduce((a, k) => a + counts[k], 0);
    const items = rs.filter((r) => r.kind !== 'rating' || (r.text && r.text.length)).map((r) => ({ id: r.id, ts: r.ts, session_id: r.session_id, kind: r.kind, rating: r.rating == null ? null : r.rating, element: r.element || null, text: r.text || '', text_escaped: escHtml(r.text || '') }));
    return { route, counts, change_count, rating: ratingOf(rs), distinct_sessions: new Set(rs.map((r) => r.session_id)).size, items };
  }).sort((a, b) => b.change_count - a.change_count || (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));
  const roles = Object.fromEntries(ROLES.map((x) => [x, sessions.filter((s) => s.role === x).length])); roles.unspecified = sessions.filter((s) => !ROLES.includes(s.role)).length;
  const langs = { en: sessions.filter((s) => s.lang === 'en').length, el: sessions.filter((s) => s.lang === 'el').length };
  return {
    schema: 'pythia.guide_report.v1',
    sessions: { n: sessions.length, roles, langs },
    rows: rows.length, totals, rating: ratingOf(rows), change_count: CHANGE_KINDS.reduce((a, k) => a + totals[k], 0),
    routes,
    note: 'Counts and means are computed by code from the entries below. Visitor text is verbatim; it is simulated feedback only when the session says so. An empty list means nothing was recorded, not that nothing is wrong.',
  };
}

const KIND_LABEL = { stuck: 'Stuck', confusing: 'Confusing', wish: 'Wish', bug: 'Bug', liked: 'Liked', rating: 'Rating' };
// Markdown the owner can paste. label = "Session gs_… · 2026-12-03" or "All sessions · 2026-12-03". date = ISO date string chosen by the caller.
function toMarkdown(report, { label, date } = {}) {
  const L = [];
  L.push(`# Pythia guide feedback report`); L.push('');
  L.push(`${escHtml(label || 'All sessions')} · ${escHtml(date || '')}`.trim()); L.push('');
  L.push(`Sessions: ${report.sessions.n} · entries: ${report.rows} · need a change: ${report.change_count} · overall rating: ${report.rating.mean == null ? 'not rated' : report.rating.mean + ' of 5 (' + report.rating.n + ' ratings)'}`); L.push('');
  if (!report.routes.length) { L.push('No feedback was recorded.'); L.push(''); }
  for (const r of report.routes) {
    const c = r.counts;
    L.push(`## ${escMd(r.route)}`); L.push('');
    L.push(`Stuck ${c.stuck} · confusing ${c.confusing} · wish ${c.wish} · bug ${c.bug} · liked ${c.liked}` + (r.rating.mean == null ? '' : ` · rating ${r.rating.mean} of 5 (${r.rating.n})`)); L.push('');
    for (const it of r.items) L.push(`- ${KIND_LABEL[it.kind]}${it.element ? ' on ' + escMd(it.element) : ''}${it.rating != null ? ' (' + it.rating + '/5)' : ''}: ${escMd(it.text) || '(no text)'}`);
    L.push('');
  }
  L.push(report.note); L.push('');
  return L.join('\n');
}

module.exports = { KINDS, CHANGE_KINDS, ROLES, rowHash, verifyChain, buildReport, toMarkdown, escHtml, escMd, mean };
