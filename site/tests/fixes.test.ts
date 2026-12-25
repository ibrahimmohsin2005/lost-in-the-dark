/** The review of the cameras and the reveal: what the audience asks for is done, and nothing else. */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankKnown, FLOOR, UNKNOWN, WALL } from '../src/dungeon/known';
import { COLS, ROWS } from '../src/engine/grid';
import { createCamera, mazePoints, topPose, type Sight } from '../src/scene/camera';
import type { Stage } from '../src/scene/stage';
import { createPlayback, createRecorder, IDLE_GAP, MOST_FRAMES } from '../src/ui/recorder';
import { fakePage, makeDungeon } from './fake-dungeon';

const DT = 1 / 30;
const at = (c: number, r: number) => r * COLS + c;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The real camera over a stage and a canvas that are only enough for it. */
function rig() {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  const canvas = Object.assign(new EventTarget(), { style: {}, getRootNode: () => new EventTarget(), clientWidth: 1600, clientHeight: 900, ownerDocument: new EventTarget() });
  const view = new THREE.PerspectiveCamera(26, 16 / 9);
  const pose = { position: new THREE.Vector3(0, 40, 30), aim: new THREE.Vector3() };
  const stage = { camera: view, renderer: { domElement: canvas }, pose: () => pose, pilot() {} } as unknown as Stage;
  const camera = createCamera(stage);
  const known = blankKnown();
  for (let c = 4; c < 12; c++) known[at(c, 5)] = FLOOR;
  const stands = [new THREE.Vector3(-14, 0, -9), new THREE.Vector3(-10, 0, -9)];
  const sight = (over: Partial<Sight> = {}): Sight => ({
    known,
    stands,
    explorers: [{ id: 'ariadne', gain: 1, done: false }, { id: 'large', gain: 2, done: false }],
    busy: false,
    tool: false,
    ...over,
  });
  const run = (seconds: number, over: Partial<Sight> = {}) => {
    for (let t = 0; t < seconds; t += DT) camera.update(DT, sight(over));
  };
  return { camera, pose, run };
}

describe('a view that is asked for', () => {
  it.each([['director', (c: ReturnType<typeof createCamera>) => c.follow()], ['explorer view', (c: ReturnType<typeof createCamera>) => c.robot(0)]] as const)(
    'is taken at once while the picture is held: %s',
    (_, ask) => {
      const { camera, pose, run } = rig();
      run(3);
      pose.position.set(20, 60, 25); // where a drag has left it
      camera.free();
      run(0.1, { busy: true });
      const before = pose.position.clone();
      ask(camera);
      run(1.5, { busy: true, tool: true });
      expect(pose.position.distanceTo(before)).toBeGreaterThan(10);
    },
  );
});

describe('the director', () => {
  it('does not cut while a tool is in hand, wherever the pointer is', () => {
    const { camera, run } = rig();
    run(5, { tool: true });
    camera.director.note({ type: 'stuck', id: 'ariadne' });
    run(2, { tool: true });
    expect(camera.director.shot.kind).toBe('wide');
  });

  it('does not come back to news that went stale while another view was up', () => {
    const { camera, run } = rig();
    run(1);
    camera.free();
    camera.director.note({ type: 'edit', x: 3, z: 3 });
    run(30);
    camera.follow();
    run(5);
    expect(camera.director.shot.kind).not.toBe('spot');
  });
});

describe('the reveal', () => {
  const truth = (c0: number, r0: number, w: number, h: number) => {
    const out = new Uint8Array(COLS * ROWS);
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) out[at(c, r)] = 1;
    return out;
  };
  const height = (p: { position: THREE.Vector3; aim: THREE.Vector3 }) => p.position.distanceTo(p.aim);
  /** Where the maze's points fall in the picture, -1 to 1. */
  const spread = (ground: THREE.Vector3[], clear: number) => {
    const pose = topPose(26, 16 / 9, ground, clear);
    const camera = new THREE.PerspectiveCamera(26, 16 / 9, 1, 400);
    camera.position.copy(pose.position);
    camera.lookAt(pose.aim);
    camera.updateMatrixWorld();
    const seen = ground.map((p) => p.clone().project(camera));
    return {
      x: Math.max(...seen.map((p) => Math.abs(p.x))),
      top: Math.max(...seen.map((p) => p.y)),
      bottom: Math.min(...seen.map((p) => p.y)),
    };
  };

  it('comes closer over a small maze, and keeps clear of the title at the top', () => {
    const small = mazePoints(truth(12, 9, 14, 10));
    const whole = mazePoints(truth(1, 1, COLS - 2, ROWS - 2));
    expect(height(topPose(26, 16 / 9, small, 0.18))).toBeLessThan(height(topPose(26, 16 / 9, whole, 0.18)) * 0.7);
    for (const ground of [small, whole]) {
      const s = spread(ground, 0.18);
      expect(s.top).toBeLessThanOrEqual(1 - 2 * 0.18 + 0.02);
      expect(s.bottom).toBeGreaterThanOrEqual(-1);
      expect(s.x).toBeLessThanOrEqual(1);
      // And it fills what is left.
      expect(Math.max(s.x, (s.top - s.bottom) / 2 / (1 - 0.18))).toBeGreaterThan(0.85);
    }
  });
});

describe('the recording', () => {
  const runner = { id: 'ariadne', x: 8, y: 8, status: 'exploring', end: null, waiting: null, curve: [] };
  const frame = (t: number, extra: object = {}) =>
    ({ race: 1, t, done: false, ranking: ['ariadne'], maps: [], events: [], rate: 1, timings: { ariadne: { count: 1 } }, robots: [runner], ...extra }) as never;

  it('keeps every frame with news, and only enough of the others to walk by', () => {
    const recorder = createRecorder();
    for (let t = 0; t <= 1000; t += 10) recorder.add(frame(t, t === 330 ? { events: [{ type: 'arrive' }] } : t === 550 ? { robots: [{ ...runner, status: 'stuck' }] } : {}));
    const times = recorder.frames.map((f) => f.t);
    expect(times).toContain(0);
    expect(recorder.frames.some((f) => f.events.length === 1)).toBe(true); // the one with news
    expect(times.length).toBeLessThan(1000 / IDLE_GAP + 8);
    expect(recorder.frames.some((f) => f.robots[0]!.status === 'stuck')).toBe(true);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeLessThanOrEqual(IDLE_GAP + 10);
    expect(recorder.frames.every((f) => Object.keys(f.timings).length === 0)).toBe(true);
  });

  it('stops growing however long the race goes on, and still plays it all', () => {
    const recorder = createRecorder();
    const events = (t: number) => (t % 5000 === 0 ? { events: [{ type: 'edit' }] } : {});
    const end = 1_500_000;
    for (let t = 0; t <= end; t += 20) recorder.add(frame(t, events(t)));
    expect(recorder.frames.length).toBeLessThanOrEqual(MOST_FRAMES);
    expect(recorder.frames.filter((f) => f.events.length).length).toBe(end / 5000 + 1);
    const playback = createPlayback(recorder.frames);
    playback.step(end);
    expect(playback.done).toBe(true);
  });
});

describe('a wall dropped just as the explorer view is chosen', () => {
  beforeEach(fakePage);
  it('falls only on what that explorer has mapped', () => {
    const { dungeon } = makeDungeon();
    const mine = blankKnown();
    mine[at(8, 8)] = mine[at(9, 8)] = FLOOR;
    const other = blankKnown();
    other[at(8, 9)] = other[at(9, 9)] = FLOOR;
    dungeon.fog.setKnown(0, mine);
    dungeon.fog.setKnown(1, other);
    dungeon.settle();
    dungeon.solo(0);
    dungeon.effects.drop(8, 8); // before the next frame
    const after = mine.slice();
    after[at(8, 8)] = after[at(9, 8)] = WALL; // what that explorer saw of it
    dungeon.fog.setKnown(0, after);
    for (let t = 0; t < 0.2; t += 1 / 60) dungeon.update(1 / 60);
    expect(dungeon.walls.built[at(8, 9)]).toBe(UNKNOWN);
    for (let t = 0; t < 1; t += 1 / 60) dungeon.update(1 / 60);
    expect(dungeon.walls.built[at(8, 8)]).toBe(WALL);
    expect(dungeon.walls.built[at(8, 9)]).toBe(UNKNOWN);
    dungeon.dispose();
  });
});

describe("the reveal's rebuilding", () => {
  beforeEach(fakePage);
  it('can be spread over more frames, and ends the same', () => {
    const known = blankKnown();
    for (let r = 2; r < 20; r++) for (let c = 2; c < 30; c++) known[at(c, r)] = r % 6 ? FLOOR : WALL;
    const build = (spread: boolean) => {
      const { dungeon } = makeDungeon();
      dungeon.walls.spread(spread);
      dungeon.walls.setKnown(known);
      let steps = 1;
      while (!dungeon.walls.step()) steps++;
      const out = { steps, built: dungeon.walls.built.slice(), torches: dungeon.walls.plan.torches.length };
      dungeon.dispose();
      return out;
    };
    const whole = build(false);
    const spread = build(true);
    expect(whole.steps).toBe(2);
    expect(spread.steps).toBeGreaterThanOrEqual(6);
    expect(spread.built).toEqual(whole.built);
    expect(spread.torches).toBe(whole.torches);
  });

  it('is not called off half way by a later report', () => {
    const { dungeon } = makeDungeon();
    dungeon.walls.spread(true);
    const known = blankKnown();
    known[at(8, 8)] = FLOOR;
    dungeon.walls.setKnown(known);
    dungeon.walls.step();
    dungeon.walls.setKnown(known); // the same again: nothing new, but not to be dropped
    let finished = 0;
    for (let i = 0; i < 12; i++) finished += Number(dungeon.walls.step());
    expect(finished).toBe(1);
    dungeon.dispose();
  });
});
