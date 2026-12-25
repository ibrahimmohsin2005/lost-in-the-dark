/** The order of the result, the figures on it, the recorded race, the reveal's lines and the keys. */
import { describe, expect, it } from 'vitest';
import { rank } from '../src/engine/race';
import { chances, nearest, percentOf } from '../src/scene/candidates';
import { drawn, lengthOf } from '../src/scene/routes';
import { createPaths, createPlayback, createRecorder } from '../src/ui/recorder';
import { statRows } from '../src/ui/stats';
import { keyAction } from '../src/ui/views';
import type { Runner } from '../src/worker/protocol';

const robot = (id: string, end: string | null, distance: number, area: number) => ({ id, end, distance, area }) as never;

it('the ranking puts an explorer that mapped the maze above a shorter one that stopped early', () => {
  expect(rank([robot('large', 'limit', 100, 900), robot('ariadne', 'explored', 800, 1000)])).toEqual(['ariadne', 'large']);
});

it('refused moves are counted among the figures', () => {
  const runner = { id: 'ariadne', share: 1, distance: 160, area: 256, finishedAt: 1, at90: 1, turnedBack: 0, refused: 3, end: 'explored', curve: [[0, 0]] } as unknown as Runner;
  expect(statRows([runner], {}).find((r) => r.label === 'Moves refused by a wall')?.values).toEqual(['3']);
});

const frame = (t: number, x: number, events: object[] = []) =>
  ({ race: 1, t, done: false, ranking: [], maps: [], rate: 1, timings: {}, events, robots: [{ id: 'ariadne', x, y: 8, curve: [[0, 0], [x, 0.5]] }] }) as never;

describe('a recorded race', () => {
  it('plays back every frame once, in order, as its own race time comes', () => {
    const recorder = createRecorder();
    for (const [t, x] of [[0, 8], [100, 10], [200, 12]] as const) recorder.add(frame(t, x));
    const playback = createPlayback(recorder.frames);
    expect(playback.step(0).map((f) => f.t)).toEqual([0]);
    expect(playback.step(150).map((f) => f.t)).toEqual([100]);
    expect(playback.done).toBe(false);
    expect(playback.step(1000).map((f) => f.t)).toEqual([200]);
    expect(playback.done).toBe(true);
    expect(playback.step(1000)).toEqual([]);
  });

  it('does not keep the growing curve on every frame', () => {
    const recorder = createRecorder();
    recorder.add(frame(0, 8));
    expect(recorder.frames[0]!.robots[0]!.curve).toEqual([]);
  });

  it('remembers the way each explorer really walked', () => {
    const paths = createPaths();
    paths.add(frame(0, 8));
    paths.add(frame(100, 40, [{ type: 'arrive', robot: 'ariadne', x: 24, y: 8 }, { type: 'bounce', robot: 'ariadne', x: 40, y: 8 }]));
    paths.add(frame(200, 24, [{ type: 'arrive', robot: 'ariadne', x: 24, y: 8 }]));
    expect(paths.of('ariadne').map((p) => p.x)).toEqual([8, 24, 40, 24]);
  });
});

it('the routes of the reveal are drawn at one speed, so the shorter is done first', () => {
  const short = [{ x: 0, y: 0 }, { x: 30, y: 40 }];
  const long = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  expect([lengthOf(short), lengthOf(long)]).toEqual([50, 200]);
  expect([drawn(short, 40), drawn(long, 40)]).toEqual([40, 40]);
  expect([drawn(short, 120), drawn(long, 120)]).toEqual([50, 120]);
});

describe('the candidate moves', () => {
  it("show the network's own probabilities", () => {
    const moves = chances([{ x: 1, y: 1, score: Math.log(0.75) }, { x: 2, y: 2, score: Math.log(0.25) }]);
    expect(moves.map((m) => m.p)).toEqual([expect.closeTo(0.75, 6), expect.closeTo(0.25, 6)]);
    expect([percentOf(0.754), percentOf(0.004), percentOf(1), percentOf(0.999)]).toEqual(['75%', 'under 1%', '100%', 'over 99%']);
  });

  it('are picked by pointing at a line or its end', () => {
    const lines = [{ from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }, { from: { x: 0, y: 0 }, to: { x: 0, y: 100 } }];
    expect(nearest(lines, { x: 60, y: 9 })).toBe(0);
    expect(nearest(lines, { x: 6, y: 90 })).toBe(1);
    expect(nearest(lines, { x: 60, y: 60 })).toBe(-1);
  });
});

describe('the keys', () => {
  const ids = ['ariadne', 'large', 'hdplanner'] as const;
  const press = (key: string, extra: object = {}) => keyAction({ key, target: null, ...extra } as never, ids);
  it('choose the view, pause, restart and the tools', () => {
    expect(press('2')).toEqual({ type: 'explorer', slot: 1 });
    expect(press('D')).toEqual({ type: 'director' });
    expect(press('f')).toEqual({ type: 'free' });
    expect(press('r')).toEqual({ type: 'restart' });
    expect(press(' ')).toEqual({ type: 'pause' });
    expect(press('w')).toEqual({ type: 'drop' });
    expect(press('s')).toEqual({ type: 'smash' });
    expect(press('Escape')).toEqual({ type: 'cancel' });
  });
  it('do nothing for an explorer that is not racing, with a modifier, held down, or while typing', () => {
    expect(press('4')).toBeNull();
    expect(press('r', { metaKey: true })).toBeNull();
    expect(press('r', { repeat: true })).toBeNull();
    expect(press('r', { target: { tagName: 'INPUT' } })).toBeNull();
  });
});
