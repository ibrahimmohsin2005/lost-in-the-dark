/**
 * The style frame: a staged, held moment of a gallery maze to judge the look by.
 * ?style=1&maze=81|101|120&view=wide|close|lit
 */
import * as THREE from 'three';
import { COLS, ROWS, type Maze } from '../engine/grid';
import { boardPoints } from '../dungeon/framing';
import { blankKnown, FLOOR, WALL, type Known } from '../dungeon/known';
import type { Dungeon } from '../scene/dungeon';
import { knownFromSeen, look } from './sense';

type Corner = [number, number];

/**
 * Half-explored moments of three gallery mazes. Explorers 0, 2 and 3 stand close
 * enough for one torchlit picture; `walks` are other ground someone has covered.
 */
const MOMENTS: Record<number, { goals: Corner[]; walks: Corner[][]; headings: number[] }> = {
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

export function staged(dungeon: Dungeon, maze: Maze, id: number, view: string) {
  const start: Corner = [maze.start.c + 1, maze.start.r + 1];
  const moment = MOMENTS[id] ?? MOMENTS[81]!;
  const routes = moment.goals.map((g) => path(maze, start, g));
  const stands = routes.map((r, i) => r.at(-1) ?? ([start[0] + i, start[1]] as Corner));

  const known: Known = blankKnown();
  if (view === 'lit') maze.cells.forEach((free, i) => (known[i] = free ? FLOOR : WALL));
  else {
    const walked = [...routes.flat(), ...moment.walks.flatMap(([from, to]) => path(maze, from!, to!))];
    const points = walked.filter((_, i) => i % 1 === 0).map(([c, r]) => ({ x: c * 16, y: r * 16 }));
    const seen = look(maze, points).reduce((all, one) => {
      for (let i = 0; i < all.length; i++) all[i]! |= one[i]!;
      return all;
    });
    knownFromSeen(maze, seen, known);
  }
  dungeon.fog.setKnown(0, known);
  dungeon.robots.forEach((robot, i) => {
    const [c, r] = stands[i]!;
    robot.setPose(c * 16, r * 16, moment.headings[i]!);
  });
  dungeon.settle();
  dungeon.robots.forEach((robot, i) => robot.hold(0.18 + i * 0.23));
  dungeon.settle();
  if (view === 'close') {
    const spot = (i: number) => dungeon.robots[i]!.object.position;
    const box = new THREE.Box3().setFromPoints([spot(0), spot(2), spot(3)]).expandByVector(new THREE.Vector3(1.5, 0, 1.0));
    const points = [box.min.x, box.max.x].flatMap((x) => [box.min.z, box.max.z].flatMap((z) => [0, 2.6].map((y) => new THREE.Vector3(x, y, z))));
    dungeon.hold({ points, elevation: 49, azimuth: -16, fill: 0.93 });
  } else if (view === 'lit') dungeon.hold({ points: boardPoints(), elevation: 58, azimuth: -4, fill: 0.95 });
}
