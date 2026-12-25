/**
 * The reveal's trails: every way each explorer walked, drawn out at one speed for
 * all, so that whoever walked least is seen to be done first.
 */
import * as THREE from 'three';
import { uniforms } from '../dungeon/shade';

interface Point { x: number; y: number }

export function lengthOf(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  return length;
}

/** How much of a way is drawn when `distance` has been drawn of every way. */
export const drawn = (points: readonly Point[], distance: number) => Math.min(distance, lengthOf(points));

const HALF = 0.21; // world units, the dark edge included
const APART = 0.17;

const VERTEX = /* glsl */ `
attribute vec2 aLocal; attribute vec2 aSegment;
varying vec2 vLocal, vSegment;
void main() {
  vLocal = aLocal; vSegment = aSegment;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColour; uniform float uDrawn, uTime; varying vec2 vLocal, vSegment;
void main() {
  float reach = min(vSegment.y, uDrawn - vSegment.x);
  if (reach <= 0.0) discard;
  float d = length(vec2(vLocal.x - clamp(vLocal.x, 0.0, reach), vLocal.y));
  float behind = max(uDrawn - vSegment.x - vLocal.x, 0.0);
  float fresh = exp(-behind * 0.55);
  float core = 1.0 - smoothstep(0.075, 0.105, d);
  float edge = 1.0 - smoothstep(0.15, ${HALF}, d);
  float a = max(core, edge * 0.7);
  if (a < 0.01) discard;
  // Sparks of light running the way it went.
  float run = pow(fract((vSegment.x + vLocal.x) * 0.22 - uTime * 0.9), 6.0);
  vec3 c = mix(vec3(0.02, 0.012, 0.006), uColour * (0.8 + run * 0.7) + vec3(fresh * 0.55), core);
  gl_FragColor = vec4(c, a);
  #include <colorspace_fragment>
}`;

function ribbon(points: readonly THREE.Vector2[], offset: number, height: number) {
  const position: number[] = [];
  const local: number[] = [];
  const segment: number[] = [];
  const index: number[] = [];
  let before = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const length = a.distanceTo(b);
    if (length < 1e-4) continue;
    const [ux, uz] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const base = position.length / 3;
    for (const [along, across] of [[-HALF, -HALF], [length + HALF, -HALF], [length + HALF, HALF], [-HALF, HALF]] as const) {
      position.push(a.x + offset + ux * along - uz * across, height, a.y + offset + uz * along + ux * across);
      local.push(along, across);
      segment.push(before, length);
    }
    index.push(base, base + 2, base + 1, base, base + 3, base + 2);
    before += length;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aLocal', new THREE.Float32BufferAttribute(local, 2));
  geometry.setAttribute('aSegment', new THREE.Float32BufferAttribute(segment, 2));
  geometry.setIndex(index);
  return geometry;
}

/** A soft bright bead at the tip of a trail. */
function bead(colour: THREE.Color) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uColour: { value: colour } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uColour; varying vec2 vUv;
void main() { float d = length(vUv) * 2.0; float a = pow(max(1.0 - d, 0.0), 2.0); gl_FragColor = vec4(mix(uColour, vec3(1.0), smoothstep(0.55, 1.0, 1.0 - d)) * a * 2.2, 1.0); }`,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  return mesh;
}

/** `ways` are in world units on the floor (x, z). */
export function createRoutes(ways: readonly { colour: string; points: readonly Point[] }[]) {
  const object = new THREE.Group();
  const trails = ways.map(({ colour, points }, i) => {
    const flat = points.map((p) => new THREE.Vector2(p.x, p.y));
    const offset = (i - (ways.length - 1) / 2) * APART;
    const material = new THREE.ShaderMaterial({
      uniforms: { uColour: { value: new THREE.Color(colour) }, uDrawn: { value: 0 }, uTime: uniforms.uTime },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(ribbon(flat, offset, 0.12), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7 + i * 0.01;
    const head = bead(new THREE.Color(colour));
    head.visible = false;
    object.add(mesh, head);
    return { flat, offset, material, mesh, head, length: lengthOf(points) };
  });

  return {
    object,
    longest: Math.max(0, ...trails.map((t) => t.length)),
    draw(distance: number) {
      for (const t of trails) {
        t.material.uniforms.uDrawn!.value = distance;
        // The bead runs at the tip until the way is done.
        t.head.visible = distance > 0 && distance < t.length;
        if (!t.head.visible) continue;
        let left = distance;
        for (let i = 1; i < t.flat.length; i++) {
          const [a, b] = [t.flat[i - 1]!, t.flat[i]!];
          const length = a.distanceTo(b);
          if (left <= length) {
            const k = length ? left / length : 0;
            t.head.position.set(a.x + (b.x - a.x) * k + t.offset, 0.13, a.y + (b.y - a.y) * k + t.offset);
            break;
          }
          left -= length;
        }
      }
    },
    dispose() {
      object.removeFromParent();
      for (const t of trails) {
        t.mesh.geometry.dispose();
        t.material.dispose();
        t.head.geometry.dispose();
        t.head.material.dispose();
      }
    },
  };
}
