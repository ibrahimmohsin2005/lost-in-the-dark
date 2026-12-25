import { beforeAll, describe, expect, it, vi } from 'vitest';
import gallery from '../public/data/gallery.json';
import { decode, startPx, type Maze } from '../src/engine/grid';
import { buildBeacon } from '../src/engine/graphBeacon';
import { FREE_PX, lineOffsets, UNKNOWN_PX, WALL_PX, WIDTH } from '../src/engine/pixels';
import type { Policy } from '../src/engine/policy';
import { Belief, Explorer, runRace, World, type Point } from '../src/engine/world';

/** All free inside the border but for the given cells; the start is cell (2, 2). */
function openMaze(walls: [number, number][] = []): Maze {
  const cells = new Uint8Array(1200);
  for (let r = 1; r < 29; r++) cells.fill(1, r * 40 + 1, r * 40 + 39);
  for (const [c, r] of walls) cells[r * 40 + c] = 0;
  return { cells, start: { c: 2, r: 2 } };
}

/** A single cell that holds no lattice point, so there is nowhere to move. */
function oneCell(): Maze {
  const cells = new Uint8Array(1200);
  cells[2 * 40 + 3] = 1; // cell (3, 2): x 48 to 63, between two lattice columns
  return { cells, start: { c: 3, r: 2 } };
}

const START: Point = [47, 39];
const PYTHON_HALF_SIZE = [8248, 2732]; // free and wall pixels

/** Always picks the first move. */
const firstMove: Policy = {
  scores: async (g) => new Float32Array(g.neighbours.length),
  choose: async (g) => g.neighbours[0]!,
};

describe('the walk', () => {
  it('moves one axis at a time', () => {
    expect([...lineOffsets(2, 1)]).toEqual([0, 0, 1, 0, 1, 1, 2, 1]);
    expect([...lineOffsets(-1, -1)]).toEqual([0, 0, 0, -1, -1, -1]);
  });
});

describe('edits', () => {
  it('refresh the half-size map HDPlanner senses', () => {
    const world = new World(openMaze());
    const at = (x: number, y: number) => world.halfPixels()[(y / 2) * (WIDTH / 2) + x / 2];
    expect(at(10 * 16, 10 * 16)).toBe(FREE_PX);
    expect(world.edit('drop', 10, 10)).toBe(true);
    expect(at(10 * 16, 10 * 16)).toBe(WALL_PX);
    expect(world.edit('smash', 10, 10)).toBe(true);
    expect(at(10 * 16, 10 * 16)).toBe(FREE_PX);
  });

  it('change a 2 x 2 block once', () => {
    const world = new World(openMaze());
    expect(world.edit('drop', 10, 10)).toBe(true);
    expect(world.pixels[160 * WIDTH + 160]).toBe(WALL_PX);
    expect(world.pixels[191 * WIDTH + 191]).toBe(WALL_PX);
    expect(world.pixels[192 * WIDTH + 160]).toBe(FREE_PX);
    expect(world.edit('drop', 10, 10)).toBe(false);
    expect(world.edit('smash', 10, 10)).toBe(true);
  });

  it.each([[0, 5], [38, 5], [5, 0], [5, 28]])('never reach the border: (%i, %i)', (c, r) => {
    expect(new World(openMaze()).edit('smash', c, r)).toBe(false);
  });

  it('are not dropped within 14 px of the explorer', () => {
    const explorer = new Explorer('ariadne', new World(openMaze()), START, firstMove);
    expect(explorer.nearBlock(3, 2)).toBe(true); // x from 48, 1 px away
    expect(explorer.nearBlock(4, 2)).toBe(false); // x from 64, 17 px away
  });
});

describe('the sensor', () => {
  it('reports a change only to what was already known', () => {
    const world = new World(openMaze());
    const belief = new Belief();
    expect(belief.sense(world, START)).toBe(false);
    world.edit('drop', 30, 20);
    expect(belief.sense(world, START)).toBe(false);
    world.edit('drop', 4, 1);
    expect(belief.sense(world, START)).toBe(true);
  });

  // The two numbers are darklab's Belief(80, 2) on the same maze.
  it('has the half-size mode HDPlanner needs', () => {
    const belief = new Belief(80, 2);
    belief.sense(new World(openMaze([[5, 3], [5, 4]])), START);
    let walls = 0;
    for (const value of belief.grid) if (value === WALL_PX) walls++;
    expect([belief.area(), walls]).toEqual(PYTHON_HALF_SIZE);
  });
});

describe('a refused move', () => {
  it('leaves the explorer where it is and puts the wall into its belief', () => {
    const world = new World(openMaze());
    const explorer = new Explorer('ariadne', world, START, firstMove);
    // The block lands after the move was chosen, as in a live race.
    const target: Point = [START[0] + 60, START[1]];
    world.edit('drop', 4, 2); // x from 64
    explorer.belief.grid[39 * WIDTH + 64] = UNKNOWN_PX;
    expect(explorer.commit(target)).toBe('refused');
    expect(explorer.pos).toEqual(START);
    expect([explorer.refused, explorer.steps, explorer.distance]).toEqual([1, 1, 0]);
    expect(explorer.belief.grid[39 * WIDTH + 64]).toBe(WALL_PX);
    expect(explorer.belief.grid[39 * WIDTH + 65]).not.toBe(WALL_PX);
  });

  it('repeated 20 times is stuck, and the race runs to its limit', async () => {
    const through: Policy = {
      ...firstMove,
      async choose(g) {
        const node = g.neighbours[0]!;
        g.nodes.set([111, 39], 2 * node); // behind the wall
        return node;
      },
    };
    const wall = Array.from({ length: 28 }, (_, i): [number, number] => [4, i + 1]);
    wall.splice(20, 1); // a gap, so that there is still something to explore
    const trace = await runRace('ariadne', openMaze(wall), [], { policy: through, limit: 25 });
    expect([trace.refused, trace.steps, trace.stuckAt, trace.end]).toEqual([25, 25, 20, 'stuck']);
    expect(trace.distance).toBe(0);
  });
});

describe('an explorer with no move', () => {
  beforeAll(() => {
    // A sealed cell counts as explored, so pretend there is more to see.
    vi.spyOn(World.prototype, 'unseen').mockReturnValue(1e6);
    return () => vi.restoreAllMocks();
  });

  it('is trapped, which ends a race with no edits to come', async () => {
    const trace = await runRace('ariadne', oneCell(), [], { policy: firstMove });
    expect([trace.end, trace.steps]).toEqual(['trapped', 0]);
  });

  it('waits for an edit still to come, without counting as stuck', async () => {
    const edits = [{ step: 25, kind: 'drop' as const, c: 30, r: 20 }];
    const trace = await runRace('ariadne', oneCell(), edits, { policy: firstMove });
    expect([trace.end, trace.steps, trace.distance, trace.stuckAt]).toEqual(['trapped', 25, 0, null]);
  });
});

describe("HDPlanner's graph", () => {
  const nodeAt = (g: { nodes: Int32Array }, i: number) => [g.nodes[2 * i]!, g.nodes[2 * i + 1]!];

  // No fixture race refuses a move, so this filter is checked here.
  it('offers no move whose full-size walk meets a known wall', () => {
    const maze = openMaze();
    const start = startPx(maze);
    const belief = new Belief(80, 2);
    belief.sense(new World(maze), start);
    const build = () => buildBeacon(belief, start, start, new Set());
    const before = build();
    const move = before.neighbours.at(-1)!;
    const target = nodeAt(before, move);
    const walk = lineOffsets(target[0]! - start[0], target[1]! - start[1]);
    const quarter = 2 * Math.floor(walk.length / 8); // in a half pixel that holds no node
    belief.grid[(start[1] + walk[quarter + 1]!) * WIDTH + start[0] + walk[quarter]!] = WALL_PX;
    const after = build();
    const offered = after.neighbours.map((i) => nodeAt(after, i).join());
    expect(offered).not.toContain(target.join());
    expect(offered.length).toBeGreaterThan(0);
  });

  // No fixture race has this many, so the cut is checked here.
  it('uses only the first 25 beacons', () => {
    const belief = new Belief(80, 2);
    // Separate known patches: none can walk to another, so thinning drops none.
    for (let y = 40; y < 440; y += 40) {
      for (let x = 40; x < 600; x += 40) {
        for (let v = y - 4; v < y + 6; v++) belief.grid.fill(FREE_PX, v * WIDTH + x - 4, v * WIDTH + x + 6);
      }
    }
    const graph = buildBeacon(belief, [40, 40], [40, 40], new Set());
    const useful = [...graph.utility.keys()].filter((i) => graph.utility[i]! > 0);
    expect(useful.length).toBeGreaterThan(25);
    expect(graph.beacons).toEqual(useful.slice(0, 25));
  });
});

// R35: `ours` counts a point from 4 frontier points in view; Large-Scale's weights as published need 5.
describe('the minimum utility', () => {
  it('is 4 for ours and stays 5 for Large-Scale', async () => {
    const lowest = async (id: 'large' | 'ours') => {
      let least = Infinity;
      for (const { code } of gallery.slice(0, 20)) {
        const maze = decode(code);
        const explorer = new Explorer(id, new World(maze), startPx(maze), firstMove);
        for (const u of (await explorer.plan()).graph.utility) if (u) least = Math.min(least, u);
      }
      return least;
    };
    expect(await lowest('ours')).toBe(4);
    expect(await lowest('large')).toBe(5);
  });
});
