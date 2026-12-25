/**
 * The real maze, what an explorer knows about it, and the race it runs.
 *
 * The twin of lab/darklab/world.py (World, Belief) and of run_race in
 * lab/darklab/robots.py; their docstrings are the specification.
 *
 * Derived from sensor.py and env.py of ARiADNE, Copyright (c) 2023 MARMot Lab @
 * NUS-ME, MIT licence (see public/models/LICENSE-ariadne.txt).
 */
import { CELL, COLS, ROWS, startPx, toPixels, type Maze } from './grid';
import { BeaconBuffers, buildBeacon } from './graphBeacon';
import { buildUniform, UniformBuffers, type Graph } from './graphUniform';
import { FREE_PX, HEIGHT, lineOffsets, SENSOR_RANGE, UNKNOWN_PX, walkClear, WALL_PX, WIDTH } from './pixels';
import type { Policy, RobotId } from './policy';

const RAYS = 720;
const MAX_WALL_PIXELS = 10;
const BLOCK = 4; // frontiers are found on a map downsampled by this
export const EXPLORED_LEFT = 250; // explored: at most this many reachable pixels unseen
const STUCK_WINDOW = 20;
const STUCK_SPOTS = 2;
const DROP_MARGIN = 14; // a block this close to the robot is not dropped
/** On the uniform graph, a node's utility below this becomes 0. */
const MIN_UTILITY: Record<Exclude<RobotId, 'hdplanner'>, number> = { ariadne: 3, large: 5, ours: 4 };

/** What an explorer knows of one cell. */
export const UNKNOWN_CELL = 0;
export const FLOOR_CELL = 1;
export const WALL_CELL = 2;

export type Point = [x: number, y: number];
export type EditKind = 'drop' | 'smash';
export interface Edit { step: number; kind: EditKind; c: number; r: number }

/** Whether a 2 x 2 block with top-left cell (c, r) stays off the outer border. */
export const inEditRange = (c: number, r: number) =>
  Number.isInteger(c) && Number.isInteger(r) && c >= 1 && c <= COLS - 3 && r >= 1 && r <= ROWS - 3;

/** Whether a block with top-left cell (c, r) is too close to `pos` to be dropped. */
export function tooClose([x, y]: Point, c: number, r: number): boolean {
  const gap = (p: number, low: number) => Math.max(low - p, 0, p - (low + 2 * CELL - 1));
  const dx = gap(x, c * CELL);
  const dy = gap(y, r * CELL);
  return dx * dx + dy * dy <= DROP_MARGIN ** 2;
}

/**
 * The reason a waiting explorer's race ends now, if it does: only once no edit
 * can still come to change what it sees.
 */
export function waitingEnd(waiting: 'trapped' | 'stopped' | null, editsRemain: boolean) {
  return editsRemain ? null : waiting;
}

const inside = ([x, y]: Point) => x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT;

/** The real maze, which the audience can edit while a race runs. */
export class World {
  readonly pixels: Uint8Array;
  private labels: Int32Array | null = null; // 4-connected free regions, 0 = wall
  private half: Uint8Array | null = null;

  constructor(maze: Maze) {
    this.pixels = toPixels(maze);
  }

  /**
   * Drop or smash the 2 x 2 cells with top-left cell (c, r). False, and nothing
   * happens, if (c, r) are not whole cells, or the block would reach the outer
   * border or change no pixel.
   */
  edit(kind: EditKind, c: number, r: number): boolean {
    if (kind !== 'drop' && kind !== 'smash') throw new Error(`unknown edit: ${kind}`);
    if (!inEditRange(c, r)) return false;
    const value = kind === 'drop' ? WALL_PX : FREE_PX;
    let changed = false;
    for (let y = r * CELL; y < (r + 2) * CELL; y++) {
      for (let x = c * CELL; x < (c + 2) * CELL; x++) {
        const at = y * WIDTH + x;
        if (this.pixels[at] !== value) {
          this.pixels[at] = value;
          changed = true;
        }
      }
    }
    if (changed) this.labels = this.half = null;
    return changed;
  }

  /** Whether cell `i` is wall now; edits and mazes are whole cells. */
  isWallCell(i: number): boolean {
    return this.pixels[Math.floor(i / COLS) * CELL * WIDTH + (i % COLS) * CELL] === WALL_PX;
  }

  /** Makes cell `i` here what it is in `other`; true if that changed anything. */
  copyCell(other: World, i: number): boolean {
    const x = (i % COLS) * CELL;
    let changed = false;
    for (let y = Math.floor(i / COLS) * CELL, end = y + CELL; y < end; y++) {
      for (let at = y * WIDTH + x; at < y * WIDTH + x + CELL; at++) {
        if (this.pixels[at] !== other.pixels[at]) {
          this.pixels[at] = other.pixels[at]!;
          changed = true;
        }
      }
    }
    if (changed) this.labels = this.half = null;
    return changed;
  }

  /** The half-size map, which HDPlanner senses: a half pixel is wall if any of its four is. */
  halfPixels(): Uint8Array {
    if (this.half) return this.half;
    const half = new Uint8Array(this.pixels.length / 4);
    for (let y = 0; y < HEIGHT; y += 2) {
      for (let x = 0; x < WIDTH; x += 2) {
        const at = y * WIDTH + x;
        const { pixels } = this; // WALL_PX < FREE_PX, so the minimum is "wall if any"
        half[(y / 2) * (WIDTH / 2) + x / 2] = Math.min(
          pixels[at]!, pixels[at + 1]!, pixels[at + WIDTH]!, pixels[at + WIDTH + 1]!);
      }
    }
    return (this.half = half);
  }

  /**
   * Whether the walk from a to b stays on free pixels of the real maze. With
   * `first` and `last`, only those pixels of the walk (0 is a) are looked at.
   */
  segmentClear(a: Point, b: Point, first?: number, last?: number): boolean {
    if (!inside(a) || !inside(b)) return false;
    if (first === undefined) return walkClear(this.pixels, WIDTH, a[0], a[1], b[0], b[1]);
    const walk = lineOffsets(b[0] - a[0], b[1] - a[1]);
    for (let i = first; i <= (last ?? walk.length / 2 - 1); i++) {
      if (this.pixels[(a[1] + walk[2 * i + 1]!) * WIDTH + a[0] + walk[2 * i]!] !== FREE_PX) return false;
    }
    return true;
  }

  /** The 4-connected free regions as they are now: a number per pixel, 0 = wall. */
  regions(): Int32Array {
    return (this.labels ??= labelFree(this.pixels));
  }

  /** How many free pixels 4-connected to `pos` the belief does not know as free. */
  unseen(pos: Point, belief: Belief): number {
    return this.unseenIn(this.regions()[pos[1] * WIDTH + pos[0]]!, belief);
  }

  /** The same for a region by its number. */
  unseenIn(label: number, belief: Belief): number {
    const labels = this.regions();
    if (!label) return 0;
    let count = 0;
    for (let i = 0; i < labels.length; i++) {
      if (labels[i] === label && belief.grid[i] !== FREE_PX) count++;
    }
    return count;
  }
}

function labelFree(pixels: Uint8Array): Int32Array {
  const labels = new Int32Array(pixels.length);
  const stack = new Int32Array(pixels.length);
  let label = 0;
  let top = 0;
  const push = (i: number) => {
    if (pixels[i] !== FREE_PX || labels[i]) return;
    labels[i] = label;
    stack[top++] = i;
  };
  for (let seed = 0; seed < pixels.length; seed++) {
    if (pixels[seed] !== FREE_PX || labels[seed]) continue;
    label++;
    push(seed);
    while (top) {
      const i = stack[--top]!;
      const x = i % WIDTH;
      if (x > 0) push(i - 1);
      if (x < WIDTH - 1) push(i + 1);
      if (i >= WIDTH) push(i - WIDTH);
      if (i < pixels.length - WIDTH) push(i + WIDTH);
    }
  }
  return labels;
}

const rayCache = new Map<number, Int32Array[]>();

/** The walks of the 720 rays of length `reach`. */
function rays(reach: number): Int32Array[] {
  let cached = rayCache.get(reach);
  if (!cached) {
    cached = Array.from({ length: RAYS }, (_, i) => {
      const angle = (i * Math.PI) / (RAYS / 2);
      // No value is near a rounding tie, so this equals Python's round().
      return lineOffsets(Math.round(reach * Math.cos(angle)), Math.round(reach * Math.sin(angle)));
    });
    rayCache.set(reach, cached);
  }
  return cached;
}

/**
 * The frontier pixels of a map as x, y pairs, ordered by x then y: free with 2 to
 * 7 unknown among its 8 neighbours (outside the map does not count).
 */
export function frontierPoints(
  free: Uint8Array, unknown: Uint8Array, width: number, height: number,
): number[] {
  const points: number[] = [];
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (!free[y * width + x]) continue;
      let near = 0;
      for (let v = Math.max(y - 1, 0); v <= Math.min(y + 1, height - 1); v++) {
        for (let u = Math.max(x - 1, 0); u <= Math.min(x + 1, width - 1); u++) {
          if (u !== x || v !== y) near += unknown[v * width + u]!;
        }
      }
      if (near > 1 && near < 8) points.push(x, y);
    }
  }
  return points;
}

/** What one explorer has seen so far. */
export class Belief {
  readonly grid = new Uint8Array(WIDTH * HEIGHT); // starts all UNKNOWN_PX
  /** The same per cell (UNKNOWN_CELL, ...): each the latest thing seen or felt there. */
  readonly cells = new Uint8Array(COLS * ROWS);
  /** The cells the latest look reached. */
  readonly lit = new Uint8Array(COLS * ROWS);
  private readonly words = new Uint32Array(this.grid.buffer); // BLOCK pixels each
  private readonly blockFree = new Uint8Array((WIDTH / BLOCK) * (HEIGHT / BLOCK));
  private readonly blockUnknown = new Uint8Array((WIDTH / BLOCK) * (HEIGHT / BLOCK));

  /** `scale` 2 is HDPlanner's sensor, which works on the half-size map. */
  constructor(readonly sensorPx = SENSOR_RANGE, readonly scale: 1 | 2 = 1) {}

  /** Look around from `pos`. True if an already known pixel changed. */
  sense(world: World, pos: Point): boolean {
    const scale = this.scale;
    const width = WIDTH / scale;
    const height = HEIGHT / scale;
    const pixels = scale === 2 ? world.halfPixels() : world.pixels;
    const px = Math.floor(pos[0] / scale);
    const py = Math.floor(pos[1] / scale);
    const grid = this.grid;
    let changed = false;
    this.lit.fill(0);
    for (const offsets of rays(Math.floor(this.sensorPx / scale))) {
      let walls = 0;
      // The ray's end pixel (the last pair) is never revealed.
      for (let i = 0; i < offsets.length - 2; i += 2) {
        const x = px + offsets[i]!;
        const y = py + offsets[i + 1]!;
        if (x < 0 || x >= width || y < 0 || y >= height) break;
        const value = pixels[y * width + x]!;
        if (value === WALL_PX) {
          if (++walls >= MAX_WALL_PIXELS) break;
        } else if (walls > 0) break;
        const cell = Math.floor((y * scale) / CELL) * COLS + Math.floor((x * scale) / CELL);
        this.lit[cell] = 1;
        this.cells[cell] = value === WALL_PX ? WALL_CELL : FLOOR_CELL;
        for (let v = y * scale; v < (y + 1) * scale; v++) {
          for (let u = x * scale; u < (x + 1) * scale; u++) {
            const old = grid[v * WIDTH + u];
            if (old !== UNKNOWN_PX && old !== value) changed = true;
            grid[v * WIDTH + u] = value;
          }
        }
      }
    }
    return changed;
  }

  /** Told that cell `i` has been opened: it knows it as floor, without having looked. */
  open(i: number): void {
    const x = (i % COLS) * CELL;
    for (let y = Math.floor(i / COLS) * CELL, end = y + CELL; y < end; y++) this.grid.fill(FREE_PX, y * WIDTH + x, y * WIDTH + x + CELL);
    this.cells[i] = FLOOR_CELL;
  }

  /** Feel the wall that stopped a move from a to b (both inside the map). */
  bump(world: World, a: Point, b: Point): number {
    const walk = lineOffsets(b[0] - a[0], b[1] - a[1]);
    for (let i = 0; i < walk.length; i += 2) {
      const at = (a[1] + walk[i + 1]!) * WIDTH + a[0] + walk[i]!;
      if (world.pixels[at] === WALL_PX) {
        this.grid[at] = WALL_PX;
        const [x, y] = [a[0] + walk[i]!, a[1] + walk[i + 1]!];
        const cell = Math.floor(y / CELL) * COLS + Math.floor(x / CELL);
        this.cells[cell] = WALL_CELL;
        return cell;
      }
    }
    return -1;
  }

  /**
   * Frontier points as x, y pairs, ordered by x then y. The belief is
   * downsampled by 4: a block is wall if any pixel is wall, else unknown if any
   * is unknown, else free. A frontier block's point is its top-left pixel.
   */
  frontiers(): number[] {
    const width = WIDTH / BLOCK; // blocks in a row
    const free = this.blockFree.fill(1);
    const unknown = this.blockUnknown.fill(0);
    // Four pixels, one block's row, at a time: most are all free or all unknown.
    const words = this.words;
    for (let i = 0; i < words.length; i++) {
      const word = words[i]!;
      if (word === 0xffffffff) continue; // all FREE_PX
      const y = Math.floor((i * BLOCK) / WIDTH);
      const block = Math.floor(y / BLOCK) * width + (i % width);
      free[block] = 0;
      if (word === 0) { // all UNKNOWN_PX
        if (unknown[block] !== 2) unknown[block] = 1;
        continue;
      }
      for (let at = i * BLOCK; at < (i + 1) * BLOCK; at++) {
        if (this.grid[at] === WALL_PX) unknown[block] = 2;
        else if (this.grid[at] === UNKNOWN_PX && unknown[block] !== 2) unknown[block] = 1;
      }
    }
    for (let i = 0; i < unknown.length; i++) unknown[i] = unknown[i] === 1 ? 1 : 0;
    return frontierPoints(free, unknown, width, HEIGHT / BLOCK).map((v) => v * BLOCK);
  }

  /** Pixels known to be free. */
  area(): number {
    let count = 0;
    for (const value of this.grid) if (value === FREE_PX) count++;
    return count;
  }
}

export type EndReason = 'explored' | 'stopped' | 'stuck' | 'trapped' | 'limit';

export interface Trace {
  path: Point[]; // the start, then the position after every step
  distance: number; // px
  area: number; // pixels known to be free
  steps: number; // decisions used: moves, refused moves and waits
  refused: number;
  end: EndReason;
  stuckAt: number | null; // steps taken when the explorer was first stuck
}

/** One decision, not yet carried out. */
export interface Plan {
  graph: Graph; // valid until the next plan() of the same explorer
  waiting: 'trapped' | 'stopped' | null;
  target: Point | null; // null exactly when waiting
}

/**
 * One explorer, stepped one decision at a time, so that the headless race and the
 * live race share this code. For each decision: apply the maze's edits and call
 * look() if they changed it, stop if explored(), then plan() and commit().
 * The maze may change between plan() and commit(); a move it now blocks is refused.
 */
export class Explorer {
  readonly belief: Belief;
  pos: Point;
  readonly path: Point[];
  distance = 0;
  refused = 0;
  stuckAt: number | null = null;
  private readonly buildGraph: () => Graph;
  private readonly visited = new Set<number>();
  private readonly spots: Point[]; // the start, then after every move and refused move
  private planning = false;

  constructor(robotId: RobotId, readonly world: World, start: Point, private readonly policy: Policy) {
    this.pos = start;
    this.path = [start];
    this.spots = [start];
    this.visited.add(start[1] * WIDTH + start[0]);
    if (robotId === 'hdplanner') {
      // Its sensor works on the half-size map, and its lattice starts where it does.
      this.belief = new Belief(SENSOR_RANGE, 2);
      const buffers = new BeaconBuffers();
      this.buildGraph = () => buildBeacon(this.belief, this.pos, start, this.visited, SENSOR_RANGE, buffers);
    } else {
      this.belief = new Belief();
      const buffers = new UniformBuffers();
      const minUtility = MIN_UTILITY[robotId];
      this.buildGraph = () => buildUniform(this.belief, this.pos, this.visited, minUtility, buffers);
    }
    this.look();
  }

  /** Decisions used so far. */
  get steps(): number {
    return this.path.length - 1;
  }

  /** Sense from `from`, by default where it stands. True if something known changed. */
  look(from = this.pos): boolean {
    return this.belief.sense(this.world, from);
  }

  /** What a look from `from` would show now, by pixel. It teaches the explorer nothing. */
  sight(world: World, from: Point): Uint8Array {
    const glance = new Belief(this.belief.sensorPx, this.belief.scale);
    glance.sense(world, from);
    return glance.grid;
  }

  explored(): boolean {
    return this.world.unseen(this.pos, this.belief) <= EXPLORED_LEFT;
  }

  /** Whether a drop with top-left cell (c, r) is too close to be allowed. */
  nearBlock(c: number, r: number): boolean {
    return tooClose(this.pos, c, r);
  }

  /**
   * The next decision. One at a time: the graph lives in buffers that the next
   * call writes over.
   */
  async plan(): Promise<Plan> {
    if (this.planning) throw new Error('this explorer is already planning');
    this.planning = true;
    try {
      const graph = this.buildGraph();
      const waiting = !graph.neighbours.length ? 'trapped'
        : graph.utility.every((u) => u === 0) ? 'stopped' : null;
      if (waiting) return { graph, waiting, target: null };
      const node = await this.policy.choose(graph);
      return { graph, waiting, target: [graph.nodes[2 * node]!, graph.nodes[2 * node + 1]!] };
    } finally {
      this.planning = false;
    }
  }

  /** Carry out a decision at once and count it. A null target is a wait. */
  commit(target: Point | null): 'moved' | 'refused' | 'waited' {
    if (!target) {
      this.count();
      return 'waited';
    }
    if (!this.world.segmentClear(this.pos, target)) {
      this.refuse(target);
      return 'refused';
    }
    const dx = target[0] - this.pos[0];
    const dy = target[1] - this.pos[1];
    this.distance += Math.sqrt(dx * dx + dy * dy);
    this.arrive(target);
    return 'moved';
  }

  /**
   * It has got to `target`; whoever moved it there adds up the distance. True if
   * looking from there changed something it knew.
   */
  arrive(target: Point): boolean {
    this.pos = target;
    this.visited.add(target[1] * WIDTH + target[0]);
    const changed = this.look();
    this.spots.push(target);
    this.count();
    return changed;
  }

  /**
   * The way to `target` was blocked, and it is still where it was. Returns the
   * cell of the wall it met there, or -1.
   */
  refuse(target: Point): number {
    this.refused++;
    const met = this.belief.bump(this.world, this.pos, target);
    this.spots.push(this.pos);
    this.count();
    return met;
  }

  private count(): void {
    this.path.push(this.pos);
    if (this.stuckAt === null && this.stuck()) this.stuckAt = this.steps;
  }

  /** The last 20 moves and refused moves visit 2 or fewer spots. Waits do not count. */
  stuck(): boolean {
    if (this.spots.length <= STUCK_WINDOW) return false;
    const last = this.spots.slice(-STUCK_WINDOW);
    return new Set(last.map(([x, y]) => y * WIDTH + x)).size <= STUCK_SPOTS;
  }

  trace(end: EndReason): Trace {
    const { path, distance, steps, refused, stuckAt } = this;
    return { path: [...path], distance, area: this.belief.area(), steps, refused, end, stuckAt };
  }
}

export interface RaceOptions {
  policy: Policy;
  limit?: number;
  /** Called with every decision, the one that ends the race included. */
  onPlan?: (plan: Plan) => void;
}

/**
 * One robot, alone, from the maze's start: run_race. Each edit is applied before
 * decision number `step` (0-based), in the given order.
 */
export async function runRace(
  robotId: RobotId, maze: Maze, edits: readonly Edit[], { policy, limit = 128, onPlan }: RaceOptions,
): Promise<Trace> {
  const world = new World(maze);
  const explorer = new Explorer(robotId, world, startPx(maze), policy);
  for (let step = 0; step <= limit; step++) {
    let changed = false;
    for (const edit of edits) {
      if (edit.step !== step) continue;
      if (edit.kind === 'drop' && explorer.nearBlock(edit.c, edit.r)) continue;
      changed = world.edit(edit.kind, edit.c, edit.r) || changed;
    }
    if (changed) explorer.look();
    if (explorer.explored()) return explorer.trace('explored');
    if (step === limit) break;

    const plan = await explorer.plan();
    onPlan?.(plan);
    const end = waitingEnd(plan.waiting, edits.some((edit) => step < edit.step && edit.step < limit));
    if (end) return explorer.trace(end);
    explorer.commit(plan.target);
  }
  return explorer.trace(explorer.stuck() ? 'stuck' : 'limit');
}
