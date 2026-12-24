/**
 * The style frame: a staged, held moment of gallery maze 81 to judge the look by.
 * ?style=1&maze=81&view=wide|close|lit
 */
import * as THREE from 'three';
import { COLS, decode, ROWS, type GalleryMaze, type Maze } from '../engine/grid';
import { createNotice } from '../notice';
import { loadAssets } from './assets';
import { createFigure, IDS, loadCast, ROBOT_COLOURS, ROBOT_NAMES } from './figures';
import { createFlames, createMist, type Flame } from './flames';
import { layout } from './layout';
import { createLightMap, type Source } from './lightmap';
import { createMasonry } from './masonry';
import { braziers, createProps, EDGE_Y, edgeTorches, TORCH_OUT, TORCH_Y } from './props';
import { createReveal, sightAlong } from './reveal';
import { uniforms } from './shade';
import { createStage, type View } from './stage';

type Corner = [number, number];
interface Staged {
  maze: Maze;
  /** Grid corners each explorer has walked to, in order; the last is where it stands. */
  routes: Corner[][];
  /** Other corners someone has visited, to widen what is known. */
  also: Corner[];
  headings: number[];
}

const FIRE = new THREE.Color(1.0, 0.42, 0.1);
const at = ([c, r]: Corner) => ({ x: c - COLS / 2, z: r - ROWS / 2 });

/** The shortest way between two corners with room for an explorer. */
function path(maze: Maze, from: Corner, to: Corner): Corner[] {
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && maze.cells[r * COLS + c] === 1;
  const open = (c: number, r: number) => free(c, r) && free(c - 1, r) && free(c, r - 1) && free(c - 1, r - 1);
  const key = (c: number, r: number) => r * COLS + c;
  const parent = new Map<number, number>([[key(...to), -1]]);
  const queue = [key(...to)];
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    for (const [dc, dr] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const c = (i % COLS) + dc;
      const r = Math.floor(i / COLS) + dr;
      if (!open(c, r) || parent.has(key(c, r))) continue;
      parent.set(key(c, r), i);
      queue.push(key(c, r));
    }
  }
  const out: Corner[] = [];
  for (let i = key(...from); i !== -1 && parent.has(i); i = parent.get(i)!) out.push([i % COLS, Math.floor(i / COLS)]);
  return out;
}

function dungeonMoment(maze: Maze): Staged {
  const start: Corner = [maze.start.c + 1, maze.start.r + 1];
  // Hand-picked for maze 81; three stand close enough for one torchlit picture.
  const goals: Corner[] = [[16, 14], [8, 17], [16, 18], [20, 20]];
  return {
    maze,
    routes: goals.map((g) => path(maze, start, g)),
    also: [...path(maze, start, [18, 10]), ...path(maze, [18, 10], [26, 8]), ...path(maze, [8, 17], [8, 21])],
    headings: [Math.PI / 2 + 0.1, 0.25, -Math.PI / 2 + 0.25, Math.PI + 0.35],
  };
}

export async function startStyle(app: HTMLElement, params: URLSearchParams) {
  const view = params.get('view') ?? 'wide';
  const canvas = document.createElement('canvas');
  app.replaceChildren(canvas);
  let stage: ReturnType<typeof createStage>;
  try {
    stage = createStage(canvas);
  } catch {
    return void app.replaceChildren(createNotice("This browser can't show 3D"));
  }
  const [assets, cast, gallery] = await Promise.all([
    loadAssets(Math.min(8, stage.renderer.capabilities.getMaxAnisotropy())),
    loadCast(),
    fetch('./data/gallery.json').then((r) => r.json() as Promise<GalleryMaze[]>),
  ]);
  const wanted = Number(params.get('maze') ?? 81);
  const staged = dungeonMoment(decode((gallery.find((m) => m.id === wanted) ?? gallery[0]!).code));
  const { maze } = staged;
  const stands = staged.routes.map((r, i) => at(r.at(-1) ?? [maze.start.c + 1 + i, maze.start.r + 1]));

  const walked = [...staged.routes.flat(), ...staged.also].map(at);
  const everything = view === 'lit';
  const reveal = createReveal(maze, everything ? null : sightAlong(maze, walked));
  uniforms.uCellMask.value = reveal.cellTexture;
  uniforms.uSoft.value = reveal.softTexture;
  uniforms.uWallBlur.value = wallBlur(maze);

  const plan = layout(maze);
  stage.scene.add(createMasonry(maze, plan, assets).object, createProps(plan, assets), createMist());

  // ---- light: discovered torches burn, and each explorer carries its own ----
  const open = (x: number, z: number) => {
    const c = Math.floor(x + COLS / 2);
    const r = Math.floor(z + ROWS / 2);
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
    return maze.cells[r * COLS + c] === 1;
  };
  const burning = [...plan.torches.filter((t) => reveal.cells[t.cell]), ...edgeTorches()];
  const sources: Source[] = burning.map((t) => ({
    x: t.x + t.nx * (t.cell < 0 ? 0.2 : 0.55),
    z: t.z + t.nz * (t.cell < 0 ? 0.2 : 0.55),
    height: 1.7,
    colour: FIRE,
    power: 1.6,
    radius: 6,
  }));
  const flames: Flame[] = burning.map((t) => ({ x: t.x + t.nx * TORCH_OUT, y: (t.cell < 0 ? EDGE_Y : TORCH_Y) + 0.1, z: t.z + t.nz * TORCH_OUT, size: 0.46, colour: FIRE }));
  for (const b of braziers()) {
    flames.push({ x: b.x, y: 2.42, z: b.z, size: 1.1, colour: FIRE });
    sources.push({ x: b.x, z: b.z, height: 3.2, colour: FIRE, power: 1.5, radius: 9 });
  }

  const figures = IDS.map((id, i) => {
    const figure = createFigure(id, cast);
    const spot = stands[i]!;
    figure.pose(spot.x, spot.z, staged.headings[i]!, 0.18 + i * 0.23);
    stage.scene.add(figure.object);
    return figure;
  });
  const own: Source[] = figures.map((f) => {
    const colour = new THREE.Color(ROBOT_COLOURS[f.id]);
    flames.push({ x: f.flame.x, y: f.flame.y, z: f.flame.z, size: 0.36, colour });
    return { x: f.object.position.x, z: f.object.position.z, height: 2.1, colour, power: 1.25, radius: 5.2 };
  });
  stage.scene.add(createFlames(flames));

  const torchLight = createLightMap(open);
  torchLight.bake(sources);
  const flameLight = createLightMap(open);
  flameLight.bake(own);
  uniforms.uTorchL.value = torchLight.light;
  uniforms.uTorchF.value = torchLight.from;
  uniforms.uFlameL.value = flameLight.light;
  uniforms.uFlameF.value = flameLight.from;

  stage.frame(framing(view, figures.map((f) => f.object.position)));

  // ---- the page ----
  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = `<div class="label">LOOK TEST, NOT A LIVE RACE</div>`;
  const tags = figures.map((f) => {
    const tag = document.createElement('div');
    tag.className = 'tag';
    tag.textContent = ROBOT_NAMES[f.id];
    tag.style.setProperty('--own', ROBOT_COLOURS[f.id]);
    hud.append(tag);
    return tag;
  });
  app.append(hud);
  const head = new THREE.Vector3();
  const placeTags = () => {
    const taken: { x: number; y: number }[] = [];
    figures.forEach((f, i) => {
      head.copy(f.object.position).setY(f.height + 0.45).project(stage.camera);
      const x = ((head.x + 1) / 2) * canvas.clientWidth;
      let y = ((1 - head.y) / 2) * canvas.clientHeight;
      while (taken.some((t) => Math.abs(t.x - x) < 110 && Math.abs(t.y - y) < 30)) y -= 32;
      taken.push({ x, y });
      tags[i]!.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    });
  };

  let frames = 0;
  let began: number | undefined;
  stage.renderer.setAnimationLoop((now: number) => {
    began ??= now;
    uniforms.uTime.value = 3 + (params.has('hold') ? 0 : (now - began) / 1000);
    stage.render();
    placeTags();
    if (++frames === 20) Object.assign(window, { done: true });
  });
  Object.assign(window, {
    info: () => ({
      calls: stage.renderer.info.render.calls,
      triangles: stage.renderer.info.render.triangles,
      fps: Math.round((frames * 1000) / (performance.now() - (began ?? 0))),
    }),
  });
}

function framing(view: string, stands: THREE.Vector3[]): View {
  const box = (x0: number, z0: number, x1: number, z1: number, top = 1.4) =>
    new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x1, top, z1));
  if (view === 'close') {
    const near = new THREE.Box3().setFromPoints([stands[0]!, stands[2]!, stands[3]!]).expandByVector(new THREE.Vector3(1.5, 0, 1.0));
    near.max.y = 2.6;
    return { box: near, elevation: 42, azimuth: -18, fill: 0.93 };
  }
  return { box: box(-COLS / 2 - 1.6, -ROWS / 2 - 1.2, COLS / 2 + 1.6, ROWS / 2 + 1.4), elevation: 58, azimuth: -4, fill: 0.95 };
}

/** Where walls are, blurred, for the shade and grime at their feet. */
function wallBlur(maze: Maze) {
  const S = 8;
  const w = COLS * S;
  const h = ROWS * S;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  const sharp = document.createElement('canvas');
  sharp.width = w;
  sharp.height = h;
  const s = sharp.getContext('2d')!;
  s.fillStyle = '#000';
  s.fillRect(0, 0, w, h);
  s.fillStyle = '#fff';
  maze.cells.forEach((free, i) => {
    if (!free) s.fillRect((i % COLS) * S, Math.floor(i / COLS) * S, S, S);
  });
  g.filter = `blur(${S * 0.3}px)`;
  g.drawImage(sharp, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}
