"""A heavy cloak: draped and walked with Blender cloth, then baked to bone chains."""
import math
import bpy
from mathutils import Vector as V, Matrix, Quaternion
from . import rig, anim, blend
from .geom import Surface, smooth

NU, NV = 16, 22
COLS, SEGS = (2, 8, 14), 4


def colliders(arm, capsules):
    verts, faces, weights = [], [], []
    for a, b, r, bone in capsules:
        a, b = V(a), V(b)
        d = (b - a).normalized()
        s = d.orthogonal().normalized()
        t = d.cross(s)
        base = len(verts)
        rings = [(-r, 0.01), (-r * 0.6, r * 0.8), (0, r), ((b - a).length, r), ((b - a).length + r * 0.6, r * 0.8), ((b - a).length + r, 0.01)]
        for h, rad in rings:
            for k in range(14):
                q = math.tau * k / 14
                verts.append(a + d * h + (s * math.cos(q) + t * math.sin(q)) * rad)
                weights.append(bone)
        for j in range(len(rings) - 1):
            for k in range(14):
                i, i1 = base + j * 14 + k, base + j * 14 + (k + 1) % 14
                faces.append([i, i1, i1 + 14, i + 14])
    verts.append(V((-3, -3, 0)))
    verts.append(V((3, -3, 0)))
    verts.append(V((3, 3, 0)))
    verts.append(V((-3, 3, 0)))
    weights += ['root'] * 4
    n = len(verts)
    faces.append([n - 4, n - 3, n - 2, n - 1])
    data = bpy.data.meshes.new('body')
    data.from_pydata(verts, [], faces)
    obj = blend.link(bpy.data.objects.new('body', data))
    obj['source'] = list(range(len(verts)))
    blend.skin(obj, arm, [{w: 1.0} for w in weights])
    mod = obj.modifiers.new('collide', 'COLLISION')
    obj.collision.thickness_outer = 0.012
    obj.collision.cloth_friction = 6
    return obj


def cloth(arm, points, frames, gravity=(0, 0, -9.81)):
    """Simulates the grid `points[j][i]` over `frames` scene frames, yielding each."""
    verts = [p for row in points for p in row]
    faces = []
    for j in range(NV):
        for i in range(NU):
            a = j * (NU + 1) + i
            faces.append([a, a + 1, a + NU + 2, a + NU + 1])
    data = bpy.data.meshes.new('cloth')
    data.from_pydata(verts, [], faces)
    obj = blend.link(bpy.data.objects.new('cloth', data))
    obj['source'] = list(range(len(verts)))
    blend.skin(obj, arm, [{'chest': 1.0}] * len(verts))
    pin = obj.vertex_groups.new(name='pin')
    pin.add([NV * (NU + 1) + i for i in range(NU + 1)], 1.0, 'REPLACE')
    m = obj.modifiers.new('cloth', 'CLOTH')
    s = m.settings
    s.quality, s.mass, s.air_damping = 9, 0.45, 3.0
    s.tension_stiffness = s.compression_stiffness = 40
    s.shear_stiffness, s.bending_stiffness = 20, 6.0
    s.vertex_group_mass = 'pin'
    m.collision_settings.distance_min = 0.014
    m.collision_settings.use_self_collision = True
    m.collision_settings.self_distance_min = 0.008
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    scene = bpy.context.scene
    scene.gravity = gravity
    scene.frame_start, scene.frame_end = 1, frames
    out = []
    for f in range(1, frames + 1):
        scene.frame_set(f)
        ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
        out.append([[ev.vertices[j * (NU + 1) + i].co.copy() for i in range(NU + 1)] for j in range(NV + 1)])
    bpy.data.objects.remove(obj)
    return out


def key_body(arm, poses):
    """Keys one pose per scene frame, starting at frame 1."""
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = bpy.data.actions.new('sim')
    previous = {}
    for f, pose in enumerate(poses, 1):
        blend.apply_pose(arm, pose, f, previous)
    return ad.action


def unkey(arm):
    action = arm.animation_data.action
    arm.animation_data.action = None
    bpy.data.actions.remove(action)
    blend.apply_pose(arm, {})


def simulate(arm, shape, capsules):
    """Returns (draped rest grid, walk cycle of grids). `shape(u, v)` seeds it."""
    body = colliders(arm, capsules)
    start = [[shape(i / NU, j / NV) for i in range(NU + 1)] for j in range(NV + 1)]
    idle = anim.idle(0.0)
    ramp = lambda k, pose: {n: (Quaternion().slerp(q, k), t * k) for n, (q, t) in pose.items()}
    key_body(arm, [ramp(smooth(1, 25, f), idle) for f in range(1, 81)])
    rest_posed = cloth(arm, start, 80)[-1]
    unkey(arm)
    # back into bind space: the grid follows the chest
    inv = rig.matrices(idle)['chest'].inverted()
    rest = [[inv @ p for p in row] for row in rest_posed]

    n = anim.FPS
    poses = []
    for f in range(20):
        k = smooth(0, 16, f)
        walk = anim.walk(0.0)
        poses.append({name: (walk.get(name, (Quaternion(), V()))[0] * k + Quaternion() * (1 - k),
                             walk.get(name, (Quaternion(), V()))[1] * k) for name in rig.BONES})
    poses += [anim.walk((f % n) / n) for f in range(n * 4)]
    key_body(arm, poses)
    frames = cloth(arm, rest, len(poses), gravity=(0, 2.3, -9.81))
    unkey(arm)
    bpy.data.objects.remove(body)
    bpy.context.scene.gravity = (0, 0, -9.81)
    last, prev = frames[20 + n * 3:], frames[20 + n * 2:20 + n * 3]
    loop = [[[last[f][j][i].lerp(prev[f][j][i], f / n) for i in range(NU + 1)] for j in range(NV + 1)] for f in range(n)]
    loop.append(loop[0])
    return rest, loop


def smoothed(grid, passes=1):
    for _ in range(passes):
        out = [row[:] for row in grid]
        for j in range(1, NV):
            for i in range(NU + 1):
                a, b = grid[j - 1][i] + grid[j + 1][i], grid[j][max(0, i - 1)] + grid[j][min(NU, i + 1)]
                out[j][i] = grid[j][i] * 0.5 + (a + b) * 0.125
        grid = out
    return grid


def rows():
    """Grid row of each joint, shoulders first."""
    return [round(NV * (1 - k / SEGS)) for k in range(SEGS + 1)]


def add_bones(rest):
    for c, i in enumerate(COLS):
        parent = 'chest'
        for r in range(SEGS):
            name = f'cape_{c}_{r}'
            rig.add_bone(name, parent, rest[rows()[r]][i])
            parent = name


def surface(rest, mat='cape', rim_mat='brass', rim_r=0.0055, hem=None):
    """`hem(u)` in 0..1 of the cloth's length is cut away from the bottom (ragged hems)."""
    def fn(u, v):
        if hem:
            v = v + hem(u) * (1 - v)
        x, y = min(NU - 1e-9, max(0, u * NU)), min(NV - 1e-9, max(0, v * NV))
        i, j = int(x), int(y)
        a, b = x - i, y - j
        return (rest[j][i].lerp(rest[j][i + 1], a)).lerp(rest[j + 1][i].lerp(rest[j + 1][i + 1], a), b)
    lookup = {}
    for j in range(NV + 1):
        for i in range(NU + 1):
            lookup[tuple(round(c, 5) for c in fn(i / NU, j / NV))] = (i / NU, j / NV)

    def weights(p):
        key = tuple(round(c, 5) for c in p)
        u, v = lookup.get(key) or min(lookup.items(), key=lambda kv: (V(kv[0]) - p).length_squared)[1]
        # across the three chains
        x = min(2.0, max(0.0, (u * NU - COLS[0]) / (COLS[1] - COLS[0])))
        c0 = min(1, int(x))
        across = {c0: 1 - (x - c0), c0 + 1: x - c0}
        d = (1 - v) * SEGS - 0.5
        r0 = max(0, min(SEGS - 1, int(math.floor(d))))
        r1 = min(SEGS - 1, r0 + 1)
        t = min(1.0, max(0.0, d - r0))
        down = {r0: 1 - t}
        down[r1] = down.get(r1, 0) + t
        held = smooth(0.86, 0.99, v)
        out = {'chest': held} if held else {}
        for c, wc in across.items():
            for r, wr in down.items():
                if wc * wr > 0:
                    out[f'cape_{c}_{r}'] = out.get(f'cape_{c}_{r}', 0) + wc * wr * (1 - held)
        return out
    return Surface(fn, NU, NV, mat, weights, lambda p: V((0, p.y - 0.5, p.z)), lip=0, wear_edges=False,
                   density=0.9, tag='cape', rim=('v0',) if rim_mat else (), rim_r=rim_r, rim_mat=rim_mat)


def _basis(down, across):
    d = down.normalized()
    a = (across - d * across.dot(d)).normalized()
    return Matrix((a, d, a.cross(d))).transposed()


def pose_from(grid, rest, body):
    """Bone rotations that lay the chains along the simulated grid."""
    mats = rig.matrices(body)
    pose = {}
    joints = rows()
    for c, i in enumerate(COLS):
        parent = mats['chest']
        for r in range(SEGS):
            j0, j1 = joints[r], joints[r + 1]
            mid = (j0 + j1) // 2
            left, right = max(0, i - 3), min(NU, i + 3)
            p0, q0 = rest[j0][i], grid[j0][i]
            fp = _basis(rest[j1][i] - p0, rest[mid][right] - rest[mid][left])
            fq = _basis(grid[j1][i] - q0, grid[mid][right] - grid[mid][left])
            s = Matrix.Translation(q0) @ (fq @ fp.transposed()).to_4x4() @ Matrix.Translation(-p0)
            rel = parent.inverted() @ s
            pose[f'cape_{c}_{r}'] = (rel.to_quaternion(), rel @ p0 - p0)
            parent = s
    return pose
