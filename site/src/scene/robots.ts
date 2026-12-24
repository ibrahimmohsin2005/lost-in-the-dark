/**
 * The four survey machines, their name tags, their headlights and their sweeps.
 * Positions come in maze pixels; a robot's place in the list is its light channel.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, COLS, ROWS } from '../engine/grid';
import { FIELD, GLOW_LAYER, uniforms } from './materials';

export type RobotId = 'ariadne' | 'large' | 'hdplanner' | 'ours';
export type RobotState = 'ok' | 'stuck' | 'trapped' | 'done';

export const ROBOT_COLOURS: Record<RobotId, string> = {
  ariadne: '#35D6FF',
  large: '#FFB02E',
  hdplanner: '#A974FF',
  ours: '#A6F24B',
};
export const ROBOT_NAMES: Record<RobotId, string> = {
  ariadne: 'ARiADNE',
  large: 'Large-Scale',
  hdplanner: 'HDPlanner',
  ours: 'Ours',
};
const RED = '#FF3B3B';

export interface RobotView {
  readonly id: RobotId;
  object: THREE.Group;
  setPose(x: number, y: number, heading: number): void;
  setState(state: RobotState): void;
  sweep(): void;
  /** Advances the sweep and any flicker; dt is in seconds. */
  update(dt: number): void;
  dispose(): void;
}

const SWEEP_MS = 1000;
const SWEEP_REACH = 80 / CELL;
const SCALE = 1.38; // a little over corridor scale, to read from the back row

// ---- shapes -------------------------------------------------------------

type Vec = [number, number, number];
const place = (g: THREE.BufferGeometry, [x, y, z]: Vec, [rx, ry, rz]: Vec = [0, 0, 0]) => {
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
  const flat = g.index ? g.toNonIndexed() : g; // flat faces: hard edges
  flat.computeVertexNormals();
  flat.deleteAttribute('uv');
  return flat;
};
const box = (size: Vec, at: Vec, turn?: Vec) => place(new THREE.BoxGeometry(...size), at, turn);
const tube = (top: number, bottom: number, height: number, sides: number, at: Vec, turn?: Vec) =>
  place(new THREE.CylinderGeometry(top, bottom, height, sides), at, turn);
/** An open band: no caps, so only its edge shows the colour. */
const band = (radius: number, height: number, sides: number, at: Vec) =>
  place(new THREE.CylinderGeometry(radius, radius, height, sides, 1, true), at);
/** A flat outline in x and z, pushed up from y to y + height, chamfered at the top. */
const slab = (outline: [number, number][], y: number, height: number) => {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: height - 0.04,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelOffset: -0.02,
    bevelSegments: 1,
  });
  g.rotateX(-Math.PI / 2);
  return place(g, [0, y + 0.02, 0]);
};

/** Matte graphite parts, parts in the robot's colour, and its headlight lenses. */
interface Parts {
  body: THREE.BufferGeometry[];
  dark: THREE.BufferGeometry[];
  accent: THREE.BufferGeometry[];
  lamp: THREE.BufferGeometry[];
  height: number;
}

/** A low, long six-wheeled rover. */
function ariadne(): Parts {
  const wheels = [-0.44, 0, 0.44].flatMap((x) => [-0.43, 0.43].map((z) => ({ x, z })));
  return {
    body: [
      slab([[-0.62, -0.27], [0.46, -0.27], [0.66, -0.12], [0.66, 0.12], [0.46, 0.27], [-0.62, 0.27]], 0.2, 0.22),
      box([0.5, 0.08, 0.36], [-0.24, 0.45, 0]),
      tube(0.13, 0.15, 0.1, 10, [0.22, 0.47, 0]),
    ],
    dark: [
      ...wheels.map(({ x, z }) => tube(0.2, 0.2, 0.16, 12, [x, 0.2, z], [Math.PI / 2, 0, 0])),
      tube(0.1, 0.1, 0.07, 10, [0.22, 0.555, 0]),
    ],
    accent: [
      box([0.86, 0.025, 0.07], [-0.14, 0.5, 0]),
      ...wheels.map(({ x, z }) => tube(0.055, 0.055, 0.03, 8, [x, 0.2, z * 1.21], [Math.PI / 2, 0, 0])),
    ],
    lamp: [box([0.04, 0.08, 0.2], [0.665, 0.31, 0])],
    height: 0.7,
  };
}

/** A tracked crawler with a tall mast. */
function large(): Parts {
  const track = (z: number) => [
    box([0.9, 0.26, 0.24], [0, 0.15, z]),
    tube(0.15, 0.15, 0.24, 10, [0.45, 0.15, z], [Math.PI / 2, 0, 0]),
    tube(0.15, 0.15, 0.24, 10, [-0.45, 0.15, z], [Math.PI / 2, 0, 0]),
  ];
  return {
    body: [
      box([0.74, 0.24, 0.42], [0, 0.37, 0]),
      box([0.3, 0.14, 0.36], [0.16, 0.55, 0]),
      tube(0.035, 0.055, 0.92, 8, [-0.22, 0.95, 0]),
      box([0.24, 0.16, 0.24], [-0.22, 1.47, 0]),
    ],
    dark: [...track(-0.37), ...track(0.37), tube(0.12, 0.12, 0.07, 10, [-0.22, 1.66, 0])],
    accent: [
      box([0.86, 0.04, 0.05], [0, 0.3, -0.5]),
      box([0.86, 0.04, 0.05], [0, 0.3, 0.5]),
      tube(0.125, 0.125, 0.05, 10, [-0.22, 1.59, 0]),
    ],
    lamp: [box([0.03, 0.1, 0.22], [0.385, 0.39, 0]), box([0.03, 0.06, 0.16], [-0.095, 1.47, 0])],
    height: 1.75,
  };
}

/** A six-sided base carrying two dishes, angled apart. */
function hdplanner(): Parts {
  const dish = (side: 1 | -1) => {
    const tilt: Vec = [side * 0.95, 0, -0.35];
    const bowl = place(new THREE.CylinderGeometry(0.34, 0.12, 0.14, 14), [0.02, 0.76, side * 0.4], tilt);
    const rim = place(new THREE.TorusGeometry(0.33, 0.028, 4, 18).rotateX(Math.PI / 2).translate(0, 0.075, 0), [0.02, 0.76, side * 0.4], tilt);
    const feed = place(new THREE.CylinderGeometry(0.045, 0.045, 0.16, 6).translate(0, 0.14, 0), [0.02, 0.76, side * 0.4], tilt);
    return { bowl, rim, feed };
  };
  const [a, b] = [dish(1), dish(-1)];
  return {
    body: [
      tube(0.46, 0.52, 0.24, 6, [0, 0.24, 0]),
      tube(0.2, 0.26, 0.14, 6, [0, 0.43, 0]),
      box([0.14, 0.34, 0.14], [-0.02, 0.6, 0]),
      box([0.12, 0.1, 0.7], [0, 0.66, 0]),
      a.bowl,
      b.bowl,
    ],
    dark: [tube(0.16, 0.16, 0.24, 8, [0.34, 0.12, 0], [Math.PI / 2, 0, 0]), tube(0.16, 0.16, 0.9, 8, [-0.22, 0.14, 0], [Math.PI / 2, 0, 0])],
    accent: [band(0.515, 0.045, 6, [0, 0.25, 0]), a.rim, b.rim, a.feed, b.feed],
    lamp: [box([0.04, 0.09, 0.22], [0.47, 0.25, 0])],
    height: 1.2,
  };
}

/** An angular wedge with two swept fins. */
function ours(): Parts {
  const fin = (z: number) => slab([[-0.62, z - 0.035], [-0.2, z - 0.035], [-0.44, z + 0.035], [-0.62, z + 0.035]], 0.36, 0.34);
  return {
    body: [
      slab([[-0.62, -0.5], [-0.34, -0.5], [0.74, -0.06], [0.74, 0.06], [-0.34, 0.5], [-0.62, 0.5]], 0.14, 0.2),
      slab([[-0.56, -0.3], [-0.28, -0.3], [0.3, -0.04], [0.3, 0.04], [-0.28, 0.3], [-0.56, 0.3]], 0.34, 0.14),
      fin(-0.42),
      fin(0.42),
    ],
    dark: [box([0.56, 0.18, 0.14], [-0.3, 0.1, -0.42]), box([0.56, 0.18, 0.14], [-0.3, 0.1, 0.42])],
    accent: [
      box([1.16, 0.025, 0.05], [0.2, 0.35, -0.29], [0, -0.39, 0]),
      box([1.16, 0.025, 0.05], [0.2, 0.35, 0.29], [0, 0.39, 0]),
      box([0.3, 0.025, 0.06], [-0.3, 0.49, 0]),
    ],
    lamp: [box([0.04, 0.07, 0.11], [0.745, 0.24, 0])],
    height: 0.85,
  };
}

const SHAPES: Record<RobotId, () => Parts> = { ariadne, large, hdplanner, ours };

// ---- materials ----------------------------------------------------------

const BODY_VERTEX = /* glsl */ `
attribute float aShade;
varying float vShade;
varying vec3 vWorld, vNormalW;
void main() {
  vShade = aShade;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BODY_FRAGMENT = /* glsl */ `
uniform int uSlot;
varying float vShade;
varying vec3 vWorld, vNormalW;
${FIELD}
void main() {
  vec3 n = normalize(vNormalW);
  float key = max(dot(n, normalize(vec3(-0.55, 0.72, -0.25))), 0.0);
  float fill = max(dot(n, normalize(vec3(0.3, 0.35, 0.89))), 0.0);
  vec3 color = vec3(33.0, 38.0, 49.0) / 255.0 * (0.45 + 0.9 * key + 0.55 * fill + 0.35 * max(n.y, 0.0)) * vShade;
  // Its own lamp off the floor, and a rim that lifts the outline out of the dark.
  vec3 own = uRobotColor[uSlot];
  float rim = pow(1.0 - abs(dot(n, normalize(cameraPosition - vWorld))), 2.0);
  color += own * (0.16 * (1.0 - max(n.y, 0.0)) * exp(-vWorld.y * 1.8) + 0.18 * rim) * vShade;
  color = screenBlend(color, robotLight(vWorld.xz, vWorld.xz, n) * 0.05);
  gl_FragColor = vec4(color, 1.0);
}
`;

const GLOWING_VERTEX = /* glsl */ `
attribute float aShade;
varying float vShade;
void main() {
  vShade = aShade;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const GLOWING_FRAGMENT = /* glsl */ `
uniform int uSlot;
varying float vShade;
uniform vec3 uRobotColor[4];
void main() {
  gl_FragColor = vec4(mix(uRobotColor[uSlot], vec3(1.0), vShade), 1.0);
}
`;

/** The ring of a sweep and the beam of the headlight, painted on the floor. */
const FLOOR_VERTEX = /* glsl */ `
varying vec3 vWorld;
varying vec2 vLocal;
uniform float uHeading;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vec2 away = world.xz - (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
  vLocal = vec2(dot(away, vec2(cos(uHeading), sin(uHeading))), dot(away, vec2(-sin(uHeading), cos(uHeading))));
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FLOOR_FRAGMENT = /* glsl */ `
uniform int uSlot;
uniform float uBeam;
uniform vec2 uSweep[4];
uniform sampler2D uCells;
varying vec3 vWorld;
varying vec2 vLocal;
${FIELD}
void main() {
  float reach = texture2D(uLit, vWorld.xz / GRID + 0.5)[uSlot];
  if (reach <= 0.0) discard; // walls stop the light, so they stop the ring too
  float open = texture2D(uCells, vWorld.xz / GRID + 0.5).b;
  reach = smoothstep(0.0, 0.08, reach);
  float d = length(vLocal);

  float ahead = max(vLocal.x - 0.6, 0.0);
  float spread = 0.2 + ahead * 0.42;
  float beam = smoothstep(0.55, 0.9, vLocal.x) * exp(-pow(vLocal.y / spread, 2.0) * 1.6) * exp(-ahead * 0.75);
  float glow = beam * 0.34 * uBeam * open;

  vec2 sweep = uSweep[uSlot];
  if (sweep.y > 0.0) {
    float off = d - sweep.x;
    float ring = exp(-off * off * (off > 0.0 ? 260.0 : 40.0)); // sharp ahead, a short tail behind
    glow += ring * sweep.y * 0.85 * open;
    // Bright points where the ring runs into a wall.
    float nearWall = smoothstep(0.04, 0.4, 1.0 - open);
    float spot = 1.0 - smoothstep(0.1, 0.17, length(fract(vWorld.xz * 3.0) - 0.5) );
    glow += spot * nearWall * exp(-off * off * 9.0) * sweep.y * 1.3;
  }
  if (glow < 0.004) discard;
  gl_FragColor = vec4(uRobotColor[uSlot] * glow * reach, 1.0);
}
`;

/** Darkens the floor under a robot, so it sits on the ground and reads against its own light. */
function createShadow() {
  const material = new THREE.ShaderMaterial({
    vertexShader: `varying vec2 vUv; void main() { vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 0.72 * (1.0 - smoothstep(0.18, 0.5, length(vUv)))); }`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.9).rotateX(-Math.PI / 2), material);
  mesh.position.y = 0.02;
  return mesh;
}

/** A small label that keeps the same size on screen and always faces the camera. */
interface Tag {
  sprite: THREE.Sprite;
  width: number;
  /** How far it has been raised, in tag heights. */
  lift: number;
}

function createTag(name: string, colour: string, others: Tag[]): THREE.Sprite {
  const HEIGHT = 30; // screen px at 1080p
  const ratio = 3;
  const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas');
  let width = 100;
  /** Draws the label; `alarm` is the word that goes with a red lamp. */
  const paint = (alarm: string) => {
    if (!canvas) return;
    const font = (size: number) => `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    const draw = canvas.getContext('2d')!;
    draw.font = font(18);
    const named = draw.measureText(name).width;
    width = Math.ceil(named + (alarm ? draw.measureText(alarm).width + 12 : 0)) + 28;
    canvas.width = width * ratio; // resizing clears the canvas and its settings
    canvas.height = HEIGHT * ratio;
    draw.scale(ratio, ratio);
    draw.fillStyle = 'rgba(5, 7, 13, 0.86)';
    draw.beginPath();
    draw.roundRect(0, 0, width, HEIGHT, 4);
    draw.fill();
    draw.fillStyle = colour;
    draw.fillRect(0, 0, 5, HEIGHT);
    draw.font = font(18);
    draw.textBaseline = 'middle';
    draw.fillStyle = '#F2F5FA';
    draw.fillText(name, 16, HEIGHT / 2 + 1);
    draw.fillStyle = RED;
    draw.fillText(alarm, named + 28, HEIGHT / 2 + 1);
  };
  paint('');
  const texture = canvas ? new THREE.CanvasTexture(canvas) : new THREE.Texture();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, depthTest: false, depthWrite: false, toneMapped: false }),
  );
  sprite.center.set(0.5, 0);
  sprite.renderOrder = 10;
  const tag: Tag = { sprite, width, lift: 0 };
  others.push(tag);
  sprite.userData.say = (alarm: string) => {
    paint(alarm);
    tag.width = width;
    texture.dispose(); // the canvas changed size
    texture.needsUpdate = true;
  };
  const at = new THREE.Vector3();
  sprite.onBeforeRender = (renderer, _scene, camera) => {
    // Sized in screen px, scaled with the window so it reads on a projector.
    const view = renderer.domElement.clientHeight || 1080;
    const px = Math.max(0.8, view / 1080);
    const unit = (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov / 2))) / view;
    sprite.scale.set(tag.width * px * unit, HEIGHT * px * unit, 1);
    sprite.updateMatrixWorld();

    // Clear of every tag made before this one.
    const screen = (s: THREE.Sprite) => {
      at.setFromMatrixPosition(s.matrixWorld).project(camera);
      return { x: (at.x * view * (camera as THREE.PerspectiveCamera).aspect) / 2, y: (at.y * view) / 2 };
    };
    const here = screen(sprite);
    const taken = others.slice(0, others.indexOf(tag)).filter((o) => o.sprite.parent?.parent).map((o) => {
      const p = screen(o.sprite);
      return { x: p.x, y: p.y + o.lift * HEIGHT * px, width: o.width };
    });
    let y = here.y;
    for (const t of taken.sort((a, b) => a.y - b.y))
      if (Math.abs(t.x - here.x) < ((t.width + tag.width) / 2) * px && Math.abs(t.y - y) < HEIGHT * px) y = t.y + (HEIGHT + 3) * px;
    tag.lift = (y - here.y) / (HEIGHT * px);
    sprite.center.y = -tag.lift;
  };
  sprite.userData.forget = () => {
    const i = others.indexOf(tag);
    if (i >= 0) others.splice(i, 1);
  };
  return sprite;
}

// ---- robots -------------------------------------------------------------

const rgb = (hex: string): Vec => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec;

function createRobot(id: RobotId, slot: number, tags: Tag[]): RobotView {
  const colour = ROBOT_COLOURS[id];
  const parts = SHAPES[id]();
  const object = new THREE.Group();
  const machine = new THREE.Group();
  machine.scale.setScalar(SCALE);
  const materials: THREE.Material[] = [];
  const shader = (parameters: THREE.ShaderMaterialParameters) => {
    const m = new THREE.ShaderMaterial(parameters);
    materials.push(m);
    return m;
  };
  /** One mesh from two sets of parts, told apart by a per-vertex number. */
  const add = (a: THREE.BufferGeometry[], b: THREE.BufferGeometry[], [first, second]: [number, number], material: THREE.Material) => {
    const list = [...a, ...b];
    list.forEach((g, i) => {
      const value = i < a.length ? first : second;
      g.setAttribute('aShade', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(value), 1));
    });
    const mesh = new THREE.Mesh(mergeGeometries(list)!, material);
    list.forEach((g) => g.dispose());
    machine.add(mesh);
    return mesh;
  };
  const body = add(parts.body, parts.dark, [1.25, 0.6], shader({
    uniforms: { ...uniforms, uSlot: { value: slot } },
    vertexShader: BODY_VERTEX,
    fragmentShader: BODY_FRAGMENT,
  }));
  // The accent strip in the robot's colour, and lenses that burn a little whiter.
  add(parts.accent, parts.lamp, [0, 0.65], shader({
    uniforms: { uRobotColor: uniforms.uRobotColor, uSlot: { value: slot } },
    vertexShader: GLOWING_VERTEX,
    fragmentShader: GLOWING_FRAGMENT,
  })).layers.enable(GLOW_LAYER);

  // Fine lines along the panel edges keep the silhouette crisp.
  const line = new THREE.LineBasicMaterial({ color: 0x8b97ad, transparent: true, opacity: 0.42, toneMapped: false });
  materials.push(line);
  machine.add(new THREE.LineSegments(new THREE.EdgesGeometry(body.geometry, 35), line));

  const heading = { value: 0 };
  const beam = { value: 1 };
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(SWEEP_REACH * 2 + 1, SWEEP_REACH * 2 + 1).rotateX(-Math.PI / 2),
    shader({
      uniforms: { ...uniforms, uSlot: { value: slot }, uHeading: heading, uBeam: beam },
      vertexShader: FLOOR_VERTEX,
      fragmentShader: FLOOR_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  floor.position.y = 0.04;
  floor.renderOrder = 1;
  floor.layers.enable(GLOW_LAYER);

  const tag = createTag(ROBOT_NAMES[id], colour, tags);
  tag.position.y = parts.height * SCALE + 0.35;
  const shadow = createShadow();

  // The floor quad stays square to the maze; only the machine and its shadow turn.
  const turned = new THREE.Group();
  turned.add(machine, shadow);
  object.add(turned, floor, tag);

  let state: RobotState = 'ok';
  let clock = 0;
  let age = Infinity; // ms since the sweep began
  let gone = false;
  const light = uniforms.uRobotColor.value[slot]!;
  const where = uniforms.uRobotPos.value[slot]!;
  const sweep = uniforms.uSweep.value[slot]!;

  const paint = () => {
    const t = clock * 1000;
    if (state === 'stuck') {
      // A failing lamp: a fast, uneven stutter.
      const on = Math.sin(t * 0.031) + Math.sin(t * 0.0173) + Math.sin(t * 0.0057) > -0.9 ? 1 : 0.35;
      light.set(...rgb(RED)).multiplyScalar(on);
    } else if (state === 'trapped') light.set(...rgb(RED)).multiplyScalar(0.8 + 0.2 * Math.sin(t * 0.004));
    else light.set(...rgb(colour)).multiplyScalar(state === 'done' ? 0.6 : 1);
    beam.value = state === 'ok' ? 1 : 0.4;
  };

  object.position.set(0, 0, 0);
  where.set(0, 0, 1);
  paint();

  return {
    id,
    object,
    setPose(x, y, angle) {
      object.position.set(x / CELL - COLS / 2, 0, y / CELL - ROWS / 2);
      // The group faces the heading (+x is forward); the floor quad is turned back.
      object.rotation.y = -angle;
      floor.rotation.y = angle;
      heading.value = angle;
      where.set(object.position.x, object.position.z, 1);
    },
    setState(next) {
      if (next !== state) tag.userData.say(next === 'stuck' ? 'STUCK' : next === 'trapped' ? 'TRAPPED' : '');
      state = next;
      paint();
    },
    sweep() {
      age = 0;
      sweep.set(0, 1);
    },
    update(dt) {
      clock += dt;
      if (state === 'stuck' || state === 'trapped') paint();
      if (age === Infinity) return;
      age += dt * 1000;
      const v = age / SWEEP_MS;
      if (v >= 1) {
        age = Infinity;
        sweep.set(0, 0);
      } else sweep.set(SWEEP_REACH * (1 - (1 - v) ** 1.6), Math.min(1, (1 - v) * 1.8));
    },
    dispose() {
      if (gone) return; // the light slot may be another robot's by now
      gone = true;
      object.removeFromParent();
      object.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
      });
      materials.forEach((m) => m.dispose());
      (shadow.material as THREE.Material).dispose();
      tag.userData.forget();
      tag.material.map?.dispose();
      tag.material.dispose();
      light.set(0, 0, 0);
      where.set(0, 0, 0);
      sweep.set(0, 0);
    },
  };
}

export function createRobots(ids: readonly RobotId[]): RobotView[] {
  const tags: Tag[] = []; // shared, so their labels can keep out of each other's way
  return ids.map((id, slot) => createRobot(id, slot, tags));
}
