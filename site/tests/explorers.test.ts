// @ts-expect-error no @types/node here; the test itself runs on node
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRobots, IDS, ROBOT_COLOURS, type Cast, type RobotId } from '../src/scene/robots';

const asset = (path: string) => new URL(`../public/assets/${path}`, import.meta.url);
const manifest = JSON.parse(readFileSync(asset('explorers.json')).toString());
const glb = (path: string) => {
  const b = readFileSync(asset(path));
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
};
/** Ground each walk covers at 1x, units per second, as measured on the models. */
const SPEED: Record<RobotId, number> = { ariadne: 0.92, large: 0.98, hdplanner: 0.83, ours: 0.87 };
const FIGURE: Record<RobotId, string> = { ariadne: 'knight', large: 'ranger', hdplanner: 'wizard', ours: 'rogue' };

/** A figure with nothing but a flame node, listed the way explorers.json lists it. */
function cast(): Cast {
  const clips = ['idle', 'walk', 'stuck'].map((name) => new THREE.AnimationClip(name, 1, []));
  return Object.fromEntries(
    IDS.map((id) => {
      const scene = new THREE.Group();
      const flame = new THREE.Object3D();
      flame.name = 'flame';
      flame.position.set(0, 1.5, 0);
      scene.add(flame, new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial()));
      return [id, { ...manifest[id], model: { scene, animations: clips } }];
    }),
  ) as unknown as Cast;
}

describe.each(IDS)('%s', (id) => {
  it('is its own finished figure, walking at the speed of its clip', () => {
    const entry = manifest[id];
    expect(entry.glb).toBe(`characters/${FIGURE[id]}.glb`);
    expect(entry.scale).toBe(1);
    const g = glb(entry.glb);
    const walk = g.animations.find((a: any) => a.name === entry.walk);
    const seconds = Math.max(...walk.samplers.map((s: any) => g.accessors[s.input].max[0]));
    expect(entry.stride).toBeCloseTo(SPEED[id] * seconds, 5);
  });

  it('burns in exactly its own colour', () => {
    const [robot] = createRobots([id], cast());
    expect(robot!.fire(0).colour.getHexString()).toBe(ROBOT_COLOURS[id].slice(1).toLowerCase());
    expect(robot!.fire(0).core).toBeUndefined();
    robot!.dispose();
  });
});

it('keeps the rogue flame small enough for its lantern, and dimmer', () => {
  const [knight, rogue] = createRobots(['ariadne', 'ours'], cast()).map((r) => r.fire(0));
  expect(rogue!.size / knight!.size).toBeCloseTo(0.45, 2);
  expect(rogue!.power / knight!.power).toBeCloseTo(0.45, 2);
});

it('has no stand-in figures left', () => {
  for (const name of ['ranger', 'wizard', 'rogue']) expect(existsSync(asset(`models/standin_${name}.glb`))).toBe(false);
  expect(readFileSync(asset('CREDITS.md')).toString()).not.toMatch(/stand-?in|quaternius/i);
});
