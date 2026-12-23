// The warm-up on the right half of the court: four shooters, two rebounders, two joggers and a coach.
// Everybody and every ball is a function of the time T alone, so the same T always gives the same picture, and a
// fixed T is a still. The first half of this file is plain arithmetic (no THREE, no DOM), so Node can test it;
// createWarmup() at the end draws it, with the bodies of people.js.
//
// World units are feet, as in arena-core: X = court x - 47, Y up, Z = court y - 25. A body is described in its own
// frame: [right, up, forward], with yaw 0 facing +Z.

import { createPeople } from './people.js';

export const RIM = [41.75, 10, 0];       // centre of the right hoop's ring
export const BALL_R = 0.39;
const G = 32.17;                         // ft/s^2
export const PERIOD = 6.4;               // one shooter's cycle, catch to catch, in seconds
const RELEASE = 1.95, FLIGHT = 1.15, AT_RIM = RELEASE + FLIGHT;   // seconds after the catch
const REBOUND = AT_RIM + 0.9, PASS = 5.5;
const STILL = 2.75;                      // T = 0 shows this moment: a ball in the air, another being passed

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (a, b, t) => { const u = clamp((t - a) / (b - a)); return u * u * (3 - 2 * u); };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const mod = (a, n) => ((a % n) + n) % n;

// The cast, made up: shooters, rebounders, joggers, coach. body: which body of people.bin; k: its height against the first one's.
const TALL = [1, 6.8 / 6.35, 6.05 / 6.35, 6.0 / 6.35];
const SKIN = ['#dca67e', '#bd8459', '#96613f', '#784b32', '#5c3a28'], KITS = [{ shirt: '#c2410c', shorts: '#1b1712', trim: '#fff1e0' }, { shirt: '#ece5d8', shorts: '#c2410c', trim: '#c2410c' }];
const kit = (n, o) => ({ ...KITS[n], sock: '#f3efe8', shoe: n ? '#17181c' : '#f1ede6', stripe: 1, accent: n ? '#ece5d8' : '#c2410c', gear: n ? '#17181c' : '#1b1712', ...o });
export const CAST = [
  kit(0, { body: 0, no: 7, skin: SKIN[1], hair: '#1a120d', style: [0.07, 0.012, 0.05, 0.03], beard: 0.55, sleeves: [0.2, 0] }),
  kit(1, { body: 2, no: 21, skin: SKIN[3], hair: '#120c09', style: [0.022, 0.018, 0.01, 0], tail: true, band: true, beard: 0, brows: 0.7 }),
  kit(0, { body: 0, no: 34, skin: SKIN[4], hair: '#0b0807', style: [0.012, 0.004, 0, 0], beard: 0.8, sleeves: [1, 0.2] }),
  kit(1, { body: 1, no: 5, skin: SKIN[0], hair: '#3a2415', style: [0.12, 0.035, 0.08, 0.05], beard: 0.35 }),
  kit(1, { body: 1, no: 42, skin: SKIN[2], hair: '#0f0a08', style: [0.02, 0.008, 0.01, 0], beard: 0.7, knee: 1 }),
  kit(0, { body: 0, no: 11, skin: SKIN[3], hair: '#0c0807', style: [0.24, 0.19, 0.12, 0.05], beard: 0.4, band: true, shoe: '#c2410c', accent: '#fff1e0' }),
  kit(0, { body: 2, no: 3, skin: SKIN[0], hair: '#4a2c17', style: [0.03, 0.022, 0.01, 0], tail: true, beard: 0, brows: 0.6 }),
  kit(1, { body: 0, no: 15, skin: SKIN[2], hair: '#100b08', style: [0.16, 0.012, 0.1, 0.04], beard: 0.2, sleeves: [0, 1] }),
  { body: 3, parts: ['skin', 'eyes', 'hair', 'sleeves', 'trousers', 'shoes'], skin: SKIN[1], hair: '#77726c', style: [0.03, 0.012, 0.02, 0], beard: 0.5, brows: 0.6, shirt: '#4a5262', shorts: '#25282f', trim: '#c2410c', shoe: '#17181c', sock: '#e9e4da' },
];
const tallOf = i => TALL[CAST[i].body];

// Shooters stand just outside the three-point line, at these angles off the line from the hoop to mid-court.
const SHOOTERS = [-54, -17, 21, 55].map((deg, i) => {
  const a = deg * Math.PI / 180, r = 24.6, x = RIM[0] - r * Math.cos(a), z = r * Math.sin(a);
  return { x, z, yaw: Math.atan2(RIM[0] - x, RIM[2] - z), lag: i * PERIOD / 4, by: i % 2, k: tallOf(i) };
});
const REBOUNDERS = [[39.6, 2.3], [39.9, -2.5]].map(([x, z], i) => ({ x, z, yaw: Math.atan2(RIM[0] - x, RIM[2] - z), k: tallOf(4 + i) }));
export const PLAYERS = SHOOTERS.length + REBOUNDERS.length + 3;

// Body frame to world: right is -X for a body facing +Z.
export function toWorld(body, p) {
  const s = Math.sin(body.yaw), c = Math.cos(body.yaw);
  return [body.x - c * p[0] + s * p[2], p[1], body.z + s * p[0] + c * p[2]];
}
// A ball thrown from a to b in t seconds, seen after s seconds.
export function thrown(a, b, t, s) {
  const u = s / t, vy = (b[1] - a[1]) / t + G * t / 2;
  return [a[0] + (b[0] - a[0]) * u, a[1] + vy * s - G * s * s / 2, a[2] + (b[2] - a[2]) * u];
}

// ------------------------------------------------------------------ the shooters and their balls
const jump = t => { const u = (t - 1.72) / 0.52; return u > 0 && u < 1 ? 3.6 * u * (1 - u) : 0; };
// Where a shooter's own ball is, in the shooter's frame, from the catch (0) to the release; k: the shooter's height against 6 ft 4.
function handled(t, k) {
  const bounce = (t0, a, b) => { const u = (t - t0) / 0.52; return [a[0] + (b[0] - a[0]) * u, BALL_R + (a[1] - BALL_R) * (2 * u - 1) ** 2, a[2] + (b[2] - a[2]) * u]; };
  const [chest, top, dip, rise, set, let_go] = [[0, 4.25, 1.15], [0.85, 2.95, 1.1], [0.22, 2.95, 1.25], [0.2, 4.7, 1.45], [0.2, 6.35, 0.95], [0.18, 7.35, 1.35]].map(p => p.map(v => v * k));
  if (t < 0.28) return mix(chest, top, ease(0, 0.28, t));
  if (t < 0.80) return bounce(0.28, top, top);
  if (t < 1.32) return bounce(0.80, top, top);
  if (t < 1.52) return mix(top, dip, ease(1.32, 1.52, t));
  if (t < 1.80) { const u = ease(1.52, 1.80, t), a = mix(dip, rise, u), b = mix(rise, set, u); return mix(a, b, u); }
  return mix(set, let_go, clamp((t - 1.80) / (RELEASE - 1.80)) ** 1.4);
}
// One shot in five rims out; which ones depends on the shooter and the count of the shot.
export const rimsOut = (i, n) => mod(n * 7 + i * 3 + 1, 5) === 0;

// Ball i at time T: [position, phase, seconds since it reached the rim (negative before), rimmed out?].
export function ballAt(i, T) {
  const s = SHOOTERS[i], r = REBOUNDERS[s.by], c = T - s.lag, n = Math.floor(c / PERIOD), t = c - n * PERIOD, miss = rimsOut(i, n);
  const last = handled(RELEASE, s.k), start = toWorld(s, [last[0], last[1] + jump(RELEASE), last[2]]);
  const dir = [RIM[0] - s.x, RIM[2] - s.z], dl = Math.hypot(...dir), d = dir.map(v => v / dl);
  const top = miss ? [RIM[0] + d[0] * 0.72, RIM[1] + 0.42, RIM[2] + d[1] * 0.72] : [RIM[0], RIM[1] + 0.1, RIM[2]];
  const since = t - AT_RIM;
  if (t < RELEASE) { const h = handled(t, s.k); return [toWorld(s, [h[0], h[1] + jump(t), h[2]]), 'shooter', since, miss]; }
  if (t < AT_RIM) return [thrown(start, top, FLIGHT, t - RELEASE), 'shot', since, miss];
  const grab = toWorld(r, [0, miss ? 6.3 : 3.6, 1.4]), chest = toWorld(facing(r, s), [0, 4.35 * r.k, 1.15]);
  if (t < REBOUND) {
    if (miss) return [thrown(top, grab, REBOUND - AT_RIM, since), 'loose', since, miss];
    // through the net (slowed), then free fall, one bounce, and up into the hands
    const u = since / (REBOUND - AT_RIM), x = top[0] + (grab[0] - top[0]) * u, z = top[2] + (grab[2] - top[2]) * u;
    if (since < 0.12) return [[x, top[1] - since * 12, z], 'net', since, miss];
    const y0 = top[1] - 1.44, v0 = 11, f = since - 0.12, fall = (-v0 + Math.sqrt(v0 * v0 + 2 * G * (y0 - BALL_R))) / G;
    if (f < fall) return [[x, y0 - v0 * f - G * f * f / 2, z], 'loose', since, miss];
    const up = REBOUND - AT_RIM - 0.12 - fall, v = (grab[1] - BALL_R) / up + G * up / 2, g = f - fall;
    return [[x, BALL_R + v * g - G * g * g / 2, z], 'loose', since, miss];
  }
  if (t < PASS) return [toWorld({ x: r.x, z: r.z, yaw: rebounderYaw(r, s, t) }, mix([0, miss ? 6.3 : 3.6, 1.4], [0, 4.35 * r.k, 1.15], ease(REBOUND, REBOUND + 0.7, t))), 'rebounder', since, miss];
  return [thrown(chest, toWorld(s, handled(0, s.k)), PERIOD - PASS, t - PASS), 'pass', since, miss];
}
function facing(r, s) { return { x: r.x, z: r.z, yaw: Math.atan2(s.x - r.x, s.z - r.z) }; }
// He turns from the hoop to the shooter with the ball, and back after the pass.
const rebounderYaw = (r, s, t) => turn(r.yaw, facing(r, s).yaw, turned(t));
const turned = t => ease(REBOUND + 0.1, PASS - 0.25, t) * (1 - ease(PASS + 0.1, PASS + 0.7, t));
const turn = (a, b, t) => a + (mod(b - a + Math.PI, 2 * Math.PI) - Math.PI) * t;

// ------------------------------------------------------------------ poses, in the terms people.js solves
// A hand is either at a wrist position, or on a ball: { hold: the ball's centre, from: the direction from there to the hand }. Two hands
// can be blended. All of it in the body frame [right, up, forward], in the player's own feet.
const free = (at, palm, fing, curl, pole) => ({ at, palm, fing, curl, pole });
const onBall = (hold, from, fing, curl, pole) => ({ hold, from, fing, curl, pole });
const blend = (a, b, t, bulge) => (t <= 0 ? a : t >= 1 ? b : { mix: [a, b, t, bulge] });
const other = h => (h.mix ? { mix: [other(h.mix[0]), other(h.mix[1]), h.mix[2], h.mix[3] && [-h.mix[3][0], h.mix[3][1], h.mix[3][2]]] } : Object.fromEntries(Object.entries(h).map(([q, v]) => [q, Array.isArray(v) && q !== 'hold' ? [-v[0], v[1], v[2]] : v])));   // the same for the left hand, on the same ball
const tall = (h, k) => ({ ...h, at: h.at.map(v => v * k) });
const HANG = free([0.80, 3.0, 0.2], [-1, 0, -0.15], [-0.05, -1, 0.12], 0.45, [0.5, -0.3, -1]), READY = free([0.4, 4.05, 0.95], [-0.55, 0.1, 0.8], [0.1, 0.85, 0.5], 0.25, [0.7, -0.9, -0.2]), GUIDE = free([0.86, 3.3, 0.72], [-0.7, -0.6, 0.2], [-0.15, -0.1, 1], 0.35, [0.8, -0.6, -0.6]);
const lets = (y, low) => (y + low + Math.hypot(y - low, 0.3)) / 2;   // a dribbling hand rides the ball down to `low`, lets it go and meets it there again
const HIP = free([0.70, 3.42, -0.02], [-0.95, 0.05, 0.1], [-0.12, -0.35, 0.95], 0.4, [1, -0.1, -0.75]);
const sides = (hold, up) => onBall(hold, [0.86, -0.12, -0.48], [-0.1, up, 0.8], 0.42, [0.8, -0.85, -0.3]);
// A foot [right, height, forward, pitch, turned out] whose heel is up by `pitch` while its ball stays where it was, or `up` feet above that.
const planted = (r, f, pitch, k, out, up = 0) => { const c = Math.cos(pitch), s = Math.sin(pitch); return pitch > 0 || up > 0 ? [r, up + k * (0.34 * (c - 1) + 0.5 * s), f + k * (0.34 * s + 0.5 * (1 - c)), pitch, out, 1 - 0.6 * clamp(up / 0.25)] : [r, 0, f, 0, out]; };

function shooterPose(i, T) {
  const s = SHOOTERS[i], k = s.k, t = mod(T - s.lag, PERIOD), j = jump(t), ball = ballAt(i, T)[0];
  const low = 0.115 * ease(0.05, 0.4, t) * (1 - ease(1.45, 1.74, t)) + 0.05 * ease(1.3, 1.5, t) * (1 - ease(1.55, 1.74, t)) + 0.10 * ease(2.2, 2.32, t) * (1 - ease(2.4, 2.95, t)) + 0.035 * ease(5.0, 6.0, t) + 0.035 * (1 - ease(0, 0.3, t));
  const breath = 0.012 * Math.sin(T * 1.9 + i);
  const onIt = u => {                       // both hands u seconds after the catch, while the ball is in them
    const h = handled(u, k), b = [h[0], h[1] + j, h[2]], caught = sides(b, 0.35), dribble = onBall([b[0], lets(b[1], 2.35 * k), b[2]], [0.12, 0.97, -0.2], [-0.1, -0.1, 1], 0.3, [0.7, -0.4, -1]);
    const set = onBall(b, [0.1, -0.5, -0.86], [0, 0.86, -0.45], 0.3, [0.35, -1, 0.35]), lead = onBall(b, [-0.96, 0.02, -0.28], [0.1, 0.9, 0.3], 0.3, [-0.6, -0.9, 0.1]);
    const down = ease(0.04, 0.22, u) * (1 - ease(1.30, 1.48, u)), shoot = ease(1.60, 1.83, u);
    return [blend(blend(caught, dribble, down), set, shoot), blend(blend(other(caught), tall(other(GUIDE), k), down), lead, shoot)];
  };
  let [right, left] = onIt(Math.min(t, RELEASE));
  if (t > RELEASE) {
    const drop = ease(2.35, 3.0, t), get = ease(5.0, 5.9, t);
    const through = free([0.2, 7.02 * k + j, 1.12], [0, -0.8, -0.6], [0, -0.6, 0.8], 0.25, [0.35, -1, 0.35]), guide = free([-0.34, 6.8 * k + j, 0.8], [0.9, -0.1, 0.3], [0.1, 0.95, 0.25], 0.2, [-0.6, -0.9, 0.1]);
    const hang = tall(HANG, k), ready = tall(READY, k); hang.at[1] += breath;
    const loose = ease(RELEASE - 0.02, RELEASE + 0.26, t), take = ease(5.95, PERIOD, t), next = take > 0 ? onIt(0) : [];
    right = blend(blend(blend(blend(right, through, loose), hang, drop, [0.25, 0, 1.0]), ready, get), next[0], take);
    left = blend(blend(blend(blend(left, guide, loose), other(hang), drop, [-0.25, 0, 1.0]), other(ready), get), next[1], take);
  }
  const heel = 0.55 * ease(1.54, 1.72, t) * (1 - ease(2.24, 2.42, t)), foot = (r, f) => planted(r, f, heel, k, 0.12, j);
  return { x: s.x, z: s.z, yaw: s.yaw, hip: 1 - low - 0.006, up: j + 0.3 * k * Math.sin(heel), lean: 0.05 + 1.7 * low - 0.05 * clamp(j), bow: 0.05 + breath, twist: 0.22 * ease(0.1, 0.5, t) * (1 - ease(2.3, 3, t)), hands: [right, left],
    feet: [foot(0.44, 0.17), foot(-0.44, -0.12)], look: { from: ball, to: RIM, t: t < 1 ? ease(0, 0.5, t) : 1 - ease(2.0, 2.6, t) } };
}

function rebounderPose(n, T) {
  const r = REBOUNDERS[n], k = r.k;
  // the shot this rebounder is busy with: from just before the ball reaches the rim until the pass has gone and he is set again
  const lead = AT_RIM - 0.05, busy = s => mod(T - s.lag - lead, PERIOD) + lead;
  const i = SHOOTERS.reduce((best, s, j) => (s.by === n && (best < 0 || busy(s) < busy(SHOOTERS[best])) ? j : best), -1), s = SHOOTERS[i], t = busy(s);
  const before = SHOOTERS.findIndex((q, j) => q.by === n && j !== i);   // whose ball he passed last
  const [ball] = ballAt(i, T), high = rimsOut(i, Math.floor((T - s.lag - lead) / PERIOD));
  const goes = turned(t), yaw = rebounderYaw(r, s, t), has = ease(REBOUND, REBOUND + 0.3, t) * (1 - ease(PASS, PASS + 0.4, t));
  const wait = tall(free([0.55, 4.1, 0.75], [-0.4, 0.2, 0.85], [0.15, 0.8, 0.55], 0.25, [0.9, -0.8, -0.3]), k), c = Math.cos(yaw), q = Math.sin(yaw), dx = ball[0] - r.x, dz = ball[2] - r.z;
  const here = t >= REBOUND && t < PASS ? [-c * dx + q * dz, ball[1], q * dx + c * dz] : [0, high ? 6.3 : 3.6, 1.4], hop = high ? 0.55 * Math.max(0, Math.sin(Math.PI * clamp((t - REBOUND + 0.3) / 0.55))) : 0;
  const grip = sides(here, high ? 0.9 - 0.55 * ease(REBOUND + 0.1, REBOUND + 0.9, t) : 0.35), gone = tall(free([0.3, 4.3, 1.85], [0.45, -0.75, 0.45], [-0.1, 0.1, 1], 0.1, [0.9, -0.6, -0.2]), k);
  const at = t < REBOUND ? blend(wait, grip, ease(lead + 0.1, REBOUND - 0.06, t)) : t < PASS ? grip : blend(blend(sides([0, 4.35 * k, 1.15], 0.35), gone, ease(PASS, PASS + 0.13, t)), wait, ease(PASS + 0.2, PASS + 0.75, t));
  const step = goes > 0.01 && goes < 0.99 ? 0.2 * Math.sin(2 * Math.PI * goes) ** 2 : 0, dip = high ? 0 : 0.05 * ease(REBOUND - 0.35, REBOUND, t) * (1 - ease(REBOUND, REBOUND + 0.5, t)), low = 0.09 - 0.05 * has + dip;
  const heel = high ? 0.5 * ease(REBOUND - 0.42, REBOUND - 0.3, t) * (1 - ease(REBOUND + 0.25, REBOUND + 0.4, t)) : 0, foot = (x, up) => planted(x, 0.05, heel + 1.4 * up, k, 0.2, hop + up);
  return { x: r.x, z: r.z, yaw, hip: 1 - low, up: hop + 0.25 * k * Math.sin(heel), lean: 0.12 + 1.3 * low, bow: 0.06 + 0.01 * Math.sin(T * 1.7 + n), hands: [at, other(at)], feet: [foot(0.56, step), foot(-0.56, 0)], look: { from: ballAt(before, T)[0], to: ball, t: ease(lead, lead + 0.6, t) } };
}

// The joggers' lap: a rounded rectangle just inside the half-court lines, passing behind the hoop.
const LAP = { x0: 5, x1: 46.3, z: 23.2, r: 6 }, JOG = 8.6;
const LAP_LEN = 2 * (LAP.x1 - LAP.x0 - 2 * LAP.r) + 2 * (2 * LAP.z - 2 * LAP.r) + 2 * Math.PI * LAP.r;
export function lapAt(s) {   // point and heading after s feet
  const { x0, x1, z, r } = LAP, a = x1 - x0 - 2 * r, b = 2 * z - 2 * r, q = Math.PI * r / 2;
  s = mod(s, LAP_LEN);
  const legs = [[a, x0 + r, z, 1, 0], [q, x1 - r, z - r, 0], [b, x1, z - r, 0, -1], [q, x1 - r, r - z, 1], [a, x1 - r, -z, -1, 0], [q, x0 + r, r - z, 2], [b, x0, r - z, 0, 1], [q, x0 + r, z - r, 3]];
  for (const [len, px, pz, dx, dz] of legs) {
    if (s > len) { s -= len; continue; }
    if (dz !== undefined) return { x: px + dx * s, z: pz + dz * s, yaw: Math.atan2(dx, dz) };
    const g = Math.PI / 2 * (1 - dx - s / len);   // corner number dx, swept backwards
    return { x: px + r * Math.cos(g), z: pz + r * Math.sin(g), yaw: Math.atan2(Math.sin(g), -Math.cos(g)) };
  }
  return { x: x0 + r, z, yaw: Math.PI / 2 };
}
const DRIBBLE = 0.52;
function jogBall(T) { const u = mod(T / DRIBBLE, 1); return [1.06, BALL_R + (2.95 - BALL_R) * (2 * u - 1) ** 2, 1.0]; }
const STRIDE = 5.0, STANCE = 0.38;          // feet covered by two steps; the share of them a foot is on the floor
function joggerPose(n, T) {
  const k = tallOf(6 + n), start = n * LAP_LEN * 0.46, at = lapAt(T * JOG + start), cycle = T * JOG / STRIDE + n * 0.3, c = Math.cos(at.yaw), q = Math.sin(at.yaw);
  // Each step has one place on the floor, beside the point of the lap the body passes half-way through it; between steps the foot swings.
  const spot = (r, half, i) => { const [x, , z] = toWorld(lapAt((i - half - n * 0.3 + STANCE / 2) * STRIDE + start), [r, 0, 0]), dx = x - at.x, dz = z - at.z; return [-c * dx + q * dz, q * dx + c * dz]; };
  const foot = (r, half) => {
    const p = cycle + half, i = Math.floor(p), u = p - i, on = spot(r, half, i);
    if (u < STANCE) return planted(...on, 0.75 * ease(0.45, 1, u / STANCE), k, 0.05);
    const v = (u - STANCE) / (1 - STANCE), next = spot(r, half, i + 1), a = planted(...on, 0.75, k, 0.05), e = ease(0, 1, v);
    return [a[0] + (next[0] - a[0]) * e, a[1] * (1 - v) + 0.9 * k * Math.sin(Math.PI * v ** 0.85), a[2] + (next[1] - a[2]) * e, 0.75 + 0.55 * Math.sin(Math.PI * Math.min(1, v * 1.6)) - 0.75 * ease(0.3, 1, v), 0.05, 1 - 0.75 * ease(0, 0.35, v)];
  };
  const w = 2 * Math.PI * cycle, sw = Math.sin(w + 0.35), ball = n === 0 ? jogBall(T) : null, look = toWorld(at, [0, 5.2, 14]);
  // elbows near a right angle, hands from the hip to the chest, against the legs
  const arm = v => { const u = (v + 1) / 2, q = mix([0.82, 3.42, -0.32], [0.46, 4.28, 0.98], u); q[1] -= 0.22 * Math.sin(Math.PI * u); return tall(free(q, [-1, -0.1, 0.05], mix([-0.1, -0.5, 0.7], [-0.25, 0.75, 0.6], u), 1.0, [0.55, -0.5, -1]), k); };
  const right = ball ? onBall([ball[0], lets(ball[1], 2.5), ball[2]], [0.12, 0.96, -0.25], [-0.05, -0.1, 1], 0.3, [0.8, -0.3, -1]) : arm(-sw);
  return { ...at, hip: 0.945 + 0.02 * Math.cos(2 * w - 0.5), lean: 0.12, bow: 0.02, twist: (ball ? 0.16 : 0.3) * sw, tilt: 0.05 * Math.sin(w), hands: [right, other(arm(sw))], feet: [foot(0.2, 0), foot(-0.2, 0.5)], look };
}
function coachPose(T) {   // hands on hips, watching the shots
  const sway = Math.sin(T * 0.6);
  return { x: 12.5, z: -1.5, yaw: Math.PI / 2 + 0.1, hip: 0.992, shift: 0.05 * sway, tilt: 0.02 * sway, lean: 0.0, bow: 0.05 + 0.012 * Math.sin(T * 1.6), look: watched(T), feet: [[0.42, 0, 0.12, 0, 0.3], [-0.42, 0, -0.05, 0, 0.3]],
    hands: [HIP, other(HIP)] };
}

function watched(T) {
  let at = RIM; SHOOTERS.forEach((s, i) => { const t = mod(T - s.lag, PERIOD); if (t > RELEASE && t < AT_RIM) at = mix(RIM, ballAt(i, T)[0], ease(RELEASE, RELEASE + 0.4, t) * (1 - ease(AT_RIM - 0.2, AT_RIM, t))); });
  return at;
}

export function posesAt(T) {
  return [...SHOOTERS.map((s, i) => shooterPose(i, T)), ...REBOUNDERS.map((r, k) => rebounderPose(k, T)), joggerPose(0, T), joggerPose(1, T), coachPose(T)];
}
export function ballsAt(T) { return [...SHOOTERS.map((s, i) => ballAt(i, T)[0]), toWorld(lapAt(T * JOG), jogBall(T))]; }
// For arena-core's nets and crowd: seconds since the last make and the last rim-out at the right hoop, and the point everybody watches.
export function hoopAt(T) {
  let swish = null, rim = null;
  SHOOTERS.forEach((s, i) => {
    const c = T - s.lag - AT_RIM, n = Math.floor(c / PERIOD), age = c - n * PERIOD;
    if (rimsOut(i, n)) { if (rim == null || age < rim) rim = age; } else if (swish == null || age < swish) swish = age;
  });
  return { swish, rim, watch: watched(T) };
}

// ------------------------------------------------------------------ meshes
// Builds the people and the balls in `scene` and returns update(T, px); px: see people.js. asset: people.bin, decoded. make(w, h) gives a canvas.
// light: the people are not reflected in the floor (phones).
export function createWarmup({ T3, scene, make, asset, light = false }) {
  const M = new T3.Matrix4(), people = createPeople({ T3, scene, make, asset, cast: CAST, mirror: !light });
  const cv = make(256, 128), g = cv.getContext('2d'); g.fillStyle = '#c65a1e'; g.fillRect(0, 0, 256, 128); g.fillStyle = 'rgba(90,30,6,.35)'; for (let i = 0; i < 900; i++) g.fillRect((i * 97) % 256, (i * 57) % 128, 1, 1);
  g.strokeStyle = '#1b120c'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 64); g.lineTo(256, 64); g.moveTo(64, 0); g.lineTo(64, 128); g.moveTo(192, 0); g.lineTo(192, 128);   // the seams on an equirectangular map
  for (const c of [0, 128, 256]) { g.moveTo(c + 34, 64); g.ellipse(c, 64, 34, 40, 0, 0, 2 * Math.PI); } g.stroke();
  const map = new T3.CanvasTexture(cv); map.colorSpace = T3.SRGBColorSpace; map.anisotropy = 4;
  const balls = new T3.InstancedMesh(new T3.SphereGeometry(BALL_R, 24, 16), new T3.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0 }), SHOOTERS.length + 1); balls.castShadow = balls.receiveShadow = true; balls.frustumCulled = false; scene.add(balls);
  function update(T, px) {
    T += STILL;
    people.update(posesAt(T), px);
    ballsAt(T).forEach((b, i) => { const a = T * 6 + i, c = Math.cos(a), s = Math.sin(a); M.set(1, 0, 0, b[0], 0, c, -s, b[1], 0, s, c, b[2], 0, 0, 0, 1); balls.setMatrixAt(i, M); });
    balls.instanceMatrix.needsUpdate = true;
    return hoopAt(T);
  }
  return { update, people, balls };
}
