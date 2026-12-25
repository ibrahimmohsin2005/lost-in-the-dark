/**
 * Pointing at the maze during a race: the square under the pointer, two cells by
 * two. It is found from the pointer and the camera alone, never from the stone,
 * so it behaves the same over ground nobody has seen.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import type { EditKind } from '../engine/world';
import type { Stage } from '../scene/stage';

const HEIGHT = 0.6;
const COLOUR: Record<EditKind, number> = { drop: 0x8fa6d8, smash: 0xd99a35 };
const GREY = 0x6e6a66;

export function createPicker(
  stage: Stage,
  tool: () => EditKind | null,
  choose: (kind: EditKind, c: number, r: number) => void,
  /** Whether it would be turned down where it is: the marker is grey there. */
  refused: (kind: EditKind, c: number, r: number) => boolean,
) {
  const canvas = stage.renderer.domElement;
  const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.16, depthTest: false, depthWrite: false });
  const cursor = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material);
  const line = new THREE.LineBasicMaterial({ depthTest: false });
  cursor.add(new THREE.LineSegments(new THREE.EdgesGeometry(cursor.geometry), line));
  cursor.renderOrder = 12;
  cursor.visible = false;
  stage.scene.add(cursor);

  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -HEIGHT);
  const hit = new THREE.Vector3();
  /** The top-left cell of the block under the pointer, or null off the board. */
  const block = (event: { clientX: number; clientY: number }) => {
    const box = canvas.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 2 - 1;
    const y = 1 - ((event.clientY - box.top) / box.height) * 2;
    stage.camera.updateMatrixWorld(); // it may have moved since the last frame drawn
    ray.setFromCamera(new THREE.Vector2(x, y), stage.camera);
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    const u = hit.x + COLS / 2;
    const v = hit.z + ROWS / 2;
    return u < 0 || v < 0 || u > COLS || v > ROWS ? null : { c: Math.round(u) - 1, r: Math.round(v) - 1 };
  };

  let over: { c: number; r: number } | null = null;
  /** Where the pointer rests: the camera moves under a still one. */
  let pointer: { clientX: number; clientY: number } | null = null;
  let grey = false;
  /** Explorers walk under a still pointer, so this is asked every frame. */
  const paint = () => {
    const kind = tool();
    if (!cursor.visible || !kind || !over) return;
    grey = refused(kind, over.c, over.r);
    const colour = grey ? GREY : COLOUR[kind];
    material.color.set(colour);
    line.color.set(colour);
  };
  const place = () => {
    over = tool() && pointer ? block(pointer) : null;
    cursor.visible = !!over;
    if (!over) return;
    cursor.position.set(over.c + 1 - COLS / 2, HEIGHT, over.r + 1 - ROWS / 2);
    paint();
  };
  const move = (event: PointerEvent) => {
    pointer = { clientX: event.clientX, clientY: event.clientY };
    place();
  };
  // The wall changes on the press itself: no click is lost to a slip of the hand.
  // With a tool in hand the camera takes the right button and two fingers only.
  const down = (event: PointerEvent) => {
    move(event);
    const kind = tool();
    if (!kind || event.button !== 0 || !event.isPrimary) return;
    const at = block(event);
    if (!at) return;
    choose(kind, at.c, at.r);
    // Out of the way, so what happens there is seen; it returns when the pointer moves.
    pointer = null;
    cursor.visible = false;
  };
  const leave = () => {
    pointer = null;
    cursor.visible = false;
  };
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointerleave', leave);

  return {
    hide: () => void (cursor.visible = false),
    /** Every frame, after the camera has moved. */
    update() {
      if (pointer) place();
    },
    marker: () => ({ shown: cursor.visible, grey, c: over?.c, r: over?.r }),
    /** Where the middle of the block with top-left cell (c, r) is on the page. */
    screenOf(c: number, r: number) {
      const box = canvas.getBoundingClientRect();
      const p = new THREE.Vector3(c + 1 - COLS / 2, HEIGHT, r + 1 - ROWS / 2).project(stage.camera);
      return { x: box.left + ((p.x + 1) / 2) * box.width, y: box.top + ((1 - p.y) / 2) * box.height };
    },
    dispose() {
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointerleave', leave);
      cursor.removeFromParent();
      cursor.geometry.dispose();
      cursor.children.forEach((c) => (c as THREE.LineSegments).geometry.dispose());
      material.dispose();
      line.dispose();
    },
  };
}
