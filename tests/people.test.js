// The arena's people (site/assets/arena/people.js and people.bin): the file decodes, and the bodies hold the ball, stand on the floor and bend
// without snapping, frame by frame, without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { createServer } from 'node:http';
import { bend, createPeople, crowdFigures, decode, loadPeople, solve } from '../site/assets/arena/people.js';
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

test('each bone carries the next joint to where the pose puts it', () => {
  const chain = [['pelvis', 'thigh', 'hip'], ['thigh', 'calf', 'knee'], ['calf', 'foot', 'ankle'], ['clav', 'upA', 'shoulder'], ['upB', 'foA', 'elbow'], ['foA', 'hand', 'wrist'], ['foB', 'hand', 'wrist']];
  posesAt(3).forEach((p, i) => {
    const b = CAST[i].body, { m, pts } = solve(asset, b, p);
    for (const q of ['l', 'r']) for (const [bone, next, point] of chain) {
      const o = (asset.B[bone] ?? asset.B[`${bone}_${q}`]) * 16, v = asset.joints[b][`${next}_${q}`], got = [0, 1, 2].map(k => m[o + k] * v[0] + m[o + 4 + k] * v[1] + m[o + 8 + k] * v[2] + m[o + 12 + k]);
      assert.ok(dist(got, pts[`${point}_${q}`]) < 2e-3, `${bone}_${q} of person ${i} puts the ${point} ${dist(got, pts[`${point}_${q}`]).toFixed(3)} ft away`);
    }
  });
});

test('limbs keep their length and reach what they aim at', () => {
  for (let T = 0; T < SPAN; T += STEP) bodies(T).forEach(({ m, pts }, i) => {
    const S = asset.sizes[CAST[i].body];
    assert.ok(m.every(Number.isFinite), `person ${i} at ${T}`);
    for (const q of ['l', 'r']) {
      for (const [a, b, l] of [['shoulder', 'elbow', S.arm], ['elbow', 'wrist', S.fore], ['hip', 'knee', S.thigh], ['knee', 'ankle', S.shin]]) assert.ok(Math.abs(dist(pts[`${a}_${q}`], pts[`${b}_${q}`]) - l) < 1e-6, `${a}-${b} of person ${i} at ${T}`);
      assert.ok(pts['legShort_' + q] < 0.03, `person ${i}'s foot is ${pts['legShort_' + q].toFixed(3)} ft short of its place at ${T.toFixed(2)}`);
      assert.ok(pts['short_' + q] < 0.12, `person ${i}'s hand is ${pts['short_' + q].toFixed(3)} ft short of its place at ${T.toFixed(2)}`);
    }
  });
});

test('nothing jumps: no joint and no bone changes faster than a body can', () => {
  const dt = 1 / 240; let before = null;
  for (let T = 0; T < SPAN; T += dt) {
    const now = bodies(T);
    if (before) now.forEach(({ m, pts }, i) => {
      for (const k in pts) if (Array.isArray(pts[k])) assert.ok(dist(pts[k], before[i].pts[k]) < 0.2, `${k} of person ${i} jumps ${dist(pts[k], before[i].pts[k]).toFixed(2)} ft at ${T.toFixed(3)}`);
      for (let b = 0; b < asset.rig.length; b++) {
        const o = 16 * b, w = before[i].m; let t = 0; for (const c of [0, 1, 2, 4, 5, 6, 8, 9, 10]) t += m[o + c] * w[o + c];
        const turn = Math.acos(Math.min(1, (t - 1) / 2)) * 180 / Math.PI;
        assert.ok(turn < 14, `${asset.rig[b]} of person ${i} turns ${turn.toFixed(0)} degrees at once at ${T.toFixed(3)}`);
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

test('feet on the floor stay where they are, and no shoe goes through it', () => {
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
  const { n, pos, bone, wt } = asset.parts.shoes;
  for (let T = 0; T < SPAN; T += 1 / 20) bodies(T).forEach(({ m }, i) => {
    const P = pos[CAST[i].body]; let low = 9;
    for (let v = 0; v < n; v++) { let y = 0; for (let k = 0; k < 4; k++) { const o = 16 * bone[4 * v + k]; y += wt[4 * v + k] / 255 * (m[o + 1] * P[3 * v] + m[o + 5] * P[3 * v + 1] + m[o + 9] * P[3 * v + 2] + m[o + 13]); } low = Math.min(low, y); }
    assert.ok(low > -0.06, `person ${i}'s shoe is ${(-low).toFixed(2)} ft under the floor at ${T.toFixed(2)}`);
  });
});

test('the crowd sits: men and women with the same triangles, dressed by zone', () => {
  const c = crowdFigures(asset);
  for (const k of ['hi', 'mid', 'lo', 'photo', 'photoLo']) {
    const f = c[k], n = f.part.length;
    for (const a of ['pos', 'nrm', 'posB', 'nrmB']) assert.ok(f[a].length === 3 * n && f[a].every(Number.isFinite), `${k}.${a}`);
    assert.deepEqual([...new Set(f.part)].sort(), [1, 3, 4, 5, 6], k);
    for (const a of ['nrm', 'nrmB']) for (let i = 0; i < 3 * n; i += 3) assert.ok(Math.hypot(f[a][i], f[a][i + 1], f[a][i + 2]) < 1.2, `${k}.${a}: a normal is too long`);
    for (const p of [f.pos, f.posB]) { let lo = 9, hi = -9; for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); } assert.ok(lo > -0.3 && lo < 0.35 && hi > (k.startsWith('photo') ? 2.6 : 4) && hi < 4.9, `${k}: from ${lo.toFixed(2)} to ${hi.toFixed(2)} ft`); }
  }
  assert.ok(c.hi.part.length > 2 * c.mid.part.length && c.mid.part.length > 2 * c.lo.part.length);
});

test('bend keeps both segments and stops short of what is out of reach', () => {
  const [knee, end] = bend([0, 3, 0], [0, 0.5, 0.5], 1.6, 1.6, [0, 0, 1]);
  assert.ok(Math.abs(dist([0, 3, 0], knee) - 1.6) < 1e-9 && Math.abs(dist(knee, end) - 1.6) < 1e-9 && knee[2] > 0.25);
  assert.ok(dist([0, 3, 0], bend([0, 3, 0], [0, -9, 0], 1.6, 1.6, [0, 0, 1])[1]) < 3.2);
});

test('a file that never comes is given up', { timeout: 5000 }, async () => {
  const srv = createServer(() => {}).listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r));
  await assert.rejects(loadPeople(`http://127.0.0.1:${srv.address().port}/people.bin`, 60), /no answer in 60 ms/);
  srv.closeAllConnections(); srv.close();
});

test('headbands and ponytails face outwards, and every triangle points at a vertex that is there', () => {
  const ctx = vm.createContext({ console }); vm.runInContext(readFileSync(new URL('../site/assets/arena/three-r170.js', import.meta.url), 'utf8'), ctx);
  const pen = new Proxy({}, { get: (t, k) => t[k] ?? (() => {}), set: (t, k, v) => { t[k] = v; return true; } }), make = (w, h) => ({ width: w, height: h, getContext: () => pen });
  const { meshes } = createPeople({ T3: vm.runInContext('THREE', ctx), scene: { add() {} }, make, asset, cast: CAST }); let rings = 0;
  for (const m of meshes) {
    const { position: p, normal: n, info } = m.geometry.attributes, at = (a, v) => [a.array[3 * v], a.array[3 * v + 1], a.array[3 * v + 2]];
    for (const idx of [m.userData.full, m.userData.small]) for (let i = 0; i < idx.array.length; i += 3) {
      const t = [0, 1, 2].map(k => idx.array[i + k]); assert.ok(Math.max(...t) < p.count);
      if (!t.every(v => info.array[3 * v] === 9 || (info.array[3 * v] === 2 && info.array[3 * v + 2] === 300))) continue;
      const [a, b, c] = t.map(v => at(p, v)), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]), f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const s = t.map(v => at(n, v)).reduce((x, y) => x.map((v, k) => v + y[k])); assert.ok(f[0] * s[0] + f[1] * s[1] + f[2] * s[2] > 0, 'a ring is inside out'); rings++;
    }
  }
  assert.ok(rings > 400);
});
