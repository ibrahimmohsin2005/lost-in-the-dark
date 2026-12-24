import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Maze } from '../src/engine/grid';
import { lineOffsets } from '../src/engine/pixels';
import { loadPolicy, type Policy, type RobotId } from '../src/engine/policy';
import { Race, type RaceEvent } from '../src/engine/race';
import { Explorer, World, type Point } from '../src/engine/world';
import { modelBytes } from './parity/check';

// Whole stretches of races with the real models: slow when the machine is busy.
vi.setConfig({ testTimeout: 60_000 });

/** All free inside the border but for the given cells; the start is cell (2, 2). */
function openMaze(walls: [number, number][] = []): Maze {
  const cells = new Uint8Array(1200);
  for (let r = 1; r < 29; r++) cells.fill(1, r * 40 + 1, r * 40 + 39);
  for (const [c, r] of walls) cells[r * 40 + c] = 0;
  return { cells, start: { c: 2, r: 2 } };
}

/** A corridor 2 cells wide from the start to an open hall. */
function deadEnd(): Maze {
  const walls: [number, number][] = [];
  for (let c = 1; c <= 12; c++) walls.push([c, 1], [c, 4]);
  return openMaze(walls);
}

/** The start point, in the race's coordinates (pixel centres). */
const START = { x: 47.5, y: 39.5 };

/** A stub that likes the move `best` returns; scores are what a policy gives. */
function stub(best: (nodes: Point[], moves: number[]) => number): Policy {
  return {
    async scores(g) {
      const nodes = Array.from({ length: g.n }, (_, i): Point => [g.nodes[2 * i]!, g.nodes[2 * i + 1]!]);
      const pick = best(nodes, g.neighbours);
      return Float32Array.from(g.neighbours, (node) => (node === pick ? 0 : -1));
    },
    async choose() {
      throw new Error('the race reads scores, to report them');
    },
  };
}

/** Heads for a point. */
const toward = ([tx, ty]: Point) => stub((nodes, moves) => moves.reduce((a, b) =>
  (Math.hypot(nodes[b]![0] - tx, nodes[b]![1] - ty) < Math.hypot(nodes[a]![0] - tx, nodes[a]![1] - ty) ? b : a)));

/** Ticks 100 ms at a time until `until` says so; returns every event. */
async function run(race: Race, until: (events: RaceEvent[]) => boolean, ticks = 600): Promise<RaceEvent[]> {
  const all: RaceEvent[] = [];
  for (let i = 0; i < ticks && !until(all); i++) all.push(...await race.tick(100));
  return all;
}

const count = (events: RaceEvent[], type: RaceEvent['type']) => events.filter((e) => e.type === type).length;
const seen = (type: RaceEvent['type']) => (events: RaceEvent[]) => count(events, type) > 0;
const robot = (race: Race) => race.snapshot().robots[0]!;
const wait = async (race: Race, ms: number) => {
  for (let t = 0; t < ms; t += 100) await race.tick(100);
};

const real = {} as Record<RobotId, Policy>;
beforeAll(async () => {
  for (const id of ['ariadne', 'large', 'hdplanner'] as const) real[id] = await loadPolicy(id, modelBytes(id));
});

describe('the referee', () => {
  it('refuses every move through a wall, and the explorer stays put', async () => {
    const through: Policy = {
      ...stub((_, moves) => moves[0]!),
      async scores(g) {
        g.nodes.set([111, 39], 2 * g.neighbours[0]!); // behind the wall
        return Float32Array.from(g.neighbours, (_, i) => -i);
      },
    };
    const wall = Array.from({ length: 28 }, (_, i): [number, number] => [4, i + 1]);
    wall.splice(20, 1);
    const race = new Race(openMaze(wall), { ariadne: through });
    const events = await run(race, (all) => count(all, 'refused') >= 4);
    expect(count(events, 'refused')).toBeGreaterThanOrEqual(4);
    expect(count(events, 'arrive')).toBe(0);
    expect(robot(race)).toMatchObject({ ...START, distance: 0, moves: 0 });
    expect(robot(race).refused).toBe(count(events, 'refused'));
    // Each refusal takes a moment: they do not all happen at once.
    const times = events.filter((e) => e.type === 'refused').map((e) => e.t);
    expect(times[1]! - times[0]!).toBeGreaterThan(100);
  });

  it('turns an explorer back when a block lands ahead of it, and counts the way', async () => {
    const race = new Race(openMaze(), { ariadne: toward([600, 39]) });
    await wait(race, 500); // 10 px along
    const before = robot(race);
    expect(before.x).toBeGreaterThan(START.x + 8);
    expect(race.edit('drop', 5, 2)).toEqual({ ok: true }); // x 80 to 111
    const events = await race.tick(100);
    expect(count(events, 'bounce')).toBe(1);
    expect(robot(race).x).toBeLessThan(before.x);
    const back = await run(race, seen('arrive'));
    const home = back.find((e) => e.type === 'arrive')!;
    expect(home).toMatchObject({ ...START, bounced: true });
    expect(robot(race).refused).toBe(1);
    expect(robot(race).moves).toBe(0);
    // there and back, plus at most one tick of the next move
    expect(robot(race).distance).toBeGreaterThanOrEqual(2 * (before.x - START.x) - 1e-9);
  });

  it('holds an explorer walled in on both sides of its path until one side opens', async () => {
    const race = new Race(openMaze(), { ariadne: toward([600, 39]) });
    await wait(race, 800); // 16 px along
    expect(race.edit('drop', 1, 2)).toEqual({ ok: true }); // behind: up to x 47
    race.speed = 0.01;
    await wait(race, 2000);
    expect(race.edit('drop', 5, 2)).toEqual({ ok: true }); // ahead: from x 80
    expect(count(await race.tick(100), 'trapped')).toBe(1);
    race.speed = 1;
    const held = robot(race);
    await wait(race, 2000);
    expect(robot(race)).toMatchObject({ x: held.x, y: held.y, status: 'trapped' });
    expect(race.edit('smash', 1, 2)).toEqual({ ok: true });
    const events = await run(race, seen('arrive'));
    expect([count(events, 'freed'), count(events, 'bounce')]).toEqual([1, 1]);
    expect(events.find((e) => e.type === 'arrive')).toMatchObject({ ...START, bounced: true });
  });

  it('holds an explorer walled in on a diagonal, too', async () => {
    const race = new Race(openMaze(), { ariadne: toward([600, 440]) });
    const [decided] = (await race.tick(100)).filter((e) => e.type === 'decide');
    const { x, y, target } = decided as Extract<RaceEvent, { type: 'decide' }>;
    expect(target.x > x && target.y > y).toBe(true);
    await wait(race, 800); // a second tick, 18 px along
    const length = Math.hypot(target.x - x, target.y - y);
    const block = (along: number) => {
      const at = (from: number, to: number) => Math.floor((from + ((to - from) * along) / length) / 16);
      return [at(x, target.x), at(y, target.y)] as const;
    };
    expect(race.edit('drop', 1, 1)).toEqual({ ok: true }); // behind: up to (47, 47)
    race.speed = 0.01;
    await wait(race, 2000);
    expect(race.edit('drop', ...block(length))).toEqual({ ok: true }); // where it is going
    race.speed = 1;
    const held = robot(race);
    expect(held).toMatchObject({ status: 'trapped' });
    await wait(race, 2000);
    expect(robot(race)).toMatchObject({ x: held.x, y: held.y, status: 'trapped' });
    expect(race.edit('smash', 1, 1)).toEqual({ ok: true });
    const events = await run(race, seen('arrive'));
    expect([count(events, 'freed'), count(events, 'bounce')]).toEqual([1, 1]);
  });

  it('says a trapped explorer is freed when an edit leaves it nothing to explore', async () => {
    // A passage, a little longer on the far side of where it will be shut.
    const cells = new Uint8Array(1200);
    for (let r = 2; r <= 3; r++) cells.fill(1, r * 40 + 2, r * 40 + 17);
    const race = new Race({ cells, start: { c: 3, r: 2 } }, { ariadne: toward([600, 39]) });
    expect(race.edit('drop', 8, 2)).toEqual({ ok: true, unseen: 'part' }); // shuts the passage
    const before = await run(race, seen('trapped'), 100);
    expect(count(before, 'trapped')).toBe(1);
    await wait(race, 2100);
    // Opens a room on its own side, in sight: that side is now the larger one, and all known.
    expect(race.edit('smash', 2, 4)).toEqual({ ok: true, unseen: 'part' });
    const events = await run(race, seen('done'), 20);
    expect(robot(race)).toMatchObject({ status: 'done', end: 'explored' });
    expect(count(events, 'freed')).toBe(1);
    expect(events.findIndex((e) => e.type === 'freed')).toBeLessThan(events.findIndex((e) => e.type === 'done'));
  });

  it('ends nobody by an edit where nobody has looked, until the place is met', async () => {
    const cells = new Uint8Array(1200);
    for (const [c0, c1, r0, r1] of [[2, 13, 2, 3], [14, 17, 2, 5]]) {
      for (let r = r0!; r <= r1!; r++) cells.fill(1, r * 40 + c0!, r * 40 + c1! + 1);
    }
    const race = new Race({ cells, start: { c: 3, r: 2 } }, { ariadne: toward([600, 39]) });
    race.edit('drop', 8, 2);
    await run(race, seen('trapped'), 20);
    await wait(race, 2100);
    // Cuts the hall off, which would leave the explorer's own side the larger one.
    expect(race.edit('drop', 14, 2)).toEqual({ ok: true, unseen: 'all' });
    await wait(race, 500);
    expect(robot(race)).toMatchObject({ status: 'trapped', end: null, waiting: expect.stringMatching(/trapped|stopped/) });
  });
});

describe('edits nobody can see', () => {
  it('give the same answer whether or not they change anything', () => {
    const race = new Race(openMaze(), { ariadne: toward([600, 39]) });
    expect(race.edit('smash', 30, 20)).toEqual({ ok: true, unseen: 'all' });
    expect(race.edit('smash', 30, 20)).toEqual({ ok: true, unseen: 'all' });
  });
});

describe('edits', () => {
  it('are rejected near an explorer, at the border or if they change nothing', async () => {
    const race = new Race(openMaze(), { ariadne: toward([600, 39]) });
    expect(race.edit('drop', 3, 2)).toEqual({ ok: false, why: 'robot' }); // x from 48
    expect(race.edit('drop', 0, 5)).toEqual({ ok: false, why: 'border' });
    expect(race.edit('drop', 10.5, 5)).toEqual({ ok: false, why: 'border' });
    expect(race.edit('smash', 5, 2)).toEqual({ ok: false, why: 'nothing' });
    expect(race.edit('drop', 20, 20)).toEqual({ ok: true, unseen: 'all' });
    expect(race.edit('drop', 25, 20)).toEqual({ ok: true, unseen: 'all' });
    expect(count(await race.tick(100), 'edit')).toBe(2);
  });

  it('all count, however quickly they follow one another, while an explorer is deciding too', async () => {
    let answer = () => {};
    const slow: Policy = {
      ...stub(() => 0),
      scores: (g) => new Promise((resolve) => (answer = () => resolve(Float32Array.from(g.neighbours, (_, i) => -i)))),
    };
    const race = new Race(openMaze(), { ariadne: slow });
    const ticking = race.tick(100);
    await Promise.resolve();
    for (let c = 8; c < 36; c += 2) expect(race.edit('drop', c, 20).ok, `block ${c}`).toBe(true);
    // In sight of the one deciding, one after another with no time between.
    expect(race.edit('drop', 5, 2)).toEqual({ ok: true });
    expect(race.edit('smash', 5, 2)).toEqual({ ok: true });
    for (let i = 0; i < 20; i++) {
      answer();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(count([...await ticking, ...race.drain()], 'edit')).toBe(16);
  });
});

describe('a sealed explorer', () => {
  it('is trapped, then freed by a smash', async () => {
    const race = new Race(deadEnd(), { ariadne: real.ariadne }, { speed: 4 });
    expect(race.edit('drop', 10, 2)).toEqual({ ok: true, unseen: 'all' });
    const sealed = await run(race, seen('trapped'));
    expect(count(sealed, 'trapped')).toBe(1);
    expect(count(sealed, 'done')).toBe(0);
    expect(robot(race).status).toBe('trapped');
    await wait(race, 2000);
    expect(race.snapshot().done).toBe(false);
    expect(race.edit('smash', 10, 2)).toEqual({ ok: true, unseen: 'part' });
    const freed = await run(race, seen('arrive'));
    expect(count(freed, 'freed')).toBe(1);
    expect(robot(race).status).not.toBe('trapped');
  });

  it('ends once the audience can no longer edit', async () => {
    const race = new Race(deadEnd(), { ariadne: real.ariadne }, { speed: 4 });
    race.edit('drop', 10, 2);
    await run(race, seen('trapped'));
    race.finish();
    const events = await race.tick(100);
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
    expect(race.snapshot().done).toBe(true);
    expect(race.edit('smash', 10, 2)).toEqual({ ok: false, why: 'over' });
  });
});

describe('getting stuck', () => {
  it('is reported once, not on every move', async () => {
    const spots: Point[] = [];
    const pacing = stub((nodes, moves) => {
      const here = nodes[0]!;
      if (spots.length < 2) spots.push(nodes[moves[0]!]!);
      const target = here.join() === spots[0]!.join() ? spots[1]! : spots[0]!;
      return moves.find((m) => nodes[m]!.join() === target.join())!;
    });
    const race = new Race(openMaze(), { ariadne: pacing }, { speed: 4 });
    const events = await run(race, (all) => count(all, 'arrive') >= 40, 2000);
    expect(count(events, 'arrive')).toBeGreaterThanOrEqual(40);
    expect(count(events, 'stuck')).toBe(1);
    expect(robot(race).status).toBe('stuck');
  });
});

describe('the race', () => {
  const script = async () => {
    const race = new Race(openMaze(), { ariadne: real.ariadne, hdplanner: real.hdplanner }, { speed: 4 });
    const events = await run(race, () => false, 20);
    race.edit('drop', 12, 4);
    events.push(...await run(race, () => false, 30));
    race.edit('smash', 12, 4);
    events.push(...await run(race, () => false, 20));
    return { events, state: race.snapshot() };
  };

  it('gives the same events every time', async () => {
    const first = await script();
    expect(count(first.events, 'arrive')).toBeGreaterThan(10);
    expect(await script()).toEqual(first);
  });

  it('reports every candidate move with its score, in plain data', async () => {
    const race = new Race(openMaze(), { large: real.large });
    const events = await race.tick(100);
    const decide = events.find((e) => e.type === 'decide')!;
    if (decide.type !== 'decide') throw new Error('unreachable');
    expect(decide.moves.length).toBeGreaterThan(1);
    const top = Math.max(...decide.moves.map((m) => m.score));
    expect(decide.moves.find((m) => m.score === top)).toMatchObject({ x: decide.target.x, y: decide.target.y });
    expect(structuredClone(events)).toEqual(events);
    const state = race.snapshot();
    expect(structuredClone(state)).toEqual(state);
    expect(state.robots[0]!.known).toHaveLength(1200);
    expect(state.robots[0]!.sensing[2 * 40 + 2]).toBe(1);
    expect(state.robots[0]!.sensing[20 * 40 + 30]).toBe(0);
    expect([...new Set(state.robots[0]!.known)].sort()).toEqual([0, 1, 2]);
  });

  it('does not jump when a tick is long or a decision is slow', async () => {
    let release = () => {};
    const slow = toward([600, 39]);
    const quick = slow.scores;
    slow.scores = async (g) => {
      await new Promise<void>((done) => { release = done; });
      return quick(g);
    };
    const race = new Race(openMaze(), { ariadne: slow });
    const first = race.tick(5000);
    expect(await race.tick(5000)).toEqual([]); // still busy: this time is not owed
    release();
    await first;
    expect(race.snapshot().t).toBeCloseTo(100, 6);
    const { x, y, distance } = robot(race);
    expect([Math.hypot(x - START.x, y - START.y), distance].map((v) => +v.toFixed(6))).toEqual([2, 2]);
  });

  it('plans again when the maze changes while an explorer is deciding', async () => {
    const gates: (() => void)[] = [];
    const slow = toward([600, 39]);
    const quick = slow.scores;
    slow.scores = async (g) => {
      await new Promise<void>((done) => { gates.push(done); });
      return quick(g);
    };
    const race = new Race(openMaze(), { ariadne: slow });
    const tick = race.tick(100);
    while (gates.length < 1) await new Promise((r) => setTimeout(r));
    race.edit('drop', 5, 2);
    gates[0]!();
    while (gates.length < 2) await new Promise((r) => setTimeout(r));
    gates[1]!();
    const events = await tick;
    expect([count(events, 'decide'), count(events, 'refused')]).toEqual([1, 0]);
  });

  it('survives corridors 1 cell wide', async () => {
    const cells = new Uint8Array(1200);
    for (let r = 2; r <= 26; r += 4) cells.fill(1, r * 40 + 2, r * 40 + 37);
    for (let c = 2; c <= 36; c += 7) for (let r = 2; r <= 26; r++) cells[r * 40 + c] = 1;
    const race = new Race({ cells, start: { c: 2, r: 2 } }, real, { speed: 4 });
    await wait(race, 1000);
    race.edit('drop', 8, 1);
    await wait(race, 3000);
    race.edit('smash', 8, 3);
    await wait(race, 3000);
    expect(race.snapshot().robots).toHaveLength(3);
  });
});

describe('engine guards', () => {
  it('will not plan twice at once for one explorer', async () => {
    const explorer = new Explorer('ariadne', new World(openMaze()), [47, 39], real.ariadne);
    const first = explorer.plan();
    await expect(explorer.plan()).rejects.toThrow(/already/);
    await first;
    await explorer.plan();
  });

  it('rejects cells that are not whole numbers', () => {
    const world = new World(openMaze());
    for (const [c, r] of [[10.5, 5], [5, 7.25], [NaN, 5]]) expect(world.edit('drop', c!, r!)).toBe(false);
  });

  // The race draws an explorer on the straight line between pixel centres, and
  // the referee checks the walk: every pixel the line enters must be on it.
  it('has a walk that covers the straight line', () => {
    for (let dx = -80; dx <= 80; dx++) {
      for (let dy = -80; dy <= 80; dy++) {
        const walk = lineOffsets(dx, dy);
        const on = new Set<number>();
        for (let i = 0; i < walk.length; i += 2) on.add(walk[i]! * 1000 + walk[i + 1]!);
        const cuts = [0, 1];
        for (let k = 0; k < Math.abs(dx); k++) cuts.push((k + 0.5) / Math.abs(dx));
        for (let k = 0; k < Math.abs(dy); k++) cuts.push((k + 0.5) / Math.abs(dy));
        cuts.sort((a, b) => a - b);
        for (let i = 1; i < cuts.length; i++) {
          if (cuts[i]! - cuts[i - 1]! < 1e-12) continue;
          const t = (cuts[i]! + cuts[i - 1]!) / 2;
          const x = Math.floor(0.5 + t * dx);
          const y = Math.floor(0.5 + t * dy);
          if (!on.has(x * 1000 + y)) expect.fail(`(${dx}, ${dy}) enters (${x}, ${y})`);
        }
      }
    }
  });
});

describe('a model that stops working', () => {
  const ids = ['ariadne', 'large', 'hdplanner'] as const;
  const broken: Policy = {
    scores: async () => {
      throw new Error('the model broke');
    },
    choose: async () => 0,
  };
  const silent: Policy = { scores: () => new Promise(() => {}), choose: async () => 0 };
  const walker = () => toward([600, 39]);
  const trio = (at: number, bad: Policy) =>
    Object.fromEntries(ids.map((id, i) => [id, i === at ? bad : walker()]));
  const state = (race: Race, id: RobotId) => race.snapshot().robots.find((r) => r.id === id)!;

  it.each([[0, 'first'], [1, 'in the middle'], [2, 'last']])(
    'retires only it, when it is %s in order: the others carry on',
    async (at) => {
      const race = new Race(openMaze(), trio(at, broken));
      const events = await run(race, () => race.snapshot().t > 3000);
      const failed = ids[at]!;
      expect(state(race, failed)).toMatchObject({ status: 'done', end: 'error', ...START, distance: 0 });
      expect(events.filter((e) => e.type === 'done')).toEqual([expect.objectContaining({ robot: failed, reason: 'error' })]);
      for (const id of ids.filter((i) => i !== failed)) {
        expect(state(race, id).distance).toBeGreaterThan(40);
      }
      // However little the others saw, it ranks below them.
      expect(race.snapshot().ranking[2]).toBe(failed);
    },
  );

  it('tries a failed decision once more, and carries on if that works', async () => {
    let calls = 0;
    const good = walker();
    const once: Policy = {
      ...good,
      scores: async (g) => {
        if (++calls === 2) throw new Error('a passing fault');
        return good.scores(g);
      },
    };
    const race = new Race(openMaze(), { ariadne: once });
    await run(race, () => race.snapshot().t > 3000);
    expect(calls).toBeGreaterThan(2);
    expect(robot(race).end).toBeNull();
    expect(robot(race).distance).toBeGreaterThan(40);
  });

  it('gives up on one that never answers, and can still be edited meanwhile', async () => {
    const race = new Race(openMaze(), trio(1, silent), { timeoutMs: 50 });
    const first = race.tick(100);
    expect(race.edit('drop', 30, 20)).toEqual({ ok: true, unseen: 'all' });
    const events = [...await first, ...await run(race, () => race.snapshot().t > 3000)];
    expect(state(race, 'large')).toMatchObject({ status: 'done', end: 'error' });
    expect(events.filter((e) => e.type === 'done')).toHaveLength(1);
    expect(state(race, 'ariadne').distance).toBeGreaterThan(40);
    expect(state(race, 'hdplanner').distance).toBeGreaterThan(40);
  });

  it('ends the race when every one has failed', async () => {
    const race = new Race(openMaze(), { ariadne: broken, large: broken, hdplanner: silent }, { timeoutMs: 50 });
    await race.tick(100);
    expect(race.snapshot().done).toBe(true);
    expect(race.snapshot().robots.map((r) => r.end)).toEqual(['error', 'error', 'error']);
  });

  it('waits 5 s of real time before calling a model silent', async () => {
    vi.useFakeTimers();
    const race = new Race(openMaze(), { ariadne: silent });
    const ticking = race.tick(100);
    await vi.advanceTimersByTimeAsync(4900);
    expect(robot(race).end).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    await ticking;
    expect(robot(race).end).toBe('error');
    vi.useRealTimers();
  });
});

describe('smashed walls are announced (R28)', () => {
  /** A 2 x 2 pillar beside the start, and the far corner to walk to. */
  const pillar = (): [number, number][] => [[6, 2], [7, 2], [6, 3], [7, 3]];
  const told = (race: Race) => {
    const { known } = robot(race);
    return [6, 7, 46, 47].map((d) => known[2 * 40 + d]);
  };
  /** An explorer that saw the pillar at the start and is now out of its sight. */
  const away = async (announce: boolean) => {
    const race = new Race(openMaze(pillar()), { ariadne: toward([600, 440]) }, { speed: 4, announce });
    expect(told(race)).toContain(2);
    await run(race, () => robot(race).x > 250 && robot(race).y > 200);
    return race;
  };

  it('tells an explorer far away, which keeps the cells as floor', async () => {
    const race = await away(true);
    expect(race.edit('smash', 6, 2)).toEqual({ ok: true, announced: true });
    expect(told(race)).toEqual([1, 1, 1, 1]);
    const events = race.drain();
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['edit', 'sense']));
    // Its map as sent shows the opened cells as the newest thing seen.
    expect([86, 87, 126, 127].map((i) => robot(race).sensing[i])).toEqual([1, 1, 1, 1]);
    expect(robot(race).sensing.reduce((n, v) => n + v, 0)).toBe(4);
  });

  it('is off unless asked for', async () => {
    const race = await away(false);
    const before = told(race);
    expect(race.edit('smash', 6, 2)).toEqual({ ok: true });
    expect(told(race)).toEqual(before);
    expect(race.drain().map((e) => e.type)).toEqual(['edit']);
  });

  it('does not announce a dropped wall', async () => {
    const race = await away(true);
    const before = robot(race).known.slice();
    expect(race.edit('drop', 2, 4)).toEqual({ ok: true });
    expect(robot(race).known).toEqual(before);
    expect(race.drain().map((e) => e.type)).toEqual(['edit']);
  });

  it('says nothing of a smash where nobody has looked', async () => {
    const race = new Race(openMaze([[30, 20], [31, 20]]), { ariadne: toward([600, 39]) }, { announce: true });
    race.drain();
    expect(race.edit('smash', 30, 20)).toEqual({ ok: true, unseen: 'all' });
    expect(race.drain().map((e) => e.type)).toEqual(['edit']);
    expect(robot(race).known[20 * 40 + 30]).toBe(0);
  });

  it('frees a trapped explorer far away that now has a way', async () => {
    // A passage with a hall at its far end; the explorer starts in the middle.
    const cells = new Uint8Array(1200);
    for (let r = 2; r <= 3; r++) cells.fill(1, r * 40 + 2, r * 40 + 31);
    for (let r = 2; r <= 20; r++) cells.fill(1, r * 40 + 31, r * 40 + 37);
    const race = new Race({ cells, start: { c: 20, r: 2 } }, { ariadne: toward([0, 39]) }, { speed: 4, announce: true });
    expect(race.edit('drop', 25, 2)).toMatchObject({ ok: true });
    await run(race, seen('trapped'), 300);
    expect(robot(race).status).toBe('trapped');
    // Well out of sight of the wall it is about to be told of.
    expect(25 * 16 - robot(race).x).toBeGreaterThan(160);
    expect(race.edit('smash', 25, 2)).toMatchObject({ ok: true, announced: true });
    const events = await run(race, seen('arrive'), 100);
    expect(count(events, 'freed')).toBe(1);
  });
});

describe('where an explorer is heading', () => {
  it('is the target its model chose, and nothing while it has none', async () => {
    const race = new Race(openMaze(), { ariadne: toward([600, 39]) });
    const events = await race.tick(100);
    const decided = events.find((e) => e.type === 'decide') as Extract<RaceEvent, { type: 'decide' }>;
    expect(robot(race).target).toEqual(decided.target);
    // Shut in on both sides of its path, it is heading nowhere.
    await wait(race, 700);
    race.edit('drop', 1, 2);
    race.speed = 0.01;
    await wait(race, 2000);
    race.edit('drop', 5, 2);
    expect(robot(race)).toMatchObject({ status: 'trapped', target: null });
  });

  it('is nothing once it is done', async () => {
    const race = new Race(openMaze(), { ariadne: { scores: () => Promise.reject(new Error('broken')), choose: async () => 0 } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await race.tick(100);
    expect(robot(race)).toMatchObject({ status: 'done', target: null });
    vi.restoreAllMocks();
  });
});

describe('the record of a race', () => {
  it('holds what its statistics are read from', async () => {
    const race = new Race(openMaze(), { ariadne: real.ariadne }, { speed: 4 });
    const events = await run(race, seen('done'), 3000);
    const done = events.find((e) => e.type === 'done')!;
    const { curve, distance, share, finishedAt, at90, turnedBack } = robot(race);
    expect(robot(race).end).toBe('explored');
    expect(finishedAt).toBe(done.t);
    expect(curve[0]![0]).toBe(0);
    expect(curve.at(-1)).toEqual([distance, share]);
    expect(curve.length).toBeGreaterThan(3);
    for (let i = 1; i < curve.length; i++) expect(curve[i]![0]).toBeGreaterThanOrEqual(curve[i - 1]![0]);
    expect(at90).toBe(curve.find(([, s]) => s >= 0.9)![0]);
    expect(turnedBack).toBe(0);
  });

  it('counts every turn back from a dropped wall, and only real decisions', async () => {
    const race = new Race(openMaze(), { ariadne: toward([600, 39]) });
    let decisions = 0;
    race.onDecision = () => decisions++;
    await wait(race, 800);
    race.edit('drop', 5, 2);
    race.speed = 1;
    const events = await run(race, seen('arrive'));
    expect(robot(race).turnedBack).toBe(count([...events, ...race.drain()], 'bounce'));
    expect(robot(race)).toMatchObject({ finishedAt: null, at90: null });
    expect(decisions).toBeGreaterThan(0);
  });
});

describe('once an explorer has ended', () => {
  it('its figures stay as they were, whatever is smashed afterwards', async () => {
    // A small room, and a hall sealed off beside it, never part of what was to be explored.
    const cells = new Uint8Array(1200);
    for (let r = 2; r <= 3; r++) cells.fill(1, r * 40 + 2, r * 40 + 6);
    for (let r = 2; r <= 20; r++) cells.fill(1, r * 40 + 7, r * 40 + 30);
    const race = new Race({ cells, start: { c: 3, r: 2 } }, { ariadne: toward([600, 39]) });
    await run(race, seen('done'), 100);
    const figures = () => {
      const { share, curve, at90, distance, finishedAt, area, end } = robot(race);
      return { share, curve, at90, distance, finishedAt, area, end };
    };
    const before = figures();
    expect(before.end).toBe('explored');
    expect(race.edit('smash', 6, 2)).toMatchObject({ ok: true });
    await race.tick(100);
    expect(figures()).toEqual(before);
  });
});

describe('counting decisions', () => {
  it('says which were thrown away because the maze changed under them', async () => {
    let answer = () => {};
    const slow: Policy = {
      ...stub(() => 0),
      scores: (g) => new Promise((resolve) => (answer = () => resolve(Float32Array.from(g.neighbours, (_, i) => -i)))),
    };
    const race = new Race(openMaze(), { ariadne: slow });
    const acted: boolean[] = [];
    race.onDecision = (_, __, used) => acted.push(used);
    const ticking = race.tick(1);
    await Promise.resolve();
    expect(race.edit('drop', 5, 2)).toEqual({ ok: true }); // in its sight
    for (let i = 0; i < 4; i++) {
      answer();
      await new Promise((r) => setTimeout(r, 0));
    }
    await ticking;
    expect(acted).toEqual([false, true]);
  });
});
