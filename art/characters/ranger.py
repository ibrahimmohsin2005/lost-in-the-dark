"""PPO-large: a ranger in layered leather and a hooded capelet, longbow and quiver."""
import math
from mathutils import Vector as V
from lib import rig, motion, fabric, parts
from lib.geom import Surface, Cord, Frame, loft, dome, row, spline, smooth
from lib.skirt import Skirt
from knight import torch

ACCENT = (0xFF, 0xB0, 0x2E)
TAU = math.tau
Z = V((0, 0, 1))


fabric.register(
    coat=fabric.wool((58, 66, 42), ACCENT, ('v0', 'u0', 'u1'), 0.030),
    mantle=fabric.wool((50, 62, 38), ACCENT, ('v0',), 0.040),
    hoodcloth=fabric.wool((50, 62, 38)),
    tunic=fabric.wool((72, 62, 44)),
    hose=fabric.wool((60, 52, 42)),
    scarf=fabric.wool((52, 40, 30)),
    jerkin=fabric.leather((66, 43, 27), tooled=0.15, shine=0.6),
    boot=fabric.leather((52, 36, 24), stitched=False, shine=0.48),
    glove=fabric.leather((62, 40, 25), stitched=False),
    strap=fabric.leather((44, 29, 19), shine=0.45),
    quiver=fabric.leather((84, 50, 28), tooled=0.6, shine=0.45),
    fletch=fabric.trim(ACCENT, 0.9),
    trim=fabric.trim(ACCENT),
    yew=fabric.leather((98, 66, 36), stitched=False, shine=0.38),
    cord=fabric.hair((190, 172, 130)),
    skin=fabric.skin((150, 104, 80), shade=(1.757, 1.79)),
    eye=fabric.skin((190, 180, 168)),
    iris=fabric.skin((40, 28, 20)),
)

COAT = Skirt('coat', [(0.56, (0.255, 0.190, 0.215)), (0.80, (0.205, 0.140, 0.160)), (1.05, (0.142, 0.102, 0.104))], 8, 3, open_front=24)
FLAPS = Skirt('flap', [(0.82, (0.222, 0.160, 0.170)), (0.95, (0.182, 0.128, 0.134)), (1.08, (0.147, 0.108, 0.108))], 8, 2, open_front=13)

# hands in the chest's frame
TORCH = V((-0.37, -0.24, 1.23))
BOW = V((0.385, -0.17, 1.10))
BOW_AXIS = V((0.13, -0.04, 1.0)).normalized()


def arms(p, clip, t, carry):
    chest = rig.matrices(p)['chest']
    swing, low, look = carry['swing'], carry['low'], carry['look']
    torch_at = TORCH + V((0.0, 0.035 * swing, 0.012 * carry['bob'] - 0.10 * low))
    bow_at = BOW + V((0.0, -0.085 * swing, 0.008 * carry['bob'] - 0.05 * low))
    rig.reach(p, 'R', chest @ torch_at, (-1, 0.7, -0.5), (-0.05, -0.08, 1))
    rig.reach(p, 'L', chest @ bow_at, (1, 0.8, -0.2), BOW_AXIS + V((0, -0.12 * low + 0.05 * swing, 0)))


def finish(p, clip, t):
    cycles = {'idle': 1, 'walk': 2, 'stuck': 2}[clip]
    sway = {'idle': 1.2, 'walk': 5.0, 'stuck': 0.8}[clip]
    COAT.collide(p, 0.030, sway, t * cycles)
    FLAPS.collide(p, 0.052, sway * 0.5, t * cycles)


gait = motion.Gait(arms, finish, drop=0.012, lean=3.0, stride=(-0.31, 0.28), lift=0.15, walk_drop=0.052, bob=0.032,
                   walk_lean=9.0, feet=((-0.075, 0.0), (0.085, 0.0)), turn=16.0, spread=4.0, twist=6.0)
CLIPS = gait.clips()


def quiver(out):
    a, b = V((0.105, 0.200, 1.07)), V((-0.175, 0.248, 1.625))
    fr = Frame(a, b, side=(1, 0, 0.45), front=(0, 1, 0))
    W = 'chest'
    r = lambda t: 0.052 + 0.020 * t
    out.append(Surface(loft(fr, lambda t: (r(t), r(t), r(t), 0.0)), 18, 8, 'quiver', W, parts.around(fr), closed=True,
                       rim=('v0', 'v1'), rim_r=0.008, rim_mat='strap', density=1.3))
    for t in (0.06, 0.55, 0.90):
        out.append(Surface(loft(fr, lambda s, t=t: (*(3 * (r(t) + 0.006,)), 0.0), t=(t, t + 0.05)), 18, 1, 'trim' if t == 0.90 else 'strap',
                           W, parts.around(fr), closed=True, rim=('v0', 'v1'), rim_r=0.0035, rim_mat='strap'))
    # the ranger's mark, stitched on the quiver: an arrowhead over two chevrons
    def on(t, x):
        return fr.centre(t) + (fr.f * math.cos(x) + fr.s * math.sin(x)) * (r(t) + 0.004)
    for t, lift in ((0.63, 0.085), (0.34, 0.075), (0.23, 0.075)):
        out.append(Cord([on(t, -0.75), on(t + lift, 0.0), on(t, 0.75)], 0.0068, 'fletch', W, 5))
    out.append(Cord([on(0.55, 0.0), on(0.72, 0.0)], 0.0068, 'fletch', W, 5))
    d = (b - a).normalized()
    out.append(Surface(dome(b - d * 0.012, d, (0, 1, 0), (0.066, 0.066, 0.004), (0, 90)), 14, 2, 'void', W,
                       lambda p: b - d * 0.1, closed=True, lip=0, bake=False))
    side = d.orthogonal().normalized()
    other = d.cross(side)
    for k, (i, j, up) in enumerate(((0, 0, 0.215), (0.6, 0.3, 0.19), (-0.55, 0.45, 0.20), (0.2, -0.65, 0.175),
                                    (-0.4, -0.45, 0.225), (0.65, -0.35, 0.165), (-0.05, 0.7, 0.16))):
        foot = b + (side * i + other * j) * 0.052
        dirn = (d + (side * i + other * j) * 0.20).normalized()
        tip = foot + dirn * up
        out.append(Cord([foot - d * 0.05, tip], 0.0055, 'yew', W, 5))
        out.append(Cord([tip - dirn * 0.005, tip + dirn * 0.016], 0.008, 'strap', W, 5, taper=True))
        n0 = dirn.orthogonal().normalized()
        for m in range(3):
            n = n0 * math.cos(TAU * m / 3 + k) + dirn.cross(n0) * math.sin(TAU * m / 3 + k)

            def vane(u, v, tip=tip, dirn=dirn, n=n):
                w = 0.028 * math.sin(math.pi * min(0.95, v * 0.82 + 0.10)) ** 0.7
                return tip - dirn * (0.125 * (1 - v) + 0.004) + n * (0.004 + u * w)
            out.append(Surface(vane, 1, 4, 'fletch', W, lambda p, n=n: p - n.orthogonal(), lip=0, bake=False, wear_edges=False, tag='cape'))


def bow(out, pose):
    M = rig.matrices(pose)['hand.L']
    inv = M.inverted()
    grip = M @ (rig.head('hand.L') + V((-0.006, 0, -0.07)))
    up = (M.to_3x3() @ V((0, -1, 0))).normalized()
    bend = V((1.0, 0.25, 0))
    bend = (bend - up * bend.dot(up)).normalized()

    def limb(s):
        """s in -1..1 from the lower nock to the upper."""
        length = 0.93 if s > 0 else 0.86
        recurve = 0.060 * smooth(0.78, 1.0, abs(s))
        return grip + up * (s * length) + bend * (0.175 * abs(s) ** 1.9 - recurve)
    pts = [inv @ limb(i / 12) for i in range(-12, 13)]
    out.append(Cord(pts, lambda t: 0.0095 + 0.0185 * math.sin(math.pi * t) ** 0.8, 'yew', 'hand.L', 8, steps=36))
    out.append(Cord([inv @ limb(-0.085 + 0.17 * i / 4) for i in range(5)], 0.0305, 'strap', 'hand.L', 8, taper=True))
    for s in (-1, 1):
        for k in (0.10, 0.62):
            out.append(Cord([inv @ limb(s * (k - 0.012)), inv @ limb(s * (k + 0.012))], 0.030 - 0.017 * k, 'trim', 'hand.L', 8))
        out.append(Cord([inv @ limb(s * 0.95), inv @ limb(s * 1.02)], 0.0135, 'brass', 'hand.L', 6, taper=True))
    out.append(Cord([inv @ limb(-0.99), inv @ limb(0.99)], 0.0042, 'cord', 'hand.L', 4))


def head(out):
    parts.face(out, chin=1.648)
    # scarf drawn up over mouth and nose
    def scarf(u, v):
        a = math.radians(-125 + 250 * u)
        top = 1.712 + 0.014 * math.exp(-(a / 0.25) ** 2) + 0.008 * math.sin(a * 2) ** 2
        z = 1.575 + (top - 1.575) * v
        w = spline([(1.575, 0.096), (1.63, 0.082), (1.69, 0.087), (1.74, 0.088)])(z)
        dep = spline([(1.575, 0.098), (1.63, 0.100), (1.69, 0.106), (1.74, 0.102)])(z)
        d = (0.026 * math.exp(-(a / 0.18) ** 2) * math.exp(-((z - 1.708) / 0.025) ** 2)
             + 0.0045 * math.sin(z * 190 + math.sin(a * 3) * 2) * (1 - v))
        return V((math.sin(a) * (w + d), 0.004 - math.cos(a) * (dep + d), z))
    out.append(Surface(scarf, 22, 9, 'scarf', parts.zblend([(1.58, 'neck'), (1.67, 'head')]), lambda p: V((0, 0, p.z)),
                       rim=('v1',), rim_r=0.0045, rim_mat='scarf', density=1.3))
    parts.hood(out, 'hoodcloth', [(0.0, -0.128, 0.110, 1.865, 1.575), (0.18, -0.084, 0.140, 1.937, 1.565), (0.45, -0.005, 0.152, 1.945, 1.560),
                                  (0.72, 0.085, 0.135, 1.915, 1.575), (0.90, 0.138, 0.085, 1.855, 1.610), (1.0, 0.150, 0.030, 1.790, 1.690)],
               tip=(0.20, 1.720), weights=parts.zblend([(1.58, 'neck'), (1.68, 'head')]))


def build():
    out = []
    pose = gait.idle(0.0)
    W = parts.TORSO_W
    parts.legs(out, 'hose')
    parts.boots(out, top=0.45)
    parts.torso(out, 'tunic', grow=0.0)
    # jerkin: leather over the tunic, laced open at the throat
    fr, pr = parts.ring(parts.BODY, 1.06, 1.50, grow=0.012)
    neckline = lambda a, v: -v ** 4 * 0.22 * math.exp(-(a / 0.42) ** 2) - v ** 3 * 0.14 * smooth(0.9, 1.6, abs(a)) * (1 - smooth(2.3, 2.9, abs(a)))
    out.append(Surface(loft(fr, pr, edge=neckline), 34, 12, 'jerkin', W, parts.around(fr), closed=True, rim=('v0', 'v1'), rim_r=0.006,
                       rim_mat='strap', density=1.3,
                       detail=lambda u, v: -0.004 * (math.exp(-((u - 0.5) / 0.004) ** 2) + math.exp(-((u - 0.34) / 0.004) ** 2)
                                                    + math.exp(-((u - 0.66) / 0.004) ** 2))))
    for i, z in enumerate((1.30, 1.355, 1.41)):
        for s in (1, -1):
            out.append(Cord([parts.body_point(z, -s * 0.12, 0.020), parts.body_point(z + 0.035, s * 0.12, 0.020)], 0.0042, 'cord', W, 4))
    parts.band(out, 1.045, 1.105, 'strap', 'hips', 0.024, rivets=row(12, 0.5, 0.006, 0.04, 0.9))
    parts.buckle(out, 1.076, 0.0, 0.030)
    parts.strap(out, [(1.50, -0.75), (1.34, -0.25), (1.20, 0.35), (1.09, 0.95)], 0.052, 'strap', lift=0.020,
                rivets=[(0.5, v, 0.0055) for v in (0.2, 0.4, 0.6, 0.8)])
    parts.strap(out, [(1.50, 3.9), (1.34, 3.3), (1.20, 2.6), (1.09, 2.2)], 0.052, 'strap', lift=0.020)
    parts.pouch(out, 1.020, 0.85, 0.050, 'jerkin', 1.05)
    parts.pouch(out, 1.025, -2.3, 0.050, 'strap', 0.9)
    # hunting knife on the right hip
    k0 = parts.body_point(1.06, -1.15, 0.075)
    out.append(Cord([k0 + V((0, 0, 0.02)), k0 + V((-0.02, 0.03, -0.24))], lambda t: 0.022 - 0.012 * t, 'strap', 'hips', 7))
    out.append(Cord([k0 + V((0, 0, 0.02)), k0 + V((0.01, -0.018, 0.13))], 0.014, 'yew', 'hips', 7))
    out.append(Cord([k0 + V((0.01, -0.018, 0.13)), k0 + V((0.012, -0.021, 0.152))], 0.019, 'brass', 'hips', 7, taper=True))

    out.append(COAT.surface('coat', nu=46, nv=16, folds=0.014))
    hem = lambda a: 0.05 * abs(math.sin(a * 5))
    out.append(FLAPS.surface('jerkin', nu=40, nv=7, folds=0.003, hem=hem, rim_r=0.0048, rim_mat='strap'))

    parts.sleeves(out, 'tunic', upper=(0.064, 0.050), fore=(0.050, 0.036), bracer='jerkin')
    # one leather spaulder on the bow shoulder
    c = V((0.215, 0.002, 1.47))
    for i, (r, t0, t1) in enumerate(((1.0, 0, 62), (1.06, 45, 92))):
        out.append(Surface(dome(c + V((0.012 * i, 0, -0.012 * i)), (0.66, 0, 0.75), (0, -1, 0), (0.092 * r, 0.112 * r, 0.064 * r), (t0, t1)),
                           20, 4, 'jerkin', lambda p: {'upperarm.L': 0.6, 'shoulder.L': 0.4}, lambda p: c, closed=True,
                           rim=('v0',), rim_r=0.0055, rim_mat='strap', density=1.3, wear_edges=False,
                           rivets=[(u, 0.14, 0.006) for u in (0.1, 0.3, 0.5, 0.7, 0.9)]))
    parts.hands(out)

    # capelet: ends in a point down the back, short over the chest
    back_point = lambda a: 0.20 * (0.5 + 0.5 * math.cos(a)) + 0.075 * (1 - math.cos(a)) / 2 * (1 - math.exp(-((abs(math.atan2(math.sin(a), math.cos(a))) - math.pi) / 0.55) ** 2))
    parts.mantle(out, 'mantle', 1.61, [(1.215, (0.262, 0.190, 0.212)), (1.34, (0.268, 0.172, 0.196)), (1.44, (0.270, 0.150, 0.170)),
                                       (1.52, (0.218, 0.118, 0.134)), (1.57, (0.130, 0.095, 0.108)), (1.61, (0.092, 0.084, 0.095))],
                 parts.shoulders_w, folds=0.011, hem=back_point)
    c = V((0, -0.126, 1.530))
    out.append(Cord([c + V((math.sin(TAU * k / 12) * 0.026, -0.004, math.cos(TAU * k / 12) * 0.026)) for k in range(13)], 0.0065, 'brass', 'chest', 6))
    out.append(Cord([c + V((-0.038, -0.012, 0.012)), c + V((0.038, -0.012, -0.012))], 0.0045, 'brass', 'chest', 5, taper=True))
    head(out)
    quiver(out)
    bow(out, pose)
    flame, bone = torch(out, pose)
    return out, flame, bone, pose
