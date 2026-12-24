"""Long skirts, coat tails and robes: rings of cloth on their own bone chains,
pushed clear of the legs in every frame (no solver, so nothing cuts through)."""
import math
from mathutils import Vector as V, Matrix, Quaternion
from . import rig
from .geom import Surface, spline, smooth

TAU = math.tau


class Skirt:
    def __init__(self, name, keys, chains=8, segs=3, open_front=0.0, arc=None):
        """keys = [(z, (half width, front depth, back depth))] rising. `arc` = (from, to)
        degrees from the front; default is all round, with `open_front` degrees left open each side."""
        self.name, self.keys, self.f = name, keys, spline(keys)
        self.z0, self.z1 = keys[0][0], keys[-1][0]
        self.arc = arc or (open_front, 360 - open_front)
        self.full = self.arc == (0, 360)
        a0, a1 = map(math.radians, self.arc)
        n = chains if self.full else chains - 1
        self.angles = [a0 + (a1 - a0) * k / n for k in range(chains)]
        self.segs = segs
        self.zs = [self.z1 - (self.z1 - self.z0) * j / segs for j in range(segs + 1)]
        for k, a in enumerate(self.angles):
            parent = 'hips'
            for j in range(segs):
                bone = f'{name}_{k}_{j}'
                rig.add_bone(bone, parent, self.point(a, self.zs[j]))
                parent = bone

    def point(self, a, z, extra=0.0):
        """Angle 0 is the front, + toward the figure's left."""
        w, bf, bb = self.f(z)
        c, s = math.cos(a), math.sin(a)
        return V((s * (w + extra), -c * ((bf if c > 0 else bb) + extra), z))

    def weights(self, p):
        a = math.atan2(p.x, -p.y) % TAU
        n = len(self.angles)
        if self.full:
            x = a / (TAU / n)
            k0, t = int(x) % n, x - int(x)
            across = {k0: 1 - t, (k0 + 1) % n: t}
        else:
            x = min(n - 1, max(0.0, (a - self.angles[0]) / (self.angles[1] - self.angles[0])))
            k0 = min(n - 2, int(x))
            across = {k0: 1 - (x - k0), k0 + 1: x - k0}
        d = (self.z1 - p.z) / (self.z1 - self.z0) * self.segs - 0.5
        j0 = max(0, min(self.segs - 1, int(math.floor(d))))
        j1 = min(self.segs - 1, j0 + 1)
        t = min(1.0, max(0.0, d - j0))
        down = {j0: 1 - t}
        down[j1] = down.get(j1, 0) + t
        held = smooth(self.z1 - 0.12, self.z1 - 0.01, p.z)
        out = {'hips': held} if held else {}
        for k, wk in across.items():
            for j, wj in down.items():
                if wk * wj > 1e-4:
                    out[f'{self.name}_{k}_{j}'] = out.get(f'{self.name}_{k}_{j}', 0) + wk * wj * (1 - held)
        return out

    def surface(self, mat, nu=48, nv=18, folds=0.016, hem=None, lift=0.0, seed=0, **kw):
        a0, a1 = map(math.radians, self.arc)

        def fn(u, v):
            a = a0 + (a1 - a0) * u
            z = self.z0 + (self.z1 - self.z0) * v
            if hem:
                z += hem(a) * (1 - v) ** 2
            deep = (1 - v) ** 0.6
            d = folds * deep * (math.sin(a * 9 + seed) * 0.75 + math.sin(a * 17 + seed * 3) * 0.3)
            return self.point(a, z, d + lift)
        kw.setdefault('rim', ('v0',) if self.full else ('v0', 'u0', 'u1'))
        kw.setdefault('rim_r', 0.0055)
        kw.setdefault('rim_mat', 'trim')
        return Surface(fn, nu, nv, mat, self.weights, lambda p: V((0, 0, p.z)), closed=self.full, lip=0,
                       tag='cape', **kw)

    def collide(self, pose, margin=0.028, sway=0.0, phase=0.0):
        """Sets the chain rotations so the cloth stays outside the posed legs."""
        mats = rig.matrices(pose)
        inv = mats['hips'].inverted()
        pts = []
        for side in 'LR':
            hip = inv @ (mats[f'thigh.{side}'] @ rig.head(f'thigh.{side}'))
            knee = inv @ (mats[f'shin.{side}'] @ rig.head(f'shin.{side}'))
            ankle = inv @ (mats[f'foot.{side}'] @ rig.head(f'foot.{side}'))
            toe = inv @ (mats[f'toe.{side}'] @ rig.head(f'toe.{side}'))
            for a, b, ra, rb in ((hip, knee, 0.095, 0.075), (knee, ankle, 0.082, 0.062), (ankle, toe, 0.062, 0.035)):
                for i in range(9):
                    t = i / 8
                    pts.append((a.lerp(b, t), ra + (rb - ra) * t))
        n = len(self.angles)
        need = []
        for a in self.angles:
            r = V((math.sin(a), -math.cos(a), 0))
            side = V((-r.y, r.x, 0))
            joint = self.point(a, self.zs[0])
            phi_total, at_r, at_z, out = 0.0, joint.dot(r), self.zs[0], []
            for j in range(self.segs):
                length = self.zs[j] - self.zs[j + 1]
                rest_slope = (self.point(a, self.zs[j + 1]).dot(r) - self.point(a, self.zs[j]).dot(r))
                rest_angle = math.atan2(rest_slope, length)
                seg = math.hypot(rest_slope, length)
                best = rest_angle
                for p, rad in pts:
                    drop = at_z - p.z
                    if drop < 0.02 or drop > seg * 1.25 or abs(p.dot(side)) > 0.2:
                        continue
                    reach = p.dot(r) + rad * (1 - 0.5 * min(1, abs(p.dot(side)) / 0.2)) + margin
                    best = max(best, math.atan2(reach - at_r, drop))
                best = min(best, math.radians(75))
                out.append(best - rest_angle)
                at_r += math.sin(best) * seg
                at_z -= math.cos(best) * seg
            need.append(out)
        # neighbours are dragged along, so the cloth does not tear into petals
        for _ in range(2):
            spread = [row[:] for row in need]
            for k in range(n):
                for o in (-1, 1):
                    m = (k + o) % n if self.full else min(n - 1, max(0, k + o))
                    for j in range(self.segs):
                        spread[k][j] = max(spread[k][j], need[m][j] * 0.62)
            need = spread
        for k, a in enumerate(self.angles):
            r = V((math.sin(a), -math.cos(a), 0))
            turn = V((0, 0, -1)).cross(r)
            previous = 0.0
            for j in range(self.segs):
                wave = sway * math.sin(TAU * phase - j * 1.1 + a * 2) * (j + 1) / self.segs
                phi = need[k][j] + math.radians(wave)
                pose[f'{self.name}_{k}_{j}'] = (Quaternion(turn, phi - previous), V())
                previous = phi
