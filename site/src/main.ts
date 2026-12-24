import * as THREE from 'three';
import { COLS, decode, ROWS, type GalleryMaze } from './engine/grid';
import { startLook } from './look';
import { createNotice } from './notice';
import { createQuality, type Tier } from './scene/quality';
import { createStage, type Stage } from './scene/stage';
import { createWalls } from './scene/walls';
import './styles.css';

// ?maze=81 picks a gallery maze; ?tier=0 pins the effects; ?at=1500 holds the rise at 1.5 s.
const params = new URLSearchParams(location.search);
const number = (name: string) => {
  const value = Number(params.get(name) ?? NaN);
  return Number.isFinite(value) ? value : undefined;
};

const app = document.querySelector('#app')!;
const canvas = document.createElement('canvas');
// ?style=1 is the style frame of the new dungeon look, loaded on its own.
if (params.has('style')) await (await import('./dungeon/style')).startStyle(app as HTMLElement, params);
else {
app.replaceChildren(canvas);
let stage: Stage | undefined;
try {
  stage = createStage(canvas);
} catch (error) {
  console.error(error);
  app.replaceChildren(createNotice("This browser can't show 3D"));
}

  if (stage) await start(stage);
}

async function start(stage: Stage) {
  const lost = createNotice('The 3D view stopped. Waiting for it to come back…');
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault(); // without this the context never returns
    app.append(lost);
  });
  canvas.addEventListener('webglcontextrestored', () => lost.remove());

  const gallery: GalleryMaze[] = await (await fetch('./data/gallery.json')).json();
  const maze = decode((gallery.find((m) => m.id === number('maze')) ?? gallery[0]!).code);

  const walls = createWalls(maze);
  stage.scene.add(walls.object);
  // The whole board, so the framing gives nothing away about the maze.
  stage.frame(new THREE.Box3(new THREE.Vector3(-COLS / 2, 0, -ROWS / 2), new THREE.Vector3(COLS / 2, 1.25, ROWS / 2)));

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
  if (at !== undefined) return walls.seek(at);
  const test = startLook({ stage, walls, maze, params, host: app as HTMLElement });
  if (number('t') !== undefined) {
    // A held moment, for screenshots: no rise.
    walls.seek(Infinity);
    test.begin(true);
    look.risen = true;
  } else
    void walls.rise().then(() => {
      look.risen = true;
      test.begin(false);
    });
}
