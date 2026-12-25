/**
 * The race worker's work, apart from the worker itself: fetches the models, runs
 * one race at a time on its own clock, and reports it.
 */
import { decode } from '../engine/grid';
import type { Policy, RobotId } from '../engine/policy';
import { Race, type RaceEvent } from '../engine/race';
import { createPace, STEP } from './pace';
import type { FromWorker, ModelFile, Timings, ToWorker } from './protocol';

export interface HostDeps {
  post(message: FromWorker, transfer?: ArrayBufferLike[]): void;
  setup(wasm: string, binary: ArrayBuffer): void;
  download(url: string, progress: (loaded: number, total: number) => void): Promise<ArrayBuffer>;
  create(id: RobotId, bytes: ArrayBuffer): Promise<Policy>;
  now(): number;
  later(run: () => void, ms: number): void;
}

interface Session {
  number: number;
  race: Race;
  pace: ReturnType<typeof createPace>;
  paused: boolean;
  last: number;
  running: boolean; // a loop is under way
  beating: boolean;
  timings: Timings;
}

export function createHost(deps: HostDeps) {
  const policies: Partial<Record<RobotId, Policy>> = {};
  const broken = new Set<RobotId>();
  let session: Session | null = null;
  // onnxruntime starts its runtime once: sessions are made one after another.
  let creating: Promise<unknown> = Promise.resolve();

  // onnxruntime's own WASM, the largest file, is fetched here so that it too can be
  // seen arriving. Each model's figures count it, as none can run without it.
  let runtime: Promise<void> | undefined;
  const engine = { loaded: 0, total: 0 };
  /** The models still on their way, and how far each one's own file has got. */
  const coming = new Map<RobotId, { loaded: number; total: number }>();
  const tell = (id: RobotId) => {
    const own = coming.get(id)!;
    deps.post({ type: 'progress', robot: id, loaded: engine.loaded + own.loaded, total: engine.total && own.total ? engine.total + own.total : 0 });
  };
  const fetchRuntime = (folder: string, bytes?: number) =>
    (runtime ??= deps
      .download(`${folder}ort-wasm-simd-threaded.wasm`, (loaded, total) => {
        Object.assign(engine, { loaded, total: bytes ?? total });
        for (const id of coming.keys()) tell(id);
      })
      .then((binary) => deps.setup(folder, binary))
      .catch((error: unknown) => {
        runtime = undefined; // fetched again if a model is
        throw error;
      }));

  const load = async ({ id, url, bytes: size }: ModelFile, ready: Promise<void>) => {
    coming.set(id, { loaded: 0, total: size ?? 0 });
    try {
      const [bytes] = await Promise.all([
        deps.download(url, (loaded, total) => {
          coming.set(id, { loaded, total: size ?? total });
          tell(id);
        }),
        ready,
      ]);
      const made = creating.then(() => deps.create(id, bytes));
      creating = made.catch(() => {});
      const policy = await made;
      policies[id] = {
        scores: (g) => (broken.has(id) ? Promise.reject(new Error('broken for a test')) : policy.scores(g)),
        choose: (g) => policy.choose(g),
      };
      coming.delete(id);
      deps.post({ type: 'ready', robot: id });
    } catch (error) {
      console.error(error);
      coming.delete(id);
      deps.post({ type: 'failed', robot: id, message: String(error) });
    }
  };

  const report = (s: Session, events: RaceEvent[], all = false) => {
    const state = s.race.snapshot();
    const sensed = new Set(events.filter((e) => e.type === 'sense').map((e) => e.robot));
    const maps = state.robots.filter((r) => all || sensed.has(r.id)).map(({ id, known, sensing }) => ({ id, known, sensing }));
    deps.post(
      {
        type: 'frame',
        race: s.number,
        t: state.t,
        done: state.done,
        robots: state.robots.map(({ known: _known, sensing: _sensing, ...rest }) => rest),
        ranking: state.ranking,
        maps,
        // Decisions carry every candidate and its score, for the explorer view.
        events: events.filter((e) => e.type !== 'sense'),
        rate: s.pace.rate,
        timings: s.timings,
      },
      maps.flatMap((m) => [m.known.buffer, m.sensing.buffer]),
    );
    return state.done;
  };

  const fail = (s: Session, error: unknown) => {
    console.error(error);
    s.paused = true;
    deps.post({ type: 'error', race: s.number, message: String(error) });
  };

  const loop = async (s: Session) => {
    if (s !== session || s.paused) return void (s.running = false);
    try {
      const now = deps.now();
      const step = s.pace.step(now - s.last);
      s.last = now;
      const events = await s.race.tick(step);
      if (s !== session) return;
      if (report(s, events)) return void (s.running = false);
    } catch (error) {
      s.running = false;
      return fail(s, error);
    }
    deps.later(() => void loop(s), STEP);
  };

  /** While a race runs, says so every second, even when a model is slow to answer. */
  const beat = (s: Session) => {
    deps.later(() => {
      if (s !== session || !s.running) return void (s.beating = false);
      deps.post({ type: 'alive', race: s.number });
      beat(s);
    }, 1000);
  };

  const run = (s: Session) => {
    s.paused = false;
    s.last = deps.now();
    s.pace.reset();
    if (s.running) return;
    s.running = true;
    if (!s.beating) {
      s.beating = true;
      beat(s);
    }
    deps.later(() => void loop(s), STEP);
  };

  /** Numbers each request to time, so that leaving or racing calls it off. */
  let timing = 0;
  const pause = () => new Promise<void>((done) => deps.later(done, 0));
  /** Real decisions, made by racing each explorer on its own, faster than anyone watches. */
  const time = async (code: string, decisions: number, mine: number) => {
    for (const id of Object.keys(policies) as RobotId[]) {
      const times: number[] = [];
      try {
        while (times.length < decisions && mine === timing) {
          const race = new Race(decode(code), { [id]: policies[id] }, { speed: 50 });
          race.onDecision = (_, ms) => void times.push(ms);
          const before = times.length;
          while (times.length < decisions && mine === timing && !race.snapshot().done) {
            await race.tick(100);
            await pause();
          }
          if (times.length === before) break; // it cannot decide
        }
      } catch (error) {
        console.error(error);
      }
      if (mine !== timing) return;
      times.sort((a, b) => a - b);
      deps.post({ type: 'timed', robot: id, ms: times.length ? times[times.length >> 1]! : null });
    }
  };

  return {
    receive(message: ToWorker) {
      if (message.type === 'load') {
        const ready = fetchRuntime(message.wasm, message.wasmBytes);
        for (const model of message.models) void load(model, ready);
        return;
      }
      if (message.type === 'break') return void broken.add(message.robot);
      if (message.type === 'time') return void time(message.code, message.decisions, ++timing);
      if (message.type === 'start' || message.type === 'stop') timing++;
      if (message.type === 'start') {
        try {
          const racing = message.ids ? Object.fromEntries(message.ids.map((id) => [id, policies[id]])) : policies;
          const race = new Race(decode(message.code), racing, { speed: message.speed, announce: true });
          const s: Session = { number: message.race, race, pace: createPace(), paused: true, last: 0, running: false, beating: false, timings: {} };
          race.onDecision = (id, ms, used) => {
            const t = (s.timings[id] ??= { count: 0, acted: 0, total: 0, worst: 0 });
            t.count++;
            if (used) t.acted++;
            t.total += ms;
            t.worst = Math.max(t.worst, ms);
          };
          session = s;
          report(s, [], true);
        } catch (error) {
          console.error(error);
          deps.post({ type: 'error', race: message.race, message: String(error) });
        }
        return;
      }
      const s = session;
      if (!s) return;
      switch (message.type) {
        case 'edit': {
          const result = s.race.edit(message.kind, message.c, message.r);
          deps.post({ type: 'editResult', race: s.number, id: message.id, kind: message.kind, result });
          // With no tick to carry it, what the edit changed is sent now.
          if (result.ok && s.paused) {
            const events = s.race.drain();
            report(s, events);
          }
          return;
        }
        case 'speed':
          s.race.speed = message.x;
          return;
        case 'pause':
          s.paused = true;
          return;
        case 'resume':
          return run(s);
        case 'finish':
          s.race.finish();
          return run(s);
        case 'stop':
          session = null;
          return;
      }
    },
  };
}
