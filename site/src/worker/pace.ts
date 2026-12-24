/**
 * Keeps race time in step with real time. A tick made while a model is deciding
 * is dropped by the race, so the time is owed instead and paid back a little
 * faster than it passes: nobody leaps. A computer that cannot keep up builds a
 * debt; what exceeds MAX_DEBT is written off, and `rate` says how slow it runs.
 */
export const STEP = 16; // ms between ticks
const CATCH_UP = 1.25;
const MAX_DEBT = 500;
const MAX_STEP = 100; // the race takes no more in one tick
const WINDOW = 3000; // ms over which the rate is judged

export function createPace() {
  let debt = 0;
  let spans: { wall: number; ran: number }[] = [];
  return {
    /** How far to move the race on, `elapsed` ms after the last time. */
    step(elapsed: number): number {
      debt = Math.min(MAX_DEBT, debt + elapsed);
      const step = Math.min(debt, Math.max(STEP, elapsed) * CATCH_UP, MAX_STEP);
      debt -= step;
      spans.push({ wall: elapsed, ran: step });
      let wall = spans.reduce((n, s) => n + s.wall, 0);
      while (spans.length > 1 && wall - spans[0]!.wall >= WINDOW) wall -= spans.shift()!.wall;
      return step;
    },
    /** After a pause: nothing is owed for it. */
    reset() {
      debt = 0;
      spans = [];
    },
    get rate(): number {
      const wall = spans.reduce((n, s) => n + s.wall, 0);
      // Too little to judge by.
      if (wall < WINDOW / 2) return 1;
      return Math.min(1, spans.reduce((n, s) => n + s.ran, 0) / wall);
    },
  };
}
