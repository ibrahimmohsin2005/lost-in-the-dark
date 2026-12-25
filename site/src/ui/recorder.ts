/**
 * A race as it was reported, to be played again: nothing is made up and nothing
 * is decided anew.
 */
import type { RobotId } from '../engine/policy';
import type { Frame, Timings } from '../worker/protocol';

export type Reported = Frame & { timings: Timings };

/** Race ms between two kept frames that carry nothing but where everyone is. */
export const IDLE_GAP = 50;
/** About 40 MB at 3.4 kB a frame. */
export const MOST_FRAMES = 12_000;

/**
 * Every frame with something to tell is kept: an event, a map, a change of state,
 * the end. The rest only say where the figures are, and a few a second are enough
 * to walk them by; in a very long race they are thinned further.
 */
export function createRecorder() {
  const frames: Reported[] = [];
  const idle = new WeakSet<Reported>();
  let gap = IDLE_GAP;
  let state = '';
  return {
    frames,
    /** The curve grows with the race, and it and the timings are read only off the final frame. */
    add(frame: Reported) {
      const kept = { ...frame, timings: {}, robots: frame.robots.map((r) => ({ ...r, curve: [] })) };
      const now = frame.robots.map((r) => `${r.status} ${r.end} ${r.waiting}`).join();
      const news = frame.events.length > 0 || frame.maps.length > 0 || frame.done || now !== state;
      state = now;
      const last = frames.at(-1);
      if (!news && last) {
        if (frame.t - last.t < gap) return;
        idle.add(kept);
      }
      frames.push(kept);
      if (frames.length <= MOST_FRAMES) return;
      gap *= 2;
      let n = 0;
      for (const f of frames) if (!(n && idle.has(f) && f.t - frames[n - 1]!.t < gap)) frames[n++] = f;
      frames.length = n;
    },
  };
}

/** Gives the frames back as the race's own time comes to them. */
export function createPlayback(frames: readonly Reported[]) {
  let at = frames[0]?.t ?? 0;
  let next = 0;
  return {
    step(ms: number): Reported[] {
      at += ms;
      const from = next;
      while (next < frames.length && frames[next]!.t <= at) next++;
      return frames.slice(from, next);
    },
    get done() {
      return next >= frames.length;
    },
  };
}

interface Point { x: number; y: number }

/** The way each explorer has really walked, in maze pixels. */
export function createPaths() {
  const ways = new Map<RobotId, Point[]>();
  return {
    add(frame: Reported) {
      for (const runner of frame.robots) {
        if (!ways.has(runner.id)) ways.set(runner.id, [{ x: runner.x, y: runner.y }]);
      }
      for (const e of frame.events) if (e.robot && (e.type === 'arrive' || e.type === 'bounce')) ways.get(e.robot)?.push({ x: e.x, y: e.y });
    },
    of: (id: RobotId): Point[] => [...(ways.get(id) ?? [])],
  };
}
