/** Fire: flame tongues, their halos, rising embers and thin smoke, all as billboards. */
import * as THREE from 'three';
import { BOARD, NOISE, uniforms } from './shade';

export interface Flame {
  x: number;
  y: number;
  z: number;
  size: number;
  colour: THREE.Color;
  /** A hotter heart in its own colour; by default a warm white. */
  core?: THREE.Color;
}

const VERTEX = /* glsl */ `
attribute vec3 aAt, aColour, aCore;
attribute float aSize, aSeed;
uniform float uTime, uKind;
varying vec2 vUv;
varying vec3 vColour, vCore;
varying float vSeed, vLife;
${NOISE}
void main() {
  vUv = uv;
  vColour = aColour;
  vCore = aCore;
  vSeed = aSeed;
  vec3 at = aAt;
  vec2 size = vec2(aSize);
  vLife = 0.0;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 p = position.xy;
  if (uKind < 0.5) { // flame: upright tongue
    size *= vec2(0.95, 1.8);
    up = vec3(0.0, 1.0, 0.0);
    p.y += 0.34;
  } else if (uKind < 1.5) { // halo
    size *= 3.0 * (0.94 + 0.12 * noise21(vec2(uTime * 8.0, aSeed)));
  } else if (uKind < 2.5) { // ember
    vLife = fract(uTime * (0.35 + 0.3 * hash21(vec2(aSeed, 1.0))) + aSeed);
    at += vec3(sin(vLife * 9.0 + aSeed * 20.0) * 0.16, vLife * 1.3, cos(vLife * 7.0 + aSeed * 11.0) * 0.16) * (aSize * 2.2);
    size = vec2(0.035) * (1.0 - vLife * 0.6);
  } else { // smoke
    vLife = fract(uTime * 0.09 + aSeed);
    at += vec3(vLife * 0.35 + sin(vLife * 6.0 + aSeed) * 0.12, 0.25 + vLife * 1.5, 0.0) * (aSize * 2.0);
    size = vec2(aSize * (0.8 + vLife * 2.2));
  }
  vec3 world = at + right * p.x * size.x + up * p.y * size.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform float uTime, uKind;
varying vec2 vUv;
varying vec3 vColour, vCore;
varying float vSeed, vLife;
${NOISE}
void main() {
  vec2 q = vUv - 0.5;
  if (uKind < 0.5) {
    float t = uTime * 2.6 + vSeed * 40.0;
    float n = fbm(vec2(vUv.x * 4.0 + vSeed * 9.0, vUv.y * 3.2 - t));
    float y = vUv.y;
    float x = q.x + (n - 0.5) * 0.42 * y;
    float width = 0.34 * sqrt(max(1.0 - y, 0.0)) * smoothstep(0.0, 0.3, y + 0.04);
    float body = smoothstep(width, width * 0.25, abs(x));
    body *= smoothstep(1.0, 0.55, y + (n - 0.5) * 0.7) * smoothstep(0.0, 0.14, y);
    float core = body * smoothstep(0.55, 0.12, length(vec2(x * 2.4, y - 0.24)));
    vec3 c = vColour * body * 1.45 + vCore * core * 1.15;
    gl_FragColor = vec4(c, 1.0);
  } else if (uKind < 1.5) {
    float d = length(q) * 2.0;
    gl_FragColor = vec4(vColour * pow(max(1.0 - d, 0.0), 2.6) * 0.2, 1.0);
  } else if (uKind < 2.5) {
    float d = 1.0 - smoothstep(0.2, 0.5, length(q));
    gl_FragColor = vec4(mix(vColour, vec3(1.0, 0.7, 0.3), 0.4) * d * 5.0 * (1.0 - vLife), 1.0);
  } else {
    float n = fbm(q * 4.0 + vec2(vSeed * 9.0, -uTime * 0.2));
    float a = smoothstep(0.5, 0.05, length(q)) * n * sin(vLife * 3.14159) * 0.2;
    gl_FragColor = vec4(vec3(0.11, 0.095, 0.085), a);
  }
}
`;

export function createFlames(flames: readonly Flame[]): THREE.Group {
  const group = new THREE.Group();
  const make = (kind: number, copies: number, blending: THREE.Blending, order: number) => {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    const n = flames.length * copies;
    const at = new Float32Array(n * 3);
    const colour = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const heart = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const f = flames[Math.floor(i / copies)]!;
      at.set([f.x, f.y, f.z], i * 3);
      colour.set([f.colour.r, f.colour.g, f.colour.b], i * 3);
      size[i] = f.size;
      const core = f.core ?? f.colour.clone().lerp(new THREE.Color(1.0, 0.8, 0.35), 0.55);
      heart.set([core.r, core.g, core.b], i * 3);
      seed[i] = (Math.abs(Math.sin((i + 1) * 91.7 + kind)) * 437.5) % 1;
    }
    geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 3));
    geometry.setAttribute('aColour', new THREE.InstancedBufferAttribute(colour, 3));
    geometry.setAttribute('aCore', new THREE.InstancedBufferAttribute(heart, 3));
    geometry.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 1));
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
    geometry.instanceCount = n;
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: { uTime: uniforms.uTime, uKind: { value: kind } },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending,
      }),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    group.add(mesh);
  };
  make(3, 3, THREE.NormalBlending, 4);
  make(1, 1, THREE.AdditiveBlending, 5);
  make(0, 1, THREE.AdditiveBlending, 6);
  make(2, 7, THREE.AdditiveBlending, 7);
  return group;
}

/** Low warm-grey mist lying over what nobody has seen. */
export function createMist(): THREE.Group {
  const group = new THREE.Group();
  // The top two lie over the rock cover, so an enclosed hollow reads as mist, not a pit.
  for (const [height, scale, alpha] of [[0.4, 0.36, 0.75], [1.55, 0.5, 0.6], [1.9, 0.8, 0.36]] as const) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 30).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: { uTime: uniforms.uTime, uSoft: uniforms.uSoft, uScale: { value: scale }, uAlpha: { value: alpha } },
        vertexShader: `varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
uniform float uTime, uScale, uAlpha;
varying vec3 vWorld;
${NOISE}
${BOARD}
void main() {
  vec2 p = vWorld.xz;
  float unknown = 1.0 - smoothstep(0.0, 0.75, knownAt(p));
  vec2 edge = 1.0 - smoothstep(BOARD * 0.5 - 2.5, BOARD * 0.5, abs(p));
  float warp = fbm(p * uScale * 0.7 + uTime * 0.03);
  float m = fbm(p * uScale * vec2(0.7, 1.35) + vec2(uTime * 0.05, -uTime * 0.02) + warp * 2.6);
  float a = smoothstep(0.3, 0.95, m) * unknown * edge.x * edge.y * uAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vec3(0.052, 0.045, 0.043), a);
}`,
        transparent: true,
        depthWrite: false,
      }),
    );
    mesh.position.y = height;
    mesh.renderOrder = 2;
    group.add(mesh);
  }
  return group;
}
