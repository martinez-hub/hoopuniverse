// The people on the court: bodies, clothes and shoes from people.bin (built by tools/bake_people.py), bent by a skeleton of 31 bones.
// decode() and solve() are plain arithmetic (no THREE, no DOM), so Node can test them; createPeople() turns them into skinned meshes.
//
// Lengths are feet. A body's own frame is [left, up, forward]. A pose speaks in [right, up, forward], as warmup.js does.

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]), unit = a => mul(a, 1 / (len(a) || 1)), mix = (a, b, t) => add(a, mul(sub(b, a), t));
const flip = p => [-p[0], p[1], p[2]];                                                   // right-hand frame of a pose <-> the body's own

// 3x3 rotations as three rows
const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const app = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
const mm = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const tr = m => [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]];
function about(axis, t) {
  const [x, y, z] = unit(axis), c = Math.cos(t), s = Math.sin(t), k = 1 - c;
  return [[c + x * x * k, x * y * k - z * s, x * z * k + y * s], [y * x * k + z * s, c + y * y * k, y * z * k - x * s], [z * x * k - y * s, z * y * k + x * s, c + z * z * k]];
}
// The turn that takes the pair (d0, h0) to (d1, h1); h only has to be roughly square to d.
function frame(d, h) { const y = unit(d), x = unit(sub(h, mul(y, dot(h, y)))); return tr([x, y, cross(x, y)]); }
const carry = (d0, h0, d1, h1) => mm(frame(d1, h1), tr(frame(d0, h0)));
// The shortest turn from direction a to direction b.
function arc(a, b) { const u = unit(a), v = unit(b), c = cross(u, v), s = len(c), k = dot(u, v); return s < 1e-6 ? I3 : about(c, Math.atan2(s, k)); }
// The angle about `axis` that is left between two turns which agree on where that axis goes.
function rollBetween(a, b, axis) { const p = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], q = unit(sub(p, mul(axis, dot(p, axis)))), m = mm(b, tr(a)), r = app(m, q); return Math.atan2(dot(cross(q, r), axis), dot(q, r)); }

// Elbow or knee of a two-segment limb from a to b (lengths l1, l2), bent towards `pole`. When b is out of reach the limb is straight and
// its end stops short: returns [joint, end, the direction the joint is pushed in].
export function bend(a, b, l1, l2, pole) {
  const d = sub(b, a), far = len(d) || 1e-6, L = clamp(far, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3), u = mul(d, 1 / far);
  const along = (l1 * l1 - l2 * l2 + L * L) / (2 * L), off = Math.sqrt(Math.max(0, l1 * l1 - along * along)), n = unit(sub(pole, mul(u, dot(pole, u))));
  return [add(add(a, mul(u, along)), mul(n, off)), add(a, mul(u, L)), n];
}

// ------------------------------------------------------------------ the file
export async function loadPeople(url, patience) {   // patience: give up after so many milliseconds
  const stop = new AbortController(), timer = patience && setTimeout(() => stop.abort(new Error(`${url}: no answer in ${patience} ms`)), patience);
  try {
    const r = await fetch(url, { signal: stop.signal }); if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return decode(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  } finally { clearTimeout(timer); }
}
export function decode(buf) {
  const v = new DataView(buf); if (v.getUint32(0) !== 0x48555031) throw new Error('people.bin: not the expected file');   // "HUP1"
  const n = v.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))), at = 8 + n + (-(8 + n) & 3), parts = {};
  for (const [k, p] of Object.entries(head.parts)) {
    let first = null;
    const pos = p.pos.map(o => { const q = new Uint16Array(buf.slice(at + o, at + o + p.n * 6)), a = new Uint16Array(q.length); for (let i = 0; i < q.length; i++) a[i] = first ? q[i] + first[i] : q[i]; first = first || a;
      const f = new Float32Array(p.n * 3); for (let i = 0; i < p.n; i++) for (let c = 0; c < 3; c++) f[3 * i + c] = a[c * p.n + i] / 65535 * 10 - 3; return f; });
    parts[k] = { n: p.n, idx: new Uint16Array(buf.slice(at + p.idx, at + p.idx + p.t * 2)), bone: new Uint8Array(buf, at + p.bone, p.n * 4), wt: new Uint8Array(buf, at + p.wt, p.n * 4),
      nrm: new Int8Array(buf, at + p.nrm, p.n * 3), ...(p.crowd == null ? { idx2: new Uint16Array(buf.slice(at + p.idx2, at + p.idx2 + p.t2 * 2)), ao: new Uint8Array(buf, at + p.ao, p.n), extra: new Uint8Array(buf, at + p.extra, p.n) } : { crowd: new Uint8Array(buf, at + p.crowd, p.n * 4) }), pos: Object.fromEntries(p.bodies.map((b, i) => [b, pos[i]])) };
  }
  const B = Object.fromEntries(head.rig.map((k, i) => [k, i]));
  return { ...head, parts, B, sizes: head.joints.map(measure) };
}
// Lengths and rest directions of one body.
const SOLE = 0.085;                         // the shoe's sole lifts the body by this much, times its size
function measure(J) {
  const k = J.crown[1] / 6.35, L = (a, b) => len(sub(J[b], J[a])), s = { k, thigh: L('thigh_l', 'calf_l'), shin: L('calf_l', 'foot_l'), arm: L('upA_l', 'foA_l'), fore: L('foA_l', 'hand_l'), palm: L('hand_l', 'finA_l'), ankle: J.foot_l[1] + SOLE * k };
  s.stand = s.thigh + s.shin + s.ankle - 0.035;   // hip joints of somebody standing with the knees just off straight
  for (const [q, sd] of [['l', 1], ['r', -1]]) {
    const up = sub(J['foA_' + q], J['upA_' + q]), fo = sub(J['hand_' + q], J['foA_' + q]), f = unit(sub(J['finA_' + q], J['hand_' + q])), a = sub(J['index_' + q], J['pinky_' + q]);
    const th = sub(J['calf_' + q], J['thigh_' + q]), sh = sub(J['foot_' + q], J['calf_' + q]), chord = unit(add(th, sh));
    s[q] = { up, fo, hinge: unit(cross(up, fo)), f, palm: unit(sd > 0 ? cross(f, a) : cross(a, f)), th, sh, knee: unit(cross([0, 0, 1], chord)) };
  }
  return s;
}

// ------------------------------------------------------------------ poses to bones
// A pose's hand as a wrist: on a ball, the palm lies on its surface; a blend goes from one to the other.
const BALL_R = 0.39, PALM = 0.075;          // the ball's radius; from the hand's bone to the skin of the palm, times the body's size
function settle(h, S) {                       // a blend as one hand: round the ball while both hold it, through the air otherwise
  if (!h.mix) return h;
  const [p, q, t, bulge] = h.mix, a = settle(p, S), b = settle(q, S), way = k => mix(unit(a[k]), unit(b[k]), t), both = { fing: way('fing'), curl: a.curl + (b.curl - a.curl) * t, pole: mix(a.pole, b.pole, t) };
  if (a.hold && b.hold) return { hold: mix(a.hold, b.hold, t), from: way('from'), ...both };
  const u = wristOf(a, S), v = wristOf(b, S), at = mix(u.at, v.at, t); return { at: bulge ? add(at, mul(bulge, 4 * t * (1 - t))) : at, ...both, palm: mix(unit(u.palm), unit(v.palm), t), fing: mix(unit(u.fing), unit(v.fing), t) };
}
function wristOf(hand, S) {
  const h = settle(hand, S); if (!h.hold) return h;
  const c = unit(h.from), f = unit(sub(h.fing, mul(c, dot(h.fing, c))));
  return { at: sub(add(h.hold, mul(c, BALL_R + PALM * S.k)), mul(f, S.palm * 0.78)), palm: mul(c, -1), fing: f, curl: h.curl, pole: h.pole };
}
// p: x, z, yaw; hip (1 = standing height); up: feet off the floor; lean, bow (more lean in the upper back), sway (to the right), tilt, shift (hips), twist (chest against hips, to the left);
// hands [right, left]: { at: wrist, palm, fing: directions, curl, pole }, or on a ball { hold, from, fing, curl, pole }, or { mix: [a, b, t, how far the way between them bows out] }; feet [right, left]: [right, height over a flat foot's ankle, forward,
// pitch (heel up), turned out]; look: a point in the world, or { from, to, t } on the way from one to another. Returns 31 bones as column-major 4x4 matrices from the rest pose to the world, and
// the joints the tests look at.
export function solve(asset, b, p, out = new Float32Array(asset.rig.length * 16)) {
  const J = asset.joints[b], S = asset.sizes[b], B = asset.B, cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), Y = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], base = [p.x, 0, p.z], pts = {};
  const world = v => add(app(Y, v), base);
  const put = (name, R, P) => {              // x -> R (x - joint) + P, then the body's own turn and place
    const m = mm(Y, R), t = world(sub(P, app(R, J[name]))), o = B[name] * 16;
    for (let c = 0; c < 3; c++) { out[o + 4 * c] = m[0][c]; out[o + 4 * c + 1] = m[1][c]; out[o + 4 * c + 2] = m[2][c]; out[o + 4 * c + 3] = 0; }
    out[o + 12] = t[0]; out[o + 13] = t[1]; out[o + 14] = t[2]; out[o + 15] = 1;
  };
  const on = (R, P, from, to) => add(P, app(R, sub(J[to], J[from])));
  const X = t => about([1, 0, 0], t), Yr = t => about([0, 1, 0], t), Z = t => about([0, 0, 1], t), lean = p.lean || 0, bow = p.bow || 0, twist = p.twist || 0, sway = p.sway || 0, tilt = p.tilt || 0;
  const Rp = mm(Yr(-twist * 0.35), mm(Z(tilt), X(lean * 0.55))), hipMid = mul(add(J.thigh_l, J.thigh_r), 0.5);
  const Pp = add([-(p.shift || 0), p.hip * S.stand + (p.up || 0), -0.03], app(Rp, sub(J.pelvis, hipMid)));
  const Rs = mm(Yr(twist * 0.15), mm(Z(-tilt * 0.3 - sway * 0.5), X(lean * 0.85 + bow * 0.3))), Ps = on(Rp, Pp, 'pelvis', 'spine');
  const Rc = mm(Yr(twist * 0.65), mm(Z(-tilt * 0.5 - sway), X(lean + bow))), Pc = on(Rs, Ps, 'spine', 'chest');
  put('pelvis', Rp, Pp); put('spine', Rs, Ps); put('chest', Rc, Pc);

  // the head turns to what the person watches, within what a neck allows; the neck does part of it
  const Pn = on(Rc, Pc, 'chest', 'neck'), eye = add(Pn, [0, 0.7 * S.k, 0.2]), toward = q => unit(app(tr(Y), sub(q, world(eye)))), d = p.look.to ? mix(toward(p.look.from), toward(p.look.to), p.look.t) : toward(p.look), flat = Math.hypot(d[0], d[2]) || 1;
  const turn = clamp(Math.atan2(d[0], d[2]), -1.15, 1.15), nod = -clamp(Math.atan2(d[1], flat), -0.65, 0.75) + 0.08;
  const Rn = mm(Yr(turn * 0.45), X((lean + bow) * 0.5 + nod * 0.4)), Rh = mm(Yr(turn), X(nod)), Ph = on(Rn, Pn, 'neck', 'head');
  put('neck', Rn, Pn); put('head', Rh, Ph); pts.head = world(Ph);

  [['l', 1], ['r', -1]].forEach(([q, sd]) => {
    const h = wristOf(p.hands[sd > 0 ? 1 : 0], S), r = S[q], target = flip(h.at), n = k => k + '_' + q;
    // the collarbone lifts the shoulder when the hand goes up, and brings it forward when it reaches
    const P0 = on(Rc, Pc, 'chest', n('clav')), s0 = add(P0, app(Rc, sub(J[n('upA')], J[n('clav')]))), t = sub(target, s0), far = len(t) || 1;
    const lift = 0.62 * clamp((t[1] / far + 0.35) / 1.35) * clamp(far / (S.arm + S.fore)), fwd = 0.3 * clamp(t[2] / far) * clamp(far / (S.arm + S.fore)) - 0.1 * clamp(-t[2] / far);
    const Rk = mm(Rc, mm(Yr(-sd * fwd), Z(sd * lift))), sh = on(Rk, P0, n('clav'), n('upA'));
    put(n('clav'), Rk, P0);
    const [el, wr, push] = bend(sh, target, S.arm, S.fore, flip(h.pole || [0.75, -0.9, -0.55].map((v, i) => (i ? v : v * -sd)))), u = unit(sub(el, sh)), e = unit(sub(wr, el)), chord = unit(sub(wr, sh)), hinge = unit(cross(push, chord));
    // upper arm: near the shoulder it mostly swings, at the elbow it also has the elbow's roll
    const full = carry(r.up, r.hinge, u, hinge), swing = mm(arc(app(Rk, r.up), u), Rk), roll = rollBetween(swing, full, u);
    put(n('upA'), mm(about(u, roll * 0.35), swing), sh); put(n('upB'), full, sh);
    // hand: the palm faces where the pose says; the fingers go on from the forearm as far as that and the wrist allow
    const Rf = carry(r.fo, r.hinge, e, hinge), palm = unit(flip(h.palm)); let f = h.fing ? flip(h.fing) : e; f = sub(f, mul(palm, dot(f, palm))); f = len(f) < 0.05 ? app(Rf, r.f) : unit(f);
    const wrist = Math.acos(clamp(dot(f, e), -1, 1)), most = 1.4; let R = carry(r.f, r.palm, f, palm);
    if (wrist > most) R = mm(about(cross(f, e), wrist - most), R);
    const fh = app(R, r.f), axis = unit(cross(fh, app(R, r.palm))), wring = rollBetween(mm(arc(app(Rf, r.f), fh), Rf), R, fh), curl = h.curl == null ? 0.35 : h.curl;
    put(n('foA'), Rf, el); put(n('foB'), mm(about(e, clamp(wring, -2, 2) * 0.6), Rf), el); put(n('hand'), R, wr);
    const k1 = on(R, wr, n('hand'), n('finA')), R1 = mm(about(axis, curl), R), k2 = on(R1, k1, n('finA'), n('finB'));
    put(n('finA'), R1, k1); put(n('finB'), mm(about(axis, curl * 0.9), R1), k2); put(n('thumb'), mm(about(axis, curl * 0.4), R), on(R, wr, n('hand'), n('thumb')));
    pts['wrist_' + q] = world(wr); pts['elbow_' + q] = world(el); pts['shoulder_' + q] = world(sh); pts['short_' + q] = len(sub(wr, target));
    pts['palm_' + q] = world(add(add(wr, mul(fh, S.palm * 0.78)), mul(app(R, r.palm), PALM * S.k)));

    const g = p.feet[sd > 0 ? 1 : 0], hj = on(Rp, Pp, 'pelvis', n('thigh')), ank = [-g[0], g[1] + S.ankle, g[2]], out_ = g[4] == null ? 0.14 : g[4];
    const [kn, an, kp] = bend(hj, ank, S.thigh, S.shin, [sd * (0.1 + 0.5 * out_), 0.05, 1]), leg = unit(sub(an, hj)), kh = unit(cross(kp, leg)), Rt = carry(r.th, r.knee, sub(kn, hj), kh), Rk2 = carry(r.sh, r.knee, sub(an, kn), kh);
    put(n('thigh'), Rt, hj); put(n('calf'), Rk2, kn);
    const pitch = g[3] || 0, toeing = sd * out_, Ro = mm(Yr(toeing), X(pitch)), onToe = clamp(pitch, 0, 0.75) * (g[5] == null ? 1 : g[5]);
    put(n('foot'), Ro, an); put(n('toe'), mm(Yr(toeing), X(pitch - onToe)), on(Ro, an, n('foot'), n('toe')));
    pts['ankle_' + q] = world(an); pts['knee_' + q] = world(kn); pts['hip_' + q] = world(hj); pts['legShort_' + q] = len(sub(an, ank));
  });
  pts.chest = world(Pc); pts.pelvis = world(Pp);
  return { m: out, pts };
}

// ------------------------------------------------------------------ the seats
// Bodies for the crowd, bent once into a seat; arena-core moves them from there in its own shader. Returns { hi, mid, lo, photo, photoLo }: plain arrays
// for one man (pos, nrm) and one woman (posB, nrmB) with the same triangles, `body` (along the arm 0-3, head 0-1, hair above 0, resting height in
// feet) and `part` (1 trunk and head, 3 and 4 the arms at -x and +x, 5 thighs, 6 shins and feet), and the points the shader turns them about.
export function crowdFigures(asset) {
  const fans = { rig: asset.rig, B: asset.B, joints: asset.fans, sizes: asset.fans.map(measure) }, mk = asset.fanMarks, look = [0, 3.6, 30];
  const lap = (x, z) => ({ at: [x, 2.13, z], palm: [0, -1, 0.05], fing: [-0.25, -0.1, 1], curl: 0.5, pole: [0.9, -0.6, -0.8] }), left = h => ({ ...h, at: flip(h.at), palm: flip(h.palm), fing: flip(h.fing), pole: flip(h.pole) });
  const seat = [{ up: 1.66, lean: -0.1, bow: 0.12, hands: [lap(0.42, 0.95), left(lap(0.42, 0.95))], feet: [[0.42, 0, 1.2, 0, 0.2], [-0.42, 0, 1.12, 0, 0.2]] }, { up: 1.62, lean: -0.05, bow: 0.12, hands: [lap(0.16, 0.8), left(lap(0.2, 0.74))], feet: [[0.24, 0, 1.12, 0, 0.05], [-0.24, 0, 1.12, 0, 0.05]] }];
  const cam = { at: [0.34, 2.42, 0.80], palm: [-0.7, 0.4, -0.5], fing: [-0.2, 0.6, 0.7], curl: 0.9, pole: [0.8, -1, -0.2] }, floor = { up: 0.45, lean: 0.16, bow: 0.12, hands: [cam, left(cam)], feet: [[0.46, 0, 1.25, 0, 0.25], [-0.46, 0, 1.12, 0, 0.25]] };   // knees up, camera to the eye
  const bent = (part, b, pose) => {
    const st = solve(fans, b, { x: 0, z: 0, yaw: 0, look, ...pose, hip: 0 }), P = part.pos[b], pos = new Float32Array(P.length), nrm = new Float32Array(P.length), N0 = b ? partNormals(part, b) : Float32Array.from(part.nrm, v => v / 127), m = st.m;
    for (let i = 0; i < part.n; i++) for (let k = 0; k < 4; k++) { const w = part.wt[4 * i + k] / 255; if (!w) continue; const o = part.bone[4 * i + k] * 16, [x, y, z] = P.subarray(3 * i, 3 * i + 3), [a, c, d] = N0.subarray(3 * i, 3 * i + 3);
      for (let e = 0; e < 3; e++) { pos[3 * i + e] += w * (m[o + e] * x + m[o + 4 + e] * y + m[o + 8 + e] * z + m[o + 12 + e]); nrm[3 * i + e] += w * (m[o + e] * a + m[o + 4 + e] * c + m[o + 8 + e] * d); } }
    return { pos, nrm, st };
  };
  const make = (key, poses) => {
    const part = asset.parts[key], [A, B] = poses.map((p, b) => bent(part, b, p)), body = new Float32Array(part.n * 4), kind = new Float32Array(part.n);
    for (let i = 0; i < part.n; i++) {
      const c = part.crowd, y = c[4 * i + 3] / 38, arm = c[4 * i] / 80; body.set([arm, c[4 * i + 1] / 255, (c[4 * i + 2] - 128) / 200, y], 4 * i);
      kind[i] = arm > 0.01 ? (part.pos[0][3 * i] > 0 ? 4 : 3) : y > mk.hip - 0.12 ? 1 : y > mk.knee ? 5 : 6;
    }
    return { pos: A.pos, nrm: A.nrm, posB: B.pos, nrmB: B.nrm, body, part: kind, idx: part.idx };
  };
  const at = seat.map((p, b) => bent(asset.parts.crowd_lo, b, p).st), eyes = at.map((s, b) => { const o = asset.B.head * 16, e = mk.eyes[b], m = s.m; return [0, 1, 2].map(k => m[o + k] * e[0] + m[o + 4 + k] * e[1] + m[o + 8 + k] * e[2] + m[o + 12 + k]); });
  return { hi: make('crowd_hi', seat), mid: make('crowd_mid', seat), lo: make('crowd_lo', seat), photo: make('crowd_hi', [floor, floor]), photoLo: make('crowd_mid', [floor, floor]),
    shoulder: at.map(s => s.pts.shoulder_l), elbow: at.map(s => s.pts.elbow_l), neck: at.map(s => s.pts.head), eyes, waist: mk.waist, ankle: mk.ankle };
}

// ------------------------------------------------------------------ meshes
const KIND = { skin: 0, eyes: 1, hair: 2, shirt: 3, shorts: 4, socks: 5, shoes: 6, sleeves: 7, trousers: 8, band: 9 };
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };

// Smooth normals of a part on body b: the file's normals are the first body's, so its fine detail is carried over as a difference.
function partNormals(part, b) {
  const plain = pos => { const n = new Float32Array(pos.length), I = part.idx;
    for (let i = 0; i < I.length; i += 3) { const [a, c, d] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3], u = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]], v = [pos[d] - pos[a], pos[d + 1] - pos[a + 1], pos[d + 2] - pos[a + 2]], x = cross(u, v); for (const k of [a, c, d]) { n[k] += x[0]; n[k + 1] += x[1]; n[k + 2] += x[2]; } }
    for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; } return n; };
  const fine = Float32Array.from(part.nrm, v => v / 127); if (b === 0) return fine;
  const one = plain(part.pos[0]), two = plain(part.pos[b]); const out = two.map((v, i) => v + fine[i] - one[i]);
  for (let i = 0; i < out.length; i += 3) { const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1; out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; } return out;
}

// Hair grown from the scalp patch. style: [length on top, length at the sides, curl size, roughness of the outline] in feet.
function hairShape(part, b, nrm, style, band, neck) {
  const src = part.pos[b], rest = part.pos[0], out = new Float32Array(src.length), [top, side, , rough] = style;
  let lo = 9, hi = -9; for (let i = 1; i < rest.length; i += 3) { lo = Math.min(lo, rest[i]); hi = Math.max(hi, rest[i]); }
  for (let i = 0; i < part.n; i++) {
    const o = 3 * i, h = clamp((rest[o + 1] - lo) / (hi - lo)), up = h * h * (3 - 2 * h), e = clamp(part.extra[i] / 200 / 0.13); let grow = 0.012 + (side + (top - side) * up) * e * (2 - e) + rough * (hash(rest[o], rest[o + 1], rest[o + 2]) - 0.5) * e;
    if (band) { const d = rest[o + 1] - neck - 0.69; grow = Math.min(grow, d < 0.09 ? 0.02 : 0.02 + 1.3 * (d - 0.09)); }   // pressed flat by a headband
    for (let c = 0; c < 3; c++) out[o + c] = src[o + c] + nrm[o + c] * grow;
  }
  return out;
}

const VERT_HEAD = `attribute vec3 rest; attribute vec3 info; varying vec3 vRest; varying vec3 vRestN; varying vec2 vInfo; flat varying int vKind;`;
const VERT_BODY = `vRest = rest; vRestN = objectNormal0; vInfo = info.yz; vKind = int(info.x + .5);`;
const FRAG_HEAD = `
  varying vec3 vRest; varying vec3 vRestN; varying vec2 vInfo; flat varying int vKind;
  uniform vec3 uCol[9]; uniform float uCurl; uniform vec4 uMark; uniform vec4 uMark2; uniform vec3 uEye[2]; uniform vec3 uArm[3]; uniform sampler2D uFace; uniform sampler2D uNum; uniform vec4 uLook; uniform vec4 uGear;
  float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float n3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y), mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float gRough = .8, gBump = 0.;
  // uMark: waist, shorts hem, sock top, hip; uMark2: neck, shoulder x, knee, head axis z; uLook: beard, brows, stripe, number cell; uGear: headband, right sleeve, left sleeve, knee sleeve
  vec3 person() {
    vec3 p = vRest, col; float ao = vInfo.x, ex = vInfo.y;
    if (vKind == 0) {
      col = uCol[0] * (.94 + .12 * n3(p * 9.)); gRough = .52;
      if (p.y > uMark2.x - .08 && abs(p.x) < .36 && p.z > uMark2.w - .16) {
        float a = atan(p.x, p.z - uMark2.w); vec2 uv = vec2(.5 + a / 3.6, (p.y - uMark2.x + .1) / 1.2); vec3 m = texture2D(uFace, uv).rgb;
        col = mix(col, uCol[0] * vec3(.80, .66, .63), m.b * .45);
        col = mix(col, uCol[2] * 1.15, m.g * uLook.x); col = mix(col, uCol[2], m.r * uLook.y);
        gRough = mix(.5, .8, max(m.g * uLook.x, m.r));
      }
      vec3 q = vec3(abs(p.x), p.yz); float on = p.x > 0. ? uGear.z : uGear.y;
      if (on > .1 && q.x > uMark2.y + .12) {                // how far from the shoulder (0) past the elbow (1) to the wrist (2)
        vec3 up = uArm[1] - uArm[0], fo = uArm[2] - uArm[1]; float u = dot(q - uArm[0], up) / dot(up, up), f = dot(q - uArm[1], fo) / dot(fo, fo), along = f > 0. ? 1. + f : min(u, 1.);
        if (on > .5 ? along > .42 && along < 1.93 : along > 1.74 && along < 1.95) { col = on > .5 ? uCol[8] : uCol[3]; gRough = .88; }
      }
      if (p.y < uMark2.z + .32 && p.y > uMark2.z - .42 && (p.x > 0. ? uGear.w > .5 : uGear.w > 1.5)) { col = uCol[8]; gRough = .85; }
      col *= mix(vec3(.42, .30, .26), vec3(1.), smoothstep(.0, .75, ao));
    } else if (vKind == 1) {
      vec3 c = p.x > 0. ? uEye[0] : uEye[1]; float r = length((p - c).xy);
      col = r < .0125 ? vec3(.012) : r < .027 ? mix(vec3(.16, .085, .04), vec3(.05, .026, .015), smoothstep(.018, .027, r)) : vec3(.72, .69, .66); gRough = .12; col *= mix(.45, 1., smoothstep(.1, .6, ao));
    } else if (vKind == 2) {
      if (ex < 2.2 * n3(p * 95.) * n3(p * 41.)) discard;
      float close = smoothstep(.016, .005, fwidth(p.y)), g = mix(.5, n3(p * vec3(70., 60., 70.)), close); col = uCol[2] * (.8 + .4 * g); gRough = .78; gBump = (g + .6 * n3(p * 130.) * close) * uCurl;
    } else if (vKind == 3 || vKind == 7) {
      col = uCol[3]; gRough = .86;
      if (vKind == 3) {
        float side = smoothstep(.028, .02, abs(abs(atan(p.x, p.z - .06)) - 1.5708) * .45 - .045); col = mix(col, uCol[5], side * uLook.z * smoothstep(uMark2.x - .52, uMark2.x - .56, p.y));
        { bool front = p.z > .1; vec2 q = vec2((front ? -p.x : p.x) / (front ? .62 : .8) + .5, (p.y - uMark2.x + (front ? 1.12 : 1.18)) / (front ? .52 : .66));
          q.x = 1. - q.x; float n = texture2D(uNum, vec2((clamp(q.x, .03, .97) + max(uLook.w, 0.)) / 9., clamp(q.y, .01, .99))).r; if (uLook.w >= 0. && abs(p.x) < .42 && q.y > 0. && q.y < 1.) col = mix(col, uCol[5], n); }
      } else if (abs(p.x) < .02 && p.z > .1 && p.y > uMark2.x - .75) col *= .45;
      float y = p.y - uMark.x, low = smoothstep(.75, .0, y), a = atan(p.x, p.z);
      gBump = (low * (.55 * n3(vec3(a * 5., y * 5., 1.)) + .35 * sin(a * 11. + 4. * n3(vec3(a * 3., y * 3., 7.)))) + .5 * n3(vec3(p.x * 4., p.y * 2.2, p.z * 4.))) * .055;
      col *= mix(.45, 1., smoothstep(.0, .7, ao));
    } else if (vKind == 4 || vKind == 8) {
      col = uCol[4]; gRough = .84; float a = atan(abs(p.x) - .42, p.z);
      if (vKind == 4) { if (p.y > uMark.x - .1) col = uCol[5]; float s = abs(abs(p.x) - .42) > 0. ? a : 0.; col = mix(col, uCol[5], uLook.z * smoothstep(.03, .02, abs(s - 1.5708) * .4 - .05) * step(p.y, uMark.x - .1)); if (p.y < uMark.y + .035) col = mix(col, uCol[5], uLook.z); }
      float fall = smoothstep(uMark.w + .1, uMark.y, p.y); gBump = (.6 * sin(a * 8. + p.x * 3. + 3. * n3(vec3(a * 2., p.y * 1.6, 3.))) * fall + .8 * n3(vec3(p.x * 5., p.y * 4., p.z * 5.))) * .05;
      if (vKind == 4 && p.y > uMark.x - .12) gBump = 0.;
      col *= mix(.4, 1., smoothstep(.0, .7, ao));
    } else if (vKind == 5) { col = uCol[6] * (.93 + .07 * sin(atan(p.x - sign(p.x) * .7, p.z) * 40.)); gRough = .92; col *= mix(.5, 1., smoothstep(.0, .6, ao)); }
    else if (vKind == 9) { col = uCol[3]; gRough = .92; }
    else {
      col = ex < .5 ? uCol[1] * .8 : ex < 1.5 ? uCol[6] : ex < 2.5 ? uCol[1] : vec3(.02); gRough = ex < 1.5 ? .6 : .5;
      if (ex > 1.5 && ex < 2.5) {
        float lace = smoothstep(.085, .065, abs(abs(p.x) - .74 + .02)) * step(.18, p.z) * step(.14, p.y);
        if (p.z > .06 && abs(vRestN.y) > .25 && p.y > .2 && p.y < .56 && p.z < .62) { float k = abs(sin((p.y - p.z * .55) * 46.)); if (abs(vRestN.x) < .55) col = mix(uCol[1] * .55, uCol[6], step(.55, k)); }
        else if (p.y > .05 && abs(p.y - (.17 + .35 * smoothstep(.45, -.25, p.z))) < .035 && abs(vRestN.x) > .5) col = uCol[7];
      }
      col *= mix(.45, 1., smoothstep(.0, .6, ao));
    }
    return col;
  }`;

// Draws one shape in one colour with a soft edge: three box blurs of its opacity (canvas filters are missing in Safari).
function soft(make, g, W, H, colour, r, how, draw) {
  const cv = make(W, H), c = cv.getContext('2d'); c.fillStyle = c.strokeStyle = '#fff'; c.lineCap = c.lineJoin = 'round'; draw(c);
  const im = c.getImageData(0, 0, W, H), d = im.data; let a = new Float32Array(W * H), b = new Float32Array(W * H); for (let i = 0; i < a.length; i++) a[i] = d[4 * i + 3];
  const pass = (src, dst, n, m, sn, sm) => { for (let q = 0; q < m; q++) { let sum = 0; for (let k = -r; k <= r; k++) sum += src[q * sm + Math.min(n - 1, Math.max(0, k)) * sn]; for (let p = 0; p < n; p++) { dst[q * sm + p * sn] = sum / (2 * r + 1); sum += src[q * sm + Math.min(n - 1, p + r + 1) * sn] - src[q * sm + Math.max(0, p - r) * sn]; } } };
  for (let k = 0; k < 3; k++) { pass(a, b, W, H, 1, W); pass(b, a, H, W, W, 1); }
  for (let i = 0; i < a.length; i++) { d[4 * i] = colour[0]; d[4 * i + 1] = colour[1]; d[4 * i + 2] = colour[2]; d[4 * i + 3] = a[i]; }
  c.putImageData(im, 0, 0); g.globalCompositeOperation = how; g.drawImage(cv, 0, 0);
}
function faceMap(make, mk) {   // r: brows and lashes, g: beard, b: lips; across: angle round the head over 3.6 rad, up: 1.2 ft from just under the neck joint
  const W = 512, H = 256, cv = make(W, H), g = cv.getContext('2d'), zc = mk.neck[2] + 0.12, put = (colour, r, how, draw) => soft(make, g, W, H, colour, r, how, draw);
  const U = (x, z) => (0.5 + Math.atan2(x, z - zc) / 3.6) * W, V = y => (1 - (y - mk.neck[1] + 0.1) / 1.2) * H, ft = H / 1.2;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const [l0, l1] = mk.lips, my = (l0[1] + l1[1]) / 2 + 0.002, mz = l1[2] - 0.02, mx = l1[0], E = mk.eyes[0][1];
  // beard: from the sideburns along the jaw to the chin, a moustache, clear of the mouth
  const upper = [[0.30, 0.07, E - 0.03], [0.285, 0.2, my + 0.04], [0.22, 0.36, my - 0.03], [0.13, 0.46, my + 0.0], [0.10, 0.48, my + 0.075], [0, 0.5, my + 0.09]], lower = [[0.32, 0.0, E - 0.03], [0.32, 0.05, my + 0.02], [0.27, 0.2, my - 0.09], [0.17, 0.36, my - 0.165], [0, 0.44, my - 0.185]];
  put([0, 255, 0], 4, 'lighter', c => { c.beginPath(); [...upper, ...[...upper].reverse().map(([x, z, y]) => [-x, z, y]), ...lower.map(([x, z, y]) => [-x, z, y]), ...[...lower].reverse()].forEach(([x, z, y], n) => c[n ? 'lineTo' : 'moveTo'](U(x, z), V(y))); c.fill(); });
  put([0, 0, 0], 2, 'source-over', c => { c.beginPath(); c.ellipse(U(0, mz), V(my), (U(mx, mz) - U(0, mz)) * 1.12, 0.052 * ft, 0, 0, 7); c.fill(); });
  put([0, 0, 255], 1, 'lighter', c => { const x0 = U(-mx, mz - 0.05), x1 = U(mx, mz - 0.05); c.beginPath(); c.moveTo(x0, V(my)); c.quadraticCurveTo(U(-0.03, mz), V(l1[1] + 0.006), U(0, mz), V(l1[1] - 0.004)); c.quadraticCurveTo(U(0.03, mz), V(l1[1] + 0.006), x1, V(my)); c.quadraticCurveTo(U(0, mz), V(l0[1] - 0.012), x0, V(my)); c.fill(); });
  for (const e of mk.eyes) {
    const s = Math.sign(e[0]), ex = Math.abs(e[0]), z = e[2] + 0.05, at = (dx, dy) => [U(s * (ex + dx), z - Math.max(0, dx) * 0.6), V(e[1] + dy)];
    const rise = t => 0.072 + 0.030 * Math.sin(t * 2.5) - 0.010 * t, wide = t => 0.017 * (1 - 0.75 * t) * Math.min(1, 0.55 + 3 * t), along = t => -0.066 + 0.158 * t;
    put([220, 0, 0], 1, 'lighter', c => { c.beginPath(); for (let i = 0; i <= 12; i++) c[i ? 'lineTo' : 'moveTo'](...at(along(i / 12), rise(i / 12) + wide(i / 12))); for (let i = 12; i >= 0; i--) c.lineTo(...at(along(i / 12), rise(i / 12) - wide(i / 12))); c.fill(); });
    put([190, 0, 0], 1, 'lighter', c => { c.lineWidth = 0.011 * ft; c.beginPath(); c.moveTo(...at(-0.052, -0.004)); c.quadraticCurveTo(...at(0, 0.055), ...at(0.055, 0.004)); c.stroke(); });
  }
  return cv;
}
function numberMap(make, cast) {
  const cv = make(128 * 9, 96), g = cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, 96); g.fillStyle = '#f00'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 92px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  cast.forEach((c, i) => { if (c.no != null) { g.save(); g.translate(128 * i + 64, 51); g.scale(String(c.no).length > 1 ? 0.82 : 0.95, 1); g.fillText(String(c.no), 0, 0); g.restore(); } });
  return cv;
}

// cast: one entry a person: { body, parts, no, skin, hair, shirt, shorts, trim, accent (on the shoes), gear (sleeves), shoe, sock, style, beard, brows, stripe, band, sleeves, knee, tail }.
// make(w, h) gives a canvas. Returns { update(poses, px), meshes }.
export function createPeople({ T3, scene, make, asset, cast, mirror = true }) {
  const lin = c => { const k = new T3.Color(c); return new T3.Vector3(k.r, k.g, k.b); }, mk = asset.marks, tex = (cv, srgb) => { const t = new T3.CanvasTexture(cv); t.anisotropy = 4; if (srgb) t.colorSpace = T3.SRGBColorSpace; return t; };
  const face = tex(faceMap(make, mk)), num = tex(numberMap(make, cast)), N = asset.rig.length;
  const meshes = cast.map((c, i) => {
    const names = c.parts || ['skin', 'eyes', 'hair', 'shirt', 'shorts', 'socks', 'shoes'], P = [], R = [], Nn = [], SI = [], SW = [], K = [], I = [], I2 = []; let base = 0;
    for (const k of names) {
      if (k === 'hair' && !c.style) continue;
      const q = asset.parts[k], nrm = partNormals(q, c.body), pos = k === 'hair' ? hairShape(q, c.body, nrm, c.style, c.band, mk.neck[1]) : q.pos[c.body], shown = (idx, z) => (k === 'skin' && !names.includes('shirt') ? idx.subarray(0, z[0] + z[1]) : idx);   // a covered body shows its head and hands
      P.push(pos); R.push(q.pos[0]); Nn.push(nrm); SI.push(q.bone); SW.push(q.wt); for (let v = 0; v < q.n; v++) K.push(KIND[k], q.ao[v] / 255, q.extra[v]); for (const v of shown(q.idx, asset.zones[0])) I.push(v + base); for (const v of shown(q.idx2, asset.zones[1])) I2.push(v + base); base += q.n;
    }
    if (c.tail) base = growTail(asset, c, { P, R, Nn, SI, SW, K, I, I2 }, base);
    if (c.band) base = addBand(asset, c, { P, R, Nn, SI, SW, K, I, I2 }, base);
    const flat = (A, T, n) => { const o = new T(base * n); let at = 0; for (const a of A) { o.set(a, at); at += a.length; } return o; }, g = new T3.BufferGeometry();
    g.setAttribute('position', new T3.BufferAttribute(flat(P, Float32Array, 3), 3)); g.setAttribute('rest', new T3.BufferAttribute(flat(R, Float32Array, 3), 3)); g.setAttribute('normal', new T3.BufferAttribute(flat(Nn, Float32Array, 3), 3));
    g.setAttribute('skinIndex', new T3.BufferAttribute(flat(SI, Uint8Array, 4), 4)); g.setAttribute('skinWeight', new T3.BufferAttribute(flat(SW, Uint8Array, 4), 4, true)); g.setAttribute('info', new T3.BufferAttribute(new Float32Array(K), 3)); g.setIndex(I);
    const mat = new T3.MeshStandardMaterial({ roughness: 0.8, metalness: 0, side: T3.DoubleSide }), v4 = a => new T3.Vector4(...a);
    const uniforms = { uCol: { value: [c.skin, c.shoe, c.hair, c.shirt, c.shorts, c.trim, c.sock, c.accent || c.shirt, c.gear || c.shorts].map(lin) }, uCurl: { value: c.style ? 0.012 + 0.05 * Math.min(1, c.style[2] * 20) : 0 }, uMark: { value: v4([mk.waist, mk.hem, mk.sock, mk.hip]) }, uMark2: { value: v4([mk.neck[1], mk.sh[0], mk.knee, mk.neck[2] + 0.12]) },
      uEye: { value: mk.eyes.map(e => new T3.Vector3(...e)) }, uArm: { value: ['upA_l', 'foA_l', 'hand_l'].map(k => new T3.Vector3(...asset.joints[0][k])) }, uFace: { value: face }, uNum: { value: num }, uLook: { value: v4([c.beard || 0, c.brows == null ? 0.85 : c.brows, c.stripe || 0, c.no == null ? -1 : i]) }, uGear: { value: v4([c.band ? 1 : 0, ...(c.sleeves || [0, 0]), c.knee || 0]) } };
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_HEAD).replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 objectNormal0 = objectNormal;').replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_HEAD).replace('#include <map_fragment>', 'diffuseColor.rgb = person();').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace('#include <normal_fragment_maps>', `{ // folds and curls: tilt the normal by the slope of gBump on the screen
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
          vec2 dh = vec2(dFdx(gBump), dFdy(gBump)); float px = max(length(sx), length(sy)); dh *= smoothstep(.14, .03, px);
          normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2)); }`);
    };
    mat.customProgramCacheKey = () => 'arena-people';
    const mesh = new T3.SkinnedMesh(g, mat), data = new Float32Array(16 * 8 * 4), bones = new T3.DataTexture(data, 16, 8, T3.RGBAFormat, T3.FloatType); bones.needsUpdate = true;
    mesh.skeleton = { bones: [], boneMatrices: data, boneTexture: bones, frame: -1, update() { bones.needsUpdate = true; }, dispose() { bones.dispose(); } };
    mesh.bindMatrix = new T3.Matrix4(); mesh.bindMatrixInverse = new T3.Matrix4(); mesh.boundingSphere = new T3.Sphere(new T3.Vector3(), 5); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
    mesh.castShadow = mesh.receiveShadow = true; if (!mirror) mesh.layers.set(1);
    mesh.userData = { m: data.subarray(0, N * 16), full: g.index, small: new T3.BufferAttribute(new Uint16Array(I2), 1) }; scene.add(mesh); return mesh;
  });
  // px(point): how many pixels a foot is at that point; people shorter than 260 pixels get the coarser triangles
  return { meshes, update(poses, px) { return poses.map((p, i) => { const s = solve(asset, cast[i].body, p, meshes[i].userData.m); const M = meshes[i], c = M.boundingSphere.center.set(p.x, 3, p.z); if (px) M.geometry.index = px(c) * 6.4 < 260 ? M.userData.small : M.userData.full; return s.pts; }); } };
}

// A closed ring of rows of points on the head bone: [position, normal, shade] by row and step round.
function addRings(asset, O, base, rows, seg, kind, extra, at) {
  const n = rows * seg, P = new Float32Array(3 * n), N = new Float32Array(3 * n), w = new Uint8Array(4 * n);
  for (let k = 0; k < rows; k++) for (let i = 0; i < seg; i++) { const v = k * seg + i, [p, m] = at(k, i / seg * 2 * Math.PI); P.set(p, 3 * v); N.set(unit(m), 3 * v); w[4 * v] = 255; O.K.push(kind, 0.95, extra); }
  O.P.push(P); O.R.push(P); O.Nn.push(N); O.SI.push(new Uint8Array(4 * n).fill(asset.B.head)); O.SW.push(w);
  for (let k = 0; k < rows - 1; k++) for (let i = 0; i < seg; i++) { const a = base + k * seg + i, b = base + k * seg + (i + 1) % seg; for (const L of [O.I, O.I2]) L.push(a, b, a + seg, b, b + seg, a + seg); }
  return base + n;
}
// A headband: a ring round the widest of the skull at the height of the forehead.
function addBand(asset, c, O, base) {
  const mk = asset.marks, zc = mk.neck[2] + 0.12, y0 = asset.joints[0].crown[1] - 0.225, seg = 28, far = new Float32Array(seg), pos = asset.parts.skin.pos[0], hair = asset.parts.hair.pos[0], mine = asset.parts.skin.pos[c.body], lift = asset.joints[c.body].crown[1] - asset.joints[0].crown[1];
  for (const [a, b] of [[pos, mine], [hair, asset.parts.hair.pos[c.body]]]) for (let i = 0; i < a.length; i += 3) if (Math.abs(a[i + 1] - y0) < 0.11 && Math.abs(a[i]) < 0.4) { const x = b[i], z = b[i + 2] - zc, t = Math.atan2(x, z) / (2 * Math.PI) * seg; for (let k = -1; k <= 1; k++) { const s = ((Math.round(t) + k) % seg + seg) % seg; far[s] = Math.max(far[s], Math.hypot(x, z)); } }
  const even = far.map((v, i) => (far[(i + seg - 1) % seg] + 2 * v + far[(i + 1) % seg]) / 4), rows = [[-0.056, 0.006], [-0.05, 0.03], [0, 0.036], [0.05, 0.03], [0.056, 0.006]];
  return addRings(asset, O, base, rows.length, seg, KIND.band, 0, (k, t) => { const i = Math.round(t / (2 * Math.PI) * seg) % seg, d = [Math.sin(t), 0, Math.cos(t)], r = even[i] + rows[k][1]; return [[d[0] * r, y0 + lift + rows[k][0] + 0.02 * d[2], zc + d[2] * r], [d[0], rows[k][0] * 8, d[2]]]; });
}
// A ponytail: a tapering tube from the back of the crown, hung on the head bone.
function growTail(asset, c, O, base) {
  const h = asset.joints[c.body].head, rows = [[0.48, -0.20, 0.05], [0.50, -0.27, 0.075], [0.45, -0.36, 0.105], [0.32, -0.42, 0.11], [0.16, -0.43, 0.1], [0, -0.41, 0.075], [-0.13, -0.39, 0.03]];   // height and depth from the head's joint, radius
  return addRings(asset, O, base, rows.length, 10, KIND.hair, 300, (k, t) => { const [y, z, r] = rows[k], n = [Math.cos(t), 0.15, -Math.sin(t)]; return [[h[0] + n[0] * r, h[1] + y, h[2] + z - 0.02 + n[2] * r], n]; });
}
