/**
 * The four explorers, as listed in public/assets/explorers.json: a model is
 * swapped by editing that file alone. A model stands with its feet at y = 0 and
 * faces +z, has idle and walk clips and, ideally, a stuck clip and a node called
 * `flame` where its fire burns. A model without that node is given a torch, held
 * up by the `arm` bones (upper, fore, hand) if it names them.
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { CELL, COLS, ROWS } from '../engine/grid';
import { dress, uniforms } from '../dungeon/shade';

export type RobotId = 'ariadne' | 'large' | 'hdplanner' | 'ours';
export type RobotState = 'ok' | 'stuck' | 'trapped' | 'done';

export const IDS: readonly RobotId[] = ['ariadne', 'large', 'hdplanner', 'ours'];
export const ROBOT_COLOURS: Record<RobotId, string> = { ariadne: '#35D6FF', large: '#FFB02E', hdplanner: '#A974FF', ours: '#A6F24B' };
export const ROBOT_NAMES: Record<RobotId, string> = { ariadne: 'ARiADNE', large: 'Large-Scale', hdplanner: 'HDPlanner', ours: 'Ours' };
const RED = '#FF3B3B';
/** How a figure with metal maps is lit. */
const STEEL = { key: 0.12, env: 0.75, take: [0.6, 0.08] as [number, number] };

export interface Entry {
  glb: string;
  scale: number;
  walk: string;
  idle: string;
  stuck?: string;
  arm?: [string, string, string];
  /** Cells of ground one walk cycle covers, so feet do not slide. */
  stride?: number;
}
export type Cast = Record<RobotId, Entry & { model: GLTF }>;

export async function loadCast(): Promise<Cast> {
  const manifest = (await (await fetch('./assets/explorers.json')).json()) as Record<RobotId, Entry>;
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded = await Promise.all(IDS.map(async (id) => [id, { ...manifest[id], model: await gltf.loadAsync(`./assets/${manifest[id].glb}`) }] as const));
  return Object.fromEntries(loaded) as Cast;
}

/** Where in its cycle a walk stands after covering `distance` more. */
export const strideStep = (phase: number, distance: number, stride: number) => (phase + distance / stride) % 1;

interface Spot {
  x: number;
  z: number;
}
const CROWD = 1.6;
/** Two by two, inside the four free cells an explorer's corner always has. */
const PLACES = [[-0.68, -0.62], [0.68, -0.62], [-0.68, 0.62], [0.68, 0.62]] as const;

/** How much each of several explorers standing together holds back its light, 1 when alone. */
export const share = (at: Spot, others: readonly Spot[]) =>
  1 / (1 + 0.75 * others.reduce((n, o) => n + Math.max(0, 1 - Math.hypot(o.x - at.x, o.z - at.z) / 2.6), 0));

/** Where each explorer is drawn: those sharing a spot step apart, onto floor only. */
export function spread<T extends Spot>(spots: readonly T[], isFree: (x: number, z: number) => boolean): Spot[] {
  return spots.map((s, i) => {
    let near = 0;
    spots.forEach((o, j) => {
      if (j !== i) near = Math.max(near, 1 - Math.hypot(o.x - s.x, o.z - s.z) / CROWD);
    });
    if (near <= 0) return { x: s.x, z: s.z };
    const k = Math.min(1, near * 1.6);
    const [dx, dz] = PLACES[i % 4]!;
    const x = s.x + dx * k;
    const z = s.z + dz * k;
    return isFree(x, z) ? { x, z } : { x: s.x, z: s.z };
  });
}

export interface RobotView {
  readonly id: RobotId;
  object: THREE.Group;
  /** Where its flame burns, in world space. */
  readonly flame: THREE.Vector3;
  /** Top of the figure, for its name tag. */
  readonly height: number;
  /** Where it really is, in world units; `offset` moves only the drawing. */
  readonly spot: Spot;
  readonly offset: Spot;
  readonly state: RobotState;
  /** Maze pixels; heading from +x towards +y. */
  setPose(x: number, y: number, heading: number): void;
  setState(state: RobotState): void;
  /** Dims its ring and flame when others stand close, so they do not burn out to white. */
  crowd(share: number): void;
  /** A brief flare of its ring, as its sensor turns. */
  sweep(): void;
  /** Holds one moment of the walk, for still pictures. */
  hold(stride: number): void;
  /** Its fire now: colour, hotter heart, size and how strongly it lights. */
  fire(time: number): { colour: THREE.Color; core?: THREE.Color; size: number; power: number };
  update(dt: number): void;
  dispose(): void;
}

/** How an explorer burns. Amber is pushed to gold so it stands apart from the wall torches. */
function fireOf(id: RobotId): { light: THREE.Color; core?: THREE.Color; gain: number } {
  if (id !== 'large') return { light: new THREE.Color(ROBOT_COLOURS[id]), gain: 1 };
  return { light: new THREE.Color(1.0, 0.72, 0.06), core: new THREE.Color(1.3, 1.2, 0.55), gain: 1.3 };
}

/** Turns `bone` so that the line to `child` points along `want` (world space). */
function aim(bone: THREE.Object3D, child: THREE.Object3D, want: THREE.Vector3) {
  bone.updateWorldMatrix(true, true);
  const from = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  const to = new THREE.Vector3().setFromMatrixPosition(child.matrixWorld);
  const turn = new THREE.Quaternion().setFromUnitVectors(to.sub(from).normalize(), want.clone().normalize());
  const world = bone.getWorldQuaternion(new THREE.Quaternion());
  const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(parent.invert().multiply(turn.multiply(world)));
}

/** Draws a figure's parts that share a skeleton and material in one call. */
function weld(model: THREE.Object3D) {
  const groups = new Map<string, THREE.SkinnedMesh[]>();
  model.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const material = o.material as THREE.Material;
    const shape = Object.keys((o.geometry as THREE.BufferGeometry).attributes).sort().join();
    const key = [material.uuid, o.skeleton.bones.map((b) => b.uuid).join(), o.bindMatrix.elements.join(), o.matrix.elements.join(), o.parent!.uuid, shape].join('|');
    groups.set(key, [...(groups.get(key) ?? []), o]);
  });
  const made: THREE.BufferGeometry[] = [];
  for (const [first, ...rest] of groups.values()) {
    if (!first || !rest.length) continue;
    const merged = mergeGeometries([first, ...rest].map((m) => m.geometry as THREE.BufferGeometry));
    if (!merged) continue;
    first.geometry = merged;
    made.push(merged);
    for (const other of rest) other.removeFromParent();
  }
  return made;
}

/** A circle of the explorer's colour on the floor, readable from the far camera. */
function ring(colour: THREE.Color, gain: number) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.3, 2.3).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uColour: { value: colour }, uTime: uniforms.uTime, uGain: { value: gain } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
uniform vec3 uColour; uniform float uTime, uGain; varying vec2 vUv;
void main() {
  float d = length(vUv) * 2.0;
  float a = atan(vUv.y, vUv.x);
  float outer = (1.0 - smoothstep(0.012, 0.035 + 0.03 * uGain, abs(d - 0.8)));
  float runes = (1.0 - smoothstep(0.0, 0.03, abs(d - 0.66))) * step(0.45, fract(a * 3.8197 + uTime * 0.15));
  float pool = (1.0 - smoothstep(0.0, 0.85, d)) * 0.08;
  gl_FragColor = vec4(uColour * (outer * 1.1 + runes * 0.4 + pool) * uGain, 1.0);
}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  mesh.position.y = 0.035;
  mesh.renderOrder = 3;
  return mesh;
}

const paint = (g: THREE.BufferGeometry, hex: number) => {
  const c = new THREE.Color(hex);
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.getAttribute('position').count }, () => [c.r, c.g, c.b]).flat(), 3));
  return g;
};

/** `env` is what polished steel reflects; only the figures are given it. */
function createRobot(id: RobotId, cast: Cast, env: THREE.Texture | null): RobotView {
  const entry = cast[id];
  const own = new THREE.Color(ROBOT_COLOURS[id]);
  const fire = fireOf(id);
  const ringColour = fire.light.clone();
  const rim = own.clone().multiplyScalar(0.75);
  const model = clone(entry.model.scene);
  const bones = new Map<string, THREE.Object3D>();
  const dressed = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  model.traverse((o) => {
    if (!bones.has(o.name)) bones.set(o.name, o);
    if (!(o instanceof THREE.Mesh)) return;
    const source = o.material as THREE.MeshStandardMaterial;
    if (!dressed.has(source)) {
      const steel = source.metalness > 0 && source.metalnessMap !== null;
      // Painted steel has its reflections to shape it; the flat fill would wash it out.
      const material = dress(source.clone(), steel ? { rim, key: STEEL.key, take: STEEL.take } : { rim, take: [0.75, 0.14] });
      if (steel) {
        material.envMap = env;
        material.envMapIntensity = STEEL.env;
      }
      dressed.set(source, material);
    }
    o.material = dressed.get(source)!;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
  });
  const geometries = weld(model);
  const materials: THREE.Material[] = [...dressed.values()];

  const mixer = new THREE.AnimationMixer(model);
  const clip = (name: string | undefined) => {
    const found = name ? THREE.AnimationClip.findByName(entry.model.animations, name) : undefined;
    return found ? mixer.clipAction(found) : undefined;
  };
  const idle = clip(entry.idle)!;
  const walk = clip(entry.walk)!;
  const stuck = clip(entry.stuck ?? 'stuck');
  for (const a of [idle, walk, stuck]) a?.play().setEffectiveWeight(0);
  idle.setEffectiveWeight(1);
  mixer.update(0);

  const sized = new THREE.Group();
  sized.add(model);
  sized.scale.setScalar(entry.scale);
  const turned = new THREE.Group();
  turned.add(sized);

  const node = model.getObjectByName('flame');
  let torch: THREE.Mesh | undefined;
  if (!node) {
    torch = new THREE.Mesh(
      mergeGeometries([paint(new THREE.CylinderGeometry(0.045, 0.03, 0.55, 7), 0x4a3220), paint(new THREE.CylinderGeometry(0.09, 0.055, 0.12, 8).translate(0, 0.3, 0), 0x35302c)])!,
      dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.3 })),
    );
    geometries.push(torch.geometry);
    materials.push(torch.material as THREE.Material);
    turned.add(torch);
  }

  const object = new THREE.Group();
  const circle = ring(ringColour, fire.gain);
  object.add(turned, circle);
  object.updateMatrixWorld(true);
  const height = new THREE.Box3().setFromObject(model, true).max.y;

  const flame = new THREE.Vector3();
  const spot = { x: 0, z: 0 };
  const offset = { x: 0, z: 0 };
  const stride = entry.stride ?? 0.92;
  let state: RobotState = 'ok';
  let heading: number | undefined;
  let want = 0;
  let phase = 0;
  let still = 1; // seconds since it last moved
  let walking = 0; // weight of the walk
  let breaking = 0; // weight of the stuck clip
  let clock = 0;
  let flare = 0;
  let dim = 1;
  const glow = () => ((circle.material as THREE.ShaderMaterial).uniforms.uGain!.value = fire.gain * (1 + flare * 0.8) * (0.4 + 0.6 * dim));
  let last: Spot | undefined;

  const settle = () => {
    object.updateMatrixWorld(true);
    if (torch) {
      torch.position.set(0.55, height * 0.62, 0.25);
      const [upper, fore, hand] = (entry.arm ?? []).map((n) => bones.get(n));
      if (upper && fore && hand) {
        const q = turned.getWorldQuaternion(new THREE.Quaternion());
        const local = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(q);
        aim(upper, fore, local(0.75, -0.28, 0.45));
        aim(fore, hand, local(0.18, 0.65, 0.75));
        object.updateMatrixWorld(true);
        torch.position.copy(turned.worldToLocal(hand.getWorldPosition(new THREE.Vector3()))).add(new THREE.Vector3(0.03, 0.14, 0.07));
      }
      object.updateMatrixWorld(true);
      torch.localToWorld(flame.set(0, 0.4, 0));
    } else node!.getWorldPosition(flame).y += 0.05;
  };

  const animate = () => {
    const rest = stuck ? breaking : 0;
    walk.setEffectiveWeight(walking * (1 - rest));
    idle.setEffectiveWeight((1 - walking) * (1 - rest));
    stuck?.setEffectiveWeight(rest);
    walk.time = phase * walk.getClip().duration;
    idle.time = (clock + 0.1) % idle.getClip().duration;
    if (stuck) stuck.time = clock % stuck.getClip().duration;
    mixer.update(0);
    // Models look along +z; heading is measured from +x towards +z.
    turned.rotation.y = Math.PI / 2 - (heading ?? want);
    settle();
  };

  const move = () => {
    const x = spot.x + offset.x;
    const z = spot.z + offset.z;
    object.position.set(x, 0, z);
    return { x, z };
  };

  return {
    id,
    object,
    flame,
    height,
    spot,
    offset,
    get state() {
      return state;
    },
    setPose(x, y, next) {
      spot.x = x / CELL - COLS / 2;
      spot.z = y / CELL - ROWS / 2;
      want = next;
      move();
    },
    setState(next) {
      state = next;
      const red = state === 'stuck' || state === 'trapped';
      ringColour.set(red ? RED : fire.light);
      rim.set(red ? RED : own).multiplyScalar(0.75);
    },
    crowd(next) {
      dim = next;
      glow();
    },
    sweep() {
      flare = 1;
    },
    hold(at) {
      heading = want;
      phase = at;
      walking = 1;
      last = move();
      animate();
    },
    fire(time) {
      if (state !== 'stuck' && state !== 'trapped') return { colour: fire.light, core: fire.core, size: (node ? 0.3 : 0.36) * Math.sqrt(fire.gain), power: 1.25 * fire.gain * dim };
      // A guttering flame: uneven, and now and then nearly out.
      const k = state === 'trapped' ? 0.85 + 0.15 * Math.sin(time * 4) : Math.sin(time * 31) + Math.sin(time * 17.3) + Math.sin(time * 5.7) > -0.9 ? 1 : 0.35;
      return { colour: new THREE.Color(RED), size: 0.36 * (0.55 + 0.45 * k), power: 1.25 * (0.4 + 0.6 * k) * dim };
    },
    update(dt) {
      clock += dt;
      const at = move();
      const covered = last ? Math.hypot(at.x - last.x, at.z - last.z) : 0;
      last = at;
      // A jump is a placing, not a walk.
      if (covered > 1e-5 && covered < 1) {
        phase = strideStep(phase, covered, stride);
        still = 0;
      } else still += dt;
      walking += ((still < 0.12 ? 1 : 0) - walking) * Math.min(1, dt * 10);
      breaking += ((state === 'stuck' || state === 'trapped' ? 1 : 0) - breaking) * Math.min(1, dt * 6);
      if (heading === undefined) heading = want;
      else heading += Math.atan2(Math.sin(want - heading), Math.cos(want - heading)) * Math.min(1, dt * 9);
      flare = Math.max(0, flare - dt * 2);
      glow();
      animate();
    },
    dispose() {
      object.removeFromParent();
      mixer.stopAllAction();
      mixer.uncacheRoot(model);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      circle.geometry.dispose();
      (circle.material as THREE.Material).dispose();
      model.traverse((o) => o instanceof THREE.SkinnedMesh && o.skeleton.dispose());
    },
  };
}

export function createRobots(ids: readonly RobotId[], cast: Cast, env: THREE.Texture | null = null): RobotView[] {
  return ids.map((id) => createRobot(id, cast, env));
}

/** Name tags in the page, over each head, kept out of each other's way. */
export function createTags(host: HTMLElement, robots: readonly RobotView[]) {
  const layer = document.createElement('div');
  layer.className = 'hud';
  host.append(layer);
  const tags = robots.map((r) => {
    const tag = document.createElement('div');
    tag.className = 'tag';
    tag.style.setProperty('--own', ROBOT_COLOURS[r.id]);
    const alarm = document.createElement('b');
    tag.append(ROBOT_NAMES[r.id], alarm);
    layer.append(tag);
    return { tag, alarm };
  });
  const head = new THREE.Vector3();
  return {
    place(camera: THREE.Camera, width: number, height: number) {
      const taken: { x: number; y: number }[] = [];
      robots.forEach((r, i) => {
        const { tag, alarm } = tags[i]!;
        const word = r.state === 'stuck' ? ' STUCK' : r.state === 'trapped' ? ' TRAPPED' : '';
        if (alarm.textContent !== word) alarm.textContent = word;
        head.copy(r.object.position).setY(r.height + 0.45).project(camera);
        const x = ((head.x + 1) / 2) * width;
        let y = ((1 - head.y) / 2) * height;
        while (taken.some((t) => Math.abs(t.x - x) < 110 && Math.abs(t.y - y) < 30)) y -= 32;
        taken.push({ x, y });
        tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      });
    },
    dispose: () => layer.remove(),
  };
}
