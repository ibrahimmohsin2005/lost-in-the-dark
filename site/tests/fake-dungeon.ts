/** Enough of a page, stage and cast to run the real createDungeon without a browser. */
import * as THREE from 'three';
import { vi } from 'vitest';
import { createDungeon } from '../src/scene/dungeon';
import { IDS, type Cast } from '../src/scene/robots';
import type { Stage, View } from '../src/scene/stage';
import { uniforms } from '../src/dungeon/shade';
import { fakeAssets } from './fake';

export interface FakeElement {
  className: string;
  textContent: string;
  children: FakeElement[];
  style: Record<string, unknown> & { setProperty(name: string, value: string): void };
  [key: string]: unknown;
}

function element(): FakeElement {
  const context: unknown = new Proxy({}, { get: (t: Record<string, unknown>, k: string) => (k in t ? t[k] : () => context), set: (t: Record<string, unknown>, k: string, v) => ((t[k] = v), true) });
  const self = {
    className: '',
    textContent: '',
    width: 0,
    height: 0,
    children: [] as FakeElement[],
    parent: undefined as FakeElement | undefined,
    style: { setProperty() {} } as FakeElement['style'],
    append(...items: (FakeElement | string)[]) {
      for (const item of items) {
        if (typeof item === 'string') self.textContent += item;
        else {
          item.parent = self;
          self.children.push(item as FakeElement);
        }
      }
    },
    remove() {
      const siblings = (self as { parent?: { children: unknown[] } }).parent?.children;
      siblings?.splice(siblings.indexOf(self), 1);
    },
    getContext: () => context,
  };
  return self as unknown as FakeElement;
}

export function fakePage() {
  vi.stubGlobal('document', { createElement: element });
  vi.spyOn(THREE.PMREMGenerator.prototype, 'fromScene').mockImplementation(() => new THREE.WebGLCubeRenderTarget(1));
  vi.spyOn(THREE.PMREMGenerator.prototype, 'dispose').mockImplementation(() => {});
}

export function fakeStage() {
  const drawing = new Set<() => void>();
  const frames: View[] = [];
  const camera = new THREE.PerspectiveCamera(26, 16 / 9, 1, 400);
  camera.position.set(0, 40, 30);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const canvas = Object.assign(new EventTarget(), { clientWidth: 1920, clientHeight: 1080 });
  const stage = {
    scene: new THREE.Scene(),
    camera,
    renderer: { domElement: canvas },
    onFrame() {},
    onDraw(cb: () => void) {
      drawing.add(cb);
      return () => void drawing.delete(cb);
    },
    frame: (view: View) => void frames.push(view),
    setTier() {},
    dispose() {},
  };
  return { stage: stage as unknown as Stage, drawing, frames };
}

/** Figures with a flame node and a bone each clip holds at its own height. */
export function fakeCast(): Cast {
  return Object.fromEntries(
    IDS.map((id) => {
      const scene = new THREE.Group();
      const flame = new THREE.Object3D();
      flame.name = 'flame';
      flame.position.set(0, 1.5, 0);
      const bone = new THREE.Object3D();
      bone.name = 'bone';
      scene.add(flame, bone, new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial()));
      const clips = ['idle', 'walk', 'stuck'].map((name, y) => new THREE.AnimationClip(name, 1, [new THREE.VectorKeyframeTrack('bone.position', [0, 1], [0, y, 0, 0, y, 0])]));
      return [id, { glb: id, scale: 1, walk: 'walk', idle: 'idle', stuck: 'stuck', stride: 0.92, model: { scene, animations: clips } }];
    }),
  ) as unknown as Cast;
}

export function makeDungeon(stage = fakeStage()) {
  const host = element();
  const dungeon = createDungeon({ stage: stage.stage, assets: fakeAssets(), cast: fakeCast(), host: host as unknown as HTMLElement });
  return { dungeon, host, ...stage };
}

export { uniforms };
