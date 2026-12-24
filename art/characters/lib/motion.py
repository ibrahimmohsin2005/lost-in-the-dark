"""idle, walk and stuck for the explorers who are posed by hand targets."""
import math
from mathutils import Vector as V, Quaternion
from . import rig
from .rig import rx, ry, rz
from .geom import smooth

TAU = math.tau
STILL = V()


class Gait:
    """How one explorer carries itself. `arms(pose, clip, t, carry)` places the hands,
    `finish(pose, clip, t)` moves cloth and hanging things."""

    def __init__(self, arms, finish=None, **kw):
        self.arms, self.finish = arms, finish
        d = dict(drop=0.012, lean=0.0, head_up=0.0, stride=(-0.29, 0.26), lift=0.12, walk_drop=0.060, bob=0.024,
                 sway=0.022, twist=7.0, roll=0.0, feet=((-0.05, 0.0), (0.055, 0.0)), spread=3.5, turn=12.0, walk_lean=5.0)
        d.update(kw)
        self.__dict__.update(d)

    def stance(self, p, extra_drop=0.0):
        p['hips'] = (Quaternion(), V((0, 0, -self.drop - extra_drop)))
        for (side, s), (y, z) in zip((('L', 1), ('R', -1)), self.feet):
            rig.leg_ik(p, side, (y, 0.09 + z), 0)
            p[f'thigh.{side}'] = (ry(-s * self.spread) @ p[f'thigh.{side}'][0], STILL)
            p[f'foot.{side}'] = (rz(s * self.turn) @ ry(s * self.spread) @ p[f'foot.{side}'][0], STILL)

    def trunk(self, p, spine, chest, neck, head):
        spine, chest = spine @ ry(-self.roll * 0.6), chest @ ry(-self.roll * 0.4)
        neck = neck @ ry(self.roll * 0.6)
        for name, q in (('spine', spine), ('chest', chest), ('neck', neck), ('head', head)):
            p[name] = (q, STILL)

    def _end(self, p, clip, t, carry):
        self.arms(p, clip, t, carry)
        if self.finish:
            self.finish(p, clip, t)
        return p

    def idle(self, t):
        b = math.sin(TAU * t)
        p = {}
        self.stance(p, 0.005 * (1 - math.cos(TAU * t)) / 2)
        l = self.lean
        self.trunk(p, rx(l * 0.55), rx(l * 0.45 - 1.0 * b), rx(-self.head_up * 0.5), rz(3 * math.sin(TAU * t)) @ rx(-self.head_up * 0.5 + 1.0 * b))
        return self._end(p, 'idle', t, {'swing': 0.0, 'bob': 0.004 * b, 'look': 0.0, 'low': 0.0})

    def foot(self, phase):
        front, back = self.stride
        if phase < 0.6:
            s = phase / 0.6
            return (front + (back - front) * s, 0.09 + 0.075 * smooth(0.72, 1.0, s),
                    -18 * (1 - smooth(0, 0.18, s)) + 38 * smooth(0.72, 1.0, s))
        s = (phase - 0.6) / 0.4
        e = smooth(0, 1, s)
        return (back + (front - back) * e, 0.09 + 0.075 * (1 - s) ** 2 + self.lift * math.sin(math.pi * s),
                38 - 56 * smooth(0, 0.85, s))

    def walk(self, t):
        c, s = math.cos(TAU * t), math.sin(TAU * t)
        bob = -self.walk_drop + self.bob * -math.cos(2 * TAU * (t - 0.05))
        p = {'hips': (rz(-4 * c) @ ry(-2.5 * s), V((self.sway * math.sin(TAU * (t + 0.02)), 0, bob)))}
        l = self.walk_lean
        self.trunk(p, rx(l * 0.6) @ ry(1.5 * s), rz(self.twist * c) @ ry(1.2 * s) @ rx(l * 0.4),
                   rz(-2 * c) @ rx(-self.head_up * 0.5), rz(-2 * c) @ rx(-self.head_up * 0.5 - 3 + 1.5 * math.cos(2 * TAU * (t - 0.18))))
        for side, ph in (('L', t % 1), ('R', (t + 0.5) % 1)):
            y, z, pitch = self.foot(ph)
            rig.leg_ik(p, side, (y, z), pitch)
        return self._end(p, 'walk', t, {'swing': c, 'bob': math.cos(2 * TAU * (t - 0.18)), 'look': 0.0, 'low': 0.0})

    def stuck(self, t):
        look = 38 * (smooth(0.04, 0.16, t) - smooth(0.26, 0.42, t)) - 40 * (smooth(0.28, 0.42, t) - smooth(0.52, 0.64, t))
        low = smooth(0.56, 0.72, t) - smooth(0.9, 0.995, t)
        p = {}
        self.stance(p, 0.025 * low)
        l = self.lean
        self.trunk(p, rx(l * 0.55 + 7 * low), rz(look * 0.28) @ rx(l * 0.45 + 6 * low),
                   rz(look * 0.3) @ rx(9 * low - self.head_up * 0.5), rz(look * 0.55) @ rx(20 * low - self.head_up * 0.5))
        return self._end(p, 'stuck', t, {'swing': 0.0, 'bob': 0.0, 'look': look / 40, 'low': low})

    def clips(self):
        return {'idle': self.idle, 'walk': self.walk, 'stuck': self.stuck}
