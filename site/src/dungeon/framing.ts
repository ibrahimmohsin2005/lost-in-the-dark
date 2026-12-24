/**
 * Where the camera stands. It frames what has been discovered and the explorers,
 * never anything else, so the picture cannot hint at the layout still unknown.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';

const MARGIN = 0.25;
/** The closest the race view goes: this much floor, however little is known. */
const LEAST_X = 13;
const LEAST_Z = 9;

/** The points that must stay in frame: every known cell (`cells`: 1 = shown) and every explorer. */
export function knownPoints(cells: Uint8Array, stands: readonly THREE.Vector3[]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const add = (x0: number, z0: number, x1: number, z1: number, top: number) => {
    for (const x of [x0, x1]) for (const z of [z0, z1]) out.push(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, top, z));
  };
  cells.forEach((shown, i) => {
    if (!shown) return;
    const x = (i % COLS) - COLS / 2;
    const z = Math.floor(i / COLS) - ROWS / 2;
    add(x - MARGIN, z - MARGIN, x + 1 + MARGIN, z + 1 + MARGIN, 1.4);
  });
  // Room over each head for the name tag.
  for (const s of stands) add(s.x - 1.1, s.z - 1.1, s.x + 1.1, s.z + 1.1, 2.7);
  const box = new THREE.Box3().setFromPoints(out);
  const centre = box.getCenter(new THREE.Vector3());
  add(centre.x - LEAST_X / 2, centre.z - LEAST_Z / 2, centre.x + LEAST_X / 2, centre.z + LEAST_Z / 2, 0);
  return out;
}

/** The whole board and its kerb, for the reveal. */
export function boardPoints(): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const x of [-1, 1])
    for (const z of [-1, 1])
      for (const y of [0, 1.6]) out.push(new THREE.Vector3(x * (COLS / 2 + 1.6), y, z * (ROWS / 2 + (z < 0 ? 1.2 : 1.4))));
  return out;
}

export interface Pose {
  position: THREE.Vector3;
  aim: THREE.Vector3;
}

/** The nearest camera, at this angle, that holds every point within `fill` of the picture. */
export function fitPose(
  points: readonly THREE.Vector3[],
  elevation: number,
  azimuth: number,
  fill: number,
  fov: number,
  aspect: number,
): Pose {
  const e = THREE.MathUtils.degToRad(elevation);
  const a = THREE.MathUtils.degToRad(azimuth);
  const back = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);
  const tanY = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const tanX = tanY * aspect;
  const aim = new THREE.Box3().setFromPoints([...points]).getCenter(new THREE.Vector3());
  const p = new THREE.Vector3();
  let distance = 1;
  for (let pass = 0; pass < 8; pass++) {
    distance = 1;
    for (const point of points) {
      p.copy(point).sub(aim);
      distance = Math.max(distance, p.dot(back) + Math.max(Math.abs(p.dot(right)) / (tanX * fill), Math.abs(p.dot(up)) / (tanY * fill)));
    }
    if (pass === 7) break;
    // Slide until the margins left and right, and above and below, are equal.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const point of points) {
      p.copy(point).sub(aim);
      const depth = distance - p.dot(back);
      const x = p.dot(right) / depth;
      const y = p.dot(up) / depth;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    aim.addScaledVector(right, ((x0 + x1) / 2) * distance).addScaledVector(up, ((y0 + y1) / 2) * distance);
  }
  return { position: aim.clone().addScaledVector(back, distance), aim };
}

/** Eases `value` toward `goal`, the same at any frame rate. */
export function glide(value: THREE.Vector3, goal: THREE.Vector3, dt: number, rate = 1.6) {
  value.lerp(goal, 1 - Math.exp(-rate * dt));
}
