/** What app.ts knows of a screen in the dungeon. */
import type { Assets } from '../dungeon/assets';
import type { Tier } from '../scene/quality';
import type { Cast } from '../scene/robots';
import type { Stage } from '../scene/stage';
import type { Engine } from './engine';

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
  engine: Engine;
  /** What the maze is called. */
  name: string;
  /** To the drawing board, with the same maze. */
  back(): void;
  /** To the gallery. */
  maps(): void;
  /** To the test results. */
  findings(): void;
}
