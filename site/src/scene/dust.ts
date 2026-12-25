/** Mortar dust, and the brief blaze where stone strikes stone. */
import * as THREE from 'three';
import { stream } from '../dungeon/layout';
import { BOARD, FLASHES, NOISE, uniforms } from '../dungeon/shade';
import { MAP_X, MAP_Z } from '../dungeon/lightmap';

export const PUFFS = 200;
const SPARKS = 160;

// Lit by the fires round it, so it belongs to the hall it is raised in.
const DUST_VERTEX = /* glsl */ `
attribute vec3 aAt; attribute vec3 aLook;
uniform sampler2D uTorchL, uFlameL;
uniform vec4 uFlashes[${FLASHES}];
varying vec2 vUv; varying vec3 vColour; varying float vAlpha, vSeed; varying vec3 vWorld;
void main() {
  vUv = uv - 0.5; vAlpha = aLook.y; vSeed = aLook.z;
  vec2 lp = aAt.xz / vec2(${MAP_X}.0, ${MAP_Z}.0) + 0.5;
  vec3 light = vec3(0.3, 0.27, 0.26) + texture2D(uTorchL, lp).rgb * 1.3 + texture2D(uFlameL, lp).rgb * 0.8;
  for (int i = 0; i < ${FLASHES}; i++) {
    vec3 to = uFlashes[i].xyz - aAt;
    light += vec3(1.0, 0.6, 0.28) * uFlashes[i].w / (1.0 + dot(to, to) * 0.35) * 0.25;
  }
  // Held down by its brightest part, so that orange light does not turn green.
  light *= min(1.0, 1.7 / max(light.r, max(light.g, light.b)));
  vColour = vec3(0.21, 0.17, 0.135) * light;
  float turn = vSeed * 6.28;
  vec2 p = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * aLook.x;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vWorld = aAt + right * p.x + up * p.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
const DUST_FRAGMENT = /* glsl */ `
varying vec2 vUv; varying vec3 vColour; varying float vAlpha, vSeed; varying vec3 vWorld;
${NOISE}
${BOARD}
void main() {
  // Billows with ragged edges and hollows, lit from above.
  vec2 p = vUv * 4.0 + vSeed * 31.0;
  float warp = fbm(p * 0.9);
  float n = fbm(p * 1.7 + warp * 2.2);
  float body = 1.0 - smoothstep(0.1, 0.5, length(vUv) + (warp - 0.5) * 0.45);
  float a = body * smoothstep(0.24, 0.72, n) * 1.35 * vAlpha;
  a *= smoothstep(0.05, 0.6, knownAt(vWorld.xz));
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColour * (0.35 + 1.1 * smoothstep(0.3, 0.8, n)) * (0.85 + 0.9 * vUv.y), a);
}`;

const BLAZE_VERTEX = /* glsl */ `
uniform vec4 uFlashes[${FLASHES}];
attribute float aWhich;
varying vec2 vUv; varying float vPower; varying vec3 vWorld;
void main() {
  vec4 f = uFlashes[int(aWhich)];
  vUv = uv - 0.5; vPower = f.w;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 world = f.xyz + (right * position.x + up * position.y * 0.62) * (f.w > 0.0 ? 5.0 + 7.0 / (1.0 + f.w) : 0.0);
  vWorld = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const BLAZE_FRAGMENT = /* glsl */ `
varying vec2 vUv; varying float vPower; varying vec3 vWorld;
${BOARD}
void main() {
  float d = length(vUv) * 2.0;
  float a = pow(max(1.0 - d, 0.0), 2.4) * vPower;
  // Masked by the ground seen through it, at about the height of a wall's middle.
  vec3 ray = vWorld - cameraPosition;
  a *= smoothstep(0.05, 0.6, knownAt(cameraPosition.xz + ray.xz * ((0.6 - cameraPosition.y) / ray.y)));
  gl_FragColor = vec4(vec3(1.0, 0.52, 0.18) * a * 0.24, 1.0);
}`;

// Splinters struck off hot: short streaks, each drawn along the way it flies.
const SPARK_VERTEX = /* glsl */ `
attribute vec3 aAt, aWay; attribute float aLife;
varying vec2 vUv; varying float vLife; varying vec3 vWorld;
void main() {
  vUv = uv - 0.5; vLife = aLife;
  vec3 along = aWay * 0.045;
  float len = length(along) + 0.07;
  vec3 dir = normalize(aWay + vec3(1e-5));
  vec3 side = normalize(cross(dir, cameraPosition - aAt));
  vWorld = aAt + dir * position.x * len + side * position.y * 0.075;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
const SPARK_FRAGMENT = /* glsl */ `
varying vec2 vUv; varying float vLife; varying vec3 vWorld;
${BOARD}
void main() {
  float a = (1.0 - smoothstep(0.15, 0.5, abs(vUv.y))) * (1.0 - smoothstep(0.2, 0.5, abs(vUv.x))) * vLife * smoothstep(0.05, 0.6, knownAt(vWorld.xz));
  gl_FragColor = vec4(mix(vec3(1.0, 0.32, 0.04), vec3(1.0, 0.82, 0.45), vLife * vLife) * a * 2.6, 1.0);
}`;

interface Spark {
  age: number;
  life: number;
  at: THREE.Vector3;
  way: THREE.Vector3;
}

interface Puff {
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  grow: number;
  alpha: number;
  seed: number;
}

/** A quad drawn many times. */
function quads(count: number) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.setAttribute('uv', quad.getAttribute('uv'));
  geometry.instanceCount = count;
  return geometry;
}

export function createDust() {
  const object = new THREE.Group();
  const geometry = quads(0);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 3), 3);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 3), 3);
  geometry.setAttribute('aAt', at);
  geometry.setAttribute('aLook', look);
  const shared = { uTorchL: uniforms.uTorchL, uFlameL: uniforms.uFlameL, uFlashes: uniforms.uFlashes, uSoft: uniforms.uSoft };
  const material = new THREE.ShaderMaterial({ uniforms: shared, vertexShader: DUST_VERTEX, fragmentShader: DUST_FRAGMENT, transparent: true, depthWrite: false });
  const cloud = new THREE.Mesh(geometry, material);
  cloud.frustumCulled = false;
  cloud.renderOrder = 8;

  const blazeGeometry = quads(FLASHES);
  blazeGeometry.setAttribute('aWhich', new THREE.InstancedBufferAttribute(Float32Array.from({ length: FLASHES }, (_, i) => i), 1));
  const blazeMaterial = new THREE.ShaderMaterial({ uniforms: { uFlashes: uniforms.uFlashes, uSoft: uniforms.uSoft }, vertexShader: BLAZE_VERTEX, fragmentShader: BLAZE_FRAGMENT, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const blaze = new THREE.Mesh(blazeGeometry, blazeMaterial);
  blaze.frustumCulled = false;
  blaze.renderOrder = 9;
  blaze.visible = false;
  const sparkGeometry = quads(0);
  const sparkAt = new THREE.InstancedBufferAttribute(new Float32Array(SPARKS * 3), 3);
  const sparkWay = new THREE.InstancedBufferAttribute(new Float32Array(SPARKS * 3), 3);
  const sparkLife = new THREE.InstancedBufferAttribute(new Float32Array(SPARKS), 1);
  sparkGeometry.setAttribute('aAt', sparkAt);
  sparkGeometry.setAttribute('aWay', sparkWay);
  sparkGeometry.setAttribute('aLife', sparkLife);
  const sparkMaterial = new THREE.ShaderMaterial({ uniforms: { uSoft: uniforms.uSoft }, vertexShader: SPARK_VERTEX, fragmentShader: SPARK_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const sparkles = new THREE.Mesh(sparkGeometry, sparkMaterial);
  sparkles.frustumCulled = false;
  sparkles.renderOrder = 10;
  sparkles.visible = false;
  object.add(cloud, blaze, sparkles);
  const sparks: Spark[] = [];
  let nextSpark = 0;

  const puffs: Puff[] = [];
  let next = 0;
  let nextFlash = 0;
  const random = stream(4242);
  /** Each light's strength as struck, and how long ago. */
  const lights = uniforms.uFlashes.value.map(() => ({ power: 0, age: 0 }));
  const out = () => uniforms.uFlashes.value.forEach((v, i) => ((v.w = 0), (lights[i]!.power = 0)));
  out();
  let glow = true;

  return {
    object,
    /** One puff at (x, y, z), moving at (vx, vy, vz). */
    puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, alpha: number) {
      puffs[next] = { age: 0, life: life * (0.75 + random() * 0.5), x, y, z, vx, vy, vz, size, grow: size * (1.2 + random()), alpha, seed: random() };
      next = (next + 1) % PUFFS;
    },
    spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number) {
      if (!glow) return;
      sparks[nextSpark] = { age: 0, life, at: new THREE.Vector3(x, y, z), way: new THREE.Vector3(vx, vy, vz) };
      nextSpark = (nextSpark + 1) % SPARKS;
    },
    flash(x: number, y: number, z: number, power: number) {
      uniforms.uFlashes.value[nextFlash]!.set(x, y, z, power);
      lights[nextFlash] = { power, age: 0 };
      nextFlash = (nextFlash + 1) % FLASHES;
    },
    /** The bright bloom round a strike, dropped on a slow machine; its light stays. */
    setGlow(on: boolean) {
      glow = on;
    },
    clear() {
      puffs.length = next = sparks.length = nextSpark = 0;
    },
    update(dt: number) {
      let strength = 0;
      uniforms.uFlashes.value.forEach((v, i) => {
        const light = lights[i]!;
        if (!light.power) return;
        light.age += dt;
        v.w = light.power * Math.exp(-6 * light.age);
        if (v.w < 0.03) v.w = light.power = 0;
        strength += v.w;
      });
      blaze.visible = glow && strength > 0;
      let alive = 0;
      const drag = Math.exp(-2.8 * dt);
      for (const p of puffs) {
        p.age += dt;
        if (p.age >= p.life) continue;
        const k = p.age / p.life;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vx *= drag;
        p.vz *= drag;
        p.vy = p.vy * drag + 0.25 * dt;
        const size = p.size + p.grow * (1 - (1 - k) * (1 - k));
        at.setXYZ(alive, p.x, Math.max(p.y, size * 0.22), p.z);
        look.setXYZ(alive, size, p.alpha * Math.min(1, p.age * 25) * (1 - k) * (1 - k * 0.5), p.seed);
        alive++;
      }
      if (!alive) puffs.length = next = 0;
      geometry.instanceCount = alive;
      cloud.visible = alive > 0;
      at.needsUpdate = look.needsUpdate = true;
      let flying = 0;
      for (const s of sparks) {
        s.age += dt;
        if (s.age >= s.life) continue;
        s.way.y -= 14 * dt;
        s.at.addScaledVector(s.way, dt);
        // Off the flags once, losing most of its speed.
        if (s.at.y < 0.05) {
          s.at.y = 0.05;
          s.way.set(s.way.x * 0.5, Math.abs(s.way.y) * 0.3, s.way.z * 0.5);
        }
        sparkAt.setXYZ(flying, s.at.x, s.at.y, s.at.z);
        sparkWay.setXYZ(flying, s.way.x, s.way.y, s.way.z);
        sparkLife.setX(flying++, 1 - s.age / s.life);
      }
      if (!flying) sparks.length = nextSpark = 0;
      sparkGeometry.instanceCount = flying;
      sparkles.visible = glow && flying > 0;
      sparkAt.needsUpdate = sparkWay.needsUpdate = sparkLife.needsUpdate = true;
      return { dust: alive, flash: strength };
    },
    dispose() {
      out();
      object.removeFromParent();
      geometry.dispose();
      material.dispose();
      blazeGeometry.dispose();
      blazeMaterial.dispose();
      sparkGeometry.dispose();
      sparkMaterial.dispose();
    },
  };
}
