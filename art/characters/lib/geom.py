"""Parametric parts. Blender space: z up, the figure faces -y, its left is +x.

A part is a list of surfaces. Every surface is a function (u, v) -> point, meshed
once coarsely (game) and once finely (bake source), with its own rectangle in
the texture atlas, so low and high poly share one parametrisation."""
import math
from mathutils import Vector as V, Matrix

TAU = math.tau


def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def spline(keys):
    """Catmull-Rom through [(t, value or tuple)] with clamped ends."""
    def f(t):
        t = min(keys[-1][0], max(keys[0][0], t))
        i = 0
        while i < len(keys) - 2 and t > keys[i + 1][0]:
            i += 1
        (t1, p1), (t2, p2) = keys[i], keys[i + 1]
        t0, p0 = keys[max(0, i - 1)]
        t3, p3 = keys[min(len(keys) - 1, i + 2)]
        s = (t - t1) / (t2 - t1)

        def one(a, b, c, d):
            m1 = (c - a) / (t2 - t0) * (t2 - t1)
            m2 = (d - b) / (t3 - t1) * (t2 - t1)
            s2, s3 = s * s, s * s * s
            return (2 * s3 - 3 * s2 + 1) * b + (s3 - 2 * s2 + s) * m1 + (-2 * s3 + 3 * s2) * c + (s3 - s2) * m2
        if isinstance(p1, (int, float)):
            return one(p0, p1, p2, p3)
        return tuple(one(*q) for q in zip(p0, p1, p2, p3))
    return f


class Surface:
    """A grid patch. `fn(u, v)` -> Vector, `inside(p)` -> a point behind the surface."""

    def __init__(self, fn, nu, nv, mat, weights, inside, detail=None, rim=(), rim_r=0.0045,
                 rim_mat=None, lip=0.0, closed=False, rivets=(), bake=True, wear_edges=True,
                 density=1.0, tag=''):
        if tag != 'cape' and mat != 'plume':  # game budget: thin out the finer grids
            nu = max(8, round(nu * 0.82)) if nu > 10 else nu
            nv = max(3, round(nv * 0.8)) if nv > 4 else nv
        self.fn, self.nu, self.nv, self.mat = fn, nu, nv, mat
        self.weights = weights if callable(weights) else (lambda p, w=weights: {w: 1.0})
        self.detail, self.rim, self.rim_r = detail, rim, rim_r
        self.rim_mat = rim_mat or mat
        self.lip, self.closed, self.rivets = lip, closed, rivets
        self.bake, self.wear_edges, self.density, self.tag = bake, wear_edges, density, tag
        # keep every chart right-handed seen from outside
        self.flip = False
        total = 0.0
        for i in range(5):
            for j in range(5):
                u, v = 0.1 + 0.2 * i, 0.1 + 0.2 * j
                p = fn(u, v)
                n = (fn(u + 1e-3, v) - p).cross(fn(u, v + 1e-3) - p)
                if n.length > 1e-12:
                    total += n.normalized().dot((p - inside(p)).normalized())
        self.flip = total < 0

    def at(self, u, v):
        return self.fn(1 - u if self.flip else u, v)

    def normal(self, u, v):
        e = 2e-3
        u0, u1 = (u - e, u + e) if self.closed else (max(0, u - e), min(1, u + e))
        v0, v1 = max(0, v - e), min(1, v + e)
        n = (self.at(u1, v) - self.at(u0, v)).cross(self.at(u, v1) - self.at(u, v0))
        if n.length < 1e-12:  # pole
            v2 = 0.02 if v < 0.5 else 0.98
            n = (self.at(u1, v2) - self.at(u0, v2)).cross(self.at(u, min(1, v2 + e)) - self.at(u, v2 - e))
        return n.normalized()

    def point(self, u, v, high):
        p = self.at(u, v)
        if high and self.detail:
            p = p + self.normal(u, v) * self.detail(1 - u if self.flip else u, v)
        return p

    def size(self):
        """Metric width and height, for the atlas."""
        def length(pts):
            return sum((b - a).length for a, b in zip(pts, pts[1:]))
        w = max(length([self.at(i / 12, v) for i in range(13)]) for v in (0.05, 0.5, 0.95))
        h = max(length([self.at(u, i / 12) for i in range(13)]) for u in (0.02, 0.25, 0.5, 0.75, 0.98))
        return max(w, 0.01), max(h, 0.01)

    def border(self, side, n):
        """(u, v) samples along one border."""
        return [{'v0': (i / n, 0.0), 'v1': (i / n, 1.0), 'u0': (0.0, i / n), 'u1': (1.0, i / n)}[side] for i in range(n + 1)]


class Mesh:
    """Triangle/quad soup with per-corner chart coordinates."""

    def __init__(self):
        self.verts, self.weights, self.wear = [], [], []
        self.faces, self.uvs, self.charts, self.mats = [], [], [], []

    def vert(self, p, w, wear=0.0):
        self.verts.append(p)
        self.weights.append(w)
        self.wear.append(wear)
        return len(self.verts) - 1

    def face(self, idx, uv, chart, mat):
        self.faces.append(idx)
        self.uvs.append(uv)
        self.charts.append(chart)
        self.mats.append(mat)


def grid(mesh, s, chart, high, k):
    nu, nv = s.nu * k, s.nv * k
    w, h = s.size()
    cols = nu if s.closed else nu + 1
    ids = []
    for j in range(nv + 1):
        v = j / nv
        row = []
        for i in range(cols):
            u = i / nu
            p = s.point(u, v, high)
            d = []
            if not s.closed:
                d += [u * w, (1 - u) * w]
            d += [v * h, (1 - v) * h]
            wear = (1 - smooth(0.002, 0.022, min(d))) if s.wear_edges else 0.0
            row.append(mesh.vert(p, s.weights(s.at(u, v)), wear))
        ids.append(row)
    for j in range(nv):
        for i in range(nu):
            i1 = (i + 1) % cols
            a, b, c, d = ids[j][i], ids[j][i1], ids[j + 1][i1], ids[j + 1][i]
            uv = [(i / nu, j / nv), ((i + 1) / nu, j / nv), ((i + 1) / nu, (j + 1) / nv), (i / nu, (j + 1) / nv)]
            quad, quv = [a, b, c, d], uv
            # merge pole vertices into a triangle
            if (mesh.verts[a] - mesh.verts[b]).length < 1e-5:
                quad, quv = [a, c, d], [uv[0], uv[2], uv[3]]
            elif (mesh.verts[c] - mesh.verts[d]).length < 1e-5:
                quad, quv = [a, b, c], uv[:3]
            mesh.face(quad, quv, chart, s.mat)


def tube(mesh, path, radius, sides, chart, mat, weights, closed=False, wear=0.7, taper=False):
    n = len(path)
    ids, prev = [], None
    length = [0.0]
    for a, b in zip(path, path[1:]):
        length.append(length[-1] + (b - a).length)
    total = max(length[-1], 1e-6)
    for i, p in enumerate(path):
        t = (path[(i + 1) % n if closed else min(n - 1, i + 1)] - path[(i - 1) % n if closed else max(0, i - 1)])
        t = t.normalized() if t.length > 1e-9 else V((0, 0, 1))
        if prev is None:
            prev = t.orthogonal().normalized()
        side = (prev - t * prev.dot(t)).normalized()
        prev = side
        other = t.cross(side)
        r = radius(length[i] / total) if callable(radius) else radius
        if taper and i in (0, n - 1):
            r *= 0.35
        ids.append([mesh.vert(p + (side * math.cos(TAU * k / sides) + other * math.sin(TAU * k / sides)) * r,
                              weights(p), wear) for k in range(sides)])
    for i in range(n if closed else n - 1):
        j = (i + 1) % n
        u0, u1 = length[i] / total, length[i + 1] / total if i + 1 < n else 1.0
        for k in range(sides):
            k1 = (k + 1) % sides
            mesh.face([ids[i][k], ids[i][k1], ids[j][k1], ids[j][k]],
                      [(u0, k / sides), (u0, (k + 1) / sides), (u1, (k + 1) / sides), (u1, k / sides)], chart, mat)


def rivet(mesh, p, n, r, chart, mat, w, sides):
    a = n.orthogonal().normalized()
    b = n.cross(a)
    ring = [mesh.vert(p + (a * math.cos(TAU * k / sides) + b * math.sin(TAU * k / sides)) * r, w, 0.3) for k in range(sides)]
    top = mesh.vert(p + n * r * 0.75, w, 1.0)
    for k in range(sides):
        mesh.face([ring[k], ring[(k + 1) % sides], top],
                  [(0.1, 0.1), (0.9, 0.1), (0.5, 0.9)], chart, mat)


class Chart:
    def __init__(self, w, h, density=1.0, mat=None, bake=True):
        self.w, self.h, self.density, self.mat, self.bake = w, h, density, mat, bake
        self.rect = None  # atlas (x0, y0, x1, y1) in 0..1


def mesh_surfaces(surfaces, high):
    """Returns (Mesh, charts). Chart order is identical for low and high."""
    mesh, charts = Mesh(), []
    dot = len(charts)
    charts.append(Chart(0.02, 0.02, 1.0, 'rivet', bake=False))
    for s in surfaces:
        w, h = s.size()
        chart = len(charts)
        charts.append(Chart(w, h, s.density, s.mat, s.bake))
        grid(mesh, s, chart, high, 4 if high else 1)
        k = 4 if high else 1
        if s.lip and not s.closed:
            for side in ('v0', 'v1', 'u0', 'u1'):
                n = (s.nu if side[0] == 'v' else s.nv) * k
                pts = s.border(side, n)
                if (s.point(*pts[0], high) - s.point(*pts[-1], high)).length < 1e-4 and (s.at(*pts[0]) - s.at(*pts[n // 2])).length < 1e-4:
                    continue
                outer = [mesh.vert(s.point(u, v, high), s.weights(s.at(u, v)), 1.0) for u, v in pts]
                inner = [mesh.vert(s.point(u, v, high) - s.normal(u, v) * s.lip, s.weights(s.at(u, v)), 0.0) for u, v in pts]
                for i in range(n):
                    q = [outer[i], inner[i], inner[i + 1], outer[i + 1]]
                    if side in ('v1', 'u0'):
                        q = q[::-1]
                    mesh.face(q, [(0.3, 0.3), (0.3, 0.7), (0.7, 0.7), (0.7, 0.3)], dot, 'void')
        for side in s.rim:
            closed = s.closed and side[0] == 'v'
            n = (s.nu if side[0] == 'v' else s.nv) * (2 if high else 1)
            pts = s.border(side, n)
            path = [s.point(u, v, False) for u, v in pts]
            if closed:
                path = path[:-1]
            length = sum((b - a).length for a, b in zip(path, path[1:]))
            if length < 0.02:
                continue
            c = len(charts)
            charts.append(Chart(length, TAU * s.rim_r, 0.6, s.rim_mat, bake=False))
            tube(mesh, path, s.rim_r, 8 if high else (4 if s.rim_r >= 0.007 else 3), c, s.rim_mat, s.weights, closed=closed)
        for u, v, r in s.rivets:
            uu = 1 - u if s.flip else u
            n = s.normal(uu, v)
            rivet(mesh, s.point(uu, v, False) + n * 0.001, n, r, dot, 'rivet', s.weights(s.at(uu, v)), 10 if high else 5)
    return mesh, charts


class Cord:
    """A swept tube with its own chart: straps, fingers, hafts, feathers."""

    def __init__(self, pts, radius, mat, weights, sides=6, steps=None, taper=False):
        self.pts, self.radius, self.mat, self.sides, self.steps, self.taper = [V(p) for p in pts], radius, mat, sides, steps, taper
        self.weights = weights if callable(weights) else (lambda p, w=weights: {w: 1.0})

    def path(self):
        if not self.steps:
            return self.pts
        f = spline([(i / (len(self.pts) - 1), tuple(p)) for i, p in enumerate(self.pts)])
        return [V(f(i / self.steps)) for i in range(self.steps + 1)]


def mesh_all(items, high):
    surfaces = [i for i in items if isinstance(i, Surface)]
    mesh, charts = mesh_surfaces(surfaces, high)
    for c in (i for i in items if isinstance(i, Cord)):
        path = c.path()
        length = sum((b - a).length for a, b in zip(path, path[1:]))
        r = c.radius(0.5) if callable(c.radius) else c.radius
        chart = len(charts)
        charts.append(Chart(max(length, 0.01), TAU * r, 0.7, c.mat, bake=False))
        tube(mesh, path, c.radius, c.sides, chart, c.mat, c.weights, wear=0.25, taper=c.taper)
        # close the ends
        for end, order in ((0, False), (len(path) - 1, True)):
            ring = list(range(len(mesh.verts) - len(path) * c.sides + end * c.sides,
                              len(mesh.verts) - len(path) * c.sides + end * c.sides + c.sides))
            ring = ring if order else ring[::-1]
            centre = mesh.vert(path[end], c.weights(path[end]), 0.4)
            for k in range(c.sides):
                mesh.face([ring[k], ring[(k + 1) % c.sides], centre], [(0.1, 0.1), (0.2, 0.1), (0.15, 0.2)], 0, c.mat)
    return mesh, charts


# ---- surface builders ----------------------------------------------------

class Frame:
    """A limb axis from a to b; theta 0 looks to the front, +theta to `side`."""

    def __init__(self, a, b, side=(1, 0, 0), front=(0, -1, 0)):
        self.a, self.b = V(a), V(b)
        d = (self.b - self.a).normalized()
        f = V(front)
        self.f = (f - d * f.dot(d)).normalized()
        s = V(side)
        s = s - d * s.dot(d) - self.f * s.dot(self.f)
        self.s = s.normalized()

    def centre(self, t):
        return self.a.lerp(self.b, t)

    def nearest(self, p):
        d = self.b - self.a
        return self.a + d * ((p - self.a).dot(d) / d.length_squared)


def superness(x, e):
    return math.copysign(abs(x) ** e, x)


def loft(frame, profile, th=(-180, 180), t=(0, 1), disp=None, e=1.0, edge=None):
    """profile(t) -> (half width, front depth, back depth, forward offset)."""
    th0, th1 = math.radians(th[0]), math.radians(th[1])

    def fn(u, v):
        a = th0 + (th1 - th0) * u
        tt = t[0] + (t[1] - t[0]) * v
        if edge:
            tt += edge(a, v)
        w, bf, bb, off = profile(tt)
        c, s = math.cos(a), math.sin(a)
        d = disp(a, tt) if disp else 0.0
        side = superness(s, e) * (w + d)
        fwd = superness(c, e) * ((bf if c > 0 else bb) + d) + off
        return frame.centre(tt) + frame.s * side + frame.f * fwd
    return fn


def dome(centre, up, front, radii, polar=(0, 90), az=(-180, 180), disp=None, side=None):
    """Ellipsoid patch; v runs from polar[1] (bottom) to polar[0] (top)."""
    c = V(centre)
    up = V(up).normalized()
    f = V(front)
    f = (f - up * f.dot(up)).normalized()
    s = f.cross(up).normalized()
    if side is not None and s.dot(V(side)) < 0:
        s = -s
    rs, rf, ru = radii

    def fn(u, v):
        a = math.radians(az[0] + (az[1] - az[0]) * u)
        p = math.radians(polar[1] + (polar[0] - polar[1]) * v)
        d = disp(a, p) if disp else 0.0
        return c + s * (math.sin(p) * math.sin(a) * (rs + d)) + f * (math.sin(p) * math.cos(a) * (rf + d)) + up * (math.cos(p) * (ru + d))
    return fn


def row(n, v=0.5, r=0.006, lo=0.06, hi=0.94):
    return [(lo + (hi - lo) * i / max(1, n - 1), v, r) for i in range(n)]
