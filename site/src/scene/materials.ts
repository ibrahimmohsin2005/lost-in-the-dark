/**
 * The stone and table shaders. Both finish through `surface()`, which gets the
 * world position: anything that shades by position (fog, robot light) goes there.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';

export const BACKGROUND = 0x05070d;
export const WALL_HEIGHT = 1.2;
/** Mirrored walls live on this camera layer, so the effects tier reaches walls made later. */
export const REFLECTION_LAYER = 1;

/** One texel per cell: R = current wall height, G = drawn wall, B = free. */
export function createCellTexture(data: Uint8Array): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, COLS, ROWS);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Tileable value noise, so the stone needs no image files. */
function createNoise(size = 256): THREE.DataTexture {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const data = new Uint8Array(size * size * 4);
  const octaves = [8, 32, 128].map((n) => ({ n, v: Array.from({ length: n * n }, random) }));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      for (let k = 0; k < 3; k++) {
        const { n, v } = octaves[k]!;
        const fx = (x / size) * n;
        const fy = (y / size) * n;
        const at = (i: number, j: number) => v[(j % n) * n + (i % n)]!;
        const ease = (t: number) => t * t * (3 - 2 * t);
        const [i, j] = [Math.floor(fx), Math.floor(fy)];
        const [tx, ty] = [ease(fx - i), ease(fy - j)];
        const top = at(i, j) * (1 - tx) + at(i + 1, j) * tx;
        const bottom = at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx;
        data[(y * size + x) * 4 + k] = 255 * (top * (1 - ty) + bottom * ty);
      }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Shared by every surface material; the walls module animates them. */
export const uniforms = {
  uRoom: { value: 1 }, // room light, 1 before lights out
  uEdge: { value: 1 }, // lit top edges
  uGlow: { value: 1 }, // halos and cast shadows, both skipped at low quality
  uChalk: { value: 0 },
  uChalkRadius: { value: 0 },
  uCells: { value: null as THREE.DataTexture | null },
  uNoise: { value: createNoise() },
  uFocus: { value: new THREE.Vector3(0, 0, 20) }, // x, z and radius of the lamp's pool
};

const COMMON = /* glsl */ `
uniform float uRoom, uEdge, uGlow, uChalk, uChalkRadius;
uniform sampler2D uCells, uNoise;
uniform vec3 uFocus;
varying vec3 vWorld;

const vec2 GRID = vec2(${COLS}.0, ${ROWS}.0);
const vec3 KEY_DIR = normalize(vec3(-0.55, 0.72, -0.25));
const vec3 KEY = vec3(1.0, 0.93, 0.84);
const vec3 SKY = vec3(0.45, 0.56, 0.80);
const vec3 FILL_DIR = normalize(vec3(0.3, 0.35, 0.89)); // from the viewer's side
const vec3 FILL = vec3(0.58, 0.63, 0.76);
const vec3 EDGE = vec3(1.0, 0.86, 0.66);

float lamp(vec2 p) {
  float d = length((p - uFocus.xy) * vec2(0.8, 1.0)) / uFocus.z;
  return mix(0.38, 1.0, exp(-d * d * 1.3));
}

vec3 stoneLight(vec3 normal) {
  float key = max(dot(normal, KEY_DIR), 0.0);
  float sky = 0.55 + 0.45 * normal.y;
  float fill = max(dot(normal, FILL_DIR), 0.0);
  return KEY * key * 2.7 + SKY * sky * 0.7 + FILL * fill * 2.1;
}
`;

/** Tone map, then blend towards the exact background colour away from the model. */
const SURFACE = /* glsl */ `
const vec3 background = vec3(5.0, 7.0, 13.0) / 255.0;
void surface(vec3 color, vec3 world, float alpha, vec3 cloth) {
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += cloth; // screen colour, so the table meets the background exactly
  float far = length((world.xz - uFocus.xy) * vec2(0.8, 1.0)) / uFocus.z;
  float fade = smoothstep(1.05, 2.1, far);
  float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(mix(gl_FragColor.rgb, background, fade) + grain, mix(alpha, 1.0, fade));
}
`;

const WALL_VERTEX = /* glsl */ `
attribute vec4 aOpen;   // north, east, south, west: 1 free, 0.3 outer rim, 0 wall
attribute vec4 aCorner; // north-east, south-east, south-west, north-west inner corners
attribute float aTone;
varying vec3 vWorld, vNormal2, vLocal;
varying vec4 vOpen, vCorner;
varying float vTone, vHeight;

void main() {
  vLocal = position;
  vNormal2 = normal;
  vOpen = aOpen;
  vCorner = aCorner;
  vTone = aTone;
  mat4 model = modelMatrix * instanceMatrix;
  vec4 world = model * vec4(position, 1.0);
  vHeight = abs((model * vec4(0.0, 1.0, 0.0, 0.0)).y);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const WALL_FRAGMENT = /* glsl */ `
uniform float uMirror;
varying vec3 vNormal2, vLocal;
varying vec4 vOpen, vCorner;
varying float vTone, vHeight;
${COMMON}
${SURFACE}

// Antialiased line along distance 0; never thinner than about two pixels.
float line(float d, float width) {
  float aa = fwidth(d);
  float w = max(width, aa * 1.8);
  return 1.0 - smoothstep(w - aa, w + aa * 0.5, d);
}

void main() {
  vec3 n = vNormal2;
  bool top = n.y > 0.5;
  vec2 uv = top ? vWorld.xz : vec2(vWorld.x + vWorld.z, vWorld.y * 1.4);
  vec3 noise = vec3(
    texture2D(uNoise, uv / 9.0).r,
    texture2D(uNoise, uv / 4.3).g,
    texture2D(uNoise, uv / 2.1).b);
  float mottle = 1.0 + (noise.x - 0.5) * 0.7 + (noise.y - 0.5) * 0.4 + (noise.z - 0.5) * 0.3;
  vec3 albedo = vec3(0.021, 0.024, 0.031) * mottle * (1.0 + vTone * 0.32);

  float level = uRoom * lamp(vWorld.xz);
  vec3 color = albedo * stoneLight(n) * level;

  // Distances from each edge of the block, in cells.
  vec2 p = vLocal.xz + 0.5;
  vec4 side = vec4(p.y, 1.0 - p.x, 1.0 - p.y, p.x);
  float edge = 0.0;
  float halo = 0.0;
  float drop = (1.0 - vLocal.y) * vHeight; // distance below the top
  if (top) {
    for (int i = 0; i < 4; i++) {
      float strength = vOpen[i] > 0.6 ? 1.0 : vOpen[i];
      if (strength == 0.0) continue;
      float e = line(side[i], vOpen[i] > 0.6 ? 0.06 : 0.035) * strength;
      edge = max(edge, e);
      if (uGlow > 0.0) halo = max(halo, exp(-side[i] * 7.0) * step(0.6, vOpen[i]));
    }
    vec4 corner = vec4(
      length(vec2(side.y, side.x)), length(vec2(side.y, side.z)),
      length(vec2(side.w, side.z)), length(vec2(side.w, side.x)));
    for (int i = 0; i < 4; i++) {
      if (vCorner[i] == 0.0) continue;
      edge = max(edge, line(corner[i], 0.06));
      if (uGlow > 0.0) halo = max(halo, exp(-corner[i] * 7.0));
    }
  } else {
    int face = n.z < -0.5 ? 0 : n.x > 0.5 ? 1 : n.z > 0.5 ? 2 : 3;
    float open = vOpen[face];
    // Light from the lip spilling down the face, and shade where it meets the floor.
    color *= mix(0.3, 1.0, smoothstep(0.0, 0.75, vWorld.y));
    if (open > 0.6) {
      edge = line(drop, 0.022) * 0.8;
      if (uGlow > 0.0) halo = exp(-drop * 4.2) * 0.7;
    } else if (open > 0.0) {
      edge = line(drop, 0.015) * 0.22;
    }
  }
  // A line on a face seen almost edge-on would break into dots.
  if (!top) {
    float facing = dot(n, normalize(cameraPosition - vWorld));
    float seen = smoothstep(0.03, 0.14, facing);
    edge *= seen;
    halo *= seen;
  }
  float risen = smoothstep(0.02, 0.35, vHeight / ${WALL_HEIGHT.toFixed(2)});
  float lip = mix(0.82, 1.12, noise.y) * uEdge * risen;
  color += EDGE * (edge * 1.15 + halo * 0.085 * uGlow) * lip;

  if (uMirror > 0.5) color *= exp(vWorld.y * 1.6); // the reflection dies with depth
  surface(color, vWorld, 1.0, vec3(0.0));
}
`;

export function createWallMaterial(mirror = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uMirror: { value: mirror ? 1 : 0 } },
    vertexShader: WALL_VERTEX,
    fragmentShader: WALL_FRAGMENT,
  });
}

const TABLE_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const TABLE_FRAGMENT = /* glsl */ `
uniform float uReflect;
${COMMON}
${SURFACE}

vec4 cell(ivec2 c) {
  if (c.x < 0 || c.y < 0 || c.x >= ${COLS} || c.y >= ${ROWS}) return vec4(0.0);
  return texelFetch(uCells, c, 0);
}

void main() {
  vec2 g = vWorld.xz + GRID * 0.5; // cell units, (0, 0) at the far left corner
  ivec2 c = ivec2(floor(g));
  vec4 here = cell(c);
  bool isFree = here.b > 0.5;
  bool isWall = here.g > 0.5;

  float contact = 0.0; // shade from standing walls
  float chalk = 9.0;   // distance to the outline of the plan
  float rim = 9.0;     // distance to the outer outline
  bool nearGrid = all(greaterThan(g, vec2(-2.0))) && all(lessThan(g, GRID + 2.0));
  if (nearGrid)
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      ivec2 q = c + ivec2(x, y);
      vec4 o = cell(q);
      vec2 away = max(max(vec2(q) - g, g - vec2(q) - 1.0), 0.0);
      float d = length(away);
      contact = max(contact, o.r * exp(-d * 4.5));
      if (isFree != (o.b > 0.5)) chalk = min(chalk, d);
      if ((isFree || isWall) != (o.b > 0.5 || o.g > 0.5)) rim = min(rim, d);
    }

  // Soft shadows thrown by the key light: walk towards it over the height grid.
  float shadow = 0.0;
  vec2 toLight = KEY_DIR.xz / KEY_DIR.y * ${WALL_HEIGHT.toFixed(2)};
  for (int i = 1; i <= 5 && nearGrid && uGlow > 0.0; i++) {
    float t = float(i) / 5.0;
    vec2 q = g + toLight * t * 1.15;
    // Off the grid the texture would repeat its edge cells as long streaks.
    float inGrid = step(0.0, q.x) * step(q.x, GRID.x) * step(0.0, q.y) * step(q.y, GRID.y);
    float h = texture2D(uCells, q / GRID).r * inGrid;
    shadow = max(shadow, smoothstep(t * 0.7 - 0.15, t * 0.7 + 0.25, h));
  }

  vec3 noise = texture2D(uNoise, g / 11.0).rgb;
  float fine = texture2D(uNoise, g / 1.7).b;
  // Corridors are a paler board set into a black table.
  vec3 albedo = isFree ? vec3(0.016, 0.019, 0.027) : vec3(0.0004);
  albedo *= 1.0 + (noise.x - 0.5) * 0.4 + (noise.y - 0.5) * 0.25 + (fine - 0.5) * 0.25;

  float level = uRoom * lamp(vWorld.xz);
  vec3 key = KEY * KEY_DIR.y * 2.3 * (1.0 - shadow * 0.82);
  vec3 color = albedo * (key + SKY * 0.62) * level * (1.0 - contact * 0.72);

  // The black table: the background colour, lifted where the lamp pools on it.
  vec3 cloth = vec3(0.0);
  if (!isFree) {
    float pool = smoothstep(0.38, 1.0, lamp(vWorld.xz));
    float weave = 1.0 + (noise.x - 0.5) * 0.5 + (fine - 0.5) * 0.35;
    cloth = background * (0.15 + 1.7 * pool * weave) * uRoom * (1.0 - shadow * 0.6) * (1.0 - contact * 0.7);
    cloth += background * 0.6 * (1.0 - uRoom);
  }

  if (uChalk > 0.001) {
    float drawn = 1.0 - smoothstep(uChalkRadius - 2.0, uChalkRadius + 0.4, length(vWorld.xz));
    float front = exp(-abs(length(vWorld.xz) - uChalkRadius + 0.8) * 0.9);
    float aa = fwidth(g.x) + fwidth(g.y);
    float dust = texture2D(uNoise, g * 0.23).g * 0.6 + texture2D(uNoise, g * 0.11).b * 0.4;
    float grit = smoothstep(0.22, 0.68, dust) * 0.9 + 0.3;
    float w = max(0.042, aa * 0.8) * (0.8 + 0.4 * dust);
    float stroke = (1.0 - smoothstep(w - aa * 0.6, w + aa * 0.6, chalk)) * grit;
    stroke = max(stroke, (1.0 - smoothstep(w * 0.5, w * 0.5 + aa, rim)) * grit * 0.16);
    float glow = 0.0;
    if (uGlow > 0.0) {
      glow = exp(-chalk * 6.0) * 0.085 + exp(-chalk * 1.8) * 0.018;
    }
    color += EDGE * (stroke * (0.75 + front) + glow * (1.0 + front)) * drawn * uChalk;
  }

  // Let the mirrored walls show through the polished table, not the matte boards.
  float polish = (isFree || isWall) ? 0.0 : uReflect * (1.0 - smoothstep(0.0, 1.0, rim) * 0.6);
  surface(color, vWorld, 1.0 - polish, cloth);
}
`;

export function createTableMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uReflect: { value: 0.3 } },
    vertexShader: TABLE_VERTEX,
    fragmentShader: TABLE_FRAGMENT,
    transparent: true,
  });
}
