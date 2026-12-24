"""Surface painting in numpy: colour, roughness, metal and relief per material,
then wear on edges, grime in cavities, mud near the floor."""
from types import SimpleNamespace
import numpy as np

NAMES = ['steel', 'brass', 'mail', 'leather', 'cape', 'tabard', 'plume', 'wood', 'iron', 'wrap', 'void', 'shield', 'rivet']
IDS = {n: i for i, n in enumerate(NAMES)}
ACCENT = np.array([53, 214, 255], np.float32) / 255
NAVY = np.array([20, 52, 92], np.float32) / 255


EXTRA = {}  # an explorer's own materials: name -> (paint function, draft flat colour)


def register(name, fn, flat):
    if name not in IDS:
        IDS[name] = len(NAMES)
        NAMES.append(name)
    EXTRA[name] = (fn, flat)


def rgb(r, g, b):
    return np.array([r, g, b], np.float32) / 255


def _hash(ix, iy, iz, seed):
    h = (ix * 374761393 + iy * 668265263 + iz * 1274126177 + seed * 1442695041) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1103515245) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF).astype(np.float32) / 65535


def noise(p, scale, seed=0):
    """Value noise on points (N,3); `scale` in cycles per metre, scalar or per axis."""
    q = p * np.asarray(scale, np.float32) + 37.2
    i = np.floor(q).astype(np.int64)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])
                out = out + w * _hash(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return out


def fbm(p, scale, seed=0, octaves=4):
    total, amp, norm, s = 0, 1.0, 0.0, np.asarray(scale, np.float32)
    for k in range(octaves):
        total = total + amp * noise(p, s * 2 ** k, seed + k)
        norm += amp
        amp *= 0.55
    return total / norm


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = t[:, None] if a.ndim == 2 or np.ndim(b) == 2 else t
    return a * (1 - t) + b * t


def scratches(p):
    """Thin random strokes: ridges of noise stretched along three directions."""
    out = 0
    for k, m in enumerate((((1, .3, .2), (-.3, 1, .1), (.1, -.2, 1)), ((.6, .8, 0), (-.8, .6, .2), (.2, -.1, 1)),
                           ((.2, .1, 1), (1, .2, -.2), (-.2, 1, .1)))):
        q = p @ np.array(m, np.float32).T
        line = 1 - step(0.0, 0.035, np.abs(noise(q, (420, 420, 22), 50 + k) - 0.5))
        out = np.maximum(out, line * step(0.58, 0.72, noise(p, 16, 60 + k)))
    return out


def star(x, y, r):
    """The knight's device: an eight-pointed light. Returns coverage."""
    d = np.hypot(x, y) + 1e-9
    a = np.arctan2(x, y)
    long = np.abs(np.cos(a * 2)) ** 14
    short = np.abs(np.sin(a * 2)) ** 14 * 0.55
    reach = r * (0.22 + 0.78 * np.maximum(long, short))
    core = step(r * 0.20, r * 0.17, d)
    ring = step(0.006, 0.002, np.abs(d - r * 0.62))
    return np.maximum(np.maximum(step(reach + 0.003, reach - 0.003, d), ring), core)


def paint(g, ao, baked_normal):
    size = ao.shape[0]
    base = np.zeros((size, size, 3), np.float32)
    rough = np.ones((size, size), np.float32)
    metal = np.zeros((size, size), np.float32)
    height = np.zeros((size, size), np.float32)  # metres
    for name, i in IDS.items():
        mask = g['mat'] == i
        if not mask.any():
            continue
        p, m, loc, wear = g['pos'][mask], g['metres'][mask], g['local'][mask], g['wear'][mask]
        cav = np.clip(1 - ao[mask], 0, 1)
        n = len(p)
        big, mid, fine = fbm(p, 9, 1), fbm(p, 34, 2), noise(p, 260, 3)
        col = np.zeros((n, 3), np.float32)
        r = np.full(n, 0.6, np.float32)
        me = np.zeros(n, np.float32)
        h = np.zeros(n, np.float32)

        if name in EXTRA:
            ctx = SimpleNamespace(p=p, m=m, loc=loc, wear=wear, cav=cav, big=big, mid=mid, fine=fine, n=n,
                                  wh=g['wh'][mask])
            col, r, me, h = EXTRA[name][0](ctx)
        elif name in ('steel', 'rivet', 'brass', 'iron'):
            clean, dark, bright, r0 = {
                'steel': (rgb(176, 178, 182), rgb(128, 124, 120), rgb(228, 230, 234), 0.33),
                'rivet': (rgb(160, 160, 162), rgb(80, 76, 72), rgb(225, 224, 222), 0.32),
                'brass': (rgb(166, 130, 70), rgb(82, 62, 36), rgb(232, 200, 128), 0.36),
                'iron': (rgb(78, 72, 68), rgb(40, 34, 30), rgb(140, 136, 132), 0.55)}[name]
            col[:] = clean
            col = mix(col, dark, step(0.55, 0.85, big) * 0.40)
            col *= (0.93 + 0.14 * mid)[:, None]
            r = r0 + 0.16 * step(0.4, 0.8, mid) + 0.10 * (fine - 0.5)
            me[:] = 1.0
            sc = scratches(p)
            col = mix(col, bright, sc * 0.55)
            r = r - 0.10 * sc
            chip = step(0.35, 0.9, wear * (0.45 + 1.1 * noise(p, 85, 7)))
            col = mix(col, bright, chip * 0.85)
            r = mix(r, np.full(n, 0.24, np.float32), chip)
            # grime pooled where light does not reach
            grime = np.clip(step(0.30, 0.75, cav) * (0.45 + 0.9 * fbm(p, 60, 9)), 0, 1)
            col = mix(col, rgb(38, 29, 21), grime * 0.85)
            r = mix(r, np.full(n, 0.85, np.float32), grime)
            me = me * (1 - 0.7 * grime)
            rust = step(0.70, 0.84, fbm(p, 22, 11)) * step(0.05, 0.3, cav + 0.2 * (fine - 0.5))
            col = mix(col, rgb(104, 56, 30), rust * 0.7)
            r += 0.25 * rust
            me *= 1 - 0.6 * rust
            h = -0.00022 * sc + 0.0004 * (fbm(p, 30, 4, 2) - 0.5) - 0.0006 * step(0.80, 0.9, noise(p, 55, 5))
        elif name == 'mail':
            pitch = 0.0125
            v = m[:, 1] / (pitch * 0.62)
            rowi = np.floor(v)
            u = m[:, 0] / pitch + 0.5 * (rowi % 2)
            dx, dy = (u % 1 - 0.5) * pitch, (v % 1 - 0.5) * pitch * 0.62
            d = np.hypot(dx, dy * 1.25)
            ring = np.clip(1 - np.abs(d - pitch * 0.32) / (pitch * 0.17), 0, 1)
            col = mix(np.tile(rgb(26, 24, 24), (n, 1)), rgb(128, 130, 136), ring)
            col *= (0.7 + 0.6 * mid)[:, None]
            r = 0.45 + 0.25 * big
            me = 0.35 + 0.6 * ring
            h = 0.0022 * np.sqrt(ring)
        elif name in ('cape', 'tabard', 'shield'):
            x, y = loc[:, 0] - 0.5, loc[:, 1]
            paint_ = name == 'shield'
            col[:] = NAVY if name != 'cape' else rgb(24, 56, 98)
            col *= (0.72 + 0.55 * mid)[:, None] * (0.85 + 0.3 * big)[:, None]
            r[:] = 0.42 if paint_ else 0.86
            me[:] = 0.0
            if name == 'cape':
                cm = m - 0.0
                wide = m[:, 0] / np.maximum(loc[:, 0], 1e-4)
                edge = np.minimum(np.minimum(loc[:, 0], 1 - loc[:, 0]) * np.median(wide), m[:, 1] + 0 * cm[:, 1])
                band = step(0.052, 0.048, edge)
                line = step(0.070, 0.066, edge) * step(0.060, 0.064, edge)
                knot = step(0.35, 0.45, np.abs(np.sin((m[:, 0] + m[:, 1]) * 120) * np.sin((m[:, 0] - m[:, 1]) * 120)))
                col = mix(col, ACCENT * 0.74, band * (0.80 + 0.20 * knot) * step(0.010, 0.014, edge))
                col = mix(col, rgb(170, 138, 76), line)
                col = mix(col, rgb(170, 138, 76), step(0.014, 0.010, edge))
                # the light, large on the back: what marks the knight from above
                device = star(x * 0.80, (y - 0.63) * 1.42, 0.19)
                col = mix(col, ACCENT * 0.85, device)
                h = 0.0006 * np.sin(m[:, 0] * 900) * np.sin(m[:, 1] * 900) + 0.0012 * band * knot + 0.0008 * device
            elif name == 'tabard':
                ex = x * 0.21
                edge = np.minimum(0.5 - np.abs(x), y * 2.6) * 0.21
                band = step(0.021, 0.018, edge)
                col = mix(col, ACCENT * 0.85, band * step(0.005, 0.008, edge))
                col = mix(col, rgb(170, 138, 76), step(0.008, 0.005, edge))
                device = star(ex, (y - 0.56) * 0.60, 0.072)
                col = mix(col, ACCENT * 0.92, device)
                h = 0.0006 * np.sin(m[:, 0] * 900) * np.sin(m[:, 1] * 900) + 0.0008 * (band + device)
            else:
                sx, sy = x * 0.39, -0.335 + 0.575 * y
                half = np.where(y > 0.6, 0.195, 0.195 * np.clip(1 - ((0.6 - y) / 0.6) ** 2, 0, 1) ** 0.62)
                edge = np.minimum(half * (1 - 2 * np.abs(x)), (1 - y) * 0.575)
                border = step(0.040, 0.037, edge)
                col = mix(col, ACCENT * 0.88, border)
                col = mix(col, rgb(214, 190, 130), step(0.048, 0.045, edge) * step(0.038, 0.041, edge))
                device = star(sx, sy - 0.035, 0.125)
                col = mix(col, ACCENT, device)
                chevron = step(0.020, 0.016, np.abs(sy + 0.155 + np.abs(sx) * 0.75)) * step(0.040, 0.045, edge)
                col = mix(col, rgb(206, 216, 222), chevron)
                col *= (0.80 + 0.4 * fbm(p, 20, 21))[:, None]
                chips = step(0.55, 0.75, fbm(p, 55, 23) + 0.5 * wear - 0.12)
                col = mix(col, rgb(96, 70, 44), chips)
                sc = scratches(p)
                col = mix(col, rgb(190, 195, 200), sc * 0.4)
                r += 0.3 * chips
                h = 0.0009 * (device + border * 0.6 + chevron) - 0.001 * chips - 0.0004 * sc
            if not paint_:
                col = mix(col, col * 1.7 + 0.02, wear * step(0.4, 0.8, noise(p, 120, 8)) * 0.6)
        elif name == 'plume':
            side = np.abs(loc[:, 0] - 0.5)
            barb = 0.5 + 0.5 * np.sin((m[:, 1] - side * 0.13) * 620 + fbm(p, 60, 24) * 7)    # slanting barbs
            gap = step(0.30, 0.02, barb) * step(0.10, 0.28, side)
            quill = step(0.055, 0.015, side)
            col = mix(np.tile(ACCENT * 0.22, (n, 1)), ACCENT * 0.92, step(0.0, 0.8, loc[:, 1]))
            col = mix(col, rgb(196, 244, 255), step(0.74, 1.0, loc[:, 1]) * 0.5)
            col *= (0.76 + 0.28 * barb)[:, None] * (0.75 + 0.5 * mid)[:, None] * (1 - 0.55 * gap)[:, None]
            col = mix(col, rgb(214, 244, 250), quill * 0.55)
            r[:] = 0.82
            h = 0.0007 * barb + 0.0009 * quill
        elif name == 'leather':
            col[:] = rgb(74, 46, 28)
            col *= (0.6 + 0.8 * big)[:, None]
            crease = step(0.04, 0.0, np.abs(fbm(p, 70, 13, 2) - 0.5))
            col = mix(col, rgb(34, 22, 14), crease * 0.7)
            col = mix(col, rgb(138, 100, 66), step(0.35, 0.9, wear * (0.4 + noise(p, 90, 14))))
            r = 0.52 + 0.3 * mid
            h = 0.0012 * (fbm(p, 190, 15, 2) - 0.5) - 0.0008 * crease
        elif name == 'wood':
            grain = fbm(p, (260, 260, 14), 16, 3)
            col = mix(np.tile(rgb(56, 36, 20), (n, 1)), rgb(116, 82, 48), grain)
            r[:] = 0.68
            h = 0.0012 * (grain - 0.5)
        elif name == 'wrap':
            weave = np.sin(m[:, 0] * 700) * np.sin(m[:, 1] * 700)
            soot = step(0.35, 0.95, loc[:, 1] + 0.5 * (mid - 0.5))
            col = mix(np.tile(rgb(128, 100, 66), (n, 1)), rgb(20, 14, 10), soot)
            col *= (0.7 + 0.6 * mid)[:, None]
            r[:] = 0.9
            h = 0.001 * weave
        else:  # void
            col[:] = rgb(3, 3, 4)

        if name == 'steel':  # boots stay darker than the polished harness above
            col *= (0.62 + 0.38 * step(0.06, 0.45, p[:, 2]))[:, None]
            r += 0.14 * step(0.3, 0.05, p[:, 2])
        # mud and dust picked up near the floor
        dirt = step(0.22, 0.0, p[:, 2]) * (0.10 + 0.6 * fbm(p, 26, 31)) if name != 'void' else np.zeros(n)
        dirt = np.clip(dirt, 0, 0.42).astype(np.float32)
        col = mix(col, rgb(86, 68, 48), dirt * 0.75)
        r = mix(r, np.full(n, 0.9, np.float32), dirt)
        me = me * (1 - dirt * 0.8)
        # a little of the occlusion in the colour so cavities read at game size
        col *= (1 - 0.22 * cav)[:, None]
        base[mask], rough[mask], metal[mask], height[mask] = np.clip(col, 0, 1), np.clip(r, 0.05, 1), np.clip(me, 0, 1), h

    soft = ao.copy()
    for _ in range(2):
        soft = (soft * 2 + np.roll(soft, 1, 0) + np.roll(soft, -1, 0) + np.roll(soft, 1, 1) + np.roll(soft, -1, 1)) / 6
    soft = np.where(np.isin(g['mat'], [IDS['rivet'], IDS['void']]), 1.0, soft)
    orm = np.stack([np.clip(soft * 0.85 + 0.15, 0, 1), rough, metal], 2).astype(np.float32)
    return base, orm, relief(g, height, baked_normal)


def relief(g, height, baked):
    """Adds the painted height field to the baked tangent-space normals."""
    filled = g['mat'] >= 0
    pos = g['pos']
    out = baked * 2 - 1
    slopes = []
    for axis in (1, 0):  # +u is +x, +v is +y in Blender's bottom-up pixels
        span = np.linalg.norm(np.roll(pos, -1, axis) - np.roll(pos, 1, axis), axis=2)
        ok = filled & np.roll(filled, -1, axis) & np.roll(filled, 1, axis) & (span > 1e-6) & (span < 0.02)
        dh = np.roll(height, -1, axis) - np.roll(height, 1, axis)
        slopes.append(np.where(ok, np.clip(dh / np.maximum(span, 1e-6), -1.2, 1.2), 0))
    out[..., 0] -= slopes[0] * out[..., 2]
    out[..., 1] -= slopes[1] * out[..., 2]
    out /= np.maximum(np.linalg.norm(out, axis=2, keepdims=True), 1e-6)
    return (out * 0.5 + 0.5).astype(np.float32)
