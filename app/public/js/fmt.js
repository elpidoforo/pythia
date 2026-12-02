'use strict';
// Shared display helpers (R3-09): one date/time formatter and one field-label map for every page, Decision Pack, Decisions, Funnel and print included.
// Pure and locale-independent: the month names are a hand-written table, so a browser locale can never turn 2 December into 12 February.
// Stored values are never changed; this only decides how a stored ISO date or timestamp is shown. Date-only strings (YYYY-MM-DD) are shown as typed.
// Timestamps are stored in UTC and are shown in UTC with the suffix "UTC" (24-hour clock), so the time is unambiguous.
// The Greek text is machine-drafted and awaits review by a native Greek speaker.
(function (root) {
  const MONTHS = {
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    // Genitive forms, as used in a Greek date: "2 Δεκεμβρίου 2026".
    el: ['Ιανουαρίου', 'Φεβρουαρίου', 'Μαρτίου', 'Απριλίου', 'Μαΐου', 'Ιουνίου', 'Ιουλίου', 'Αυγούστου', 'Σεπτεμβρίου', 'Οκτωβρίου', 'Νοεμβρίου', 'Δεκεμβρίου'],
  };
  const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;
  const lg = (l) => (l === 'el' ? 'el' : 'en');
  const p2 = (n) => String(n).padStart(2, '0');
  const validYMD = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
  // Returns { y, m, d, hh, mm } (UTC, hh/mm null for a date-only value) or null when the value is not a recognised ISO date. The caller then shows the raw text.
  function parse(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) { if (Number.isNaN(v.getTime())) return null; v = v.toISOString(); }
    if (typeof v === 'number') { if (!Number.isFinite(v)) return null; v = new Date(v).toISOString(); }
    const m = ISO.exec(String(v).trim()); if (!m) return null;
    let y = +m[1], mo = +m[2], d = +m[3]; if (!validYMD(y, mo, d)) return null;
    if (m[4] == null) return { y, m: mo, d, hh: null, mm: null };
    let hh = +m[4], mm = +m[5]; if (hh > 23 || mm > 59 || (m[6] != null && +m[6] > 59)) return null;
    if (m[7] && m[7] !== 'Z') { // an explicit offset: convert to UTC
      const t = new Date(String(v).trim().replace(' ', 'T')); if (Number.isNaN(t.getTime())) return null;
      y = t.getUTCFullYear(); mo = t.getUTCMonth() + 1; d = t.getUTCDate(); hh = t.getUTCHours(); mm = t.getUTCMinutes();
    }
    return { y, m: mo, d, hh, mm };
  }
  // 2 December 2026 / 2 Δεκεμβρίου 2026. Unparseable text is returned unchanged (never guessed); empty is the dash.
  function date(v, l) { const p = parse(v); if (!p) return v == null || v === '' ? '—' : String(v); return `${p.d} ${MONTHS[lg(l)][p.m - 1]} ${p.y}`; }
  // 24-hour time with the zone: 09:05 UTC. A date-only value has no time and gives the dash.
  function time(v) { const p = parse(v); return p && p.hh != null ? `${p2(p.hh)}:${p2(p.mm)} UTC` : '—'; }
  // 2 December 2026, 09:05 UTC; a date-only value shows just the date.
  function dateTime(v, l) { const p = parse(v); if (!p) return v == null || v === '' ? '—' : String(v); return p.hh == null ? date(v, l) : `${date(v, l)}, ${p2(p.hh)}:${p2(p.mm)} UTC`; }

  // Field labels for names that code generates (missing deal inputs, brief filters, fields a brief needs before it locks). Keys are the exact text or key the code emits.
  // An unknown key falls back to the raw key, and test/fmt.test.js fails when a key emitted by the code is missing here.
  const FIELDS = {
    'annual gross wage': ['annual gross wage', 'ετήσιος μεικτός μισθός'],
    'contract years': ['contract years', 'έτη συμβολαίου'],
    'loan fee': ['loan fee', 'τίμημα δανεισμού'],
    'loan months': ['loan months', 'μήνες δανεισμού'],
    'wage share': ['wage share', 'ποσοστό μισθού'],
    'transfer-fee ceiling (needed for the at-ceiling scenario)': ['transfer-fee ceiling (needed for the at-ceiling scenario)', 'όριο τιμήματος μεταγραφής (απαιτείται για το σενάριο στο όριο)'],
    'proposed transfer fee (or choose the at-ceiling scenario)': ['proposed transfer fee (or choose the at-ceiling scenario)', 'προτεινόμενο τίμημα μεταγραφής (ή επιλέξτε το σενάριο στο όριο)'],
    wage_eur: ['annual gross wage', 'ετήσιος μεικτός μισθός'],
    years: ['contract years', 'έτη συμβολαίου'],
    contract_years: ['contract years', 'έτη συμβολαίου'],
    fee_ceiling_eur: ['transfer-fee ceiling', 'όριο τιμήματος μεταγραφής'],
    proposed_fee_eur: ['proposed transfer fee', 'προτεινόμενο τίμημα μεταγραφής'],
    loan_fee_eur: ['loan fee', 'τίμημα δανεισμού'],
    loan_months: ['loan months', 'μήνες δανεισμού'],
    wage_share_pct: ['wage share', 'ποσοστό μισθού'],
    wage_ceiling_eur: ['wage ceiling', 'ανώτατος μισθός'],
    at_ceiling: ['at-ceiling scenario', 'σενάριο στο όριο'],
    at_ceiling_scenario: ['at-ceiling scenario', 'σενάριο στο όριο'],
    deal_type: ['deal type', 'τύπος συμφωνίας'],
    budget_eur: ['fee budget', 'προϋπολογισμός τιμήματος'],
    success_target: ['success target', 'στόχος επιτυχίας'],
    age_min: ['minimum age', 'ελάχιστη ηλικία'],
    age_max: ['maximum age', 'μέγιστη ηλικία'],
    age: ['age', 'ηλικία'],
    dob: ['date of birth', 'ημερομηνία γέννησης'],
    role: ['role', 'ρόλος'],
    style: ['style', 'στυλ'],
    fee: ['fee', 'τίμημα'],
    wage: ['wage', 'μισθός'],
  };
  // label('wage_eur', 'el') -> Greek; an unknown key is returned as it came.
  function label(key, l) { const e = Object.prototype.hasOwnProperty.call(FIELDS, key) ? FIELDS[key] : null; return e ? e[lg(l) === 'el' ? 1 : 0] : String(key); }
  const labels = (keys, l) => (keys || []).map((k) => label(k, l));
  const api = { MONTHS, FIELDS, parse, date, time, dateTime, label, labels };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PYFMT = api;
})(typeof window !== 'undefined' ? window : this);
