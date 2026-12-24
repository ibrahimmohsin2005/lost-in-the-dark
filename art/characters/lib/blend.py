"""The Blender side: scene objects, skeleton, baking and clips."""
import math
import bpy
from mathutils import Vector as V, Matrix, Quaternion
from . import rig, anim


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = anim.FPS


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mesh_object(name, mesh, faces=None, offset=None, uvs=None):
    """`faces`: indices to keep. `offset(face)` moves that face's chart apart for baking."""
    keep = range(len(mesh.faces)) if faces is None else faces
    index, verts, polys, loops = {}, [], [], []
    for f in keep:
        off = offset(f) if offset else None
        poly = []
        for i in mesh.faces[f]:
            key = (i, mesh.charts[f]) if offset else i
            if key not in index:
                index[key] = len(verts)
                verts.append((mesh.verts[i] + off if offset else mesh.verts[i], i))
            poly.append(index[key])
        if len(set(poly)) < 3:
            continue
        polys.append(poly)
        loops.append(f)
    data = bpy.data.meshes.new(name)
    data.from_pydata([v for v, _ in verts], [], polys)
    if uvs:
        layer = data.uv_layers.new(name='atlas')
        flat = [c for f in loops for uv in uvs[f] for c in uv]
        layer.data.foreach_set('uv', flat)
    for p in data.polygons:
        p.use_smooth = True
    data.set_sharp_from_angle(angle=math.radians(52))
    obj = link(bpy.data.objects.new(name, data))
    obj['source'] = [i for _, i in verts]
    return obj


def armature():
    data = bpy.data.armatures.new('rig')
    arm = link(bpy.data.objects.new('rig', data))
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    for name, (parent, pos) in rig.BONES.items():
        b = data.edit_bones.new(name)
        b.head = V(pos)
        b.tail = V(pos) + V((0, 0.06, 0))  # along +y: the rest rotation is identity
        b.roll = 0
        if parent:
            b.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    return arm


def skin(obj, arm, weights):
    """`weights[i]` = {bone: w} for source vertex i; at most four, normalised."""
    groups = {}
    for v, src in enumerate(obj['source']):
        w = sorted(weights[src].items(), key=lambda kv: -kv[1])[:4]
        total = sum(x for _, x in w)
        for bone, x in w:
            if x / total > 0.002:
                groups.setdefault(bone, []).append((v, x / total))
    for bone, items in groups.items():
        g = obj.vertex_groups.new(name=bone)
        for v, x in items:
            g.add([v], x, 'REPLACE')
    obj.parent = arm
    obj.modifiers.new('rig', 'ARMATURE').object = arm


def apply_pose(arm, pose, frame=None, previous=None):
    for pb in arm.pose.bones:
        q, t = pose.get(pb.name, (Quaternion(), V()))
        q = q.copy()
        if previous is not None:
            if pb.name in previous:
                q.make_compatible(previous[pb.name])
            previous[pb.name] = q
        pb.rotation_quaternion = q
        pb.location = t
        if frame is not None:
            pb.keyframe_insert('rotation_quaternion', frame=frame)
            pb.keyframe_insert('location', frame=frame)


def clip(arm, name, frames):
    """Bakes a list of poses as one glTF animation."""
    ad = arm.animation_data or arm.animation_data_create()
    action = bpy.data.actions.new(name)
    ad.action = action
    previous = {}
    for i, pose in enumerate(frames):
        apply_pose(arm, pose, i, previous)
    ad.action = None
    track = ad.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, 0, action)
    strip.name = name
    track.mute = True
    apply_pose(arm, {})


def cycles(samples):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = samples
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        scene.cycles.device = 'GPU'
    except Exception as err:
        print('baking on CPU:', err)


def bake_material(obj, image):
    mat = bpy.data.materials.new('bake')
    mat.use_nodes = True
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = image
    mat.node_tree.nodes.active = node
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def image(name, size, fill, data=True):
    img = bpy.data.images.new(name, size, size, alpha=False)
    if data:
        img.colorspace_settings.name = 'Non-Color'
    img.generated_color = (*fill, 1)
    return img


def select(active, others=()):
    bpy.ops.object.select_all(action='DESELECT')
    for o in others:
        o.select_set(True)
    active.select_set(True)
    bpy.context.view_layer.objects.active = active


def pixels(img):
    import numpy as np
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(h, w, 4)[..., :3].copy()


def set_pixels(img, rgb):
    import numpy as np
    h, w = rgb.shape[:2]
    a = np.ones((h, w, 4), dtype=np.float32)
    a[..., :3] = rgb
    img.pixels.foreach_set(a.ravel())
    img.pack()


def material(base, orm, normal):
    mat = bpy.data.materials.new('explorer')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']

    def tex(img):
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = img
        return n
    nt.links.new(tex(base).outputs['Color'], bsdf.inputs['Base Color'])
    t = tex(orm)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(t.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(tex(normal).outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    group = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    group.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    g = nt.nodes.new('ShaderNodeGroup')
    g.node_tree = group
    nt.links.new(sep.outputs['Red'], g.inputs['Occlusion'])
    mat.use_backface_culling = False
    return mat


def flat_material(name, colour, metal, rough):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    b = mat.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*[(c / 255) ** 2.2 for c in colour], 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    mat.use_backface_culling = False
    return mat


def export(path, quality=90):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=False,
                              export_image_format='WEBP', export_image_quality=quality,
                              export_animation_mode='NLA_TRACKS', export_force_sampling=True,
                              export_optimize_animation_size=True, export_def_bones=False, export_morph=False,
                              export_cameras=False, export_lights=False)
