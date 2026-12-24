"""Humanoid skeleton and pose maths, shared by every explorer.

A pose maps bone -> (rotation in armature axes, offset). `matrices(pose)` gives
the rest -> posed matrix of each bone, which is what skinning does."""
from mathutils import Vector as V, Matrix, Quaternion
import math

# name: (parent, head). +x is the figure's left; it faces -y.
BONES = {'root': (None, (0, 0, 0)), 'hips': ('root', (0, 0, 0.96)), 'spine': ('hips', (0, 0, 1.10)),
         'chest': ('spine', (0, 0, 1.26)), 'neck': ('chest', (0, 0.005, 1.57)), 'head': ('neck', (0, 0.005, 1.66)),
         'tabard1': ('hips', (0, -0.16, 1.08)), 'tabard2': ('tabard1', (0, -0.18, 0.80))}
for tag, s in (('L', 1), ('R', -1)):
    BONES.update({
        f'shoulder.{tag}': ('chest', (s * 0.07, 0, 1.49)), f'upperarm.{tag}': (f'shoulder.{tag}', (s * 0.205, 0, 1.485)),
        f'forearm.{tag}': (f'upperarm.{tag}', (s * 0.265, 0.005, 1.20)), f'hand.{tag}': (f'forearm.{tag}', (s * 0.298, -0.005, 0.925)),
        f'thigh.{tag}': ('hips', (s * 0.10, 0, 0.95)), f'shin.{tag}': (f'thigh.{tag}', (s * 0.11, -0.008, 0.515)),
        f'foot.{tag}': (f'shin.{tag}', (s * 0.115, 0.012, 0.09)), f'toe.{tag}': (f'foot.{tag}', (s * 0.117, -0.095, 0.035)),
        f'tasset.{tag}': ('hips', (s * 0.11, -0.08, 1.07))})


def head(name):
    return V(BONES[name][1])


def add_bone(name, parent, position):
    BONES[name] = (parent, tuple(position))


def rx(a): return Quaternion((1, 0, 0), math.radians(a))
def ry(a): return Quaternion((0, 1, 0), math.radians(a))
def rz(a): return Quaternion((0, 0, 1), math.radians(a))


def local(pose, name):
    q, t = pose.get(name, (Quaternion(), V()))
    h = head(name)
    return Matrix.Translation(h + t) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h)


def matrices(pose):
    out = {}

    def get(name):
        if name not in out:
            parent = BONES[name][0]
            out[name] = (get(parent) if parent else Matrix.Identity(4)) @ local(pose, name)
        return out[name]
    for n in BONES:
        get(n)
    return out


def compose(base, extra):
    """`extra` applied on top of `base`, bone by bone."""
    out = dict(base)
    for n, (q, t) in extra.items():
        bq, bt = out.get(n, (Quaternion(), V()))
        out[n] = (q @ bq, t + bt)
    return out


def leg_ik(pose, side, ankle, pitch):
    """Sets thigh, shin and foot so the ankle reaches `ankle` (y, z); knee bends forward."""
    thigh, shin, foot = f'thigh.{side}', f'shin.{side}', f'foot.{side}'
    hip = matrices(pose)[thigh] @ head(thigh)
    a, b = head(shin) - head(thigh), head(foot) - head(shin)
    l1, l2 = math.hypot(a.y, a.z), math.hypot(b.y, b.z)
    ang = lambda y, z: math.atan2(y, -z)
    dy, dz = ankle[0] - hip.y, ankle[1] - hip.z
    d = min(math.hypot(dy, dz), l1 + l2 - 1e-4)
    mid = ang(dy, dz)
    alpha = math.acos(max(-1, min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))))
    beta = math.acos(max(-1, min(1, (l2 * l2 + d * d - l1 * l1) / (2 * l2 * d))))
    t1 = (mid - alpha) - ang(a.y, a.z)
    t2 = (mid + beta) - ang(b.y, b.z) - t1
    pose[thigh] = (Quaternion((1, 0, 0), t1), V())
    pose[shin] = (Quaternion((1, 0, 0), t2), V())
    pose[foot] = (Quaternion((1, 0, 0), math.radians(pitch) - t1 - t2), V())
    pose[f'toe.{side}'] = (rx(-max(0, pitch) * 0.8), V())
    return t1
