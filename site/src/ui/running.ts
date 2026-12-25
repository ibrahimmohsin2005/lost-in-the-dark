/** One race on screen, from the explorers setting out to the result. */
import { CELL, COLS, encode, ROWS, type Maze } from '../engine/grid';
import type { RobotId } from '../engine/policy';
import type { EditKind } from '../engine/world';
import { createDungeon } from '../scene/dungeon';
import { ROBOT_NAMES } from '../scene/robots';
import type { Frame, FromWorker, Timings } from '../worker/protocol';
import { el } from './dom';
import { createFollower, type Point } from './follow';
import { createPicker } from './picker';
import { RACERS } from './racers';
import { createHud } from './raceHud';
import { createStuckWatch, refused } from './sabotage';
import type { RaceContext, Screen } from './screen';
import { createCountdown, editWords, GOAL } from './words';

const INTRO_S = 0.9; // the explorers are seen standing before they set out
const GOAL_S = 4; // long enough to read what wins; nothing waits for it
const RESULT_S = 1.2; // the finish is seen before the result covers it
const SILENT_MS = 8000; // no word from the worker for this long: it has stopped

let races = 0;
/** The speed last chosen stays for the next race. */
let speed = 1;

export interface Controls {
  again(): void;
}

export function createRunning(maze: Maze, context: RaceContext, { again }: Controls): Screen {
  const { stage, assets, cast, host, engine } = context;
  const number = ++races;
  const ids = engine.ready();
  // The name tags belong over the canvas, which does not fill the page here.
  const view = el('div', { class: 'race-view' });
  host.append(view);
  const dungeon = createDungeon({ stage, assets, cast, host: view, ids });
  /** The maze as it stands, for the tests: nothing drawn is read from it. */
  const truth = maze.cells.slice();

  let frame: (Frame & { timings: Timings }) | null = null;
  let tool: EditKind | null = null;
  let paused = false; // by the audience
  let away = document.hidden; // the tab is hidden
  let blind = false; // the 3D view is lost
  let over = false;
  let intro = INTRO_S;
  let goal = GOAL_S;
  let countdownWords = '';
  let changes = 0; // edits to the maze in this race
  let outro = RESULT_S;
  let heard = performance.now();
  let edits = 0;
  let noteLeft = 0;
  const countdown = createCountdown();
  const followers = new Map<RobotId, ReturnType<typeof createFollower>>();
  const watches = ids.map(createStuckWatch);
  const started = () => !!frame && intro <= 0;

  const halted = () => paused || away || blind;
  const sync = () => {
    hud.paused(paused);
    if (started() && !over) engine.post({ type: halted() ? 'pause' : 'resume' });
    heard = performance.now();
  };
  const note = (words: string) => {
    hud.note(words);
    noteLeft = 3;
  };

  const clearHeadings = () => ids.forEach((_, i) => dungeon.headings.aim(i, null));
  /** World units of a spot in maze pixels. */
  const world = ({ x, y }: Point) => ({ x: x / CELL - COLS / 2, z: y / CELL - ROWS / 2 });

  const finishNow = () => {
    clearHeadings();
    over = true;
    outro = 0;
    engine.post({ type: 'pause' });
  };

  const hud = createHud(context.name, {
    maps: context.maps,
    again,
    edit: context.back,
    speed(x) {
      speed = x;
      hud.speed(x);
      engine.post({ type: 'speed', x });
    },
    pause() {
      if (over) return;
      paused = !paused;
      sync();
    },
    end() {
      if (over || !frame) return;
      finishNow();
      showResult();
    },
    tool(kind) {
      tool = kind;
      if (!kind) picker.hide();
      noteLeft = 0;
    },
  });
  host.append(...hud.elements);
  hud.speed(speed);
  for (const id of RACERS) if (!ids.includes(id)) hud.missing(id);
  hud.say(GOAL);

  const picker = createPicker(
    stage,
    () => (over ? null : tool),
    (kind, c, r) => engine.post({ type: 'edit', id: ++edits, kind, c, r }),
    (kind, c, r) => !!frame && refused(kind, c, r, frame.robots),
  );

  const showResult = () => {
    const byId = new Map(frame!.robots.map((r) => [r.id, r]));
    picker.hide();
    engine.retry();
    hud.result(frame!.ranking.map((id) => byId.get(id)!), frame!.timings, changes);
  };

  /** The race is lost: this card stays, and no result follows it. */
  const fail = (words: string) => {
    clearHeadings();
    over = true;
    outro = 0;
    engine.spoil();
    hud.broken(words);
  };

  const take = (next: Frame & { timings: Timings }) => {
    const first = !frame;
    frame = next;
    // The walls changed by hand first: what was seen after it is newer.
    for (const event of next.events) {
      if (event.type !== 'edit') continue;
      dungeon.effects[event.kind](event.c, event.r);
      for (let dr = 0; dr < 2; dr++)
        for (let dc = 0; dc < 2; dc++) {
          truth[(event.r + dr) * COLS + event.c + dc] = event.kind === 'drop' ? 0 : 1;
        }
      countdown.restart();
      changes++;
    }
    for (const { id, known, sensing } of next.maps) {
      const slot = ids.indexOf(id) as 0 | 1 | 2 | 3;
      dungeon.fog.setKnown(slot, known, sensing);
      if (!first) dungeon.robots[slot]!.sweep();
    }
    for (const runner of next.robots) {
      const view = dungeon.robots[ids.indexOf(runner.id)]!;
      const passed: Point[] = next.events.flatMap((e) => (e.robot === runner.id && (e.type === 'arrive' || e.type === 'bounce') ? [e] : []));
      const follower = followers.get(runner.id);
      if (follower) follower.push([...passed, runner]);
      else {
        followers.set(runner.id, createFollower(runner));
        view.setPose(runner.x, runner.y, runner.heading);
      }
      // Seeing nowhere new to go is not being trapped: no red flame and no tag for that.
      const lost = runner.end === 'trapped' || (runner.status === 'trapped' && runner.waiting !== 'stopped');
      const stuck = runner.end === 'stuck' || runner.status === 'stuck';
      // Its network's own choice; nothing once the race is called.
      const slot = ids.indexOf(runner.id);
      dungeon.headings.aim(slot, runner.target && !next.done ? world(runner.target) : null);
      // Each place it comes to is a turn of the trail; a try it was refused is a pass too.
      let passes = 0;
      for (const e of next.events) {
        if (e.robot !== runner.id) continue;
        if (e.type === 'arrive') dungeon.effects.walked(slot, world(e));
        if (e.type === 'arrive' || e.type === 'refused') passes++;
        if (e.type === 'notice') view.notice();
      }
      if (first) dungeon.effects.walked(slot, world(runner));
      dungeon.effects.stuckTrail(slot, watches[slot]!.heat(stuck, passes));
      view.setState(lost ? 'trapped' : stuck ? 'stuck' : runner.status === 'done' ? 'done' : 'ok');
      hud.runner(runner);
      if (runner.end === 'error') engine.spoil();
    }
    hud.time(next.t);
    hud.rate(next.rate, speed);
    if (first) {
      dungeon.settle();
      void dungeon.walls.rise();
    }
    const failed = next.events.find((e) => e.type === 'done' && e.reason === 'error');
    if (failed?.robot) note(`${ROBOT_NAMES[failed.robot]} stopped working. The others carry on.`);

    const left = countdown.left(next.t, next.robots);
    if (next.done) over = true;
    countdownWords = over || left === null ? '' : `No explorer can go on. Smash a wall near one: the race ends in ${Math.ceil(left / 1000)}.`;
    announce();
    if (countdownWords && left === 0) engine.post({ type: 'finish' });
  };

  const announce = () => hud.say(countdownWords || (!over && goal > 0 ? GOAL : ''));

  const hear = (message: FromWorker) => {
    if (message.type === 'frame' && message.race === number) {
      if (over) return;
      take(message);
      // Only once the screen has taken it: a screen that cannot is as good as silence.
      heard = performance.now();
      if (import.meta.env.DEV) Object.assign(debug, { frame: message, timings: message.timings });
    } else if (message.type === 'editResult' && message.race === number) {
      note(editWords(message.kind, message.result));
    } else if (message.type === 'alive' && message.race === number) {
      heard = performance.now();
    } else if (message.type === 'error' && message.race === number) {
      fail('The race stopped unexpectedly');
    }
  };
  engine.listen((message) => {
    try {
      hear(message);
    } catch (error) {
      console.error(error);
      fail('The race stopped unexpectedly');
    }
  });

  const hidden = () => {
    away = document.hidden;
    sync();
  };
  const lostView = () => {
    blind = true;
    sync();
  };
  const restored = () => {
    blind = false;
    sync();
  };
  const key = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === ' ') {
      if (!(event.target instanceof HTMLButtonElement) && !over) {
        event.preventDefault();
        paused = !paused;
        sync();
      }
    } else if (event.key === 'd') hud.pick('drop');
    else if (event.key === 's') hud.pick('smash');
    else if (event.key === 'Escape') hud.pick(null);
  };
  const canvas = stage.renderer.domElement;
  document.addEventListener('visibilitychange', hidden);
  canvas.addEventListener('webglcontextlost', lostView);
  canvas.addEventListener('webglcontextrestored', restored);
  addEventListener('keydown', key);

  const debug: Record<string, unknown> = {
    truth,
    known: dungeon.fog.known,
    drawn: () => dungeon.robots.map((r) => ({ id: r.id, x: r.object.position.x, z: r.object.position.z })),
    screenOf: picker.screenOf,
    marker: picker.marker,
    effects: () => ({ ...dungeon.effects.stats(), trails: dungeon.effects.trails() }),
    alerts: () => dungeon.robots.map((r) => ({ id: r.id, alert: r.alert })),
    headings: () => dungeon.headings.marks(),
    breakModel: (robot: RobotId) => engine.post({ type: 'break', robot }),
    /** The worker says no more about this race. */
    mute: () => engine.post({ type: 'stop' }),
    longest: dungeon.longest,
    resetTimes: () => dungeon.resetTimes(),
    /** Draws every figure this many px off its place, to show the tests can tell. */
    offset: { x: 0, y: 0 },
  };
  const { offset } = debug as { offset: { x: number; y: number } };
  if (import.meta.env.DEV) Object.assign(window, { raceDebug: debug });

  engine.post({ type: 'start', race: number, code: encode(maze), speed, ids });

  return {
    update(dt) {
      for (const [i, id] of ids.entries()) {
        const follower = followers.get(id);
        if (!follower) continue;
        const at = follower.step(dt);
        const runner = frame!.robots.find((r) => r.id === id)!;
        dungeon.robots[i]!.setPose(at.x + offset.x, at.y + offset.y, runner.heading);
      }
      picker.update();
      dungeon.update(dt);
      // Where the figures now stand, for the tests that watch every frame.
      if (import.meta.env.DEV) (debug.sample as (() => void) | undefined)?.();
      if (noteLeft > 0 && (noteLeft -= dt) <= 0) hud.note(tool ? `Click a spot in the maze to ${tool} a wall.` : '');
      if (frame && intro > 0 && (intro -= dt) <= 0) sync();
      if (frame && !halted() && goal > 0 && (goal -= dt) <= 0) announce();
      if (over && frame && outro > 0 && (outro -= dt) <= 0) showResult();
      if (!over && !halted() && performance.now() - heard > SILENT_MS) {
        fail('The race stopped responding');
      }
    },
    setTier: (tier) => dungeon.setTier(tier),
    dispose() {
      engine.post({ type: 'stop' });
      engine.listen(undefined);
      document.removeEventListener('visibilitychange', hidden);
      canvas.removeEventListener('webglcontextlost', lostView);
      canvas.removeEventListener('webglcontextrestored', restored);
      removeEventListener('keydown', key);
      picker.dispose();
      hud.elements.forEach((e) => e.remove());
      dungeon.dispose();
      view.remove();
    },
  };
}
