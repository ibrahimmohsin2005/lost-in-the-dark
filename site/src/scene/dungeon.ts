/**
 * The dungeon as a whole: walls, darkness, fire and the four explorers. Feed it
 * what each explorer knows and where each one is; it does the rest. It never sees
 * the maze itself. For a new race, dispose of it and create another: it remembers
 * what was known, so it is not cleared and reused.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import type { Assets } from '../dungeon/assets';
import { createFlames, type Flame } from '../dungeon/flames';
import { knownPoints } from '../dungeon/framing';
import { isFloor } from '../dungeon/known';
import { createLightMap, PER_UNIT, type Source } from '../dungeon/lightmap';
import { braziers, EDGE_Y, edgeTorches, TORCH_OUT, TORCH_Y } from '../dungeon/props';
import { uniforms } from '../dungeon/shade';
import { candleFlames } from '../dungeon/story';
import { createEffects, type Effects } from './effects';
import { createFog, type Fog } from './fog';
import type { Tier } from './quality';
import { createHeadings } from './heading';
import { createRobots, createTags, IDS, share, spread, type Cast, type RobotId, type RobotView } from './robots';
import type { Stage, View } from './stage';
import { createWalls, type Walls } from './walls';

const FIRE = new THREE.Color(1.0, 0.42, 0.1);
/** Seconds for a found torch to catch. */
const IGNITE_S = 0.7;

/** Warm openings in a dim hall: what polished steel has to reflect. */
function hall(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  const panel = (colour: number, k: number, w: number, h: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 1, 0);
    room.add(m);
  };
  room.background = new THREE.Color(0x1a1714);
  panel(0xffa860, 4.5, 2.2, 3, 4, 3, 3);
  panel(0x8fb0e0, 2.6, 2, 4, -5, 2.5, -2);
  panel(0xffe2c0, 1.6, 8, 3, 0, 7, 0);
  panel(0x6a5a48, 1.0, 9, 2, 0, 1.5, 7);
  panel(0x281c12, 1.0, 20, 20, 0, -2, 0);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.03);
  pmrem.dispose();
  room.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
  return target;
}

export interface Dungeon {
  walls: Walls;
  fog: Fog;
  robots: RobotView[];
  /** Walls falling and breaking, and stuck explorers' trails. */
  effects: Effects;
  /** Where each is heading, by the same slot. */
  headings: ReturnType<typeof createHeadings>;
  /**
   * Shows one explorer's world alone: its own map, its figure, flame, heading and
   * trail. Null shows everyone's.
   */
  solo(slot: number | null): void;
  /** Advances everything by dt seconds. */
  update(dt: number): void;
  /** Finishes any building, fading and light at once, for a first picture or a still. */
  settle(): void;
  /** Holds the camera on one view instead of following the known; null follows again. */
  hold(view: View | null): void;
  setTier(tier: Tier): void;
  /** Cells: how far the furthest explorer has got from where its light is. */
  lightLag(): number;
  /** Milliseconds: the longest single stage of an update since `reset`. */
  readonly longest: Record<string, number>;
  resetTimes(): void;
  dispose(): void;
}

export interface DungeonOptions {
  stage: Stage;
  assets: Assets;
  cast: Cast;
  host: HTMLElement;
  /** Who stands in it: all four, or nobody for the drawing board. */
  ids?: readonly RobotId[];
}

export function createDungeon(options: DungeonOptions): Dungeon {
  const { stage, assets, cast, host, ids = IDS } = options;
  let env = hall(stage.renderer);
  const fog = createFog();
  const walls = createWalls(assets, (c, r, wall) => fog.observe(c, r, wall));
  const robots = createRobots(ids, cast, env.texture);
  const flames = createFlames(400);
  const headings = createHeadings(ids);
  const torchLight = createLightMap();
  const flameLight = createLightMap();
  uniforms.uTorchL.value = torchLight.light;
  uniforms.uTorchF.value = torchLight.from;
  uniforms.uFlameL.value = flameLight.light;
  uniforms.uFlameF.value = flameLight.from;
  // Before the tags, so that they follow the camera as it is shaken.
  const effects = createEffects(stage, assets, walls, robots.length);
  stage.scene.add(walls.object, fog.object, ...robots.map((r) => r.object), flames.object, headings.object, effects.object);
  const tags = createTags(host, robots);
  const canvas = stage.renderer.domElement;
  // After whatever moved the camera or the explorers this frame.
  const untag = stage.onDraw(() => tags.place(stage.camera, canvas.clientWidth, canvas.clientHeight));

  // The environment map is a render target: a lost context empties it.
  const restored = () => {
    env.dispose();
    env = hall(stage.renderer);
    for (const r of robots)
      r.object.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.envMap) o.material.envMap = env.texture;
      });
  };
  canvas.addEventListener('webglcontextrestored', restored);

  const longest: Record<string, number> = {};
  const timed = <T>(name: string, work: () => T): T => {
    const from = performance.now();
    const out = work();
    longest[name] = Math.max(longest[name] ?? 0, performance.now() - from);
    return out;
  };

  let seen = -1;
  let time = 0;
  let held: View | null = null;
  let sinceFrame = 0;
  /** How far each found torch has caught. */
  const ignited = new Map<string, number>();

  const follow = (ease: boolean) => {
    if (held) return;
    const stands = robots.map((r) => r.object.position);
    stage.frame({ points: knownPoints(walls.built, stands), elevation: 58, azimuth: -4, fill: 0.975 }, ease);
  };

  /** What has to follow new rock, one part to a frame so none carries it all. */
  const follows = [
    () => timed('darkness', () => fog.reveal(walls.built)),
    () =>
      timed('light walls', () => {
        torchLight.setKnown(walls.built);
        flameLight.setKnown(walls.built);
      }),
    () => timed('camera', () => follow(true)),
  ];
  const due: (() => void)[] = [];
  const waited = { follow: 0, torch: 0 };

  const arrange = (dt: number) => {
    // Floor in the stone that stands and in the latest that is known: never a wall about to rise.
    const free = (x: number, z: number) => {
      const c = Math.floor(x + COLS / 2);
      const r = Math.floor(z + ROWS / 2);
      return isFloor(walls.built, c, r) && isFloor(fog.known, c, r);
    };
    const shown = robots.filter((r) => r.object.visible);
    const drawn = spread(
      shown.map((r) => r.spot),
      free,
      shown.map((r) => r.offset),
      dt,
      Number.isFinite(dt) ? shown.map((r) => r.object.position) : [],
    );
    shown.forEach((r, i) => {
      r.offset.x = drawn[i]!.x - r.spot.x;
      r.offset.z = drawn[i]!.z - r.spot.z;
      r.crowd(share(drawn[i]!, drawn.filter((_, j) => j !== i)));
    });
  };

  /** Brings the fires and their light up to date. */
  const burn = (dt: number, budget: { torches: number; flames: number; torchTiles: number; flameTiles: number }) => {
    const all = [...walls.plan.torches, ...edgeTorches()];
    const stands = robots.filter((r) => r.object.visible).map((r) => r.object.position);
    // Wall torches burn lower where an explorer stands, so its own colour carries.
    const yielding = (x: number, z: number) => Math.min(1, ...stands.map((s) => 0.3 + 0.7 * Math.max(0, (Math.hypot(s.x - x, s.z - z) - 2) / 3.5)));
    const fires: Flame[] = [];
    const sources: Source[] = [];
    for (const t of all) {
      const id = `${t.x},${t.z},${t.nx},${t.nz}`;
      const caught = t.cell < 0 ? 1 : Math.min(1, (ignited.get(id) ?? 0) + dt / IGNITE_S);
      ignited.set(id, caught);
      fires.push({ x: t.x + t.nx * TORCH_OUT, y: (t.cell < 0 ? EDGE_Y : TORCH_Y) + 0.1, z: t.z + t.nz * TORCH_OUT, size: 0.46 * (0.3 + 0.7 * caught), colour: FIRE, seed: Math.round((t.x + 40) * 2) * 97 + Math.round((t.z + 30) * 2) });
      sources.push({
        id,
        x: t.x + t.nx * (t.cell < 0 ? 0.2 : 0.55),
        z: t.z + t.nz * (t.cell < 0 ? 0.2 : 0.55),
        height: 1.7,
        colour: FIRE,
        // In steps, so a passing explorer does not have the light redone every frame.
        power: Math.round(1.6 * yielding(t.x, t.z) * caught * 25) / 25,
        radius: 6,
      });
    }
    braziers().forEach((b, i) => {
      fires.push({ x: b.x, y: 2.42, z: b.z, size: 1.1, colour: FIRE, seed: 900 + i });
      sources.push({ id: `brazier${i}`, x: b.x, z: b.z, height: 3.2, colour: FIRE, power: 1.5, radius: 9 });
    });
    fires.push(...candleFlames(walls.plan));
    const own: Source[] = robots.map((r, i) => {
      const f = r.fire(time);
      if (r.object.visible) fires.push({ x: r.flame.x, y: r.flame.y, z: r.flame.z, size: f.size, colour: f.colour, core: f.core, seed: 1000 + i });
      // On the light map's own grid: a share is kept while the light stays on one
      // spot of it, so it must not depend on just when it was worked out.
      const snap = (v: number) => Math.round(v * PER_UNIT) / PER_UNIT;
      return { id: r.id, x: snap(r.object.position.x), z: snap(r.object.position.z), height: 2.1, colour: f.colour, power: f.power, radius: 5.2 };
    });
    flames.set(fires);
    // A few shares and squares a frame, so no frame carries a whole relighting.
    timed('torch light', () => torchLight.bake(sources, budget.torches, budget.torchTiles));
    timed('flame light', () => flameLight.bake(own, budget.flames, budget.flameTiles));
  };

  return {
    walls,
    fog,
    robots,
    effects,
    headings,
    longest,
    lightLag: () =>
      Math.max(
        ...robots.map((r) => {
          const lit = flameLight.stands(r.id);
          return lit ? Math.hypot(r.object.position.x - lit.x, r.object.position.z - lit.z) : Infinity;
        }),
      ),
    solo(slot) {
      const view = (k: number) => Number(slot === null || slot === k);
      fog.setView([view(0), view(1), view(2), view(3)], slot === null);
      // At once: a wall changed before the next frame must meet the map now shown.
      walls.setKnown(fog.known);
      robots.forEach((r, i) => {
        r.object.visible = !!view(i);
        r.setLit(view(i));
      });
      headings.solo(slot);
      effects.solo(slot);
    },
    resetTimes() {
      for (const key of Object.keys(longest)) delete longest[key];
    },
    update(dt) {
      const whole = performance.now();
      // A long gap is a hidden tab: nothing jumps on the way back.
      const step = Math.min(dt, 0.1);
      time += step;
      uniforms.uTime.value = 3 + time;
      if (fog.version !== seen) {
        seen = fog.version;
        walls.setKnown(fog.known);
      }
      // First, so that a wall which lands this frame is laid this frame.
      timed('effects', () => effects.update(step));
      const started = performance.now();
      const built = walls.step();
      if (performance.now() - started > 0.05) {
        const name = built ? 'rock' : 'stone';
        longest[name] = Math.max(longest[name] ?? 0, performance.now() - started);
      }
      // A frame that rebuilt something does nothing else heavy.
      const heavy = performance.now() - started > 1;
      // Each follow-up waits its turn, but constant rebuilding cannot hold it off for good.
      if (built) due.push(...follows.filter((f) => !due.includes(f)));
      else if (due.length && (!heavy || waited.follow >= 3)) {
        due.shift()!();
        waited.follow = 0;
      } else waited.follow++;
      const busy = (heavy || due.length > 0) && waited.torch < 6;
      waited.torch = busy ? waited.torch + 1 : 0;
      arrange(step);
      for (const r of robots) r.update(step);
      headings.update(robots.map((r) => r.object.position));
      timed('fading', () => {
        walls.update(step);
        fog.update(step);
      });
      // The explorers' own light follows them every frame, more of it the longer
      // the frame, so none falls behind on a slow machine. Wall torches can wait.
      burn(step, { torches: busy ? 0 : 1, torchTiles: busy ? 0 : 48, flames: Math.max(1, Math.round(step * 60)), flameTiles: Infinity });
      sinceFrame += step;
      if (sinceFrame > 0.5) {
        sinceFrame = 0;
        follow(true);
      }
      longest.update = Math.max(longest.update ?? 0, performance.now() - whole);
    },
    settle() {
      uniforms.uTime.value = 3 + time;
      seen = fog.version;
      walls.setKnown(fog.known);
      walls.settle();
      due.length = 0;
      fog.reveal(walls.built);
      fog.settle();
      torchLight.setKnown(walls.built);
      flameLight.setKnown(walls.built);
      arrange(Infinity);
      for (const r of robots) r.update(0);
      for (const t of walls.plan.torches) ignited.set(`${t.x},${t.z},${t.nx},${t.nz}`, 1);
      burn(0, { torches: Infinity, flames: Infinity, torchTiles: Infinity, flameTiles: Infinity });
      follow(false);
    },
    hold(view) {
      held = view;
      if (view) stage.frame(view);
      else follow(false);
    },
    setTier(tier) {
      stage.setTier(tier);
      fog.setLayers(tier >= 2 ? 1 : 3);
      flames.setSparks(tier < 2);
      effects.setTier(tier);
    },
    dispose() {
      canvas.removeEventListener('webglcontextrestored', restored);
      untag();
      tags.dispose();
      robots.forEach((r) => r.dispose());
      headings.dispose();
      effects.dispose();
      walls.dispose();
      fog.dispose();
      flames.dispose();
      torchLight.dispose();
      flameLight.dispose();
      env.dispose();
    },
  };
}
