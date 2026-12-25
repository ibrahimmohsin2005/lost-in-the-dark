/**
 * The page. With no query it is the gallery and drawing board; #m=<code> opens a
 * shared maze. The rest are test views: ?maze=81 picks a gallery maze, ?tier=0 pins the effects, ?fps=1 shows
 * the frame rate and graphics card. ?demo=1 is a scripted walk, not a race;
 * ?style=1&view=wide|close|lit is a held picture for judging the look.
 */
import { loadAssets } from './dungeon/assets';
import { staged } from './demo/still';
import { createWalk } from './demo/walk';
import { decode, type GalleryMaze } from './engine/grid';
import { createNotice } from './notice';
import { createApp } from './ui/app';
import { createDungeon } from './scene/dungeon';
import { createQuality, type Tier } from './scene/quality';
import { loadCast } from './scene/robots';
import { createStage, type Stage } from './scene/stage';
import './styles.css';

const params = new URLSearchParams(location.search);
const number = (name: string) => {
  const value = Number(params.get(name) ?? NaN);
  return Number.isFinite(value) ? value : undefined;
};

const app = document.querySelector<HTMLElement>('#app')!;
const canvas = document.createElement('canvas');
app.replaceChildren(canvas);

let stage: Stage | undefined;
try {
  stage = createStage(canvas);
} catch (error) {
  console.error(error);
  app.replaceChildren(createNotice("This browser can't show 3D"));
}

if (stage) {
  watchContext();
  if (['maze', 'demo', 'style'].some((name) => params.has(name))) await start(stage);
  else await createApp({ stage, host: app });
}

function watchContext() {
  let lost: ReturnType<typeof createNotice> | undefined;
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault(); // without this the context never returns
    lost ??= createNotice('The 3D view stopped. Waiting for it to come back…');
    app.append(lost);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost?.dispose(); // and with it any worker it started
    lost = undefined;
  });
}

async function start(stage: Stage) {
  const loading = Promise.all([
    loadAssets(Math.min(8, stage.renderer.capabilities.getMaxAnisotropy())),
    loadCast(),
    fetch('./data/gallery.json').then((r) => r.json() as Promise<GalleryMaze[]>),
  ]);
  const loaded = await loading.catch((error: unknown) => void console.error(error));
  if (!loaded) return void app.replaceChildren(createNotice("The dungeon didn't load. Check the connection and reload."));
  const [assets, cast, gallery] = loaded;
  const chosen = gallery.find((m) => m.id === (number('maze') ?? 81)) ?? gallery[0]!;
  const maze = decode(chosen.code);
  const dungeon = createDungeon({ stage, assets, cast, host: app });

  const still = params.has('style');
  const scripted = import.meta.env.DEV && params.has('demo'); // not in the published site
  const walk = still ? undefined : createWalk(dungeon, maze, scripted);

  const tier = ([0, 1, 2, 3, 4] as const).find((t: Tier) => t === number('tier'));
  // A held picture is always shown in full.
  const quality = createQuality(stage.renderer, still ? (tier ?? 0) : tier);
  quality.onChange((t) => dungeon.setTier(t));
  dungeon.setTier(quality.tier);
  if (still) staged(dungeon, maze, chosen.id, params.get('view') ?? 'wide');
  else dungeon.settle();

  // ---- the page ----
  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = '<div class="label"></div>';
  hud.firstElementChild!.textContent = still ? 'LOOK TEST, NOT A LIVE RACE' : scripted ? 'SCRIPTED TEST, NOT A LIVE RACE' : 'PREVIEW, NOT A LIVE RACE';
  app.append(hud);
  let fps: HTMLElement | undefined;
  if (params.has('fps') || scripted) {
    const stats = document.createElement('div');
    stats.className = 'stats';
    stats.innerHTML = '<div class="fps"></div><div class="gpu"></div>';
    const gl = stage.renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    stats.querySelector('.gpu')!.textContent = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    fps = stats.querySelector<HTMLElement>('.fps')!;
    hud.append(stats);
  }

  let frames = 0;
  let count = 0;
  let since = 0;
  stage.onFrame((dt) => {
    quality.sample(dt);
    if (fps) {
      count++;
      since += dt;
      if (since >= 0.5) {
        fps.textContent = `${Math.round(count / since)} fps`;
        count = since = 0;
      }
    }
    if (!still) {
      walk!.update(dt);
      dungeon.update(dt);
    }
    if (++frames === 20) Object.assign(window, { done: true });
  });

  Object.assign(window, {
    dungeon,
    walk,
    info: () => ({
      calls: stage.renderer.info.render.calls,
      triangles: stage.renderer.info.render.triangles,
      tier: quality.tier,
      longest: { ...dungeon.longest },
      memory: { ...stage.renderer.info.memory },
      programs: stage.renderer.info.programs?.length,
    }),
  });
}
