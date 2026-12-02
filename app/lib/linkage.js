'use strict';
// Identity Linker core: Greek-to-Latin transliteration, name normalisation, Jaro-Winkler, blocking, Fellegi-Sunter scoring with
// EM estimation of m and u on unlabelled pairs, and a three-way decision that abstains with a reason when evidence is thin.
//
// Written from published descriptions only, no code copied:
//  - Fellegi and Sunter, "A Theory of Record Linkage", JASA 1969 (log-likelihood weights; match / review / non-match regions).
//  - Expectation-Maximisation for the m and u parameters on unlabelled pairs, as described in the public Splink documentation
//    (Splink is MIT-licensed; none of its code is used here).
//  - Winkler's Jaro-Winkler string comparator as defined in the literature (Jaro 1989, Winkler 1990).
//  - ELOT 743 / ISO 843 Greek-to-Latin mapping as published; see the NOTES on the choices made where the schemes differ.
// Nothing in this file merges records. It proposes; a human decides.

// ---------------------------------------------------------------- transliteration

// Single-letter mapping (primary spelling). Accents are removed before this table is used.
const LETTER = { α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o' };

// Acceptable Latin variants seen in real-world spellings of Greek names, keyed by the Greek letter or digraph.
// The first entry is the primary spelling this module produces; the rest are accepted alternatives.
const LATIN_VARIANTS = {
  α: ['a'], β: ['v', 'b'], γ: ['g', 'gh', 'y'], δ: ['d', 'dh'], ε: ['e'], ζ: ['z'], η: ['i', 'y', 'e'], θ: ['th', 't'], ι: ['i', 'y'], κ: ['k', 'c'], λ: ['l'], μ: ['m'], ν: ['n'], ξ: ['x', 'ks'], ο: ['o'], π: ['p'], ρ: ['r'], σ: ['s'], ς: ['s'], τ: ['t'], υ: ['y', 'i', 'u'], φ: ['f', 'ph'], χ: ['ch', 'kh', 'h'], ψ: ['ps'], ω: ['o'],
  αι: ['ai', 'e'], ει: ['ei', 'i'], οι: ['oi', 'i', 'y'], υι: ['yi', 'i'], ου: ['ou', 'u'],
  αυ: ['av', 'af', 'au'], ευ: ['ev', 'ef', 'eu'], ηυ: ['iv', 'if', 'eu'],
  γγ: ['ng', 'gg'], γκ: ['gk', 'g', 'nk', 'ng'], γξ: ['nx', 'gx'], γχ: ['nch', 'nkh'],
  μπ: ['b', 'mp', 'mb'], ντ: ['nt', 'd', 'nd'],
};

const VOICED_OR_VOWEL = new Set([...'αεηιουωβγδζλμνρ']); // after αυ/ευ/ηυ these give v; the rest (and word end) give f
const isGreekLetter = (c) => c in LETTER;

// Split text into units {ch, up, acc, dia, raw}. NFD separates accents (U+0300..U+0344 except diaeresis U+0308) from letters.
function units(text) {
  const out = [];
  for (const c of String(text ?? '').normalize('NFD')) {
    const cp = c.codePointAt(0);
    if (cp >= 0x300 && cp <= 0x36f) {
      const u = out[out.length - 1]; if (!u) continue;
      if (cp === 0x308) u.dia = true; else u.acc = true; continue;
    }
    const lower = c.toLowerCase();
    if (isGreekLetter(lower)) out.push({ ch: lower, up: c !== lower, acc: false, dia: false, greek: true });
    else out.push({ ch: c, up: false, acc: false, dia: false, greek: false });
  }
  return out;
}

// ELOT 743 / ISO 843 style transliteration of Greek text to Latin. Non-Greek characters pass through unchanged.
// Accents and diaeresis are stripped from the output. A digraph is read as a digraph only when the first vowel is not stressed
// and the second has no diaeresis (so a stressed first vowel or a diaeresis keeps the two vowels apart). Final and medial sigma both give s.
function transliterateGreek(text) {
  const u = units(text); let res = '';
  for (let i = 0; i < u.length; i++) {
    const a = u[i]; if (!a.greek) { res += a.ch; continue; }
    const b = u[i + 1] && u[i + 1].greek ? u[i + 1] : null, c = u[i + 2] && u[i + 2].greek ? u[i + 2] : null;
    const prevGreek = i > 0 && u[i - 1].greek;
    const wordStart = !prevGreek;
    const pair = b ? a.ch + b.ch : '';
    const vowelPair = !a.acc && !b?.dia;
    let out = null, consumed = 1;
    if (b && vowelPair && ['αι', 'ει', 'οι', 'υι', 'ου'].includes(pair)) { out = LATIN_VARIANTS[pair][0]; consumed = 2; }
    else if (b && vowelPair && ['αυ', 'ευ', 'ηυ'].includes(pair)) { const voiced = !!(c && VOICED_OR_VOWEL.has(c.ch)); out = (pair === 'ηυ' ? 'i' : pair[0] === 'α' ? 'a' : 'e') + (voiced ? 'v' : 'f'); consumed = 2; }
    else if (b && pair === 'γγ') { out = 'ng'; consumed = 2; }
    else if (b && pair === 'γκ') { out = wordStart ? 'g' : 'gk'; consumed = 2; }
    else if (b && pair === 'γξ') { out = 'nx'; consumed = 2; }
    else if (b && pair === 'γχ') { out = 'nch'; consumed = 2; }
    else if (b && pair === 'μπ') { out = wordStart ? 'b' : 'mp'; consumed = 2; }
    else if (b && pair === 'ντ') { out = wordStart ? 'd' : 'nt'; consumed = 2; }
    else out = LETTER[a.ch];
    res += a.up ? (b && b.up ? out.toUpperCase() : out[0].toUpperCase() + out.slice(1)) : out;
    i += consumed - 1;
  }
  return res;
}

// All acceptable Latin spellings of a Greek string, expanded from LATIN_VARIANTS (capped). Primary spelling first.
function transliterationVariants(text, { limit = 64 } = {}) {
  const u = units(text); let acc = [''];
  for (let i = 0; i < u.length; i++) {
    const a = u[i]; if (!a.greek) { acc = acc.map(s => s + a.ch); continue; }
    const b = u[i + 1] && u[i + 1].greek ? u[i + 1] : null, c = u[i + 2] && u[i + 2].greek ? u[i + 2] : null;
    const pair = b ? a.ch + b.ch : ''; const vowelPair = !a.acc && !b?.dia;
    let opts, consumed = 1;
    if (b && LATIN_VARIANTS[pair] && pair.length === 2 && (['γγ', 'γκ', 'γξ', 'γχ', 'μπ', 'ντ'].includes(pair) || (vowelPair && ['αι', 'ει', 'οι', 'υι', 'ου', 'αυ', 'ευ', 'ηυ'].includes(pair)))) {
      opts = LATIN_VARIANTS[pair].slice(); consumed = 2;
      if (['αυ', 'ευ', 'ηυ'].includes(pair)) { const voiced = !!(c && VOICED_OR_VOWEL.has(c.ch)); opts = [...new Set([(pair === 'ηυ' ? 'i' : pair[0] === 'α' ? 'a' : 'e') + (voiced ? 'v' : 'f'), ...opts])]; }
      const ws = !(i > 0 && u[i - 1].greek), prim = { γκ: 'g', μπ: 'b', ντ: 'd' }[pair]; if (ws && prim) opts = [prim, ...opts.filter(o => o !== prim)]; else if (!ws && { γκ: 'gk', μπ: 'mp', ντ: 'nt' }[pair]) { const pr = { γκ: 'gk', μπ: 'mp', ντ: 'nt' }[pair]; opts = [pr, ...opts.filter(o => o !== pr)]; }
    } else opts = LATIN_VARIANTS[a.ch];
    const next = []; for (const s of acc) for (const o of opts) { next.push(s + (a.up ? (b && b.up ? o.toUpperCase() : o[0].toUpperCase() + o.slice(1)) : o)); if (next.length >= limit * 4) break; }
    acc = next; i += consumed - 1;
  }
  const seen = new Set(), res = []; for (const s of acc) { if (!seen.has(s)) { seen.add(s); res.push(s); } if (res.length >= limit) break; }
  return res;
}

// ---------------------------------------------------------------- name normalisation

const stripMarks = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
// Phonetic fold for comparing spellings of the same Greek name: collapses the accepted variants (ch/kh, y/i, ph/f, th/t, ...).
function fold(token) {
  let s = stripMarks(token).toLowerCase().replace(/[^a-z]/g, '');
  const rules = [[/ch|kh/g, 'h'], [/ph/g, 'f'], [/th/g, 't'], [/dh/g, 'd'], [/gh/g, 'g'], [/ks/g, 'x'], [/ou/g, 'u'], [/ei|oi|ui/g, 'i'], [/y/g, 'i'], [/mp/g, 'b'], [/w/g, 'v'], [/b/g, 'v'], [/c/g, 'k'], [/(.)\1+/g, '$1']];
  for (const [re, to] of rules) s = s.replace(re, to);
  return s;
}
// normaliseName: Greek script is transliterated, marks and punctuation are removed, tokens are lower-cased. Token order is
// irrelevant to comparison, so "Surname, Given" and "Given Surname" give the same sorted tokens.
// Cypriot spelling rules. Hand-written for this project from the publicly documented ways Greek and Cypriot names are written in
// Latin letters (ELOT 743 / ISO 843 style, passport style, and the informal "Yiorgos" and "Hadji-" habits); no list or code was
// copied from another system. They only change the comparison key (the fold), never the displayed name, and they are deliberately
// coarse: two different people can still share a key, which is why date of birth and club are compared as well.
//  1. Hadji prefix: Hadji, Hadzi, Hatzi, Chatzi, Chadji, Xatzi ... (with or without hyphen or space) all become "hatzi".
//  2. Giorgos family: Georgiou, Georgios, Giorgos, Giorgou, Yiorgos, Yiorgou, Yorgou, Iorgou all share the stem "giorg".
//  3. Nasal clusters: mb and mp are the same sound (Charalambous = Charalampous).
//  4. Endings: nominative -os / -us and genitive -ou / -ous (also -ios / -iou / -ious) collapse to "ou" (Charalambos = Charalambous;
//     Georgios = Georgiou). The cost is that a first name and a surname that differ only by this ending also match.
const HADJI_PREFIX = '(?:hadji|hadzi|hadgi|hadjy|hatzi|hatzy|chatzi|chatzy|chadji|chadzi|xatzi)';
function cypriotCanon(t) {
  let s = String(t || '');
  s = s.replace(new RegExp('^' + HADJI_PREFIX + '(?=[a-z]{2})'), 'hatzi');
  s = s.replace(/^(?:gheorg|georg|giorg|gjorg|yiorg|yorg|iorg)(?=[a-z])/, 'giorg');
  s = s.replace(/mb/g, 'mp');
  if (s.length >= 5) s = s.replace(/(?:ious|iou|ios|ous|ou|os|us)$/, 'ou');
  return s;
}
function normaliseName(raw) {
  if (raw == null || !String(raw).trim()) return { raw: raw ?? null, tokens: [], folded: [], text: '', key: '' };
  const latin = transliterateGreek(String(raw));
  // join a separated Hadji prefix to the next word: "Hadji Petrou" and "Hadji-Petrou" become one token like "Hadjipetrou"
  const cleaned = stripMarks(latin).toLowerCase().replace(/[^a-z\s'-]/g, ' ').replace(new RegExp('\\b(' + HADJI_PREFIX + ')[\\s-]+(?=[a-z])', 'g'), '$1');
  const tokens = cleaned.replace(/['-]/g, '').split(/\s+/).filter(Boolean);
  const folded = tokens.map(t => fold(cypriotCanon(t))).filter(Boolean).sort();
  return { raw, tokens: [...tokens].sort(), folded, text: tokens.join(' '), key: folded.join(' ') };
}

// ---------------------------------------------------------------- Jaro-Winkler

function jaro(a, b) {
  if (a === b) return a.length ? 1 : 0; if (!a.length || !b.length) return 0;
  const win = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false), bm = new Array(b.length).fill(false); let m = 0;
  for (let i = 0; i < a.length; i++) { const lo = Math.max(0, i - win), hi = Math.min(b.length - 1, i + win); for (let j = lo; j <= hi; j++) if (!bm[j] && a[i] === b[j]) { am[i] = bm[j] = true; m++; break; } }
  if (!m) return 0;
  let t = 0, k = 0; for (let i = 0; i < a.length; i++) if (am[i]) { while (!bm[k]) k++; if (a[i] !== b[k]) t++; k++; }
  t /= 2; return (m / a.length + m / b.length + (m - t) / m) / 3;
}
// Winkler boost: common prefix up to 4 characters, scaling 0.1, applied only when the Jaro score is above 0.7.
function jaroWinkler(a, b, { scale = 0.1, boostThreshold = 0.7 } = {}) {
  a = String(a ?? ''); b = String(b ?? ''); const j = jaro(a, b); if (j <= boostThreshold) return j;
  let l = 0; while (l < 4 && l < a.length && l < b.length && a[l] === b[l]) l++;
  return j + l * scale * (1 - j);
}

// ---------------------------------------------------------------- blocking

const skeleton = (t) => t.replace(/[aeiou]/g, '');
// Keys under which a record is placed in blocks. Two records are compared only if they share a key. Misses are possible (a typo
// in the first letters AND in the consonant skeleton AND a different birth date), which is why blocking recall is reported.
function blockKeys(rec) {
  const keys = new Set(); const n = normaliseName(rec.name);
  for (const t of n.folded) if (t.length >= 3) { keys.add('p:' + t.slice(0, 3)); const s = skeleton(t); if (s.length >= 3) keys.add('s:' + s.slice(0, 4)); }
  const dob = rec.dob || rec.birth_date; if (dob && /^\d{4}-\d{2}-\d{2}$/.test(dob)) keys.add('d:' + dob);
  return [...keys];
}
// Candidate pairs across DIFFERENT sources that share at least one block key. Oversized blocks are skipped and reported.
function candidatePairs(records, { maxBlock = 400 } = {}) {
  const blocks = new Map(); for (const r of records) for (const k of blockKeys(r)) { if (!blocks.has(k)) blocks.set(k, []); blocks.get(k).push(r); }
  const seen = new Set(), pairs = []; let skipped = 0;
  for (const [, members] of blocks) {
    if (members.length > maxBlock) { skipped++; continue; }
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      const x = members[i], y = members[j]; if (x.source === y.source) continue;
      const [a, b] = x.id < y.id ? [x, y] : [y, x]; const key = a.id + '|' + b.id; if (seen.has(key)) continue; seen.add(key); pairs.push({ key, a, b });
    }
  }
  pairs.sort((p, q) => (p.key < q.key ? -1 : 1));
  return { pairs, blocks: blocks.size, skipped_blocks: skipped };
}

// ---------------------------------------------------------------- comparison levels

// Field specs. Level 0 is the weakest agreement. A field that cannot be compared (a value is missing) is null: unknown, not zero.
const FIELDS = [
  { name: 'name', levels: ['different', 'fuzzy', 'close', 'exact'] },
  { name: 'dob', levels: ['different', 'partial', 'exact'] },
  { name: 'club', levels: ['different', 'same'] },
];
const NAME_FUZZY = 0.8, NAME_CLOSE = 0.92;

function nameSimilarity(na, nb) {
  const A = na.folded, B = nb.folded; if (!A.length || !B.length) return null;
  const cells = []; for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) cells.push([jaroWinkler(A[i], B[j]), i, j]);
  cells.sort((p, q) => q[0] - p[0]); const ua = new Set(), ub = new Set(); let sum = 0;
  for (const [s, i, j] of cells) { if (ua.has(i) || ub.has(j)) continue; ua.add(i); ub.add(j); sum += s; }
  return sum / Math.max(A.length, B.length); // unmatched extra tokens count as zero similarity
}
const dobParts = (d) => { const m = /^(\d{4})(?:-(\d{2})-(\d{2}))?$/.exec(String(d ?? '').trim()); return m ? { y: m[1], mo: m[2] || null, d: m[3] || null, s: m[0] } : null; };
function oneEdit(a, b) { if (a.length !== b.length) return false; let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++n > 1) return false; return n === 1; }
function compareDob(a, b) {
  const x = dobParts(a), y = dobParts(b); if (!x || !y) return { level: null, note: 'missing or unparseable on one side' };
  if (x.d && y.d) { if (x.s === y.s) return { level: 2, note: 'identical date' }; if (x.y === y.y || oneEdit(x.s, y.s)) return { level: 1, note: x.y === y.y ? 'same year, different day' : 'one character apart (possible typo)' }; return { level: 0, note: 'different dates' }; }
  return x.y === y.y ? { level: 1, note: 'same year; one side has year only' } : { level: 0, note: 'different years' };
}
const normClub = (c) => { if (c == null || !String(c).trim()) return ''; return stripMarks(String(c)).toLowerCase().replace(/\b(fc|club|afc|sc)\b/g, ' ').replace(/[^a-z0-9]/g, ''); };

// Compare two records field by field. Returns the per-field levels, similarity values and plain-language evidence.
function compareRecords(a, b) {
  const na = normaliseName(a.name), nb = normaliseName(b.name); const sim = nameSimilarity(na, nb);
  let nameLevel = null, nameNote = 'name missing on one side';
  if (sim != null) { const exact = na.key === nb.key; nameLevel = exact ? 3 : sim >= NAME_CLOSE ? 2 : sim >= NAME_FUZZY ? 1 : 0; nameNote = exact ? 'same after transliteration and folding' : `similarity ${sim.toFixed(3)}`; }
  const d = compareDob(a.dob, b.dob);
  const ca = normClub(a.club), cb = normClub(b.club); const clubLevel = ca && cb ? (ca === cb ? 1 : 0) : null;
  return { levels: [nameLevel, d.level, clubLevel], evidence: {
    name: { a: a.name ?? null, b: b.name ?? null, a_norm: na.text || null, b_norm: nb.text || null, similarity: sim == null ? null : Math.round(sim * 1000) / 1000, level: nameLevel == null ? null : FIELDS[0].levels[nameLevel], note: nameNote },
    dob: { a: a.dob ?? null, b: b.dob ?? null, level: d.level == null ? null : FIELDS[1].levels[d.level], note: d.note },
    club: { a: a.club ?? null, b: b.club ?? null, level: clubLevel == null ? null : FIELDS[2].levels[clubLevel], note: clubLevel == null ? 'club missing on one side' : clubLevel ? 'same club after normalisation' : 'different clubs (players move, so this is weak evidence)' } } };
}

// ---------------------------------------------------------------- Fellegi-Sunter + EM

const EPS = 1e-4; // floor for m and u so no level gets an infinite weight from a finite sample
function initialParams() {
  return { lambda: 0.05,
    m: [[0.03, 0.07, 0.2, 0.7], [0.05, 0.15, 0.8], [0.25, 0.75]],
    u: [[0.9, 0.07, 0.025, 0.005], [0.97, 0.025, 0.005], [0.9, 0.1]] };
}
// EM on unlabelled comparison vectors (arrays of levels, null = missing). No labels are used.
// E-step: posterior match probability per pair under conditional independence; M-step: weighted level frequencies.
// Missing fields are left out of both the product and the counts, so absence never counts as disagreement.
function estimateEM(vectors, { maxIter = 2000, tol = 1e-6, init = initialParams() } = {}) {
  const nF = FIELDS.length; let p = JSON.parse(JSON.stringify(init)); let iterations = 0, converged = false, ll = -Infinity;
  if (!vectors.length) return { ...p, iterations: 0, converged: false, log_likelihood: null, pairs: 0, note: 'no pairs to estimate from' };
  const g = new Array(vectors.length).fill(0);
  for (let it = 1; it <= maxIter; it++) {
    iterations = it; let L = 0;
    for (let i = 0; i < vectors.length; i++) { let pm = p.lambda, pu = 1 - p.lambda; const v = vectors[i];
      for (let f = 0; f < nF; f++) if (v[f] != null) { pm *= p.m[f][v[f]]; pu *= p.u[f][v[f]]; }
      g[i] = pm / (pm + pu); L += Math.log(pm + pu); }
    ll = L; let sumG = 0; for (const x of g) sumG += x;
    const next = { lambda: Math.min(1 - EPS, Math.max(EPS, sumG / vectors.length)), m: [], u: [] };
    for (let f = 0; f < nF; f++) {
      const k = FIELDS[f].levels.length, mc = new Array(k).fill(0), uc = new Array(k).fill(0); let mt = 0, ut = 0;
      for (let i = 0; i < vectors.length; i++) { const l = vectors[i][f]; if (l == null) continue; mc[l] += g[i]; mt += g[i]; uc[l] += 1 - g[i]; ut += 1 - g[i]; }
      next.m.push(mc.map(x => Math.max(EPS, mt > 0 ? x / mt : 1 / k))); next.u.push(uc.map(x => Math.max(EPS, ut > 0 ? x / ut : 1 / k)));
    }
    let delta = Math.abs(next.lambda - p.lambda); for (let f = 0; f < nF; f++) for (let l = 0; l < next.m[f].length; l++) delta = Math.max(delta, Math.abs(next.m[f][l] - p.m[f][l]), Math.abs(next.u[f][l] - p.u[f][l]));
    p = next; if (delta < tol) { converged = true; break; }
  }
  return { ...p, iterations, converged, log_likelihood: ll, pairs: vectors.length };
}

const log2 = (x) => Math.log(x) / Math.LN2;
const DEFAULT_THRESHOLDS = { match: 0.99, nonmatch: 0.01, min_fields: 2 };

// Score one comparison with Fellegi-Sunter log-likelihood (match) weights, w = log2(m/u) per observed field level.
// Missing fields contribute nothing and are listed as "unknown". Returns null score when it abstains.
function fellegiSunter(cmp, params, thresholds = {}) {
  const th = { ...DEFAULT_THRESHOLDS, ...thresholds }; const breakdown = []; let total = 0, observed = 0;
  FIELDS.forEach((F, f) => { const l = cmp.levels[f];
    if (l == null) { breakdown.push({ field: F.name, level: null, observed: false, m: null, u: null, weight: null, note: 'unknown: not compared, contributes nothing' }); return; }
    const m = params.m[f][l], u = params.u[f][l], w = log2(m / u); total += w; observed++;
    breakdown.push({ field: F.name, level: F.levels[l], observed: true, m: +m.toFixed(5), u: +u.toFixed(5), weight: +w.toFixed(3) }); });
  const nameObserved = cmp.levels[0] != null;
  const base = { breakdown, fields_available: observed, fields_total: FIELDS.length, auto_merge: false };
  if (!nameObserved || observed < th.min_fields) {
    return { ...base, decision: 'abstain', score: null, probability: null, needs_human: true,
      reason: `Only ${observed} of ${FIELDS.length} fields could be compared (name, birth date, club)${nameObserved ? '' : ' and the name is missing'}; at least ${th.min_fields} are needed, including the name. No score is claimed. Sent to human review.` };
  }
  const prior = log2(params.lambda / (1 - params.lambda)); const probability = 1 / (1 + Math.pow(2, -(prior + total)));
  const out = { ...base, score: +total.toFixed(3), prior_log2_odds: +prior.toFixed(3), probability: +probability.toFixed(6) };
  if (probability <= th.nonmatch) return { ...out, decision: 'non-match', needs_human: false, reason: `Match probability ${probability.toFixed(4)} is at or below ${th.nonmatch}; the evidence points to two different people.` };
  if (probability >= th.match) {
    const corroborated = cmp.levels.some((l, f) => f > 0 && l != null && breakdown[f].weight > 0);
    if (!corroborated) return { ...out, decision: 'review', needs_human: true, reason: 'The name agrees strongly but no other field supports it (birth date and club are missing or disagree). A name alone is not enough to propose a match.' };
    return { ...out, decision: 'match', needs_human: true, reason: `Match probability ${probability.toFixed(4)} is at or above ${th.match}. This is a proposal only: a person must approve it, and nothing is merged.` };
  }
  return { ...out, decision: 'review', needs_human: true, reason: `Match probability ${probability.toFixed(3)} is between ${th.nonmatch} and ${th.match}: not clear enough either way. Sent to the human review queue.` };
}

module.exports = { cypriotCanon, LETTER, LATIN_VARIANTS, FIELDS, DEFAULT_THRESHOLDS, transliterateGreek, transliterationVariants, normaliseName, fold, jaro, jaroWinkler, blockKeys, candidatePairs, compareRecords, compareDob, estimateEM, initialParams, fellegiSunter };
