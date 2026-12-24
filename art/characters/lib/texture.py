"""Atlas packing, Blender bakes (normal, occlusion) and numpy texture painting."""
import math
import os
import numpy as np
import bpy
from mathutils import Vector as V
from . import blend, geom, paint

PAD = 3


def pack(charts, size):
    """Shelf packing; finds the largest texel density that fits."""
    def attempt(scale):
        rects = []
        for i, c in enumerate(charts):
            if c.mat == 'rivet' and i == 0:
                w, h = 12, 12
            else:
                w, h = max(4, int(c.w * scale * c.density)), max(4, int(c.h * scale * c.density))
            if w + 2 * PAD > size or h + 2 * PAD > size:
                return None
            rects.append((w, h))
        x = y = shelf = 0
        out = [None] * len(charts)
        for i in sorted(range(len(charts)), key=lambda i: -rects[i][1]):
            w, h = rects[i]
            if x + w + 2 * PAD > size:
                x, y, shelf = 0, y + shelf, 0
            shelf = max(shelf, h + 2 * PAD)
            if y + shelf > size:
                return None
            out[i] = (x + PAD, y + PAD, w, h)
            x += w + 2 * PAD
        return out
    lo, hi = 50.0, 3000.0
    for _ in range(24):
        mid = (lo + hi) / 2
        if attempt(mid):
            lo = mid
        else:
            hi = mid
    for c, r in zip(charts, attempt(lo)):
        c.rect = r
    print(f'atlas: {lo:.0f} texels per metre')


def atlas_uvs(mesh, charts, size=2048):
    out = []
    for f, uv in enumerate(mesh.uvs):
        x, y, w, h = charts[mesh.charts[f]].rect
        # half a texel inside the chart
        out.append([((x + 0.5 + u * (w - 1)) / size, (y + 0.5 + v * (h - 1)) / size) for u, v in uv])
    return out


def rasterize(mesh, charts, uvs, size):
    """Per texel: position, chart, local chart coords (0..1 and metres), material, edge wear."""
    pos = np.zeros((size, size, 3), np.float32)
    local = np.zeros((size, size, 2), np.float32)
    metres = np.zeros((size, size, 2), np.float32)
    wear = np.zeros((size, size), np.float32)
    mat = np.full((size, size), -1, np.int16)
    wh = np.zeros((size, size, 2), np.float32)
    for f, face in enumerate(mesh.faces):
        c = charts[mesh.charts[f]]
        m = paint.IDS[mesh.mats[f]]
        for k in range(1, len(face) - 1):
            tri = (0, k, k + 1)
            p = np.array([uvs[f][t] for t in tri]) * size - 0.5
            x0, y0 = np.floor(p.min(0) - 1).astype(int).clip(0, size - 1)
            x1, y1 = np.ceil(p.max(0) + 1).astype(int).clip(0, size - 1)
            (ax, ay), (bx, by), (cx, cy) = p
            det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(det) < 1e-9:
                continue
            xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            l0 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / det
            l1 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / det
            l2 = 1 - l0 - l1
            inside = (l0 >= -0.02) & (l1 >= -0.02) & (l2 >= -0.02)
            if not inside.any():
                continue
            l = np.stack([l0[inside], l1[inside], l2[inside]], 1).astype(np.float32)
            yy, xx = ys[inside], xs[inside]
            pos[yy, xx] = l @ np.array([mesh.verts[face[t]] for t in tri], np.float32)
            lc = l @ np.array([mesh.uvs[f][t] for t in tri], np.float32)
            local[yy, xx] = lc
            metres[yy, xx] = lc * (c.w, c.h)
            wh[yy, xx] = (c.w, c.h)
            wear[yy, xx] = l @ np.array([mesh.wear[face[t]] for t in tri], np.float32)
            mat[yy, xx] = m
    return dict(pos=pos, local=local, metres=metres, wear=wear, mat=mat, wh=wh)


def bake_normal(low, lcharts, uvs, items, size):
    """High to low, each chart moved to its own cell so neighbours cannot bleed in."""
    high, _ = geom.mesh_all(items, high=True)

    def offset(mesh):
        return lambda f: V(((mesh.charts[f] % 18) * 2.5, (mesh.charts[f] // 18) * 2.5, 0))
    keep = lambda mesh: [f for f in range(len(mesh.faces)) if lcharts[mesh.charts[f]].bake]
    a = blend.mesh_object('bake_low', low, keep(low), offset(low), uvs)
    b = blend.mesh_object('bake_high', high, keep(high), offset(high))
    img = blend.image('normal', size, (0.5, 0.5, 1.0))
    blend.bake_material(a, img)
    blend.cycles(1)
    blend.select(a, [b])
    bpy.ops.object.bake(type='NORMAL', use_selected_to_active=True, cage_extrusion=0.012, max_ray_distance=0.03,
                        margin=0, use_clear=False)
    out = blend.pixels(img)
    bpy.data.objects.remove(a)
    bpy.data.objects.remove(b)
    bpy.data.images.remove(img)
    return out


def bake_occlusion(obj, size):
    img = blend.image('ao', size, (1.0, 1.0, 1.0))
    blend.bake_material(obj, img)
    blend.cycles(48)
    world = bpy.context.scene.world or bpy.data.worlds.new('w')
    bpy.context.scene.world = world
    world.light_settings.distance = 0.16
    blend.select(obj)
    bpy.ops.object.bake(type='AO', margin=0, use_clear=False)
    out = blend.pixels(img)[..., 0]
    bpy.data.images.remove(img)
    obj.data.materials.clear()
    return out


def dilate(layers, filled, passes=8):
    """Grows chart borders into the padding so mipmaps do not pick up gaps."""
    filled = filled.copy()
    for _ in range(passes):
        grown = filled.copy()
        for axis, step in ((0, 1), (0, -1), (1, 1), (1, -1)):
            take = np.roll(filled, step, axis) & ~grown
            for a in layers:
                a[take] = np.roll(a, step, axis)[take]
            grown |= take
        filled = grown


def build(low, charts, uvs, items, obj, size, keep_dir=None):
    g = rasterize(low, charts, uvs, size)
    normal = bake_normal(low, charts, uvs, items, size)
    ao = bake_occlusion(obj, size)
    base, orm, normal = paint.paint(g, ao, normal)
    dilate([base, orm, normal], g['mat'] >= 0)
    images = {}
    for name, data, is_data in (('base', base, False), ('orm', orm, True), ('normalmap', normal, True)):
        img = blend.image(name, size, (0, 0, 0), is_data)
        blend.set_pixels(img, data)
        if keep_dir:
            img.filepath_raw = os.path.join(keep_dir, name + '.png')
            img.file_format = 'PNG'
            img.save()
        images[name] = img
    return blend.material(images['base'], images['orm'], images['normalmap'])
