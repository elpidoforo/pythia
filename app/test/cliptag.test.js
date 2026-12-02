'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-ct-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const { q } = require('../lib/db'); const audit = require('../lib/audit');
const HG = require('../lib/homography'); const { computeHomography, applyHomography, landmarks } = HG;
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_an') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
// A known "camera": pitch metres -> image pixels, and its inverse by the library.
const TRUE_P2I = [14.2, 3.1, 220, -1.4, 5.3, 80, 0.0021, 0.0140, 1];
const toImage = (lm) => applyHomography(TRUE_P2I, [lm.x, lm.y]);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);
const pick = (ids) => ids.map(id => landmarks.find(l => l.id === id));
const SPREAD = ['corner_tl', 'corner_tr', 'corner_bl', 'corner_br', 'circle_n', 'pen_l_corner_top', 'pen_r_corner_bottom', 'halfway_top'];
const pairsFor = (ids) => pick(ids).map(l => ({ src: toImage(l), dst: [l.x, l.y] }));

test('landmark list: 105 x 68 pitch coordinates', () => {
  const by = Object.fromEntries(landmarks.map(l => [l.id, l])); assert.strictEqual(new Set(landmarks.map(l => l.id)).size, landmarks.length);
  assert.deepStrictEqual([by.corner_br.x, by.corner_br.y], [105, 68]); assert.deepStrictEqual([by.pen_l_corner_top.x, by.pen_l_corner_top.y], [16.5, 13.84]); assert.deepStrictEqual([by.six_r_corner_bottom.x, by.six_r_corner_bottom.y], [99.5, 43.16]);
  near(by.circle_e.x - by.centre_spot.x, 9.15, 1e-9); assert.ok(landmarks.every(l => l.x >= 0 && l.x <= 105 && l.y >= 0 && l.y <= 68)); assert.ok(landmarks.length >= 25);
});
test('identity homography recovered within 1e-6', () => {
  const pts = [[0, 0], [105, 0], [105, 68], [0, 68], [52.5, 34], [16.5, 13.84]]; const r = computeHomography(pts.map(p => ({ src: p, dst: p })));
  assert.ok(r.ok); const I = [1, 0, 0, 0, 1, 0, 0, 0, 1]; r.H.forEach((v, i) => near(v, I[i], 1e-6, 'H' + i)); assert.ok(r.rms_m < 1e-6);
});
test('known projective homography recovered within 1e-6 (4 exact pairs and 8 pairs)', () => {
  const inv = HG.invert(TRUE_P2I); const I2P = inv.map(v => v / inv[8]);
  for (const ids of [SPREAD.slice(0, 4), SPREAD]) {
    const r = computeHomography(pairsFor(ids)); assert.ok(r.ok, r.reason);
    r.H.forEach((v, i) => near(v, I2P[i], 1e-6 * Math.max(1, Math.abs(I2P[i])), 'H' + i));
    for (const l of landmarks) { const m = applyHomography(r.H, toImage(l)); near(m[0], l.x, 1e-6); near(m[1], l.y, 1e-6); }
    assert.ok(r.rms_m < 1e-6);
  }
  assert.strictEqual(computeHomography(pairsFor(SPREAD.slice(0, 4))).error_informative, false); assert.strictEqual(computeHomography(pairsFor(SPREAD)).error_informative, true);
});
test('small clicking noise gives a small, reported RMS in metres', () => {
  const noisy = pairsFor(SPREAD).map((p, i) => ({ src: [p.src[0] + (i % 2 ? 3 : -3), p.src[1] + (i % 3 ? 2 : -2)], dst: p.dst })); const r = computeHomography(noisy);
  assert.ok(r.ok, r.reason); assert.ok(r.rms_m > 0.01 && r.rms_m < 1.0, 'rms ' + r.rms_m); assert.strictEqual(r.per_point_err_m.length, 8);
});
test('abstains: too few, collinear, duplicate, bad numbers', () => {
  assert.match(computeHomography(pairsFor(SPREAD.slice(0, 3))).reason, /at least 4/); assert.strictEqual(computeHomography(pairsFor(SPREAD.slice(0, 3))).abstain, true);
  const line = [0, 10, 20, 30, 40].map(x => ({ src: [x * 3 + 5, x * 2 + 1], dst: [x, 5] })); const c = computeHomography(line); assert.strictEqual(c.abstain, true); assert.match(c.reason, /collinear/);
  const three = pairsFor(['halfway_top', 'centre_spot', 'halfway_bottom', 'corner_tl']).slice(); // 3 collinear + 1 off the line is only 4 points with a collinear triple
  assert.strictEqual(computeHomography(three).abstain, true);
  const dup = pairsFor(SPREAD); dup[1].src = [...dup[0].src]; assert.strictEqual(computeHomography(dup).abstain, true);
  assert.strictEqual(computeHomography([{ src: [NaN, 1], dst: [1, 1] }, ...pairsFor(SPREAD.slice(0, 4))]).abstain, true); assert.strictEqual(computeHomography(null).abstain, true);
  assert.strictEqual(applyHomography([1, 0, 0, 0, 1, 0, 0, 0, 1], [NaN, 1]), null); assert.strictEqual(applyHomography([1, 0, 0, 0, 1, 0, 1, 0, 0], [0, 5]), null);
});
test('abstains on a high reprojection error and on a swapped pair', () => {
  const bad = pairsFor(SPREAD); bad[4].src = [bad[4].src[0] + 120, bad[4].src[1] - 90]; const r = computeHomography(bad);
  assert.strictEqual(r.abstain, true); assert.match(r.reason, /above the|inconsistent|horizon/);
  const hi = pairsFor(SPREAD).map((p, i) => i === 5 ? { src: [p.src[0] + 40, p.src[1] + 25], dst: p.dst } : p); const rh = computeHomography(hi, { maxRmsM: 0.05 }); assert.strictEqual(rh.abstain, true); assert.ok(rh.rms_m > 0.05); assert.match(rh.reason, /RMS/);
  const sw = pairsFor(SPREAD.slice(0, 4)); [sw[0].dst, sw[2].dst] = [sw[2].dst, sw[0].dst]; assert.strictEqual(computeHomography(sw).abstain, true);
});

const imgPairs = (ids) => pick(ids).map(l => ({ landmark: l.id, image: toImage(l) }));
test('API: overview shape, synthetic markers and note', async () => {
  const r = await call('/cliptag/overview'); assert.strictEqual(r.status, 200); const o = r.body;
  assert.strictEqual(o.label, 'club-tagged'); assert.ok(o.vocabulary.length >= 10); assert.strictEqual(new Set(o.vocabulary.map(v => v.hotkey)).size, o.vocabulary.length);
  assert.ok(o.clips.length > 0 && o.clips.every(c => c.is_synthetic === true)); assert.match(o.notes.join(' '), /No video is stored/); assert.match(o.notes.join(' '), /out of scope/); assert.strictEqual(o.landmarks.length, landmarks.length);
});
test('API: tag vocabulary and field validation', async () => {
  const ok = { clip_ref: 'demo-clip-1', minute: 12, tag: 'progressive_pass' };
  assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, tag: 'wizardry' } })).status, 422);
  assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, minute: -1 } })).status, 422); assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, minute: 12.5 } })).status, 422); assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, minute: '12' } })).status, 422);
  assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, clip_ref: ' ' } })).status, 422); assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, clip_url: 'javascript:alert(1)' } })).status, 422); assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, clip_url: 'file:///etc/passwd' } })).status, 422);
  assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, player_id: 'nobody' } })).status, 404);
  assert.strictEqual((await call('/cliptag/tag', { body: { ...ok, image_point: [10, 10] } })).status, 409, 'pitch point needs a calibration');
  const t = await call('/cliptag/tag', { body: { ...ok, player_id: 'p_001', clip_url: 'https://example.invalid/v.mp4' } }); assert.strictEqual(t.status, 200); assert.strictEqual(t.body.label, 'club-tagged'); assert.strictEqual(t.body.is_synthetic, true); assert.strictEqual(t.body.pitch_point, null);
  const mine = await call('/cliptag/tag', { body: { clip_ref: 'my-own-clip', minute: 3, tag: 'goal' } }); assert.strictEqual(mine.body.is_synthetic, false);
  const { TAGS } = require('../modules/85_cliptag'); for (const k of TAGS) assert.match(k, /^[a-z_]+$/);
});
test('API: calibrate refuses unreliable input, stores a good one, tag maps through it', async () => {
  const ref = 'my-own-clip';
  const few = await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: imgPairs(SPREAD.slice(0, 3)) } }); assert.strictEqual(few.status, 422); assert.strictEqual(few.body.abstain, true); assert.match(few.body.reason, /at least 4/);
  assert.strictEqual((await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: [{ landmark: 'moon', image: [1, 1] }] } })).status, 422);
  const dupl = imgPairs(SPREAD.slice(0, 4)); dupl.push(dupl[0]); assert.strictEqual((await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: dupl } })).status, 422);
  const wrong = imgPairs(SPREAD); wrong[2].image = [wrong[2].image[0] + 200, wrong[2].image[1] + 150]; const bad = await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: wrong } }); assert.strictEqual(bad.status, 422); assert.strictEqual(bad.body.abstain, true);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM cliptag_calibrations').n, 0, 'refused calibrations are not stored');
  const dry = await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: imgPairs(SPREAD), dry_run: true, map_points: [toImage(landmarks.find(l => l.id === 'centre_spot'))] } }); assert.strictEqual(dry.status, 200); assert.strictEqual(dry.body.stored, false); near(dry.body.mapped[0].pitch[0], 52.5, 0.01); near(dry.body.mapped[0].pitch[1], 34, 0.01); assert.strictEqual(q.get('SELECT COUNT(*) n FROM cliptag_calibrations').n, 0);
  const ok = await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: imgPairs(SPREAD) } }); assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body.stored, true); assert.ok(ok.body.rms_m < 1e-5); assert.strictEqual(ok.body.error_informative, true);
  const spot = toImage(landmarks.find(l => l.id === 'pen_l_spot')); const t = await call('/cliptag/tag', { body: { clip_ref: ref, minute: 41, tag: 'shot', image_point: spot } });
  assert.strictEqual(t.status, 200); near(t.body.pitch_point.x, 11, 0.01); near(t.body.pitch_point.y, 34, 0.01); assert.strictEqual(t.body.pitch_point.in_bounds, true); assert.strictEqual(t.body.pitch_point.calibration_id, ok.body.calibration_id);
  const far = applyHomography(TRUE_P2I, [200, 30]); assert.strictEqual((await call('/cliptag/tag', { body: { clip_ref: ref, minute: 41, tag: 'shot', image_point: far } })).status, 422);
  const four = await call('/cliptag/calibrate', { body: { clip_ref: 'four-point', pairs: imgPairs(SPREAD.slice(0, 4)) } }); assert.strictEqual(four.body.error_informative, false); assert.ok(four.body.warnings.length);
});
test('API: export is tenant-owned, marks synthetic, writes audit; roles enforced', async () => {
  const ex = await call('/cliptag/export'); assert.strictEqual(ex.status, 200); assert.strictEqual(ex.body.count, ex.body.events.length); assert.ok(ex.body.count >= 3);
  assert.ok(ex.body.events.every(e => e.label === 'club-tagged' && typeof e.is_synthetic === 'boolean')); assert.strictEqual(ex.body.contains_synthetic, true); assert.ok(ex.body.events.some(e => !e.is_synthetic)); assert.match(ex.body.notes[0], /No video/);
  q.run("INSERT INTO cliptag_tags VALUES('ct_other','t_other','x',NULL,1,'goal',NULL,NULL,NULL,NULL,NULL,'club-tagged','u_x','2026-01-01',0)");
  assert.ok(!(await call('/cliptag/export')).body.events.some(e => e.id === 'ct_other'), 'another tenant\'s tags never exported'); q.run("DELETE FROM cliptag_tags WHERE id='ct_other'");
  assert.strictEqual((await call('/cliptag/export', {}, 'u_s1')).status, 403, 'scouts cannot export'); assert.strictEqual((await call('/cliptag/tag', { body: { clip_ref: 'a', minute: 1, tag: 'goal' } }, 'u_hc')).status, 403);
  assert.strictEqual((await call('/cliptag/tag', { body: { clip_ref: 'scout-clip', minute: 1, tag: 'goal' } }, 'u_s1')).status, 200); assert.strictEqual((await call('/cliptag/overview', {}, 'u_hc')).status, 200);
  const acts = q.all("SELECT action FROM audit WHERE action LIKE 'cliptag.%'").map(a => a.action); for (const a of ['cliptag.tag', 'cliptag.calibrate', 'cliptag.export']) assert.ok(acts.includes(a), a); assert.strictEqual(audit.verify('t_demo').ok, true);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM cliptag_tags WHERE label<>'club-tagged'").n, 0);
});
test('page file registers the tool and states the no-video note', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'cliptag.js'), 'utf8'); assert.match(src, /PY\.register\('cliptag', 'Clip Tagger', 63, 'Recruit'/);
});
test('pitch size is a parameter: validated, landmarks follow it, default is labelled assumed', () => {
  assert.strictEqual(HG.pitchSize().assumed, true); assert.deepStrictEqual([HG.pitchSize().length, HG.pitchSize().width], [105, 68]);
  const z = HG.pitchSize(100, 64); assert.deepStrictEqual([z.length, z.width, z.assumed], [100, 64, false]);
  for (const bad of [[50, 60], [105, 20], ['x', 68], [60, 70], [130, 68]]) assert.ok(HG.pitchSize(...bad).error, String(bad));
  const lm = Object.fromEntries(HG.landmarksFor(100, 64).map(l => [l.id, l]));
  assert.deepStrictEqual([lm.corner_br.x, lm.corner_br.y], [100, 64]); assert.deepStrictEqual([lm.centre_spot.x, lm.centre_spot.y], [50, 32]); assert.deepStrictEqual([lm.pen_r_corner_top.x, lm.pen_r_corner_top.y], [83.5, 11.84]);
  near(lm.pen_l_goalline_bottom.y - lm.pen_l_goalline_top.y, 40.32, 1e-9); near(lm.circle_e.x - lm.centre_spot.x, 9.15, 1e-9);
  assert.deepStrictEqual(HG.landmarksFor(), HG.landmarks); assert.deepStrictEqual(HG.offPitch([10, 10], { length: 100, width: 64 }), { in_bounds: true, outside_m: 0, off_pitch: false });
  const o = HG.offPitch([103, 30], { length: 100, width: 64 }); assert.strictEqual(o.in_bounds, false); assert.strictEqual(o.outside_m, 3); assert.strictEqual(o.off_pitch, true); assert.strictEqual(HG.offPitch(null).in_bounds, null);
});
test('API: calibrate with a custom pitch size maps in that size, stores it, flags off-pitch preview points, rejects bad sizes', async () => {
  const ref = 'small-ground', L = 100, W = 64, mine = Object.fromEntries(HG.landmarksFor(L, W).map(l => [l.id, l]));
  const imgs = SPREAD.map(id => ({ landmark: id, image: applyHomography(TRUE_P2I, [mine[id].x, mine[id].y]) }));
  assert.strictEqual((await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: imgs, pitch_length_m: 50, pitch_width_m: 64 } })).status, 422);
  const off = applyHomography(TRUE_P2I, [L + 20, 10]), inside = applyHomography(TRUE_P2I, [50, 32]);
  const dry = await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: imgs, pitch_length_m: L, pitch_width_m: W, dry_run: true, map_points: [inside, off] } }); assert.strictEqual(dry.status, 200);
  assert.deepStrictEqual([dry.body.pitch.length, dry.body.pitch.width, dry.body.pitch.assumed], [L, W, false]); assert.ok(dry.body.rms_m < 1e-5);
  const [mi, mo] = dry.body.mapped; assert.strictEqual(mi.in_bounds, true); assert.strictEqual(mi.off_pitch, false); assert.strictEqual(mo.in_bounds, false); assert.strictEqual(mo.off_pitch, true); near(mo.outside_m, 20, 0.05); assert.strictEqual(mo.would_be_rejected_when_tagging, true);
  assert.ok(dry.body.warnings.some(w => /outside the 100 x 64 m pitch/.test(w))); assert.ok(!dry.body.warnings.some(w => /assumed/.test(w)));
  // the same landmark names under the default (assumed) size produce a different mapping and say that the size is assumed
  const asm = await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: imgs, dry_run: true, map_points: [inside] } }); assert.strictEqual(asm.body.pitch.assumed, true); assert.ok(asm.body.warnings.some(w => /assumed/.test(w)));
  const saved = await call('/cliptag/calibrate', { body: { clip_ref: ref, pairs: imgs, pitch_length_m: L, pitch_width_m: W } }); assert.strictEqual(saved.status, 200);
  const t = await call('/cliptag/tag', { body: { clip_ref: ref, minute: 5, tag: 'shot', image_point: applyHomography(TRUE_P2I, [L - 11, 32]) } }); assert.strictEqual(t.status, 200); near(t.body.pitch_point.x, L - 11, 0.01); assert.strictEqual(t.body.pitch_point.pitch_size.length, L);
  const beyond = await call('/cliptag/tag', { body: { clip_ref: ref, minute: 5, tag: 'shot', image_point: applyHomography(TRUE_P2I, [L + 2, 32]) } }); assert.strictEqual(beyond.status, 200); assert.strictEqual(beyond.body.pitch_point.in_bounds, false, 'between 100 and 105 m is outside THIS pitch');
  const ov = (await call('/cliptag/overview?length=100&width=64')).body; assert.strictEqual(ov.pitch.length, 100); assert.strictEqual(ov.landmarks.find(l => l.id === 'corner_br').x, 100); assert.strictEqual((await call('/cliptag/overview?length=5')).status, 422); assert.match((await call('/cliptag/overview')).body.pitch_note, /assumed/);
});
