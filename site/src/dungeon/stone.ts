/**
 * The dressed stone every wall is laid from: a chamfered block without the faces
 * nobody can see, followed in the same buffer by a plain box that casts its shadow.
 */
import * as THREE from 'three';
import { lumpy } from './noise';

const R = 0.085;

/** Triangles facing away from the centre, as a flat list of corners. */
function outward(out: number[], ...corners: THREE.Vector3[]) {
  const [a, b, c] = corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const normal = b.clone().sub(a).cross(c.clone().sub(a));
  const mid = a.clone().add(b).add(c);
  for (const v of normal.dot(mid) < 0 ? [a, c, b] : [a, b, c]) out.push(v.x, v.y, v.z);
}

/** `back` keeps the far face too, for stones seen from every side. */
export function chamfered(k: number, back = false) {
  const h = 0.5;
  const i = 0.5 - R;
  /** The corner at signs (x, y, z), as it lies on the face across `axis`. */
  const at = (x: number, y: number, z: number, axis: 0 | 1 | 2) => {
    const v = new THREE.Vector3(x * (axis === 0 ? h : i), y * (axis === 1 ? h : i), z * (axis === 2 ? h : i));
    const push = 1 + 0.1 * lumpy(x * h, y * h, z * h, k * 3.1) + 0.05 * lumpy(y * h, z * h, x * h, k * 7.7);
    return v.multiplyScalar(push);
  };
  const seen: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    outward(seen, a, b, c);
    outward(seen, a, c, d);
  };
  // Three faces: the front (+z) and both ends. Tops are under the next course, backs in the mortar.
  quad(at(-1, -1, 1, 2), at(1, -1, 1, 2), at(1, 1, 1, 2), at(-1, 1, 1, 2));
  for (const x of [-1, 1]) quad(at(x, -1, -1, 0), at(x, -1, 1, 0), at(x, 1, 1, 0), at(x, 1, -1, 0));
  // The chamfers round the front and the top.
  for (const x of [-1, 1]) quad(at(x, -1, 1, 2), at(x, 1, 1, 2), at(x, 1, 1, 0), at(x, -1, 1, 0));
  for (const x of [-1, 1]) quad(at(x, 1, -1, 1), at(x, 1, 1, 1), at(x, 1, 1, 0), at(x, 1, -1, 0));
  quad(at(-1, 1, 1, 2), at(1, 1, 1, 2), at(1, 1, 1, 1), at(-1, 1, 1, 1));
  quad(at(-1, -1, 1, 2), at(1, -1, 1, 2), at(1, -1, 1, 1), at(-1, -1, 1, 1));
  for (const x of [-1, 1]) for (const y of [-1, 1]) outward(seen, at(x, y, 1, 0), at(x, y, 1, 1), at(x, y, 1, 2));
  quad(at(-1, 1, -1, 1), at(1, 1, -1, 1), at(1, 1, 1, 1), at(-1, 1, 1, 1));

  if (back) {
    quad(at(-1, -1, -1, 2), at(1, -1, -1, 2), at(1, 1, -1, 2), at(-1, 1, -1, 2));
    for (const x of [-1, 1]) quad(at(x, -1, -1, 2), at(x, 1, -1, 2), at(x, 1, -1, 0), at(x, -1, -1, 0));
    for (const y of [-1, 1]) quad(at(-1, y, -1, 2), at(1, y, -1, 2), at(1, y, -1, 1), at(-1, y, -1, 1));
    for (const x of [-1, 1]) for (const y of [-1, 1]) outward(seen, at(x, y, -1, 0), at(x, y, -1, 1), at(x, y, -1, 2));
  }

  const shadow: number[] = [];
  const c = (x: number, y: number, z: number) => new THREE.Vector3(x * 0.49, y * 0.49, z * 0.49);
  for (const [a, b, d, e] of [
    [c(-1, 1, -1), c(1, 1, -1), c(1, 1, 1), c(-1, 1, 1)],
    [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)],
    [c(-1, -1, -1), c(1, -1, -1), c(1, 1, -1), c(-1, 1, -1)],
    [c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1)],
    [c(1, -1, -1), c(1, -1, 1), c(1, 1, 1), c(1, 1, -1)],
  ] as const) {
    outward(shadow, a, b, d);
    outward(shadow, a, d, e);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...seen, ...shadow], 3));
  geometry.computeVertexNormals();
  return {
    geometry,
    seen: { start: 0, count: seen.length / 3 },
    shadow: { start: seen.length / 3, count: shadow.length / 3 },
  };
}
