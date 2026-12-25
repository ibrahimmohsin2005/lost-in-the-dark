import { describe, expect, it } from 'vitest';
import { computeLit, LIT_H, LIT_W } from '../src/scene/lights';

const WALL = 1;
const FREE = 255;

/** An open 640 x 480 map with the given wall rectangles [x, y, w, h]. */
const map = (...walls: [number, number, number, number][]) => {
  const px = new Uint8Array(640 * 480).fill(FREE);
  for (const [x, y, w, h] of walls)
    for (let j = y; j < y + h; j++) px.fill(WALL, j * 640 + x, j * 640 + x + w);
  return px;
};
/** Robot `channel`'s light at a maze pixel. */
const at = (lit: Uint8Array, x: number, y: number, channel = 0) =>
  lit[(Math.floor(y / 4) * LIT_W + Math.floor(x / 4)) * 4 + channel]!;

const robot = { x: 160, y: 160 };

describe('computeLit', () => {
  it('returns one RGBA texel per 4 x 4 pixels', () => {
    expect([LIT_W, LIT_H]).toEqual([160, 120]);
    expect(computeLit(map(), [robot])).toHaveLength(160 * 120 * 4);
  });

  it('leaves a cell behind a wall dark', () => {
    const lit = computeLit(map([192, 112, 16, 96]), [robot]);
    for (let y = 160; y < 176; y += 4)
      for (let x = 208; x < 224; x += 4) expect(at(lit, x, y)).toBe(0);
  });

  it('lights an open cell 40 px away, more brightly near the robot', () => {
    const lit = computeLit(map(), [robot]);
    expect(at(lit, 200, 160)).toBeGreaterThan(0);
    expect(at(lit, 168, 160)).toBeGreaterThan(at(lit, 200, 160));
  });

  it('reaches nothing beyond 80 px', () => {
    const lit = computeLit(map([224, 0, 16, 480]), [robot]);
    for (let j = 0; j < LIT_H; j++)
      for (let i = 0; i < LIT_W; i++)
        if (Math.hypot(i * 4 + 2 - robot.x, j * 4 + 2 - robot.y) > 80) expect(lit[(j * LIT_W + i) * 4]).toBe(0);
  });

  it('lets the near face of a wall catch the light', () => {
    const lit = computeLit(map([192, 112, 16, 96]), [robot]);
    expect(at(lit, 192, 160)).toBeGreaterThan(0);
    expect(at(lit, 204, 160)).toBe(0);
  });

  it('gives each robot its own channel', () => {
    const lit = computeLit(map(), [robot, { x: 480, y: 320 }]);
    expect(at(lit, 160, 160, 0)).toBeGreaterThan(0);
    expect(at(lit, 160, 160, 1)).toBe(0);
    expect(at(lit, 480, 320, 1)).toBeGreaterThan(0);
    expect(at(lit, 480, 320, 2)).toBe(0);
  });

  it('copes with a robot at the edge of the map and reuses a buffer', () => {
    const out = computeLit(map(), [robot]);
    expect(computeLit(map(), [{ x: 0, y: 479 }], out)).toBe(out);
    expect(at(out, 160, 160)).toBe(0);
  });

  it('lights four robots in under 4 ms', () => {
    const px = map([192, 112, 16, 96], [320, 0, 16, 300]);
    const robots = [robot, { x: 250, y: 200 }, { x: 400, y: 300 }, { x: 500, y: 100 }];
    const out = computeLit(px, robots);
    for (let i = 0; i < 200; i++) computeLit(px, robots, out); // let the compiler settle
    const times = Array.from({ length: 201 }, () => {
      const start = performance.now();
      computeLit(px, robots, out);
      return performance.now() - start;
    });
    // GitHub's shared machines are slower: there, one frame at 60 a second.
    expect(times.sort((a, b) => a - b)[100]).toBeLessThan(process.env.CI ? 16 : 4);
  });
});
