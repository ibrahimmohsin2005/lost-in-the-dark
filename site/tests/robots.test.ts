import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { uniforms } from '../src/scene/materials';
import { createRobots, ROBOT_COLOURS } from '../src/scene/robots';

const ids = ['ariadne', 'large', 'hdplanner', 'ours'] as const;
const triangles = (object: THREE.Object3D) => {
  let n = 0;
  object.traverse((o) => {
    if (o instanceof THREE.Mesh) n += (o.geometry.index?.count ?? o.geometry.getAttribute('position').count) / 3;
  });
  return n;
};
const colour = (slot: number) => '#' + uniforms.uRobotColor.value[slot]!.toArray().map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();

describe('createRobots', () => {
  it('builds four different machines under 1,500 triangles each', () => {
    const robots = createRobots(ids);
    const counts = robots.map((r) => triangles(r.object));
    for (const n of counts) expect(n).toBeLessThan(1500);
    expect(new Set(counts).size).toBe(4);
    robots.forEach((r) => r.dispose());
  });

  it('places a robot by maze pixel and feeds its light', () => {
    const [robot] = createRobots(['ariadne']);
    robot!.setPose(320, 240, Math.PI / 2);
    expect(robot!.object.position.toArray()).toEqual([0, 0, 0]);
    expect(robot!.object.rotation.y).toBeCloseTo(-Math.PI / 2);
    expect(uniforms.uRobotPos.value[0]!.toArray()).toEqual([0, 0, 1]);
    expect(colour(0)).toBe(ROBOT_COLOURS.ariadne);
    robot!.dispose();
    expect(uniforms.uRobotPos.value[0]!.z).toBe(0);
  });

  it('turns red only when stuck or trapped', () => {
    const [robot] = createRobots(['large']);
    for (const state of ['stuck', 'trapped'] as const) {
      robot!.setState(state);
      robot!.update(0.016);
      const [r, g, b] = uniforms.uRobotColor.value[0]!.toArray();
      expect(g!).toBeLessThan(r! * 0.35);
      expect(b!).toBeLessThan(r! * 0.35);
    }
    for (const state of ['done', 'ok'] as const) {
      robot!.setState(state);
      robot!.update(0.016);
      expect(uniforms.uRobotColor.value[0]!.y).toBeGreaterThan(0.2);
    }
    robot!.dispose();
  });

  it('sends a sweep out to the sensor range and ends it', () => {
    const [robot] = createRobots(['ours']);
    robot!.sweep();
    robot!.update(0.3);
    const sweep = uniforms.uSweep.value[0]!;
    expect(sweep.x).toBeGreaterThan(0);
    expect(sweep.x).toBeLessThan(5);
    expect(sweep.y).toBeGreaterThan(0);
    robot!.update(2);
    expect(sweep.y).toBe(0);
    robot!.dispose();
  });
});
