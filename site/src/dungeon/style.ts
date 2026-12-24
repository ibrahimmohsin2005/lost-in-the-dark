/**
 * The style frame: a staged, held moment of a gallery maze to judge the look by.
 * ?style=1&maze=81|101|120&view=wide|close|lit
 */
import * as THREE from 'three';
import { COLS, decode, ROWS, type GalleryMaze, type Maze } from '../engine/grid';
import { createNotice } from '../notice';
import { loadAssets } from './assets';
import { createFigure, fireOf, IDS, loadCast, ROBOT_COLOURS, ROBOT_NAMES } from './figures';
import { createFlames, createMist, type Flame } from './flames';
import { boardPoints, knownPoints } from './framing';
import { layout } from './layout';
import { createLightMap, type Source } from './lightmap';
import { createMasonry } from './masonry';
import { braziers, createProps, EDGE_Y, edgeTorches, TORCH_OUT, TORCH_Y } from './props';
import { createReveal, sightAlong } from './reveal';
import { uniforms } from './shade';
import { createStage, type View } from './stage';
import { candleFlames, createStory } from './story';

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

/**
 * Half-explored moments of three gallery mazes. Explorers 0, 2 and 3 stand close
 * enough for one torchlit picture; `walks` are other ground someone has covered.
 */
const MOMENTS: Record<number, { goals: Corner[]; walks: [number, number][] | Corner[][]; headings: number[] }> = {
  81: {
    goals: [[16, 14], [7, 15], [16, 18], [20, 20]],
    walks: [[[16, 17], [18, 10]], [[8, 17], [8, 21]]],
    headings: [Math.PI / 2 + 0.1, 0.25, -Math.PI / 2 + 0.25, Math.PI + 0.35],
  },
  101: {
    goals: [[15, 9], [7, 12], [17, 12], [19, 10]],
    walks: [[[18, 12], [10, 8]], [[10, 8], [4, 23]], [[4, 23], [12, 24]], [[18, 12], [21, 21]]],
    headings: [Math.PI / 2 + 0.3, 2.6, -0.4, Math.PI - 0.3],
  },
  120: {
    goals: [[18, 12], [9, 9], [19, 16], [25, 15]],
    walks: [[[28, 15], [18, 4]], [[18, 4], [28, 5]], [[9, 9], [6, 14]], [[23, 16], [14, 22]]],
    headings: [0.5, Math.PI + 0.4, -0.7, Math.PI + 0.3],
  },
};

function dungeonMoment(maze: Maze, id: number): Staged {
  const start: Corner = [maze.start.c + 1, maze.start.r + 1];
  const moment = MOMENTS[id] ?? MOMENTS[81]!;
  return {
    maze,
    routes: moment.goals.map((g) => path(maze, start, g)),
    also: (moment.walks as Corner[][]).flatMap(([from, to]) => path(maze, from!, to!)),
    headings: moment.headings,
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
  const chosen = gallery.find((m) => m.id === wanted) ?? gallery[0]!;
  const staged = dungeonMoment(decode(chosen.code), chosen.id);
  const { maze } = staged;
  const stands = staged.routes.map((r, i) => at(r.at(-1) ?? [maze.start.c + 1 + i, maze.start.r + 1]));

  const walked = [...staged.routes.flat(), ...staged.also].map(at);
  const everything = view === 'lit';
  const reveal = createReveal(maze, everything ? null : sightAlong(maze, walked));
  uniforms.uCellMask.value = reveal.cellTexture;
  uniforms.uSoft.value = reveal.softTexture;
  uniforms.uWallBlur.value = wallBlur(maze);

  const plan = layout(maze);
  stage.scene.add(createMasonry(maze, plan, assets, reveal.cells), createProps(maze, plan, assets), createStory(plan, assets), createMist());

  // ---- light: discovered torches burn, and each explorer carries its own ----
  const open = (x: number, z: number) => {
    const c = Math.floor(x + COLS / 2);
    const r = Math.floor(z + ROWS / 2);
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
    return maze.cells[r * COLS + c] === 1;
  };
  const burning = [...plan.torches.filter((t) => reveal.cells[t.cell]), ...edgeTorches()];
  // Wall torches burn lower where an explorer stands, so its own colour carries.
  const yielding = (x: number, z: number) =>
    Math.min(1, ...stands.map((s) => 0.3 + 0.7 * Math.max(0, (Math.hypot(s.x - x, s.z - z) - 2) / 3.5)));
  const sources: Source[] = burning.map((t) => ({
    x: t.x + t.nx * (t.cell < 0 ? 0.2 : 0.55),
    z: t.z + t.nz * (t.cell < 0 ? 0.2 : 0.55),
    height: 1.7,
    colour: FIRE,
    power: 1.6 * yielding(t.x, t.z),
    radius: 6,
  }));
  const flames: Flame[] = burning.map((t) => ({ x: t.x + t.nx * TORCH_OUT, y: (t.cell < 0 ? EDGE_Y : TORCH_Y) + 0.1, z: t.z + t.nz * TORCH_OUT, size: 0.46, colour: FIRE }));
  for (const b of braziers()) {
    flames.push({ x: b.x, y: 2.42, z: b.z, size: 1.1, colour: FIRE });
    sources.push({ x: b.x, z: b.z, height: 3.2, colour: FIRE, power: 1.5, radius: 9 });
  }

  flames.push(...candleFlames(plan, (cell) => reveal.cells[cell] === 1));

  const figures = IDS.map((id, i) => {
    const figure = createFigure(id, cast);
    const spot = stands[i]!;
    figure.pose(spot.x, spot.z, staged.headings[i]!, 0.18 + i * 0.23);
    stage.scene.add(figure.object);
    return figure;
  });
  const own: Source[] = figures.map((f) => {
    const fire = fireOf(f.id);
    flames.push({ x: f.flame.x, y: f.flame.y, z: f.flame.z, size: 0.36 * Math.sqrt(fire.gain), colour: fire.light, core: fire.core });
    return { x: f.object.position.x, z: f.object.position.z, height: 2.1, colour: fire.light, power: 1.25 * fire.gain, radius: 5.2 };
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

  stage.frame(framing(view, reveal.cells, figures.map((f) => f.object.position)));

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
    stage.render(now);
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

/** wide: what is known so far; close: three explorers; lit: the reveal, whole board. */
function framing(view: string, cells: Uint8Array, stands: THREE.Vector3[]): View {
  if (view === 'close') {
    const box = new THREE.Box3().setFromPoints([stands[0]!, stands[2]!, stands[3]!]).expandByVector(new THREE.Vector3(1.5, 0, 1.0));
    const points = [box.min.x, box.max.x].flatMap((x) => [box.min.z, box.max.z].flatMap((z) => [0, 2.6].map((y) => new THREE.Vector3(x, y, z))));
    return { points, elevation: 49, azimuth: -16, fill: 0.93 };
  }
  const points = view === 'lit' ? boardPoints() : knownPoints(cells, stands);
  return { points, elevation: 58, azimuth: -4, fill: view === 'lit' ? 0.95 : 0.975 };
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
