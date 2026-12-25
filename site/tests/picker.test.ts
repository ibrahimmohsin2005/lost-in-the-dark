/** The hover marker shows the block a press would take, also while the camera moves. */
import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import type { Stage } from '../src/scene/stage';
import { createPicker } from '../src/ui/picker';

const fakeStage = () => {
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  });
  const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 500);
  camera.position.set(0, 40, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return { canvas, camera, stage: { renderer: { domElement: canvas }, camera, scene: new THREE.Scene() } as unknown as Stage };
};
const pointer = (type: string, clientX: number, clientY: number) =>
  Object.assign(new Event(type), { clientX, clientY, button: 0, isPrimary: true });

describe('the marker under a resting pointer', () => {
  test('follows the camera, so it marks the block a press takes', () => {
    const { canvas, camera, stage } = fakeStage();
    const taken: number[][] = [];
    const picker = createPicker(stage, () => 'drop', (_, c, r) => taken.push([c, r]), () => false);
    canvas.dispatchEvent(pointer('pointermove', 500, 320));
    const before = picker.marker();
    camera.position.set(9, 30, 26);
    camera.lookAt(5, 0, 3); // as the director does, without a render in between
    picker.update();
    const after = picker.marker();
    canvas.dispatchEvent(pointer('pointerdown', 500, 320));
    expect([after.c, after.r]).toEqual(taken[0]);
    expect([after.c, after.r]).not.toEqual([before.c, before.r]);
  });

  test('appears when the camera brings the board under a pointer that was off it', () => {
    const { canvas, camera, stage } = fakeStage();
    camera.position.set(200, 40, 20);
    camera.lookAt(200, 0, 0);
    const picker = createPicker(stage, () => 'drop', () => {}, () => false);
    canvas.dispatchEvent(pointer('pointermove', 400, 300));
    expect(picker.marker().shown).toBe(false);
    camera.position.set(0, 40, 20);
    camera.lookAt(0, 0, 0);
    picker.update();
    expect(picker.marker().shown).toBe(true);
    canvas.dispatchEvent(pointer('pointerleave', 400, 300));
    picker.update();
    expect(picker.marker().shown).toBe(false);
  });

  test('stays away after a press until the pointer moves', () => {
    const { canvas, stage } = fakeStage();
    const picker = createPicker(stage, () => 'drop', () => {}, () => false);
    canvas.dispatchEvent(pointer('pointerdown', 500, 320));
    picker.update();
    expect(picker.marker().shown).toBe(false);
  });
});
