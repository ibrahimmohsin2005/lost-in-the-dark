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
  setup(wasm: string): void;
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
  timings: Timings;
}

export function createHost(deps: HostDeps) {
  const policies: Partial<Record<RobotId, Policy>> = {};
  const broken = new Set<RobotId>();
  let session: Session | null = null;
  // onnxruntime starts its runtime once: sessions are made one after another.
  let creating: Promise<unknown> = Promise.resolve();

  const load = async ({ id, url }: ModelFile) => {
    try {
      const bytes = await deps.download(url, (loaded, total) => deps.post({ type: 'progress', robot: id, loaded, total }));
      const made = creating.then(() => deps.create(id, bytes));
      creating = made.catch(() => {});
      const policy = await made;
      policies[id] = {
        scores: (g) => (broken.has(id) ? Promise.reject(new Error('broken for a test')) : policy.scores(g)),
        choose: (g) => policy.choose(g),
      };
      deps.post({ type: 'ready', robot: id });
    } catch (error) {
      console.error(error);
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
        // Every candidate of every decision: nothing on screen reads it.
        events: events.filter((e) => e.type !== 'decide' && e.type !== 'sense'),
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

  const run = (s: Session) => {
    s.paused = false;
    s.last = deps.now();
    s.pace.reset();
    if (s.running) return;
    s.running = true;
    deps.later(() => void loop(s), STEP);
  };

  return {
    receive(message: ToWorker) {
      if (message.type === 'load') {
        deps.setup(message.wasm);
        for (const model of message.models) void load(model);
        return;
      }
      if (message.type === 'break') return void broken.add(message.robot);
      if (message.type === 'start') {
        try {
          const race = new Race(decode(message.code), policies, { speed: message.speed });
          const s: Session = { number: message.race, race, pace: createPace(), paused: true, last: 0, running: false, timings: {} };
          race.onDecision = (id, ms) => {
            const t = (s.timings[id] ??= { count: 0, total: 0, worst: 0 });
            t.count++;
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
