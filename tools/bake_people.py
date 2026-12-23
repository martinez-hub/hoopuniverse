"""Build people.bin, the bodies, clothes and shoes of the home arena's people, from MakeHuman's CC0 base mesh.

  blender -b --factory-startup --offline-mode --python-exit-code 1 --python tools/bake_people.py -- <out.bin> [--raw <folder>] [--debug <file.npz>]

Needs Blender 4.2 or later with the MPFB 2 add-on. Only the add-on's base mesh, targets, rig and weights (all CC0) end up in the
output; the clothes, the shoes and the face map are made here. --raw keeps MPFB's meshes between runs.

Every vertex of every part is a fixed mix of base-mesh vertices, so the parts have the same triangles on all bodies. Lengths are feet,
x to the person's left, y up, z forward. The "canonical" position is the first body's: colours, trims and the face map are looked up by it.
"""
import gzip, heapq, json, os, struct, sys
import numpy as np

FT = 3.28084
# MakeHuman's own controls: gender 1 male, 0 female; age 0.5 is about 25 years; the others run 0 to 1. `shape`: further targets by file
# name. The ethnicity controls are never set, so every body has the same defaults. `tall`: barefoot height in feet.
BOTH = lambda t, w: {f"l-{t}": w, f"r-{t}": w}
ARMS = {"measure-upperarm-length-incr": .45, "measure-lowerarm-length-incr": .45, **BOTH("hand-scale-incr", .35)}
BODIES = [
    ("guard", 6.35, dict(gender=1., age=.5, muscle=.82, weight=.46, height=.62, proportions=.8), {**ARMS, "torso-vshape-incr": .35, "mouth-angles-up": .45, "mouth-lowerlip-volume-decr": .3, "head-oval": .35, "chin-prominent-incr": .25, "neck-scale-horiz-incr": .3}),
    ("big", 6.8, dict(gender=1., age=.52, muscle=.95, weight=.6, height=.7, proportions=.8), {**ARMS, "torso-vshape-incr": .3, "mouth-angles-up": .45, "mouth-lowerlip-volume-decr": .3, "head-rectangular": .2, "chin-width-incr": .5, "neck-scale-horiz-incr": .6}),
    ("woman", 6.05, dict(gender=0., age=.5, muscle=.8, weight=.47, height=.62, proportions=.8, cupsize=.3, firmness=.8), {**ARMS, "head-oval": .4, "mouth-angles-up": .45, "neck-scale-horiz-incr": .35}),
    ("coach", 6.0, dict(gender=1., age=.72, muscle=.55, weight=.62, height=.55, proportions=.6), {"head-round": .3, "chin-width-incr": .3, "mouth-angles-up": .35}),
]
# the people in the seats: one man, one woman, everyday builds
FANS = [
    ("fan_m", 5.85, dict(gender=1., age=.55, muscle=.52, weight=.6, height=.5, proportions=.55), {"head-round": .2}),
    ("fan_w", 5.5, dict(gender=0., age=.53, muscle=.45, weight=.55, height=.5, proportions=.6, cupsize=.4, firmness=.6), {}),
]
SIDES = ("l", "r")
RIG = ["pelvis", "spine", "chest", "neck", "head"] + [f"{b}_{s}" for s in SIDES for b in ("clav", "upA", "upB", "foA", "foB", "hand", "finA", "finB", "thumb", "thigh", "calf", "foot", "toe")]
R = {n: i for i, n in enumerate(RIG)}


def smooth01(a, b, v):
    u = np.clip((v - a) / (b - a), 0, 1)
    return u * u * (3 - 2 * u)


# ------------------------------------------------------------------ MakeHuman bodies as arrays
def raw_bodies(folder, which):
    import importlib
    import addon_utils
    import bpy
    pkg = "bl_ext.user_default.mpfb"
    assert not bpy.app.online_access and addon_utils.enable(pkg, default_set=True) is not None
    svc = importlib.import_module(pkg + ".services")
    HS, TS = svc.HumanService, svc.TargetService
    for name, tall, macro, shape in which:
        for o in list(bpy.data.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        D = TS.get_default_macro_info_dict()
        D.update(macro)
        assert D["race"] == TS.get_default_macro_info_dict()["race"]
        o = HS.create_human(mask_helpers=True, detailed_helpers=True, extra_vertex_groups=True, feet_on_ground=True, scale=.1, macro_detail_dict=D)
        for t, w in shape.items():
            path = TS.target_full_path(t)
            assert path, t
            TS.load_target(o, path, weight=w, name=t)
        arm = HS.add_builtin_rig(o, "game_engine", import_weights=True)
        TS.bake_targets(o)
        me, n = o.data, len(o.data.vertices)
        V = np.zeros(n * 3)
        me.vertices.foreach_get("co", V)
        F = np.array([p.vertices[:] if len(p.vertices) == 4 else list(p.vertices[:]) + [-1] for p in me.polygons])
        bones = [b.name for b in arm.data.bones]
        W = np.zeros((n, len(bones)), np.float32)
        gname = {g.index: g.name for g in o.vertex_groups}
        groups = {g.name: [] for g in o.vertex_groups if g.name in ("scalp", "lips", "ears", "helper-l-eye", "helper-r-eye")}
        for v in me.vertices:
            for g in v.groups:
                k = gname[g.group]
                if k in bones:
                    W[v.index, bones.index(k)] = g.weight
                elif k in groups and g.weight > 0:
                    groups[k].append(v.index)
        np.savez_compressed(f"{folder}/{name}.npz", V=V.reshape(-1, 3), F=F, W=W, bones=np.array(bones), heads=np.array([b.head_local[:] for b in arm.data.bones]),
                            tails=np.array([b.tail_local[:] for b in arm.data.bones]), **{"g_" + k: np.array(x) for k, x in groups.items()})


# ------------------------------------------------------------------ meshes: V (bodies, n, 3), W (n, bones), T (m, 3)
class Mesh:
    def __init__(s, V, W, T, N=None, **extra):
        s.V, s.W, s.T, s.N, s.x = V, W, np.asarray(T, int), N, extra

    def take(s, keep_tri):
        T = s.T[keep_tri]
        used = np.unique(T)
        m = np.full(s.V.shape[1], -1)
        m[used] = np.arange(len(used))
        return Mesh(s.V[:, used], s.W[used], m[T], None if s.N is None else s.N[:, used], **{k: v[used] for k, v in s.x.items()})


def normals(V, T):
    out = np.zeros_like(V)
    for b in range(len(V)):
        p = V[b]
        a, c, d = p[T[:, 0]], p[T[:, 1]], p[T[:, 2]]
        n = np.cross(c - a, d - a)
        for k in range(3):
            np.add.at(out[b], T[:, k], n)
    return out / np.maximum(np.linalg.norm(out, axis=2, keepdims=True), 1e-9)


def tris(F):
    q = F[F[:, 3] >= 0]
    return np.r_[q[:, [0, 1, 2]], q[:, [0, 2, 3]], F[F[:, 3] < 0][:, :3]]


def subdivide(V, W, F):
    """One Catmull-Clark step on quads (border edges stay on the border)."""
    n = V.shape[1]
    e = np.sort(np.stack([F, np.roll(F, -1, 1)], 2).reshape(-1, 2), 1)
    E, inv, cnt = np.unique(e, axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(-1, 4)

    def one(A):
        fp = A[F].mean(1)
        fsum = np.zeros((len(E),) + A.shape[1:])
        np.add.at(fsum, inv.ravel(), np.repeat(fp, 4, 0))
        mid = A[E].mean(1)
        ep = np.where((cnt == 2)[:, None], (2 * mid + fsum) / 4, mid)
        val, vf, ve = np.zeros(n), np.zeros_like(A), np.zeros_like(A)
        np.add.at(val, F.ravel(), 1)
        np.add.at(vf, F.ravel(), np.repeat(fp, 4, 0))
        ne = np.zeros(n)
        for k in (0, 1):
            np.add.at(ve, E[:, k], mid)
            np.add.at(ne, E[:, k], 1)
        v, m = np.maximum(val, 1)[:, None], np.maximum(ne, 1)[:, None]
        inner = (vf / v + 2 * ve / m + (v - 3) * A) / v
        bd = E[cnt == 1]
        bs, bn = np.zeros_like(A), np.zeros(n)
        for a, b in ((0, 1), (1, 0)):
            np.add.at(bs, bd[:, a], A[bd[:, b]])
            np.add.at(bn, bd[:, a], 1)
        edge = np.where((bn == 2)[:, None], .75 * A + bs / 8, A)
        return np.r_[np.where((bn > 0)[:, None], edge, inner), ep, fp]
    V2, W2 = np.stack([one(v) for v in V]), one(W)
    f0 = n + len(E)
    F2 = np.concatenate([np.stack([F[:, k], n + inv[:, k], f0 + np.arange(len(F)), n + inv[:, k - 1]], 1) for k in range(4)])
    return V2, W2, F2


def neighbours(n, T):
    e = np.sort(np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], 1)
    E, c = np.unique(e, axis=0, return_counts=True)
    return E, c == 1


def relax(M, times, w=.5, hold=None):
    """Laplacian smoothing; border vertices move along the border only. hold (n,): 1 keeps a vertex where it is."""
    n = M.V.shape[1]
    E, bd = neighbours(n, M.T)
    on = np.zeros(n, bool)
    on[E[bd].ravel()] = True
    use = E[bd | ~(on[E[:, 0]] | on[E[:, 1]])]
    half = E[~bd & (on[E[:, 0]] ^ on[E[:, 1]])]
    src = np.r_[use[:, 0], use[:, 1], np.where(on[half[:, 0]], half[:, 0], half[:, 1])]
    dst = np.r_[use[:, 1], use[:, 0], np.where(on[half[:, 0]], half[:, 1], half[:, 0])]
    cnt = np.zeros(n)
    np.add.at(cnt, dst, 1)
    k = w * (1 - (hold if hold is not None else np.zeros(n)))
    for _ in range(times):
        for b in range(len(M.V)):
            s = np.zeros((n, 3))
            np.add.at(s, dst, M.V[b][src])
            ok = cnt > 0
            M.V[b][ok] += (s[ok] / cnt[ok, None] - M.V[b][ok]) * k[ok, None]
    return M


def clip(M, f):
    """The part of M where the vertex field f is positive, cut exactly along f = 0."""
    f = f.astype(float).copy()
    V, W, N = M.V.copy(), M.W.copy(), None if M.N is None else M.N.copy()
    x = {k: v.astype(float).copy() for k, v in M.x.items()}
    E, _ = neighbours(V.shape[1], M.T)
    cut = E[(f[E[:, 0]] > 0) != (f[E[:, 1]] > 0)]
    t = f[cut[:, 0]] / (f[cut[:, 0]] - f[cut[:, 1]])
    best = {}                                          # a vertex close to the cut slides onto it, so there are no slivers
    for (a, b), u in zip(cut, t):
        for v, o, d in ((a, b, u), (b, a, 1 - u)):
            if d < .3 and d < best.get(v, (9,))[0]:
                best[v] = (d, o)
    V0, W0, N0, x0 = V.copy(), W.copy(), N, {k: v.copy() for k, v in x.items()}
    for v, (d, o) in best.items():
        V[:, v] = V0[:, v] * (1 - d) + V0[:, o] * d
        W[v] = W0[v] * (1 - d) + W0[o] * d
        for k in x:
            x[k][v] = x0[k][v] * (1 - d) + x0[k][o] * d
        f[v] = 0
    new, add = {}, []
    n = V.shape[1]

    def mid(a, b):
        k = (min(a, b), max(a, b))
        if k not in new:
            new[k] = n + len(add)
            add.append((*k, f[k[0]] / (f[k[0]] - f[k[1]])))
        return new[k]
    T = []
    for tri in M.T:
        s = [(-1 if f[v] < 0 else 1 if f[v] > 0 else 0) for v in tri]
        if max(s) <= 0:
            continue
        if min(s) >= 0:
            T.append(tuple(tri))
            continue
        poly = []
        for k in range(3):
            a, b = tri[k], tri[(k + 1) % 3]
            if s[k] >= 0:
                poly.append(a)
            if s[k] * s[(k + 1) % 3] < 0:
                poly.append(mid(a, b))
        for k in range(1, len(poly) - 1):
            T.append((poly[0], poly[k], poly[k + 1]))
    if add:
        a, b, u = np.array([q[0] for q in add]), np.array([q[1] for q in add]), np.array([q[2] for q in add])
        lerp = lambda A, ax: np.concatenate([A, np.take(A, a, ax) * (1 - u).reshape((-1, 1) if A.ndim > 1 else -1) + np.take(A, b, ax) * u.reshape((-1, 1) if A.ndim > 1 else -1)], ax)
        V, W = lerp(V, 1), lerp(W, 0)
        x = {k: lerp(v, 0) for k, v in x.items()}
        N = None if N is None else lerp(N, 1)
    out = Mesh(V, W, np.array(T), N, **x)
    return out.take(np.ones(len(T), bool))


def decimate(M, target, keep=None):
    """Half-edge collapse on quadric error summed over the bodies: the vertices left are a subset, so every body keeps its own shape."""
    V, T = M.V, [tuple(t) for t in M.T]
    B, n = V.shape[:2]
    if n <= target:
        return M
    H = np.concatenate([V, np.ones((B, n, 1))], 2)
    Q = np.zeros((n, B, 4, 4))
    TA = np.array(T)
    for b in range(B):
        p = V[b]
        nr = np.cross(p[TA[:, 1]] - p[TA[:, 0]], p[TA[:, 2]] - p[TA[:, 0]])
        area = np.linalg.norm(nr, axis=1)
        nr = nr / np.maximum(area, 1e-12)[:, None]
        pl = np.c_[nr, -(nr * p[TA[:, 0]]).sum(1)]
        K = pl[:, :, None] * pl[:, None, :] * area[:, None, None]
        for k in range(3):
            np.add.at(Q[:, b], TA[:, k], K)
        E, bd = neighbours(n, TA)
        edge_tri = {}
        for i, t in enumerate(TA):
            for k in range(3):
                edge_tri[tuple(sorted((t[k], t[(k + 1) % 3])))] = i
        for a, c in E[bd]:                             # a plane standing on each border edge keeps the hems
            i = edge_tri[(a, c)]
            d = p[c] - p[a]
            q = np.cross(d, nr[i])
            q /= max(np.linalg.norm(q), 1e-12)
            pq = np.r_[q, -q @ p[a]]
            k = np.outer(pq, pq) * (d @ d) * 6
            Q[a, b] += k
            Q[c, b] += k
    _, bd = neighbours(n, TA)
    on = np.zeros(n, bool)
    on[neighbours(n, TA)[0][bd].ravel()] = True
    imp = np.ones(n) if keep is None else keep
    star = [set() for _ in range(n)]
    for i, t in enumerate(T):
        for v in t:
            star[v].add(i)
    alive, tri_alive, ver = np.ones(n, bool), [True] * len(T), np.zeros(n, int)
    ring = lambda v: {u for i in star[v] for u in T[i]} - {v}

    def cost(a, b):                                    # a goes to b
        q = Q[a] + Q[b]
        h = H[:, b]
        e = np.einsum("bi,bij,bj->", h, q, h)
        d = ((V[0, a] - V[0, b]) ** 2).sum()
        return (e + 1e-7 * d + 2e-6 * d * ((M.W[a] - M.W[b]) ** 2).sum()) * imp[a]
    heap = []

    def push(a):
        for b in ring(a):
            if on[a] and not (on[b] and len(star[a] & star[b]) == 1):
                continue
            heapq.heappush(heap, (cost(a, b), a, b, ver[a], ver[b]))
    for v in range(n):
        push(v)
    left = n
    while heap and left > target:
        c, a, b, va, vb = heapq.heappop(heap)
        if not (alive[a] and alive[b]) or ver[a] != va or ver[b] != vb:
            continue
        both = star[a] & star[b]
        if len(ring(a) & ring(b)) != len(both):       # would pinch the surface
            continue
        ok = True
        for i in star[a] - both:
            t = T[i]
            s = tuple(b if v == a else v for v in t)
            for B0 in (0, B - 1):
                p = V[B0]
                n0 = np.cross(p[t[1]] - p[t[0]], p[t[2]] - p[t[0]])
                n1 = np.cross(p[s[1]] - p[s[0]], p[s[2]] - p[s[0]])
                if n0 @ n1 < .25 * np.linalg.norm(n0) * np.linalg.norm(n1) or np.linalg.norm(n1) < 1e-9:
                    ok = False
        if not ok:
            continue
        near = ring(a)
        for i in both:
            tri_alive[i] = False
            for v in T[i]:
                star[v].discard(i)
        for i in list(star[a]):
            T[i] = tuple(b if v == a else v for v in T[i])
            star[b].add(i)
        star[a].clear()
        alive[a] = False
        Q[b] += Q[a]
        left -= 1
        for v in near:
            ver[v] += 1
        for v in near:
            push(v)
            for u in ring(v):
                if u not in near and not (on[u] and not (on[v] and len(star[u] & star[v]) == 1)):
                    heapq.heappush(heap, (cost(u, v), u, v, ver[u], ver[v]))
    return Mesh(M.V, M.W, np.array([t for t, k in zip(T, tri_alive) if k]), M.N, **M.x).take(slice(None))


def bvh(V, T):
    from mathutils.bvhtree import BVHTree
    return BVHTree.FromPolygons(V.tolist(), np.asarray(T).tolist())


# ------------------------------------------------------------------ the bake
def load(folder, which=BODIES):
    out, W = [], None
    for name, tall, *_ in which:
        d = np.load(f"{folder}/{name}.npz")
        turn = lambda p: np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1)
        V = turn(d["V"])
        k = tall / (V[:13380, 1].max() - V[:13380, 1].min())
        bones = [str(b) for b in d["bones"]]
        out.append((V * k, dict(zip(bones, turn(d["heads"]) * k)), dict(zip(bones, turn(d["tails"]) * k))))
    V = np.stack([o[0] for o in out])
    d = np.load(f"{folder}/{which[0][0]}.npz")
    F, w = d["F"], d["W"]
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    J = [o[1] for o in out]
    col = lambda *names: sum(w[:, bones.index(n)] for n in names)
    W = np.zeros((V.shape[1], len(RIG)))
    W[:, R["pelvis"]] = col("pelvis", "Root")
    W[:, R["spine"]] = col("spine_01") + .5 * col("spine_02")
    W[:, R["chest"]] = col("spine_03") + .5 * col("spine_02")
    W[:, R["neck"]], W[:, R["head"]] = col("neck_01"), col("head")
    for s in SIDES:
        along = lambda a, b: ((V[0] - J[0][a]) @ (J[0][b] - J[0][a])) / ((J[0][b] - J[0][a]) @ (J[0][b] - J[0][a]))
        W[:, R["clav_" + s]] = col("clavicle_" + s)
        for one, two, src, end, r in (("upA_", "upB_", "upperarm_", "lowerarm_", (.15, .85)), ("foA_", "foB_", "lowerarm_", "hand_", (.15, .95))):
            u, c = smooth01(*r, along(src + s, end + s)), col(src + s)
            W[:, R[one + s]], W[:, R[two + s]] = c * (1 - u), c * u
        W[:, R["hand_" + s]] = col("hand_" + s) + .4 * col("thumb_01_" + s)
        W[:, R["thumb_" + s]] = .6 * col("thumb_01_" + s) + col("thumb_02_" + s, "thumb_03_" + s)
        W[:, R["finA_" + s]] = col(*[f + "_01_" + s for f in ("index", "middle", "ring", "pinky")])
        W[:, R["finB_" + s]] = col(*[f + k + s for f in ("index", "middle", "ring", "pinky") for k in ("_02_", "_03_")])
        W[:, R["thigh_" + s]], W[:, R["calf_" + s]], W[:, R["foot_" + s]], W[:, R["toe_" + s]] = col("thigh_" + s), col("calf_" + s), col("foot_" + s), col("ball_" + s)
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    groups = {k[2:]: d[k] for k in d.files if k.startswith("g_")}
    return V, W, F, J, groups


def rest_joints(V, J):
    """Bone origins of the rig in each body's rest pose, plus the points the poses aim at."""
    out = []
    for b, j in enumerate(J):
        q = {"pelvis": j["pelvis"], "spine": j["spine_01"], "chest": (j["spine_02"] + j["spine_03"]) / 2, "neck": j["neck_01"], "head": j["head"], "crown": np.array([0, V[b, :13380, 1].max(), j["head"][2]])}
        for s in SIDES:
            knuckle = np.mean([j[f + "_01_" + s] for f in ("index", "middle", "ring", "pinky")], 0)
            second = np.mean([j[f + "_02_" + s] for f in ("index", "middle", "ring", "pinky")], 0)
            up, el, wr = j["upperarm_" + s], j["lowerarm_" + s], j["hand_" + s]
            q.update({f"clav_{s}": j["clavicle_" + s], f"upA_{s}": up, f"upB_{s}": up, f"foA_{s}": el, f"foB_{s}": el, f"hand_{s}": wr, f"finA_{s}": knuckle, f"finB_{s}": second,
                      f"thumb_{s}": j["thumb_01_" + s], f"index_{s}": j["index_01_" + s], f"pinky_{s}": j["pinky_01_" + s], f"thigh_{s}": j["thigh_" + s], f"calf_{s}": j["calf_" + s], f"foot_{s}": j["foot_" + s], f"toe_{s}": j["ball_" + s]})
        out.append({k: [round(float(c), 4) for c in v] for k, v in q.items()})
    return out


def envelope(M, tree, axis, y0, y1, off, slope, rows=34, cols=40, wall=None):
    """How far cloth hanging from above stands off an axis: radius(row, angle), never less than what is above it minus `slope` a foot."""
    ys, th = np.linspace(y0, y1, rows), np.arange(cols) / cols * 2 * np.pi
    r = np.zeros((rows, cols))
    for i, y in enumerate(ys):
        c = axis(y)
        for k, a in enumerate(th):
            d = np.array([np.sin(a), 0, np.cos(a)])
            far = wall(c, d) if wall else 9.
            hits, p, o = [], np.array(c, float), 0.
            for _ in range(4):                         # the last surface going out, up to the wall
                loc, nr, idx, dist = tree.ray_cast(p.tolist(), d.tolist(), far - o)
                if loc is None:
                    break
                o += dist + 1e-3
                hits.append(o)
                p = np.array(loc) + d * 1e-3
            r[i, k] = min((hits[-1] if hits else 0) + off, far)
        if i:
            r[i] = np.maximum(r[i], r[i - 1] - slope * (ys[i - 1] - y))
    for _ in range(3):
        r = (np.roll(r, 1, 1) + 2 * r + np.roll(r, -1, 1)) / 4
    return ys, th, r


def trunk(M):
    """Each body's surface without its arms, for `envelope`."""
    a = sum(M.W[:, R[f"{b}_{s}"]] for s in SIDES for b in ("upA", "upB", "foA", "foB", "hand"))
    return [bvh(v, M.T[a[M.T].max(1) < .25]) for v in M.V]


def look(ys, th, r, y, a):
    i = np.clip(np.interp(y, ys[::-1], np.arange(len(ys))[::-1]), 0, len(ys) - 1.001)
    k = (a / (2 * np.pi) % 1) * len(th)
    i0, k0 = i.astype(int), k.astype(int) % len(th)
    fi, fk, k1 = i - i0, k - np.floor(k), (k0 + 1) % len(th)
    return (r[i0, k0] * (1 - fk) + r[i0, k1] * fk) * (1 - fi) + (r[i0 + 1, k0] * (1 - fk) + r[i0 + 1, k1] * fk) * fi


def region(V, W, F, ok):
    """The quads whose four corners are all in `ok`, subdivided once."""
    f = F[(F[:, 3] >= 0) & ok[np.maximum(F, 0)].all(1)]
    used = np.unique(f)
    m = np.full(V.shape[1], -1)
    m[used] = np.arange(len(used))
    return subdivide(V[:, used], W[used], m[f])


def fill_holes(M):
    """Closes each border loop with a fan round its middle."""
    e = {}
    for t in M.T:
        for k in range(3):
            e[(t[k], t[(k + 1) % 3])] = 1
    nxt = {b: a for a, b in e if (b, a) not in e}      # borders, walked the other way round
    n, V, W, N, T = M.V.shape[1], [M.V], [M.W], [M.N], [M.T]
    while nxt:
        a = next(iter(nxt))
        loop = [a]
        while loop[-1] in nxt:
            q = nxt.pop(loop[-1])
            if q == a:
                break
            loop.append(q)
        if len(loop) < 3:
            continue
        V.append(M.V[:, loop].mean(1, keepdims=True)), W.append(M.W[loop].mean(0, keepdims=True)), N.append(M.N[:, loop].mean(1, keepdims=True))
        T.append(np.array([(loop[k], loop[(k + 1) % len(loop)], n) for k in range(len(loop))]))
        n += 1
    return Mesh(np.concatenate(V, 1), np.concatenate(W), np.concatenate(T), np.concatenate(N, 1))


def scalp_field(P, T, groups, times=9):
    """1 inside the scalp, 0 outside, with a smooth edge that makes an even hairline."""
    fld = np.zeros(len(P))
    fld[groups["scalp"]] = 1
    fld[groups["ears"]] = 0
    E, _ = neighbours(len(P), T)
    c = np.bincount(E.ravel(), minlength=len(P))
    for _ in range(times):
        s = np.zeros(len(P))
        np.add.at(s, E[:, 0], fld[E[:, 1]])
        np.add.at(s, E[:, 1], fld[E[:, 0]])
        fld = .5 * fld + .5 * s / np.maximum(c, 1)
    return fld


def crowd(folder):
    """The people in the seats: one closed surface a person, dressed by offsets, at three levels of detail (each a subset of the last)."""
    V, W, F, J, groups = load(folder, FANS)
    body = 13380
    P, T = V[0, :body], tris(F[(F < body).all(1)])
    j = J[0]
    hair = scalp_field(P, T, groups) - .42
    M = Mesh(V[:, :body].copy(), W[:body].copy(), T, normals(V[:, :body], T))
    tree = bvh(P, T)
    rays = np.random.default_rng(5).normal(size=(40, 3))
    rays /= np.linalg.norm(rays, axis=1, keepdims=True)
    seen = np.ones(body)
    for i in np.where(P[:, 1] > j["neck_01"][1])[0]:
        n = M.N[0, i]
        d = rays * np.sign(rays @ n)[:, None]
        seen[i] = np.mean([tree.ray_cast((P[i] + n * .004).tolist(), q.tolist(), 1.)[0] is None for q in d])
    M.x = {"hair": hair, "seen": seen}
    M = M.take(seen[T].max(1) > .04)
    hair = M.x["hair"]
    M.x = {}
    M = fill_holes(M)
    hair = np.r_[hair, -np.ones(M.V.shape[1] - len(hair))]
    n = M.V.shape[1]
    w = lambda *b: sum(M.W[:, R[f"{k}_{s}"]] for s in SIDES for k in b)
    rest = M.V[0].copy()
    # how far along the arm: 0 on the trunk, 1 at the elbow, 2 at the wrist, 3 at the fingertips
    along = np.zeros(n)
    for s in SIDES:
        on = rest[:, 0] * (1 if s == "l" else -1) > 0
        a, b, c, d = j["upperarm_" + s], j["lowerarm_" + s], j["hand_" + s], j["middle_03_" + s]
        t = lambda p, q: np.clip(((rest - p) @ (q - p)) / ((q - p) @ (q - p)), 0, 1)
        u, f, h = w("upA", "upB"), w("foA", "foB"), w("hand", "finA", "finB", "thumb")
        val = np.where(h > .5, 2 + t(c, d), np.where(f + h > .5, 1 + t(b, c), np.where(u > .25, np.maximum(t(a, b), .02) * smooth01(.25, .6, u), 0)))
        along = np.where(on, val, along)
    head = smooth01(.2, .9, M.W[:, R["head"]] + .55 * M.W[:, R["neck"]])
    knee, hip, ankle = j["calf_l"][1], j["thigh_l"][1], j["foot_l"][1]
    hand, toes = w("hand", "finA", "finB", "thumb"), w("foot", "toe")
    smoothed = Mesh(M.V.copy(), M.W, M.T, M.N.copy())
    relax(smoothed, 8, hold=np.clip(hand * 1.2 + (M.W[:, R["head"]] > .02) + (rest[:, 1] < ankle + .1), 0, 1))
    # shoes: the foot's surface pushed out to a rounded box along the foot, so there are no toes
    shoe = M.V.copy()
    for b in range(len(FANS)):
        for s in SIDES:
            on = (rest[:, 0] * (1 if s == "l" else -1) > 0) & (toes > .02)
            a, q = J[b]["foot_" + s], J[b]["ball_" + s]
            f = np.array([q[0] - a[0], 0, q[2] - a[2]])
            size = np.linalg.norm(f)
            f /= size
            side = np.array([f[2], 0, -f[0]])
            c, half = np.array([a[0], a[1] * .52, a[2]]) + f * size * .62, np.array([.165, a[1] * .55, size * 1.12])
            d = M.V[b, on] - c
            d = np.stack([d @ side, d[:, 1], d @ f], 1) / half
            d /= np.maximum((np.abs(d) ** 3).sum(1, keepdims=True) ** (1 / 3), 1e-6)
            top = np.where(d[:, 1] > 0, 1 - .45 * np.clip(d[:, 2], 0, 1), 1)
            d = d * half * np.stack([np.ones(len(top)), top, np.ones(len(top))], 1)
            shoe[b, on] = c + d[:, :1] * side + d[:, 1:2] * np.array([0, 1, 0]) + d[:, 2:] * f
    # hands: the surface pushed out to a flat rounded box along the hand, so there are no thin fingers to break up at a distance
    fist = M.V.copy()
    for b in range(len(FANS)):
        for s in SIDES:
            on = (rest[:, 0] * (1 if s == "l" else -1) > 0) & (hand > .05)
            a, q = J[b]["hand_" + s], np.mean([J[b][f + "_02_" + s] for f in ("index", "middle", "ring", "pinky")], 0)
            wide = J[b]["index_01_" + s] - J[b]["pinky_01_" + s]
            f, size = (q - a) / np.linalg.norm(q - a), np.linalg.norm(q - a)
            wide = wide - f * (wide @ f)
            wide /= np.linalg.norm(wide)
            flat, c, half = np.cross(f, wide), a + f * size * .62, np.array([.155, .075, size * .78])
            d = M.V[b, on] - c
            d = np.stack([d @ wide, d @ flat, d @ f], 1) / half
            d /= np.maximum((np.abs(d) ** 2.6).sum(1, keepdims=True) ** (1 / 2.6), 1e-6)
            d *= half * np.stack([1 - .25 * np.clip(d[:, 2], 0, 1), 1 - .45 * np.clip(d[:, 2], 0, 1), np.ones(len(d))], 1)
            fist[b, on] = c + d[:, :1] * wide + d[:, 1:2] * flat + d[:, 2:] * f
    grip = smooth01(.45, .85, hand)[None, :, None]
    foot = (smooth01(.35, .75, toes) * smooth01(ankle + .12, ankle - .06, rest[:, 1]))[None, :, None]
    X = smoothed.V * (1 - foot) + shoe * foot
    X = X * (1 - grip) + fist * grip
    N = normals(X, M.T)
    clothed = (1 - head) * (1 - smooth01(.2, .6, hand))
    loose = .045 + .035 * smooth01(hip + .9, hip + .2, rest[:, 1]) + .02 * smooth01(.1, .8, along)
    X += N * (clothed * loose * (1 - foot[0, :, 0]))[None, :, None]
    top = rest[:, 1] - j["head"][1]
    X[0] += N[0] * (.055 * smooth01(0, .25, hair) * (1 + .5 * smooth01(.3, .7, top)))[:, None]
    # the second one's hair falls to the shoulders: the lower rim of the scalp is drawn down and back
    is_hair = smooth01(.0, .2, hair)
    back = smooth01(.12, -.05, rest[:, 2] - j["head"][2] - .02)
    fall = is_hair * back * smooth01(.42, .02, top)
    X[1] += N[1] * (.075 * is_hair)[:, None] + np.stack([.10 * np.sign(rest[:, 0]) * fall, -.62 * fall, -.03 * fall], 1)
    M = Mesh(X, M.W, M.T, normals(X, M.T), along=along, head=head, hair=hair, rest=rest[:, 1])
    out = {}
    for name, target in (("crowd_hi", 640), ("crowd_mid", 230), ("crowd_lo", 96)):
        shin = M.x["rest"] < knee
        keep = 1 + (9. if name == "crowd_hi" else 2.) * (M.x["head"] > .5) - .3 * (M.x["along"] > 2.1) + .5 * shin
        M = decimate(M, target, keep)
        if name != "crowd_hi":
            M.N = normals(M.V, M.T)
        out[name] = M
        print("PIECE", name, M.V.shape[1], "verts", len(M.T), "tris")
    marks = dict(waist=float(hip + .22), hip=float(hip), knee=float(knee), ankle=float(ankle), eyes=[V[b, groups["helper-l-eye"]].mean(0).tolist() for b in (0, 1)])
    return out, J, V, marks


def bake(folder, out_path, debug=None):
    V, W, F, J, groups = load(folder)
    B, body = len(V), 13380
    j = J[0]
    hip, knee, sh, neck = j["thigh_l"][1], j["calf_l"][1], j["upperarm_l"], j["neck_01"]
    P = V[0]
    armw = sum(W[:, R[f"{b}_{s}"]] for s in SIDES for b in ("upA", "upB", "foA", "foB", "hand", "finA", "finB", "thumb"))
    handw = sum(W[:, R[f"{b}_{s}"]] for s in SIDES for b in ("hand", "finA", "finB", "thumb"))
    headw = W[:, R["head"]]
    isbody = np.arange(V.shape[1]) < body

    # fields, all on the canonical body
    waist, hem, sock, ankle = hip + .33, knee + .36, j["foot_l"][1] + .62, j["foot_l"][1]
    edge = lambda y: np.interp(y, [sh[1] - .75, sh[1] - .42, sh[1] - .12, sh[1] + .2], [sh[0] + .06, sh[0] - .07, sh[0] - .2, sh[0] - .215])   # armhole: |x| of the shirt's side edge at height y
    def f_shirt(p):
        x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        arm = edge(y) - x
        scoop = np.where(z > neck[2], neck[1] - .42 + .9 * (x / .33) ** 2 * .42, neck[1] - .1 + .4 * (x / .33) ** 2 * .3)
        return np.minimum(arm, np.maximum(scoop - y, x - .335))
    pieces = {}

    # ---- shirt
    ok = isbody & (headw < .5) & (P[:, 1] > hip - .1) & (np.abs(P[:, 0]) < sh[0] + .35) & (handw < .01)
    v, w, f = region(V, W, F, ok)
    M = Mesh(v, w, tris(f))
    relax(M, 6)
    cloth = trunk(M)
    M.N = normals(M.V, M.T)
    M = clip(M, f_shirt(M.V[0]))
    M = clip(M, M.V[0][:, 1] - (waist - .2))
    yc = lambda b: J[b]["upperarm_l"][1] - .38
    for b in range(B):
        jb, k = J[b], BODIES[b][1] / BODIES[0][1]
        low, zc = jb["thigh_l"][1] + .33 * k, (jb["pelvis"][2] + .06)
        axis = lambda y: (0., y, zc)
        ys, th, r = envelope(M, cloth[b], axis, yc(b) + .1, low - .2, .03, .16 if b != 3 else .1)
        p = M.V[b]
        a, y = np.arctan2(p[:, 0], p[:, 2] - zc), p[:, 1]
        rad = np.hypot(p[:, 0], p[:, 2] - zc)
        fall = smooth01(yc(b) + .05, yc(b) - .35, y)
        want = look(ys, th, r, y, a)
        tuck = smooth01(low + .2, low - .02, y)        # gathered into the waistband
        puff = .03 * np.sin(np.pi * np.clip((y - low) / .34, 0, 1)) * (1 + .35 * np.sin(7 * a + 1.) + .25 * np.sin(12 * a))
        want = np.maximum(want, rad + .028) * (1 - tuck) + (rad + .004) * tuck + puff
        rr = rad + .028 + (want - rad - .028) * fall
        up = M.N[b] * .028
        p[:, 0], p[:, 2] = np.where(fall > 0, zc * 0 + np.sin(a) * rr, p[:, 0] + up[:, 0]), np.where(fall > 0, zc + np.cos(a) * rr, p[:, 2] + up[:, 2])
        p[:, 1] += up[:, 1] * (1 - fall)
    relax(M, 4)
    pieces["shirt"] = M

    # ---- shorts
    ok = isbody & (P[:, 1] < waist + .3) & (P[:, 1] > knee - .1) & (armw < .3)
    v, w, f = region(V, W, F, ok)
    M = Mesh(v, w, tris(f))
    relax(M, 14)
    legs = [bvh(M.V[b], M.T) for b in range(B)]
    M.N = normals(M.V, M.T)
    M = clip(M, waist - M.V[0][:, 1])
    M = clip(M, M.V[0][:, 1] - hem)
    for b in range(B):
        jb, k = J[b], BODIES[b][1] / BODIES[0][1]
        p, h, kn = M.V[b], jb["thigh_l"], jb["calf_l"]
        side = np.where(p[:, 0] >= 0, 1., -1.)
        y, y0 = p[:, 1], M.V[0][:, 1].copy()
        crotch = h[1] - .33 * k
        res = np.zeros((len(p), 2))
        for sd in (1, -1):
            c = lambda yy: (sd * (h[0] + (kn[0] - h[0]) * np.clip((h[1] - yy) / (h[1] - kn[1]), 0, 1) + .02), yy, h[2] + (kn[2] - h[2]) * np.clip((h[1] - yy) / (h[1] - kn[1]), 0, 1))
            wall = lambda cc, d: abs(cc[0]) / max(-d[0] * sd, 1e-6) if d[0] * sd < 0 else 9.
            ys, th, r = envelope(M, legs[b], c, h[1] + .1, kn[1] + .1, .05 * k, -.07, wall=wall)
            m = side == sd
            cx, _, cz = c(y[m])
            a = np.arctan2(p[m, 0] - cx, p[m, 2] - cz)
            rad = np.hypot(p[m, 0] - cx, p[m, 2] - cz)
            want = np.maximum(look(ys, th, r, y[m], a), rad + .03)
            want += .016 * smooth01(crotch, hem, y[m]) * (np.sin(5 * a + sd) + .7 * np.sin(8 * a + 2 + 3 * (y[m] - hem)))   # folds
            res[m] = np.c_[cx + np.sin(a) * want, cz + np.cos(a) * want]
        leg = smooth01(crotch + .42 * k, crotch - .1 * k, y)
        off = M.N[b] * ((.06 - .022 * smooth01(waist - .3, waist, y0))[:, None] * k)
        p[:, 0] = p[:, 0] + off[:, 0] * (1 - leg) + (res[:, 0] - p[:, 0]) * leg
        p[:, 2] = p[:, 2] + off[:, 2] * (1 - leg) + (res[:, 1] - p[:, 2]) * leg
        low = y < crotch
        p[low, 0] = side[low] * np.maximum(np.abs(p[low, 0]), .006)
    relax(M, 4)
    pieces["shorts"] = M

    # ---- long sleeves and trousers
    ok = isbody & (headw < .85) & (P[:, 1] > hip - .3) & (handw < .85)
    v, w, f = region(V, W, F, ok)
    M = Mesh(v, w, tris(f))
    relax(M, 5)
    cloth = trunk(M)
    M.N = normals(M.V, M.T)
    q = M.V[0]
    hw = sum(M.W[:, R[f"{b}_{s}"]] for s in SIDES for b in ("hand", "finA", "finB", "thumb"))
    M = clip(M, np.minimum(np.minimum(neck[1] + .14 + .1 * (q[:, 2] < 0) - q[:, 1] + 9 * (np.abs(q[:, 0]) > .5), q[:, 1] - (hip + .06) + 9 * (np.abs(q[:, 0]) > sh[0])), .45 - hw))
    aw = sum(M.W[:, R[f"{b}_{s}"]] for s in SIDES for b in ("upA", "upB", "foA", "foB", "hand"))
    for b in range(B):
        jb, k = J[b], BODIES[b][1] / BODIES[0][1]
        low, zc = jb["thigh_l"][1], jb["pelvis"][2] + .06
        ys, th, r = envelope(M, cloth[b], lambda y: (0., y, zc), yc(b) + .1, low - .1, .05, .05)
        p = M.V[b]
        a, y, rad = np.arctan2(p[:, 0], p[:, 2] - zc), p[:, 1], np.hypot(p[:, 0], p[:, 2] - zc)
        fall = smooth01(yc(b) + .05, yc(b) - .35, y) * (aw < .05)
        rr = np.maximum(look(ys, th, r, y, a), rad + .045)
        p += M.N[b] * (.045 + .02 * smooth01(.2, .9, aw))[:, None] * (1 - fall)[:, None]
        p[:, 0] = np.where(fall > 0, p[:, 0] * (1 - fall) + np.sin(a) * rr * fall, p[:, 0])
        p[:, 2] = np.where(fall > 0, p[:, 2] * (1 - fall) + (zc + np.cos(a) * rr) * fall, p[:, 2])
    relax(M, 3)
    pieces["sleeves"] = M
    ok = isbody & (P[:, 1] < waist + .3) & (P[:, 1] > .15) & (armw < .3) & (W[:, R["toe_l"]] + W[:, R["toe_r"]] < .01)
    v, w, f = region(V, W, F, ok)
    M = Mesh(v, w, tris(f))
    relax(M, 10)
    M.N = normals(M.V, M.T)
    M = clip(M, waist + .05 - M.V[0][:, 1])
    M = clip(M, M.V[0][:, 1] - (ankle - .02))
    y = M.V[0][:, 1]
    M.V += M.N * (.04 + .06 * smooth01(hip, knee - .3, y) + .05 * smooth01(knee - .4, ankle, y))[None, :, None]
    lo = y < hip - .3
    M.V[:, lo, 0] = np.sign(M.V[:, lo, 0]) * np.maximum(np.abs(M.V[:, lo, 0]), .006)
    relax(M, 4)
    pieces["trousers"] = M

    # ---- socks: rings round the shin, from inside the shoe to mid-calf
    T = tris(F[(F < body).all(1)])
    whole = [bvh(V[b, :body], T) for b in range(B)]
    seg, hs = 14, np.array([-.08, .1, .24, .4, .54, .6, .62, .60])
    sv, sw, st = [], [], []
    for si, s in enumerate(SIDES):
        rows = []
        for b in range(B):
            k, a0, kn = BODIES[b][1] / BODIES[0][1], J[b]["foot_" + s], J[b]["calf_" + s]
            ring = []
            for i, h in enumerate(hs):
                c = a0 + (kn - a0) * h * k / (kn[1] - a0[1])
                for q in range(seg):
                    d = np.array([np.sin(q / seg * 2 * np.pi), 0, np.cos(q / seg * 2 * np.pi)])
                    hit = whole[b].ray_cast(c.tolist(), d.tolist(), .4)[3] or .12
                    ring.append(c + d * (min(hit, .24) + (.018, .018, .018, .018, .02, .024, .016, .0)[i]))
            rows.append(ring)
        up = np.repeat(smooth01(-.02, .3, hs), seg)
        ww = np.zeros((len(hs) * seg, len(RIG)))
        ww[:, R["calf_" + s]], ww[:, R["foot_" + s]] = .5 + .5 * up, .5 - .5 * up
        at = si * len(hs) * seg
        st += [t for r_ in range(len(hs) - 1) for q in range(seg) for a, b_, c_, d_ in [(at + r_ * seg + q, at + r_ * seg + (q + 1) % seg, at + (r_ + 1) * seg + q, at + (r_ + 1) * seg + (q + 1) % seg)] for t in ((a, b_, c_), (b_, d_, c_))]
        sv.append(np.array(rows)), sw.append(ww)
    pieces["socks"] = Mesh(np.concatenate(sv, 1), np.concatenate(sw), np.array(st))

    # ---- skin, without what the clothes hide and without the feet; hollows nobody sees go too
    T = tris(F[(F < body).all(1)])
    M = Mesh(V[:, :body].copy(), W[:body].copy(), T, normals(V[:, :body], T))
    tree = bvh(V[0, :body], T)
    rays = np.random.default_rng(5).normal(size=(64, 3))
    rays /= np.linalg.norm(rays, axis=1, keepdims=True)
    eyes = [np.sort(groups[f"helper-{s}-eye"]) for s in SIDES]
    TE = [tris(F[np.isin(F, e).all(1)]) for e in eyes]
    seen = np.ones(body)
    for i in np.where(P[:body, 1] > neck[1])[0]:
        n = M.N[0, i]
        d = rays * np.sign(rays @ n)[:, None]
        seen[i] = np.mean([tree.ray_cast((P[i] + n * .004).tolist(), q.tolist(), 1.)[0] is None for q in d])
    q = M.V[0]
    M = M.take((seen[M.T].max(1) > .04))
    q = M.V[0]
    hide = np.maximum(np.maximum(.1 - f_shirt(q), (hem + .5 - q[:, 1])), -1)
    hide = np.where(q[:, 1] < hem + .5, hem + .5 - q[:, 1], np.where(np.abs(q[:, 0]) > sh[0] + .2, 1., .1 - f_shirt(q)))
    M = clip(M, hide)
    M = clip(M, M.V[0][:, 1] - (sock - .1))
    pieces["skin"] = M

    # ---- hair: the scalp, with each vertex's distance to the hairline
    T = tris(F[(F < body).all(1)])
    near = P[:body, 1] > neck[1]
    fld = scalp_field(P[:body], T, groups)
    M = Mesh(V[:, :body].copy(), W[:body].copy(), T, normals(V[:, :body], T)).take(near[T].all(1))
    idx = np.unique(T[near[T].all(1)])
    M = clip(M, fld[idx] - .42)
    E, bd = neighbours(M.V.shape[1], M.T)
    rim = M.V[0][np.unique(E[bd])]
    M.x["edge"] = np.array([np.sqrt(((rim - p) ** 2).sum(1).min()) for p in M.V[0]])
    pieces["hair"] = M

    # ---- eyes
    e = np.concatenate(eyes)
    m = np.full(V.shape[1], -1)
    m[e] = np.arange(len(e))
    T = m[np.concatenate(TE)]
    pieces["eyes"] = Mesh(V[:, e].copy(), np.eye(len(RIG))[[R["head"]] * len(e)], T, normals(V[:, e], T))

    # ---- shoes: level outlines stacked from the sole to the collar, in the foot's own direction
    shoe_v, shoe_w, shoe_t, shoe_k = [], [], [], []
    seg = 26
    #  height, heel, toe (feet from the ankle, along the foot), half width, kind: 0 outsole, 1 midsole, 2 upper, 3 collar
    LV = [(-.085, -.27, .80, .165, 0), (-.05, -.30, .835, .185, 0), (-.05, -.30, .835, .187, 1), (.0, -.315, .825, .192, 1), (.045, -.305, .80, .186, 1), (.045, -.295, .79, .180, 2), (.12, -.29, .765, .178, 2), (.19, -.285, .70, .168, 2),
          (.25, -.28, .56, .155, 2), (.31, -.275, .42, .145, 2), (.38, -.27, .31, .138, 2), (.46, -.26, .235, .134, 2), (.55, -.25, .20, .135, 2), (.575, -.235, .185, .122, 3), (.53, -.21, .165, .108, 3)]
    for si, s in enumerate(SIDES):
        P0 = []
        for b in range(B):
            jb, k = J[b], BODIES[b][1] / BODIES[0][1] * (.88 if b == 2 else .94)
            a0, ball = jb["foot_" + s], jb["ball_" + s]
            d = np.array([ball[0] - a0[0], 0, ball[2] - a0[2]])
            d /= np.linalg.norm(d)
            d = d + np.array([-d[0] * .3, 0, 0])
            d /= np.linalg.norm(d)
            left = np.array([d[2], 0, -d[0]])
            ring = []
            for h, back, front, hw, kind in LV:
                for i in range(seg):
                    t = i / seg * 2 * np.pi
                    u = np.cos(t)                      # 1 at the toe, -1 at the heel
                    z = (front + back) / 2 + (front - back) / 2 * np.sign(u) * abs(u) ** .86
                    s01 = np.clip((z + .3) / 1.13, 0, 1)
                    waist_ = 1 - .13 * np.exp(-((s01 - .42) / .16) ** 2) - .10 * np.exp(-((s01 - .02) / .2) ** 2) + .05 * np.exp(-((s01 - .72) / .18) ** 2)
                    sd = np.sin(t)
                    x = hw * np.sign(sd) * abs(sd) ** .8 * waist_
                    big_toe = (-1 if s == "l" else 1) * .035 * smooth01(.5, 1., s01)   # the toe end leans to the inside
                    x += big_toe
                    lift = .05 * smooth01(.78, 1., s01) ** 2 * (h < .1)
                    ring.append(np.array([a0[0], 0, a0[2]]) + d * z * k + left * x * k + np.array([0, (h + lift) * k, 0]))
            P0.append(ring)
        base = sum(len(x[0]) for x in shoe_v)
        n0 = len(LV) * seg
        a0, ball = J[0]["foot_" + s], J[0]["ball_" + s]
        foot = np.array(P0)
        along = np.array([(q[2] - a0[2]) for q in foot[0]])
        toe = smooth01(.38, .62, along)
        up = np.tile(np.repeat(np.array([l[0] for l in LV]), seg), 1)
        calf = .55 * smooth01(.33, .57, up)
        ww = np.zeros((n0, len(RIG)))
        ww[:, R["toe_" + s]] = toe * (up < .33)
        ww[:, R["calf_" + s]] = calf
        ww[:, R["foot_" + s]] = 1 - ww.sum(1)
        t = [(base + r * seg + i, base + r * seg + (i + 1) % seg, base + (r + 1) * seg + i) for r in range(len(LV) - 1) for i in range(seg) if LV[r][0] != LV[r + 1][0] or LV[r][4] == LV[r + 1][4]]
        t += [(base + r * seg + (i + 1) % seg, base + (r + 1) * seg + (i + 1) % seg, base + (r + 1) * seg + i) for r in range(len(LV) - 1) for i in range(seg) if LV[r][0] != LV[r + 1][0] or LV[r][4] == LV[r + 1][4]]
        t += [(base, base + i + 1, base + i) for i in range(1, seg - 1)]   # underside
        shoe_v.append(foot), shoe_w.append(ww), shoe_t.extend(t), shoe_k.append(np.repeat([l[4] for l in LV], seg))
    SV = np.concatenate(shoe_v, 1)
    M = Mesh(SV, np.concatenate(shoe_w), np.array(shoe_t))
    M.x["kind"] = np.concatenate(shoe_k).astype(float)
    vol = np.einsum("ij,ij->i", SV[0][M.T[:, 0]], np.cross(SV[0][M.T[:, 1]], SV[0][M.T[:, 2]])).sum()
    if vol < 0:
        M.T = M.T[:, ::-1]
    M.N = normals(M.V, M.T)
    pieces["shoes"] = M

    for k, M in pieces.items():
        if M.N is None or k in ("shirt", "shorts", "sleeves", "trousers", "socks"):
            M.N = normals(M.V, M.T)

    # ---- how open each vertex is to its surroundings, on the dressed canonical body
    world = [(V[0, :body], tris(F[(F < body).all(1)]))] + [(pieces[k].V[0], pieces[k].T) for k in ("shirt", "shorts", "shoes")]
    off, vs, ts = 0, [], []
    for v, t in world:
        vs.append(v), ts.append(t + off)
        off += len(v)
    tree = bvh(np.concatenate(vs), np.concatenate(ts))
    plain = bvh(V[0, :body], tris(F[(F < body).all(1)]))
    counts = dict(skin=4100, shirt=700, shorts=800, sleeves=760, trousers=460, socks=9999, hair=330, eyes=90, shoes=9999)
    for k, M in pieces.items():
        if k == "skin":
            q = M.V[0]
            hw = sum(M.W[:, R[f"{b}_{s}"]] for s in SIDES for b in ("hand", "finA", "finB", "thumb"))
            face = (q[:, 1] > neck[1] + .1) & (q[:, 2] > neck[2] + .12)
            keep = 1 + 9 * face + 2.2 * hw
        else:
            keep = None
        n0 = M.V.shape[1]
        M = decimate(M, counts[k], keep)
        t_ = plain if k in ("sleeves", "trousers", "hair") else tree
        ao = []
        for p, n in zip(M.V[0], M.N[0]):
            d = rays + n * 1.02
            d /= np.linalg.norm(d, axis=1, keepdims=True)
            ao.append(np.mean([t_.ray_cast((p + n * .012).tolist(), q.tolist(), 1.1)[0] is None for q in d]))
        M.x["ao"] = np.array(ao)
        pieces[k] = M
        print("PIECE", k, n0, "->", M.V.shape[1], "verts", len(M.T), "tris")

    # the skin's triangles in the order head, hands, arms and chest, legs, so that covered parts can be left out
    M = pieces["skin"]
    hw = sum(M.W[:, R[f"{b}_{s}"]] for s in SIDES for b in ("hand", "finA", "finB", "thumb"))
    c = M.V[0][M.T].mean(1)
    zone = np.where(c[:, 1] < hip, 3, np.where(hw[M.T].mean(1) > .35, 1, np.where((c[:, 1] > neck[1] + .0) & (np.abs(c[:, 0]) < .4), 0, 2)))
    M.T = M.T[np.argsort(zone, kind="stable")]
    zones = np.bincount(zone, minlength=4) * 3

    # a second, coarser set of triangles on some of the same vertices, for people who are small on the screen
    small = dict(skin=1300, shirt=230, shorts=260, sleeves=330, trousers=200, socks=90, hair=110, eyes=30, shoes=260)
    for k, M in pieces.items():
        q = M.V[0]
        m = Mesh(M.V, M.W, M.T, M.N, id=np.arange(len(q)).astype(float), zone=np.zeros(len(q)))
        m = decimate(m, small[k], 1 + 3. * ((q[:, 1] > neck[1] + .1) & (q[:, 2] > neck[2] + .12)) + 1.5 * hw if k == "skin" else None)
        t = m.x["id"].round().astype(int)[m.T]
        if k == "skin":
            c = q[t].mean(1)
            z = np.where(c[:, 1] < hip, 3, np.where(hw[t].mean(1) > .35, 1, np.where((c[:, 1] > neck[1]) & (np.abs(c[:, 0]) < .4), 0, 2)))
            t = t[np.argsort(z, kind="stable")]
            zones2 = np.bincount(z, minlength=4) * 3
        M.T2 = t
        print("SMALL", k, len(m.V[0]), "verts", len(t), "tris")

    lm = dict(waist=waist, hem=hem, sock=sock, hip=hip, knee=knee, sh=[float(c) for c in sh], neck=[float(c) for c in neck], eyes=[V[0, e].mean(0).tolist() for e in eyes])
    lips = V[0, groups["lips"]]
    lm["lips"] = [lips.min(0).tolist(), lips.max(0).tolist()]
    seats = crowd(folder)
    write(out_path, pieces, J, V, lm, [zones.tolist(), zones2.tolist()], seats)
    if debug:
        np.savez_compressed(debug, **{f"{k}_{a}": getattr(M, a) for k, M in {**pieces, **seats[0]}.items() for a in "VWTN"}, **{f"{k}_ao": M.x["ao"] for k, M in pieces.items()}, lips=groups["lips"], P=P, F=F)


def write(path, pieces, J, V, lm, zones, seats):
    head = {"rig": RIG, "bodies": [b[0] for b in BODIES], "joints": rest_joints(V, J), "marks": lm, "zones": zones, "fans": rest_joints(seats[2], seats[1]), "fanMarks": seats[3], "parts": {}}
    blob = bytearray()
    USED = dict(skin=(0, 1, 2, 3), hair=(0, 1, 2, 3), eyes=(0, 1, 2, 3), shirt=(0, 1, 2), shorts=(0, 1, 2), socks=(0, 1, 2), shoes=(0, 1, 2, 3), sleeves=(0, 3), trousers=(0, 3))
    lo, span = -3., 10.

    def put(a):
        while len(blob) % 4:
            blob.append(0)
        at = len(blob)
        blob.extend(a.tobytes())
        return at
    for k, M in {**pieces, **seats[0]}.items():
        n = M.V.shape[1]
        i4 = np.argsort(-M.W, 1)[:, :4]
        w4 = np.take_along_axis(M.W, i4, 1)
        w4 = np.where(w4 < .02, 0, w4)
        w4 /= w4.sum(1, keepdims=True)
        q = np.round(w4 * 255).astype(int)
        q[:, 0] += 255 - q.sum(1)
        extra = M.x.get("edge", M.x.get("kind", np.zeros(n)))
        used = USED.get(k, (0, 1))
        part = {"n": n, "t": len(M.T) * 3, "bodies": list(used), "pos": [], "idx": put(M.T.astype("<u2").ravel()), "bone": put(i4.astype("u1")), "wt": put(q.astype("u1")),
                "nrm": put(np.round(np.clip(M.N[0], -1, 1) * 127).astype("i1"))}
        byte = lambda a: put(np.round(np.clip(a, 0, 255)).astype("u1"))
        if "ao" in M.x:
            part.update(ao=byte(M.x["ao"] * 255), extra=byte(extra * (200 if k == "hair" else 1)), t2=len(M.T2) * 3, idx2=put(M.T2.astype("<u2").ravel()))
        else:                                          # the crowd: along the arm x 80, head x 255, hair 128 + x 200, resting height x 38
            part["crowd"] = put(np.round(np.clip(np.stack([M.x["along"] * 80, M.x["head"] * 255, 128 + M.x["hair"] * 200, M.x["rest"] * 38], 1), 0, 255)).astype("u1"))
        prev = None
        for b in used:                              # later bodies as differences from the first: they pack better
            c = np.round((M.V[b] - lo) / span * 65535).astype(int)
            part["pos"].append(put((c if prev is None else (c - prev) % 65536).astype("<u2").T))
            prev = c if prev is None else prev
        head["parts"][k] = part
    h = json.dumps(head, separators=(",", ":")).encode()
    raw = b"HUP1" + struct.pack("<I", len(h)) + h
    raw += b" " * (-len(raw) % 4) + bytes(blob)
    with open(path, "wb") as fh:
        fh.write(gzip.compress(raw, 9, mtime=0))
    print("WROTE", path, len(raw), "->", os.path.getsize(path))


if __name__ == "__main__":
    a = sys.argv[sys.argv.index("--") + 1:]
    opt = {a[i]: a[i + 1] for i in range(1, len(a) - 1, 2)}
    import tempfile
    folder = opt.get("--raw") or tempfile.mkdtemp()
    os.makedirs(folder, exist_ok=True)
    missing = [b for b in BODIES + FANS if not os.path.exists(f"{folder}/{b[0]}.npz")]
    if missing:
        raw_bodies(folder, missing)
    bake(folder, a[0], opt.get("--debug"))
