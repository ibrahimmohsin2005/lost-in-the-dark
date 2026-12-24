/** The race worker's clock and messages, and the page's small pieces of the race screen. */
import data from '../public/data/gallery.json';
import { describe, expect, it, vi } from 'vitest';
import type { Policy } from '../src/engine/policy';
import { createEngine } from '../src/ui/engine';
import { createFollower } from '../src/ui/follow';
import { clock, createCountdown, doing, editWords, percent } from '../src/ui/words';
import { download } from '../src/worker/download';
import { createHost, type HostDeps } from '../src/worker/host';
import { createPace } from '../src/worker/pace';
import type { FromWorker, ToWorker } from '../src/worker/protocol';

const sum = (pace: ReturnType<typeof createPace>, elapsed: number[]) => elapsed.reduce((n, e) => n + pace.step(e), 0);

describe('the race clock', () => {
  it('keeps to real time while the computer keeps up', () => {
    const pace = createPace();
    expect(sum(pace, Array(300).fill(16))).toBe(4800);
    expect(pace.rate).toBe(1);
  });

  it('pays back a slow decision a little faster than time passes, never in a leap', () => {
    const pace = createPace();
    sum(pace, Array(20).fill(16));
    const steps = [pace.step(200), ...Array.from({ length: 100 }, () => pace.step(16))];
    expect(Math.max(...steps.slice(1))).toBeLessThanOrEqual(20);
    expect(steps.reduce((n, s) => n + s, 0)).toBeCloseTo(200 + 1600);
  });

  it('says how slowly it runs when the computer cannot keep up, and owes no more than half a second', () => {
    const pace = createPace();
    const steps = Array.from({ length: 50 }, () => pace.step(200));
    expect(Math.max(...steps)).toBe(100);
    expect(pace.rate).toBeCloseTo(0.5, 1);
    pace.reset();
    expect(pace.step(16)).toBe(16);
    expect(pace.rate).toBe(1);
  });
});

/** Takes the first move it is offered. */
const first: Policy = {
  scores: async (g) => Float32Array.from(g.neighbours, (_, i) => -i),
  choose: async (g) => g.neighbours[0]!,
};

function worker(overrides: Partial<HostDeps> = {}) {
  const sent: FromWorker[] = [];
  const due: (() => void)[] = [];
  let now = 0;
  const host = createHost({
    post: (m) => sent.push(m),
    setup: () => {},
    download: async () => new ArrayBuffer(8),
    create: async () => first,
    now: () => now,
    later: (run) => void due.push(run),
    ...overrides,
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    sent,
    async send(message: ToWorker) {
      host.receive(message);
      await settle();
    },
    /** Lets `ms` pass, a tick at a time. */
    async pass(ms: number) {
      for (let t = 0; t < ms; t += 16) {
        now += 16;
        due.splice(0).forEach((run) => run());
        await settle();
      }
    },
    frames: () => sent.filter((m) => m.type === 'frame'),
    last: () => sent.filter((m) => m.type === 'frame').at(-1)!,
  };
}
const load: ToWorker = { type: 'load', wasm: '', models: [{ id: 'ariadne', url: 'a' }, { id: 'large', url: 'l' }] };
const start: ToWorker = { type: 'start', race: 7, code: data[0]!.code, speed: 1 };

describe('the race worker', () => {
  it('reports each model as it arrives or fails, and races those that did', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = worker({
      download: async (url) => {
        if (url === 'l') throw new Error('404');
        return new ArrayBuffer(8);
      },
    });
    await w.send(load);
    expect(w.sent).toContainEqual({ type: 'ready', robot: 'ariadne' });
    expect(w.sent).toContainEqual(expect.objectContaining({ type: 'failed', robot: 'large' }));
    await w.send(start);
    expect(w.last().robots.map((r) => r.id)).toEqual(['ariadne']);
    vi.restoreAllMocks();
  });

  it('holds a new race until told to go, sends maps only when they change, and stops the clock on pause', async () => {
    const w = worker();
    await w.send(load);
    await w.send(start);
    expect(w.last().maps.map((m) => m.id)).toEqual(['ariadne', 'large']);
    await w.pass(500);
    expect(w.frames()).toHaveLength(1);
    await w.send({ type: 'resume' });
    await w.pass(1000);
    expect(w.last().t).toBeGreaterThan(900);
    expect(w.last().t).toBeLessThan(1100);
    expect(w.frames().filter((f) => f.maps.length === 0).length).toBeGreaterThan(30);
    await w.send({ type: 'pause' });
    const at = w.last().t;
    await w.pass(5000);
    expect(w.last().t).toBe(at);
    await w.send({ type: 'resume' });
    await w.pass(100);
    expect(w.last().t - at).toBeLessThan(150);
  });

  it('answers an edit even while paused, with what it changed', async () => {
    const w = worker();
    await w.send(load);
    await w.send(start);
    await w.send({ type: 'edit', id: 1, kind: 'drop', c: 30, r: 20 });
    const result = w.sent.find((m) => m.type === 'editResult');
    expect(result).toMatchObject({ race: 7, id: 1, result: { ok: true } });
    expect(w.last().events).toContainEqual(expect.objectContaining({ type: 'edit', c: 30, r: 20 }));
  });

  it('drops the old race when a new one starts or it is stopped', async () => {
    const w = worker();
    await w.send(load);
    await w.send(start);
    await w.send({ type: 'resume' });
    await w.pass(100);
    await w.send({ ...start, race: 8 } as ToWorker);
    const before = w.sent.length;
    await w.pass(200);
    expect(w.sent.length).toBe(before);
    expect(w.last().race).toBe(8);
    await w.send({ type: 'resume' });
    await w.send({ type: 'stop' });
    await w.pass(200);
    expect(w.sent.length).toBe(before);
  });

  it('says so if a race cannot be started', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = worker();
    await w.send({ type: 'start', race: 1, code: 'garbage', speed: 1 });
    expect(w.sent).toContainEqual(expect.objectContaining({ type: 'error', race: 1 }));
    vi.restoreAllMocks();
  });
});

describe('downloading a model', () => {
  const answer = (chunks: number[], length?: number) => async () =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const n of chunks) c.enqueue(new Uint8Array(n));
          c.close();
        },
      }),
      { headers: length ? { 'content-length': String(length) } : {} },
    );

  it('counts the bytes as they come', async () => {
    const seen: [number, number][] = [];
    const bytes = await download('x', (l, t) => seen.push([l, t]), { request: answer([3, 5], 8) as typeof fetch });
    expect(bytes.byteLength).toBe(8);
    expect(seen).toEqual([[3, 8], [8, 8]]);
  });

  it('gives up on a missing file and on a silent connection', async () => {
    const missing = (async () => new Response('no', { status: 404 })) as typeof fetch;
    await expect(download('x', () => {}, { request: missing })).rejects.toThrow('404');
    const silent = ((_: string, { signal }: RequestInit) =>
      new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('gave up'))))) as typeof fetch;
    await expect(download('x', () => {}, { request: silent, stallMs: 20 })).rejects.toThrow('gave up');
  });
});

describe('drawing between reports', () => {
  it('goes by the points passed, so it never cuts a corner', () => {
    const f = createFollower({ x: 0, y: 0 });
    f.push([{ x: 10, y: 0 }, { x: 10, y: 10 }]);
    let p = f.step(0);
    for (let i = 0; i < 60; i++) {
      p = f.step(1 / 60);
      expect(p.y === 0 || p.x === 10).toBe(true);
    }
    expect(p).toEqual({ x: 10, y: 10 });
  });
});

describe('the words on the race screen', () => {
  it('tells time, shares and states plainly', () => {
    expect(clock(83_400)).toBe('1:23');
    expect(percent(0.999)).toBe('99%');
    expect(percent(1)).toBe('100%');
    expect(doing('HDPlanner', 'done', 'error')).toEqual({ words: 'HDPlanner stopped working', alarm: true });
    expect(doing('x', 'trapped', null).alarm).toBe(true);
    expect(editWords('drop', { ok: false, why: 'robot' }, false)).toBe('Too close to an explorer.');
    expect(editWords('drop', { ok: false, why: 'cooldown' }, false)).toBe('Wait 2 seconds.');
  });

  it('counts down only while every explorer still racing is trapped', () => {
    const c = createCountdown();
    const trapped = [{ status: 'trapped' as const }, { status: 'done' as const }];
    expect(c.left(1000, [{ status: 'trapped' }, { status: 'ok' }])).toBeNull();
    expect(c.left(2000, trapped)).toBe(15_000);
    expect(c.left(9000, trapped)).toBe(8000);
    c.restart();
    expect(c.left(10_000, trapped)).toBe(15_000);
    expect(c.left(25_000, trapped)).toBe(0);
    expect(c.left(26_000, [{ status: 'done' }])).toBeNull();
  });
});

describe('loading that goes quiet', () => {
  it('is called off, so the screen can offer to try again', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let speak!: (e: { data: FromWorker }) => void;
    vi.stubGlobal('document', { baseURI: 'http://site/' });
    vi.stubGlobal(
      'Worker',
      class {
        set onmessage(to: typeof speak) {
          speak = to;
        }
        postMessage() {}
        terminate() {}
      },
    );
    const engine = createEngine();
    vi.advanceTimersByTime(40_000);
    speak({ data: { type: 'ready', robot: 'ariadne' } });
    vi.advanceTimersByTime(40_000);
    expect(engine.settled()).toBe(false);
    // Say the WASM never comes: nothing more is heard.
    vi.advanceTimersByTime(6000);
    expect(engine.settled()).toBe(true);
    expect(engine.ready()).toEqual(['ariadne']);
    expect(engine.failed()).toEqual(['large', 'hdplanner']);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});
