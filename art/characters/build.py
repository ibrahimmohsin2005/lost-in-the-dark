"""Builds one explorer: blender -b -P art/characters/build.py -- knight [--draft]"""
import importlib
import json
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import bpy
from mathutils import Vector as V, Matrix
from lib import rig, anim, blend, cape, geom, texture, paint

FLAT = {'steel': ((150, 154, 162), 1, 0.38), 'brass': ((170, 134, 72), 1, 0.4), 'mail': ((96, 98, 104), 0.9, 0.5),
        'leather': ((62, 40, 26), 0, 0.65), 'cape': ((22, 58, 100), 0, 0.85), 'tabard': ((26, 74, 122), 0, 0.85),
        'plume': ((53, 214, 255), 0, 0.8), 'wood': ((78, 52, 30), 0, 0.7), 'iron': ((70, 66, 64), 0.9, 0.6),
        'wrap': ((70, 52, 34), 0, 0.9), 'void': ((4, 4, 5), 0, 1), 'shield': ((24, 66, 112), 0.1, 0.5),
        'rivet': ((175, 176, 180), 1, 0.32)}
SIZE = 2048


def main(name, draft):
    started = time.time()
    who = importlib.import_module(name)
    blend.reset()
    anim.use(getattr(who, 'CLIPS', {}))
    items, flame, flame_bone, base = who.build()

    has_cape = getattr(who, 'cape_shape', None) is not None
    rest_s = loop = None
    if has_cape:
        arm = blend.armature()
        rest, loop = cape.simulate(arm, who.cape_shape, who.COLLIDERS)
        rest_s = cape.smoothed(rest)
        cape.add_bones(rest_s)
        bpy.data.objects.remove(arm)
    arm = blend.armature()
    if has_cape:
        items.append(cape.surface(rest_s, **getattr(who, 'CAPE', {})))
        print(f'cloth {time.time() - started:.0f}s', flush=True)

    low, charts = geom.mesh_all(items, high=False)
    texture.pack(charts, SIZE)
    uvs = texture.atlas_uvs(low, charts)
    obj = blend.mesh_object(name, low, uvs=uvs)
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    print('triangles', tris, flush=True)

    if draft:
        flat = {**FLAT, **{n: v[1] for n, v in paint.EXTRA.items()}}
        order = list(flat)
        for m in order:
            obj.data.materials.append(blend.flat_material(m, *flat[m]))
        keep = [f for f in range(len(low.faces)) if len(set(low.faces[f])) >= 3]
        for poly, f in zip(obj.data.polygons, keep):
            poly.material_index = order.index(low.mats[f])
    else:
        obj.data.materials.append(texture.build(low, charts, uvs, items, obj, SIZE, os.environ.get('BAKE_DIR')))
        print(f'textures {time.time() - started:.0f}s', flush=True)
    blend.skin(obj, arm, low.weights)

    node = blend.link(bpy.data.objects.new('flame', None))
    node.parent, node.parent_type, node.parent_bone = arm, 'BONE', flame_bone
    bpy.context.view_layer.update()
    node.matrix_world = Matrix.Translation(flame)

    # clips: the body from anim.py, the cape from the simulation or a slow sway
    for clip, (fn, seconds) in anim.CLIPS.items():
        n = round(seconds * anim.FPS)
        frames = []
        for f in range(n + 1):
            t = (f % n) / n if clip != 'stuck' else f / n
            body = fn(t)
            if not has_cape:
                pose = body
            elif clip == 'walk':
                grid = cape.smoothed(loop[f], 1)
                pose = {**body, **cape.pose_from(grid, rest_s, body)}
                # the cloth solver is calm at walking pace; add the billow that reads from above
                for c in range(3):
                    for r in range(cape.SEGS):
                        q, o = pose[f'cape_{c}_{r}']
                        wave = math.sin(math.tau * 2 * f / n - r * 1.2 + c * 1.6)
                        pose[f'cape_{c}_{r}'] = (rig.rx(1.5 + (1.0 + 1.6 * r) * wave) @ q, o)
            else:
                sway = 1.0 if clip == 'idle' else 0.4
                pose = dict(body)
                for c in range(3):
                    for r in range(cape.SEGS):
                        a = math.sin(math.tau * (f / n) * (1 if clip == 'idle' else 2) - r * 0.8 + c * 0.5)
                        pose[f'cape_{c}_{r}'] = (rig.rx(sway * 0.7 * a * (r + 1) / 4), V())
            frames.append(pose)
        blend.clip(arm, clip, frames)

    for o in list(bpy.data.objects):
        if o not in (obj, arm, node):
            bpy.data.objects.remove(o)
    for o in (obj,):
        del o['source']
    out = os.path.join(HERE, '..', '..', 'site', 'public', 'assets', 'characters')
    os.makedirs(out, exist_ok=True)
    path = os.path.abspath(os.path.join(out, f'{name}.glb'))
    blend.export(path)
    print(json.dumps({'glb': path, 'triangles': tris, 'bytes': os.path.getsize(path), 'seconds': round(time.time() - started)}))


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    main(args[0] if args else 'knight', '--draft' in args)
