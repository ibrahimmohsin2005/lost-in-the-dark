import { InstancedMesh, Matrix4 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import gallery from '../public/data/gallery.json';
import { COLS, decode, ROWS, type Maze } from '../src/engine/grid';
import { createTableMaterial, createWallMaterial, uniforms } from '../src/scene/materials';
import { createQuality } from '../src/scene/quality';
import { createWalls, RISE_MS, wallCells, type Walls } from '../src/scene/walls';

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

  it('lists only walls near a free cell, or sealed inside those', () => {
    // Rock reachable from the grid's border without crossing a listed wall is outer rock.
    const outer = new Set<string>();
    const visit = (c: number, r: number) => {
      if (c < 0 || c >= COLS || r < 0 || r >= ROWS || free(c, r) || listed.has(key(c, r)) || outer.has(key(c, r))) return;
      outer.add(key(c, r));
      visit(c + 1, r);
      visit(c - 1, r);
      visit(c, r + 1);
      visit(c, r - 1);
    };
    for (let c = 0; c < COLS; c++) [0, ROWS - 1].forEach((r) => visit(c, r));
    for (let r = 0; r < ROWS; r++) [0, COLS - 1].forEach((c) => visit(c, r));
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        if (!free(c, r)) expect(listed.has(key(c, r)) !== outer.has(key(c, r)), key(c, r)).toBe(true);
      }
    const near = ({ c, r }: { c: number; r: number }) => {
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) if (free(c + dc, r + dr)) return true;
      return false;
    };
    for (const w of walls) expect(near(w) || !outer.has(key(w.c, w.r))).toBe(true);
    expect(outer.size).toBeGreaterThan(400); // far rock stays undrawn
  });
});

/** An open hall, x 5..34 and y 5..24, round a thick solid island, x 15..24 and y 11..18. */
function hall(): Maze {
  const cells = new Uint8Array(COLS * ROWS);
  for (let r = 5; r <= 24; r++) cells.fill(1, r * COLS + 5, r * COLS + 35);
  for (let r = 11; r <= 18; r++) cells.fill(0, r * COLS + 15, r * COLS + 25);
  return { cells, start: { c: 6, r: 6 } };
}

describe('solid islands', () => {
  it('draws the middle of a thick island', () => {
    const listed = new Set(wallCells(hall()).map((w) => key(w.c, w.r)));
    expect(listed.has('19,14')).toBe(true);
    expect(listed.has('0,0')).toBe(false);
  });

  it('draws the middle of maze 81', () => {
    const m = maze();
    const listed = new Set(wallCells(m).map((w) => key(w.c, w.r)));
    let sealed = 0;
    for (const w of wallCells(m)) {
      let near = false;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) near ||= m.cells[(w.r + dr) * COLS + w.c + dc] === 1;
      if (!near) sealed++;
    }
    expect(listed.size).toBeGreaterThan(0);
    expect(sealed).toBeGreaterThan(0);
  });

  it('follows edits', () => {
    const m = hall();
    const walls = createWalls(m);
    walls.seek(RISE_MS);
    const solid = walls.count();
    // Open a slot from the hall into the middle: the rock round it is near free cells, none is lost.
    for (let c = 15; c <= 19; c++) walls.setCell(c, 14, false, 'instant');
    expect(walls.count()).toBe(solid - 5);
    for (let c = 15; c <= 19; c++) walls.setCell(c, 14, true, 'instant');
    expect(walls.count()).toBe(solid);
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

  it('settles the rise() promise when seek() interrupts it', async () => {
    const walls = createWalls(maze());
    const risen = walls.rise();
    walls.update(0.5);
    walls.seek(800);
    await risen;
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

const state = (walls: Walls, c: number, r: number) => {
  const data = uniforms.uCells.value!.image.data as Uint8Array;
  const i = (r * COLS + c) * 4;
  return { shade: data[i]!, wall: data[i + 1]! > 0, free: data[i + 2]! > 0, blocks: walls.count() };
};
/** The north, east, south, west edge strengths of the block standing on a cell. */
const edges = (walls: Walls, c: number, r: number) => {
  const mesh = walls.object.children[0] as InstancedMesh;
  const matrix = new Matrix4();
  for (let n = 0; n < mesh.count; n++) {
    mesh.getMatrixAt(n, matrix);
    const x = matrix.elements[12]! + (COLS - 1) / 2;
    const z = matrix.elements[14]! + (ROWS - 1) / 2;
    if (x === c && z === r) return Array.from(mesh.geometry.getAttribute('aOpen').array.slice(n * 4, n * 4 + 4));
  }
  return undefined;
};
const built = () => {
  const walls = createWalls(hall());
  walls.seek(RISE_MS);
  return walls;
};

describe('edits in motion', () => {
  it('leaves the floor and the neighbours alone until a dropped block lands', () => {
    const walls = built();
    // (15, 10) is free, just above the island: (15, 11) has its north side open.
    expect(edges(walls, 15, 11)![0]).toBe(1);
    walls.setCell(15, 10, true, 'drop');
    walls.update(0.1);
    expect(state(walls, 15, 10)).toMatchObject({ free: true, wall: false, shade: 0 });
    expect(edges(walls, 15, 11)![0]).toBe(1);
    walls.update(0.3); // past the fall, still bouncing
    expect(state(walls, 15, 10)).toMatchObject({ free: false, wall: true });
    expect(state(walls, 15, 10).shade).toBeGreaterThan(200);
    expect(edges(walls, 15, 11)![0]).toBe(0);
  });

  it('ends standing when a block is dropped while one is being smashed', () => {
    const walls = built();
    const before = walls.count();
    walls.setCell(15, 11, false, 'smash');
    walls.update(0.1);
    walls.setCell(15, 11, true, 'drop');
    walls.update(1);
    expect(state(walls, 15, 11)).toMatchObject({ free: false, wall: true, blocks: before });
  });

  it('ends flat when a block is smashed while still in the air', () => {
    const walls = built();
    const before = walls.count();
    walls.setCell(15, 10, true, 'drop');
    walls.update(0.1);
    walls.setCell(15, 10, false, 'smash');
    expect(state(walls, 15, 10)).toMatchObject({ free: true, wall: false });
    const mesh = walls.object.children[0] as InstancedMesh;
    const lifts = () => {
      const matrix = new Matrix4();
      return Array.from({ length: mesh.count }, (_, n) => (mesh.getMatrixAt(n, matrix), matrix.elements[13]!));
    };
    expect(Math.max(...lifts())).toBeGreaterThan(3); // breaks up where it was, not on the floor
    walls.update(1);
    expect(state(walls, 15, 10)).toMatchObject({ free: true, wall: false, shade: 0, blocks: before });
    expect(edges(walls, 15, 11)![0]).toBe(1);
  });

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

  it('stops bouncing between two tiers', () => {
    const q = createQuality(fake());
    let changes = 0;
    q.onChange(() => changes++);
    for (let t = 0; t < 3600; ) {
      const fps = q.tier === 0 ? 40 : 60;
      q.sample(1 / fps);
      t += 1 / fps;
    }
    expect(changes).toBeLessThan(20);
    expect(q.tier).toBe(1);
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

describe('shaders', () => {
  const source = () => createTableMaterial().fragmentShader + createWallMaterial().fragmentShader;

  it('never gives smoothstep its edges the wrong way round', () => {
    const calls = [...source().matchAll(/smoothstep\(([^,()]+(?:\([^()]*\))?[^,()]*),([^,]+),/g)];
    expect(calls.length).toBeGreaterThan(5);
    const at = (expression: string) =>
      new Function('uChalkRadius', 't', 'w', 'aa', `return ${expression};`)(10, 0.5, 1, 0.1) as number;
    for (const [call, low, high] of calls) expect(at(low!), call).toBeLessThan(at(high!));
  });

  it('skips the shadow taps and glow maths when glow is off', () => {
    const table = createTableMaterial().fragmentShader;
    expect(table).toMatch(/for \(int i = 1; i <= 5 && [^;]*uGlow > 0\.0/);
    expect(table).toMatch(/if \(uGlow > 0\.0\)[\s\S]{0,200}exp\(-chalk/);
  });
});
