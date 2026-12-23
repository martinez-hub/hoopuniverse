// The arena's warm-up (site/assets/arena/warmup.js): the motion is plain arithmetic, so it is checked here frame by frame without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAYERS, PERIOD, RIM, BALL_R, ballAt, ballsAt, hoopAt, lapAt, posesAt, rimsOut, thrown } from '../site/assets/arena/warmup.js';

const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const STEP = 1 / 60, SPAN = 5 * PERIOD;   // every shooter's makes and rim-outs repeat after five shots

test('the same time always gives the same picture', () => {
  assert.deepEqual(posesAt(12.34), posesAt(12.34));
  assert.deepEqual(ballsAt(12.34), ballsAt(12.34));
  assert.equal(posesAt(0).length, PLAYERS);
});

test('balls never jump, never sink into the floor and stay round the right half of the court', () => {
  let before = ballsAt(0);
  for (let T = STEP; T < SPAN; T += STEP) {
    const now = ballsAt(T);
    now.forEach((p, i) => {
      assert.ok(p.every(Number.isFinite), `ball ${i} at ${T}`);
      assert.ok(dist(p, before[i]) < 45 * STEP, `ball ${i} moved ${dist(p, before[i])} ft in one frame at ${T}`);
      assert.ok(p[1] >= BALL_R - 1e-6 && p[1] < 24, `ball ${i} height ${p[1]} at ${T}`);
      assert.ok(p[0] > 3 && p[0] < 49 && Math.abs(p[2]) < 25.5, `ball ${i} at ${p} at ${T}`);
    });
    before = now;
  }
});

test('a shot reaches the ring, a make falls through it and a miss bounces off', () => {
  for (let i = 0; i < 4; i++) {
    const seen = new Set();
    for (let T = 0; T < SPAN; T += STEP) {
      const [p, phase, since, miss] = ballAt(i, T);
      if (phase === 'net' || (phase === 'loose' && miss && since < STEP)) { assert.ok(Math.hypot(p[0] - RIM[0], p[2] - RIM[2]) < 0.8 && p[1] > 8 && p[1] < 11, `${p}`); seen.add(miss); }
    }
    assert.deepEqual([...seen].sort(), [false, true], `shooter ${i} should make some and miss some`);
  }
  assert.equal([0, 1, 2, 3, 4].filter(n => rimsOut(0, n)).length, 1);
});

test('hoopAt reports the last make and rim-out, and a point to watch that never jumps', () => {
  let before = hoopAt(0).watch;
  for (let T = 0; T < SPAN; T += STEP) {
    const h = hoopAt(T);
    assert.ok(h.swish >= 0 && h.swish < 2 * PERIOD && h.rim >= 0);
    assert.ok(dist(h.watch, before) < 2, `${dist(h.watch, before)} ft at ${T}`); before = h.watch;
  }
});

test('the joggers keep to one closed lap', () => {
  let before = lapAt(0), len = 0;
  for (let s = 0.05; s < 400; s += 0.05) { const p = lapAt(s); assert.ok(Math.hypot(p.x - before.x, p.z - before.z) < 0.06, `at ${s} ft`); before = p; if (!len && s > 20 && Math.hypot(p.x - lapAt(0).x, p.z - lapAt(0).z) < 0.06) len = s; }
  assert.ok(len > 100 && len < 180, `lap of ${len} ft`);
});

test('thrown starts and lands where it should', () => {
  assert.deepEqual(thrown([1, 2, 3], [9, 8, 7], 1.2, 0), [1, 2, 3]);
  assert.ok(dist(thrown([1, 2, 3], [9, 8, 7], 1.2, 1.2), [9, 8, 7]) < 1e-9);
});
