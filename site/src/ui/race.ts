/**
 * What a chosen maze is handed to. The live race does not exist yet: until it is
 * connected, this shows the maze in the dungeon with the explorers standing at
 * the start, and says so. Nothing moves and there are no results.
 */
import { COLS, ROWS, startPx, CELL, type Maze } from '../engine/grid';
import type { Assets } from '../dungeon/assets';
import { boardPoints } from '../dungeon/framing';
import { createDungeon } from '../scene/dungeon';
import type { Tier } from '../scene/quality';
import type { Cast } from '../scene/robots';
import type { Stage } from '../scene/stage';
import { boardKnown, topView } from './board';
import { button, el } from './dom';

export interface Screen {
  /** Every frame; dt is in seconds. */
  update(dt: number): void;
  setTier(tier: Tier): void;
  /** Takes everything it added off the page and out of the scene. */
  dispose(): void;
}

export interface RaceContext {
  stage: Stage;
  assets: Assets;
  cast: Cast;
  host: HTMLElement;
  /** To the drawing board, with the same maze. */
  back(): void;
  /** To the gallery. */
  maps(): void;
}

/** The live race takes this place. The maze has passed the editor's checks. */
export type Race = (maze: Maze, context: RaceContext) => Screen;

/** Four places near the start with open floor all round, apart enough to stand side by side. */
function standing(maze: Maze, count: number) {
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && maze.cells[r * COLS + c] === 1;
  const [sx, sy] = startPx(maze);
  const open: { x: number; y: number; d: number }[] = [];
  for (let r = 1; r < ROWS; r++)
    for (let c = 1; c < COLS; c++)
      if (free(c, r) && free(c - 1, r) && free(c, r - 1) && free(c - 1, r - 1))
        open.push({ x: c * CELL, y: r * CELL, d: Math.hypot(c * CELL - sx, r * CELL - sy) });
  open.sort((a, b) => a.d - b.d);
  const out: { x: number; y: number }[] = [];
  for (const p of open) if (out.length < count && out.every((o) => Math.hypot(o.x - p.x, o.y - p.y) >= 2 * CELL)) out.push(p);
  return Array.from({ length: count }, (_, i) => out[i] ?? { x: sx, y: sy });
}

export const notConnected: Race = (maze, { stage, assets, cast, host, back, maps }) => {
  const dungeon = createDungeon({ stage, assets, cast, host });
  dungeon.fog.setKnown(0, boardKnown(maze.cells));
  const places = standing(maze, dungeon.robots.length);
  dungeon.robots.forEach((r, i) => r.setPose(places[i]!.x, places[i]!.y, Math.PI / 2));
  // Set down as the board was seen, then tilt into the dungeon as the walls appear.
  dungeon.hold(topView());
  dungeon.settle();
  void dungeon.walls.rise();
  stage.frame({ points: boardPoints(), elevation: 56, azimuth: -4, fill: 0.93 }, true);

  const element = el(
    'section',
    { class: 'preview' },
    el(
      'div',
      { class: 'banner' },
      el('b', {}, 'Race not connected yet'),
      el('span', {}, 'This is your maze in the dungeon. The explorers do not move yet.'),
    ),
    el('div', { class: 'preview-actions' }, button('◀ Back to the board', 'btn big', back), button('All maps', 'btn big', maps)),
  );
  host.append(element);

  return {
    update: (dt) => dungeon.update(dt),
    setTier: (tier) => dungeon.setTier(tier),
    dispose() {
      element.remove();
      dungeon.dispose();
    },
  };
};
