/** Runs changed races with the real models and checks every position in them. */
import gallery from '../../public/data/gallery.json';
import { decode, type Maze } from '../../src/engine/grid';
import { loadPolicy, type Policy, type RobotId } from '../../src/engine/policy';
import { Race, type RaceEvent } from '../../src/engine/race';
import { modelBytes } from '../parity/check';
import { Walls, type Spot } from './checker';

export const ROBOTS = ['ariadne', 'large', 'hdplanner'] as const;
const TICK = 100;

export interface Count {
  races: number;
  crossings: number; // ticks in which it was, or passed, inside a wall
  jumps: number; // ticks in which it moved further than time allows
  refused: number;
  bounces: number;
  walled: number; // held between two walls
  trapped: number;
  freed: number;
  explored: number;
}

export interface Tally {
  robots: Record<string, Count>;
  edits: Record<'drop' | 'smash', number>;
  /** Edits made in bursts, 10 a second, at the way ahead: counted in `edits` too. */
  burst: number;
}

const blankCount = (): Count =>
  ({ races: 0, crossings: 0, jumps: 0, refused: 0, bounces: 0, walled: 0, trapped: 0, freed: 0, explored: 0 });

export const blankTally = (): Tally =>
  ({ robots: Object.fromEntries(ROBOTS.map((id) => [id, blankCount()])), edits: { drop: 0, smash: 0 }, burst: 0 });

/** mulberry32: small and the same everywhere. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const below = (rng: () => number, n: number) => Math.floor(rng() * n);

/** Corridors one cell wide, as a hand-edited link may hold: walks from the start. */
function narrowMaze(rng: () => number): Maze {
  const cells = new Uint8Array(1200);
  let c = 2 + below(rng, 36);
  let r = 2 + below(rng, 26);
  const start = { c, r };
  cells[r * 40 + c] = 1;
  for (let carved = 0; carved < 320;) {
    const [dc, dr] = [[1, 0], [-1, 0], [0, 1], [0, -1]][below(rng, 4)]!;
    for (let step = 2 + below(rng, 6); step > 0; step--) {
      c = Math.min(38, Math.max(1, c + dc!));
      r = Math.min(28, Math.max(1, r + dr!));
      if (!cells[r * 40 + c]) carved++;
      cells[r * 40 + c] = 1;
    }
  }
  return { cells, start };
}

export async function policies(): Promise<Record<(typeof ROBOTS)[number], Policy>> {
  const [ariadne, large, hdplanner] = await Promise.all(ROBOTS.map((id) => loadPolicy(id, modelBytes(id))));
  return { ariadne: ariadne!, large: large!, hdplanner: hdplanner! };
}

/** One changed race, chosen by its seed; adds what happened to `tally`. */
export async function changedRace(
  seed: number, models: Record<string, Policy>, tally: Tally, maze?: Maze,
): Promise<void> {
  const rng = seeded(seed);
  maze ??= rng() < 0.15 ? narrowMaze(rng) : decode(gallery[below(rng, gallery.length)]!.code);
  const speed = [1, 2, 4][below(rng, 3)]!;
  const wanted = 4 + below(rng, 5);
  const walls = new Walls(maze.cells);
  const cellsNow = maze.cells.slice();

  // Some edits arrive while a model is deciding, as they will in a worker.
  let duringDecision: (() => void) | undefined;
  const hooked = Object.fromEntries(Object.entries(models).map(([id, policy]): [string, Policy] => [id, {
    scores: async (g) => {
      const scores = await policy.scores(g);
      duringDecision?.();
      return scores;
    },
    choose: (g) => policy.choose(g),
  }]));
  const race = new Race(maze, hooked, { speed, announce: true });

  const last = new Map<RobotId, Spot>();
  const heading = new Map<RobotId, { from: Spot; to: Spot }>(); // the segment each is on
  for (const { id, x, y } of race.snapshot().robots) {
    last.set(id, { x, y });
    tally.robots[id]!.races++;
  }

  /** Where everyone was when each accepted edit was made, in order. */
  const marks: { id: RobotId; x: number; y: number }[][] = [];
  let time = 0;
  let edits = 0;
  let next = 500 + rng() * 2000;

  /** Edits left in the burst under way, and the bursts so far. */
  let burst = 0;
  let bursts = 0;

  /** One edit; `aimed` is one of a burst, at the way ahead of someone on the move. */
  const attempt = (aimed = false): void => {
    const state = race.snapshot();
    const robots = state.robots.filter((r) => r.status !== 'done');
    if (!robots.length) return;
    const trapped = robots.filter((r) => r.status === 'trapped');
    const moving = robots.filter((r) => r.status !== 'trapped' && heading.has(r.id));
    if (aimed && !moving.length) return;
    const robot = aimed ? moving[below(rng, moving.length)]!
      : trapped.length && rng() < 0.7 ? trapped[below(rng, trapped.length)]! : robots[below(rng, robots.length)]!;
    const way = heading.get(robot.id);
    const roll = rng();
    const cells: ['drop' | 'smash', number, number][] = [];
    const around = (kind: 'drop' | 'smash', { x, y }: Spot) => {
      for (const dc of rng() < 0.5 ? [0, 1] : [1, 0]) {
        for (const dr of rng() < 0.5 ? [0, 1] : [1, 0]) cells.push([kind, Math.floor(x / 16) - dc, Math.floor(y / 16) - dr]);
      }
    };
    const along = (end: Spot) => {
      const length = Math.hypot(end.x - robot.x, end.y - robot.y);
      for (let d = 16 + rng() * 32; d < length + 24; d += 8) {
        around('drop', { x: robot.x + ((end.x - robot.x) * d) / length, y: robot.y + ((end.y - robot.y) * d) / length });
      }
    };
    if (aimed) {
      if (roll < 0.35) {
        // Open again what was just shut ahead, and whatever stands there.
        for (const [dx, dy] of [[0, 0], [32, 0], [-32, 0], [0, 32], [0, -32]] as const) {
          const spot = { x: way!.to.x + dx, y: way!.to.y + dy };
          if (walls.isWall(spot.x, spot.y)) around('smash', spot);
        }
      }
      if (!cells.length) along(way!.to);
      cells.push(...cells.splice(0, below(rng, cells.length)));
    } else if (robot.status !== 'trapped') {
      if (roll < 0.6 && way) along(way.to); // on the way ahead
      else if (roll < 0.7 && way) along(way.from); // on the way back
    }
    if (!aimed && robot.status === 'trapped') {
      // Open the walls it knows of, nearest first: the way out it could see.
      const near: [number, Spot][] = [];
      robot.known.forEach((value, i) => {
        const spot = { x: (i % 40) * 16 + 8, y: Math.floor(i / 40) * 16 + 8 };
        if (value === 2 && walls.isWall(spot.x, spot.y)) near.push([Math.hypot(spot.x - robot.x, spot.y - robot.y), spot]);
      });
      near.sort((a, b) => a[0] - b[0]);
      for (const [, spot] of near.slice(below(rng, 4))) around('smash', spot);
    } else if (!aimed && (roll >= 0.7 || !cells.length)) {
      // Smash a wall near it, or change something anywhere.
      for (let i = 0; i < 40; i++) {
        const near = roll >= 0.85 && i < 30;
        const x = near ? robot.x + (rng() - 0.5) * 160 : rng() * 640;
        const y = near ? robot.y + (rng() - 0.5) * 160 : rng() * 480;
        if (walls.isWall(x, y)) around('smash', { x, y });
        else if (rng() < 0.3) around('drop', { x, y });
      }
    }
    for (const [kind, c, r] of cells) {
      if (!race.edit(kind, c, r).ok) continue;
      // Every accepted edit is announced, but one on unseen ground may change nothing.
      marks.push(state.robots.map(({ id, x, y }) => ({ id, x, y })));
      const floor = kind === 'drop' ? 0 : 1;
      const block = [0, 1, 40, 41].map((d) => r * 40 + c + d);
      if (block.every((i) => cellsNow[i] === floor)) return;
      for (const i of block) cellsNow[i] = floor;
      tally.edits[kind]++;
      if (aimed) {
        tally.burst++;
        return;
      }
      edits++;
      next = time + 2000 + rng() * (3000 / speed);
      return;
    }
  };

  const limit = (20 * speed * TICK) / 1000 + 1e-6;
  const travelled = new Map<RobotId, number>();
  const bad = new Set<RobotId>();
  const visit = (id: RobotId, to: Spot) => {
    const from = last.get(id)!;
    if (walls.crosses(from, to)) bad.add(id);
    travelled.set(id, (travelled.get(id) ?? 0) + Math.hypot(to.x - from.x, to.y - from.y));
    last.set(id, to);
  };

  const follow = (event: RaceEvent) => {
    const id = event.robot!;
    if (event.type === 'edit') {
      const mark = marks.shift()!;
      for (const spot of mark) visit(spot.id, { x: spot.x, y: spot.y });
      walls.apply(event.kind, event.c, event.r);
      for (const spot of mark) if (walls.inside(spot)) bad.add(spot.id);
    } else if (event.type === 'decide') {
      heading.set(id, { from: { x: event.x, y: event.y }, to: event.target });
    } else if (event.type === 'arrive') {
      visit(id, { x: event.x, y: event.y });
      heading.delete(id);
    } else if (event.type === 'bounce') {
      const way = heading.get(id)!;
      heading.set(id, { from: way.to, to: way.from });
      tally.robots[id]!.bounces++;
    } else if (event.type === 'refused') tally.robots[id]!.refused++;
    else if (event.type === 'trapped') {
      tally.robots[id]!.trapped++;
      if (event.reason === 'walled in') tally.robots[id]!.walled++;
    }
    else if (event.type === 'freed') tally.robots[id]!.freed++;
  };

  for (let ticks = 0; ; ticks++) {
    if (ticks > 20_000) throw new Error(`seed ${seed}: the race does not end`);
    // 4 to 8 edits, then up to 4 more while someone is shut in, to open a way.
    const shutIn = race.snapshot().robots.some((r) => r.status === 'trapped');
    const more = edits < wanted || (shutIn && edits < wanted + 4);
    if (more && time >= next) {
      if (rng() < 0.3) duringDecision = () => { duringDecision = undefined; attempt(); };
      else attempt();
    }
    if (!burst && bursts < 3 && rng() < 0.01) {
      burst = 5 + below(rng, 16);
      bursts++;
    }
    if (burst) {
      burst--;
      if (rng() < 0.3) duringDecision = () => { duringDecision = undefined; attempt(true); };
      else attempt(true);
    }
    const events = await race.tick(TICK);
    time += TICK;
    travelled.clear();
    bad.clear();
    events.forEach(follow);
    const state = race.snapshot();
    for (const { id, x, y } of state.robots) {
      visit(id, { x, y });
      if (walls.inside({ x, y })) bad.add(id);
      if (travelled.get(id)! > limit) tally.robots[id]!.jumps++;
    }
    for (const id of bad) tally.robots[id]!.crossings++;
    if (state.done) {
      for (const r of state.robots) if (r.end === 'explored') tally.robots[r.id]!.explored++;
      return;
    }
    // Nothing left to change and nobody moving: let the waiting ones end.
    const still = state.robots.every((r) => r.status === 'done' || r.status === 'trapped');
    if (still && !burst && (!more || time > next + 30_000)) race.finish();
  }
}
