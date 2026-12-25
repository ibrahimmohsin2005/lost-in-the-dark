/**
 * Explorer view: the moves the network chose between, as lines on the floor. The
 * brightness and the figure are the probability it gave each, from the decision
 * the race really made.
 */
import * as THREE from 'three';
import { uniforms } from '../dungeon/shade';

export interface Spot2 { x: number; y: number }

/** The network reports log-probabilities over the moves it was offered. */
export const chances = <T extends Spot2 & { score: number }>(moves: readonly T[]) =>
  moves.map(({ x, y, score }) => ({ x, y, p: Math.exp(score) }));

export function percentOf(p: number): string {
  if (p < 0.005) return 'under 1%';
  if (p > 0.995 && p < 1) return 'over 99%';
  return `${Math.round(p * 100)}%`;
}

/** Which line `at` points at, in screen pixels, or -1. */
export function nearest(lines: readonly { from: Spot2; to: Spot2 }[], at: Spot2, reach = 22): number {
  let best = -1;
  let found = reach;
  lines.forEach(({ from, to }, i) => {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const k = Math.max(0, Math.min(1, ((at.x - from.x) * dx + (at.y - from.y) * dy) / (dx * dx + dy * dy || 1)));
    const gap = Math.hypot(at.x - from.x - k * dx, at.y - from.y - k * dy);
    if (gap < found) [best, found] = [i, gap];
  });
  return best;
}

const MOST = 32;
const HALF = 0.5; // half the breadth of a line's quad
const LIFT = 0.14;

const VERTEX = `varying vec2 vAt; uniform float uLength;
void main() {
  vAt = vec2(uv.x * (uLength + ${(2 * HALF).toFixed(2)}) - ${HALF.toFixed(2)}, (uv.y - 0.5) * ${(2 * HALF).toFixed(2)});
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Painted, with a dark edge, so it reads over torchlit stone as over the dark.
const FRAGMENT = /* glsl */ `
uniform vec3 uColour; uniform float uTime, uLength, uP, uChosen; varying vec2 vAt;
void main() {
  float bright = 0.2 + 0.8 * uP;
  float wide = 0.045 + 0.11 * uP;
  // From just clear of the figure to the place itself.
  float along = clamp(vAt.x, min(0.75, uLength), uLength);
  float line = length(vec2(vAt.x - along, vAt.y));
  float end = length(vec2(vAt.x - uLength, vAt.y));
  float dot_ = 0.13 + 0.13 * uP;
  float run = 0.75 + 0.25 * step(0.5, fract(vAt.x * 1.6 - uTime * 1.4));
  float core = max(1.0 - smoothstep(wide, wide + 0.03, line), 1.0 - smoothstep(dot_, dot_ + 0.04, end));
  float ring = uChosen * (1.0 - smoothstep(0.035, 0.07, abs(end - 0.4)));
  float edge = max(1.0 - smoothstep(wide + 0.07, wide + 0.12, line), 1.0 - smoothstep(dot_ + 0.08, dot_ + 0.14, end));
  float lit = max(core, ring);
  float a = max(lit * (0.45 + 0.55 * bright), edge * 0.75);
  vec3 hot = mix(uColour, vec3(1.0), 0.22 * uP * uP);
  vec3 c = mix(vec3(0.02, 0.012, 0.006), hot * bright * 1.3 * max(run, ring), lit);
  gl_FragColor = vec4(c, a);
  #include <colorspace_fragment>
}`;

export function createCandidates() {
  const object = new THREE.Group();
  const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const lines = Array.from({ length: MOST }, () => {
    const material = new THREE.ShaderMaterial({
      uniforms: { uColour: { value: new THREE.Color() }, uTime: uniforms.uTime, uLength: { value: 1 }, uP: { value: 0 }, uChosen: { value: 0 } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(quad, material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    object.add(mesh);
    return mesh;
  });

  return {
    object,
    /** All in world units on the floor; an empty list takes them away. */
    set(colour: string, from: { x: number; z: number }, moves: readonly { x: number; z: number; p: number; chosen: boolean }[]) {
      // The likelier lie on top.
      const order = [...moves].sort((a, b) => a.p - b.p).slice(-MOST);
      lines.forEach((mesh, i) => {
        const to = order[i];
        mesh.visible = !!to;
        if (!to) return;
        const [dx, dz] = [to.x - from.x, to.z - from.z];
        const length = Math.hypot(dx, dz);
        const u = mesh.material.uniforms;
        u.uColour!.value.set(colour);
        u.uLength!.value = length;
        u.uP!.value = to.p;
        u.uChosen!.value = to.chosen ? 1 : 0;
        mesh.position.set(from.x + dx / 2, LIFT, from.z + dz / 2);
        mesh.rotation.y = -Math.atan2(dz, dx);
        mesh.scale.set(length + 2 * HALF, 1, 2 * HALF);
        mesh.renderOrder = 6 + i / MOST;
      });
    },
    clear() {
      for (const mesh of lines) mesh.visible = false;
    },
    dispose() {
      object.removeFromParent();
      quad.dispose();
      for (const mesh of lines) mesh.material.dispose();
    },
  };
}
