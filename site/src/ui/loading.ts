/**
 * The wait for the networks: the explorers stand unlit in a small hall, and each
 * one's flame catches when its own download is done.
 */
import * as THREE from 'three';
import { CELL, COLS, ROWS } from '../engine/grid';
import { blankKnown, FLOOR, WALL } from '../dungeon/known';
import { createDungeon } from '../scene/dungeon';
import { ROBOT_COLOURS, ROBOT_NAMES } from '../scene/robots';
import { button, el } from './dom';
import { RACERS } from './racers';
import type { RaceContext, Screen } from './screen';

/** The hall's floor, in cells: from (C0, R0) to before (C1, R1). */
const [C0, C1, R0, R1] = [13, 27, 12, 19];
const CATCH_S = 0.7;

export function createLoading(context: RaceContext, retry: () => void): Screen {
  const { stage, assets, cast, host, engine } = context;
  const dungeon = createDungeon({ stage, assets, cast, host, ids: RACERS });
  const known = blankKnown();
  for (let r = R0 - 1; r <= R1; r++)
    for (let c = C0 - 1; c <= C1; c++) known[r * COLS + c] = c >= C0 && c < C1 && r >= R0 && r < R1 ? FLOOR : WALL;
  dungeon.fog.setKnown(0, known);
  const lit = RACERS.map(() => 0);
  dungeon.robots.forEach((robot, i) => {
    robot.setPose((COLS / 2 + (i - (RACERS.length - 1) / 2) * 3.6) * CELL, 15.6 * CELL, Math.PI / 2);
    robot.setLit(0);
  });
  const points = [C0 - 1, C1 + 1].flatMap((c) =>
    [R0 - 1, R1 + 1].flatMap((r) => [0, 2.2].map((y) => new THREE.Vector3(c - COLS / 2, y, r - ROWS / 2))),
  );
  dungeon.hold({ points, elevation: 36, azimuth: 0, fill: 0.95 });
  dungeon.settle();

  const rows = RACERS.map((id) => {
    const bar = el('progress', { max: '1', value: '0' });
    const state = el('span', {});
    const row = el('li', { 'data-testid': `loading-${id}` }, el('b', {}, ROBOT_NAMES[id]), bar, state);
    row.style.setProperty('--own', ROBOT_COLOURS[id]);
    return { row, bar, state };
  });
  const problem = el(
    'div',
    { class: 'race-card', role: 'alert', hidden: '' },
    el('h2', {}, "The explorers couldn't load"),
    el('p', {}, 'Check the connection and try again.'),
    el('div', { class: 'card-actions' }, button('Retry', 'btn big gold', retry), button('Pick another', 'btn big', context.maps)),
  );
  const element = el(
    'section',
    { class: 'loading-hall' },
    el('h2', {}, 'Lighting the torches…'),
    el('ul', {}, ...rows.map((r) => r.row)),
    problem,
    button('All maps', 'btn loading-back', context.maps),
  );
  host.append(element);

  return {
    update(dt) {
      RACERS.forEach((id, i) => {
        const model = engine.models.get(id)!;
        const { bar, state } = rows[i]!;
        // The server may not say how large a file is; then only the bytes are counted.
        const share = model.state === 'ready' ? 1 : model.total ? Math.min(0.99, model.loaded / model.total) : null;
        if (model.state === 'failed') {
          bar.value = 0;
          state.textContent = "couldn't load";
        } else if (share === null) {
          bar.removeAttribute('value');
          state.textContent = model.loaded ? `${(model.loaded / 1e6).toFixed(1)} MB` : 'Waiting…';
        } else {
          bar.value = share;
          state.textContent = model.state === 'ready' ? 'Ready' : `${Math.floor(share * 100)}%`;
        }
        lit[i] = model.state === 'ready' ? Math.min(1, lit[i]! + dt / CATCH_S) : 0;
        dungeon.robots[i]!.setLit(lit[i]!);
      });
      problem.hidden = !RACERS.every((id) => engine.models.get(id)!.state === 'failed');
      dungeon.update(dt);
    },
    setTier: (tier) => dungeon.setTier(tier),
    dispose() {
      element.remove();
      dungeon.dispose();
    },
  };
}
