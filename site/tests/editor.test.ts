import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLS, ROWS, decode, encode, type GalleryMaze } from '../src/engine/grid';
import { badge, MazeDraft, MIN_FREE } from '../src/ui/draft';
import { createStore, linkFor, MAX_SAVED, readLink } from '../src/ui/store';

const gallery: GalleryMaze[] = JSON.parse(readFileSync(new URL('../public/data/gallery.json', import.meta.url), 'utf8'));
const easy12 = gallery[11]!;

const free = (d: MazeDraft, c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && d.cells[r * COLS + c] === 1;
const lonely = (d: MazeDraft) => {
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      if (free(d, c, r) && ![-1, 0].some((x) => [-1, 0].some((y) => free(d, c + x, r + y) && free(d, c + x + 1, r + y) && free(d, c + x, r + y + 1) && free(d, c + x + 1, r + y + 1))))
        out.push(`${c},${r}`);
  return out;
};
const borderSolid = (d: MazeDraft) =>
  d.cells.every((v, i) => !v || (i % COLS > 0 && i % COLS < COLS - 1 && i >= COLS && i < COLS * (ROWS - 1)));
/** The same pseudo-random numbers every run. */
const dice = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** A 20 x 8 room with the start in it: enough to race on. */
function room() {
  const d = MazeDraft.blank();
  for (let r = 2; r < 10; r += 2) d.line('carve', { c: 2, r }, { c: 20, r });
  d.setStart(2, 2);
  return d;
}

describe('carving and filling', () => {
  it('never leaves a corridor one cell wide, whatever is carved and filled', () => {
    const roll = dice(7);
    const d = MazeDraft.from(easy12.code, easy12.id);
    for (let i = 0; i < 3000; i++) {
      const c = Math.floor(roll() * COLS);
      const r = Math.floor(roll() * ROWS);
      if (roll() < 0.5) d.carve(c, r);
      else d.fill(c, r);
      if (i % 50 === 0) expect(lonely(d)).toEqual([]);
    }
    expect(lonely(d)).toEqual([]);
    expect(borderSolid(d)).toBe(true);
  });

  it('keeps the border solid even when carving right up to and past the edge', () => {
    const d = MazeDraft.blank();
    for (const [c, r] of [[0, 0], [-5, -5], [39, 29], [99, 99], [0, 15], [20, 0]]) d.carve(c!, r!);
    expect(borderSolid(d)).toBe(true);
    expect(free(d, 1, 1)).toBe(true);
    expect(free(d, 38, 28)).toBe(true);
  });

  it('leaves no gaps in a fast stroke, and keeps a diagonal two wide', () => {
    const d = MazeDraft.blank();
    d.line('carve', { c: 3, r: 3 }, { c: 30, r: 20 });
    d.setStart(3, 3);
    expect(free(d, 30, 20)).toBe(true);
    expect(d.validate().filter((i) => i.kind === 'unreachable')).toEqual([]);
  });

  it('fills over the start by taking the start away', () => {
    const d = room();
    d.fill(2, 2);
    expect(d.start).toBeNull();
    expect(d.validate().map((i) => i.kind)).toContain('no-start');
  });

  it('only puts the start on open floor', () => {
    const d = room();
    expect(d.setStart(30, 20)).toBe(false);
    expect(d.setStart(0, 0)).toBe(false);
    expect(d.setStart(-1, 3)).toBe(false);
    expect(d.start).toEqual({ c: 2, r: 2 });
    expect(d.setStart(10, 4)).toBe(true);
  });
});

describe('undo, redo and reset', () => {
  it('restores exact codes, one stroke at a time', () => {
    const d = MazeDraft.from(easy12.code, easy12.id);
    const codes = [d.code()];
    d.begin();
    d.carve(2, 2);
    d.carve(3, 2);
    d.end();
    codes.push(d.code());
    d.line('carve', { c: 30, r: 5 }, { c: 34, r: 9 });
    codes.push(d.code());
    d.fill(30, 5);
    codes.push(d.code());
    expect(new Set(codes).size).toBe(4);
    for (const expected of codes.slice(0, -1).reverse()) {
      expect(d.undo()).toBe(true);
      expect(d.code()).toBe(expected);
    }
    expect(d.canUndo).toBe(false);
    expect(d.undo()).toBe(false);
    for (const expected of codes.slice(1)) {
      expect(d.redo()).toBe(true);
      expect(d.code()).toBe(expected);
    }
    expect(d.redo()).toBe(false);
  });

  it('forgets what could be redone once something new is carved', () => {
    const d = room();
    d.undo();
    d.carve(30, 20);
    expect(d.canRedo).toBe(false);
  });

  it('does not count a stroke that changed nothing', () => {
    const d = MazeDraft.from(easy12.code, easy12.id);
    d.fill(1, 1);
    expect(d.canUndo).toBe(false);
    expect(d.isCustom).toBe(false);
  });

  it('never changes the gallery entry, and the badge follows the first change and Reset', () => {
    const before = { ...easy12 };
    const d = MazeDraft.from(easy12.code, easy12.id);
    expect(badge(d, gallery)).toBe('Easy #12');
    d.carve(2, 2);
    expect(easy12).toEqual(before);
    expect(d.isCustom).toBe(true);
    expect(badge(d, gallery)).toBe('Custom, based on Easy #12');
    d.reset();
    expect(badge(d, gallery)).toBe('Easy #12');
    expect(d.code()).toBe(easy12.code);
    d.undo();
    expect(badge(d, gallery)).toBe('Custom, based on Easy #12');
  });

  it('calls a saved copy custom from the start, and a blank board your own', () => {
    const d = MazeDraft.saved(room().code(), 12);
    expect(badge(d, gallery)).toBe('Custom, based on Easy #12');
    expect(badge(MazeDraft.blank(), gallery)).toBe('Your own maze');
  });

  it('Clear empties the board and can be undone', () => {
    const d = room();
    const code = d.code();
    d.clear();
    expect(d.cells.some((v) => v)).toBe(false);
    expect(d.start).toBeNull();
    d.undo();
    expect(d.code()).toBe(code);
  });
});

describe('checking a maze', () => {
  it('passes every gallery maze', () => {
    for (const m of gallery) expect(MazeDraft.from(m.code, m.id).validate(), `maze ${m.id}`).toEqual([]);
  });

  it('asks for a start and for enough room on a blank board', () => {
    expect(MazeDraft.blank().validate().map((i) => i.kind)).toEqual(['no-start', 'too-small']);
  });

  it(`needs ${MIN_FREE} squares the explorers can reach`, () => {
    const d = MazeDraft.blank();
    d.line('carve', { c: 2, r: 2 }, { c: 29, r: 2 }); // 29 x 2 = 58
    d.setStart(2, 2);
    expect(d.validate().map((i) => i.kind)).toEqual(['too-small']);
    d.carve(30, 2);
    expect(d.validate()).toEqual([]);
  });

  it('points out cut-off floor without blocking, and fills it on request', () => {
    const d = room();
    d.carve(30, 20);
    const [issue] = d.validate();
    expect(issue!.kind).toBe('unreachable');
    expect(issue!.cells).toHaveLength(4);
    expect(() => d.toMaze()).not.toThrow();
    d.fillUnreachable();
    expect(d.validate()).toEqual([]);
    expect(lonely(d)).toEqual([]);
  });

  it('will not turn an unfinished maze into a code', () => {
    expect(() => MazeDraft.blank().toMaze()).toThrow();
    const d = MazeDraft.blank();
    d.carve(2, 2);
    d.setStart(2, 2);
    expect(() => d.code()).toThrow();
    expect(decode(room().code())).toEqual(room().toMaze());
  });
});

describe('saved mazes and links', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };

  it('saves, lists and deletes', () => {
    const box = memory();
    const kept = createStore(() => box);
    expect(store.list()).toEqual([]);
    expect(kept.save({ code: easy12.code, source: 12 }).ok).toBe(true);
    expect(kept.save({ code: easy12.code, source: 12 }).ok).toBe(true);
    expect(kept.list()).toEqual([{ code: easy12.code, source: 12 }]);
    kept.remove(easy12.code);
    expect(kept.list()).toEqual([]);
  });

  it(`holds ${MAX_SAVED} and says so when there is no room`, () => {
    const box = memory();
    const store = createStore(() => box);
    const d = room();
    for (let i = 0; i < MAX_SAVED; i++) {
      d.setStart(2 + (i % 10), 2 + Math.floor(i / 10));
      expect(store.save({ code: d.code() }).ok).toBe(true);
    }
    const out = store.save({ code: easy12.code });
    expect(out.ok).toBe(false);
    expect(out.message).toContain('50');
    expect(store.list()).toHaveLength(MAX_SAVED);
  });

  it('gives a message, not a crash, when the browser storage is full or forbidden', () => {
    const full = createStore(() => ({
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    }));
    const out = full.save({ code: easy12.code });
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/copy the link/i);
    const forbidden = createStore(() => {
      throw new DOMException('no', 'SecurityError');
    });
    expect(forbidden.list()).toEqual([]);
    expect(forbidden.save({ code: easy12.code }).ok).toBe(false);
  });

  it('never stores or returns anything that is not a maze', () => {
    const box = memory();
    const store = createStore(() => box);
    expect(store.save({ code: 'garbage' }).ok).toBe(false);
    const outside = encode({ cells: new Uint8Array(COLS * ROWS), start: { c: 3, r: 3 } });
    expect(store.save({ code: outside }).ok).toBe(false);
    for (const junk of ['{', '"x"', '[1,null,{"code":"garbage"}]']) {
      box.setItem('lost-in-the-dark.mazes', junk);
      expect(store.list()).toEqual([]);
    }
  });

  it('reads links, and calls damaged ones broken', () => {
    const link = linkFor(easy12.code, 'https://x.test/site/?fps=1#old');
    expect(link).toBe(`https://x.test/site/#m=${easy12.code}`);
    expect(readLink(new URL(link).hash)).toEqual({ kind: 'maze', code: easy12.code });
    expect(readLink('')).toEqual({ kind: 'none' });
    for (const bad of ['#m=garbage', '#m=', `#m=${easy12.code.slice(0, -1)}`, '#m=%E0%A4%A']) expect(readLink(bad)).toEqual({ kind: 'broken' });
  });
});
