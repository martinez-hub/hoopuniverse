// The warm-up on the right half of the court: four shooters, two rebounders, two joggers and a coach.
// Everybody and every ball is a function of the time T alone, so the same T always gives the same picture, and a
// fixed T is a still. The first half of this file is plain arithmetic (no THREE, no DOM), so Node can test it;
// createWarmup() at the end turns it into meshes.
//
// World units are feet, as in arena-core: X = court x - 47, Y up, Z = court y - 25. A body is described in its own
// frame: [right, up, forward], with yaw 0 facing +Z.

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

// Shooters stand just outside the three-point line, at these angles off the line from the hoop to mid-court.
const SHOOTERS = [-54, -17, 21, 55].map((deg, i) => {
  const a = deg * Math.PI / 180, r = 24.6, x = RIM[0] - r * Math.cos(a), z = r * Math.sin(a);
  return { x, z, yaw: Math.atan2(RIM[0] - x, RIM[2] - z), lag: i * PERIOD / 4, by: i % 2 };
});
const REBOUNDERS = [[39.6, 2.3], [39.9, -2.5]].map(([x, z]) => ({ x, z, yaw: Math.atan2(RIM[0] - x, RIM[2] - z) }));
export const PLAYERS = SHOOTERS.length + REBOUNDERS.length + 3;

// Body frame to world: right is -X for a body facing +Z.
export function toWorld(body, p) {
  const s = Math.sin(body.yaw), c = Math.cos(body.yaw);
  return [body.x - c * p[0] + s * p[2], p[1], body.z + s * p[0] + c * p[2]];
}
function toBody(body, w) {
  const s = Math.sin(body.yaw), c = Math.cos(body.yaw), dx = w[0] - body.x, dz = w[2] - body.z;
  return [-c * dx + s * dz, w[1], s * dx + c * dz];
}

// Elbow or knee of a two-segment limb from a to b (lengths l1, l2), bent towards `pole`. When b is out of reach the limb is straight and
// its end stops short: returns [joint, end].
export function bend(a, b, l1, l2, pole) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], far = Math.hypot(...d) || 1e-6;
  const len = clamp(far, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3), u = d.map(v => v / far);
  const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len), off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const k = pole[0] * u[0] + pole[1] * u[1] + pole[2] * u[2], n = pole.map((v, i) => v - k * u[i]), nl = Math.hypot(...n) || 1;
  return [a.map((v, i) => v + u[i] * along + n[i] / nl * off), a.map((v, i) => v + u[i] * len)];
}

// A ball thrown from a to b in t seconds, seen after s seconds.
export function thrown(a, b, t, s) {
  const u = s / t, vy = (b[1] - a[1]) / t + G * t / 2;
  return [a[0] + (b[0] - a[0]) * u, a[1] + vy * s - G * s * s / 2, a[2] + (b[2] - a[2]) * u];
}

// ------------------------------------------------------------------ the shooters and their balls
const jump = t => { const u = (t - 1.72) / 0.52; return u > 0 && u < 1 ? 3.6 * u * (1 - u) : 0; };
// Where a shooter's own ball is, in the shooter's frame, from the catch (0) to the release.
function handled(t) {
  const bounce = (t0, a, b) => { const u = (t - t0) / 0.52; return [a[0] + (b[0] - a[0]) * u, BALL_R + (a[1] - BALL_R) * (2 * u - 1) ** 2, a[2] + (b[2] - a[2]) * u]; };
  const top = [0.85, 2.95, 1.05], dip = [0.3, 3.05, 1.2], rise = [0.26, 4.9, 1.4], set = [0.24, 6.3, 1.0], let_go = [0.2, 7.55, 1.15];
  if (t < 0.28) return mix([0, 4.35, 1.15], top, ease(0, 0.28, t));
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
  const start = toWorld(s, [handled(RELEASE)[0], handled(RELEASE)[1] + jump(RELEASE), handled(RELEASE)[2]]);
  const dir = [RIM[0] - s.x, RIM[2] - s.z], dl = Math.hypot(...dir), d = dir.map(v => v / dl);
  const top = miss ? [RIM[0] + d[0] * 0.72, RIM[1] + 0.42, RIM[2] + d[1] * 0.72] : [RIM[0], RIM[1] + 0.1, RIM[2]];
  const since = t - AT_RIM;
  if (t < RELEASE) { const h = handled(t); return [toWorld(s, [h[0], h[1] + jump(t), h[2]]), 'shooter', since, miss]; }
  if (t < AT_RIM) return [thrown(start, top, FLIGHT, t - RELEASE), 'shot', since, miss];
  const grab = toWorld(r, [0, miss ? 6.3 : 3.7, 1.35]), chest = toWorld(facing(r, s), [0, 4.35, 0.95]);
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
  if (t < PASS) return [toWorld({ x: r.x, z: r.z, yaw: rebounderYaw(r, s, t) }, mix([0, miss ? 6.3 : 3.7, 1.35], [0, 4.35, 0.95], ease(REBOUND, REBOUND + 0.7, t))), 'rebounder', since, miss];
  return [thrown(chest, toWorld(s, handled(0)), PERIOD - PASS, t - PASS), 'pass', since, miss];
}
function facing(r, s) { return { x: r.x, z: r.z, yaw: Math.atan2(s.x - r.x, s.z - r.z) }; }
// He turns from the hoop to the shooter with the ball, and back after the pass.
const rebounderYaw = (r, s, t) => turn(r.yaw, facing(r, s).yaw, turned(t));
const turned = t => ease(REBOUND + 0.1, PASS - 0.25, t) * (1 - ease(PASS + 0.1, PASS + 0.7, t));
const turn = (a, b, t) => a + (mod(b - a + Math.PI, 2 * Math.PI) - Math.PI) * t;

// ------------------------------------------------------------------ poses
// A pose: where the body stands and faces, its hip height, forward lean, and where its hands, ankles and eyes go (body frame; look in world).
const STAND = 3.42;
function shooterPose(i, T) {
  const s = SHOOTERS[i], t = mod(T - s.lag, PERIOD), j = jump(t), ball = ballAt(i, T)[0];
  const low = 0.42 * ease(0.1, 0.4, t) * (1 - ease(1.4, 1.75, t)) + 0.35 * ease(1.3, 1.52, t) * (1 - ease(1.55, 1.8, t)) + 0.3 * ease(2.2, 2.3, t) * (1 - ease(2.35, 2.8, t));
  const h = t < RELEASE ? handled(t) : null, rest = 0.06 * Math.sin(T * 1.7 + i);
  const idleR = [0.86, 3.0 + rest, 0.42], idleL = [-0.86, 3.0 - rest, 0.42], ready = ease(5.2, 6.1, t);
  // the wrist sits a hand's length from the ball: on top of it to dribble, beside it to hold, behind and under it to shoot
  const poles = [mix([0.75, -0.9, -0.55], [0.5, -0.8, 0.5], ease(1.3, 1.5, t) * (1 - ease(2.6, 3.1, t))), [-0.75, -0.9, -0.3]];
  let right, left;
  if (h) {
    const held = Math.max(1 - ease(0.06, 0.28, t), ease(1.3, 1.5, t)), shoot = ease(1.55, 1.82, t), hold = [0.42, -0.06, -0.3];
    const off = mix(mix([0.04, 0.7, -0.12], hold, held), [0.05, -0.6, -0.28], shoot);
    right = [h[0] + off[0], Math.max(h[1] + off[1], 2.5) + j, h[2] + off[2]];
    left = mix([-0.85, 3.2, 0.65], [h[0] - 0.42, h[1] - 0.06 + j, h[2] - 0.3], held);
  } else {
    const down = ease(2.45, 2.95, t), wrist = [0.24, 7.0 + j, 0.95], guide = [-0.22, 7.3 + j, 0.8];
    right = mix(mix(wrist, idleR, down), [0.36, 4.3, 0.9], ready); left = mix(mix(guide, idleL, down), [-0.36, 4.3, 0.9], ready);
  }
  const stance = 0.1 * ease(5.2, 6.1, t);
  return { x: s.x, z: s.z, yaw: s.yaw, hip: STAND - low - stance + j, lean: 0.10 + 0.22 * low - 0.06 * clamp(j), right, left,
    feet: [[0.46, 0.3 + j, 0.22], [-0.46, 0.3 + j, -0.12]], toe: j > 0.05 ? 0.5 * clamp(j) : 0, poles, look: t < 2.2 ? RIM : ball };
}

function rebounderPose(k, T) {
  const r = REBOUNDERS[k];
  // the shot this rebounder is busy with: from just before the ball reaches the rim until the pass has gone and he is set again
  const lead = AT_RIM - 0.05, busy = s => mod(T - s.lag - lead, PERIOD) + lead;
  const i = SHOOTERS.reduce((best, s, j) => (s.by === k && (best < 0 || busy(s) < busy(SHOOTERS[best])) ? j : best), -1), s = SHOOTERS[i], t = busy(s);
  const [ball] = ballAt(i, T), high = rimsOut(i, Math.floor((T - s.lag - lead) / PERIOD));
  const goes = turned(t), yaw = rebounderYaw(r, s, t);
  const b = toBody({ x: r.x, z: r.z, yaw }, ball), wait = [0.52, 3.8, 0.8], reach = [0.36, high ? 6.3 : 3.7, 1.27], away = [0.32, 4.45, 1.75], has = ease(REBOUND, REBOUND + 0.3, t) * (1 - ease(PASS, PASS + 0.4, t));
  const hand = t < REBOUND ? mix(wait, reach, ease(lead, REBOUND, t)) : t < PASS ? [0.36, b[1] - 0.03, b[2] - 0.08] : mix(mix([0.36, 4.32, 0.87], away, ease(PASS, PASS + 0.12, t)), wait, ease(PASS + 0.15, PASS + 0.7, t));
  const x = t >= REBOUND && t < PASS ? b[0] : 0, hop = high ? 0.55 * Math.max(0, Math.sin(Math.PI * clamp((t - REBOUND + 0.3) / 0.55))) : 0;
  const step = goes > 0.01 && goes < 0.99 ? 0.22 * Math.sin(2 * Math.PI * goes) ** 2 : 0, low = 0.34 - 0.22 * has;
  return { x: r.x, z: r.z, yaw, hip: STAND - low + hop, lean: 0.16 - 0.06 * has, right: [x + hand[0], hand[1], hand[2]], left: [x - hand[0], hand[1], hand[2]],
    feet: [[0.55, 0.3 + hop + step, 0.1], [-0.55, 0.3 + hop, 0.1]], toe: 0.4 * hop, poles: [[1, -0.7, -0.15], [-1, -0.7, -0.15]], look: ball };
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
function jogBall(T) { const u = mod(T / DRIBBLE, 1); return [0.95, BALL_R + (3.0 - BALL_R) * (2 * u - 1) ** 2, 1.15]; }
function joggerPose(k, T) {
  const at = lapAt(T * JOG + k * LAP_LEN * 0.46), cycle = T * JOG / 5.4 + k * 0.3;   // 5.4 ft a stride (two steps)
  const foot = p => { p = mod(p, 1); return p < 0.42 ? [0.3, 1.13 - 2.26 * p / 0.42] : [0.3 + 1.05 * Math.sin(Math.PI * (p - 0.42) / 0.58), -1.13 + 2.26 * ease(0.42, 1, p)]; };
  const a = foot(cycle), b = foot(cycle + 0.5), sw = Math.sin(2 * Math.PI * (cycle + 0.05)), bob = 0.09 * Math.cos(4 * Math.PI * (cycle - 0.02));
  const ball = k === 0 ? jogBall(T) : null, look = toWorld(at, [0, 5.2, 14]);
  const right = ball ? [0.98, Math.max(2.45, Math.min(ball[1] + 0.36, 3.35)), 0.85] : [0.72, 3.75 + 0.35 * -sw, 0.5 - 0.75 * sw];
  return { ...at, hip: STAND - 0.16 + bob, lean: 0.2, right, left: [-0.72, 3.75 + 0.35 * sw, 0.5 + 0.75 * sw], feet: [[0.22, a[0], a[1] - 0.05], [-0.22, b[0], b[1] - 0.05]], toe: 0.25, look };
}
function coachPose(T) {   // arms folded, watching the shots
  const near = SHOOTERS.map((s, i) => ballAt(i, T)).find(b => b[1] === 'shot'), sway = 0.05 * Math.sin(T * 0.6);
  return { x: 12.5, z: -1.5, yaw: Math.PI / 2 + 0.1, hip: STAND + 0.02 * Math.sin(T * 1.1), lean: 0.02 + sway * 0.4, right: [-0.2, 4.1, 0.6], left: [0.22, 4.28, 0.52], poles: [[0.55, -1, 0.1], [-0.55, -1, 0.1]], feet: [[0.55, 0.3, 0.1], [-0.55, 0.3, -0.05]], toe: 0, look: near ? near[0] : RIM, staff: true };
}

export function posesAt(T) {
  return [...SHOOTERS.map((s, i) => shooterPose(i, T)), ...REBOUNDERS.map((r, k) => rebounderPose(k, T)), joggerPose(0, T), joggerPose(1, T), coachPose(T)];
}
export function ballsAt(T) { return [...SHOOTERS.map((s, i) => ballAt(i, T)[0]), toWorld(lapAt(T * JOG), jogBall(T))]; }
// For arena-core's nets and crowd: seconds since the last make and the last rim-out at the right hoop, and the ball in the air.
export function hoopAt(T) {
  let swish = null, rim = null, air = null;
  SHOOTERS.forEach((s, i) => {
    const [p, phase] = ballAt(i, T), c = T - s.lag - AT_RIM, n = Math.floor(c / PERIOD), age = c - n * PERIOD;
    if (rimsOut(i, n)) { if (rim == null || age < rim) rim = age; } else if (swish == null || age < swish) swish = age;
    if (phase === 'shot') air = p;
  });
  return { swish, rim, air };
}

// The skeleton of a pose in world coordinates: every joint a mesh hangs from.
const NECK = 0.55;   // from the base of the neck to the middle of the head
export const SIZE = { thigh: 1.6, shin: 1.62, arm: 1.08, fore: 1.0, shoulder: 0.7, hip: 0.31, chest: 1.68, head: 2.52 };
export function skeleton(p) {
  const S = SIZE, w = v => toWorld(p, v), sl = Math.sin(p.lean), cl = Math.cos(p.lean), up = h => [p.hip + h * cl, h * sl];
  const [cy, cz] = up(S.chest), [hy, hz] = up(S.head), out = { hips: w([0, p.hip, 0]), chest: w([0, cy, cz]), head: w([0, hy, hz]), sides: [] };
  [[1, p.right, p.feet[0]], [-1, p.left, p.feet[1]]].forEach(([sd, hand, foot]) => {
    const sh = [sd * S.shoulder, cy - 0.06, cz], hp = [sd * S.hip, p.hip - 0.08, 0];
    const [elbow, wrist] = bend(sh, hand, S.arm, S.fore, p.poles ? p.poles[sd > 0 ? 0 : 1] : [sd * 0.75, -0.9, -0.55]), [knee, ankle] = bend(hp, foot, S.thigh, S.shin, [sd * 0.12, 0.1, 1]);
    out.sides.push({ sd, shoulder: w(sh), elbow: w(elbow), wrist: w(wrist), hip: w(hp), knee: w(knee), ankle: w(ankle) });
  });
  return out;
}

// ------------------------------------------------------------------ meshes
const KIT = [   // made-up practice numbers and tones; orange or cream tops
  { no: 7, top: 0, skin: 1 }, { no: 21, top: 1, skin: 3 }, { no: 34, top: 0, skin: 4 }, { no: 5, top: 1, skin: 0 }, { no: 42, top: 1, skin: 2 },
  { no: 11, top: 0, skin: 4 }, { no: 3, top: 0, skin: 2 }, { no: 15, top: 1, skin: 4 }, { no: null, top: 2, skin: 1 },
];
const SKIN = ['#e0ac83', '#c58c5e', '#9a6640', '#74492c', '#50311e'], TOPS = ['#c2410c', '#ece5d8', '#22252c'], INKS = ['#fff4e6', '#c2410c', '#c2410c'], BOTTOMS = ['#1b1712', '#c2410c', '#15171b'];
const HAIR = ['#15100c', '#0f0c0a', '#0c0a09', '#1a120c', '#0b0908'];

// A closed tube through elliptical rings [y, half-width, half-depth, z offset], u round the body with 0.25 at the front.
function loft(T3, rings, seg) {
  const P = [], UV = [], I = [], y0 = rings[0][0], y1 = rings[rings.length - 1][0];
  rings.forEach(([y, rx, rz, z = 0]) => { for (let i = 0; i <= seg; i++) { const a = i / seg * 2 * Math.PI; P.push(-Math.cos(a) * rx, y, Math.sin(a) * rz + z); UV.push(i / seg, (y - y0) / (y1 - y0)); } });
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < seg; i++) { const a = k * (seg + 1) + i, b = a + seg + 1; I.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new T3.BufferGeometry();
  g.setAttribute('position', new T3.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new T3.Float32BufferAttribute(UV, 2)); g.setIndex(I); g.computeVertexNormals();
  const n = g.attributes.normal;   // the seam's two columns share one normal
  for (let k = 0; k < rings.length; k++) { const a = k * (seg + 1), b = a + seg, x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1; n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l); }
  return g;
}
// One bone: a tapering tube from the origin down to y = -1 with rounded ends, LIMB_R wide at the top. Every arm, leg and sock is this
// shape stretched to its own length and thickness, so all of them are one draw call.
const LIMB_R = 0.15;
function limb(T3) {
  const rings = [[-1.1, 0.01], [-1.07, 0.06], [-1, 0.099], [-0.7, 0.112], [-0.3, 0.142], [0, LIMB_R], [0.08, 0.1], [0.12, 0.01]];
  return loft(T3, rings.map(([y, r]) => [y, r, r]), 9);
}

function shirtAtlas(make) {   // one cell per person: number front and back, trim at the arms and neck
  const w = 256, h = 160, cv = make(w * KIT.length, h), g = cv.getContext('2d');
  KIT.forEach((k, i) => {
    const x = i * w; g.fillStyle = TOPS[k.top]; g.fillRect(x, 0, w, h);
    const ink = INKS[k.top]; g.fillStyle = ink; g.globalAlpha = 0.9; g.fillRect(x, 0, w, 5); g.globalAlpha = 1;
    for (const c of [0, 0.5, 1]) { g.fillStyle = ink; g.globalAlpha = 0.85; g.fillRect(x + c * w - 5, 0, 10, h * 0.42); g.globalAlpha = 1; }   // side seams under the arms
    if (k.no == null) return;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [c, px] of [[0.25, 38], [0.75, 54]]) { g.font = `900 ${px}px "Arial Black", "Helvetica Neue", Arial, sans-serif`; g.fillText(String(k.no), x + c * w, h * (px > 45 ? 0.48 : 0.44)); }
  });
  return cv;
}
function faceAtlas(make) {   // white where the skin shows; eyes, brows, mouth and a hint of a beard in front
  const cv = make(256, 128), g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 128);
  g.fillStyle = 'rgba(40,22,14,.30)'; g.beginPath(); g.ellipse(64, 104, 26, 16, 0, 0, 7); g.fill();
  g.fillStyle = 'rgba(30,14,10,.62)'; g.fillRect(56, 88, 16, 3);
  for (const s of [-1, 1]) { g.fillStyle = '#f6f2ec'; g.beginPath(); g.ellipse(64 + s * 12, 62, 5, 3, 0, 0, 7); g.fill(); g.fillStyle = '#1c120c'; g.beginPath(); g.arc(64 + s * 12, 62, 2.4, 0, 7); g.fill(); g.fillStyle = 'rgba(25,14,9,.8)'; g.fillRect(64 + s * 12 - 7, 53, 14, 3); }
  g.fillStyle = 'rgba(60,34,22,.28)'; g.fillRect(61, 62, 6, 16);
  return cv;
}

// Builds the people and the balls in `scene` and returns update(T). Lit meshes: the large parts cast shadows and show in the floor's
// reflection, the small ones (hips, hair, hands, shoes) do neither. make(w, h) gives a canvas. light: no heads in the reflection either
// (phones).
export function createWarmup({ T3, scene, make, light = false }) {
  const N = KIT.length, M = new T3.Matrix4(), col = c => new T3.Color(c);
  const cloth = o => new T3.MeshStandardMaterial({ roughness: 0.82, metalness: 0, ...o }), skin = o => new T3.MeshStandardMaterial({ roughness: 0.55, metalness: 0, ...o });
  const canvasTex = cv => { const t = new T3.CanvasTexture(cv); t.colorSpace = T3.SRGBColorSpace; t.anisotropy = 4; return t; };
  const inst = (geo, mat, n, colour, small) => { const m = new T3.InstancedMesh(geo, mat, n); m.castShadow = !small; m.receiveShadow = true; if (small) m.layers.set(1);   // layer 1: not in the mirror
    m.frustumCulled = false; if (colour) for (let i = 0; i < n; i++) m.setColorAt(i, col(colour(i))); scene.add(m); return m; };
  const S = SIZE, two = f => i => f(KIT[Math.floor(i / 2)]);
  // torso: waist, ribs, chest, shoulders sloping to the neck; cells of the shirt atlas picked per person
  const torsoGeo = loft(T3, [[-0.12, 0.5, 0.34], [0.3, 0.5, 0.34], [0.8, 0.57, 0.38, 0.02], [1.25, 0.66, 0.42, 0.03], [1.52, 0.7, 0.4, 0.02], [1.72, 0.6, 0.33], [1.86, 0.34, 0.25], [1.92, 0.2, 0.19]], 20);
  torsoGeo.setAttribute('cell', new T3.InstancedBufferAttribute(new Float32Array(KIT.map((k, i) => i / N)), 1));
  // a person's ten bones: for each side upper arm, forearm, thigh, shin, sock
  const staffOr = (staff, f) => k => (k.top === 2 ? staff : f(k)), tone = k => SKIN[k.skin];
  const BONES = [0, 1].flatMap(() => [[0.215, staffOr(TOPS[2], tone)], [0.158, staffOr(TOPS[2], tone)], [0.262, staffOr(BOTTOMS[2], tone)], [0.19, staffOr(BOTTOMS[2], tone)], [0.196, staffOr(BOTTOMS[2], () => '#f1ede6')]].map(([r, colour]) => ({ r, colour })));
  const torsoMat = cloth({ map: canvasTex(shirtAtlas(make)) });
  torsoMat.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float cell;').replace('#include <uv_vertex>', `#include <uv_vertex>\n vMapUv.x = (.02 + .96 * vMapUv.x) / ${N.toFixed(1)} + cell;   // clear of the neighbours' cells`); };
  const parts = {
    torso: inst(torsoGeo, torsoMat, N),
    hips: inst(loft(T3, [[-0.55, 0.3, 0.26], [-0.5, 0.56, 0.4], [-0.1, 0.58, 0.41], [0.12, 0.52, 0.36], [0.16, 0.2, 0.2]], 16), cloth(), N, i => BOTTOMS[KIT[i].top], true),
    head: inst(loft(T3, [[-0.72, 0.17, 0.17, -0.03], [-0.4, 0.17, 0.18, -0.02], [-0.36, 0.2, 0.26, 0.06], [-0.22, 0.27, 0.34, 0.03], [0.02, 0.31, 0.38, 0.01], [0.22, 0.3, 0.37], [0.38, 0.22, 0.27], [0.46, 0.08, 0.1], [0.47, 0.01, 0.01]], 16), skin({ map: canvasTex(faceAtlas(make)) }), N, i => SKIN[KIT[i].skin]),
    hair: inst(loft(T3, [[-0.18, 0.25, 0.18, -0.21], [-0.04, 0.335, 0.29, -0.13], [0.16, 0.34, 0.345, -0.085], [0.31, 0.3, 0.345, -0.035], [0.43, 0.215, 0.265, -0.012], [0.505, 0.1, 0.12], [0.522, 0.01, 0.01]], 16), cloth({ roughness: 0.95 }), N, i => HAIR[KIT[i].skin], true),
    limb: inst(limb(T3), skin(), BONES.length * N, i => BONES[i % BONES.length].colour(KIT[Math.floor(i / BONES.length)])),
    hand: inst(loft(T3, [[-0.42, 0.02, 0.02], [-0.38, 0.1, 0.05], [-0.2, 0.15, 0.075], [-0.04, 0.12, 0.08], [0.04, 0.05, 0.05]], 8), skin(), 2 * N, two(k => SKIN[k.skin]), true),
    shorts: inst(loft(T3, [[-1.32, 0.38, 0.37], [-1.3, 0.415, 0.405], [-0.7, 0.4, 0.4], [-0.1, 0.36, 0.37], [0.12, 0.2, 0.2]], 14), cloth(), 2 * N, two(k => BOTTOMS[k.top])),
    shoe: inst(loft(T3, [[-0.29, 0.2, 0.5, 0.2], [-0.24, 0.225, 0.54, 0.2], [-0.12, 0.215, 0.5, 0.18], [0.0, 0.19, 0.33, 0.06], [0.14, 0.165, 0.2, -0.04], [0.18, 0.1, 0.1, -0.04]], 14), cloth({ roughness: 0.6 }), 2 * N, two(k => ['#f4f1ea', '#17181c', '#17181c'][k.top]), true),
  };
  const ballTex = canvasTex((() => {   // the seams on an equirectangular map
    const cv = make(256, 128), g = cv.getContext('2d'); g.fillStyle = '#c65a1e'; g.fillRect(0, 0, 256, 128); g.fillStyle = 'rgba(90,30,6,.35)'; for (let i = 0; i < 900; i++) g.fillRect((i * 97) % 256, (i * 57) % 128, 1, 1);
    g.strokeStyle = '#1b120c'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 64); g.lineTo(256, 64); g.moveTo(64, 0); g.lineTo(64, 128); g.moveTo(192, 0); g.lineTo(192, 128);
    for (const c of [0, 128, 256]) { g.moveTo(c + 34, 64); g.ellipse(c, 64, 34, 40, 0, 0, 2 * Math.PI); } g.stroke(); return cv;
  })());
  const balls = inst(new T3.SphereGeometry(BALL_R, 20, 14), new T3.MeshStandardMaterial({ map: ballTex, roughness: 0.62, metalness: 0 }), SHOOTERS.length + 1);

  if (light) parts.head.layers.set(1);

  // a matrix whose Y axis runs from b up to a, placed at a, with Z as near as possible to `front`; r: a bone of that radius, stretched to b
  const seg = (a, b, front, r = 0) => {
    let y = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; const l = Math.hypot(...y) || 1; y = y.map(v => v / l);
    const k = front[0] * y[0] + front[1] * y[1] + front[2] * y[2]; let z = front.map((v, i) => v - k * y[i]); const m = Math.hypot(...z) || 1; z = z.map(v => v / m);
    const x = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
    const w = r ? r / LIMB_R : 1, h = r ? l : 1;
    return M.set(x[0] * w, y[0] * h, z[0] * w, a[0], x[1] * w, y[1] * h, z[1] * w, a[1], x[2] * w, y[2] * h, z[2] * w, a[2], 0, 0, 0, 1);
  };
  function update(T) {
    T += STILL;
    posesAt(T).forEach((p, i) => {
      const s = skeleton(p), f = [Math.sin(p.yaw), 0, Math.cos(p.yaw)], down = s.hips.map((v, k) => 2 * v - s.chest[k]);
      parts.torso.setMatrixAt(i, seg(s.hips, down, f)); parts.hips.setMatrixAt(i, seg(s.hips, [s.hips[0], s.hips[1] - 1, s.hips[2]], f));
      // the head turns to what the person watches, within what a neck allows
      const d = [p.look[0] - s.head[0], p.look[1] - s.head[1], p.look[2] - s.head[2]], flat = Math.hypot(d[0], d[2]) || 1, off = clamp(mod(Math.atan2(d[0], d[2]) - p.yaw + Math.PI, 2 * Math.PI) - Math.PI, -1.1, 1.1);
      const yaw = p.yaw + off, pitch = clamp(Math.atan2(d[1], flat), -0.6, 0.7), hf = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)], hu = [-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), -Math.cos(yaw) * Math.sin(pitch)];
      // it tips about the base of the neck, which stays on the shoulders
      const base = s.head.map((v, k) => v - (s.chest[k] - s.hips[k]) / SIZE.chest * NECK), at = base.map((v, k) => v + hu[k] * NECK);
      seg(at, at.map((v, k) => v - hu[k]), hf); parts.head.setMatrixAt(i, M); parts.hair.setMatrixAt(i, M);
      s.sides.forEach((q, j) => {
        const n = 2 * i + j, back = [-f[0], 0.2, -f[2]];
        const cuff = q.ankle.map((v, k) => v + (q.knee[k] - v) * 0.36);
        [[q.shoulder, q.elbow], [q.elbow, q.wrist], [q.hip, q.knee], [q.knee, q.ankle], [cuff, q.ankle]].forEach(([from, to], k) => { const at = 10 * i + 5 * j + k; parts.limb.setMatrixAt(at, seg(from, to, f, BONES[5 * j + k].r)); });
        const e = q.wrist.map((v, k) => v + (v - q.elbow[k])); parts.hand.setMatrixAt(n, seg(q.wrist, e, [0, 1, 0.01]));
        parts.shorts.setMatrixAt(n, seg(q.hip, q.knee, f));
        // the foot stays flat unless the leg swings back or the body is in the air
        const tip = p.toe ? clamp((q.ankle[1] - 0.3) * 0.9, 0, 0.9) : 0;
        parts.shoe.setMatrixAt(n, seg(q.ankle, [q.ankle[0] + back[0] * Math.sin(tip), q.ankle[1] - Math.cos(tip), q.ankle[2] + back[2] * Math.sin(tip)], [f[0] * Math.cos(tip), -Math.sin(tip), f[2] * Math.cos(tip)]));
      });
    });
    ballsAt(T).forEach((b, i) => { const a = T * 6 + i, c = Math.cos(a), s = Math.sin(a); M.set(1, 0, 0, b[0], 0, c, -s, b[1], 0, s, c, b[2], 0, 0, 0, 1); balls.setMatrixAt(i, M); });
    for (const m of [...Object.values(parts), balls]) m.instanceMatrix.needsUpdate = true;
    return hoopAt(T);
  }
  return { update, parts, balls };
}
