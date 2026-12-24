"""Clothing and gear shared by the explorers who wear cloth and leather."""
import math
from mathutils import Vector as V
from . import rig
from .geom import Surface, Cord, Frame, loft, dome, row, spline, smooth, superness

TAU = math.tau
Z = V((0, 0, 1))


def zblend(stops):
    """Weights by height: [(z, bone), ...] rising."""
    def f(p):
        if p.z <= stops[0][0]:
            return {stops[0][1]: 1.0}
        for (z0, a), (z1, b) in zip(stops, stops[1:]):
            if p.z <= z1:
                t = smooth(z0, z1, p.z)
                return {a: 1.0} if a == b else {a: 1 - t, b: t}
        return {stops[-1][1]: 1.0}
    return f


def axis(z0, z1, y=0.0, x=0.0):
    return Frame((x, y, z0), (x, y, z1))


def around(fr):
    return lambda p: fr.nearest(p)


def ring(keys, z0, z1, *, y=0.0, grow=0.0, flare=0.0):
    """Vertical loft whose radii come from a height-keyed spline (w, front, back)."""
    f = spline(keys)
    fr = axis(z0, z1, y)

    def profile(t):
        z = z0 + (z1 - z0) * t
        w, bf, bb = f(z)
        g = grow + flare * (1 - t) ** 2
        return w + g, bf + g, bb + g, 0.0
    return fr, profile


# an unarmoured trunk: (half width, front, back) by height
BODY = [(0.90, (0.158, 0.108, 0.118)), (1.04, (0.138, 0.098, 0.100)), (1.14, (0.136, 0.100, 0.096)),
        (1.28, (0.166, 0.128, 0.108)), (1.40, (0.188, 0.130, 0.118)), (1.49, (0.182, 0.104, 0.110)),
        (1.55, (0.120, 0.078, 0.084)), (1.60, (0.062, 0.058, 0.062))]
TORSO_W = zblend([(1.02, 'hips'), (1.14, 'spine'), (1.20, 'spine'), (1.30, 'chest'), (1.54, 'chest'), (1.62, 'neck')])


def noise1(x):
    return math.sin(x * 12.9) * 0.5 + math.sin(x * 31.7 + 1.3) * 0.3 + math.sin(x * 5.1 + 4) * 0.2


def torso(out, mat, grow=0.0, z0=0.96, z1=1.595, creases=0.004, nu=28, nv=16, **kw):
    fr, pr = ring(BODY, z0, z1, grow=grow)

    def folds(u, v):
        a = u * TAU
        waist = math.exp(-((v - 0.26) / 0.13) ** 2)
        return creases * (waist * math.sin(v * 95 + math.sin(a * 3) * 2) * 0.8 + 0.5 * noise1(a * 0.8 + v * 2))
    out.append(Surface(loft(fr, pr), nu, nv, mat, TORSO_W, around(fr), closed=True, detail=folds, **kw))


def band(out, z0, z1, mat, bone, grow, keys=BODY, nu=30, rim=True, **kw):
    """A belt or sash all round the trunk."""
    fr, pr = ring(keys, z0, z1, grow=grow)
    out.append(Surface(loft(fr, pr), nu, 1, mat, bone, around(fr), closed=True,
                       rim=('v0', 'v1') if rim else (), rim_r=0.004, **kw))


def body_point(z, a, grow=0.0):
    """On the trunk at height z, angle a (0 = front, + toward the figure's left)."""
    w, bf, bb = spline(BODY)(z)
    c, s = math.cos(a), math.sin(a)
    return V((s * (w + grow), -c * ((bf if c > 0 else bb) + grow), z))


def strap(out, path, width, mat, weights=None, lift=0.006, steps=24, thick=0.004, rivets=()):
    """A flat leather strap over the trunk; `path` is [(z, angle), ...]."""
    f = spline([(i / (len(path) - 1), p) for i, p in enumerate(path)])

    def centre(t):
        z, a = f(t)
        return body_point(z, a, lift)

    def normal(p):
        n = V((p.x, p.y, 0))
        return n.normalized()

    def fn(u, v):
        p = centre(v)
        d = (centre(min(1, v + 0.01)) - centre(max(0, v - 0.01))).normalized()
        side = d.cross(normal(p)).normalized()
        q = u * 2 - 1
        return p + side * q * width / 2 + normal(p) * thick * (1 - q * q)
    out.append(Surface(fn, 3, steps, mat, weights or TORSO_W, lambda p: V((0, 0, p.z)), lip=thick,
                       rim=('u0', 'u1'), rim_r=0.0028, density=1.2, rivets=rivets))
    return centre


def buckle(out, z, a, grow, size=0.026, mat='brass', bone='hips'):
    c = body_point(z, a, grow)
    n = V((c.x, c.y, 0)).normalized()
    s = Z.cross(n).normalized()
    pts = [c + s * x * size + Z * y * size + n * 0.006 for x, y in ((-1, -0.8), (1, -0.8), (1, 0.8), (-1, 0.8), (-1, -0.8))]
    out.append(Cord(pts, 0.0055, mat, bone, 5))
    out.append(Cord([c - s * size + n * 0.008, c + s * size * 0.7 + n * 0.01], 0.0038, mat, bone, 4))


def box(out, centre, radii, mat, weights, e=0.45, front=(0, -1, 0), nu=14, nv=8, **kw):
    """A rounded box: pouches, tomes, quiver caps."""
    c = V(centre)
    f = V(front).normalized()
    s = Z.cross(f).normalized()

    def fn(u, v):
        a, p = u * TAU, (1 - v) * math.pi
        return (c + s * superness(math.sin(p), e) * superness(math.sin(a), e) * radii[0]
                + f * superness(math.sin(p), e) * superness(math.cos(a), e) * radii[1]
                + Z * superness(math.cos(p), e) * radii[2])
    out.append(Surface(fn, nu, nv, mat, weights, lambda p: c, closed=True, lip=0, **kw))


def pouch(out, z, a, grow, mat='leather', size=1.0, bone='hips'):
    c = body_point(z, a, grow + 0.028 * size)
    n = V((c.x, c.y, 0)).normalized()
    box(out, c, (0.045 * size, 0.030 * size, 0.052 * size), mat, bone, front=n)
    box(out, c + Z * 0.030 * size + n * 0.006, (0.049 * size, 0.034 * size, 0.024 * size), mat, bone, front=n, nv=5)
    out.append(Cord([c + n * 0.040 * size + Z * 0.02 * size, c + n * 0.042 * size - Z * 0.004], 0.006 * size, 'brass', bone, 5))


def limb_weights(upper, lower, z, soft=0.05):
    def f(p):
        k = smooth(z + soft, z - soft, p.z)
        return {upper: 1 - k, lower: k}
    return f


def legs(out, mat, thigh_r=(0.090, 0.064), shin_r=(0.062, 0.046), creases=0.005):
    """Hose or trousers, hip to ankle."""
    for tag, s in (('L', 1), ('R', -1)):
        hip, knee, ankle = rig.head(f'thigh.{tag}'), rig.head(f'shin.{tag}'), rig.head(f'foot.{tag}')
        T, S = f'thigh.{tag}', f'shin.{tag}'
        w = limb_weights(T, S, knee.z, 0.05)
        for a, b, r, t0 in ((hip, knee, thigh_r, -0.08), (knee, ankle, shin_r, -0.04)):
            fr = Frame(a, b, side=(s, 0, 0))
            out.append(Surface(loft(fr, lambda t, r=r: (*(3 * (r[0] + (r[1] - r[0]) * t,)), 0.0), t=(t0, 1.04)),
                               14, 10, mat, w, around(fr), closed=True, lip=0,
                               detail=lambda u, v: creases * noise1(u * 4 + v * 7) * math.exp(-((v - 0.85) / 0.3) ** 2)))


def boots(out, mat='boot', top=0.43, cuff=True, foot_scale=1.0):
    for tag, s in (('L', 1), ('R', -1)):
        knee, ankle = rig.head(f'shin.{tag}'), rig.head(f'foot.{tag}')
        shin = Frame(knee, ankle, side=(s, 0, 0))
        S, F = f'shin.{tag}', f'foot.{tag}'
        t0 = (knee.z - top) / (knee.z - ankle.z)
        sw = limb_weights(S, F, 0.11, 0.035)
        pr = spline([(0.1, (0.068, 0.070, 0.076)), (0.35, (0.068, 0.064, 0.086)), (0.65, (0.056, 0.056, 0.066)),
                     (0.88, (0.049, 0.054, 0.054)), (1.06, (0.052, 0.060, 0.056))])
        wrinkle = lambda u, v: 0.0045 * math.sin(v * 70 + math.sin(u * TAU * 2) * 1.5) * math.exp(-((v - 0.78) / 0.14) ** 2)
        out.append(Surface(loft(shin, lambda t, pr=pr: (*pr(t), 0.0), t=(t0, 1.04)), 18, 9, mat, sw, around(shin),
                           closed=True, rim=('v0',), rim_r=0.005, detail=wrinkle, density=1.1))
        if cuff:
            out.append(Surface(loft(shin, lambda t, t0=t0: (0.082 - 0.1 * (t - t0), 0.084 - 0.1 * (t - t0), 0.090 - 0.1 * (t - t0), 0.0),
                                    t=(t0 - 0.02, t0 + 0.13), edge=lambda a, v: v * 0.05 * max(0, math.cos(a)) ** 4),
                               18, 2, mat, S, around(shin), closed=True, rim=('v0', 'v1'), rim_r=0.0055))
        for t in (0.55, 0.86):  # straps round the boot
            out.append(Surface(loft(shin, lambda s_, pr=pr, t=t: (*(x + 0.006 for x in pr(t)), 0.0), t=(t, t + 0.05)),
                               18, 1, 'strap', sw, around(shin), closed=True, rim=('v0', 'v1'), rim_r=0.0032))
            out.append(Cord([shin.centre(t + 0.025) + shin.f * (pr(t)[1] + 0.012) + shin.s * d for d in (-0.014, 0.014)], 0.008, 'brass', sw, 5))
        x = s * 0.117
        foot = Frame((x, 0.078, 0.062), (x + s * 0.003, -0.175 * foot_scale, 0.036), side=(s, 0, 0), front=(0, 0, 1))
        fp = spline([(0, (0.028, 0.030, 0.040)), (0.12, (0.050, 0.060, 0.058)), (0.34, (0.053, 0.068, 0.056)),
                     (0.62, (0.056, 0.038, 0.034)), (0.86, (0.046, 0.026, 0.026)), (1.0, (0.008, 0.008, 0.010))])

        def fw(p, F=F, tag=tag):
            k = smooth(-0.075, -0.125, p.y)
            return {F: 1 - k, f'toe.{tag}': k}
        out.append(Surface(loft(foot, lambda t, fp=fp: (*fp(t), 0.0)), 14, 14, mat, fw, around(foot), closed=True,
                           detail=lambda u, v: -0.004 * math.exp(-((v - 0.5) / 0.012) ** 2), density=1.1))
        out.append(Cord([(x - 0.040, 0.06, 0.012), (x - 0.056, -0.03, 0.012), (x - 0.050, -0.11, 0.012), (x, -0.178 * foot_scale, 0.020),
                         (x + 0.050, -0.11, 0.012), (x + 0.056, -0.03, 0.012), (x + 0.040, 0.06, 0.012), (x, 0.084, 0.016),
                         (x - 0.040, 0.06, 0.012)], 0.012, 'strap', fw, 5, steps=24))


def sleeves(out, mat, upper=(0.064, 0.050), fore=(0.050, 0.034), flare=0.0, creases=0.006, bracer=None, shoulder=1.04):
    """Arms of the garment. `flare` widens the forearm into a hanging mouth."""
    for tag, s in (('L', 1), ('R', -1)):
        sh, el, wr = rig.head(f'upperarm.{tag}'), rig.head(f'forearm.{tag}'), rig.head(f'hand.{tag}')
        U, L = f'upperarm.{tag}', f'forearm.{tag}'
        ew = limb_weights(U, L, el.z, 0.05)
        up, lo = Frame(sh, el, side=(s, 0, 0)), Frame(el, wr, side=(s, 0, 0))
        wrinkle = lambda u, v: creases * noise1(u * 3 + v * 9) * math.exp(-((v - 0.9) / 0.35) ** 2)

        def uw(p, U=U, SH=f'shoulder.{tag}', el=el, ew=ew):
            k = smooth(1.43, 1.50, p.z) * 0.5
            return {U: 1 - k, SH: k} if p.z > el.z + 0.05 else ew(p)
        out.append(Surface(loft(up, lambda t: (*(3 * (upper[0] + (upper[1] - upper[0]) * t,)), 0.0), t=(-0.08, 1.04)),
                           14, 9, mat, uw, around(up), closed=True, lip=0, detail=wrinkle))
        r = upper[0] * shoulder
        out.append(Surface(dome(sh + V((-s * 0.012, 0, -0.008)), (s * 0.4, 0, 1), (0, -1, 0), (r, r, r), (0, 140)), 12, 6, mat,
                           lambda p, U=U, SH=f'shoulder.{tag}': {U: 0.6, SH: 0.4}, lambda p, sh=sh: sh, closed=True, lip=0))
        prof = lambda t: (*(3 * (fore[0] + (fore[1] - fore[0]) * t + flare * t ** 3,)), 0.0)
        out.append(Surface(loft(lo, prof, t=(-0.04, 0.98)), 14, 10, mat, ew, around(lo), closed=True,
                           rim=('v1',) if flare else (), rim_r=0.006, rim_mat='trim', detail=wrinkle))
        if bracer:
            br = lambda t: (*(3 * (fore[0] + (fore[1] - fore[0]) * t + 0.007,)), 0.0)
            out.append(Surface(loft(lo, br, t=(0.36, 0.97)), 16, 5, bracer, L, around(lo), closed=True,
                               rim=('v0', 'v1'), rim_r=0.0045, density=1.4,
                               detail=lambda u, v: -0.003 * math.exp(-((u - 0.5) / 0.014) ** 2)))
            for t in (0.5, 0.68, 0.86):
                out.append(Surface(loft(lo, lambda s_, t=t: (*(x + 0.004 for x in br(t)[:3]), 0.0), t=(t, t + 0.05)),
                                   14, 1, 'strap', L, around(lo), closed=True, lip=0))


def hand(out, tag, s, wrist, posed, mat='glove', fist=True):
    """A gloved fist closed around a rod that is where the posed hand holds it."""
    H = f'hand.{tag}'
    g = V((0, -1, 0))
    down = V((0, 0, -1))
    outw = V((s, 0, 0))
    grip = wrist + down * 0.070 - outw * 0.006

    def back(t):
        k = math.sin(math.pi * min(1, max(0.1, t * 0.8 + 0.12))) ** 0.35
        return 0.019 * k, 0.043 * k, 0.041 * k, 0.0
    palm = Frame(wrist + outw * 0.014, wrist + down * 0.084 + outw * 0.022, side=outw, front=g)
    out.append(Surface(loft(palm, back), 12, 5, mat, H, around(palm), closed=True, density=1.3))
    for k in range(4):
        d = g * ((1.5 - k) * 0.0205)
        pts = [wrist + down * 0.052 + outw * 0.026 + d]
        for deg in (0, 50, 100, 150, 205):
            a = math.radians(deg)
            pts.append(grip + d + outw * math.cos(a) * 0.028 + down * math.sin(a) * 0.028)
        out.append(Cord(pts, lambda t, k=k: (0.0118 - 0.0006 * k) * (1.04 - 0.22 * t), mat, H, 6, steps=9, taper=False))
    pts = [wrist + down * 0.020 + g * 0.032, grip + g * 0.046 + outw * 0.008, grip + g * 0.040 - outw * 0.020 + down * 0.010,
           grip + g * 0.018 - outw * 0.028 + down * 0.006]
    out.append(Cord(pts, lambda t: 0.0142 - 0.005 * t, mat, H, 6, steps=7))
    cuff = Frame(wrist - down * 0.045, wrist + down * 0.015, side=outw, front=g)
    out.append(Surface(loft(cuff, lambda t: (0.044 - 0.010 * t, 0.046 - 0.006 * t, 0.046 - 0.006 * t, 0)), 14, 2, mat, H,
                       around(cuff), closed=True, rim=('v0',), rim_r=0.0045, rim_mat='strap'))


def hands(out, mat='glove'):
    for tag, s in (('L', 1), ('R', -1)):
        hand(out, tag, s, rig.head(f'hand.{tag}'), None, mat)


def mantle(out, mat, z_top, keys, weights, folds=0.010, hem=None, open_front=0.0, nu=48, nv=10, rim_mat='trim', seed=0, **kw):
    """A shoulder cape hanging from the neck: keys = [(z, (w, front, back))] rising.
    `hem(a)` raises the lower edge (ragged or pointed)."""
    f = spline(keys)
    fr = axis(keys[0][0], z_top)
    z0 = keys[0][0]

    def fn(u, v):
        a = math.radians(open_front + (360 - 2 * open_front) * u)   # 0 = front, so u 0.5 is the back
        z = z0 + (z_top - z0) * v
        if hem:
            z += hem(a) * (1 - v) ** 2
        w, bf, bb = f(z)
        d = folds * (1 - v) ** 0.8 * (math.sin(a * 11 + seed) * 0.7 + math.sin(a * 5 + seed * 2) * 0.5)
        c, s = math.cos(a), math.sin(a)
        return V((superness(s, 0.9) * (w + d), -superness(c, 0.9) * ((bf if c > 0 else bb) + d), z))
    out.append(Surface(fn, nu, nv, mat, weights, around(fr), closed=open_front == 0, rim=('v0',) + (('u0', 'u1') if open_front else ()),
                       rim_r=0.0055, rim_mat=rim_mat, lip=0, density=1.3, **kw))


def shoulders_w(p):
    """Mantle weights: the chest, giving way to the upper arms over the shoulders."""
    side = 'L' if p.x > 0 else 'R'
    k = smooth(0.14, 0.27, abs(p.x)) * smooth(1.55, 1.42, p.z) * 0.6
    n = smooth(1.54, 1.62, p.z) * 0.5
    return {'chest': max(0.0, 1 - k - n), f'upperarm.{side}': k, 'neck': n}


def hood(out, mat, sections, weights='head', tip=None, folds=0.006, rim_mat='trim', lining=True, nu=30, nv=14, inner='void'):
    """sections = [(v, y, half width, top z, bottom z)] from the opening to the back.
    The last section may be nearly a point; `tip` = (y, z) draws it out."""
    f = spline([(r[0], tuple(r[1:])) for r in sections])

    def shell(u, v, k=1.0):
        a = math.radians(-178 + 356 * u)
        y, w, top, bottom = f(v)
        mid, half = (top + bottom) / 2, (top - bottom) / 2
        c, s = math.cos(a), math.sin(a)
        d = folds * math.sin(a * 6 + v * 5) * math.sin(math.pi * min(1, v * 1.1)) + folds * 0.6 * math.sin(v * 23 + a * 2)
        x = superness(s, 0.86) * (w + d) * k
        z = mid + superness(c, 0.9) * (half + d * 0.6) * k
        yy = y + (1 - v) ** 2 * 0.055 * (1 - c) / 2   # the brow of the hood juts out
        if tip:
            t = smooth(0.55, 1.0, v)
            yy = yy + (tip[0] - sections[-1][1]) * t * t
            z = z + (tip[1] - z) * t ** 3
        return V((x, yy, z))
    centre = lambda p: V((0, 0.0, 1.74))
    out.append(Surface(shell, nu, nv, mat, weights if callable(weights) else weights, centre, rim=('v0',), rim_r=0.0065,
                       rim_mat=rim_mat, lip=0, density=1.4, wear_edges=False))
    if lining:
        out.append(Surface(lambda u, v: shell(u, 0.06 + 0.94 * v, 0.93), 20, 8, inner, weights, centre, lip=0, bake=False))


def face(out, mat='skin', eyes=True, chin=1.645, nose=0.028, brow=0.008, brow_mat='iris', brow_lift=0.0):
    """A plain, shadowed face: brow, sockets, nose, cheeks. Sits inside a hood or under a hat."""
    cz = 1.735
    g = lambda x, m, w: math.exp(-((x - m) / w) ** 2)

    def fn(u, v):
        a = math.radians(-100 + 200 * u)
        z = chin + (1.868 - chin) * v
        w = spline([(1.62, 0.040), (1.66, 0.062), (1.70, 0.076), (1.75, 0.082), (1.80, 0.078), (1.84, 0.058), (1.87, 0.006)])(z)
        depth = spline([(1.62, 0.072), (1.66, 0.090), (1.72, 0.094), (1.77, 0.098), (1.80, 0.096), (1.84, 0.070), (1.87, 0.008)])(z)
        d = (nose * g(a, 0, 0.13) * smooth(1.685, 1.705, z) * (1 - smooth(1.71, 1.765, z))
             + brow * g(z, 1.766, 0.012) * g(a, 0, 0.75)
             - 0.012 * (g(a, 0.40, 0.17) + g(a, -0.40, 0.17)) * g(z, 1.747, 0.012)
             + 0.005 * (g(a, 0.72, 0.22) + g(a, -0.72, 0.22)) * g(z, 1.715, 0.016)
             - 0.005 * g(z, 1.672, 0.005) * g(a, 0, 0.35))
        return V((math.sin(a) * (w + d * 0.4), 0.004 - math.cos(a) * (depth + d), z))
    out.append(Surface(fn, 40, 30, mat, 'head', lambda p: V((0, 0, p.z)), lip=0, density=2.2, wear_edges=False, tag='cape'))
    if eyes:
        for s in (1, -1):
            c = V((s * 0.0355, -0.0775, 1.747))
            out.append(Surface(dome(c, (0, -1, 0), Z, (0.012, 0.0065, 0.008), (0, 90)), 10, 3, 'eye', 'head',
                               lambda p, c=c: c, closed=True, lip=0, bake=False, wear_edges=False))
            out.append(Surface(dome(c + V((-s * 0.001, -0.0072, -0.0005)), (0, -1, 0), Z, (0.0048, 0.0048, 0.0028), (0, 90)), 8, 2, 'iris', 'head',
                               lambda p, c=c: c, closed=True, lip=0, bake=False, wear_edges=False))
            out.append(Cord([(s * 0.018, -0.093 - brow_lift * 0.6, 1.752 + brow_lift), (s * 0.036, -0.095 - brow_lift * 0.6, 1.7565 + brow_lift),
                  (s * 0.054, -0.083 - brow_lift * 0.6, 1.751 + brow_lift)], 0.0030, brow_mat, 'head', 5, steps=6, taper=True))
