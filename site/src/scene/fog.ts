/**
 * What the robots have discovered, eased in over 400 ms, and the drifting mist
 * over everything else. The surface shaders do the hiding; see materials.ts.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import { LIT_H, LIT_W } from './lights';
import { FIELD, MIST_LAYER, uniforms } from './materials';

export const KNOWN_EASE_MS = 400;
const BURN_MS = 2500;
const MIST_HEIGHT = 0.75; // below the wall tops, so found walls stand out of it

export type Slot = 0 | 1 | 2 | 3;

export interface Fog {
  /** A sheet of mist above unknown ground, which gives the fog its depth. */
  object: THREE.Mesh;
  setKnown(robot: Slot, known: Uint8Array): void;
  setView(mask: [number, number, number, number]): void;
  burnAway(): void;
  /** Advances the easing and the drift; dt is in seconds. */
  update(dt: number): void;
  dispose(): void;
}

/** A texture of one byte per robot, laid over the board. */
export function createFieldTexture(data: Uint8Array): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, LIT_W, LIT_H);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const MIST_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const MIST_FRAGMENT = /* glsl */ `
varying vec3 vWorld;
${FIELD}
void main() {
  float unknown = (1.0 - knownAt(vWorld.xz)) * boardAt(vWorld.xz) * uFog;
  if (unknown < 0.01) discard;
  // Stretched along the drift, so the upper layer reads as wisps over the deeper bank.
  float m = smoothstep(0.46, 0.8, mist(vWorld.xz * vec2(1.2, 1.65) + 11.0));
  gl_FragColor = vec4(vec3(52.0, 74.0, 118.0) / 255.0, m * unknown * unknown * 0.44);
}
`;

export function createFog(): Fog {
  const data = new Uint8Array(LIT_W * LIT_H * 4);
  const target = new Uint8Array(LIT_W * LIT_H * 4);
  const texture = createFieldTexture(data);
  uniforms.uKnown.value = texture;

  const object = new THREE.Mesh(
    new THREE.PlaneGeometry(COLS + 8, ROWS + 8).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: MIST_VERTEX,
      fragmentShader: MIST_FRAGMENT,
      transparent: true,
      depthWrite: false,
    }),
  );
  object.position.y = MIST_HEIGHT;
  object.renderOrder = 2;
  object.layers.set(MIST_LAYER); // the stage's camera decides whether it shows

  let easing = false;
  let burning = false;

  return {
    object,
    setKnown(robot, known) {
      for (let i = 0; i < known.length; i++) target[i * 4 + robot] = known[i] ? 255 : 0;
      easing = true;
    },
    setView(mask) {
      uniforms.uView.value.set(...mask);
    },
    burnAway() {
      burning = true;
    },
    update(dt) {
      uniforms.uTime.value += dt;
      if (burning) {
        uniforms.uBurn.value = Math.min(1, uniforms.uBurn.value + (dt * 1000) / BURN_MS);
        burning = uniforms.uBurn.value < 1;
      }
      if (!easing) return;
      const step = Math.round((255 * dt * 1000) / KNOWN_EASE_MS);
      if (step <= 0) return;
      easing = false;
      for (let i = 0; i < data.length; i++) {
        const want = target[i]!;
        const have = data[i]!;
        if (have === want) continue;
        data[i] = have < want ? Math.min(want, have + step) : Math.max(want, have - step);
        if (data[i] !== want) easing = true;
      }
      texture.needsUpdate = true;
    },
    dispose() {
      object.removeFromParent();
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
      texture.dispose();
      if (uniforms.uKnown.value === texture) uniforms.uKnown.value = null;
      uniforms.uBurn.value = 0;
      uniforms.uView.value.set(1, 1, 1, 1);
    },
  };
}
