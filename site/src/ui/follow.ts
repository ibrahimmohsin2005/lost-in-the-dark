/**
 * Draws an explorer between the race's reports. It goes by the points the race
 * says it passed, never straight from one report to the next, so it cannot cut a
 * corner through a wall.
 */
export interface Point {
  x: number;
  y: number;
}

const LAG_S = 0.06;

export function createFollower(at: Point) {
  let here = { x: at.x, y: at.y };
  let ahead: Point[] = [];
  return {
    /** Points passed, in order, the last being where it is now. */
    push(points: readonly Point[]) {
      ahead.push(...points.map((p) => ({ x: p.x, y: p.y })));
    },
    step(dt: number): Point {
      let length = 0;
      let from = here;
      for (const p of ahead) {
        length += Math.hypot(p.x - from.x, p.y - from.y);
        from = p;
      }
      let move = length * (1 - Math.exp(-dt / LAG_S));
      if (length - move < 0.2) move = length;
      while (ahead.length) {
        const next = ahead[0]!;
        const gap = Math.hypot(next.x - here.x, next.y - here.y);
        if (gap > move) {
          here = { x: here.x + ((next.x - here.x) * move) / gap, y: here.y + ((next.y - here.y) * move) / gap };
          break;
        }
        move -= gap;
        here = next;
        ahead.shift();
      }
      return here;
    },
  };
}
