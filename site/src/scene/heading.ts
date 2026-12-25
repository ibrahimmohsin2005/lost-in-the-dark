/**
 * Where each explorer is heading: a diamond in its colour on the stones at the
 * place its network chose, and arrowheads from its feet towards it.
 */
import * as THREE from 'three';
import { uniforms } from '../dungeon/shade';
import { ROBOT_COLOURS, type RobotId } from './robots';

/** Just over the floor, its rubble and the explorers' rings. */
const LIFT = 0.07;
/** Trails of explorers setting off together run side by side, not on top of one another. */
const APART = 0.2;

const VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// Painted over the stones, with a dark edge: light added to torchlit stone washes
// out, and these must be picked out from the back of a room.
const MARK = /* glsl */ `
uniform vec3 uColour; uniform float uTime, uSize; varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float d = abs(p.x) + abs(p.y); // a diamond, so it is never taken for an explorer's ring
  float breathe = 0.9 + 0.1 * sin(uTime * 3.0 + uSize * 9.0);
  float edge = 1.0 - smoothstep(0.07, 0.1, abs(d - 0.74));
  float shadow = 1.0 - smoothstep(0.14, 0.24, abs(d - 0.74));
  float heart = 1.0 - smoothstep(0.17, 0.23, d);
  float glow = pow(max(0.0, 1.0 - d), 1.3) * 0.55;
  float lit = max(edge, heart);
  float a = max(max(lit, shadow * 0.7), glow) * breathe;
  vec3 c = mix(vec3(0.03, 0.02, 0.01), uColour * 1.25, max(lit, glow / 0.55 * (1.0 - shadow)));
  gl_FragColor = vec4(c, a);
  #include <colorspace_fragment>
}`;

// Arrowheads from its feet to the mark, drifting the way it is to go.
const TRAIL = /* glsl */ `
uniform vec3 uColour; uniform float uTime, uLength; varying vec2 vUv;
void main() {
  float along = vUv.x * uLength;
  float cell = fract(along / 0.46 - uTime * 1.6) * 0.46;
  float across = abs(vUv.y - 0.5) * 0.62;
  float d = abs(cell - 0.22 + across * 0.7); // a chevron, pointing on
  float within = 1.0 - smoothstep(0.2, 0.25, across);
  float lit = (1.0 - smoothstep(0.055, 0.085, d)) * within;
  float shadow = (1.0 - smoothstep(0.1, 0.17, d)) * (1.0 - smoothstep(0.24, 0.31, across));
  float ends = smoothstep(0.1, 0.4, along) * smoothstep(0.3, 0.6, uLength - along);
  float a = max(lit, shadow * 0.7) * ends;
  gl_FragColor = vec4(mix(vec3(0.03, 0.02, 0.01), uColour * 1.25, lit), a);
  #include <colorspace_fragment>
}`;

function light(fragment: string, uniformsOf: Record<string, THREE.IUniform>) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, ...uniformsOf },
      vertexShader: VERTEX,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
    }),
  );
  mesh.renderOrder = 4;
  mesh.visible = false;
  return mesh;
}

interface Spot { x: number; z: number }

export function createHeadings(ids: readonly RobotId[]) {
  const object = new THREE.Group();
  const marks = ids.map((id, i) => {
    const uColour = { value: new THREE.Color(ROBOT_COLOURS[id]) };
    // Diamonds of different sizes, so that all show where two choose one place.
    const size = 1.35 + 0.33 * i;
    const pool = light(MARK, { uColour, uSize: { value: size } });
    pool.scale.set(size, 1, size);
    const uLength = { value: 0 };
    const trail = light(TRAIL, { uColour, uLength });
    object.add(pool, trail);
    return { id, pool, trail, uLength, target: null as Spot | null, side: (i - (ids.length - 1) / 2) * APART };
  });

  let only: number | null = null;

  return {
    object,
    /** Shows one explorer's heading alone, or everyone's. */
    solo(slot: number | null) {
      only = slot;
    },
    /** In world units; null when it is going nowhere. */
    aim(slot: number, target: Spot | null) {
      marks[slot]!.target = target;
    },
    /** `from` is where each figure is drawn now. */
    update(from: readonly Spot[]) {
      marks.forEach((m, i) => {
        const to = only === null || only === i ? m.target : null;
        m.pool.visible = m.trail.visible = !!to;
        if (!to) return;
        m.pool.position.set(to.x, LIFT, to.z);
        const dx = to.x - from[i]!.x;
        const dz = to.z - from[i]!.z;
        const length = Math.hypot(dx, dz);
        m.uLength.value = length;
        const side = length ? m.side / length : 0;
        m.trail.position.set(from[i]!.x + dx / 2 - dz * side, LIFT, from[i]!.z + dz / 2 + dx * side);
        m.trail.rotation.y = -Math.atan2(dz, dx);
        m.trail.scale.set(length, 1, 0.62);
      });
    },
    marks: () => marks.map(({ id, pool }) => ({ id, shown: pool.visible, x: pool.position.x, z: pool.position.z })),
    dispose() {
      object.removeFromParent();
      for (const m of marks)
        for (const mesh of [m.pool, m.trail]) {
          mesh.geometry.dispose();
          mesh.material.dispose();
        }
    },
  };
}
