/**
 * The race screen. First the networks, if they are not here yet; then the race
 * itself, which can be run again. The maze has passed the editor's checks.
 */
import type { Maze } from '../engine/grid';
import type { Tier } from '../scene/quality';
import { createLoading } from './loading';
import { createRunning, type Recording } from './running';
import type { RaceContext, Screen } from './screen';
import './race.css';

export type { RaceContext, Screen };
export type Race = (maze: Maze, context: RaceContext) => Screen;

/** How long the last flame is watched catching. */
const CAUGHT_S = 0.8;

export const liveRace: Race = (maze, context) => {
  const { engine, host } = context;
  let tier: Tier = 0;
  let part: Screen;
  let loading = false;
  let wait = 0;

  const show = (name: 'loading' | 'racing', make: () => Screen) => {
    host.dataset.phase = name;
    loading = name === 'loading';
    part = make();
    part.setTier(tier);
  };
  const run = () => {
    show('racing', () => createRunning(maze, context, { again, replay }));
    engine.retry();
  };
  /** The race that has just been run, from its record. */
  const replay = (recording: Recording) => {
    part.dispose();
    show('racing', () => createRunning(maze, context, { again, replay }, recording));
  };
  const load = () => {
    wait = 0;
    show('loading', () =>
      createLoading(context, () => {
        engine.restart();
      }),
    );
  };
  const again = () => {
    part.dispose();
    begin();
  };
  const begin = () => {
    engine.refresh();
    if (engine.settled() && engine.ready().length) run();
    else load();
  };
  begin();

  return {
    update(dt) {
      part.update(dt);
      if (!loading || !engine.settled() || !engine.ready().length) return;
      if ((wait += dt) < CAUGHT_S) return;
      part.dispose();
      run();
    },
    setTier(next) {
      tier = next;
      part.setTier(next);
    },
    dispose() {
      part.dispose();
      delete host.dataset.phase;
    },
  };
};
