/**
 * The live race and its referee: every explorer in one maze the audience can
 * change while they move. No DOM, and every state and event is plain data, so it
 * can run in a worker.
 *
 * Positions are continuous maze pixels: a pixel's centre is at (x + 0.5,
 * y + 0.5), and an explorer walks the straight line between two centres. The
 * referee checks the pixel walk of that line against the real maze before every
 * move, and again for every explorer on its way after every edit; the walk holds
 * every pixel the line enters, so no explorer is ever inside a wall.
 */
import { COLS, startPx, type Maze } from './grid';
import { WIDTH } from './pixels';
import { bestMove, type Policy, type RobotId } from './policy';
import {
  EXPLORED_LEFT, Explorer, inEditRange, tooClose, waitingEnd, WALL_CELL, World,
  type EditKind, type EndReason, type Plan, type Point,
} from './world';

export const SPEED = 20; // px a second at 1x
export const MOVE_LIMIT = 128; // moves and refused moves
const MAX_TICK = 100; // ms: a later or longer tick does not make anyone jump
const REFUSAL_REST = 10; // px of travel an explorer stands for after a refusal
const ORDER: readonly RobotId[] = ['ariadne', 'large', 'hdplanner', 'ours'];
const EPSILON = 1e-9;
const TIMEOUT = 5000; // ms of real time a decision may take before its model has failed

export type Status = 'ok' | 'stuck' | 'trapped' | 'done';
/** 'error': its model stopped working, and it takes no further part. */
export type RaceEnd = EndReason | 'error';
/** `unseen`: how much of the block no explorer had ever seen, if any. */
/** `announced`: a smashed wall every explorer still racing has been told of. */
export type EditResult = { ok: true; unseen?: 'all' | 'part'; announced?: true } | { ok: false; why: 'robot' | 'border' | 'nothing' | 'over' };

interface Spot { x: number; y: number }

type Waiting = 'trapped' | 'stopped' | 'walled in';

export type RaceEvent = { t: number; robot?: RobotId } & (
  | { type: 'decide'; x: number; y: number; target: Spot; moves: (Spot & { score: number })[] }
  | { type: 'arrive'; x: number; y: number; bounced: boolean }
  /** `notice`: it has just reacted to a changed wall. */
  | { type: 'sense' | 'stuck' | 'freed' | 'notice' }
  | { type: 'refused'; target: Spot }
  | { type: 'bounce'; x: number; y: number }
  | { type: 'trapped'; reason: Waiting }
  | { type: 'done'; reason: RaceEnd }
  | { type: 'edit'; kind: EditKind; c: number; r: number }
);

export interface RobotState {
  id: RobotId;
  x: number;
  y: number;
  heading: number; // radians from +x towards +y
  distance: number; // px
  area: number; // pixels known to be free
  share: number; // 0 to 1 of the region to be explored that it knows
  moves: number;
  refused: number; // moves refused or turned back
  status: Status;
  end: RaceEnd | null;
  /** Why it waits for an edit, while it does. */
  waiting: Waiting | null;
  /** Where the move its model chose ends, while it is on the way there. */
  target: Spot | null;
  /** Race time at which it had mapped the maze, if it has. */
  finishedAt: number | null;
  /** px walked when it first had 90% mapped. */
  at90: number | null;
  /** Times a dropped wall turned it round. */
  turnedBack: number;
  /** Its share mapped against px walked, ending at where it is now. */
  curve: [distance: number, share: number][];
  known: Uint8Array; // its own belief per cell: 0 unknown, 1 floor, 2 wall
  sensing: Uint8Array; // 1 for the cells its latest look reached
}

export interface RaceState {
  t: number; // ms
  done: boolean;
  robots: RobotState[];
  /** See `rank`. */
  ranking: RobotId[];
}

interface Segment {
  from: Point;
  to: Point;
  length: number;
  at: number; // px from `from`
  back: boolean; // on its way back to `from`
  held: boolean; // walled in on both sides
}

interface Runner {
  id: RobotId;
  explorer: Explorer;
  policy: Policy;
  /** The latest scores, one per move of the latest graph. */
  scores: Float32Array;
  mode: 'decide' | 'move' | 'rest' | 'wait' | 'done';
  segment: Segment | null;
  rest: number; // px of travel still to stand
  heading: number;
  stuck: boolean;
  trapped: boolean;
  waiting: Waiting | null;
  end: RaceEnd | null;
  /** Edits it has seen: a decision under way when one comes is made again. */
  changes: number;
  finishedAt: number | null;
  at90: number | null;
  turnedBack: number;
  curve: [number, number][];
  area: number;
  share: number;
}

function position({ explorer, segment }: Runner): Spot {
  if (!segment) return { x: explorer.pos[0] + 0.5, y: explorer.pos[1] + 0.5 };
  const { from, to, at, length } = segment;
  const f = at / length;
  return { x: from[0] + 0.5 + f * (to[0] - from[0]), y: from[1] + 0.5 + f * (to[1] - from[1]) };
}

/** The pixel it is in. */
function pixel(runner: Runner): Point {
  const { x, y } = position(runner);
  return [Math.floor(x), Math.floor(y)];
}

const centre = ([x, y]: Point): Spot => ({ x: x + 0.5, y: y + 0.5 });

/**
 * Explored first, by shortest distance; then everyone else by area explored; a
 * failed model's explorer after all of those.
 */
export function rank(robots: readonly Pick<RobotState, 'id' | 'end' | 'distance' | 'area'>[]): RobotId[] {
  const explored = (r: { end: RaceEnd | null }) => r.end === 'explored';
  const failed = (r: { end: RaceEnd | null }) => r.end === 'error';
  return [...robots]
    .sort((a, b) => Number(failed(a)) - Number(failed(b)) || Number(explored(b)) - Number(explored(a)) || (explored(a) ? a.distance - b.distance : b.area - a.area))
    .map((r) => r.id);
}

export class Race {
  speed: number;
  private readonly world: World;
  private readonly runners: Runner[];
  /**
   * The maze as far as the screen may be told of it: an edit on ground nobody has
   * seen is left out until an explorer meets it, so that nothing measured from the
   * maze shows what was there (R27).
   */
  private readonly told: World;
  /** Blocks edited where some cells were unseen, not yet met. */
  private hidden: number[][] = [];
  private readonly startRegion: Int32Array; // as the maze was drawn
  private readonly drawn: Uint8Array; // its cells, 1 for floor
  private main = 0; // the region to be explored, by its number in world.regions()
  private mainSize = 0; // its pixels
  /**
   * Told how long each decision took, its graph and its network together, and
   * whether it was used: not if the maze changed under it.
   */
  onDecision?: (id: RobotId, ms: number, used: boolean) => void;
  private t = 0;
  private closed = false;
  /** R28, for the live race only: smashed walls the screen shows are told to the explorers. */
  private readonly announce: boolean;
  private busy = false;
  private events: RaceEvent[] = [];
  private readonly timeoutMs: number;

  constructor(maze: Maze, policies: Partial<Record<RobotId, Policy>>, { speed = 1, timeoutMs = TIMEOUT, announce = false } = {}) {
    this.announce = announce;
    this.speed = speed;
    this.timeoutMs = timeoutMs;
    this.world = new World(maze);
    this.drawn = maze.cells.slice();
    this.told = new World(maze);
    const start = startPx(maze);
    const regions = this.world.regions();
    const own = regions[start[1] * WIDTH + start[0]];
    this.startRegion = regions.map((label) => (label === own ? 1 : 0));
    this.findMain();
    this.runners = ORDER.filter((id) => policies[id]).map((id) => this.enter(id, policies[id]!, start));
  }

  private enter(id: RobotId, policy: Policy, start: Point): Runner {
    const runner: Runner = {
      id, policy, scores: new Float32Array(0), mode: 'decide', segment: null, rest: 0,
      heading: Math.PI / 2, stuck: false, trapped: false, waiting: null, end: null, changes: 0, area: 0, share: 0,
      finishedAt: null, at90: null, turnedBack: 0, curve: [],
      // The explorer chooses through here, so the scores it used can be reported.
      explorer: new Explorer(id, this.world, start, {
        scores: (g) => policy.scores(g),
        choose: async (g) => {
          runner.scores = await policy.scores(g);
          return bestMove(g.neighbours, runner.scores);
        },
      }),
    };
    runner.area = runner.explorer.belief.area();
    this.measure(runner);
    return runner;
  }

  /**
   * The largest free region that holds any of what could be reached at the start.
   * Sealing an explorer in a small pocket therefore does not count as exploring.
   */
  private findMain(): void {
    const regions = this.told.regions();
    const size = new Map<number, number>();
    const wanted = new Set<number>();
    for (let i = 0; i < regions.length; i++) {
      const label = regions[i]!;
      if (!label) continue;
      size.set(label, (size.get(label) ?? 0) + 1);
      if (this.startRegion[i]) wanted.add(label);
    }
    this.main = 0;
    for (const label of wanted) {
      if (!this.main || size.get(label)! > size.get(this.main)!) this.main = label;
    }
    this.mainSize = size.get(this.main) ?? 0;
  }

  private measure(runner: Runner): void {
    // Its race is over: what it had then is what it is judged by.
    if (runner.mode === 'done') return;
    const unseen = this.told.unseenIn(this.main, runner.explorer.belief);
    runner.share = this.mainSize ? 1 - unseen / this.mainSize : 0;
    const { distance } = runner.explorer;
    if (runner.share >= 0.9) runner.at90 ??= distance;
    const last = runner.curve.at(-1);
    if (!last || last[1] !== runner.share) runner.curve.push([distance, runner.share]);
  }

  private emit(event: RaceEvent): void {
    this.events.push(event);
  }

  /** Takes into the measured maze these cells as they now are. */
  private tell(cells: number[]): void {
    let changed = false;
    for (const i of cells) changed = this.told.copyCell(this.world, i) || changed;
    if (!changed) return;
    this.findMain();
    for (const runner of this.runners) {
      this.measure(runner);
      // What is left to explore has changed, so whoever waits looks again.
      if (runner.mode === 'wait') runner.mode = 'decide';
    }
  }

  /** Hidden edits that an explorer now knows something of. */
  private meet(): void {
    const met = this.hidden.filter((cells) => cells.some((i) => this.runners.some((u) => u.explorer.belief.cells[i])));
    if (!met.length) return;
    this.hidden = this.hidden.filter((cells) => !met.includes(cells));
    this.tell(met.flat());
  }

  private sensed(runner: Runner): void {
    this.meet();
    runner.area = runner.explorer.belief.area();
    this.measure(runner);
    this.emit({ t: this.t, robot: runner.id, type: 'sense' });
  }

  /**
   * Move the race on by `dtMs` of real time (at most 100 ms of it) and return
   * what happened. Decisions take no race time, however long the models take. A
   * call made while another is still deciding does nothing.
   */
  async tick(dtMs: number): Promise<RaceEvent[]> {
    if (this.busy) return [];
    this.busy = true;
    try {
      await this.advance(Math.min(Math.max(dtMs, 0), MAX_TICK));
    } finally {
      this.busy = false;
    }
    return this.events.splice(0);
  }

  private async advance(ms: number): Promise<void> {
    const msPerPx = 1000 / (SPEED * this.speed);
    let budget = ms / msPerPx; // px of travel
    for (;;) {
      for (const runner of this.runners) if (runner.mode === 'decide') await this.decide(runner);
      // An edit made while one was deciding may have woken another.
      if (this.runners.some((r) => r.mode === 'decide')) continue;
      if (budget <= EPSILON) return;

      let step = budget;
      for (const r of this.runners) {
        if (r.mode === 'rest') step = Math.min(step, r.rest);
        const s = r.segment;
        if (r.mode === 'move' && s && !s.held) step = Math.min(step, s.back ? s.at : s.length - s.at);
      }
      this.t += step * msPerPx;
      budget -= step;
      for (const r of this.runners) this.travel(r, step);
    }
  }

  private travel(runner: Runner, step: number): void {
    if (runner.mode === 'rest') {
      runner.rest -= step;
      if (runner.rest <= EPSILON) runner.mode = 'decide';
      return;
    }
    const s = runner.segment;
    if (runner.mode !== 'move' || !s || s.held) return;
    const before = s.at;
    s.at = s.back ? Math.max(0, s.at - step) : Math.min(s.length, s.at + step);
    runner.explorer.distance += Math.abs(s.at - before);
    if (s.back ? s.at > EPSILON : s.length - s.at > EPSILON) return;

    runner.segment = null;
    let changed = false;
    if (s.back) {
      runner.explorer.refuse(s.to);
      runner.explorer.look();
    } else changed = runner.explorer.arrive(s.to);
    // What it remembered is not what it now sees.
    if (changed) this.notice(runner);
    this.emit({ t: this.t, robot: runner.id, type: 'arrive', ...centre(runner.explorer.pos), bounced: s.back });
    this.sensed(runner);
    runner.mode = 'decide';
    this.judge(runner);
  }

  /** After a move or a refusal: stuck, finished exploring or out of moves? */
  private judge(runner: Runner): void {
    const stuck = runner.explorer.stuck();
    if (stuck && !runner.stuck) this.emit({ t: this.t, robot: runner.id, type: 'stuck' });
    runner.stuck = stuck;
    if (this.explored(runner)) this.end(runner, 'explored');
    else if (runner.explorer.steps >= MOVE_LIMIT) this.end(runner, stuck ? 'stuck' : 'limit');
  }

  private explored(runner: Runner): boolean {
    return this.told.unseenIn(this.main, runner.explorer.belief) <= EXPLORED_LEFT;
  }

  private end(runner: Runner, reason: RaceEnd): void {
    if (reason === 'explored') {
      this.free(runner); // shut in, then left with nothing to find
      runner.finishedAt = this.t;
    }
    runner.mode = 'done';
    runner.end = reason;
    this.emit({ t: this.t, robot: runner.id, type: 'done', reason });
  }

  private notice(runner: Runner): void {
    this.emit({ t: this.t, robot: runner.id, type: 'notice' });
  }

  private async decide(runner: Runner): Promise<void> {
    if (this.explored(runner)) return this.end(runner, 'explored');
    const { explorer, id } = runner;
    const changes = runner.changes;
    const from = performance.now();
    const plan = await this.plan(runner);
    // Only where its network had a move to choose: a wait costs it nothing.
    if (plan && !plan.waiting) this.onDecision?.(id, performance.now() - from, changes === runner.changes);
    if (!plan) return this.end(runner, 'error');
    // It saw the maze change meanwhile: decide again with what it now knows.
    if (changes !== runner.changes) return;

    if (plan.waiting) {
      const end = waitingEnd(plan.waiting, !this.closed);
      if (end) return this.end(runner, end);
      runner.mode = 'wait';
      if (!runner.trapped) this.emit({ t: this.t, robot: id, type: 'trapped', reason: plan.waiting });
      runner.trapped = true;
      runner.waiting = plan.waiting;
      return;
    }
    this.free(runner);

    const { graph } = plan;
    const target = plan.target!;
    const [x, y] = explorer.pos;
    runner.heading = Math.atan2(target[1] - y, target[0] - x);
    this.emit({
      t: this.t, robot: id, type: 'decide', ...centre(explorer.pos), target: centre(target),
      moves: graph.neighbours.map((node, i) => ({
        ...centre([graph.nodes[2 * node]!, graph.nodes[2 * node + 1]!]), score: runner.scores[i]!,
      })),
    });
    if (!this.world.segmentClear(explorer.pos, target)) {
      // A wall that was not in the maze as drawn has been dropped there since.
      const met = explorer.refuse(target);
      if (this.drawn[met]) this.notice(runner);
      this.meet();
      this.emit({ t: this.t, robot: id, type: 'refused', target: centre(target) });
      runner.mode = 'rest';
      runner.rest = REFUSAL_REST;
      this.judge(runner);
      return;
    }
    runner.mode = 'move';
    runner.segment = {
      from: explorer.pos, to: target, length: Math.hypot(target[0] - x, target[1] - y),
      at: 0, back: false, held: false,
    };
  }

  /**
   * The explorer's next decision, or null if its model has stopped working: it
   * failed twice running, or did not answer in time. One that is silent is not
   * asked again, as the first call still holds its buffers.
   */
  private async plan({ id, explorer }: Runner): Promise<Plan | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const silent = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), this.timeoutMs)));
      try {
        return await Promise.race([explorer.plan(), silent]);
      } catch (error) {
        console.error(`${id} could not decide`, error);
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  private free(runner: Runner): void {
    if (runner.trapped) this.emit({ t: this.t, robot: runner.id, type: 'freed' });
    runner.trapped = false;
    runner.waiting = null;
  }

  /**
   * Drop or smash the 2 x 2 cells with top-left cell (c, r). Only an explorer that
   * can see the difference from where it is reacts: to the rest, and so to the
   * screen, an edit where nobody has looked is the same whether or not it changed
   * anything. A smashed wall that was on screen is also told to all of them, if
   * the race announces: a dropped one they must find.
   */
  edit(kind: EditKind, c: number, r: number): EditResult {
    if (this.closed) return { ok: false, why: 'over' };
    if (!inEditRange(c, r)) return { ok: false, why: 'border' };
    if (kind === 'drop' && this.runners.some((runner) => tooClose(pixel(runner), c, r))) {
      return { ok: false, why: 'robot' };
    }
    const cells = [0, 1, COLS, COLS + 1].map((d) => r * COLS + c + d);
    const unseen = cells.filter((i) => this.runners.every((u) => u.explorer.belief.cells[i] === 0));
    const racing = this.runners.filter((runner) => runner.mode !== 'done');
    const noticed = new Set<Runner>();
    const before = racing.map((runner) => runner.explorer.sight(this.world, pixel(runner)));
    // Walls on screen that this smash opens: cells someone has seen, and takes for wall or is.
    const opened = !this.announce || kind !== 'smash' || !racing.length ? [] : cells.filter((i) =>
      !unseen.includes(i) && (this.world.isWallCell(i) || this.runners.some((u) => u.explorer.belief.cells[i] === WALL_CELL)));
    // Saying that nothing changed would tell what lies where nobody has looked.
    if (!this.world.edit(kind, c, r) && !unseen.length) return { ok: false, why: 'nothing' };
    this.emit({ t: this.t, type: 'edit', kind, c, r });
    if (unseen.length) this.hidden.push(unseen);
    this.tell(cells.filter((i) => !unseen.includes(i)));
    racing.forEach((runner, n) => {
      const saw = before[n]!;
      const sees = runner.explorer.sight(this.world, pixel(runner)).some((v, i) => v !== saw[i]);
      if (sees) {
        runner.changes++;
        runner.explorer.look(pixel(runner));
        this.sensed(runner);
        if (runner.mode === 'wait') runner.mode = 'decide';
      }
      // Seen or not, nobody walks into a wall.
      const turned = runner.mode === 'move' && this.referee(runner);
      if (sees || turned) {
        this.notice(runner);
        noticed.add(runner);
      }
    });
    for (const runner of opened.length ? racing : []) {
      const { belief } = runner.explorer;
      // What it is told is the newest thing it knows, as if just seen.
      belief.lit.fill(0);
      for (const i of opened) {
        belief.open(i);
        belief.lit[i] = 1;
      }
      runner.changes++;
      this.sensed(runner);
      if (runner.mode === 'wait') runner.mode = 'decide';
      // Not again for one that saw it for itself.
      if (!noticed.has(runner)) this.notice(runner);
    }
    return { ok: true, ...(opened.length && { announced: true as const }), ...(unseen.length && { unseen: unseen.length === cells.length ? ('all' as const) : ('part' as const) }) };
  }

  /** What happened since the last tick, for an edit made while none is running. */
  drain(): RaceEvent[] {
    return this.busy ? [] : this.events.splice(0);
  }

  /**
   * After an edit, for an explorer between two points: go on if the rest of the
   * way is clear, else turn round, and if both ways are blocked stand still.
   * True if that made it do something else, setting off again included.
   */
  private referee(runner: Runner): boolean {
    const s = runner.segment!;
    const [x, y] = pixel(runner);
    const here = Math.abs(x - s.from[0]) + Math.abs(y - s.from[1]); // its place in the walk
    const end = Math.abs(s.to[0] - s.from[0]) + Math.abs(s.to[1] - s.from[1]);
    const clear = (back: boolean) =>
      this.world.segmentClear(s.from, s.to, back ? 0 : here, back ? here : end);

    if (clear(s.back)) {
      const released = s.held;
      s.held = false;
      this.free(runner);
      return released;
    } else if (clear(!s.back)) {
      s.back = !s.back;
      s.held = false;
      runner.heading += Math.PI;
      this.free(runner);
      runner.turnedBack++;
      this.emit({ t: this.t, robot: runner.id, type: 'bounce', ...position(runner) });
    } else {
      const caught = !s.held;
      s.held = true;
      if (!runner.trapped) this.emit({ t: this.t, robot: runner.id, type: 'trapped', reason: 'walled in' });
      runner.trapped = true;
      runner.waiting = 'walled in';
      return caught;
    }
    return true;
  }

  /** No more edits: whoever is waiting for one, now or later, ends. */
  finish(): void {
    this.closed = true;
    for (const runner of this.runners) {
      if (runner.mode === 'wait') runner.mode = 'decide';
      if (runner.mode === 'move' && runner.segment!.held) this.end(runner, 'trapped');
    }
  }

  snapshot(): RaceState {
    const robots = this.runners.map((runner): RobotState => {
      const { id, explorer, heading, area, end, waiting, segment, mode, finishedAt, at90, turnedBack, share } = runner;
      const target = mode === 'move' && segment && !segment.back && !segment.held ? centre(segment.to) : null;
      const status: Status = runner.mode === 'done' ? 'done'
        : runner.trapped ? 'trapped' : runner.stuck ? 'stuck' : 'ok';
      return {
        id, ...position(runner), heading: Math.atan2(Math.sin(heading), Math.cos(heading)),
        distance: explorer.distance, area, share, moves: explorer.steps - explorer.refused,
        refused: explorer.refused, status, end, waiting, target, finishedAt, at90, turnedBack,
        curve: [...runner.curve, [explorer.distance, share] as [number, number]],
        known: explorer.belief.cells.slice(), sensing: explorer.belief.lit.slice(),
      };
    });
    return { t: this.t, done: robots.every((r) => r.status === 'done'), robots, ranking: rank(robots) };
  }
}
