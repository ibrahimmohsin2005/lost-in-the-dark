/**
 * The four explorers, as listed in public/assets/explorers.json: a model is
 * swapped by editing that file alone. A model stands with its feet at y = 0 and
 * faces +z, has idle and walk clips and, ideally, a stuck clip, and has a node
 * called `flame` where its fire burns.
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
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
  /** Size and strength of its fire, 1 unless it burns inside something small. */
  flame?: number;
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
/** How far apart explorers are drawn when they stand on top of one another. */
const APART = 1.36;
/** The most an explorer is drawn away from where it is. */
const REACH = 1.4;
/** How fast a crowded pair swings round to its true sides, radians a second. */
const SWING = 8;
/** Two by two: which way each pair steps apart when nothing else says. */
const PLACES = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** How much each of several explorers standing together holds back its light, 1 when alone. */
export const share = (at: Spot, others: readonly Spot[]) =>
  1 / (1 + 0.75 * others.reduce((n, o) => n + Math.max(0, 1 - Math.hypot(o.x - at.x, o.z - at.z) / 2.6), 0));

/** Cells a second a figure may be drawn moving: twice the fastest walk. */
const GLIDE = 10;

/**
 * Where each explorer is drawn: those sharing a spot step apart, onto floor only.
 * `offsets` is where each was drawn last, relative to its spot, and `dt` the time
 * since. Pairs keep the sides they are on and swing round gradually, so two never
 * pass through each other as their ways part.
 */
export function spread<T extends Spot>(spots: readonly T[], isFree: (x: number, z: number) => boolean, offsets: readonly Spot[] = [], dt = Infinity, shown: readonly Spot[] = []): Spot[] {
  const home = Math.exp(-6 * dt);
  /** The spot itself and the way there from it must be floor. */
  const allowed = (i: number, x: number, z: number) => Math.hypot(x - spots[i]!.x, z - spots[i]!.z) <= REACH && isFree(x, z) && isFree((x + spots[i]!.x) / 2, (z + spots[i]!.z) / 2);
  /** As much of an offset as stays on floor all the way out from the spot. */
  const fit = (i: number, dx: number, dz: number) => {
    const s = spots[i]!;
    const steps = Math.ceil(Math.hypot(dx, dz) / 0.1);
    let best = 0;
    for (let n = 1; n <= steps; n++) {
      if (!allowed(i, s.x + (dx * n) / steps, s.z + (dz * n) / steps)) break;
      best = n / steps;
    }
    return { x: s.x + dx * best, z: s.z + dz * best };
  };
  const drawn = spots.map((_, i) => fit(i, (offsets[i]?.x ?? 0) * home, (offsets[i]?.z ?? 0) * home));
  // Those drawn on one point start two by two, or they would only ever part in a line.
  const stacked = drawn.map((p, i) => drawn.some((o, j) => j !== i && Math.hypot(o.x - p.x, o.z - p.z) < 0.05));
  drawn.forEach((p, i) => {
    const [x, z] = [p.x + (PLACES[i % 4]![0] * APART) / 2, p.z + (PLACES[i % 4]![1] * APART) / 2];
    if (stacked[i] && allowed(i, x, z)) Object.assign(p, { x, z });
  });
  /** Moves one as far as floor allows, sliding along a wall if need be; returns how far. */
  const push = (i: number, dx: number, dz: number) => {
    const p = drawn[i]!;
    for (const [x, z] of [[dx, dz], [dx, 0], [0, dz]] as const)
      if ((x || z) && allowed(i, p.x + x, p.z + z)) {
        p.x += x;
        p.z += z;
        return Math.hypot(x, z);
      }
    return 0;
  };
  for (let pass = 0; pass < 12; pass++)
    for (let i = 0; i < drawn.length; i++)
      for (let j = i + 1; j < drawn.length; j++) {
        const a = drawn[i]!;
        const b = drawn[j]!;
        const gap = Math.hypot(b.x - a.x, b.z - a.z);
        if (gap >= APART) continue;
        let angle = gap > 0.01 ? Math.atan2(b.z - a.z, b.x - a.x) : Math.atan2(PLACES[j % 4]![1] - PLACES[i % 4]![1], PLACES[j % 4]![0] - PLACES[i % 4]![0]);
        const tx = spots[j]!.x - spots[i]!.x;
        const tz = spots[j]!.z - spots[i]!.z;
        if (pass === 0 && Math.hypot(tx, tz) > 0.1) {
          let turn = Math.atan2(Math.sin(Math.atan2(tz, tx) - angle), Math.cos(Math.atan2(tz, tx) - angle));
          if (Math.abs(turn) > 3) turn = Math.abs(turn);
          angle += Math.sign(turn) * Math.min(Math.abs(turn), SWING * dt);
        } else if (gap >= APART - 0.001) continue;
        // Where the two should be, about the point between them.
        const mx = (a.x + b.x) / 2;
        const mz = (a.z + b.z) / 2;
        const hx = (Math.cos(angle) * APART) / 2;
        const hz = (Math.sin(angle) * APART) / 2;
        const moved = push(i, mx - hx - a.x, mz - hz - a.z);
        const other = push(j, mx + hx - b.x, mz + hz - b.z);
        // One against a wall leaves the whole step to the other.
        if (!moved) push(j, hx + mx - b.x, hz + mz - b.z);
        if (!other) push(i, mx - hx - a.x, mz - hz - a.z);
      }
  // Crowding and walls decide where each should be; from where it was last drawn
  // it goes there no faster than it can glide, round a corner one side at a time.
  drawn.forEach((p, i) => {
    const was = shown[i];
    if (!was) return;
    const dx = p.x - was.x;
    const dz = p.z - was.z;
    const k = (GLIDE * dt) / Math.hypot(dx, dz);
    if (k >= 1) return;
    const ways = [[dx, dz], [dx, 0], [0, dz]] as const;
    const way = ways.find(([x, z]) => (x || z) && isFree(was.x + x * k, was.z + z * k));
    // Where every way would cross a wall it steps straight there instead.
    if (way) Object.assign(p, { x: was.x + way[0] * k, z: was.z + way[1] * k });
  });
  return drawn;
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
  /** 0 leaves its flame and ring out, 1 is lit. */
  setLit(amount: number): void;
  /** A brief flare of its ring, as its sensor turns. */
  sweep(): void;
  /** Its own flame leaps up: it has just come upon a changed wall. */
  notice(): void;
  /** How far the flame is still leaping, 1 as it starts. */
  readonly alert: number;
  /** Holds one moment of the walk, for still pictures. */
  hold(stride: number): void;
  /** Its fire now: colour, hotter heart, size and how strongly it lights. */
  fire(time: number): { colour: THREE.Color; core?: THREE.Color; size: number; power: number };
  update(dt: number): void;
  dispose(): void;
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

/** `env` is what polished steel reflects; only the figures are given it. */
function createRobot(id: RobotId, cast: Cast, env: THREE.Texture | null): RobotView {
  const entry = cast[id];
  const own = new THREE.Color(ROBOT_COLOURS[id]);
  const ember = entry.flame ?? 1;
  const ringColour = own.clone();
  const rim = own.clone().multiplyScalar(0.75);
  const model = clone(entry.model.scene);
  const dressed = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  model.traverse((o) => {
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
  if (!node) throw new Error(`${entry.glb} has no node called "flame"`);

  const object = new THREE.Group();
  const circle = ring(ringColour, 1);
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
  let alert = 0;
  let dim = 1;
  let lit = 1;
  const glow = () => ((circle.material as THREE.ShaderMaterial).uniforms.uGain!.value = lit * (1 + flare * 0.8) * (0.4 + 0.6 * dim));
  let last: Spot | undefined;

  /** Its flame as it burns when nothing has just happened. */
  const steady = (time: number): ReturnType<RobotView['fire']> => {
    if (state !== 'stuck' && state !== 'trapped') return { colour: own, size: 0.3 * ember * lit, power: 1.25 * ember * dim * lit };
    // A guttering flame: uneven, and now and then nearly out.
    const k = state === 'trapped' ? 0.85 + 0.15 * Math.sin(time * 4) : Math.sin(time * 31) + Math.sin(time * 17.3) + Math.sin(time * 5.7) > -0.9 ? 1 : 0.35;
    return { colour: new THREE.Color(RED), size: 0.36 * (0.55 + 0.45 * k) * ember, power: 1.25 * (0.4 + 0.6 * k) * ember * dim };
  };

  const settle = () => {
    object.updateMatrixWorld(true);
    node.getWorldPosition(flame).y += 0.05 * ember;
  };

  const animate = () => {
    // While ground is covered it walks, stuck or not, so it never slides.
    const rest = stuck ? breaking * (1 - walking) : 0;
    walk.setEffectiveWeight(walking);
    idle.setEffectiveWeight(1 - walking - rest);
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
      ringColour.set(red ? RED : own);
      rim.set(red ? RED : own).multiplyScalar(0.75);
    },
    crowd(next) {
      dim = next;
      glow();
    },
    setLit(amount) {
      lit = amount;
      glow();
    },
    sweep() {
      flare = 1;
    },
    notice() {
      flare = alert = 1;
    },
    get alert() {
      return alert;
    },
    hold(at) {
      heading = want;
      phase = at;
      walking = 1;
      last = move();
      animate();
    },
    fire(time) {
      const burning = steady(time);
      if (!alert) return burning;
      return { ...burning, size: burning.size * (1 + 2.2 * alert), power: burning.power * (1 + 1.6 * alert) };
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
      alert = Math.max(0, alert - dt * 1.4);
      glow();
      animate();
    },
    dispose() {
      object.removeFromParent();
      mixer.stopAllAction();
      mixer.uncacheRoot(model);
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
      const taken: { x: number; y: number; w: number }[] = [];
      robots.forEach((r, i) => {
        const { tag, alarm } = tags[i]!;
        tag.hidden = !r.object.visible;
        if (tag.hidden) return;
        const word = r.state === 'stuck' ? ' STUCK' : r.state === 'trapped' ? ' TRAPPED' : '';
        if (alarm.textContent !== word) alarm.textContent = word;
        head.copy(r.object.position).setY(r.height + 0.45).project(camera);
        const x = ((head.x + 1) / 2) * width;
        let y = ((1 - head.y) / 2) * height;
        // As wide as it is now, so a longer word does not run into the next tag.
        const w = tag.offsetWidth || 110;
        while (taken.some((t) => Math.abs(t.x - x) < (t.w + w) / 2 + 4 && Math.abs(t.y - y) < 34)) y -= 36;
        taken.push({ x, y, w });
        tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      });
    },
    dispose: () => layer.remove(),
  };
}
