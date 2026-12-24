"""idle, walk and stuck for any explorer on the shared skeleton."""
import math
from mathutils import Vector as V, Quaternion
from . import rig
from .rig import rx, ry, rz, compose
from .geom import smooth

TAU = math.tau
FPS = 30
STILL = V()


def guard():
    """Torch held up in the right hand, shield presented on the left arm."""
    return {'upperarm.R': (rx(-24) @ ry(15), STILL), 'forearm.R': (rz(-8) @ rx(-70), STILL),
            'upperarm.L': (rx(-10) @ ry(-13), STILL), 'forearm.L': (rz(12) @ rx(-52), STILL),
            'shoulder.R': (ry(3), STILL), 'shoulder.L': (ry(-3), STILL)}


def stance(pose, drop=-0.012):
    """Feet slightly apart and turned out, weight settled."""
    pose['hips'] = (Quaternion(), V((0, 0, drop)))
    for side, s, y in (('L', 1, -0.05), ('R', -1, 0.055)):
        rig.leg_ik(pose, side, (y, 0.09), 0)
        q = pose[f'thigh.{side}'][0]
        pose[f'thigh.{side}'] = (ry(-s * 3.5) @ q, STILL)
        pose[f'foot.{side}'] = (rz(s * 12) @ ry(s * 3.5) @ pose[f'foot.{side}'][0], STILL)
        pose[f'tasset.{side}'] = (ry(-s * 3) @ rx(math.degrees(q.angle * q.axis.x) * 0.4), STILL)
    return pose


def idle(t):
    """t in 0..1 over two seconds."""
    b = math.sin(TAU * t)
    p = stance(compose(guard(), {}), -0.012 - 0.004 * (1 - math.cos(TAU * t)) / 2)
    return compose(p, {'chest': (rx(-0.8 * b), V((0, 0, 0.004 * b))), 'head': (rz(3 * math.sin(TAU * t)) @ rx(1.0 * b), STILL),
                       'upperarm.R': (rx(0.8 * b), STILL), 'upperarm.L': (ry(-0.8 * b), STILL),
                       'tabard1': (rx(0.8 * b), STILL)})


def _foot(phase):
    """(ankle y, ankle z, pitch) over one cycle; stance is the first 60%."""
    front, back = -0.29, 0.26
    if phase < 0.6:
        s = phase / 0.6
        roll = smooth(0.72, 1.0, s)
        return (front + (back - front) * s, 0.09 + 0.075 * roll, -18 * (1 - smooth(0, 0.18, s)) + 38 * roll)
    s = (phase - 0.6) / 0.4
    e = smooth(0, 1, s)
    return (back + (front - back) * e, 0.09 + 0.075 * (1 - s) ** 2 + 0.12 * math.sin(math.pi * s), 38 - 56 * smooth(0, 0.85, s))


def walk(t):
    """t in 0..1 over one second, in place. Left heel strikes at 0."""
    bob = -0.060 + 0.024 * -math.cos(2 * TAU * (t - 0.05))
    sway = 0.022 * math.sin(TAU * (t + 0.02))
    c, s = math.cos(TAU * t), math.sin(TAU * t)
    p = compose(guard(), {
        'hips': (rz(-4 * c) @ ry(-2.5 * s), V((sway, 0, bob))), 'spine': (rx(5) @ ry(1.5 * s), STILL),
        'chest': (rz(7 * c) @ ry(1.2 * s), V((0, 0, 0.006 * math.cos(2 * TAU * (t - 0.14))))),
        'neck': (rz(-2 * c), STILL), 'head': (rz(-2 * c) @ rx(-3 + 1.5 * math.cos(2 * TAU * (t - 0.18))), STILL),
        'upperarm.R': (rx(-5 * c), STILL), 'forearm.R': (rx(2.5 * math.cos(2 * TAU * (t - 0.2))), STILL),
        'upperarm.L': (rx(10 * c), STILL), 'forearm.L': (rx(3 * c), STILL)})
    for side, sgn, ph in (('L', 1, t % 1), ('R', -1, (t + 0.5) % 1)):
        y, z, pitch = _foot(ph)
        t1 = rig.leg_ik(p, side, (y, z), pitch)
        p[f'tasset.{side}'] = (rx(min(0, math.degrees(t1)) * 0.75), STILL)
    lift = -min(0, math.degrees(2 * math.atan2(p['thigh.L'][0].x, p['thigh.L'][0].w)))
    liftr = -min(0, math.degrees(2 * math.atan2(p['thigh.R'][0].x, p['thigh.R'][0].w)))
    swing = max(lift, liftr)
    p['tabard1'] = (rx(-swing * 0.7) @ ry(3 * s), STILL)
    p['tabard2'] = (rx(8 + 5 * math.cos(2 * TAU * (t - 0.3))), STILL)
    return p


def stuck(t):
    """t in 0..1 over four seconds: looks left, right, then lowers its head."""
    look = 38 * (smooth(0.04, 0.16, t) - smooth(0.26, 0.42, t)) - 40 * (smooth(0.28, 0.42, t) - smooth(0.52, 0.64, t))
    low = smooth(0.56, 0.72, t) - smooth(0.9, 0.995, t)
    p = stance(compose(guard(), {}), -0.012 - 0.02 * low)
    return compose(p, {
        'chest': (rz(look * 0.28) @ rx(5 * low), STILL), 'spine': (rx(5 * low), STILL),
        'neck': (rz(look * 0.3) @ rx(9 * low), STILL), 'head': (rz(look * 0.55) @ rx(20 * low), STILL),
        'upperarm.R': (rx(13 * low), STILL), 'forearm.R': (rx(14 * low), STILL),
        'upperarm.L': (rx(6 * low), STILL), 'forearm.L': (rx(14 * low), STILL)})


# name -> (function, seconds)
CLIPS = {'idle': (idle, 2.0), 'walk': (walk, 1.0), 'stuck': (stuck, 4.0)}


def use(clips):
    """An explorer's own clips {name: function} replace the knight's defaults."""
    for name, fn in clips.items():
        globals()[name] = fn
        CLIPS[name] = (fn, CLIPS[name][1])
