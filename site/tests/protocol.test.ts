/** The race worker's clock and messages, and the page's small pieces of the race screen. */
import data from '../public/data/gallery.json';
import { describe, expect, it, vi } from 'vitest';
import { CELL, COLS, decode, ROWS, type Maze } from '../src/engine/grid';
import type { Policy } from '../src/engine/policy';
import type { EditKind } from '../src/engine/world';
import { createEngine } from '../src/ui/engine';
import { createFollower } from '../src/ui/follow';
import { statRows } from '../src/ui/stats';
import { clock, createCountdown, doing, editWords, percent, tenths, verdict } from '../src/ui/words';
import type { Runner } from '../src/worker/protocol';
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

/** The walls seen by none of these explorers, and too far off to be met in a second or two. */
function farBlocks(maze: Maze, frame: Extract<FromWorker, { type: 'frame' }>, wall: boolean) {
  const known = frame.maps.map((m) => m.known);
  const out: [number, number][] = [];
  for (let r = 1; r <= ROWS - 3; r++)
    for (let c = 1; c <= COLS - 3; c++) {
      const cells = [0, 1, COLS, COLS + 1].map((d) => r * COLS + c + d);
      const far = frame.robots.every((u) => Math.hypot(u.x - (c + 1) * CELL, u.y - (r + 1) * CELL) > 220);
      if (far && cells.every((i) => !maze.cells[i] === wall && known.every((k) => k[i] === 0))) out.push([c, r]);
    }
  return out;
}

/** What the screen receives, but for the word that names the button pressed and the clock of the models. */
const traffic = (sent: FromWorker[]) =>
  sent.map((m) => {
    if (m.type === 'editResult') return { ...m, kind: 'x' };
    if (m.type !== 'frame') return m;
    return {
      ...m,
      events: m.events.map((e) => (e.type === 'edit' ? { ...e, kind: 'x' } : e)),
      timings: Object.fromEntries(Object.entries(m.timings).map(([id, t]) => [id, t!.count])),
    };
  });

describe('an edit where nobody has looked (R27)', () => {
  it.each([
    ['paused', true],
    ['running', false],
  ] as const)('is told the same whether or not it changed anything, %s', async (_, paused) => {
    let checked = 0;
    for (const id of [1, 81, 120]) {
      const { code } = data.find((m) => m.id === id)!;
      const maze = decode(code);
      /** A race a moment old, the edit, and all that follows. */
      const run = async (kind: EditKind, c: number, r: number) => {
        const w = worker();
        await w.send(load);
        await w.send({ ...start, code } as ToWorker);
        await w.send({ type: 'resume' });
        await w.pass(400);
        if (paused) await w.send({ type: 'pause' });
        const before = w.sent.length;
        await w.send({ type: 'edit', id: 1, kind, c, r });
        await w.pass(paused ? 100 : 1500);
        return w.sent.slice(before);
      };
      const probe = worker();
      await probe.send(load);
      await probe.send({ ...start, code } as ToWorker);
      // Unseen floor: dropping changes it, smashing does not. Unseen wall: the other way about.
      for (const wall of [false, true]) {
        const blocks = farBlocks(maze, probe.last(), wall);
        for (const [c, r] of blocks.filter((_, i) => i % Math.ceil(blocks.length / 6) === 0)) {
          const real = await run(wall ? 'smash' : 'drop', c, r);
          const nothing = await run(wall ? 'drop' : 'smash', c, r);
          expect(real.find((m) => m.type === 'editResult')).toMatchObject({ result: { ok: true, unseen: 'all' } });
          expect(traffic(real), `maze ${id}, block ${c},${r}`).toEqual(traffic(nothing));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  }, 120_000);
});

describe('the explorers in a race', () => {
  it('are those named at the start, though another network has arrived since', async () => {
    const w = worker();
    await w.send({ type: 'load', wasm: '', models: (['ariadne', 'large', 'hdplanner'] as const).map((id) => ({ id, url: id })) });
    await w.pass(100);
    expect(w.sent.filter((m) => m.type === 'ready')).toHaveLength(3);
    await w.send({ ...start, ids: ['ariadne', 'large'] } as ToWorker);
    expect(w.last().robots.map((r) => r.id)).toEqual(['ariadne', 'large']);
  });
});

describe('a worker waiting on a model', () => {
  it('goes on saying that it is there', async () => {
    let asked = 0;
    const silent: Policy = { scores: () => (asked++, new Promise(() => {})), choose: async () => 0 };
    const w = worker({ create: async () => silent });
    await w.send(load);
    await w.send(start);
    await w.send({ type: 'resume' });
    await w.pass(3000);
    expect(asked).toBeGreaterThan(0);
    expect(w.sent.filter((m) => m.type === 'alive').length).toBeGreaterThanOrEqual(2);
    await w.send({ type: 'stop' });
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
    expect(editWords('smash', { ok: true, announced: true })).toBe('Wall smashed. The explorers know.');
    expect(editWords('drop', { ok: false, why: 'robot' })).toBe('Too close to an explorer.');
    // Nothing is claimed about ground nobody has seen.
    expect(editWords('drop', { ok: true, unseen: 'all' })).toBe("Done. The explorers won't know until they see it.");
    expect(editWords('smash', { ok: true, unseen: 'part' })).toBe('Done.');
    expect(doing('x', 'trapped', null, 'stopped')).toEqual({ words: 'Sees nowhere new to go', alarm: false });
    expect(doing('x', 'trapped', null, 'walled in').words).toBe('TRAPPED: no way on');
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
    expect(engine.failed()).toEqual(['large', 'hdplanner', 'ours']);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe('a model that failed', () => {
  it('is fetched again out of sight, on the same worker, and joins when it arrives', () => {
    vi.useFakeTimers();
    let speak!: (e: { data: FromWorker }) => void;
    const posted: ToWorker[] = [];
    let workers = 0;
    vi.stubGlobal('document', { baseURI: 'http://site/' });
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          workers++;
        }
        set onmessage(to: typeof speak) {
          speak = to;
        }
        postMessage(message: ToWorker) {
          posted.push(message);
        }
        terminate() {}
      },
    );
    const engine = createEngine();
    for (const robot of ['ariadne', 'large', 'ours'] as const) speak({ data: { type: 'ready', robot } });
    speak({ data: { type: 'failed', robot: 'hdplanner', message: '404' } });
    engine.refresh();
    engine.retry();
    engine.retry();
    expect(posted.map((m) => m.type === 'load' && m.models.map((x) => x.id))).toEqual([['ariadne', 'large', 'hdplanner', 'ours'], ['hdplanner']]);
    // Nobody waits for it: it counts as failed until it is here.
    expect(engine.settled()).toBe(true);
    speak({ data: { type: 'ready', robot: 'hdplanner' } });
    expect(engine.ready()).toEqual(['ariadne', 'large', 'hdplanner', 'ours']);
    expect(workers).toBe(1);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});

describe('the title of the result', () => {
  const r = (name: string, end: 'explored' | 'stuck' | null, distance: number) => ({ name, end, distance });
  it('names a winner only for an explorer that mapped the maze', () => {
    expect(verdict([r('A', 'explored', 100), r('B', 'explored', 120), r('C', 'stuck', 30)])).toBe('A mapped it with the least walking');
    expect(verdict([r('A', 'stuck', 100), r('B', 'stuck', 120)])).toBe('Nobody mapped the whole maze');
    expect(verdict([r('A', null, 100), r('B', 'stuck', 120)])).toBe('Race ended early: nobody had mapped the whole maze');
    expect(verdict([r('A', 'explored', 100), r('B', null, 40)])).toBe('A mapped it; the race ended before the others finished');
    expect(verdict([r('A', 'explored', 100), r('B', 'explored', 100)])).toBe('A and B tie: the same walking');
  });
});

describe('how much is mapped', () => {
  it('is told to one decimal, rounded down, with 100 only when nothing is left', () => {
    expect(tenths(0.9969)).toBe('99.6%');
    expect(tenths(1 - 1 / 300_000)).toBe('99.9%');
    expect(tenths(0.35)).toBe('35.0%');
    expect(tenths(1)).toBe('100%');
  });
});

describe('the statistics of a race', () => {
  const runner = (id: 'ariadne' | 'large', over: object) => ({
    id, share: 1, distance: 1600, area: 256 * 500, finishedAt: 65_000, at90: 1200, turnedBack: 2, end: 'explored', ...over,
  }) as unknown as Runner;
  const rows = () => statRows(
    [runner('ariadne', {}), runner('large', { share: 0.5, distance: 320, area: 256 * 200, finishedAt: null, at90: null, turnedBack: 0, end: 'stuck' })],
    { ariadne: { count: 40, acted: 37, total: 500, worst: 30 }, large: { count: 10, acted: 10, total: 100, worst: 20 } },
  );
  const row = (label: string) => rows().find((r) => r.label === label)!;

  it('reads every value from the race', () => {
    expect(row('Maze mapped').values).toEqual(['100%', '50.0%']);
    expect(row('Squares walked').values).toEqual(['100', '20']);
    expect(row('Time to finish').values).toEqual(['1:05', 'not finished']);
    expect(row('Floor mapped per square walked').values).toEqual(['5.0', '10.0']);
    expect(row('Squares walked to reach 90%').values).toEqual(['75', 'not reached']);
    expect(row('Decisions made').values).toEqual(['37', '10']);
    expect(row('Time per decision').values).toEqual(['13 ms', '10 ms']);
    expect(row('Turned back by a dropped wall').values).toEqual(['2', '0']);
  });

  it('marks the best, and never a walk that did not finish the maze', () => {
    expect(row('Maze mapped').best).toEqual([true, false]);
    expect(row('Squares walked').best).toEqual([true, false]);
    expect(row('Time to finish').best).toEqual([true, false]);
    expect(row('Time per decision').best).toEqual([false, true]);
    expect(row('Decisions made').best).toEqual([false, false]);
  });
});

describe('timing the decisions', () => {
  const time: ToWorker = { type: 'time', code: data[80]!.code, decisions: 8 };

  it('times each loaded network over real decisions, and reports the middle one', async () => {
    const w = worker();
    await w.send(load);
    await w.send(time);
    await w.pass(3000);
    const timed = w.sent.filter((m) => m.type === 'timed');
    expect(timed.map((m) => m.robot).sort()).toEqual(['ariadne', 'large']);
    for (const m of timed) expect(m.ms).toBeGreaterThanOrEqual(0);
  });

  it('says nothing more once called off', async () => {
    const w = worker();
    await w.send(load);
    await w.send(time);
    await w.send({ type: 'stop' });
    await w.pass(1000);
    expect(w.sent.some((m) => m.type === 'timed')).toBe(false);
  });
});
