/**
 * A race as it was reported, to be played again: nothing is made up and nothing
 * is decided anew.
 */
import type { RobotId } from '../engine/policy';
import type { Frame, Timings } from '../worker/protocol';

export type Reported = Frame & { timings: Timings };

export function createRecorder() {
  const frames: Reported[] = [];
  return {
    frames,
    /** The curve grows with the race and only the result reads it: not kept. */
    add(frame: Reported) {
      frames.push({ ...frame, robots: frame.robots.map((r) => ({ ...r, curve: [] })) });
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
