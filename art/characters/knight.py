"""ARiADNE: a knight in late-medieval plate. Original model, built from curves."""
import math
from mathutils import Vector as V, Quaternion
from lib import rig, anim, paint
from lib.geom import Surface, Cord, Frame, loft, dome, row, spline, smooth, superness
from lib.parts import zblend, axis, around, ring

ACCENT = (0x35, 0xD6, 0xFF)
TAU = math.tau
Z = V((0, 0, 1))


TORSO_W = zblend([(1.02, 'hips'), (1.14, 'spine'), (1.20, 'spine'), (1.30, 'chest'), (1.54, 'chest'), (1.62, 'neck')])


TORSO = [(0.95, (0.160, 0.118, 0.116)), (1.08, (0.156, 0.116, 0.108)), (1.18, (0.160, 0.132, 0.110)),
         (1.30, (0.194, 0.166, 0.124)), (1.40, (0.212, 0.164, 0.138)), (1.49, (0.200, 0.132, 0.124)),
         (1.56, (0.138, 0.092, 0.098))]


def torso(out):
    fr, pr = ring(TORSO, 0.98, 1.55, grow=-0.014)
    out.append(Surface(loft(fr, pr), 20, 12, 'mail', TORSO_W, around(fr), lip=0))

    # breastplate: globose, keeled, fluted in a fan from the waist
    fr, pr = ring(TORSO, 1.175, 1.515, grow=0.004)

    def armhole(a, v):
        return -v ** 3 * 0.30 * smooth(math.radians(42), math.radians(100), abs(a)) - v ** 4 * 0.05 * (1 - smooth(0, 0.5, abs(a)))

    def keel(a, t):
        return 0.010 * math.exp(-(a / 0.16) ** 2) * math.sin(math.pi * min(1, t * 1.05))

    def flutes(u, v):
        a = math.radians(-102 + 204 * u)
        phi = math.atan2(math.sin(a) * 0.18, 0.09 + v * 0.30)
        fade = smooth(0.06, 0.24, v) * (1 - smooth(0.68, 0.84, v)) * (1 - smooth(0.85, 1.25, abs(phi)))
        flute = (abs(math.sin(phi * 11.0)) ** 0.5 - 0.6) * 0.0095 * fade
        band = 0.0035 * (math.exp(-((v - 0.90) / 0.018) ** 2) + math.exp(-((v - 0.055) / 0.014) ** 2))
        return flute + band
    out.append(Surface(loft(fr, pr, th=(-102, 102), disp=keel, edge=armhole), 30, 16, 'steel', TORSO_W, around(fr),
                       detail=flutes, rim=('v0', 'v1', 'u0', 'u1'), rim_r=0.006, density=1.6,
                       rivets=[(0.04, 0.12, 0.007), (0.96, 0.12, 0.007), (0.05, 0.55, 0.007), (0.95, 0.55, 0.007),
                               (0.2, 0.93, 0.006), (0.8, 0.93, 0.006)]))
    fr, pr = ring(TORSO, 1.175, 1.53, grow=0.0)

    def back_edge(a, v):
        return -v ** 3 * 0.26 * smooth(math.radians(42), math.radians(100), abs(a - math.pi))
    spine_groove = lambda u, v: -0.004 * math.exp(-((u - 0.5) / 0.02) ** 2) + 0.003 * math.exp(-((v - 0.9) / 0.02) ** 2)
    out.append(Surface(loft(fr, pr, th=(80, 280), edge=back_edge), 18, 10, 'steel', TORSO_W, around(fr),
                       detail=spine_groove, rim=('v1',)))

    # waist lames, each lapping the one below
    for i, (z0, z1, g) in enumerate(((1.142, 1.192, 0.010), (1.098, 1.152, 0.016), (1.052, 1.108, 0.022))):
        fr, pr = ring(TORSO, z0, z1, grow=g, flare=0.010)
        out.append(Surface(loft(fr, pr), 32, 2, 'steel', zblend([(1.04, 'hips'), (1.18, 'spine')]), around(fr), closed=True,
                           detail=lambda u, v: 0.0025 * math.exp(-((v - 0.18) / 0.07) ** 2), rim=('v0',), rim_r=0.0038,
                           rivets=row(6, 0.55, 0.0045, 0.06, 0.94)[::1] if i == 1 else ()))

    fr, pr = ring(TORSO, 1.108, 1.148, grow=0.028)
    out.append(Surface(loft(fr, pr), 32, 1, 'leather', 'hips', around(fr), closed=True, rim=('v0', 'v1'), rim_r=0.004,
                       rivets=row(14, 0.5, 0.006, 0.0, 0.93)))
    bx, by = 0.055, -0.158
    out.append(Cord([(bx - 0.028, by, 1.106), (bx + 0.028, by - 0.004, 1.106), (bx + 0.028, by - 0.004, 1.152),
                     (bx - 0.028, by, 1.152), (bx - 0.028, by, 1.106)], 0.006, 'brass', 'hips', 5))


def skirt(out):
    mail = ring([(0.73, (0.205, 0.150, 0.140)), (0.90, (0.185, 0.130, 0.128)), (1.08, (0.155, 0.115, 0.108))], 0.835, 1.08)

    def w(p):
        k = 0.7 * (1 - smooth(0.80, 1.0, p.z))
        side = smooth(-0.07, 0.07, p.x)
        return {'hips': 1 - k, 'thigh.L': k * side, 'thigh.R': k * (1 - side)}
    wavy = lambda a, t: 0.003 * math.sin(a * 9) * (1 - t)
    out.append(Surface(loft(*mail, disp=wavy), 40, 7, 'mail', w, around(mail[0]), closed=True, rim=('v0',), rim_r=0.004))

    for tag, s in (('L', 1), ('R', -1)):
        th = (10, 76) if s > 0 else (-76, -10)
        for i, (z0, z1, g) in enumerate(((0.985, 1.075, 0.030), (0.905, 1.005, 0.040), (0.795, 0.925, 0.050))):
            fr, pr = ring(TORSO, z0, z1, grow=g, flare=0.008)
            point = (lambda a, v, s=s: (1 - v) * 0.55 * ((a - s * math.radians(43)) / 0.6) ** 2) if i == 2 else None
            ridge = lambda a, t, s=s: 0.007 * math.exp(-((a - s * math.radians(43)) / 0.10) ** 2)
            out.append(Surface(loft(fr, pr, th=th, disp=ridge, edge=point), 10, 3, 'steel', f'tasset.{tag}', around(fr),
                               detail=lambda u, v: 0.0028 * math.exp(-((v - 0.16) / 0.05) ** 2),
                               rim=('v0', 'u0', 'u1'), rim_mat='brass' if i == 2 else 'steel', density=1.2,
                               rivets=[(0.1, 0.72, 0.0055), (0.9, 0.72, 0.0055)]))
    for z0, z1, g in ((0.99, 1.07, 0.024), (0.915, 1.01, 0.034)):
        fr, pr = ring(TORSO, z0, z1, grow=g, flare=0.010)
        out.append(Surface(loft(fr, pr, th=(122, 238)), 14, 2, 'steel', 'hips', around(fr), rim=('v0',)))


def legs(out):
    for tag, s in (('L', 1), ('R', -1)):
        hip, knee, ankle = rig.head(f'thigh.{tag}'), rig.head(f'shin.{tag}'), rig.head(f'foot.{tag}')
        thigh = Frame(hip, knee, side=(s, 0, 0))
        shin = Frame(knee, ankle, side=(s, 0, 0))
        T, S, F = f'thigh.{tag}', f'shin.{tag}', f'foot.{tag}'

        def kw(p, T=T, S=S):
            k = smooth(0.565, 0.465, p.z)
            return {T: 1 - k, S: k}
        pr = spline([(0, (0.096, 0.098, 0.098)), (0.5, (0.082, 0.084, 0.084)), (1, (0.060, 0.062, 0.060))])
        out.append(Surface(loft(thigh, lambda t, pr=pr: (*pr(t), 0.0)), 10, 6, 'leather', T, around(thigh), closed=True, lip=0))
        pr = spline([(0.2, (0.108, 0.112, 0.07)), (0.6, (0.092, 0.096, 0.06)), (0.9, (0.074, 0.078, 0.052))])
        out.append(Surface(loft(thigh, lambda t, pr=pr: (*pr(t), 0.0), th=(-95, 118), t=(0.2, 0.86),
                                disp=lambda a, t: 0.008 * math.exp(-((a - 0.15) / 0.13) ** 2)),
                           16, 6, 'steel', T, around(thigh), rim=('v0', 'v1', 'u0', 'u1'), density=1.2,
                           detail=lambda u, v: 0.0025 * (math.exp(-((u - 0.12) / 0.015) ** 2) + math.exp(-((u - 0.88) / 0.015) ** 2)),
                           rivets=[(0.07, 0.15, 0.006), (0.93, 0.15, 0.006), (0.07, 0.8, 0.006)]))
        # knee: two lames, cop and fan wing
        for t0, t1, g in ((0.83, 0.93, 0.066), (1.0, 1.0, 0.0)):
            if g:
                out.append(Surface(loft(thigh, lambda t, g=g: (g + 0.012, g + 0.026, g, 0.018), th=(-112, 112), t=(0.735, 0.815)),
                                   12, 3, 'steel', kw, around(thigh), rim=('v0',), rim_r=0.0038))
        out.append(Surface(loft(shin, lambda t: (0.080 + 0.01 * (0.14 - t), 0.102, 0.064, 0.016), th=(-112, 112), t=(0.185, 0.265)),
                           12, 2, 'steel', kw, around(shin), rim=('v0',), rim_r=0.0038))
        c = knee + V((0, -0.030, 0.0))
        out.append(Surface(dome(c, (0, -1, 0), (0, 0, 1), (0.078, 0.074, 0.086), (0, 90), disp=lambda a, p: 0.012 * math.exp(-(math.sin(a) * math.sin(p) / 0.16) ** 2)),
                           18, 6, 'steel', S, lambda p, c=c: c, closed=True, rim=('v0',), density=1.4, wear_edges=False))
        w = knee + V((s * 0.063, -0.005, 0.0))
        out.append(Surface(dome(w, (s, -0.15, 0), (0, 0, 1), (0.064, 0.076, 0.022), (0, 90),
                                disp=lambda a, p: 0.006 * math.cos(a * 9) * math.sin(p)),
                           20, 4, 'steel', S, lambda p, w=w: w - V((s * 0.02, 0, 0)), closed=True, rim=('v0',), rim_mat='brass',
                           rivets=[]))
        # greave
        pr = spline([(0.10, (0.070, 0.074, 0.074)), (0.32, (0.078, 0.076, 0.098)), (0.62, (0.062, 0.064, 0.074)),
                     (0.88, (0.047, 0.052, 0.052)), (1.02, (0.056, 0.064, 0.060))])
        out.append(Surface(loft(shin, lambda t, pr=pr: (*pr(t), 0.0), t=(0.12, 1.0),
                                disp=lambda a, t: 0.007 * math.exp(-(a / 0.16) ** 2)),
                           20, 10, 'steel', S, around(shin), closed=True, rim=('v0', 'v1'), density=1.1,
                           detail=lambda u, v: -0.003 * (math.exp(-((u - 0.25) / 0.008) ** 2) + math.exp(-((u - 0.75) / 0.008) ** 2)),
                           rivets=[(0.77, 0.2, 0.005), (0.77, 0.5, 0.005), (0.77, 0.8, 0.005)]))
        # sabaton: pointed, lamed
        x = s * 0.117
        foot = Frame((x, 0.085, 0.050), (x + s * 0.004, -0.215, 0.022), side=(s, 0, 0), front=(0, 0, 1))
        pr = spline([(0, (0.030, 0.030, 0.030)), (0.10, (0.050, 0.058, 0.048)), (0.34, (0.054, 0.070, 0.046)),
                     (0.60, (0.056, 0.040, 0.036)), (0.80, (0.040, 0.028, 0.026)), (1.0, (0.004, 0.005, 0.005))])

        def fw(p, F=F, tag=tag):
            k = smooth(-0.075, -0.125, p.y)
            return {F: 1 - k, f'toe.{tag}': k}

        def lames(u, v):
            return sum(-0.0045 * math.exp(-((v - q) / 0.009) ** 2) + 0.0025 * math.exp(-((v - q - 0.025) / 0.014) ** 2)
                       for q in (0.34, 0.45, 0.55, 0.65, 0.76))
        out.append(Surface(loft(foot, lambda t, pr=pr: (*pr(t), 0.0), disp=lambda a, t: lames(0, t) * 0.6), 14, 22, 'steel', fw,
                           around(foot), closed=True, detail=lames, density=1.2))
        out.append(Cord([(x - 0.045, 0.05, 0.012), (x - 0.056, -0.03, 0.012), (x - 0.050, -0.11, 0.012), (x, -0.212, 0.016),
                         (x + 0.050, -0.11, 0.012), (x + 0.056, -0.03, 0.012), (x + 0.045, 0.05, 0.012), (x, 0.085, 0.014),
                         (x - 0.045, 0.05, 0.012)], 0.011, 'leather', fw, 5, steps=28))


def arms(out, pose):
    mats = rig.matrices(pose)
    for tag, s in (('L', 1), ('R', -1)):
        sh, el, wr = rig.head(f'upperarm.{tag}'), rig.head(f'forearm.{tag}'), rig.head(f'hand.{tag}')
        upper, fore = Frame(sh, el, side=(s, 0, 0)), Frame(el, wr, side=(s, 0, 0))
        U, L, H, SH = f'upperarm.{tag}', f'forearm.{tag}', f'hand.{tag}', f'shoulder.{tag}'

        def ew(p, U=U, L=L):
            k = smooth(1.245, 1.155, p.z)
            return {U: 1 - k, L: k}
        out.append(Surface(loft(upper, lambda t: (0.058 - 0.012 * t, 0.058 - 0.012 * t, 0.058 - 0.012 * t, 0), t=(-0.05, 1.0)),
                           12, 9, 'mail', ew, around(upper), closed=True, lip=0))
        out.append(Surface(loft(fore, lambda t: (0.047 - 0.014 * t, 0.047 - 0.014 * t, 0.047 - 0.014 * t, 0)),
                           10, 8, 'mail', ew, around(fore), closed=True, lip=0))
        out.append(Surface(loft(upper, lambda t: (0.064 - 0.012 * t, 0.064 - 0.012 * t, 0.064 - 0.012 * t, 0), t=(0.36, 0.84),
                                disp=lambda a, t: 0.004 * math.exp(-((a - 1.3) / 0.2) ** 2)),
                           18, 4, 'steel', U, around(upper), closed=True, rim=('v0', 'v1'), rim_r=0.0045,
                           detail=lambda u, v: 0.002 * math.exp(-((v - 0.8) / 0.04) ** 2)))
        # couter
        c = el + V((s * 0.004, 0.016, 0))
        out.append(Surface(dome(c, (s * 0.55, 0.84, 0), (0, 0, 1), (0.054, 0.064, 0.056), (0, 92),
                                disp=lambda a, p: 0.010 * math.exp(-(math.cos(a) * math.sin(p) / 0.16) ** 2)),
                           16, 5, 'steel', L, lambda p, c=c: c, closed=True, rim=('v0',), wear_edges=False, density=1.3))
        w = el + V((s * 0.052, -0.004, 0))
        out.append(Surface(dome(w, (s, -0.1, 0), (0, -1, 0), (0.058, 0.066, 0.019), (0, 90),
                                disp=lambda a, p: 0.007 * math.cos(a * 8) * math.sin(p)),
                           20, 4, 'steel', L, lambda p, w=w: w - V((s * 0.02, 0, 0)), closed=True, rim=('v0',), rim_mat='brass'))
        # vambrace and flared cuff
        out.append(Surface(loft(fore, lambda t: (0.056 - 0.02 * t, 0.056 - 0.02 * t, 0.056 - 0.02 * t, 0), t=(0.16, 0.72)),
                           16, 5, 'steel', L, around(fore), closed=True, rim=('v0',), rim_r=0.0045,
                           detail=lambda u, v: -0.0025 * math.exp(-((u - 0.5) / 0.012) ** 2), rivets=[(0.4, 0.5, 0.005)]))
        cuff = spline([(0.62, 0.064), (0.80, 0.050), (1.0, 0.037)])
        out.append(Surface(loft(fore, lambda t: (cuff(t), cuff(t), cuff(t), 0), t=(0.62, 1.0),
                                edge=lambda a, v: -(1 - v) * 0.06 * max(0, math.cos(a - 1.4)),
                                disp=lambda a, t: 0.0025 * abs(math.cos(a * 6))),
                           24, 4, 'steel', zblend([(0.93, H), (1.0, L)]), around(fore), closed=True, rim=('v0',), rim_mat='brass',
                           rim_r=0.0045, density=1.3))
        hand(out, tag, s, wr, mats[H])

        # pauldron: cap, three lames, gardbrace disc at the armpit
        big = 1.08 if s > 0 else 1.0
        c = V((s * 0.214, 0.002, 1.478))
        pw = lambda p, U=U, SH=SH: {U: 0.55, SH: 0.45}
        up = V((s * 0.62, 0, 0.79))
        out.append(Surface(dome(c, up, (0, -1, 0), (0.098 * big, 0.128 * big, 0.090 * big), (0, 80),
                                disp=lambda a, p: 0.005 * math.exp(-((p - 1.02) / 0.07) ** 2)),
                           26, 7, 'steel', pw, lambda p, c=c: c, closed=True, rim=('v0',), rim_mat='brass', rim_r=0.007,
                           density=1.5, wear_edges=False,
                           detail=lambda u, v: (abs(math.sin(u * TAU * 11)) ** 0.6 - 0.6) * 0.004 * smooth(0.25, 0.45, v) * (1 - smooth(0.7, 0.9, v)) * (1.0),
                           rivets=[(u, 0.1, 0.0065) for u in (0.04, 0.16, 0.34, 0.46, 0.6, 0.9)]))
        lam = Frame(sh, el, side=(0, -s, 0), front=(s, 0, 0))
        for i, (t0, t1, r) in enumerate(((0.06, 0.23, 0.096), (0.18, 0.34, 0.086), (0.29, 0.46, 0.077))):
            out.append(Surface(loft(lam, lambda t, r=r: (r * big * 1.16, r * big, r * big, 0.0), th=(-128, 128), t=(t0, t1),
                                    edge=lambda a, v: (1 - v) * 0.045 * math.cos(a)),
                               18, 2, 'steel', {0: (lambda p, U=U, SH=SH: {U: 0.85, SH: 0.15}), 1: U, 2: U}[i], around(lam),
                               rim=('v1',) if False else ('v0',), rim_mat='brass' if i == 2 else 'steel',
                               detail=lambda u, v: 0.0025 * math.exp(-((v - 0.2) / 0.08) ** 2),
                               rivets=[(0.08, 0.6, 0.0055), (0.92, 0.6, 0.0055)]))
        b = V((s * 0.178, -0.152, 1.392))
        out.append(Surface(dome(b, (s * 0.25, -1, 0), (0, 0, 1), (0.036, 0.036, 0.018), (0, 90),
                                disp=lambda a, p: 0.004 * math.cos(a * 10) * math.sin(p)),
                           20, 3, 'steel', 'chest', lambda p, b=b: b + V((0, 0.03, 0)), closed=True, rim=('v0',), rim_mat='brass'))
        out.append(Surface(dome(b + V((s * 0.006, -0.022, 0)), (s * 0.25, -1, 0), (0, 0, 1), (0.012, 0.012, 0.012), (0, 90)),
                           8, 2, 'brass', 'chest', lambda p, b=b: b, closed=True, lip=0, bake=False))
    # haute-piece guarding the neck on the shield side
    for s, tag in ((1, 'L'), (-1, 'R')):
        def guard(u, v, s=s):
            y = -0.085 + 0.175 * u
            h = 0.052 * math.sin(math.pi * u) ** 0.5 + 0.004
            return V((s * (0.172 + 0.012 * v - 0.02 * abs(u - 0.5) ** 2), y * 0.85, 1.540 + h * v * (0.85 if s > 0 else 0.6)))
        out.append(Surface(guard, 10, 2, 'steel', f'shoulder.{tag}', lambda p, s=s: V((0, p.y, p.z)), rim=('v1', 'u0', 'u1'), rim_mat='brass'))


def hand(out, tag, s, wrist, posed):
    """A gauntlet closed around an axis that is upright once the arm is posed."""
    H = f'hand.{tag}'
    g = (posed.to_3x3().inverted() @ Z).normalized()
    down = V((0, 0, -1))
    down = (down - g * down.dot(g)).normalized()
    outw = V((s, 0, 0))
    outw = (outw - g * outw.dot(g) - down * outw.dot(down)).normalized()
    grip = wrist + down * 0.070 - outw * 0.006
    fr = Frame(wrist, wrist + down * 0.085, side=outw, front=g)
    mid = lambda t: (0.020, 0.046, 0.044, 0.0)

    def back(t):
        k = math.sin(math.pi * min(1, max(0.08, t * 0.85 + 0.1))) ** 0.3
        return 0.022 * k, 0.047 * k, 0.045 * k, 0.0
    shifted = Frame(wrist + outw * 0.016, wrist + down * 0.088 + outw * 0.022, side=outw, front=g)
    out.append(Surface(loft(shifted, back), 14, 5, 'steel', H, around(shifted), closed=True,
                       detail=lambda u, v: 0.003 * math.exp(-((v - 0.88) / 0.05) ** 2) - 0.002 * math.exp(-((v - 0.45) / 0.03) ** 2),
                       rim=('v1',), rim_r=0.004, rim_mat='brass'))
    knuckle = wrist + down * 0.050 + outw * 0.031
    out.append(Cord([knuckle + g * x + outw * (0.006 - 4 * x * x) for x in (0.048, 0.024, 0.0, -0.024, -0.048)], 0.0125, 'steel', H, 6))
    for k in range(4):
        d = g * ((1.5 - k) * 0.0215)
        r = 0.0112 - 0.0006 * k
        pts = [wrist + down * 0.052 + outw * 0.030 + d]
        for deg in (0, 45, 90, 135, 180, 225):
            a = math.radians(deg)
            pts.append(grip + d + outw * math.cos(a) * 0.034 + down * math.sin(a) * 0.032)
        out.append(Cord(pts, lambda t, r=r: r * (1.02 - 0.24 * t + 0.05 * max(0, math.cos(t * TAU * 3)) ** 6), 'steel', H, 5, steps=10))
    pts = [wrist + down * 0.02 + g * 0.038, grip + g * 0.050 + outw * 0.01, grip + g * 0.044 - outw * 0.024 + down * 0.012,
           grip + g * 0.022 - outw * 0.034 + down * 0.006]
    out.append(Cord(pts, lambda t: 0.0125 - 0.004 * t + 0.0015 * max(0, math.cos(t * TAU * 2)) ** 4, 'steel', H, 5, steps=7))


def helmet(out):
    H = 'head'
    fr = axis(1.56, 1.90)
    # dark hollow behind the sight
    out.append(Surface(dome((0, 0.004, 1.735), Z, (0, -1, 0), (0.100, 0.118, 0.118), (0, 130)), 12, 6, 'void', H,
                       lambda p: V((0, 0, 1.735)), closed=True, lip=0, bake=False))
    c = V((0, 0.006, 1.766))
    comb = lambda a, p: 0.012 * math.exp(-(math.sin(a) * math.sin(p) / 0.10) ** 2) + 0.020 * math.exp(-(p / 0.55) ** 2)
    out.append(Surface(dome(c, Z, (0, -1, 0), (0.112, 0.132, 0.128), (0, 85), disp=comb), 36, 9, 'steel', H, lambda p: c,
                       closed=True, density=1.8, wear_edges=False,
                       detail=lambda u, v: 0.003 * math.exp(-((v - 0.09) / 0.025) ** 2) - 0.002 * math.exp(-((v - 0.17) / 0.012) ** 2)))
    keel = [V((0, 0.006 - 0.135 * math.cos(math.radians(d)), 1.762 + 0.134 * math.sin(math.radians(d)))) for d in range(22, 164, 8)]
    out.append(Cord(keel, lambda t: 0.004 + 0.004 * math.sin(math.pi * t), 'brass', H, 6, taper=True))

    def band(z0, z1, keys, th, disp=None, mat='steel', nu=24, nv=3, **kw):
        f = spline(keys)
        frame = axis(z0, z1, 0.006)

        def profile(t):
            return (*f(z0 + (z1 - z0) * t), 0.0)
        s = Surface(loft(frame, profile, th=th, disp=disp, edge=kw.pop('edge', None)), nu, nv, mat, H, around(frame), **kw)
        out.append(s)
        return s
    # brow reinforce over the sight
    band(1.765, 1.796, [(1.765, (0.119, 0.146, 0.135)), (1.79, (0.114, 0.135, 0.132))], (-112, 112),
         rim=('v0', 'v1'), rim_r=0.0042, rim_mat='brass', rivets=row(2, 0.5, 0.006, 0.02, 0.98) + [(0.5, 0.5, 0.006)])
    # cheeks and nape
    band(1.638, 1.766, [(1.638, (0.086, 0.09, 0.098)), (1.69, (0.108, 0.10, 0.124)), (1.766, (0.112, 0.13, 0.132))],
         (68, 292), nv=5, rim=('v0',))
    # pointed visor
    snout = spline([(1.660, 0.012), (1.690, 0.058), (1.718, 0.092), (1.741, 0.022)])
    vis = band(1.668, 1.735, [(1.668, (0.108, 0.128, 0.11)), (1.70, (0.119, 0.134, 0.12)), (1.735, (0.118, 0.139, 0.12))], (-104, 104),
               disp=lambda a, t: snout(1.668 + 0.073 * t) * math.exp(-(abs(a) / 0.52) ** 1.5), nu=40, nv=8,
               rim=('v0', 'v1', 'u0', 'u1'), rim_r=0.0045, density=2.0,
               detail=lambda u, v: 0.0025 * math.exp(-((v - 0.86) / 0.04) ** 2))
    # keel down the visor and over the throat: makes the face read head-on
    out.append(Cord([vis.at(0.5, v) + vis.normal(0.5, v) * 0.002 for v in (0.02, 0.2, 0.4, 0.55, 0.7, 0.85, 0.98)], 0.0045, 'brass', H, 5))
    # breaths: two rows of punched holes down each cheek of the snout, and a sight bridge
    for side in (1, -1):
        for v, count in ((0.34, 4), (0.56, 3)):
            for k in range(count):
                u = 0.5 + side * (0.062 + 0.052 * k)
                p, n = vis.at(u, v), vis.normal(u, v)
                t = Z - n * n.z
                t.normalize()
                out.append(Cord([p + n * 0.0008 - t * 0.008, p + n * 0.0014, p + n * 0.0008 + t * 0.008], 0.0028, 'void', H, 4, taper=True))
    out.append(Cord([V((0, -0.138, 1.732)), V((0, -0.141, 1.766))], 0.0045, 'steel', H, 5))
    # bevor
    band(1.598, 1.674, [(1.598, (0.108, 0.122, 0.106)), (1.625, (0.092, 0.110, 0.096)), (1.674, (0.106, 0.126, 0.11))], (-124, 124),
         disp=lambda a, t: 0.030 * math.exp(-abs(a) / 0.36) * smooth(0.0, 0.7, t), edge=lambda a, v: -(1 - v) * 0.022 * math.exp(-(a / 0.6) ** 2), nu=28, nv=4, rim=('v0',),
         detail=lambda u, v: 0.002 * math.exp(-((v - 0.2) / 0.05) ** 2))
    for side in (1, -1):
        c2 = V((side * 0.117, -0.004, 1.752))
        out.append(Surface(dome(c2, (side, 0, 0), Z, (0.026, 0.026, 0.012), (0, 90), disp=lambda a, p: 0.004 * abs(math.cos(a * 4)) * math.sin(p)),
                           16, 3, 'brass', H, lambda p, c2=c2: c2 - V((side * 0.02, 0, 0)), closed=True, lip=0))
    # gorget lames
    for i, (z0, z1, lo, hi) in enumerate((
            (1.548, 1.625, (0.122, 0.110, 0.106), (0.074, 0.082, 0.080)),
            (1.497, 1.562, (0.172, 0.142, 0.126), (0.112, 0.104, 0.102)))):
        frame = axis(z0, z1, 0.004)
        prof = lambda t, lo=lo, hi=hi: (*(a + (b - a) * t for a, b in zip(lo, hi)), 0.0)
        dip = lambda a, v: -(1 - v) * 0.035 * math.exp(-(a / 0.5) ** 2)
        keel = lambda a, t: 0.012 * math.exp(-(a / 0.22) ** 2)
        out.append(Surface(loft(frame, prof, disp=keel, edge=dip), 28, 2, 'steel', 'chest' if i == 1 else 'neck', around(frame), closed=True, rim=('v0',),
                           rim_r=0.004))
    plume(out)


def down_paint(c):
    """The soft body of the plume: dense dyed down, darker underneath."""
    import numpy as np
    from lib.paint import mix, noise, rgb, step
    teal = np.array(ACCENT, np.float32) / 255
    fibre = noise(c.p, (330, 90, 330), 41)
    col = np.tile(teal * 0.62, (c.n, 1)) * (0.55 + 0.8 * fibre)[:, None] * (0.75 + 0.5 * c.mid)[:, None]
    col = mix(col, teal * 0.25, step(0.55, 0.85, c.cav + 0.25 * (noise(c.p, 45, 42) - 0.5) + 0.3))
    return col, np.full(c.n, 0.82, np.float32), np.zeros(c.n, np.float32), 0.0022 * fibre


paint.register('down', down_paint, (38, 150, 184), )


def plume(out):
    """A crest of ostrich feathers: the knight's outline from the game camera."""
    base = V((0, 0.045, 1.893))
    out.append(Cord([base + V((0, 0.0, -0.022)), base + V((0, 0.010, 0.030))], 0.020, 'brass', 'head', 8))
    out.append(Cord([base + V((0, 0.006, 0.010)), base + V((0, 0.009, 0.022))], 0.025, 'brass', 'head', 8))
    # (sideways, height, reach back, height of the curled tip, width)
    spec = [(0.000, 0.205, 0.270, 0.045, 0.062), (0.052, 0.170, 0.300, 0.000, 0.058), (-0.052, 0.170, 0.300, 0.000, 0.058),
            (0.000, 0.150, 0.355, -0.085, 0.060), (0.092, 0.108, 0.255, -0.085, 0.050), (-0.092, 0.108, 0.255, -0.085, 0.050),
            (0.040, 0.095, 0.350, -0.130, 0.050), (-0.040, 0.095, 0.350, -0.130, 0.050), (0.000, 0.215, 0.165, 0.130, 0.052),
            (0.062, 0.165, 0.170, 0.075, 0.046), (-0.062, 0.165, 0.170, 0.075, 0.046)]

    def path(side, lift, back, end):
        return spline([(0, (0.0, 0.0, 0.02)), (0.3, (side * 0.55, back * 0.20, lift * 0.88)), (0.65, (side, back * 0.70, lift)),
                       (0.88, (side * 1.20, back * 0.98, (lift + end) * 0.52)), (1.0, (side * 1.28, back * 0.93, end))])
    for i, (side, lift, back, end, wide) in enumerate(spec):
        curve = path(side, lift, back, end)

        def feather(u, v, curve=curve, i=i, wide=wide):
            p = base + V(curve(v))
            d = (V(curve(min(1, v + 0.02))) - V(curve(max(0, v - 0.02)))).normalized()
            a = d.cross(Z)
            a = a.normalized() if a.length > 1e-3 else V((1, 0, 0))
            a = (a + a.cross(d) * (0.45 * math.sin(i * 2.3))).normalized()
            n = a.cross(d).normalized()
            if n.z < 0:
                n = -n
            q = u * 2 - 1
            # broad, soft and ragged: the barbs end at different lengths
            tooth = (round(v * 9) + i + (q > 0)) % 2 if abs(q) > 0.9 else 0     # barbs: a torn, fine edge
            ragged = 1 + abs(q) * (0.14 * math.sin(v * 41 + i * 1.7 + q) + (0.42 * tooth - 0.20 if abs(q) > 0.9 else 0))
            width = wide * math.sin(math.pi * min(0.985, v * 0.86 + 0.09)) ** 0.55 * ragged
            return p + a * q * width + n * (0.022 * math.sin(math.pi * min(1, v * 1.05)) * (1 - q * q) - 0.020 * q * q) - d * (abs(q) * 0.020 + 0.040 * tooth * math.sin(math.pi * min(1, v)))
        out.append(Surface(feather, 4, 9, 'plume', 'head', lambda p: p - Z, lip=0, bake=False, wear_edges=False, density=0.8, tag='cape'))
    # soft body under the vanes, so the crest has depth from every side
    for side, lift, back, end in ((0.0, 0.165, 0.265, 0.000), (0.045, 0.115, 0.250, -0.070), (-0.045, 0.115, 0.250, -0.070)):
        curve = path(side, lift, back, end)

        def body(u, v, curve=curve, side=side):
            p = base + V(curve(v * 0.93))
            d = (V(curve(min(1, v * 0.93 + 0.02))) - V(curve(max(0, v * 0.93 - 0.02)))).normalized()
            s = d.orthogonal().normalized() if abs(d.x) > 0.9 else (V((1, 0, 0)) - d * d.x).normalized()
            t = d.cross(s)
            ang = TAU * u
            r = 0.005 + 0.030 * math.sin(math.pi * min(1, v * 0.88 + 0.07)) ** 0.8
            r *= 1 + 0.28 * math.sin(ang * 5 + v * 23 + side * 40) * math.sin(math.pi * v)
            return p + (s * math.cos(ang) + t * math.sin(ang)) * r
        out.append(Surface(body, 8, 8, 'down', 'head', lambda p, curve=curve: base + V(curve(0.5)) + (V((0, 0, -1)) * 0.001),
                           closed=True, lip=0, wear_edges=False, density=0.8, tag='cape', bake=False))


def tabard(out):
    w = zblend([(0.66, 'tabard2'), (0.86, 'tabard1'), (1.04, 'tabard1'), (1.12, 'hips')])

    def cloth(u, v):
        q = u * 2 - 1
        half = 0.088 + 0.028 * (1 - v)
        z = 0.535 + 0.585 * v - 0.055 * (1 - v) ** 3 * abs(q)
        front = spline([(0.4, 0.170), (0.80, 0.196), (0.95, 0.192), (1.08, 0.165), (1.15, 0.152)])(z)
        fold = math.sin(q * 6.6 + 0.6) * 0.016 * (1 - v) ** 0.7 + math.sin(q * 13 + 2) * 0.004
        return V((q * half, -front + fold + 0.035 * q * q, z))
    out.append(Surface(cloth, 14, 16, 'tabard', w, lambda p: V((p.x, p.y + 0.1, p.z)), lip=0.004, density=1.4, wear_edges=True, tag='tabard'))


def sword(out):
    top, tip = V((0.205, 0.035, 1.085)), V((0.300, 0.250, 0.375))
    fr = Frame(top, tip, side=(0, -1, 0.5), front=(1, 0, 0))
    out.append(Surface(loft(fr, lambda t: (0.030 - 0.012 * t, 0.011, 0.011, 0.0), e=0.7), 10, 6, 'leather', 'hips', around(fr), closed=True, lip=0))
    d = (top - tip).normalized()
    for t in (0.02, 0.34, 0.93):
        out.append(Surface(loft(fr, lambda s, t=t: (0.035 - 0.012 * t, 0.016, 0.016, 0.0), t=(t, t + 0.06), e=0.7), 10, 1, 'brass', 'hips',
                           around(fr), closed=True, lip=0))
    side = V((0, -1, 0.42)).normalized()
    side = (side - d * side.dot(d)).normalized()
    g = top + d * 0.02
    out.append(Cord([g - side * 0.092 - d * 0.022, g - side * 0.045, g, g + side * 0.045, g + side * 0.092 - d * 0.022], 0.0095, 'brass', 'hips', 7, steps=12))
    out.append(Cord([g, g + d * 0.125], lambda t: 0.0165, 'leather', 'hips', 8))
    for k in range(5):
        out.append(Cord([g + d * (0.015 + 0.023 * k) - side * 0.0175, g + d * (0.027 + 0.023 * k) + side * 0.0175], 0.0035, 'leather', 'hips', 4))
    p = g + d * 0.148
    out.append(Surface(dome(p, d, side, (0.027, 0.027, 0.027), (0, 180)), 12, 6, 'brass', 'hips', lambda q, p=p: p, closed=True, lip=0, wear_edges=False))


def shield(out, pose):
    mats = rig.matrices(pose)
    M = mats['forearm.L']
    inv = M.inverted()
    el, wr = M @ rig.head('forearm.L'), M @ rig.head('hand.L')
    face = V((0.50, -0.86, 0.06)).normalized()
    across = Z.cross(face).normalized()       # toward the figure's left
    upward = face.cross(across).normalized()
    fist = M @ (rig.head('hand.L') + V((0, 0, -0.07)))  # the shield hangs in front of the fist
    centre = fist + face * 0.078 + across * 0.045 + V((0, 0, -0.035))

    def outline(u, v):
        q = u * 2 - 1
        hw = 0.180 if v > 0.60 else 0.180 * max(0.0, 1 - ((0.60 - v) / 0.60) ** 2) ** 0.62
        y = -0.335 + 0.575 * v + 0.012 * (q * q) * smooth(0.6, 1, v)
        return q * hw, y

    def at(u, v, depth):
        x, y = outline(u, v)
        bulge = 0.072 * (1 - (x / 0.180) ** 2) - 0.045 + 0.012 * (1 - (2 * v - 1) ** 2)
        return centre + across * x + upward * y + face * (bulge + depth)
    front = lambda u, v: inv @ at(u, v, 0.0)
    rear = lambda u, v: inv @ at(u, v, -0.016)
    deep = lambda p: inv @ (M @ p - face * 0.3)
    near = lambda p: inv @ (M @ p + face * 0.3)
    out.append(Surface(front, 18, 18, 'shield', 'forearm.L', deep, rim=('v1', 'u0', 'u1'), rim_r=0.0105, rim_mat='steel',
                       lip=0, density=2.0, tag='shield',
                       rivets=[(u, 0.955, 0.008) for u in (0.06, 0.28, 0.5, 0.72, 0.94)]
                       + [(u, v, 0.008) for u in (0.045, 0.955) for v in (0.45, 0.62, 0.79)] + [(0.08, 0.27, 0.008), (0.92, 0.27, 0.008)]))
    out.append(Surface(rear, 10, 10, 'wood', 'forearm.L', near, lip=0, bake=False))
    b = at(0.5, 0.60, 0.004)
    out.append(Surface(lambda u, v: inv @ dome(b, face, upward, (0.052, 0.052, 0.036), (0, 90))(u, v), 16, 4, 'steel', 'forearm.L',
                       lambda p: inv @ (b - face * 0.02), closed=True, rim=('v0',), rim_mat='brass', rim_r=0.006, wear_edges=False))
    for y in (-0.05, 0.08):
        out.append(Cord([inv @ (centre + across * (-0.02 + x) + upward * y - face * (0.02 + 0.075 * math.sin(math.pi * (x + 0.09) / 0.18)))
                         for x in (-0.09, -0.045, 0, 0.045, 0.09)], 0.012, 'leather', 'forearm.L', 5))


def torch(out, pose):
    """Held upright in the right hand. Returns where the game hangs its flame."""
    mats = rig.matrices(pose)
    M = mats['hand.R']
    inv = M.inverted()
    g = (M.to_3x3().inverted() @ Z).normalized()
    wrist = rig.head('hand.R')
    down = V((0, 0, -1))
    down = (down - g * down.dot(g)).normalized()
    outw = (V((-1, 0, 0)) - g * V((-1, 0, 0)).dot(g)).normalized()
    grip = M @ (wrist + down * 0.070 - outw * 0.006)
    lean = V((-0.04, -0.07, 1)).normalized()
    at = lambda h: grip + lean * h
    W = 'hand.R'
    out.append(Cord([inv @ at(h) for h in (-0.20, -0.05, 0.12, 0.30)], lambda t: 0.0155 + 0.004 * t, 'wood', W, 8, steps=8))
    fr = Frame(at(0.0), at(1.0), side=(1, 0, 0), front=(0, -1, 0))

    def lofted(h0, h1, radius, mat, nu, nv, **kw):
        fn = loft(fr, lambda t: (radius(t), radius(t), radius(t), 0.0), t=(h0, h1), disp=kw.pop('disp', None))
        out.append(Surface(lambda u, v: inv @ fn(u, v), nu, nv, mat, W, lambda p: inv @ fr.nearest(M @ p), closed=True, lip=0, **kw))
    lofted(-0.215, -0.19, lambda t: 0.022, 'iron', 10, 1, rim=('v0', 'v1'), rim_r=0.004)
    lofted(0.255, 0.30, lambda t: 0.024 + (t - 0.255) * 0.25, 'iron', 12, 1, rim=('v0', 'v1'), rim_r=0.0045)
    lofted(0.29, 0.40, lambda t: 0.028 + 0.020 * math.sin(math.pi * min(1, (t - 0.29) / 0.12)), 'wrap', 14, 7,
           disp=lambda a, t: 0.0045 * math.sin(a * 2 + t * 260), density=1.4)
    for k in range(5):
        a = TAU * k / 5
        ray = fr.s * math.sin(a) + fr.f * math.cos(a)
        out.append(Cord([inv @ (at(h) + ray * r) for h, r in ((0.27, 0.028), (0.32, 0.054), (0.37, 0.060), (0.42, 0.050), (0.455, 0.062))],
                        0.0045, 'iron', W, 4, steps=8))
    out.append(Cord([inv @ (at(0.40) + (fr.s * math.sin(TAU * k / 14) + fr.f * math.cos(TAU * k / 14)) * 0.056) for k in range(15)],
                    0.0045, 'iron', W, 4))
    return inv @ at(0.425), W


def clasps(out):
    for s in (1, -1):
        c = V((s * 0.135, 0.108, 1.532))
        out.append(Surface(dome(c, (0, 0.5, 0.86), (0, -1, 0), (0.026, 0.026, 0.012), (0, 90)), 14, 2, 'brass', 'chest',
                           lambda p, c=c: c, closed=True, lip=0, wear_edges=False))


# capsules (from, to, radius, bone) the cape falls against
COLLIDERS = [((0, 0.0, 1.00), (0, 0.0, 1.20), 0.165, 'hips'), ((0, 0.0, 1.24), (0, 0.0, 1.45), 0.165, 'chest'),
             ((-0.09, 0.0, 1.47), (0.09, 0.0, 1.47), 0.12, 'chest'), ((0, 0.01, 0.82), (0, 0.01, 1.02), 0.185, 'hips'),
             ((0, 0, 1.68), (0, 0, 1.80), 0.13, 'head')]
for _tag, _s in (('L', 1), ('R', -1)):
    COLLIDERS += [((_s * 0.10, 0, 0.93), (_s * 0.11, 0, 0.53), 0.095, f'thigh.{_tag}'),
                  ((_s * 0.11, 0.0, 0.50), (_s * 0.115, 0.012, 0.10), 0.082, f'shin.{_tag}'),
                  ((_s * 0.23, 0, 1.45), (_s * 0.265, 0, 1.22), 0.085, f'upperarm.{_tag}')]


def cape_shape(u, v):
    """Unsettled cloak, v=1 at the shoulders. The gathered top keeps its folds when draped."""
    q = u * 2 - 1
    d = 1 - v
    half = 0.262 + 0.268 * d ** 0.75
    gather = 0.8 * math.sin(q * 4.3 * math.pi + 0.5) + 0.45 * math.sin(q * 2.1 * math.pi + 2.0)
    y = 0.150 - 0.085 * q * q * (1 - d) + 0.23 * d ** 0.7 + gather * (0.026 + 0.075 * d ** 0.6)
    z = 1.552 - 0.035 * q * q - d * 1.43
    return V((q * half, y, z))


def build():
    """Everything but the cape. Returns (items, flame point, flame bone, base pose)."""
    out = []
    pose = anim.idle(0.0)
    torso(out)
    skirt(out)
    legs(out)
    arms(out, pose)
    helmet(out)
    tabard(out)
    sword(out)
    shield(out, pose)
    flame, bone = torch(out, pose)
    clasps(out)
    return out, flame, bone, pose
