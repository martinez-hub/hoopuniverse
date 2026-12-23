// The arena's people (site/assets/arena/people.js and people.bin): the file decodes, and the bodies hold the ball, stand on the floor and bend
// without snapping, frame by frame, without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { bend, crowdFigures, decode, solve } from '../site/assets/arena/people.js';
import { BALL_R, CAST, PERIOD, PLAYERS, ballAt, ballsAt, posesAt } from '../site/assets/arena/warmup.js';

const file = gunzipSync(readFileSync(new URL('../site/assets/arena/people.bin', import.meta.url)));
const asset = decode(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const STEP = 1 / 60, SPAN = 5 * PERIOD;
const bodies = T => posesAt(T).map((p, i) => solve(asset, CAST[i].body, p));

test('the file holds four bodies and every part fits them', () => {
  assert.deepEqual(asset.bodies, ['guard', 'big', 'woman', 'coach']);
  assert.equal(asset.joints.length, 4);
  for (const [name, p] of Object.entries(asset.parts)) {
    for (const idx of [p.idx, p.idx2].filter(Boolean)) assert.ok(idx.length % 3 === 0 && Math.max(...idx) < p.n, `${name}: a triangle points past the last vertex`);
    for (let i = 0; i < p.n; i++) assert.equal(p.wt[4 * i] + p.wt[4 * i + 1] + p.wt[4 * i + 2] + p.wt[4 * i + 3], 255, `${name}: bone weights of vertex ${i}`);
    assert.ok(Math.max(...p.bone) < asset.rig.length, name);
    for (const pos of Object.values(p.pos)) assert.ok(pos.every(v => v > -3 && v < 7), `${name}: a vertex is out of the box`);
  }
  assert.throws(() => decode(new ArrayBuffer(16)), /not the expected file/);
});

test('everybody in the cast has a body that has their clothes', () => {
  assert.equal(CAST.length, PLAYERS);
  for (const c of CAST) for (const k of c.parts || ['skin', 'eyes', 'hair', 'shirt', 'shorts', 'socks', 'shoes']) assert.ok(asset.parts[k].pos[c.body], `${k} on body ${c.body}`);
});

test('in the rest pose the bones leave the body where it is', () => {
  // the crowd's and the players' matrices take rest joints to posed joints: check it through the head
  const p = posesAt(3)[8], { m, pts } = solve(asset, 3, p), o = asset.B.head * 16, h = asset.joints[3].head;
  const got = [0, 1, 2].map(k => m[o + k] * h[0] + m[o + 4 + k] * h[1] + m[o + 8 + k] * h[2] + m[o + 12 + k]);
  assert.ok(dist(got, pts.head) < 1e-5);
});

test('limbs keep their length, reach what they aim at and never snap', () => {
  let before = null;
  for (let T = 0; T < SPAN; T += STEP) {
    const now = bodies(T);
    now.forEach(({ m, pts }, i) => {
      const S = asset.sizes[CAST[i].body];
      assert.ok(m.every(Number.isFinite), `person ${i} at ${T}`);
      for (const q of ['l', 'r']) {
        for (const [a, b, l] of [['shoulder', 'elbow', S.arm], ['elbow', 'wrist', S.fore], ['hip', 'knee', S.thigh], ['knee', 'ankle', S.shin]]) assert.ok(Math.abs(dist(pts[`${a}_${q}`], pts[`${b}_${q}`]) - l) < 1e-6, `${a}-${b} of person ${i} at ${T}`);
        assert.ok(pts['legShort_' + q] < 0.03, `person ${i}'s foot is ${pts['legShort_' + q].toFixed(3)} ft short of its place at ${T.toFixed(2)}`);
        if (before) for (const k of ['elbow', 'wrist', 'knee', 'ankle']) assert.ok(dist(pts[`${k}_${q}`], before[i].pts[`${k}_${q}`]) < 0.6, `${k} of person ${i} moved ${dist(pts[`${k}_${q}`], before[i].pts[`${k}_${q}`]).toFixed(2)} ft in a frame at ${T.toFixed(2)}`);
      }
    });
    before = now;
  }
});

test('a held ball lies in the palms', () => {
  const gap = (s, q, ball) => Math.abs(dist(s.pts['palm_' + q], ball) - BALL_R);
  for (let T = 0; T < SPAN; T += STEP) {
    const now = bodies(T);
    for (let i = 0; i < 4; i++) {
      const [ball, phase] = ballAt(i, T), t = ((T - i * PERIOD / 4) % PERIOD + PERIOD) % PERIOD;
      if (phase === 'shooter' && (t < 0.02 || t > 1.52)) assert.ok(gap(now[i], 'r', ball) < 0.12, `shooter ${i}'s right palm is ${gap(now[i], 'r', ball).toFixed(2)} ft off the ball ${t.toFixed(2)} s after the catch`);
      if (phase === 'shooter' && t > 1.52 && t < 1.8) assert.ok(gap(now[i], 'l', ball) < 0.12, `shooter ${i}'s left palm is ${gap(now[i], 'l', ball).toFixed(2)} ft off the ball at ${t.toFixed(2)}`);
      if (phase === 'rebounder') for (const q of ['l', 'r']) assert.ok(gap(now[4 + i % 2], q, ball) < 0.12, `rebounder ${i % 2}'s ${q} palm is ${gap(now[4 + i % 2], q, ball).toFixed(2)} ft off the ball at ${t.toFixed(2)}`);
    }
  }
});

test('no ball passes through the body of whoever holds it', () => {
  for (let T = 0; T < SPAN; T += STEP) {
    const now = bodies(T), balls = ballsAt(T);
    now.forEach(({ pts }, i) => balls.forEach((b, j) => {
      const u = Math.min(1, Math.max(0, (b[1] - pts.pelvis[1]) / (pts.chest[1] - pts.pelvis[1]))), mid = pts.pelvis.map((v, k) => v + (pts.chest[k] - v) * u);
      if (b[1] > pts.pelvis[1] - 0.3 && b[1] < pts.chest[1] + 0.8) assert.ok(Math.hypot(b[0] - mid[0], b[2] - mid[2]) > BALL_R + 0.3, `ball ${j} is inside person ${i} at ${T.toFixed(2)}`);
    }));
  }
});

test('feet on the floor stay where they are, and never go below it', () => {
  let before = null;
  for (let T = 0; T < SPAN; T += STEP) {
    const poses = posesAt(T), now = poses.map((p, i) => solve(asset, CAST[i].body, p));
    now.forEach(({ pts }, i) => ['r', 'l'].forEach((q, j) => {
      const S = asset.sizes[CAST[i].body], [, up, , pitch = 0] = poses[i].feet[j];
      assert.ok(pts['ankle_' + q][1] > S.ankle - 0.05, `person ${i}'s ankle is ${pts['ankle_' + q][1].toFixed(2)} ft high at ${T.toFixed(2)}`);
      const flat = up === 0 && pitch === 0 && before && before.poses[i].feet[j][1] === 0;
      if (flat && i !== 4 && i !== 5) assert.ok(Math.hypot(pts['ankle_' + q][0] - before.now[i].pts['ankle_' + q][0], pts['ankle_' + q][2] - before.now[i].pts['ankle_' + q][2]) < 0.03, `person ${i}'s foot slides at ${T.toFixed(2)}`);
    }));
    before = { poses, now };
  }
});

test('the crowd sits: men and women with the same triangles, dressed by zone', () => {
  const c = crowdFigures(asset);
  for (const k of ['hi', 'mid', 'lo', 'photo', 'photoLo']) {
    const f = c[k], n = f.part.length;
    for (const a of ['pos', 'nrm', 'posB', 'nrmB']) assert.ok(f[a].length === 3 * n && f[a].every(Number.isFinite), `${k}.${a}`);
    assert.deepEqual([...new Set(f.part)].sort(), [1, 3, 4, 5, 6], k);
    for (const p of [f.pos, f.posB]) { let lo = 9, hi = -9; for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); } assert.ok(lo > -0.3 && lo < 0.35 && hi > (k.startsWith('photo') ? 2.6 : 4) && hi < 4.9, `${k}: from ${lo.toFixed(2)} to ${hi.toFixed(2)} ft`); }
  }
  assert.ok(c.hi.part.length > 2 * c.mid.part.length && c.mid.part.length > 2 * c.lo.part.length);
});

test('bend keeps both segments and stops short of what is out of reach', () => {
  const [knee, end] = bend([0, 3, 0], [0, 0.5, 0.5], 1.6, 1.6, [0, 0, 1]);
  assert.ok(Math.abs(dist([0, 3, 0], knee) - 1.6) < 1e-9 && Math.abs(dist(knee, end) - 1.6) < 1e-9 && knee[2] > 0.25);
  assert.ok(dist([0, 3, 0], bend([0, 3, 0], [0, -9, 0], 1.6, 1.6, [0, 0, 1])[1]) < 3.2);
});
