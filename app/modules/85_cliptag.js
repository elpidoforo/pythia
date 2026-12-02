'use strict';
// Clip Tagger and Pitch Calibrator. Manual only: humans tag clips and click landmarks; nothing is detected or tracked.
// No video is stored or fetched. A clip is metadata plus a reference string the user supplies (never requested by the server).
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit');
const H = require('../lib/homography'); const collectors = require('../lib/collectors'); const PB = require('./96_playback');
migrate('cliptag_001', `
CREATE TABLE cliptag_tags (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, clip_ref TEXT NOT NULL, clip_url TEXT, minute INTEGER NOT NULL, tag TEXT NOT NULL, player_id TEXT, pitch_x REAL, pitch_y REAL, in_bounds INTEGER, calibration_id TEXT, label TEXT NOT NULL DEFAULT 'club-tagged', tagged_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX cliptag_tags_c ON cliptag_tags(tenant_id, clip_ref);
CREATE TABLE cliptag_calibrations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, clip_ref TEXT NOT NULL, pairs TEXT NOT NULL, homography TEXT NOT NULL, rms_m REAL NOT NULL, n_pairs INTEGER NOT NULL, error_informative INTEGER NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX cliptag_cal_c ON cliptag_calibrations(tenant_id, clip_ref);
`);
migrate('cliptag_002', `
ALTER TABLE cliptag_calibrations ADD COLUMN pitch_length REAL;
ALTER TABLE cliptag_calibrations ADD COLUMN pitch_width REAL;
`);
// Fixed vocabulary; each key is a single-letter hotkey.
const VOCAB = [['progressive_pass', 'Progressive pass', 'p'], ['pass', 'Pass', 'a'], ['shot', 'Shot', 's'], ['goal', 'Goal', 'g'], ['carry', 'Carry', 'c'], ['dribble', 'Dribble', 'd'], ['duel_won', 'Duel won', 'w'], ['duel_lost', 'Duel lost', 'l'], ['aerial_duel_won', 'Aerial duel won', 'h'], ['interception', 'Interception', 'i'], ['tackle', 'Tackle', 't'], ['clearance', 'Clearance', 'x'], ['recovery', 'Recovery', 'r'], ['pressure', 'Pressure', 'u'], ['defensive_error', 'Defensive error', 'e'], ['foul', 'Foul', 'f'], ['set_piece_delivery', 'Set-piece delivery', 'z']].map(([key, label, hotkey]) => ({ key, label, hotkey }));
const TAGS = VOCAB.map(v => v.key);
const LABEL = 'club-tagged';
const BOUNDS_MARGIN = 3; // metres outside the lines still accepted, flagged in_bounds:false
const NOTES = ['No video is stored or shipped. A clip is metadata and a reference you type; the server never opens it.', 'Tags are entered by people and labelled club-tagged. Nothing is auto-confirmed.', 'Automatic player tracking and spotting are research-grade (open code is GPU-only, some unlicensed) and out of scope for now.', 'A calibration maps one camera view only. A moving camera needs a new calibration for each view.'];

const clean = (s, max, name) => { const v = String(s ?? '').trim(); if (!v) return null; if (v.length > max) throw new HttpError(422, `${name} is longer than ${max} characters`); if (/[\u0000-\u001f]/.test(v)) throw new HttpError(422, `${name} has control characters`); return v; };
function clipRef(b) { const v = clean(b.clip_ref, 120, 'clip_ref'); if (!v) throw new HttpError(422, 'clip_ref required'); return v; }
function clipUrl(b) { const v = clean(b.clip_url, 500, 'clip_url'); if (v && /^[a-z][a-z0-9+.-]*:/i.test(v) && !/^https?:/i.test(v)) throw new HttpError(422, 'clip_url must be an http(s) address or a plain local path label; it is stored as text and never fetched'); return v; }
const synClip = (tenant, ref) => !!q.get('SELECT 1 AS x FROM clips WHERE tenant_id=? AND clip_ref=? AND is_synthetic=1', tenant, ref);
const latestCal = (tenant, ref) => q.get('SELECT * FROM cliptag_calibrations WHERE tenant_id=? AND clip_ref=? ORDER BY rowid DESC LIMIT 1', tenant, ref);
// Pitch size stored with a calibration; rows saved before sizes existed used the assumed default.
const calSize = (c) => (c && c.pitch_length && c.pitch_width ? H.pitchSize(c.pitch_length, c.pitch_width) : { ...H.PITCH });
const sizeOf = (body) => { const z = H.pitchSize(body.pitch_length_m, body.pitch_width_m); if (z.error) throw new HttpError(422, z.error); return z; };
const calView = (c) => c && ({ pitch: calSize(c), id: c.id, clip_ref: c.clip_ref, pairs: JSON.parse(c.pairs), homography: JSON.parse(c.homography), rms_m: c.rms_m, n_pairs: c.n_pairs, error_informative: !!c.error_informative, created_by: c.created_by, created_at: c.created_at, is_synthetic: !!c.is_synthetic });
const tagView = (t) => ({ id: t.id, clip_ref: t.clip_ref, clip_url: t.clip_url, minute: t.minute, tag: t.tag, player_id: t.player_id, pitch_point: t.pitch_x == null ? null : { x: t.pitch_x, y: t.pitch_y, in_bounds: !!t.in_bounds, calibration_id: t.calibration_id, pitch_size: calSize(t.calibration_id ? q.get('SELECT pitch_length, pitch_width FROM cliptag_calibrations WHERE id=?', t.calibration_id) : null) }, label: t.label, tagged_by: t.tagged_by, created_at: t.created_at, is_synthetic: !!t.is_synthetic });
// Listings and exports never carry the stored link: they carry the ONE film status (lib/filmstatus.js) and whether a link is stored. The link is returned only by the
// open route of Tagged Playback, and only when a current grant allows it.
const tagListing = (t, ctx) => { const v = tagView(t), f = PB.filmStatus(t.tenant_id, t.clip_ref, ctx); return { ...v, clip_url: null, has_stored_link: !!v.clip_url, film_status: f.status, restricted: f.restricted }; };
// Parse image points from the body: [{landmark, image:[x,y]}]
function parsePairs(body, size = H.PITCH) {
  const byId = Object.fromEntries(H.landmarksFor(size.length, size.width).map(l => [l.id, l]));
  if (!Array.isArray(body.pairs)) throw new HttpError(422, 'pairs required: [{landmark, image:[x,y]}]');
  if (body.pairs.length > 40) throw new HttpError(422, 'At most 40 pairs');
  const seen = new Set();
  return body.pairs.map(p => {
    const lm = p && byId[p.landmark]; if (!lm) throw new HttpError(422, 'Unknown landmark: ' + (p && p.landmark));
    if (seen.has(lm.id)) throw new HttpError(422, 'Landmark used twice: ' + lm.id); seen.add(lm.id);
    const im = p.image; if (!Array.isArray(im) || im.length !== 2 || !im.every(v => typeof v === 'number' && Number.isFinite(v) && v >= -50000 && v <= 50000)) throw new HttpError(422, 'image must be [x,y] numbers for ' + lm.id);
    return { landmark: lm.id, image: im, pitch: [lm.x, lm.y] };
  });
}
const MAX_TAGS = 50000, MAX_CALIBRATIONS = 2000;
function register(router) {
  router.get('/cliptag/overview', 'video.view', ({ tenant, query }) => {
    const size = sizeOf({ pitch_length_m: query.length, pitch_width_m: query.width });
    try { collectors.ensure('clips', tenant); } catch { /* synthetic clip index is optional */ }
    const base = q.all('SELECT clip_ref, player_id, minute, tag, length_s, is_synthetic FROM clips WHERE tenant_id=? ORDER BY clip_ref LIMIT 2000', tenant);
    const tagN = Object.fromEntries(q.all('SELECT clip_ref, COUNT(*) n FROM cliptag_tags WHERE tenant_id=? GROUP BY clip_ref', tenant).map(r => [r.clip_ref, r.n]));
    const cal = {}; for (const c of q.all('SELECT clip_ref, id, rms_m, n_pairs, error_informative FROM cliptag_calibrations WHERE tenant_id=? ORDER BY rowid', tenant)) cal[c.clip_ref] = c;
    const fctx = { at: now(), grants: PB.grantsOf(tenant) }, fs = (ref) => { const f = PB.filmStatus(tenant, ref, fctx); return { film_status: f.status, film_reason: f.reason, restricted: f.restricted }; };
    const clips = base.map(c => ({ ...c, is_synthetic: !!c.is_synthetic, source: 'clip index', tags: tagN[c.clip_ref] || 0, calibration: cal[c.clip_ref] || null, ...fs(c.clip_ref) }));
    const known = new Set(base.map(c => c.clip_ref));
    for (const ref of new Set([...Object.keys(tagN), ...Object.keys(cal)])) if (!known.has(ref)) clips.push({ clip_ref: ref, player_id: null, minute: null, tag: null, length_s: null, is_synthetic: false, source: 'user-supplied', tags: tagN[ref] || 0, calibration: cal[ref] || null, ...fs(ref) });
    const recent = q.all('SELECT * FROM cliptag_tags WHERE tenant_id=? ORDER BY rowid DESC LIMIT 30', tenant).map(t => tagListing(t, fctx));
    return { label: LABEL, vocabulary: VOCAB, landmarks: H.landmarksFor(size.length, size.width), pitch: size, pitch_note: size.assumed ? 'Pitch size assumed: 105 x 68 m. Enter the real size of the ground if you know it; a wrong size shifts every mapped point and the calibration error cannot show it.' : `Pitch size set by the user: ${size.length} x ${size.width} m.`, max_rms_m: 1.0, clips, recent_tags: recent, totals: { tags: q.get('SELECT COUNT(*) n FROM cliptag_tags WHERE tenant_id=?', tenant).n, calibrations: q.get('SELECT COUNT(*) n FROM cliptag_calibrations WHERE tenant_id=?', tenant).n },
      players: q.all("SELECT id, name FROM players WHERE tenant_id=? ORDER BY id LIMIT 200", tenant), notes: NOTES, evidence_label: 'proposed for our product' };
  });
  router.post('/cliptag/tag', 'video.clip', ({ tenant, user, body }) => {
    const ref = clipRef(body), url = clipUrl(body);
    if (!TAGS.includes(body.tag)) throw new HttpError(422, 'tag must be one of ' + TAGS.join(', '), { allowed: TAGS });
    const minute = body.minute; if (!Number.isInteger(minute) || minute < 0 || minute > 130) throw new HttpError(422, 'minute must be a whole number from 0 to 130');
    let player = null; if (body.player_id != null && body.player_id !== '') { player = String(body.player_id); if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', player, tenant)) throw new HttpError(404, 'Player not found'); }
    let px = null, py = null, inb = null, calId = null;
    if (body.image_point != null) {
      const ip = body.image_point; if (!Array.isArray(ip) || ip.length !== 2 || !ip.every(v => typeof v === 'number' && Number.isFinite(v))) throw new HttpError(422, 'image_point must be [x,y]');
      const cal = latestCal(tenant, ref); if (!cal) throw new HttpError(409, 'No calibration stored for this clip: calibrate first, or tag without a pitch point');
      const m = H.applyHomography(JSON.parse(cal.homography), ip); if (!m) throw new HttpError(422, 'Point cannot be mapped (on the horizon of the calibration)');
      const sz = calSize(cal), L = sz.length, W = sz.width;
      if (m[0] < -BOUNDS_MARGIN || m[0] > L + BOUNDS_MARGIN || m[1] < -BOUNDS_MARGIN || m[1] > W + BOUNDS_MARGIN) throw new HttpError(422, `Mapped point (${m[0].toFixed(1)}, ${m[1].toFixed(1)}) m is more than ${BOUNDS_MARGIN} m outside the pitch: not stored`);
      px = +m[0].toFixed(2); py = +m[1].toFixed(2); inb = (m[0] >= 0 && m[0] <= L && m[1] >= 0 && m[1] <= W) ? 1 : 0; calId = cal.id;
    }
    if (q.get('SELECT COUNT(*) n FROM cliptag_tags WHERE tenant_id=?', tenant).n >= MAX_TAGS) throw new HttpError(429, 'Tag limit reached for this workspace (' + MAX_TAGS + '). Export and ask an admin to archive.');
    const id = uid('ct'), syn = synClip(tenant, ref) ? 1 : 0;
    q.run('INSERT INTO cliptag_tags VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, tenant, ref, url, minute, body.tag, player, px, py, inb, calId, LABEL, user.id, now(), syn);
    audit.log(tenant, user.id, 'cliptag.tag', 'clip', ref, { tag_id: id, tag: body.tag, minute, player_id: player, pitch: px == null ? null : [px, py], label: LABEL, synthetic: !!syn });
    return tagView(q.get('SELECT * FROM cliptag_tags WHERE id=?', id));
  });
  router.post('/cliptag/calibrate', 'video.clip', ({ tenant, user, body }) => {
    const ref = clipRef(body), size = sizeOf(body), pairs = parsePairs(body, size);
    const res = H.computeHomography(pairs.map(p => ({ src: p.image, dst: p.pitch })));
    if (res.abstain) throw new HttpError(422, 'Calibration refused: ' + res.reason, { abstain: true, reason: res.reason, rms_m: res.rms_m ?? null, n: pairs.length });
    const pts = Array.isArray(body.map_points) ? body.map_points.slice(0, 50).filter(v => Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))) : [];
    const mapped = pts.map(p => { const m = H.applyHomography(res.H, p), pp = m ? [+m[0].toFixed(2), +m[1].toFixed(2)] : null, o = H.offPitch(pp, size, 0);
      return { image: p, pitch: pp, in_bounds: o.in_bounds, outside_m: o.outside_m, off_pitch: o.off_pitch === true ? true : o.off_pitch === false ? false : null, would_be_rejected_when_tagging: o.outside_m != null && o.outside_m > BOUNDS_MARGIN }; });
    const warnings = [...res.warnings]; const off = mapped.filter(m => m.off_pitch === true);
    if (off.length) warnings.push(`${off.length} of ${mapped.length} test point${mapped.length === 1 ? '' : 's'} map${off.length === 1 ? 's' : ''} outside the ${size.length} x ${size.width} m pitch (${off.map(m => m.outside_m + ' m outside').join(', ')}). Check the image point or the calibration landmarks.`);
    if (mapped.some(m => m.pitch == null)) warnings.push('A test point cannot be mapped (it lies on the horizon of the calibration).');
    if (size.assumed) warnings.push('Pitch size is assumed (105 x 68 m). A different real size shifts every mapped point and this error figure cannot show it.');
    const out = { ok: true, stored: false, clip_ref: ref, homography: res.H, rms_m: res.rms_m, max_err_m: res.max_err_m, per_point_err_m: res.per_point_err_m, n_pairs: res.n, error_informative: res.error_informative, warnings, max_rms_m: res.max_rms_m, pitch: size, mapped, label: LABEL };
    if (body.dry_run === true) return out;
    if (q.get('SELECT COUNT(*) n FROM cliptag_calibrations WHERE tenant_id=?', tenant).n >= MAX_CALIBRATIONS) throw new HttpError(429, 'Calibration limit reached for this workspace (' + MAX_CALIBRATIONS + ').');
    const id = uid('cc'), syn = synClip(tenant, ref) ? 1 : 0;
    q.run('INSERT INTO cliptag_calibrations(id,tenant_id,clip_ref,pairs,homography,rms_m,n_pairs,error_informative,created_by,created_at,is_synthetic,pitch_length,pitch_width) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', id, tenant, ref, JSON.stringify(pairs), JSON.stringify(res.H), res.rms_m, res.n, res.error_informative ? 1 : 0, user.id, now(), syn, size.length, size.width);
    audit.log(tenant, user.id, 'cliptag.calibrate', 'clip', ref, { calibration_id: id, n_pairs: res.n, rms_m: +res.rms_m.toFixed(4), error_informative: res.error_informative });
    return { ...out, stored: true, calibration_id: id };
  });
  router.get('/cliptag/calibration', 'video.view', ({ tenant, query }) => { const c = calView(latestCal(tenant, String(query.clip_ref || ''))); if (!c) throw new HttpError(404, 'No calibration for this clip'); return c; });
  router.get('/cliptag/export', 'export', ({ tenant, user }) => {
    const fctx = { at: now(), grants: PB.grantsOf(tenant) }, all = q.all('SELECT * FROM cliptag_tags WHERE tenant_id=? ORDER BY rowid LIMIT 50000', tenant).map(t => ({ ...tagListing(t, fctx), is_synthetic: !!t.is_synthetic }));
    const tags = all.filter(t => !t.restricted), omitted = all.length - tags.length; // restricted clips (withdrawn grant, or a source that is not exportable) are omitted
    audit.log(tenant, user.id, 'cliptag.export', 'tenant', tenant, { tags: tags.length, omitted_restricted: omitted });
    return { format: 'pythia-cliptag-events/1', tenant_id: tenant, exported_at: now(), label: LABEL, pitch_m: H.PITCH, pitch_note: 'Default pitch size 105 x 68 m is an assumption. Each calibration stores the size used; see pitch_size on each event.', coordinate_note: 'pitch_point x runs along the pitch length, y across its width (see pitch_size per event), origin at the top-left corner of the drawn pitch; unknown points are null, never 0,0.', contains_synthetic: tags.some(t => t.is_synthetic), count: tags.length, omitted_restricted: omitted, events: tags, notes: ['No video is included and no stored link is exported: each event carries its film status (metadata_only, demonstration_placeholder, unverified_link, playable_authorized, unavailable).', 'Events of restricted clips (a withdrawn grant, or a Rights Register source that is not exportable) are omitted.', ...NOTES.slice(1, 2)] };
  });
}
module.exports = { register, VOCAB, TAGS };
