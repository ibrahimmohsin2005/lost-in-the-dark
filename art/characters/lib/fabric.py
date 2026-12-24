"""Painters for dyed wool, leather, hair and skin. Each returns (colour, roughness, metal, height)."""
import numpy as np
from . import paint
from .paint import mix, step, fbm, noise, rgb, scratches

GOLD = rgb(170, 138, 76)


def _edges(c, edges):
    """Metres from the listed chart borders ('u0','u1','v0','v1')."""
    d = np.full(c.n, 9.0, np.float32)
    u, v, w, h = c.loc[:, 0], c.loc[:, 1], c.wh[:, 0], c.wh[:, 1]
    for e in edges:
        dist = {'u0': u * w, 'u1': (1 - u) * w, 'v0': v * h, 'v1': (1 - v) * h}[e]
        d = np.minimum(d, dist)
    return d


def wool(colour, accent=None, edges=(), width=0.035, device=None, flat=None):
    """Coarse dyed cloth; an embroidered accent band along `edges`; `device(c)` -> coverage."""
    colour = np.asarray(colour, np.float32) / 255

    def fn(c):
        col = np.tile(colour, (c.n, 1)) * (0.68 + 0.62 * c.mid)[:, None] * (0.78 + 0.45 * c.big)[:, None]
        heather = noise(c.p, 420, 71)
        col *= (0.86 + 0.28 * heather)[:, None]
        col = mix(col, rgb(64, 52, 38), step(0.55, 0.8, fbm(c.p, 14, 72)) * 0.30)
        r = np.full(c.n, 0.9, np.float32)
        me = np.zeros(c.n, np.float32)
        weave = np.sin(c.m[:, 0] * 1100) * np.sin(c.m[:, 1] * 1100)
        h = 0.00045 * weave + 0.0012 * (fbm(c.p, 55, 73, 2) - 0.5)
        if accent is not None and edges:
            a = np.asarray(accent, np.float32) / 255
            d = _edges(c, edges)
            band = step(width, width - 0.004, d) * step(0.006, 0.010, d)
            along = c.m[:, 0] + c.m[:, 1]
            across = c.m[:, 0] - c.m[:, 1]
            knot = step(0.30, 0.45, np.abs(np.sin(along * 150) * np.sin(across * 150)))
            col = mix(col, a * 0.60, band * (0.55 + 0.45 * knot) * (0.8 + 0.3 * c.mid))
            line = step(width + 0.014, width + 0.010, d) * step(width + 0.004, width + 0.008, d)
            col = mix(col, a * 0.50, line)
            col = mix(col, GOLD * 0.8, step(0.010, 0.006, d))
            h = h + 0.0012 * band * knot + 0.0006 * line
        if device is not None and accent is not None:
            k = device(c)
            col = mix(col, np.asarray(accent, np.float32) / 255 * (0.68 + 0.3 * c.mid)[:, None], k)
            h = h + 0.0009 * k
        col = mix(col, col * 1.8 + 0.025, c.wear * step(0.35, 0.75, noise(c.p, 140, 74)) * 0.7)
        return col, r, me, h
    return fn, (tuple(int(x * 255) for x in colour), 0, 0.9)


def leather(colour, stitched=True, shine=0.55, tooled=0.0):
    colour = np.asarray(colour, np.float32) / 255

    def fn(c):
        col = np.tile(colour, (c.n, 1)) * (0.62 + 0.75 * c.big)[:, None] * (0.85 + 0.3 * c.mid)[:, None]
        crease = step(0.045, 0.0, np.abs(fbm(c.p, 62, 81, 2) - 0.5))
        col = mix(col, colour * 0.45, crease * 0.6)
        rub = step(0.30, 0.85, c.wear * (0.45 + noise(c.p, 90, 82)))
        col = mix(col, np.minimum(colour * 2.4 + 0.08, 1), rub * 0.75)
        sc = scratches(c.p)
        col = mix(col, np.minimum(colour * 2.2 + 0.05, 1), sc * 0.45)
        r = shine + 0.28 * c.mid - 0.12 * rub
        h = 0.0011 * (fbm(c.p, 210, 83, 2) - 0.5) - 0.0009 * crease - 0.0002 * sc
        if stitched:
            d = _edges(c, ('v0', 'v1'))
            along = c.m[:, 0]
            seam = step(0.0028, 0.0014, np.abs(d - 0.012)) * step(0.35, 0.55, np.abs(np.sin(along * 420)))
            col = mix(col, rgb(150, 122, 84), seam * 0.8)
            h = h + 0.0006 * seam - 0.0005 * step(0.006, 0.002, np.abs(d - 0.012))
        if tooled:
            t = step(0.80, 0.95, np.abs(np.sin(c.m[:, 0] * 160) * np.sin(c.m[:, 1] * 160)))
            h = h - tooled * 0.001 * t
            col = mix(col, colour * 0.5, t * tooled)
        return col, np.clip(r, 0.2, 1), np.zeros(c.n, np.float32), h
    return fn, (tuple(int(x * 255) for x in colour), 0, shine)


def trim(accent, k=0.62):
    """Piping and embroidery cord in the explorer's colour."""
    a = np.asarray(accent, np.float32) / 255

    def fn(c):
        twist = 0.5 + 0.5 * np.sin(c.m[:, 0] * 900 + c.loc[:, 1] * 12)
        col = np.tile(a * k, (c.n, 1)) * (0.7 + 0.35 * twist)[:, None] * (0.8 + 0.4 * c.mid)[:, None]
        col = mix(col, rgb(60, 44, 24), step(0.6, 0.85, fbm(c.p, 40, 91)) * 0.5)
        return col, np.full(c.n, 0.6, np.float32), np.full(c.n, 0.15, np.float32), 0.0005 * twist
    return fn, (tuple(int(x * k) for x in accent), 0.2, 0.6)


def hair(colour):
    colour = np.asarray(colour, np.float32) / 255

    def fn(c):
        strand = noise(c.p, (520, 520, 22), 92)     # long vertical strands, whatever the chart does
        lock = noise(c.p, (95, 95, 9), 93)
        col = np.tile(colour, (c.n, 1)) * (0.55 + 0.68 * strand)[:, None] * (0.72 + 0.55 * lock)[:, None]
        col = mix(col, colour * 0.55, step(0.5, 0.85, fbm(c.p, 24, 94)) * 0.4)
        return col, np.full(c.n, 0.7, np.float32), np.zeros(c.n, np.float32), 0.0013 * strand + 0.0018 * lock
    return fn, (tuple(int(x * 255) for x in colour), 0, 0.7)


def skin(colour=(168, 116, 90), shade=None):
    """`shade` = (z0, z1): falls into shadow between these heights, under a hood or brim."""
    colour = np.asarray(colour, np.float32) / 255

    def fn(c):
        col = np.tile(colour, (c.n, 1)) * (0.82 + 0.36 * c.mid)[:, None]
        col = mix(col, rgb(130, 66, 56), step(0.5, 0.8, fbm(c.p, 45, 95)) * 0.3)
        col = mix(col, col * 0.45, np.clip(c.cav * 1.4, 0, 1))
        if shade:
            col = col * (1 - 0.93 * step(shade[0], shade[1], c.p[:, 2]))[:, None]
        return col, np.full(c.n, 0.58, np.float32), np.zeros(c.n, np.float32), 0.0004 * (noise(c.p, 400, 96) - 0.5)
    return fn, (tuple(int(x * 255) for x in colour), 0, 0.6)


def register(**materials):
    for name, (fn, flat) in materials.items():
        paint.register(name, fn, flat)
