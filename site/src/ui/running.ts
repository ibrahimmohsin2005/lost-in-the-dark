/** One race on screen, from the explorers setting out to the result. */
import { Vector3 } from 'three';
import { CELL, COLS, encode, ROWS, type Maze } from '../engine/grid';
import type { RobotId } from '../engine/policy';
import type { RaceEvent } from '../engine/race';
import type { EditKind } from '../engine/world';
import { createCamera } from '../scene/camera';
import { chances, createCandidates, nearest, percentOf } from '../scene/candidates';
import { discovered, holding } from '../scene/director';
import { createDungeon } from '../scene/dungeon';
import { ROBOT_COLOURS, ROBOT_NAMES } from '../scene/robots';
import type { FromWorker } from '../worker/protocol';
import { el } from './dom';
import { createFollower, type Point } from './follow';
import { createPicker } from './picker';
import { RACERS } from './racers';
import { createHud } from './raceHud';
import { createPaths, createPlayback, createRecorder, type Reported } from './recorder';
import { createReveal, type Reveal } from './reveal';
import { createStuckWatch, refused } from './sabotage';
import type { RaceContext, Screen } from './screen';
import { createViews, keyAction } from './views';
import { createCountdown, editWords, GOAL } from './words';

const INTRO_S = 0.9; // the explorers are seen standing before they set out
const GOAL_S = 4; // long enough to read what wins; nothing waits for it
const RESULT_S = 1.2; // the finish is seen before the result covers it
const SILENT_MS = 8000; // no word from the worker for this long: it has stopped

let races = 0;
/** The speed last chosen stays for the next race. */
let speed = 1;

/** A finished race, enough to show it again. */
export interface Recording {
  ids: RobotId[];
  frames: readonly Reported[];
  /** As it stood at the end, with every figure. */
  final: Reported;
  changes: number;
}

export interface Controls {
  again(): void;
  replay(recording: Recording): void;
}

/** With `recording`, a replay of it: nothing is asked of the worker. */
export function createRunning(maze: Maze, context: RaceContext, { again, replay }: Controls, recording?: Recording): Screen {
  const { stage, assets, cast, host, engine } = context;
  const number = ++races;
  const ids = recording?.ids ?? engine.ready();
  const post: typeof engine.post = (message) => void (recording || engine.post(message));
  const recorder = createRecorder();
  const paths = createPaths();
  const playback = recording && createPlayback(recording.frames);
  // The name tags belong over the canvas, which does not fill the page here.
  const view = el('div', { class: 'race-view' });
  host.append(view);
  const dungeon = createDungeon({ stage, assets, cast, host: view, ids });
  /** The maze as it stands, for the tests: nothing drawn is read from it. */
  const truth = maze.cells.slice();

  let frame: Reported | null = null;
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

  const camera = createCamera(stage);
  const candidates = createCandidates();
  stage.scene.add(candidates.object);
  /** Each explorer's latest decision, as its network made it. */
  const decided = new Map<RobotId, Extract<RaceEvent, { type: 'decide' }>>();
  const gain = new Map<RobotId, number>(ids.map((id) => [id, 0]));
  const areas = new Map<RobotId, number>();
  const troubled = new Set<RobotId>();
  /** For holding the camera still while the audience aims. */
  let now = 0;
  let pickedAt = -Infinity;
  let usedAt = -Infinity;
  let pointer: { x: number; y: number } | null = null;
  let reveal: Reveal | null = null;
  let pace = 1; // of a replay

  const halted = () => paused || away || blind;
  const sync = () => {
    hud.paused(paused);
    if (started() && !over) post({ type: halted() ? 'pause' : 'resume' });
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
    post({ type: 'pause' });
  };

  /** The end, shown off: after it, the result. */
  const startReveal = () => {
    if (reveal || !frame) return;
    over = true;
    outro = 0;
    tool = null;
    dungeon.fog.bare(null);
    hud.lock();
    picker.hide();
    views.lock();
    clearHeadings();
    candidates.clear();
    solo(null);
    ids.forEach((_, i) => dungeon.effects.stuckTrail(i, 0));
    const byId = new Map(frame.robots.map((r) => [r.id, r]));
    reveal = createReveal({
      stage,
      dungeon,
      camera,
      truth,
      start: maze.start,
      ways: ids.map((id) => ({ id, points: [...paths.of(id), byId.get(id)!] })),
      host,
      done: showResult,
    });
  };

  let viewed: number | null = null;
  const solo = (slot: number | null) => {
    if (slot === viewed) return;
    viewed = slot;
    dungeon.solo(slot);
  };
  const look = (mode: 'director' | 'free' | 'robot', slot = 0) => {
    if (reveal) return;
    if (mode === 'director') camera.follow(!!tool && !over);
    else if (mode === 'free') camera.free();
    else camera.robot(slot);
    solo(mode === 'robot' ? slot : null);
    views.show(mode, slot);
    candidates.clear();
  };
  const views = createViews(ids, {
    director: () => look('director'),
    free: () => look('free'),
    explorer: (slot) => look('robot', slot),
    restart: again,
  });
  // A drag from the explorer view shows the whole team's world again.
  camera.onFree(() => {
    solo(null);
    views.show('free', 0);
    candidates.clear();
  });

  const hud = createHud(context.name, {
    maps: context.maps,
    findings: context.findings,
    again,
    edit: context.back,
    replay: () => replay(kept!),
    speed(x) {
      if (recording) pace = x;
      else speed = x;
      hud.speed(x);
      post({ type: 'speed', x });
    },
    pause() {
      if (over) return;
      paused = !paused;
      sync();
    },
    end() {
      if (reveal || !frame || (over && !recording)) return;
      finishNow();
      startReveal();
      // Back from a replay, there is nothing to watch again.
      if (recording) reveal!.skip();
    },
    tool(kind) {
      const first = !tool;
      tool = kind;
      // Every wall is shown to whoever is about to change one; the explorers learn nothing by it.
      dungeon.fog.bare(kind && !reveal ? truth : null);
      camera.armed(!!kind);
      if (kind) {
        pickedAt = now;
        camera.widen(first);
      }
      if (!kind) picker.hide();
      noteLeft = 0;
    },
  }, !!recording);
  host.append(...hud.elements, ...views.elements);
  hud.speed(recording ? pace : speed);
  views.show('director', 0);
  for (const id of RACERS) if (!ids.includes(id)) hud.missing(id);
  hud.say(GOAL);

  const picker = createPicker(
    stage,
    () => (over ? null : tool),
    (kind, c, r) => {
      usedAt = now;
      post({ type: 'edit', id: ++edits, kind, c, r });
    },
    (kind, c, r) => !!frame && refused(kind, c, r, frame.robots),
  );

  let kept: Recording | undefined = recording;
  /** A failed race has its own card: no result goes over it. */
  let broken = false;
  const showResult = () => {
    if (broken) return;
    kept ??= { ids, frames: recorder.frames, final: frame!, changes };
    const byId = new Map(kept.final.robots.map((r) => [r.id, r]));
    picker.hide();
    engine.retry();
    hud.result(kept.final.ranking.map((id) => byId.get(id)!), kept.final.timings, kept.changes);
  };

  /** The race is lost: this card stays, and no result follows it. */
  const fail = (words: string) => {
    broken = true;
    // A reveal under way is over at once.
    reveal?.skip();
    clearHeadings();
    over = true;
    outro = 0;
    engine.spoil();
    views.lock();
    hud.broken(words);
  };

  const take = (next: Reported) => {
    const first = !frame;
    frame = next;
    if (!recording) recorder.add(next);
    paths.add(next);
    // The walls changed by hand first: what was seen after it is newer.
    for (const event of next.events) {
      if (event.type === 'decide') decided.set(event.robot!, event);
      if (event.type !== 'edit') continue;
      const cells = [0, 1, COLS, COLS + 1].map((d) => event.r * COLS + event.c + d);
      // The camera turns to it only where the ground has been discovered.
      if (discovered(dungeon.fog.known, event.c, event.r)) {
        camera.director.note({ type: 'edit', x: event.c + 1 - COLS / 2, z: event.r + 1 - ROWS / 2 });
      }
      // In the explorer view a wall moves only if that explorer sees it change, or the whole maze is shown.
      const mine = viewed === null ? undefined : next.maps.find((m) => m.id === ids[viewed!]);
      const value = event.kind === 'drop' ? 2 : 1;
      if (viewed === null || tool || cells.some((i) => mine?.sensing[i] && mine.known[i] === value)) dungeon.effects[event.kind](event.c, event.r);
      else for (const i of cells) dungeon.fog.observe(i % COLS, Math.floor(i / COLS), event.kind === 'drop');
      for (const i of cells) truth[i] = event.kind === 'drop' ? 0 : 1;
      if (tool) dungeon.fog.bare(truth);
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
      if ((lost || stuck) && !troubled.has(runner.id)) camera.director.note({ type: 'stuck', id: runner.id });
      if (lost || stuck) troubled.add(runner.id);
      else troubled.delete(runner.id);
      const grown = runner.area - (areas.get(runner.id) ?? runner.area);
      gain.set(runner.id, gain.get(runner.id)! + Math.max(0, grown));
      areas.set(runner.id, runner.area);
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
      if (runner.end === 'error' && !recording) engine.spoil();
    }
    hud.time(next.t);
    // What the computer managed was said at the time, not of a replay.
    if (!recording) hud.rate(next.rate, speed);
    if (first) {
      dungeon.settle();
      void dungeon.walls.rise();
      camera.snap();
    }
    const failed = next.events.find((e) => e.type === 'done' && e.reason === 'error');
    if (failed?.robot) note(`${ROBOT_NAMES[failed.robot]} stopped working. The others carry on.`);

    const left = countdown.left(next.t, next.robots);
    if (next.done) over = true;
    countdownWords = over || recording || left === null ? '' : `No explorer can go on. Smash a wall near one: the race ends in ${Math.ceil(left / 1000)}.`;
    announce();
    if (countdownWords && left === 0) post({ type: 'finish' });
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
  const safely = (work: () => void) => {
    try {
      work();
    } catch (error) {
      console.error(error);
      fail('The race stopped unexpectedly');
    }
  };
  /** A recorded frame, taken as the worker's own would be. */
  const show = (next: Reported) =>
    safely(() => {
      take(next);
      if (import.meta.env.DEV) Object.assign(debug, { frame: next, timings: next.timings });
    });
  if (!recording) engine.listen((message) => safely(() => hear(message)));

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
    if (reveal && !reveal.finished) {
      // Any key ends the show; one on a button also presses it.
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (!(event.target instanceof HTMLButtonElement)) event.preventDefault();
        if (!event.repeat) reveal.ask();
      }
      return;
    }
    const action = keyAction(event, ids);
    if (!action) return;
    if (action.type === 'explorer') look('robot', action.slot);
    else if (action.type === 'director' || action.type === 'free') look(action.type);
    else if (action.type === 'restart') again();
    else if (action.type === 'cancel') hud.pick(null);
    else if (action.type === 'pause') {
      if (!over) {
        event.preventDefault();
        paused = !paused;
        sync();
      }
    } else hud.pick(action.type);
  };
  const skip = (event: PointerEvent) => {
    // A button does its own work.
    if (reveal && !reveal.finished && !(event.target as Element).closest('button')) reveal.ask();
  };
  const pointed = (event: PointerEvent) => void (pointer = { x: event.clientX, y: event.clientY });
  const gone = () => void (pointer = null);
  const canvas = stage.renderer.domElement;
  document.addEventListener('visibilitychange', hidden);
  canvas.addEventListener('webglcontextlost', lostView);
  canvas.addEventListener('webglcontextrestored', restored);
  addEventListener('keydown', key);
  addEventListener('pointerdown', skip);
  canvas.addEventListener('pointermove', pointed);
  canvas.addEventListener('pointerdown', pointed);
  canvas.addEventListener('pointerleave', gone);

  const debug: Record<string, unknown> = {
    truth,
    known: dungeon.fog.known,
    /** Whether an explorer has seen it, whatever is shown. */
    found: (i: number) => !!frame?.maps.some((m) => m.known[i] !== 0),
    drawn: () => dungeon.robots.map((r) => ({ id: r.id, x: r.object.position.x, z: r.object.position.z })),
    screenOf: picker.screenOf,
    marker: picker.marker,
    effects: () => ({ ...dungeon.effects.stats(), trails: dungeon.effects.trails() }),
    alerts: () => dungeon.robots.map((r) => ({ id: r.id, alert: r.alert })),
    headings: () => dungeon.headings.marks(),
    breakModel: (robot: RobotId) => post({ type: 'break', robot }),
    /** The worker says no more about this race. */
    mute: () => post({ type: 'stop' }),
    view: () => ({ mode: camera.mode, slot: camera.slot, shot: camera.director.shot, position: stage.camera.position.toArray() }),
    /** Wall changes sent to the worker so far. */
    edits: () => edits,
    visible: () => dungeon.robots.filter((r) => r.object.visible).map((r) => r.id),
    revealed: () => !!reveal?.finished,
    /** The candidate lines on screen: their probabilities and where each ends on the page. */
    moves: () => lines.map(({ p, to }) => ({ p, ...to })),
    longest: dungeon.longest,
    resetTimes: () => dungeon.resetTimes(),
    /** Draws every figure this many px off its place, to show the tests can tell. */
    offset: { x: 0, y: 0 },
  };
  const { offset } = debug as { offset: { x: number; y: number } };
  if (import.meta.env.DEV) Object.assign(window, { raceDebug: debug });

  post({ type: 'start', race: number, code: encode(maze), speed, ids });
  if (playback) for (const next of playback.step(0)) show(next);

  /** The candidate lines now shown, with where they run on the page. */
  let lines: { p: number; from: Point; to: Point }[] = [];
  const onPage = (x: number, z: number): Point => {
    const box = canvas.getBoundingClientRect();
    const at = new Vector3(x, 0.14, z).project(stage.camera);
    return { x: box.left + ((at.x + 1) / 2) * box.width, y: box.top + ((1 - at.y) / 2) * box.height };
  };
  /** The explorer view's lines, and the figure for the one pointed at. */
  const choices = () => {
    lines = [];
    views.tip.hidden = true;
    const id = viewed === null ? undefined : ids[viewed];
    const runner = id && frame?.robots.find((r) => r.id === id);
    const decision = id && decided.get(id);
    // Only while it is on the way the decision chose.
    if (!runner || !decision || !runner.target || runner.target.x !== decision.target.x || runner.target.y !== decision.target.y) {
      return candidates.clear();
    }
    const from = world(decision);
    const moves = chances(decision.moves).map((m) => ({ ...world(m), p: m.p, chosen: m.x === decision.target.x && m.y === decision.target.y }));
    candidates.set(ROBOT_COLOURS[id], from, moves);
    lines = moves.map((m) => ({ p: m.p, from: onPage(from.x, from.z), to: onPage(m.x, m.z) }));
    const at = pointer ? nearest(lines, pointer) : -1;
    if (at < 0) return;
    views.tip.hidden = false;
    views.tip.textContent = `${percentOf(moves[at]!.p)}${moves[at]!.chosen ? ', chosen' : ''}`;
    views.tip.style.translate = `${lines[at]!.to.x}px ${lines[at]!.to.y}px`;
  };

  return {
    update(dt) {
      now += dt;
      if (playback && started() && !halted() && !over) {
        for (const next of playback.step(Math.min(dt, 0.1) * 1000 * pace)) show(next);
        // A race that was called off has no last word of its own.
        if (playback.done && !over) finishNow();
        if (playback.done) outro = Math.max(outro, 0.01);
      }
      for (const [i, id] of ids.entries()) {
        const follower = followers.get(id);
        if (!follower) continue;
        const at = follower.step(dt);
        const runner = frame!.robots.find((r) => r.id === id)!;
        dungeon.robots[i]!.setPose(at.x + offset.x, at.y + offset.y, runner.heading);
      }
      reveal?.update(Math.min(dt, 0.1));
      dungeon.update(dt);
      for (const [id, n] of gain) gain.set(id, n * Math.exp(-dt / 4));
      camera.update(Math.min(dt, 0.1), {
        known: dungeon.walls.built,
        stands: dungeon.robots.map((r) => r.object.position),
        explorers: ids.map((id) => ({ id, gain: gain.get(id)!, done: frame?.robots.find((r) => r.id === id)?.status === 'done' })),
        busy: !over && holding({ now, tool: !!tool, over: !!pointer, pickedAt, usedAt }),
        tool: !over && !!tool,
      });
      choices();
      picker.update(); // after the camera: the marker is under the pointer as drawn
      // Where the figures now stand, for the tests that watch every frame.
      if (import.meta.env.DEV) (debug.sample as (() => void) | undefined)?.();
      if (noteLeft > 0 && (noteLeft -= dt) <= 0) hud.note(tool ? `Click a spot in the maze to ${tool} a wall.` : '');
      if (frame && intro > 0 && (intro -= dt) <= 0) sync();
      if (frame && !halted() && goal > 0 && (goal -= dt) <= 0) announce();
      if (over && frame && outro > 0 && (outro -= dt) <= 0) {
        startReveal();
        if (recording) reveal?.skip();
      }
      if (!recording && !over && !halted() && performance.now() - heard > SILENT_MS) {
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
      removeEventListener('pointerdown', skip);
      canvas.removeEventListener('pointermove', pointed);
      canvas.removeEventListener('pointerdown', pointed);
      canvas.removeEventListener('pointerleave', gone);
      reveal?.dispose();
      candidates.dispose();
      camera.dispose();
      views.elements.forEach((e) => e.remove());
      picker.dispose();
      hud.elements.forEach((e) => e.remove());
      dungeon.dispose();
      view.remove();
    },
  };
}
