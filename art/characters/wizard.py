"""HDPlanner: an old wizard in layered robes and a wide slouched hat, leaning on his staff."""
import math
from mathutils import Vector as V, Quaternion
from lib import rig, motion, fabric, parts
from lib.geom import Surface, Cord, Frame, loft, dome, row, spline, smooth
from lib.skirt import Skirt

ACCENT = (0xA9, 0x74, 0xFF)
TAU = math.tau
Z = V((0, 0, 1))


def device(c):
    """The wizard's mark on the back of the mantle: a star in a broken ring."""
    import numpy as np
    x = (c.loc[:, 0] - 0.5) * c.wh[:, 0]
    y = c.loc[:, 1] * c.wh[:, 1] - 0.14
    d = np.hypot(x, y) + 1e-9
    a = np.arctan2(x, y)
    reach = 0.070 * (0.18 + 0.82 * np.maximum(np.abs(np.cos(a * 2)) ** 12, 0.55 * np.abs(np.sin(a * 2)) ** 12))
    soft = lambda v: np.clip(v / 0.004, 0, 1)
    ring = soft(0.008 - np.abs(d - 0.092)) * soft(np.abs(np.sin(a * 3)) - 0.25)
    return np.maximum(soft(reach - d), ring)


def crystal(c):
    import numpy as np
    from lib.paint import mix, noise, rgb, step
    col = np.tile(np.array(ACCENT, np.float32) / 255, (c.n, 1))
    facet = noise(c.p, 70, 31)
    col = mix(col * 0.55, rgb(236, 222, 255), step(0.45, 0.75, facet))
    return col, np.full(c.n, 0.12, np.float32), np.full(c.n, 0.35, np.float32), np.zeros(c.n, np.float32)


fabric.register(
    robe=fabric.wool((54, 40, 70), ACCENT, ('v0',), 0.055),
    overrobe=fabric.wool((36, 30, 46), ACCENT, ('v0', 'u0', 'u1'), 0.042),
    mantle=fabric.wool((44, 32, 60), ACCENT, ('v0',), 0.032, device),
    sleeve=fabric.wool((36, 30, 46)),
    under=fabric.wool((54, 40, 70)),
    felt=fabric.wool((42, 32, 58)),
    sash=fabric.wool((106, 74, 156), ACCENT, ('v0', 'v1'), 0.016),
    strap=fabric.leather((52, 34, 22), shine=0.45),
    boot=fabric.leather((48, 32, 22), stitched=False, shine=0.5),
    stave=fabric.leather((78, 52, 30), stitched=False, shine=0.55),
    tome=fabric.leather((64, 30, 36), tooled=0.7, shine=0.45),
    trim=fabric.trim(ACCENT),
    beard=fabric.hair((178, 172, 160)),
    skin=fabric.skin((176, 126, 100), shade=(1.785, 1.84)),
    hand=fabric.skin((160, 112, 88)),
    eye=fabric.skin((186, 176, 166)),
    iris=fabric.skin((44, 34, 30)),
)
from lib import paint
paint.register('crystal', crystal, (ACCENT, 0.35, 0.12))

ROBE = Skirt('robe', [(0.045, (0.330, 0.285, 0.300)), (0.40, (0.260, 0.215, 0.240)), (0.75, (0.200, 0.150, 0.170)),
                      (1.08, (0.143, 0.105, 0.104))], 10, 4)
OVER = Skirt('over', [(0.17, (0.345, 0.300, 0.335)), (0.45, (0.285, 0.235, 0.275)), (0.80, (0.215, 0.165, 0.190)),
                      (1.10, (0.156, 0.117, 0.118))], 10, 4, open_front=34)

# the staff stands a little ahead of the right foot
GRIP = V((-0.345, -0.235, 1.285))
TIP = V((-0.385, -0.345, 0.015))
ALONG = (GRIP - TIP).normalized()
rig.add_bone('staff', 'root', GRIP)
LENGTH = (GRIP - TIP).length


def staff_pose(p, grip_y, tip_y, lift):
    """Moves the staff so its foot is at (tip_y, lift) with the grip near grip_y."""
    tip = V((TIP.x, tip_y, TIP.z + lift))
    dx, dy = GRIP.x - tip.x, grip_y - tip.y
    grip = V((GRIP.x, grip_y, tip.z + math.sqrt(max(0.01, LENGTH ** 2 - dx * dx - dy * dy))))
    q = ALONG.rotation_difference((grip - tip).normalized())
    p['staff'] = (q, grip - GRIP)
    return grip, q @ ALONG


def arms(p, clip, t, carry):
    low = carry['low']
    if clip == 'walk':
        # planted with the left heel, carried forward while the right foot steps
        front, back, stance = -0.50, -0.14, 0.58
        ph = t % 1
        if ph < stance:
            tip_y, lift = front + (back - front) * ph / stance, 0.0
        else:
            s = (ph - stance) / (1 - stance)
            tip_y, lift = back + (front - back) * smooth(0, 1, s), 0.085 * math.sin(math.pi * s)
        grip, along = staff_pose(p, -0.235 + 0.28 * (tip_y + 0.32), tip_y, lift)
    else:
        grip, along = staff_pose(p, GRIP.y - 0.02 * low, TIP.y, 0.0)
    rig.reach(p, 'R', grip, (-1, 0.55, -0.55), along)
    chest = rig.matrices(p)['chest']
    hold = V((0.290, -0.17 + 0.09 * carry['swing'], 0.945 + 0.006 * carry['bob'] - 0.02 * low))
    rig.reach(p, 'L', chest @ hold, (0.25, 1, 0.1), (-0.1, -1, -0.1))


def finish(p, clip, t):
    cycles = {'idle': 1, 'walk': 2, 'stuck': 2}[clip]
    sway = {'idle': 0.8, 'walk': 6.0, 'stuck': 0.6}[clip]
    ROBE.collide(p, 0.022, sway, t * cycles)
    OVER.collide(p, 0.052, sway, t * cycles)


gait = motion.Gait(arms, finish, drop=0.022, lean=13.0, roll=5.0, head_up=7.0, stride=(-0.27, 0.23), lift=0.10, walk_drop=0.050,
                   bob=0.022, sway=0.026, walk_lean=11.0, twist=4.0, feet=((-0.05, 0.0), (0.035, 0.0)), turn=14.0)
CLIPS = gait.clips()


def staff(out):
    W = 'staff'
    at = lambda h: TIP + ALONG * h
    side = ALONG.cross(V((0, 1, 0))).normalized()
    fwd = side.cross(ALONG).normalized()
    shaft = [(0.0, 0.0), (0.35, 0.010), (0.7, -0.006), (1.05, 0.006), (1.27, 0.0), (1.55, -0.012), (1.80, 0.008), (1.96, 0.0)]
    out.append(Cord([at(h) + side * k for h, k in shaft],
                    lambda t: 0.0165 + 0.009 * t + 0.011 * smooth(0.90, 0.98, t) + 0.0016 * math.sin(t * 47), 'stave', W, 8, steps=40))
    out.append(Cord([at(0.005), at(0.09)], 0.0215, 'iron', W, 8))
    for h in (1.20, 1.37, 1.86, 1.93):
        out.append(Cord([at(h), at(h + 0.022)], 0.031 if h > 1.5 else 0.0255, 'brass', W, 10))
    out.append(Cord([at(1.22 + 0.006 * i) + (side * math.cos(i * 1.15) + fwd * math.sin(i * 1.15)) * 0.0235 for i in range(26)],
                    0.0048, 'strap', W, 4))
    head = at(2.045)
    for k in range(4):
        a = TAU * k / 4 + 0.4
        ray = side * math.cos(a) + fwd * math.sin(a)
        out.append(Cord([at(1.95) + ray * 0.020, at(1.995) + ray * 0.066, at(2.050) + ray * 0.072, at(2.098) + ray * 0.038,
                         at(2.125) + ray * 0.052], lambda t: 0.0135 - 0.009 * t, 'stave', W, 6, steps=12, taper=True))

    def gem(u, v):
        a, p = TAU * u, math.pi * (1 - v)
        k = round(u * 6) % 6
        ray = side * math.cos(a) + fwd * math.sin(a)
        return head + ray * (math.sin(p) * (0.040 + 0.004 * (k % 2))) + ALONG * (math.cos(p) * 0.066)
    out.append(Surface(gem, 6, 4, 'crystal', W, lambda p: head, closed=True, lip=0, wear_edges=False, density=1.5))
    return head, W


def head_and_beard(out):
    parts.face(out, chin=1.655, nose=0.034, brow=0.010, brow_mat='beard', brow_lift=0.008)
    w = parts.zblend([(1.40, 'chest'), (1.56, 'neck'), (1.66, 'head')])

    def beard(u, v):
        q = u * 2 - 1
        z = 1.345 + (1.712 - 1.345) * v + (1 - v) ** 2 * (0.11 * q * q + 0.030 * math.sin(q * 11) + 0.018 * math.sin(q * 23 + 1))
        half = spline([(0.0, 0.018), (0.2, 0.062), (0.5, 0.098), (0.8, 0.092), (1.0, 0.078)])(v)
        front = spline([(0.0, 0.176), (0.3, 0.188), (0.6, 0.170), (0.82, 0.128), (1.0, 0.080)])(v)
        locks = 0.011 * math.sin(q * 13 + math.sin(v * 7) * 1.3) * (1 - 0.6 * v) + 0.006 * math.sin(q * 29 + v * 3)
        mouth = -0.022 * math.exp(-(q / 0.28) ** 2) * smooth(0.90, 1.0, v)
        z -= 0.020 * math.exp(-(q / 0.30) ** 2) * smooth(0.8, 1.0, v)
        return V((q * half, -(front * (1 - 0.34 * q * q) + locks * (1 - q * q) + mouth), z))
    out.append(Surface(beard, 26, 16, 'beard', w, lambda p: V((0, 0.1, p.z)), lip=0, density=1.6, wear_edges=False, tag='cape'))
    for i, q in enumerate((-0.6, -0.3, 0.02, 0.33, 0.62)):
        pts = [beard(0.5 + q / 2 * k, v) + V((0, -0.006, 0)) for k, v in ((1.0, 0.72), (1.05, 0.50), (0.92, 0.30), (0.95, 0.10))]
        pts.append(pts[-1] + V((0.008 * (-1) ** i, 0.004, -0.050)))
        out.append(Cord(pts, lambda t: 0.0125 * math.sin(math.pi * (0.12 + 0.86 * t)), 'beard', w, 5, steps=10, taper=True))
    for s in (1, -1):
        out.append(Cord([(s * 0.004, -0.128, 1.692), (s * 0.034, -0.130, 1.686), (s * 0.064, -0.116, 1.662), (s * 0.086, -0.102, 1.605)],
                        lambda t: 0.0135 * (1 - t * 0.85) + 0.001, 'beard', 'head', 6, steps=10))
        # hair falling from under the hat to the shoulders
        for k, (y, z1, x1) in enumerate(((-0.040, 1.56, 0.128), (0.015, 1.52, 0.142), (0.065, 1.53, 0.128), (0.105, 1.55, 0.085))):
            out.append(Cord([(s * 0.078, y * 0.6, 1.830), (s * 0.108, y, 1.735), (s * 0.106, y + 0.01, 1.645), (s * x1, y + 0.012, z1)],
                            lambda t: 0.024 * math.sin(math.pi * (0.2 + 0.75 * t)), 'beard', w, 6, steps=10, taper=True))
    nape = parts.axis(1.57, 1.82, 0.012)
    out.append(Surface(loft(nape, lambda t: (0.105 - 0.015 * t, 0.10, 0.108 - 0.012 * t, 0.0), th=(100, 260),
                            disp=lambda a, t: 0.006 * math.sin(a * 17)), 16, 5, 'beard', w, parts.around(nape), lip=0))


def hat(out):
    c = V((0, 0.006, 0))

    def brim(u, v, sink=0.0):
        a = TAU * u
        front = math.cos(a)
        r = 0.112 + (1 - v) * (0.162 + 0.014 * math.sin(a * 3 + 1))
        z = 1.838 + 0.012 * v + (1 - v) * (0.040 * front - 0.038 * math.sin(a) ** 2 + 0.012 * math.sin(a * 5))
        return c + V((math.sin(a) * r, -front * r * 1.05, z - sink - (1 - v) ** 2 * 0.012))
    out.append(Surface(brim, 40, 5, 'felt', 'head', lambda p: V((p.x, p.y, p.z - 0.3)), closed=True, lip=0, rim=('v0',),
                       rim_r=0.007, rim_mat='trim', density=1.3))
    out.append(Surface(lambda u, v: brim(u, v, 0.007), 32, 3, 'felt', 'head', lambda p: V((p.x, p.y, p.z + 0.3)), closed=True, lip=0, bake=False))

    path = spline([(0, (0.0, 0.006, 1.838)), (0.3, (0.002, 0.010, 1.940)), (0.6, (0.006, 0.040, 2.035)),
                   (0.8, (0.018, 0.105, 2.085)), (1.0, (0.040, 0.205, 2.050))])
    radius = spline([(0, 0.122), (0.18, 0.103), (0.45, 0.068), (0.7, 0.042), (0.9, 0.022), (1.0, 0.004)])

    def crown(u, v):
        p = V(path(v))
        d = (V(path(min(1, v + 0.02))) - V(path(max(0, v - 0.02)))).normalized()
        s = V((1, 0, 0))
        s = (s - d * s.dot(d)).normalized()
        f = d.cross(s)
        a = TAU * u
        r = radius(v) * (1 + 0.10 * math.sin(v * 34 + math.sin(a) * 2.2) * smooth(0.3, 0.55, v) + 0.04 * math.sin(a * 3 + v * 9))
        return p + (s * math.sin(a) + f * math.cos(a)) * r
    out.append(Surface(crown, 24, 18, 'felt', 'head', lambda p: V((0, 0.02, min(p.z, 2.0) - 0.04)), closed=True, lip=0, density=1.3))
    fr = parts.axis(1.846, 1.885, 0.008)
    out.append(Surface(loft(fr, lambda t: (0.124 - 0.010 * t, 0.124 - 0.010 * t, 0.124 - 0.010 * t, 0.0)), 28, 1, 'sash', 'head',
                       parts.around(fr), closed=True, rim=('v0', 'v1'), rim_r=0.0045, rim_mat='strap'))
    b = V((0.052, -0.106, 1.866))
    out.append(Surface(dome(b, (0.42, -0.9, 0), Z, (0.022, 0.026, 0.010), (0, 90)), 12, 3, 'brass', 'head', lambda p: b - V((0, -0.05, 0)),
                       closed=True, lip=0, wear_edges=False))


def build():
    out = []
    W = parts.TORSO_W
    pose = gait.idle(0.0)
    parts.boots(out, top=0.30, cuff=False, foot_scale=1.05)
    front = lambda a: 0.075 * max(0.0, math.cos(a)) ** 2      # short enough in front to show the boots
    out.append(ROBE.surface('robe', nu=52, nv=20, folds=0.022, rim_r=0.0065, hem=front))
    out.append(OVER.surface('overrobe', nu=46, nv=18, folds=0.018, seed=2, rim_r=0.0065, hem=front))
    parts.torso(out, 'under', grow=0.006, creases=0.006)
    # the over-robe's body, open down the front
    fr, pr = parts.ring(parts.BODY, 1.08, 1.54, grow=0.022)
    vee = lambda a, v: v * 0.0
    opening = lambda v: 18 + 16 * (1 - v)
    for s in (1, -1):
        def side(u, v, s=s, fr=fr, pr=pr):
            a = s * math.radians(opening(v) + (180 - opening(v)) * u)
            w, bf, bb, _ = pr(v)
            c, q = math.cos(a), math.sin(a)
            d = 0.004 * math.sin(v * 40 + a * 2) * math.exp(-((v - 0.2) / 0.2) ** 2)
            return fr.centre(v) + fr.s * (q * (w + d)) + fr.f * (c * ((bf if c > 0 else bb) + d))
        out.append(Surface(side, 18, 12, 'sleeve', W, parts.around(fr), lip=0, rim=('u0',), rim_r=0.011, rim_mat='trim', density=1.2))
    parts.band(out, 1.035, 1.125, 'sash', 'hips', 0.036)
    parts.band(out, 1.062, 1.092, 'strap', 'hips', 0.043)
    parts.buckle(out, 1.077, 0.0, 0.050, 0.030)
    parts.pouch(out, 1.01, 1.05, 0.070, 'strap', 0.95)
    parts.pouch(out, 1.01, -2.5, 0.070, 'strap', 1.1)
    # the sash ends hang in front
    for s, z0, x in ((1, 0.64, 0.030), (-1, 0.73, -0.025)):
        def tail(u, v, z0=z0, x=x, s=s):
            z = z0 + (1.06 - z0) * v
            y = -(ROBE.f(z)[1] + 0.030 + 0.004 * math.sin(v * 9 + s))
            return V((x + (u - 0.5) * (0.062 - 0.016 * v) + 0.012 * s * (1 - v), y, z))
        out.append(Surface(tail, 4, 10, 'sash', ROBE.weights, lambda p: V((0, 0, p.z)), lip=0.004, rim=('v0',), rim_r=0.006,
                           rim_mat='trim', density=1.3, tag='cape'))
    # a tome chained at the left hip
    t = V((0.215, -0.06, 0.985))
    parts.box(out, t, (0.030, 0.070, 0.090), 'tome', 'hips', e=0.22, front=(0, -1, 0))
    for z in (-0.07, 0.07):
        parts.box(out, t + V((0.004, 0, z)), (0.034, 0.074, 0.010), 'brass', 'hips', e=0.22, nv=4)
    out.append(Cord([t + V((0, 0, 0.09)), V((0.17, -0.055, 1.09))], 0.008, 'iron', 'hips', 5))

    parts.sleeves(out, 'sleeve', upper=(0.072, 0.062), fore=(0.062, 0.058), flare=0.052, creases=0.009, shoulder=0.55)
    parts.hands(out, 'hand')
    point = lambda a: -0.11 * math.exp(-((math.atan2(math.sin(a - math.pi), math.cos(a - math.pi))) / 0.7) ** 2)
    parts.mantle(out, 'mantle', 1.625, [(1.345, (0.300, 0.182, 0.206)), (1.44, (0.305, 0.168, 0.188)), (1.52, (0.272, 0.138, 0.158)),
                                        (1.57, (0.165, 0.110, 0.124)), (1.625, (0.100, 0.090, 0.104))],
                 parts.shoulders_w, folds=0.013, hem=point, seed=3)
    head_and_beard(out)
    hat(out)
    flame, bone = staff(out)
    return out, flame, bone, pose
