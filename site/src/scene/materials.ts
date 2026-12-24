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
/** Things that glow are on this layer too; the half-resolution pass draws only it. */
export const GLOW_LAYER = 2;
/** The mist sheet's layer: the stage leaves it out from the tier that drops dust. */
export const MIST_LAYER = 3;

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
  uTime: { value: 0 },
  uFog: { value: 0 }, // how far the darkness has closed in; 0 shows the whole maze
  uKnown: { value: null as THREE.DataTexture | null }, // 160 x 120, one channel per robot
  uLit: { value: null as THREE.DataTexture | null }, // the same, for light right now
  uView: { value: new THREE.Vector4(1, 1, 1, 1) }, // whose knowledge is shown
  uBurn: { value: 0 }, // the fog burning away at the end
  uRobotColor: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) }, // screen (sRGB) values
  uRobotPos: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) }, // x, z, switched on
  uSweep: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) }, // ring radius, strength
};

/**
 * What the robots know and light, and the fog over everything else. Positions
 * are world x and z; colours here are screen values, added after tone mapping.
 */
export const FIELD = /* glsl */ `
uniform float uTime, uFog, uBurn;
uniform sampler2D uKnown, uLit, uNoise;
uniform vec4 uView;
uniform vec3 uRobotColor[4];
uniform vec3 uRobotPos[4];

const vec2 GRID = vec2(${COLS}.0, ${ROWS}.0);

/** 1 where the ground has been discovered (or the fog is off), 0 where it is unknown. */
float knownAt(vec2 p) {
  vec4 k = texture2D(uKnown, p / GRID + 0.5) * uView;
  float known = max(max(k.r, k.g), max(k.b, k.a));
  if (uBurn > 0.0) {
    float ragged = texture2D(uNoise, p / 13.0).r;
    known = max(known, smoothstep(0.0, 0.25, uBurn * 1.3 - ragged));
  }
  return mix(1.0, known, uFog);
}

/** Slow, drifting, two-octave mist. */
float mist(vec2 p) {
  float a = texture2D(uNoise, p / 27.0 + uTime * vec2(0.0055, 0.0027)).r;
  float b = texture2D(uNoise, p / 10.0 - uTime * vec2(0.0075, 0.012) + a * 0.24).r;
  return a * 0.58 + b * 0.42;
}

vec3 fogColor(vec2 p) {
  float m = smoothstep(0.28, 0.76, mist(p));
  return mix(vec3(8.0, 13.0, 26.0), vec3(27.0, 41.0, 71.0), m) / 255.0;
}

/** The fog covers the whole board, and thins out only beyond its edge. */
float boardAt(vec2 p) {
  vec2 d = max(abs(p) - GRID * 0.5, 0.0);
  return 1.0 - smoothstep(0.0, 4.5, length(d));
}

/**
 * The colour the robots' lamps throw on a surface at p (lit is sampled at s).
 * The sum keeps its hue and levels off, so overlapping pools never turn white.
 */
vec3 robotLight(vec2 s, vec2 p, vec3 normal) {
  vec4 l = texture2D(uLit, s / GRID + 0.5);
  if (l.r + l.g + l.b + l.a <= 0.0) return vec3(0.0);
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    float facing = 1.0;
    if (normal.y < 0.5) {
      vec2 to = uRobotPos[i].xy - p;
      facing = 0.3 + 0.95 * max(dot(normal.xz, to / max(length(to), 0.001)), 0.0);
    }
    float w = l[i] * l[i] * facing;
    sum += uRobotColor[i] * w;
    weight += w;
    total += l[i] * facing;
  }
  if (weight <= 0.0) return vec3(0.0);
  vec3 hue = sum / weight;
  float grey = dot(hue, vec3(0.3, 0.59, 0.11));
  hue = clamp(mix(vec3(grey), hue, 1.2), 0.0, 1.0);
  return hue * (1.0 - exp(-1.6 * total));
}

vec3 screenBlend(vec3 under, vec3 light) {
  return under + light * (1.0 - under);
}
`;

const COMMON = /* glsl */ `
uniform float uRoom, uEdge, uGlow, uChalk, uChalkRadius;
uniform sampler2D uCells;
uniform vec3 uFocus;
uniform vec2 uSweep[4];
varying vec3 vWorld;
${FIELD}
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
void surface(vec3 color, vec3 world, float alpha, vec3 cloth, vec3 light, float known, float fogged) {
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += cloth; // screen colour, so the table meets the background exactly
  gl_FragColor.rgb = screenBlend(gl_FragColor.rgb, light);
  float unknown = (1.0 - known) * fogged;
  if (unknown > 0.001) {
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor(world.xz), unknown);
    gl_FragColor.a = mix(gl_FragColor.a, 1.0, unknown);
  }
  float far = length((world.xz - uFocus.xy) * vec2(0.8, 1.0)) / uFocus.z;
  float fade = smoothstep(1.05, 2.1, far);
  float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(mix(gl_FragColor.rgb, background, fade) + grain, mix(gl_FragColor.a, 1.0, fade));
}
`;

const WALL_VERTEX = /* glsl */ `
attribute vec4 aOpen;   // north, east, south, west: 1 free, 0.3 outer rim, 0 wall
attribute vec4 aCorner; // north-east, south-east, south-west, north-west inner corners
attribute float aTone;
varying vec3 vWorld, vNormal2, vLocal;
varying vec4 vOpen, vCorner;
varying float vTone, vHeight, vFound;
${FIELD}

void main() {
  vLocal = position;
  vNormal2 = normal;
  vOpen = aOpen;
  vCorner = aCorner;
  vTone = aTone;
  mat4 model = modelMatrix * instanceMatrix;
  vec4 world = model * vec4(position, 1.0);
  vHeight = abs((model * vec4(0.0, 1.0, 0.0, 0.0)).y);
  // A block shows once any of it has been seen, and grows as it hardens.
  vFound = 1.0;
  if (uFog > 0.0) {
    vec2 centre = (model * vec4(0.0, 0.0, 0.0, 1.0)).xz;
    vFound = 0.0;
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++) vFound = max(vFound, knownAt(centre + vec2(x, y) * 0.375));
  }
  world.y *= mix(0.35, 1.0, smoothstep(0.0, 1.0, vFound));
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  if (vFound < 0.02) gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // never seen: not drawn at all
}
`;

const WALL_FRAGMENT = /* glsl */ `
uniform float uMirror;
varying vec3 vNormal2, vLocal;
varying vec4 vOpen, vCorner;
varying float vTone, vHeight, vFound;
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
  const vec2 OUT[4] = vec2[4](vec2(0.0, -1.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(-1.0, 0.0));
  float edge = 0.0; // as seen under room light, only towards known ground
  float halo = 0.0;
  vec3 caught = vec3(0.0); // robot light on the lit edges
  vec3 spill = vec3(0.0); // and washing back over the stone top
  float drop = (1.0 - vLocal.y) * vHeight; // distance below the top
  if (top) {
    for (int i = 0; i < 4; i++) {
      float strength = vOpen[i] > 0.6 ? 1.0 : vOpen[i];
      if (strength == 0.0) continue;
      float e = line(side[i], vOpen[i] > 0.6 ? 0.06 : 0.035) * strength;
      float h = 0.0;
      if (uGlow > 0.0) h = exp(-side[i] * 7.0) * step(0.6, vOpen[i]);
      bool nearOpen = vOpen[i] > 0.6;
      if (e + h < 0.01 && !nearOpen) continue;
      // Judged just past the edge, so a line never gives away what lies beyond it.
      vec2 beyond = vWorld.xz + OUT[i] * (side[i] + 0.2);
      float k = knownAt(beyond);
      edge = max(edge, e * k);
      halo = max(halo, h * k);
      vec3 there = robotLight(beyond, vWorld.xz, n) * k;
      caught = max(caught, there * (e + h * 0.16));
      if (nearOpen) spill = max(spill, there * exp(-side[i] * 1.7));
    }
    vec4 corner = vec4(
      length(vec2(side.y, side.x)), length(vec2(side.y, side.z)),
      length(vec2(side.w, side.z)), length(vec2(side.w, side.x)));
    for (int i = 0; i < 4; i++) {
      if (vCorner[i] == 0.0) continue;
      float e = line(corner[i], 0.06);
      float h = 0.0;
      if (uGlow > 0.0) h = exp(-corner[i] * 7.0);
      if (e + h < 0.01) continue;
      vec2 beyond = vWorld.xz + (OUT[i] + OUT[(i + 1) % 4]) * 0.25;
      float k = knownAt(beyond);
      edge = max(edge, e * k);
      halo = max(halo, h * k);
      caught = max(caught, robotLight(beyond, vWorld.xz, n) * (e + h * 0.16) * k);
    }
  } else {
    int face = n.z < -0.5 ? 0 : n.x > 0.5 ? 1 : n.z > 0.5 ? 2 : 3;
    float open = vOpen[face];
    // Light from the lip spilling down the face, and shade where it meets the floor.
    color *= mix(0.3, 1.0, smoothstep(0.0, 0.75, vWorld.y));
    float k = knownAt(vWorld.xz + OUT[face] * 0.2);
    if (open > 0.6) {
      edge = line(drop, 0.022) * 0.8 * k;
      if (uGlow > 0.0) halo = exp(-drop * 4.2) * 0.7 * k;
    } else if (open > 0.0) {
      edge = line(drop, 0.015) * 0.22 * k;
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

  // The robots' own light: full on a face that looks at them, faint across the stone tops.
  vec2 sampled = vWorld.xz + n.xz * 0.2;
  vec3 lamps = robotLight(sampled, vWorld.xz, n);
  float surfaceTone = 0.55 + 0.45 * mottle;
  vec3 light = top
    ? max(lamps * 0.12, spill * 0.3) * surfaceTone + caught
    : lamps * surfaceTone * (0.16 + 0.34 * smoothstep(0.0, 1.0, vWorld.y / ${WALL_HEIGHT.toFixed(2)})) + lamps * (edge + halo * 0.2);

  // The sweep leaves bright points where it strikes.
  for (int i = 0; i < 4; i++) {
    if (uSweep[i].y <= 0.0) continue;
    float off = length(vWorld.xz - uRobotPos[i].xy) - uSweep[i].x;
    float band = exp(-off * off * 7.0);
    vec3 q = (fract(vWorld * 3.0) - 0.5) * (1.0 - abs(n)); // flat dots on whichever face this is
    float spot = 1.0 - smoothstep(0.17, 0.3, length(q));
    float reach = step(0.001, texture2D(uLit, sampled / GRID + 0.5)[i]);
    light = screenBlend(light, min(uRobotColor[i] * 1.2, 1.0) * spot * band * uSweep[i].y * reach);
  }

  // A newly found block is a cloud of points first, then hardens into stone.
  float fogged = 0.0;
  if (vFound < 0.999 && uFog < 1.0) fogged = 1.0; // the dark closing in: simply fade
  else if (vFound < 0.999) {
    vec3 q = (fract(vWorld * 3.6) - 0.5) * (1.0 - abs(n));
    float spot = 1.0 - smoothstep(0.0, 0.12, length(q) - vFound * 0.75);
    float peak = max(lamps.r, max(lamps.g, lamps.b));
    vec3 tint = peak > 0.0 ? lamps / peak : vec3(0.55, 0.7, 1.0);
    light = screenBlend(light, tint * spot * (1.0 - vFound));
    fogged = 1.0;
  }

  if (uMirror > 0.5) {
    color *= exp(vWorld.y * 1.6); // the reflection dies with depth
    light *= exp(vWorld.y * 1.6);
  }
  // Stone that has been surveyed stays a readable slate when the light moves on.
  vec3 memory = (top ? vec3(16.0, 21.0, 32.0) : vec3(9.0, 12.0, 20.0) * smoothstep(0.0, 1.0, vWorld.y)) / 255.0;
  memory *= uFog * (mottle * 1.3 - 0.3) * (1.0 + vTone * 0.5) * lamp(vWorld.xz);
  surface(color, vWorld, 1.0, memory, light, uFog < 1.0 ? vFound : mix(vFound * 0.5, 1.0, vFound * vFound), fogged);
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

  // Robot light pools on the corridor boards, and barely on the table around them.
  float grit = 0.82 + 0.35 * (noise.y - 0.5) + 0.22 * (fine - 0.5);
  vec3 lamps = robotLight(vWorld.xz, vWorld.xz, vec3(0.0, 1.0, 0.0));
  vec3 light = lamps * grit * (isFree ? 0.52 * (1.0 - contact * 0.45) : 0.09);
  float known = knownAt(vWorld.xz);
  // Ground that has been surveyed keeps a faint slate tone when the light moves on.
  if (isFree) cloth += vec3(15.0, 21.0, 33.0) / 255.0 * uFog * known * (1.0 - contact * 0.6) * (0.8 + 0.4 * noise.x);
  float board = boardAt(vWorld.xz);
  if (known > 0.0 && known < 1.0 && board > 0.0) {
    // A ragged, wispy shoreline between what is known and what is not; wholly
    // unknown ground is left alone, so none of it shows through.
    // Round off the texel steps along the shore.
    known = (known * 2.0 + knownAt(vWorld.xz + vec2(0.2, 0.13)) + knownAt(vWorld.xz - vec2(0.2, 0.13))) * 0.25;
    float wisp = mist(vWorld.xz * 1.5);
    known = smoothstep(0.0, 1.0, known * 1.4 - (wisp - 0.3) * 0.5 * (1.0 - known));
  }

  // Let the mirrored walls show through the polished table, not the matte boards.
  float polish = (isFree || isWall) ? 0.0 : uReflect * (1.0 - smoothstep(0.0, 1.0, rim) * 0.6);
  surface(color, vWorld, 1.0 - polish, cloth, light, known, board * uFog);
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
