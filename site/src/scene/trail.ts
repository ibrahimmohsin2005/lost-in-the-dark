/**
 * The loop a stuck explorer keeps treading, scorched into the stones: brighter
 * with every pass, and gone when it breaks out. Red means stuck and nothing else.
 */
import * as THREE from 'three';
import { uniforms } from '../dungeon/shade';
import type { Spot } from './rubble';

/** The latest places it stood that the loop runs round. */
const KEPT = 6;
const LIFT = 0.06;

const VERTEX = `varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

// A dark scorch round the whole loop, the path itself glowing in it and a ring of
// embers running round: never just added light, which torchlit stone washes out.
const FRAGMENT = /* glsl */ `
uniform float uHeat, uShown, uTime, uReach;
uniform vec2 uSpots[${KEPT}];
uniform vec2 uMiddle;
varying vec3 vWorld;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 p = vWorld.xz;
  float d = 1e3;
  for (int i = 1; i < ${KEPT}; i++) {
    vec2 a = uSpots[i - 1], ab = uSpots[i] - a;
    d = min(d, length(p - a - ab * clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0)));
  }
  float n = noise(p * 6.0) * 0.6 + noise(p * 15.0 - uTime * 1.5) * 0.4;
  float edge = d + (n - 0.5) * 0.28;
  float scorch = 1.0 - smoothstep(uReach - 0.1, uReach + 0.35, edge);
  float around = atan(p.y - uMiddle.y, p.x - uMiddle.x);
  // Comets chasing one another round the rim, faster and longer as it heats.
  float chase = fract(around * 0.4775 - uTime * (0.5 + 0.7 * uHeat));
  float comet = pow(chase, mix(6.0, 2.6, uHeat));
  float rim = 1.0 - smoothstep(0.03, 0.11 + 0.06 * uHeat, abs(edge - uReach));
  // A ring at each end of the way it keeps treading.
  float ends = 0.0;
  for (int i = 0; i < ${KEPT}; i++) ends = max(ends, 1.0 - smoothstep(0.02, 0.09, abs(length(p - uSpots[i]) - 0.42 + (n - 0.5) * 0.18)));
  float heart = 1.0 - smoothstep(0.02, 0.2 + 0.12 * uHeat, edge);
  float cracks = smoothstep(0.66, 0.9, n) * scorch;
  float lit = clamp(rim * (0.3 + comet) + ends * 0.85 + heart * 0.7 + cracks * 0.45 * uHeat, 0.0, 1.0);
  vec3 red = vec3(1.0, 0.035, 0.035);
  vec3 c = mix(vec3(0.075, 0.006, 0.004), red * (0.55 + 1.15 * uHeat), lit);
  c += vec3(1.0, 0.3, 0.07) * (rim * comet * 1.2 + heart * cracks * 0.6) * uHeat * uHeat;
  float a = max(scorch * (0.5 + 0.25 * uHeat), lit * scorch + rim);
  gl_FragColor = vec4(c, clamp(a, 0.0, 1.0) * (0.75 + 0.25 * uHeat) * uShown);
  #include <colorspace_fragment>
}`;

export function createTrail() {
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime, uHeat: { value: 0 }, uShown: { value: 0 }, uReach: { value: 1 },
      uMiddle: { value: new THREE.Vector2() }, uSpots: { value: Array.from({ length: KEPT }, () => new THREE.Vector2()) },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.position.y = LIFT;
  mesh.visible = false;

  const spots: Spot[] = [];
  let heat = 0;
  let shown = 0;

  /** Stretches the patch over the loop, wide enough to show round the figure on it. */
  const lay = () => {
    if (!spots.length) return;
    const u = material.uniforms;
    const xs = spots.map((s) => s.x);
    const zs = spots.map((s) => s.z);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const reach = 1.5 + 0.35 * heat;
    u.uReach!.value = reach;
    u.uMiddle!.value.set((x0 + x1) / 2, (z0 + z1) / 2);
    (u.uSpots!.value as THREE.Vector2[]).forEach((v, i) => {
      const s = spots[Math.min(i, spots.length - 1)]!;
      v.set(s.x, s.z);
    });
    mesh.position.set((x0 + x1) / 2, LIFT, (z0 + z1) / 2);
    mesh.scale.set(x1 - x0 + 2 * (reach + 0.5), 1, z1 - z0 + 2 * (reach + 0.5));
  };

  return {
    object: mesh,
    /** It has arrived at this spot, in world units. */
    walked(spot: Spot) {
      spots.push({ x: spot.x, z: spot.z });
      if (spots.length > KEPT) spots.shift();
      if (heat) lay();
    },
    set(next: number) {
      if (next === heat) return;
      heat = next;
      if (heat) {
        material.uniforms.uHeat!.value = heat;
        lay();
      }
    },
    /** What the screen shows of it: 0 nothing, else how hot. */
    get heat() {
      return shown > 0 ? (material.uniforms.uHeat!.value as number) : 0;
    },
    update(dt: number) {
      shown = Math.max(0, Math.min(1, shown + (heat ? dt / 0.3 : -dt / 0.5)));
      material.uniforms.uShown!.value = shown;
      mesh.visible = shown > 0;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
