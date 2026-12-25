/**
 * What the audience's hand does to the dungeon, as seen: a wall falling and
 * striking, a wall bursting apart, and the trail of a stuck explorer. The walls
 * themselves change at once for everything but the eye.
 *
 * Only cells already on screen take part (walls.setCell says which), so an edit on
 * ground nobody has seen shows nothing at all, whether or not it changed anything.
 */
import * as THREE from 'three';
import { COLS } from '../engine/grid';
import type { Assets } from '../dungeon/assets';
import { inside, WALL } from '../dungeon/known';
import { stream } from '../dungeon/layout';
import { createDust } from './dust';
import { centreOf, createRubble, SLOTS, wallStones, type Spot } from './rubble';
import type { Tier } from './quality';
import type { Stage } from './stage';
import { createTrail } from './trail';
import type { Walls } from './walls';

/** Seconds a wall takes to fall, and from how high. */
export const FALL_S = 0.45;
const HEIGHT = 7;
const SHAKE_DROP = 0.3;
const SHAKE_SMASH = 0.18;

interface Falling extends ReturnType<typeof wallStones> {
  cells: number[];
  age: number;
  lift: number;
  near: number;
  struck: boolean;
  /** Frames the real stonework has stood in its place. */
  stood: number;
}

export interface Effects {
  object: THREE.Group;
  /** A wall drops on the 2 x 2 block whose top-left cell is (c, r). */
  drop(c: number, r: number): void;
  /** The wall on that block is smashed. */
  smash(c: number, r: number): void;
  /** An explorer has arrived somewhere, in world units: where a trail would run. */
  walked(slot: number, spot: Spot): void;
  /** 0 takes an explorer's trail away; up to 1 it burns brighter. */
  stuckTrail(slot: number, heat: number): void;
  /** Shows one explorer's trail alone, or everyone's. */
  solo(slot: number | null): void;
  update(dt: number): void;
  setTier(tier: Tier): void;
  stats(): { falling: number; chunks: number; dust: number; flash: number; shake: number };
  trails(): number[];
  dispose(): void;
}

const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function createEffects(stage: Stage, assets: Assets, walls: Walls, explorers: number): Effects {
  const object = new THREE.Group();
  object.name = 'effects';
  const rubble = createRubble(assets);
  const dust = createDust();
  const trails = Array.from({ length: explorers }, createTrail);
  object.add(rubble.object, dust.object, ...trails.map((t) => t.object));

  const falling: Falling[] = [];
  const random = stream(777);
  const around = (a: number) => (random() - 0.5) * a;
  let dusty = true;
  let shake = 0;
  let only: number | null = null;
  let time = 0;
  let now = { dust: 0, flash: 0 };
  // Every shader is built as the race opens, not as the first wall is dropped:
  // for two frames each mesh is drawn once, as nothing.
  let frames = 0;
  const restore: (() => void)[] = [];
  const warm = () => {
    if (frames === 0)
      object.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const counted = o instanceof THREE.InstancedMesh ? (o as { count: number }) : null;
        const geometry = o.geometry instanceof THREE.InstancedBufferGeometry ? o.geometry : null;
        const [visible, count, instances] = [o.visible, counted?.count, geometry?.instanceCount];
        o.visible = true;
        if (counted && !count) {
          // One of no size: every real use writes its own place before it counts it.
          const drawn = o as THREE.InstancedMesh;
          drawn.setMatrixAt(0, NOTHING);
          drawn.instanceMatrix.needsUpdate = true;
          counted.count = 1;
        }
        if (geometry && !instances) geometry.instanceCount = 1;
        restore.push(() => {
          o.visible = visible;
          if (counted) counted.count = count!;
          if (geometry) geometry.instanceCount = instances!;
        });
      });
    else if (frames === 2) restore.splice(0).forEach((undo) => undo());
    frames++;
  };

  // Added to where the camera has been put this frame; the next frame puts it back.
  const unshake = stage.onDraw(() => {
    if (!shake) return;
    stage.camera.position.x += shake * Math.sin(time * 71);
    stage.camera.position.y += shake * Math.sin(time * 53 + 1.7) * 0.7;
    stage.camera.position.z += shake * Math.sin(time * 61 + 4.2);
    stage.camera.updateMatrixWorld();
  });

  const block = (c: number, r: number) => [[c, r], [c + 1, r], [c, r + 1], [c + 1, r + 1]] as const;
  const middle = (cells: readonly number[]) => {
    const spots = cells.map(centreOf);
    return { x: spots.reduce((n, s) => n + s.x, 0) / cells.length, z: spots.reduce((n, s) => n + s.z, 0) / cells.length };
  };
  /** A ring of dust thrown out along the floor, and some that billows up. */
  const cloud = (cells: readonly number[], force: number, height: number, thick = 1) => {
    if (!dusty) return;
    const at = middle(cells);
    const share = cells.length / 4;
    for (let i = 0; i < 40 * share; i++) {
      const angle = (i / (40 * share)) * Math.PI * 2 + around(0.3);
      const speed = force * (7 + random() * 5);
      dust.puff(at.x + Math.cos(angle) * 0.9, 0.2, at.z + Math.sin(angle) * 0.9, Math.cos(angle) * speed, 0.15 + random() * 0.5, Math.sin(angle) * speed, 0.7 + random() * 0.8, 1.45, 0.95 * thick);
    }
    for (let i = 0; i < 14 * share; i++)
      dust.puff(at.x + around(1.8), random() * height, at.z + around(1.8), around(1.6) * force, 0.7 + random() * 1.5, around(1.6) * force, 0.55 + random() * 0.55, 1.6, 0.6 * thick);
  };

  /** Sparks thrown from where stone struck, `from` cells out from the middle. */
  const spray = (cells: readonly number[], count: number, from: number, height: number) => {
    const at = middle(cells);
    for (let i = 0; i < (count * cells.length) / 4; i++) {
      const angle = random() * Math.PI * 2;
      const speed = 3 + random() * 8;
      dust.spark(at.x + Math.cos(angle) * from, height + random() * 0.5, at.z + Math.sin(angle) * from, Math.cos(angle) * speed, 2 + random() * 7, Math.sin(angle) * speed, 0.3 + random() * 0.55);
    }
  };

  /** Takes these cells out of whatever is still falling; returns how high they were. */
  const stop = (cells: readonly number[]) => {
    let lift = 0;
    for (let i = falling.length - 1; i >= 0; i--) {
      const wall = falling[i]!;
      const left = wall.cells.filter((cell) => !cells.includes(cell));
      if (left.length === wall.cells.length) continue;
      lift = Math.max(lift, wall.lift);
      for (const cell of wall.cells) if (!left.includes(cell)) walls.release(cell);
      if (!left.length) falling.splice(i, 1);
      else Object.assign(wall, { cells: left, ...wallStones(left) });
    }
    return lift;
  };

  const strike = (wall: Falling) => {
    wall.struck = true;
    wall.lift = 0;
    wall.near = 1;
    for (const cell of wall.cells) walls.release(cell);
    const at = middle(wall.cells);
    cloud(wall.cells, 1, 0.9);
    rubble.grit(wall.cells);
    spray(wall.cells, 60, 1.05, 0.15);
    dust.flash(at.x, 2.2, at.z, 2.4);
    shake = Math.max(shake, SHAKE_DROP);
  };

  return {
    object,
    drop(c, r) {
      const still = calm();
      const cells: number[] = [];
      for (const [x, y] of block(c, r)) if (inside(x, y) && walls.setCell(x, y, true, 'drop')) cells.push(y * COLS + x);
      if (!cells.length || still) return;
      // Too many at once: the oldest lands early.
      if (falling.length >= SLOTS) {
        const oldest = falling.shift()!;
        if (!oldest.struck) for (const cell of oldest.cells) walls.release(cell);
      }
      for (const cell of cells) walls.hold(cell);
      falling.push({ cells, ...wallStones(cells), age: 0, lift: HEIGHT, near: 0, struck: false, stood: 0 });
    },
    smash(c, r) {
      const cells: number[] = [];
      // With reduced motion the wall simply dissolves.
      const mode = calm() ? 'instant' : 'smash';
      for (const [x, y] of block(c, r)) if (inside(x, y) && walls.setCell(x, y, false, mode)) cells.push(y * COLS + x);
      if (!cells.length) return;
      const lift = stop(cells);
      if (calm()) return;
      rubble.burst(cells, lift);
      cloud(cells, 0.8, 1.2 + lift, 0.7);
      const at = middle(cells);
      spray(cells, 28, 0.5, 0.7 + lift);
      dust.flash(at.x, 1.8 + lift, at.z, 1.2);
      shake = Math.max(shake, SHAKE_SMASH);
    },
    walked: (slot, spot) => trails[slot]!.walked(spot),
    stuckTrail: (slot, heat) => trails[slot]!.set(heat),
    solo(slot) {
      only = slot;
    },
    update(dt) {
      time += dt;
      shake *= Math.exp(-9 * dt);
      if (shake < 0.006) shake = 0;
      for (let i = falling.length - 1; i >= 0; i--) {
        const wall = falling[i]!;
        wall.age += dt;
        if (!wall.struck) {
          const k = Math.min(1, wall.age / FALL_S);
          wall.lift = HEIGHT * (1 - k * k);
          wall.near = k * k;
          if (k >= 1) strike(wall);
          continue;
        }
        // It stands in for the wall until the wall itself is there.
        if (wall.cells.every((cell) => walls.built[cell] === WALL)) wall.stood++;
        if (wall.stood > 2 || wall.age > FALL_S + 1) falling.splice(i, 1);
      }
      rubble.falling(falling);
      rubble.update(dt, walls.built);
      now = dust.update(dt);
      trails.forEach((trail, i) => {
        trail.update(dt);
        if (only !== null && i !== only) trail.object.visible = false;
      });
      if (frames < 3) warm();
    },
    setTier(tier) {
      dusty = tier < 2;
      if (!dusty) dust.clear();
      dust.setGlow(tier < 3);
    },
    stats: () => ({ falling: falling.length, chunks: rubble.alive(), dust: now.dust, flash: now.flash, shake }),
    trails: () => trails.map((t) => t.heat),
    dispose() {
      unshake();
      falling.length = 0;
      rubble.dispose();
      dust.dispose();
      for (const trail of trails) trail.dispose();
      object.removeFromParent();
    },
  };
}
