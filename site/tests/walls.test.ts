import { describe, expect, it, vi } from 'vitest';
import gallery from '../public/data/gallery.json';
import { COLS, decode, ROWS } from '../src/engine/grid';
import { createQuality } from '../src/scene/quality';
import { createWalls, RISE_MS, wallCells } from '../src/scene/walls';

const maze = () => decode(gallery.find((m) => m.id === 81)!.code);
const key = (c: number, r: number) => `${c},${r}`;

describe('wallCells', () => {
  const m = maze();
  const free = (c: number, r: number) => c >= 0 && c < COLS && r >= 0 && r < ROWS && m.cells[r * COLS + c] === 1;
  const walls = wallCells(m);
  const listed = new Set(walls.map((w) => key(w.c, w.r)));

  it('covers every neighbour of every free cell', () => {
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        if (!free(c, r)) continue;
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) expect(free(c + dc, r + dr) || listed.has(key(c + dc, r + dr))).toBe(true);
      }
  });

  it('lists only walls within 2 cells of a free cell', () => {
    for (const { c, r } of walls) {
      expect(free(c, r)).toBe(false);
      let near = false;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) near ||= free(c + dc, r + dr);
      expect(near).toBe(true);
    }
    expect(walls.length).toBeLessThan(m.cells.filter((v) => !v).length);
  });
});

describe('walls', () => {
  it('rises in under 5 s and resolves', async () => {
    expect(RISE_MS).toBeLessThan(5000);
    const walls = createWalls(maze());
    const done = vi.fn();
    const risen = walls.rise().then(done);
    for (let i = 0; i < 40; i++) walls.update(0.1);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    for (let i = 0; i < 10; i++) walls.update(0.1);
    await risen;
    expect(done).toHaveBeenCalled();
  });

  it('adds and removes blocks', () => {
    const m = maze();
    const walls = createWalls(m);
    walls.seek(RISE_MS);
    const { c, r } = m.start;
    const before = walls.count();
    walls.setCell(c, r, true, 'instant');
    expect(walls.count()).toBe(before + 1);
    walls.setCell(c, r, false, 'instant');
    expect(walls.count()).toBe(before);
    expect(m.cells[r * COLS + c]).toBe(1); // the caller's maze is not touched
  });
});

describe('edits in motion', () => {
  it('keeps a smashed block until it has collapsed', () => {
    const walls = createWalls(maze());
    walls.seek(RISE_MS);
    const { c, r } = maze().start;
    walls.setCell(c, r, true, 'drop');
    const withBlock = walls.count();
    walls.update(1);
    walls.setCell(c, r, false, 'smash');
    walls.update(0.1);
    expect(walls.count()).toBe(withBlock);
    walls.update(1);
    expect(walls.count()).toBe(withBlock - 1);
  });
});

describe('quality', () => {
  const run = (q: ReturnType<typeof createQuality>, fps: number, seconds: number) => {
    for (let i = 0; i < Math.round(fps * seconds); i++) q.sample(1 / fps);
  };
  const fake = () => ({ setPixelRatio: vi.fn() });

  it('drops one tier after 2 s under 45 fps', () => {
    const q = createQuality(fake());
    const seen: number[] = [];
    q.onChange((t) => seen.push(t));
    run(q, 40, 1.8);
    expect(q.tier).toBe(0);
    run(q, 40, 0.4);
    expect(q.tier).toBe(1);
    expect(seen).toEqual([1]);
  });

  it('climbs back only after 10 s above 58 fps', () => {
    const q = createQuality(fake());
    run(q, 30, 2.1);
    expect(q.tier).toBe(1);
    run(q, 60, 9);
    expect(q.tier).toBe(1);
    run(q, 50, 1);
    run(q, 60, 9);
    expect(q.tier).toBe(1);
    run(q, 60, 1.5);
    expect(q.tier).toBe(0);
  });

  it('lowers resolution only at tier 4 and stops there', () => {
    const renderer = fake();
    const q = createQuality(renderer);
    run(q, 20, 30);
    expect(q.tier).toBe(4);
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(0.75);
  });

  it('can be pinned, and ignores a hidden tab', () => {
    const pinned = createQuality(fake(), 0);
    run(pinned, 10, 20);
    expect(pinned.tier).toBe(0);
    const q = createQuality(fake());
    for (let i = 0; i < 10; i++) q.sample(5);
    expect(q.tier).toBe(0);
  });
});
