"""Ours: a hooded rogue. Low, narrow, pointed hood, ragged short cloak, dagger and lantern."""
import math
from mathutils import Vector as V, Quaternion
from lib import rig, motion, fabric, parts
from lib.geom import Surface, Cord, Frame, loft, dome, row, spline, smooth
from lib.skirt import Skirt

ACCENT = (0xA6, 0xF2, 0x4B)
TAU = math.tau
Z = V((0, 0, 1))


def device(c):
    """The rogue's mark on the cloak: three slashes."""
    import numpy as np
    x = (c.loc[:, 0] - 0.5) * c.wh[:, 0]
    y = (c.loc[:, 1] - 0.56) * c.wh[:, 1]
    out = 0
    for k, (shift, length) in enumerate(((-0.062, 0.095), (0.0, 0.125), (0.062, 0.095))):
        along = y * 0.90 + (x - shift) * 0.43
        across = (x - shift) * 0.90 - y * 0.43
        half = 0.0155 * np.clip(1 - (along / length) ** 2, 0, 1)
        out = np.maximum(out, np.clip((half - np.abs(across)) / 0.004, 0, 1))
    return out


fabric.register(
    cloak=fabric.wool((58, 60, 64), ACCENT, ('v0',), 0.030, device),
    hoodcloth=fabric.wool((54, 56, 62)),
    mantle=fabric.wool((58, 60, 64), ACCENT, ('v0',), 0.022),
    tunic=fabric.wool((42, 42, 46)),
    hose=fabric.wool((36, 36, 36)),
    scarf=fabric.wool((28, 32, 28)),
    wraps=fabric.wool((66, 60, 48)),
    jerkin=fabric.leather((46, 36, 28), tooled=0.2, shine=0.55),
    boot=fabric.leather((42, 32, 24), stitched=False, shine=0.55),
    glove=fabric.leather((40, 30, 22), stitched=False),
    strap=fabric.leather((46, 32, 22), shine=0.5),
    trim=fabric.trim(ACCENT, 0.66),
    skin=fabric.skin((150, 108, 86), shade=(1.752, 1.79)),
    eye=fabric.skin((196, 190, 172)),
    iris=fabric.skin((34, 26, 20)),
)

TAILS = Skirt('tail', [(0.70, (0.215, 0.165, 0.175)), (0.88, (0.180, 0.130, 0.140)), (1.07, (0.146, 0.108, 0.108))], 8, 3, open_front=12)

GRIP_R = V((0, -1, 0))
DAGGER = V((-0.385, -0.30, 1.16))       # hands, in the chest's frame
LAMP = V((0.34, -0.31, 1.13))
rig.add_bone('lantern', 'hand.L', rig.head('hand.L') + V((-0.006, 0, -0.07)))


def arms(p, clip, t, carry):
    mats = rig.matrices(p)
    chest = mats['chest']
    swing, low = carry['swing'], carry['low']
    d_at = chest @ (DAGGER + V((0, 0.07 * swing, 0.01 * carry['bob'] - 0.05 * low)))
    l_at = chest @ (LAMP + V((0, -0.06 * swing, 0.008 * carry['bob'] + 0.05 * abs(carry['look']) - 0.06 * low)))
    rig.reach(p, 'R', d_at, (-1, 0.9, -0.2), (-0.10, -0.42, 0.90))
    rig.reach(p, 'L', l_at, (1, 0.9, -0.5), (0.0, -0.25, 1.0))


def finish(p, clip, t):
    cycles = {'idle': 1, 'walk': 2, 'stuck': 2}[clip]
    sway = {'idle': 1.0, 'walk': 5.0, 'stuck': 0.6}[clip]
    TAILS.collide(p, 0.028, sway, t * cycles)
    # the lantern hangs plumb under the fist and swings a little
    hand = rig.matrices(p)['hand.L'].to_quaternion()
    amount = {'idle': 3.0, 'walk': 9.0, 'stuck': 2.0}[clip]
    swing = math.radians(amount) * math.sin(TAU * t * (1 if clip != 'stuck' else 3))
    p['lantern'] = (hand.inverted() @ Quaternion((1, 0, 0), swing), V())


gait = motion.Gait(arms, finish, drop=0.135, lean=25.0, head_up=20.0, stride=(-0.27, 0.25), lift=0.13, walk_drop=0.155,
                   bob=0.014, sway=0.016, walk_lean=29.0, twist=6.0, feet=((-0.17, 0.0), (0.13, 0.0)), turn=15.0, spread=5.0)
CLIPS = gait.clips()

# capsules (from, to, radius, bone) the cloak falls against
COLLIDERS = [((0, 0.0, 1.00), (0, 0.0, 1.20), 0.155, 'hips'), ((0, 0.0, 1.24), (0, 0.0, 1.45), 0.160, 'chest'),
             ((-0.09, 0.0, 1.47), (0.09, 0.0, 1.47), 0.11, 'chest'), ((0, 0.01, 0.86), (0, 0.01, 1.02), 0.170, 'hips'),
             ((0, 0, 1.68), (0, 0, 1.80), 0.13, 'head')]
for _tag, _s in (('L', 1), ('R', -1)):
    COLLIDERS += [((_s * 0.10, 0, 0.93), (_s * 0.11, 0, 0.53), 0.090, f'thigh.{_tag}'),
                  ((_s * 0.11, 0.0, 0.50), (_s * 0.115, 0.012, 0.10), 0.072, f'shin.{_tag}'),
                  ((_s * 0.23, 0, 1.45), (_s * 0.265, 0, 1.22), 0.075, f'upperarm.{_tag}')]


def cape_shape(u, v):
    q = u * 2 - 1
    d = 1 - v
    half = 0.215 + 0.125 * d ** 0.8
    gather = 0.8 * math.sin(q * 3.6 * math.pi + 0.5) + 0.45 * math.sin(q * 1.8 * math.pi + 2.0)
    y = 0.150 - 0.075 * q * q * (1 - d) + 0.16 * d ** 0.7 + gather * (0.020 + 0.055 * d ** 0.6)
    return V((q * half, y, 1.545 - 0.040 * q * q - d * 0.78))


def ragged(u):
    """Torn hem: how much of the length is missing."""
    teeth = abs((u * 4.3 + 0.35 * math.sin(u * 11) + 0.2) % 1 - 0.5) * 2
    return 0.02 + 0.17 * teeth ** 2 * (0.6 + 0.4 * math.sin(u * 17 + 1)) + 0.06 * abs(math.sin(u * 7))


CAPE = {'mat': 'cloak', 'rim_mat': None, 'hem': ragged}


def head(out):
    parts.face(out, chin=1.648)

    def mask(u, v):
        a = math.radians(-125 + 250 * u)
        top = 1.718 + 0.012 * math.exp(-(a / 0.25) ** 2) + 0.010 * math.sin(a * 2) ** 2
        z = 1.575 + (top - 1.575) * v
        w = spline([(1.575, 0.096), (1.63, 0.082), (1.69, 0.087), (1.74, 0.088)])(z)
        dep = spline([(1.575, 0.098), (1.63, 0.100), (1.69, 0.106), (1.74, 0.102)])(z)
        d = (0.026 * math.exp(-(a / 0.18) ** 2) * math.exp(-((z - 1.708) / 0.025) ** 2)
             + 0.005 * math.sin(z * 200 + a * 2) * (1 - v))
        return V((math.sin(a) * (w + d), 0.004 - math.cos(a) * (dep + d), z))
    out.append(Surface(mask, 22, 9, 'scarf', parts.zblend([(1.58, 'neck'), (1.67, 'head')]), lambda p: V((0, 0, p.z)),
                       rim=('v1',), rim_r=0.004, rim_mat='scarf', density=1.3))
    parts.hood(out, 'hoodcloth', [(0.0, -0.158, 0.100, 1.868, 1.585), (0.16, -0.108, 0.140, 1.935, 1.570), (0.42, -0.020, 0.150, 1.955, 1.560),
                                  (0.68, 0.070, 0.130, 1.940, 1.570), (0.88, 0.150, 0.075, 1.885, 1.620), (1.0, 0.190, 0.020, 1.850, 1.780)],
               tip=(0.370, 1.790), weights=parts.zblend([(1.58, 'neck'), (1.68, 'head')]), folds=0.008, nv=16)


def dagger(out, grip, along, bone, inv, length=0.34):
    """`along` points from blade to pommel."""
    a = along.normalized()
    side = a.orthogonal().normalized()
    other = a.cross(side)
    at = lambda h: grip - a * h
    out.append(Cord([inv @ at(-0.055), inv @ at(0.052)], 0.0145, 'strap', bone, 7))
    for h in (-0.035, -0.01, 0.015, 0.04):
        out.append(Cord([inv @ at(h), inv @ at(h + 0.008)], 0.0165, 'jerkin', bone, 7))
    out.append(Cord([inv @ at(-0.052), inv @ at(-0.082)], 0.020, 'brass', bone, 7, taper=True))
    out.append(Cord([inv @ (at(0.060) + side * k - a * 0.020 * (abs(k) / 0.062) ** 2) for k in (-0.062, -0.03, 0, 0.03, 0.062)],
                    lambda t: 0.0075 + 0.004 * math.sin(math.pi * t), 'brass', bone, 6))

    def blade(u, v):
        ang = TAU * u
        w = 0.031 * (1 - v ** 3) + 0.001
        thick = 0.0065 * (1 - v) + 0.0008
        return inv @ (at(0.064 + length * v) + side * math.cos(ang) * w + other * math.sin(ang) * thick)
    out.append(Surface(blade, 4, 5, 'steel', bone, lambda p: inv @ at(0.064 + (p - inv @ at(0.064)).length), closed=True, lip=0,
                       bake=False, density=1.4))


def lantern(out, pose):
    M = rig.matrices(pose)['lantern']
    inv = M.inverted()
    top = M @ rig.head('lantern')
    c = top + V((0, 0, -0.135))
    W = 'lantern'
    ring = lambda z, r, n=12: [inv @ (c + V((math.cos(TAU * k / n) * r, math.sin(TAU * k / n) * r, z))) for k in range(n + 1)]
    out.append(Cord([inv @ (top + V((math.sin(TAU * k / 10) * 0.022, 0, -0.018 + math.cos(TAU * k / 10) * 0.024))) for k in range(11)],
                    0.0048, 'iron', W, 5))
    fr = Frame(c + V((0, 0, -0.10)), c + V((0, 0, 0.10)), side=(1, 0, 0), front=(0, -1, 0))

    def turned(t0, t1, radius, nv, mat='iron', **kw):
        fn = loft(fr, lambda t: (radius(t), radius(t), radius(t), 0.0), t=(t0, t1))
        out.append(Surface(lambda u, v: inv @ fn(u, v), 10, nv, mat, W, lambda p: inv @ fr.nearest(M @ p), closed=True, lip=0, **kw))
    turned(0.0, 0.11, lambda t: 0.058 - 0.05 * max(0, 0.05 - t), 1, rim=('v0', 'v1'), rim_r=0.005)
    turned(0.74, 0.92, lambda t: 0.072 - 0.30 * (t - 0.74), 3, rim=('v0',), rim_r=0.005, rim_mat='brass')
    turned(0.11, 0.26, lambda t: 0.012, 1, mat='wraps')
    for k in range(4):
        a = TAU * k / 4 + 0.6
        ray = V((math.cos(a), math.sin(a), 0))
        out.append(Cord([inv @ (c + ray * r + Z * z) for z, r in ((-0.085, 0.052), (-0.02, 0.066), (0.05, 0.058))], 0.0052, 'brass', W, 5, steps=6))
    for z, r in ((-0.045, 0.063), (0.05, 0.060)):
        out.append(Cord(ring(z, r), 0.0036, 'iron', W, 4))
    out.append(Cord([inv @ (c + Z * 0.085), inv @ (top + Z * -0.04)], 0.008, 'iron', W, 5))
    return inv @ (c + V((0, 0, -0.072))), W


def build():
    out = []
    W = parts.TORSO_W
    pose = gait.idle(0.0)
    parts.legs(out, 'hose', thigh_r=(0.086, 0.060), shin_r=(0.060, 0.044))
    parts.boots(out, top=0.46, cuff=False)
    for tag, s in (('L', 1), ('R', -1)):  # wrapped shins and a thigh strap
        knee, ankle = rig.head(f'shin.{tag}'), rig.head(f'foot.{tag}')
        fr = Frame(knee, ankle, side=(s, 0, 0))
        out.append(Surface(loft(fr, lambda t: (0.064 - 0.012 * t, 0.066 - 0.012 * t, 0.072 - 0.022 * t, 0), t=(-0.02, 0.20)),
                           14, 3, 'wraps', f'shin.{tag}', parts.around(fr), closed=True, rim=('v0', 'v1'), rim_r=0.004, rim_mat='strap',
                           detail=lambda u, v: 0.004 * math.sin(v * 26 + u * TAU)))
    hip, knee = rig.head('thigh.R'), rig.head('shin.R')
    fr = Frame(hip, knee, side=(-1, 0, 0))
    out.append(Surface(loft(fr, lambda t: (0.090, 0.090, 0.090, 0), t=(0.55, 0.62)), 16, 1, 'strap', 'thigh.R', parts.around(fr),
                       closed=True, rim=('v0', 'v1'), rim_r=0.004))
    sheath = fr.centre(0.6) + fr.s * 0.098
    out.append(Cord([sheath + V((0, 0, 0.10)), sheath + V((-0.004, 0.012, -0.13))], lambda t: 0.020 - 0.012 * t, 'jerkin', 'thigh.R', 6))
    out.append(Cord([sheath + V((0, 0, 0.10)), sheath + V((0.002, -0.006, 0.19))], 0.013, 'strap', 'thigh.R', 6))
    out.append(Cord([sheath + V((0.002, -0.006, 0.19)), sheath + V((0.003, -0.008, 0.21))], 0.017, 'brass', 'thigh.R', 6, taper=True))

    parts.torso(out, 'tunic', grow=-0.004, creases=0.006)
    fr, pr = parts.ring(parts.BODY, 1.08, 1.47, grow=0.010)
    neckline = lambda a, v: -v ** 4 * 0.20 * math.exp(-(a / 0.42) ** 2) - v ** 3 * 0.16 * smooth(0.9, 1.6, abs(a)) * (1 - smooth(2.3, 2.9, abs(a)))
    out.append(Surface(loft(fr, pr, edge=neckline), 34, 11, 'jerkin', W, parts.around(fr), closed=True, rim=('v0', 'v1'), rim_r=0.0055,
                       rim_mat='strap', density=1.3,
                       detail=lambda u, v: -0.004 * sum(math.exp(-((v - q - 0.05 * math.cos(u * TAU)) / 0.012) ** 2) for q in (0.2, 0.4, 0.6))))
    parts.band(out, 1.035, 1.110, 'strap', 'hips', 0.022, rivets=row(10, 0.5, 0.0055, 0.04, 0.9))
    parts.buckle(out, 1.072, 0.15, 0.028)
    blades = parts.strap(out, [(1.49, 0.80), (1.35, 0.30), (1.22, -0.30), (1.10, -0.90)], 0.060, 'strap', lift=0.018)
    for v in (0.25, 0.40, 0.55, 0.70):   # throwing knives on the bandolier
        c = blades(v)
        n = V((c.x, c.y, 0)).normalized()
        up = V((0.45, 0, 0.9)).normalized()
        out.append(Cord([c + n * 0.012 - up * 0.030, c + n * 0.016 + up * 0.028], 0.010, 'jerkin', W, 5))
        out.append(Cord([c + n * 0.016 + up * 0.028, c + n * 0.017 + up * 0.058], 0.0085, 'steel', W, 5, taper=True))
    parts.strap(out, [(1.49, 2.35), (1.35, 2.9), (1.22, 3.6), (1.10, 4.1)], 0.050, 'strap', lift=0.018)
    parts.pouch(out, 1.010, -0.90, 0.045, 'jerkin', 0.9)
    parts.pouch(out, 1.020, 1.55, 0.045, 'strap', 1.0)
    # second dagger across the small of the back
    c = parts.body_point(1.08, math.pi, 0.034)
    out.append(Cord([c + V((-0.10, 0, 0.028)), c + V((0.08, 0.008, -0.030))], lambda t: 0.024 - 0.012 * t, 'jerkin', 'hips', 6))
    out.append(Cord([c + V((-0.10, 0, 0.028)), c + V((-0.165, 0.004, 0.050))], 0.0135, 'strap', 'hips', 6))
    out.append(Cord([c + V((-0.165, 0.004, 0.050)), c + V((-0.185, 0.006, 0.056))], 0.019, 'brass', 'hips', 6, taper=True))
    out.append(TAILS.surface('mantle', nu=40, nv=10, folds=0.010, hem=lambda a: 0.07 * parts.noise1(a * 0.45) + 0.04, rim_r=0.004, rim_mat='strap'))

    parts.sleeves(out, 'tunic', upper=(0.060, 0.046), fore=(0.046, 0.032), bracer='jerkin', shoulder=0.65)
    parts.hands(out)
    ragged_point = lambda a: 0.035 * parts.noise1(a * 0.5 + 2) + 0.02 * math.sin(a * 2) ** 2
    parts.mantle(out, 'mantle', 1.61, [(1.355, (0.248, 0.170, 0.190)), (1.44, (0.256, 0.150, 0.170)), (1.52, (0.214, 0.120, 0.136)),
                                       (1.57, (0.130, 0.096, 0.108)), (1.61, (0.094, 0.086, 0.096))],
                 parts.shoulders_w, folds=0.012, hem=ragged_point, seed=1, rim_mat='strap')
    head(out)
    mats = rig.matrices(pose)
    hand = mats['hand.R']
    grip = hand @ (rig.head('hand.R') + V((0.006, 0, -0.07)))
    dagger(out, grip, hand.to_3x3() @ V((0, -1, 0)), 'hand.R', hand.inverted())
    flame, bone = lantern(out, pose)
    return out, flame, bone, pose
