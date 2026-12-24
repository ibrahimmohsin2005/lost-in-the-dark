/**
 * The judge of the wall bug. It shares nothing with the engine: it keeps its own
 * walls, per cell, from the maze as drawn and the edits that were accepted, and
 * looks at where explorers are shown to be, tick by tick and between ticks.
 */
export interface Spot { x: number; y: number }

const STEP = 0.5; // px between samples along a path

export class Walls {
  private readonly wall: boolean[];

  constructor(cells: Uint8Array) {
    this.wall = Array.from(cells, (free) => !free);
  }

  apply(kind: 'drop' | 'smash', c: number, r: number): void {
    for (const dr of [0, 1]) for (const dc of [0, 1]) this.wall[(r + dr) * 40 + c + dc] = kind === 'drop';
  }

  isWall(x: number, y: number): boolean {
    return this.wall[Math.floor(y / 16) * 40 + Math.floor(x / 16)] ?? true;
  }

  /** Inside a wall: every pixel that touches the point is one. */
  inside({ x, y }: Spot): boolean {
    const touching = (v: number) => (Math.abs(v - Math.round(v)) < 1e-9 ? [Math.round(v) - 1, Math.round(v)] : [Math.floor(v)]);
    return touching(x).every((px) => touching(y).every((py) => this.isWall(px, py)));
  }

  /** Whether the straight way from a to b enters a wall or squeezes between two. */
  crosses(a: Spot, b: Spot): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP));
    let last = [Math.floor(a.x), Math.floor(a.y)] as const;
    for (let i = 0; i <= n; i++) {
      const p = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n };
      if (this.inside(p)) return true;
      const now = [Math.floor(p.x), Math.floor(p.y)] as const;
      if (now[0] !== last[0] && now[1] !== last[1] && this.isWall(now[0], last[1]) && this.isWall(last[0], now[1])) {
        return true;
      }
      last = now;
    }
    return false;
  }
}
