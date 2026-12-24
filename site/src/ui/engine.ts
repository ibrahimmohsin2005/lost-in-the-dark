/**
 * The page's side of the race worker: it loads the models once, in the
 * background, and starts the worker afresh if something in it has gone wrong.
 */
import type { RobotId } from '../engine/policy';
import type { FromWorker, ToWorker } from '../worker/protocol';
import { RACERS } from './racers';

export interface Model {
  state: 'loading' | 'ready' | 'failed';
  loaded: number; // bytes
  total: number; // bytes, 0 if the server does not say
}

export function createEngine() {
  const models = new Map<RobotId, Model>();
  let worker: Worker | null = null;
  let spoiled = false;
  let listener: ((message: FromWorker) => void) | undefined;

  const hear = (message: FromWorker) => {
    if (message.type === 'progress' || message.type === 'ready' || message.type === 'failed') {
      const model = models.get(message.robot)!;
      if (message.type === 'progress') Object.assign(model, { loaded: message.loaded, total: message.total });
      else model.state = message.type;
    }
    listener?.(message);
  };

  const post = (message: ToWorker) => worker?.postMessage(message);

  const boot = () => {
    worker?.terminate();
    spoiled = false;
    for (const id of RACERS) models.set(id, { state: 'loading', loaded: 0, total: 0 });
    const lose = (why: unknown) => {
      console.error(why);
      spoiled = true;
      for (const [id, model] of models) if (model.state === 'loading') hear({ type: 'failed', robot: id, message: 'the worker stopped' });
    };
    try {
      worker = new Worker(new URL('../worker/raceWorker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      return lose(error);
    }
    worker.onmessage = (event: MessageEvent<FromWorker>) => hear(event.data);
    worker.onerror = lose;
    // Absolute, as the worker's own address is not the page's: the site may sit under a sub-path.
    const at = (path: string) => new URL(path, document.baseURI).href;
    post({ type: 'load', wasm: at('./ort/'), models: RACERS.map((id) => ({ id, url: at(`./models/${id}.onnx`) })) });
  };

  boot();

  return {
    models,
    post,
    /** One listener at a time: the screen that is up. */
    listen(to: ((message: FromWorker) => void) | undefined) {
      listener = to;
    },
    /** Whether every model has either arrived or failed. */
    settled: () => [...models.values()].every((m) => m.state !== 'loading'),
    ready: () => RACERS.filter((id) => models.get(id)!.state === 'ready'),
    failed: () => RACERS.filter((id) => models.get(id)!.state === 'failed'),
    /** A model broke down in a race, or the worker did: the next race needs a fresh one. */
    spoil() {
      spoiled = true;
    },
    /** Starts over if something broke, or every model failed. */
    refresh() {
      if (spoiled || RACERS.every((id) => models.get(id)!.state === 'failed')) boot();
    },
    restart: boot,
  };
}

export type Engine = ReturnType<typeof createEngine>;
