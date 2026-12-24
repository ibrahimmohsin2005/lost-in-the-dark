import data from '../public/data/gallery.json';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { knownFromSeen, look, createSense } from '../src/demo/sense';
import { layout } from '../src/dungeon/layout';
import { blankAccount, blankKnown, FLOOR, joinKnown, UNKNOWN, WALL, type Known } from '../src/dungeon/known';
import { createLightMap, type Source } from '../src/dungeon/lightmap';
import { createSoup } from '../src/dungeon/masonry';
import { cellRock, COVER, rockPlan, ruins } from '../src/dungeon/rock';
import { COLS, decode, ROWS, type GalleryMaze, type Maze } from '../src/engine/grid';
import { createQuality } from '../src/scene/quality';
import { createFog } from '../src/scene/fog';
import { share, spread, strideStep } from '../src/scene/robots';
import { changedRock, createWalls } from '../src/scene/walls';
import { fakeAssets } from './fake';

const gallery = data as GalleryMaze[];
const maze = (id: number) => decode(gallery.find((m) => m.id === id)!.code);
const copy = (m: Maze): Maze => ({ cells: m.cells.slice(), start: m.start });
const at = (c: number, r: number) => r * COLS + c;
const start = (m: Maze) => ({ x: (m.start.c + 1) * 16, y: (m.start.r + 1) * 16 });

/** What an explorer at the start of the maze knows. */
function seenFromStart(m: Maze): Known {
  const known = blankKnown();
  knownFromSeen(m, look(m, [start(m)])[0]!, known);
  return known;
}

/** Another maze that agrees on every cell in `known` and differs everywhere else it can. */
function elsewhere(m: Maze, known: Known) {
  const other = copy(m);
  let changed = 0;
  for (let r = 1; r < ROWS - 1; r++)
    for (let c = 1; c < COLS - 1; c++)
      if (known[at(c, r)] === UNKNOWN) {
        other.cells[at(c, r)] ^= 1;
        changed++;
      }
  return { other, changed };
}

describe('what is known', () => {
  it('is only what was lit and what touches it', () => {
    const m = maze(81);
    const known = seenFromStart(m);
    const count = known.filter((v) => v !== UNKNOWN).length;
    expect(count).toBeGreaterThan(30);
    expect(count).toBeLessThan(400);
    known.forEach((v, i) => v !== UNKNOWN && expect(v).toBe(m.cells[i] ? FLOOR : WALL));
  });

  it('joins the chosen explorers only', () => {
    const a = blankKnown();
    const b = blankKnown();
    a[5] = FLOOR;
    b[9] = WALL;
    const accounts = [a, b].map((known) => ({ known, seen: new Uint32Array(known.length) }));
    expect([...joinKnown(accounts, [1, 0], blankAccount()).slice(0, 12)].filter(Boolean)).toEqual([FLOOR]);
    expect(joinKnown(accounts, [1, 1], blankAccount())[9]).toBe(WALL);
  });

  it('keeps what an explorer remembers until that place is lit again', () => {
    const m = copy(maze(81));
    const sense = createSense(1);
    const far = blankKnown();
    sense.look(m, [start(m)]);
    const before = sense.known[0]!.slice();
    // Change a cell it has never seen: it learns nothing.
    const hidden = before.findIndex((v, i) => v === UNKNOWN && m.cells[i] === 1);
    m.cells[hidden] = 0;
    sense.look(m, [start(m)]);
    expect(sense.known[0]).toEqual(before);
    expect(far[hidden]).toBe(UNKNOWN);
  });
});

describe('the undiscovered layout never leaks', () => {
  it('builds identical scene data from two mazes that differ only in unknown cells', () => {
    for (const id of [1, 81, 101, 120]) {
      const m = maze(id);
      const known = seenFromStart(m);
      const { other, changed } = elsewhere(m, known);
      expect(changed).toBeGreaterThan(500);
      const data_ = (x: Maze) => {
        const k = blankKnown();
        // The other maze's belief: the same cells, read from the other maze.
        known.forEach((v, i) => v !== UNKNOWN && (k[i] = x.cells[i] ? FLOOR : WALL));
        const plan = rockPlan(k);
        return {
          layout: layout(k),
          ruins: ruins(k),
          rock: [...plan.rock].map(([cell, trim]) => [cell, cellRock(cell, trim).positions]),
          cover: [...plan.cover],
          field: plan.field,
        };
      };
      expect(data_(other)).toEqual(data_(m));
    }
  });

  it('has nothing standing on or in cells that are not known', () => {
    const known = seenFromStart(maze(120));
    const plan = layout(known);
    const spots = [...plan.blocks, ...plan.caps, ...plan.props, ...plan.pebbles, ...plan.bones, ...plan.tombs, ...plan.candles, ...plan.arms];
    for (const s of spots) expect(known[s.cell]).not.toBe(UNKNOWN);
    for (const f of plan.faces) expect(known[f.cell]).toBe(WALL);
    for (const cell of rockPlan(known).rock.keys()) expect(known[cell]).toBe(WALL);
  });
});

describe('a growing dungeon', () => {
  it('keeps torches, banners and stones where they stood', () => {
    const m = maze(101);
    const all = blankKnown();
    m.cells.forEach((free, i) => (all[i] = free ? FLOOR : WALL));
    const half = all.slice();
    for (let i = 0; i < half.length; i++) if (i % COLS >= 20) half[i] = UNKNOWN;
    const small = layout(half);
    const big = layout(all, small);
    expect(small.torches.length).toBeGreaterThan(2);
    for (const t of small.torches.filter((t) => t.x < -2)) expect(big.torches).toContainEqual(t);
    for (const t of small.banners.filter((t) => t.x < -2)) expect(big.banners).toContainEqual(t);
    const key = (b: { x: number; y: number; z: number; size: number[] }) => `${b.x},${b.y},${b.z},${b.size}`;
    const after = new Set(big.blocks.map(key));
    const inner = small.blocks.filter((b) => b.x < -3);
    expect(inner.filter((b) => after.has(key(b))).length).toBeGreaterThan(inner.length * 0.97);
  });
});

describe('walls changing in the middle of a race', () => {
  const open = () => {
    const known = blankKnown();
    for (let r = 5; r <= 15; r++)
      for (let c = 5; c <= 20; c++) known[at(c, r)] = r === 5 || r === 15 || c === 5 || c === 20 ? WALL : FLOOR;
    return known;
  };

  it('lays masonry round an added wall and takes it away again', () => {
    const before = open();
    const after = before.slice();
    after[at(12, 10)] = WALL;
    const near = (l: ReturnType<typeof layout>) => l.faces.filter((f) => f.cell === at(12, 10)).length;
    const a = layout(before);
    const b = layout(after, a);
    expect(near(a)).toBe(0);
    expect(near(b)).toBe(4);
    expect(near(layout(before, b))).toBe(0);
    expect(layout(before, b).blocks.length).toBe(a.blocks.length);
  });

  it('stops torch light at an added wall', () => {
    const known = open();
    const map = createLightMap();
    const torch: Source = { id: 't', x: 10.5 - 20, z: 10.5 - 15, height: 1.7, colour: new THREE.Color(1, 1, 1), power: 1, radius: 6 };
    const behind = () => {
      // The texel two cells east of the torch.
      const data_ = map.light.image.data as Uint16Array;
      const w = (COLS + 6) * 8;
      const i = Math.floor((12.5 - 20 + (COLS + 6) / 2) * 8);
      const j = Math.floor((10.5 - 15 + (ROWS + 6) / 2) * 8);
      return THREE.DataUtils.fromHalfFloat(data_[(j * w + i) * 4]!);
    };
    map.setKnown(known);
    map.bake([torch]);
    const lit = behind();
    expect(lit).toBeGreaterThan(0.05);
    known[at(11, 10)] = WALL;
    map.setKnown(known);
    map.bake([torch]);
    expect(behind()).toBeLessThan(lit * 0.2);
    map.dispose();
  });

  it('bakes the same light a piece at a time as all at once', () => {
    const known = open();
    const sources: Source[] = [8, 12, 17].map((c, i) => ({ id: `t${i}`, x: c - 20 + 0.5, z: -5 + i, height: 1.7, colour: new THREE.Color(1, 0.5, 0.2), power: 1 + i / 4, radius: 5 }));
    const whole = createLightMap();
    whole.setKnown(known);
    expect(whole.bake(sources)).toBe(true);
    const slow = createLightMap();
    slow.setKnown(known);
    expect(slow.bake(sources, 1)).toBe(false);
    slow.bake(sources, 1);
    expect(slow.bake(sources, 1)).toBe(true);
    expect(slow.light.image.data).toEqual(whole.light.image.data);
    expect(slow.from.image.data).toEqual(whole.from.image.data);
    // Taking one away again leaves what a fresh bake would.
    slow.bake(sources.slice(1));
    const two = createLightMap();
    two.setKnown(known);
    two.bake(sources.slice(1));
    expect(slow.light.image.data).toEqual(two.light.image.data);
  });

  it('dissolves only the rock that changed shape', () => {
    const before = open();
    const after = before.slice();
    after[at(20, 10)] = FLOOR;
    const changed = changedRock(rockPlan(before), rockPlan(after));
    expect(changed.has(at(20, 10))).toBe(true);
    expect(changed.has(at(5, 10))).toBe(false);
  });

  it('takes a changed cell through the walls module', () => {
    const walls = createWalls(fakeAssets());
    walls.setKnown(open());
    walls.settle();
    const faces = () => walls.plan.faces.length;
    const before = faces();
    walls.setCell(12, 10, true, 'instant');
    walls.settle();
    expect(faces()).toBe(before + 4);
    walls.setCell(12, 10, false, 'instant');
    walls.settle();
    expect(faces()).toBe(before);
    walls.dispose();
  });
});

describe('newly revealed ground', () => {
  it('eases in instead of popping', () => {
    const fog = createFog();
    const known = seenFromStart(maze(81));
    fog.setKnown(0, known);
    fog.reveal();
    const soft = () => fog.soft.image.data as Uint8Array;
    const sum = () => soft().reduce((a, b) => a + b, 0);
    fog.update(0.05);
    const early = sum();
    fog.update(0.05);
    expect(early).toBeGreaterThan(0);
    expect(sum()).toBeGreaterThan(early);
    fog.settle();
    const full = sum();
    expect(full).toBeGreaterThan(early * 2);
    fog.update(1);
    expect(sum()).toBe(full);
    fog.dispose();
  });
});

describe('disposal', () => {
  it('frees a geometry it has outgrown', () => {
    const soup = createSoup(new THREE.MeshBasicMaterial());
    const freed: THREE.BufferGeometry[] = [];
    const watch = () => soup.mesh.geometry.addEventListener('dispose', function (this: void, e) {
      freed.push(e.target as THREE.BufferGeometry);
    });
    watch();
    const first = soup.mesh.geometry;
    const small = { cell: 0, solid: cellRock(0, COVER) };
    soup.write(Array.from({ length: 40 }, () => small));
    expect(freed).toEqual([first]);
    watch();
    const second = soup.mesh.geometry;
    soup.write([small]);
    expect(soup.mesh.geometry).toBe(second);
    soup.dispose();
    expect(freed).toEqual([first, second]);
  });

  it('frees every geometry the walls made', () => {
    const walls = createWalls(fakeAssets());
    const known = seenFromStart(maze(81));
    walls.setKnown(known);
    walls.settle();
    const geometries = new Set<THREE.BufferGeometry>();
    walls.object.traverse((o) => o instanceof THREE.Mesh && geometries.add(o.geometry));
    let freed = 0;
    for (const g of geometries) g.addEventListener('dispose', () => freed++);
    walls.dispose();
    expect(freed).toBe(geometries.size);
  });
});

describe('tiers', () => {
  const run = (quality: ReturnType<typeof createQuality>, fps: number, seconds: number) => {
    for (let i = 0; i < fps * seconds; i++) quality.sample(1 / fps);
  };

  it('steps down when slow, waits to climb, and waits longer after a climb that did not hold', () => {
    const quality = createQuality({ setPixelRatio() {} });
    run(quality, 30, 2.1);
    expect(quality.tier).toBe(1);
    run(quality, 60, 5);
    expect(quality.tier).toBe(1);
    run(quality, 60, 6);
    expect(quality.tier).toBe(0);
    run(quality, 30, 2.1);
    expect(quality.tier).toBe(1);
    run(quality, 60, 12);
    expect(quality.tier).toBe(1);
    run(quality, 60, 10);
    expect(quality.tier).toBe(0);
  });
});

describe('explorers', () => {
  it('stand apart when they share a spot, and not when they do not', () => {
    const same = [0, 1, 2, 3].map(() => ({ x: 2, z: 3 }));
    const placed = spread(same, () => true);
    for (let i = 0; i < 4; i++)
      for (let j = i + 1; j < 4; j++) expect(Math.hypot(placed[i]!.x - placed[j]!.x, placed[i]!.z - placed[j]!.z)).toBeGreaterThan(1.1);
    for (const p of placed) expect(Math.hypot(p.x - 2, p.z - 3)).toBeLessThan(1);
    const apart = [{ x: 0, z: 0 }, { x: 5, z: 0 }];
    expect(spread(apart, () => true)).toEqual(apart);
  });

  it('hold back their light only when crowded', () => {
    expect(share({ x: 0, z: 0 }, [{ x: 4, z: 0 }])).toBe(1);
    expect(share({ x: 0, z: 0 }, [{ x: 1, z: 0 }, { x: 0, z: 1 }, { x: 1, z: 1 }])).toBeLessThan(0.5);
  });

  it('turn the walk by the ground covered, so feet do not slide', () => {
    expect(strideStep(0.25, 0.55, 1.1)).toBeCloseTo(0.75);
    expect(strideStep(0.9, 0.22, 1.1)).toBeCloseTo(0.1);
  });
});

describe('shaders', () => {
  it('never gives smoothstep its edges the wrong way round', () => {
    // GLSL leaves that undefined, and another machine may draw something else.
    const found: string[] = [];
    for (const source of Object.values(import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>))
      for (const [text, a, b] of source.matchAll(/smoothstep\((-?[\d.]+),\s*(-?[\d.]+),/g)) if (Number(a) >= Number(b)) found.push(text);
    expect(found.sort()).toEqual([]);
  });
});
