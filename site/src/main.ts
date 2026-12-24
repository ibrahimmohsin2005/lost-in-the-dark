import * as THREE from 'three';
import { COLS, decode, ROWS, type GalleryMaze } from './engine/grid';
import { createQuality, type Tier } from './scene/quality';
import { createStage } from './scene/stage';
import { createWalls, wallCells } from './scene/walls';
import './styles.css';

// ?maze=81 picks a gallery maze; ?tier=0 pins the effects; ?at=1500 holds the rise at 1.5 s.
const params = new URLSearchParams(location.search);
const number = (name: string) => {
  const value = Number(params.get(name) ?? NaN);
  return Number.isFinite(value) ? value : undefined;
};

const canvas = document.createElement('canvas');
document.querySelector('#app')!.replaceChildren(canvas);

const gallery: GalleryMaze[] = await (await fetch('./data/gallery.json')).json();
const maze = decode((gallery.find((m) => m.id === number('maze')) ?? gallery[0]!).code);

const stage = createStage(canvas);
const walls = createWalls(maze);
stage.scene.add(walls.object);

const box = new THREE.Box3();
for (const { c, r } of wallCells(maze)) {
  box.expandByPoint(new THREE.Vector3(c - COLS / 2, 0, r - ROWS / 2));
  box.expandByPoint(new THREE.Vector3(c - COLS / 2 + 1, 1.25, r - ROWS / 2 + 1));
}
stage.frame(box);

const tier = ([0, 1, 2, 3, 4] as const).find((t: Tier) => t === number('tier'));
const quality = createQuality(stage.renderer, tier);
quality.onChange((t) => stage.setTier(t));
stage.setTier(quality.tier);
stage.onFrame((dt) => {
  quality.sample(dt);
  walls.update(dt);
});

const look = { risen: false, drawCalls: () => stage.renderer.info.render.calls, tier: () => quality.tier };
Object.assign(window, { look });

const at = number('at');
if (at !== undefined) walls.seek(at);
else void walls.rise().then(() => (look.risen = true));
