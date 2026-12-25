/** Which screen is up: the gallery, the drawing board, or a chosen maze in the dungeon. */
import type { GalleryMaze } from '../engine/grid';
import { loadAssets } from '../dungeon/assets';
import { createNotice } from '../notice';
import { createQuality } from '../scene/quality';
import { loadCast } from '../scene/robots';
import type { Stage } from '../scene/stage';
import { createBoard } from './board';
import { el } from './dom';
import { createEditor } from './editor';
import { badge, MazeDraft } from './draft';
import { createEngine } from './engine';
import { createGallery, type Choice } from './gallery';
import { liveRace, type Race, type Screen } from './race';
import { createStore, readLink } from './store';
import { createFindings } from './findings';
import { textures } from './textures';
import '@fontsource/alegreya/latin-500.css';
import '@fontsource/alegreya/latin-700.css';
import '@fontsource/cinzel/latin-700.css';
import '@fontsource/cinzel/latin-900.css';
import './ui.css';

export async function createApp(options: { stage: Stage; host: HTMLElement; race?: Race }) {
  const { stage, host, race = liveRace } = options;
  const canvas = stage.renderer.domElement;
  const failed = () => void host.replaceChildren(createNotice("The dungeon didn't load. Check the connection and reload."));

  // The maps need only the list; the stone and the explorers load behind them.
  const list = fetch('./data/gallery.json').then((r) => r.json() as Promise<GalleryMaze[]>);
  const heavy = Promise.all([loadAssets(Math.min(8, stage.renderer.capabilities.getMaxAnisotropy())), loadCast()]);
  heavy.catch((error: unknown) => console.error(error));
  const gallery = await list.catch((error: unknown) => void console.error(error));
  if (!gallery) return failed();

  // Textures in the style sheet come from the site's own assets, at any sub-path.
  textures();

  // The networks start arriving now, so a race can start as soon as it is asked for.
  const engine = createEngine();
  const store = createStore(() => localStorage);
  const quality = createQuality(stage.renderer);
  const loading = el('div', { class: 'loading', hidden: '' }, 'Lighting the torches…');

  let screen: (Screen & { draft?: MazeDraft }) | null = null;
  let findings: ReturnType<typeof createFindings> | null = null;
  /** Counts screen changes, so one that finishes loading late is dropped. */
  let turn = 0;

  const leave = () => {
    turn++;
    screen?.dispose();
    screen = null;
    findings?.dispose();
    findings = null;
    loading.hidden = true;
    maps.hide();
    host.dataset.screen = '';
  };
  const show = (name: 'gallery' | 'editor' | 'race' | 'findings') => {
    host.dataset.screen = name;
    stage.pause(name === 'gallery' || name === 'findings');
  };
  const forgetLink = () => location.hash && history.replaceState(null, '', location.pathname + location.search);

  const toGallery = (problem?: string) => {
    leave();
    forgetLink();
    show('gallery');
    maps.show(problem);
  };

  const toFindings = () => {
    leave();
    show('findings');
    findings = createFindings({ engine: () => engine, back: () => toGallery() });
    host.append(findings.element);
  };
  /** To the findings by their address, so that the browser's Back returns. */
  const openFindings = () => void (location.hash = 'findings');

  /** Runs `open` once the dungeon has loaded, unless another screen came first. */
  const dungeonScreen = async (name: 'editor' | 'race', open: (assets: Awaited<typeof heavy>) => Screen) => {
    leave();
    const mine = turn;
    show(name);
    loading.hidden = false;
    const loaded = await heavy.catch(() => undefined);
    if (mine !== turn) return;
    loading.hidden = true;
    if (!loaded) return failed();
    screen = open(loaded);
    screen.setTier(quality.tier);
  };

  const toEditor = (draft: MazeDraft) =>
    void dungeonScreen('editor', ([assets, cast]) => {
      const board = createBoard({ stage, assets, cast, host, cells: draft.cells });
      const editor = createEditor({
        host,
        canvas,
        board,
        draft,
        gallery,
        store,
        back: () => toGallery(),
        race: () => toRace(draft),
      });
      if (import.meta.env.DEV) Object.assign(window, { editor: { draft, screenOf: board.screenOf } });
      return {
        draft,
        update: board.update,
        setTier: board.setTier,
        dispose() {
          editor.dispose();
          board.dispose();
        },
      };
    });

  const toRace = (draft: MazeDraft) =>
    void dungeonScreen('race', ([assets, cast]) =>
      race(draft.toMaze(), { stage, assets, cast, host, engine, name: badge(draft, gallery), back: () => toEditor(draft), maps: () => toGallery(), findings: openFindings }),
    );

  const draftOf = (choice: Choice) =>
    choice.saved ? MazeDraft.saved(choice.code, choice.source) : MazeDraft.from(choice.code, choice.source);

  const maps = createGallery({
    gallery,
    store,
    edit: (choice) => toEditor(draftOf(choice)),
    race: (choice) => toRace(draftOf(choice)),
    draw: () => toEditor(MazeDraft.blank()),
    findings: openFindings,
  });
  host.append(maps.element, loading);

  const follow = () => {
    if (location.hash === '#findings') return toFindings();
    const link = readLink(location.hash);
    if (link.kind === 'broken') return toGallery('This maze link is broken');
    if (link.kind === 'none') return toGallery();
    const known = gallery.find((m) => m.code === link.code);
    toEditor(MazeDraft.from(link.code, known?.id));
  };
  addEventListener('hashchange', follow);
  // For the browser tests: what the scene holds.
  if (import.meta.env.DEV) Object.assign(window, { info: () => ({ ...stage.renderer.info.memory, objects: stage.scene.children.length }) });

  quality.onChange((tier) => screen?.setTier(tier));
  let frames = 0;
  stage.onFrame((dt) => {
    if (!screen) return;
    quality.sample(dt);
    screen.update(dt);
    if (import.meta.env.DEV && ++frames === 20) Object.assign(window, { done: true });
  });
  follow();
}
