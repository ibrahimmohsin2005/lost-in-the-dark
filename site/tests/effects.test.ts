/** Dropped and smashed walls on screen: what moves, and what must never show. */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankKnown, FLOOR, UNKNOWN, WALL, type Known } from '../src/dungeon/known';
import { COLS, ROWS } from '../src/engine/grid';
import { Race } from '../src/engine/race';
import { Explorer, World } from '../src/engine/world';
import type { Policy } from '../src/engine/policy';
import { createStuckWatch, refused } from '../src/ui/sabotage';
import { fakePage, makeDungeon } from './fake-dungeon';

const at = (c: number, r: number) => r * COLS + c;
/** Floor on the left half of the board, nothing known on the right. */
const half = (): Known => {
  const known = blankKnown();
  for (let r = 1; r < ROWS - 1; r++) for (let c = 1; c < 20; c++) known[at(c, r)] = FLOOR;
  return known;
};
type Dungeon = ReturnType<typeof makeDungeon>['dungeon'];
const set = (known = half()) => {
  const made = makeDungeon();
  made.dungeon.fog.setKnown(0, known);
  made.dungeon.settle();
  return made;
};
const run = (dungeon: Dungeon, seconds: number) => {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) dungeon.update(1 / 60);
};
const block = (dungeon: Dungeon, c: number, r: number) => [0, 1, COLS, COLS + 1].map((d) => dungeon.walls.built[at(c, r) + d]);
const quiet = { falling: 0, chunks: 0, dust: 0, flash: 0, shake: 0 };

const calm = (on: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: on && query.includes('reduce') }));

beforeEach(() => {
  fakePage();
  calm(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a dropped wall', () => {
  it('falls for 450 ms and then stands, with dust, a flash and a shake', () => {
    const { dungeon } = set();
    dungeon.effects.drop(8, 8);
    run(dungeon, 0.3);
    expect(dungeon.effects.stats()).toMatchObject({ falling: 1, dust: 0, flash: 0, shake: 0 });
    expect(block(dungeon, 8, 8)).toEqual([FLOOR, FLOOR, FLOOR, FLOOR]);
    // Where the explorers may be drawn knows of it at once.
    expect(dungeon.fog.known[at(8, 8)]).toBe(WALL);
    run(dungeon, 0.18);
    const struck = dungeon.effects.stats();
    expect(struck.dust).toBeGreaterThan(20);
    expect(struck.flash).toBeGreaterThan(0.3);
    expect(struck.shake).toBeGreaterThan(0);
    run(dungeon, 0.2);
    expect(block(dungeon, 8, 8)).toEqual([WALL, WALL, WALL, WALL]);
    expect(dungeon.effects.stats().falling).toBe(0);
    run(dungeon, 3);
    expect(dungeon.effects.stats()).toEqual(quiet);
    dungeon.dispose();
  });

  it('smashed while it falls ends as floor; dropped again after a smash ends as wall', () => {
    const { dungeon } = set();
    dungeon.effects.drop(8, 8);
    run(dungeon, 0.2);
    dungeon.effects.smash(8, 8);
    expect(dungeon.effects.stats().falling).toBe(0);
    expect(dungeon.effects.stats().chunks).toBeGreaterThan(0);
    run(dungeon, 1);
    expect(block(dungeon, 8, 8)).toEqual([FLOOR, FLOOR, FLOOR, FLOOR]);
    dungeon.effects.drop(8, 8);
    run(dungeon, 1);
    dungeon.effects.smash(8, 8);
    dungeon.effects.drop(8, 8);
    run(dungeon, 1);
    expect(block(dungeon, 8, 8)).toEqual([WALL, WALL, WALL, WALL]);
    expect(dungeon.effects.stats().falling).toBe(0);
    dungeon.dispose();
  });
});

describe('a smashed wall', () => {
  it('is gone at once and breaks into at most 24 pieces, which fade', () => {
    const { dungeon } = set();
    dungeon.effects.drop(8, 8);
    run(dungeon, 3);
    dungeon.effects.smash(8, 8);
    run(dungeon, 0.05);
    expect(block(dungeon, 8, 8)).toEqual([FLOOR, FLOOR, FLOOR, FLOOR]);
    const { chunks, dust } = dungeon.effects.stats();
    expect(chunks).toBeGreaterThan(12);
    expect(chunks).toBeLessThanOrEqual(24);
    expect(dust).toBeGreaterThan(0);
    run(dungeon, 3);
    expect(dungeon.effects.stats()).toEqual(quiet);
    dungeon.dispose();
  });
});

describe('ground nobody has seen', () => {
  it('shows nothing at all, whether or not the edit changed anything', () => {
    for (const edit of ['drop', 'smash'] as const) {
      const { dungeon } = set();
      dungeon.effects[edit](28, 8);
      for (let i = 0; i < 40; i++) {
        dungeon.update(1 / 60);
        expect(dungeon.effects.stats()).toEqual(quiet);
      }
      expect(block(dungeon, 28, 8)).toEqual([UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN]);
      dungeon.dispose();
    }
  });

  it('beside seen ground takes only the seen cells into the effect', () => {
    const { dungeon } = set();
    dungeon.effects.drop(19, 8); // columns 19 (seen) and 20 (not)
    run(dungeon, 1);
    expect(block(dungeon, 19, 8)).toEqual([WALL, UNKNOWN, WALL, UNKNOWN]);
    dungeon.dispose();
  });
});

it('many at once stay within their pools', () => {
  const { dungeon } = set();
  for (let i = 0; i < 40; i++) {
    const [c, r] = [2 + (i % 6) * 3, 2 + (Math.floor(i / 6) % 7) * 3];
    dungeon.effects[i % 3 === 2 ? 'smash' : 'drop'](c, r);
    run(dungeon, 0.1);
    const { chunks, dust } = dungeon.effects.stats();
    expect(chunks).toBeLessThanOrEqual(192);
    expect(dust).toBeLessThanOrEqual(200);
  }
  run(dungeon, 4);
  expect(dungeon.effects.stats()).toEqual(quiet);
  dungeon.dispose();
});

it('with reduced motion nothing falls, flies or shakes', () => {
  calm(true);
  const { dungeon } = set();
  dungeon.effects.drop(8, 8);
  expect(dungeon.effects.stats()).toMatchObject({ falling: 0, shake: 0 });
  run(dungeon, 0.1);
  expect(block(dungeon, 8, 8)).toEqual([WALL, WALL, WALL, WALL]);
  dungeon.effects.smash(8, 8);
  expect(dungeon.effects.stats()).toMatchObject({ chunks: 0, shake: 0, flash: 0 });
  dungeon.dispose();
});

it('the lower tiers shed the dust and keep the stone', () => {
  const { dungeon } = set();
  dungeon.setTier(2);
  dungeon.effects.drop(8, 8);
  run(dungeon, 0.5);
  expect(dungeon.effects.stats().dust).toBe(0);
  dungeon.dispose();
});

it('frees everything it made', () => {
  const made = makeDungeon();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  made.stage.scene.getObjectByName('effects')!.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    geometries.add(o.geometry);
    materials.add(o.material as THREE.Material);
  });
  expect(geometries.size).toBeGreaterThan(3);
  let freed = 0;
  for (const thing of [...geometries, ...materials]) thing.addEventListener('dispose', () => freed++);
  made.dungeon.dispose();
  expect(freed).toBe(geometries.size + materials.size);
});

describe('the marker', () => {
  const runners = [{ x: 8 * 16, y: 8 * 16 }];
  it('is refused for a drop beside an explorer and on the outer wall, not for a smash beside one', () => {
    expect(refused('drop', 8, 8, runners)).toBe(true);
    expect(refused('drop', 20, 8, runners)).toBe(false);
    expect(refused('smash', 8, 8, runners)).toBe(false);
    expect(refused('smash', 0, 8, runners)).toBe(true);
  });
});

it('a stuck explorer gets hotter with each pass, and cools when it breaks out', () => {
  const watch = createStuckWatch();
  expect(watch.heat(false, 1)).toBe(0);
  const first = watch.heat(true, 0);
  const second = watch.heat(true, 1);
  const third = watch.heat(true, 1);
  expect(first).toBeGreaterThan(0);
  expect(second).toBeGreaterThan(first);
  expect(third).toBeGreaterThan(second);
  for (let i = 0; i < 20; i++) watch.heat(true, 1);
  expect(watch.heat(true, 1)).toBe(1);
  expect(watch.heat(false, 1)).toBe(0);
  expect(watch.heat(true, 0)).toBe(first);
});

describe('an explorer noticing', () => {
  const cells = () => {
    const out = new Uint8Array(COLS * ROWS);
    for (let r = 2; r <= 9; r++) out.fill(1, r * COLS + 2, r * COLS + 30);
    return out;
  };
  const stay: Policy = { scores: async (g) => new Float32Array(g.neighbours.length), choose: async (g) => g.neighbours[0]! };
  const noticed = (events: { type: string }[]) => events.filter((e) => e.type === 'notice').length;

  it('is said when it sees an edit, and not when nobody has looked there', async () => {
    const race = new Race({ cells: cells(), start: { c: 3, r: 3 } }, { ariadne: stay }, { announce: true });
    race.drain();
    race.edit('drop', 26, 5); // far beyond its sight
    expect(noticed(race.drain())).toBe(0);
    race.edit('drop', 5, 5);
    expect(noticed(race.drain())).toBe(1);
    race.edit('smash', 5, 5);
    expect(noticed(race.drain())).toBe(1);
  });
});

it('an explorer that comes back to a changed place learns of it as it arrives', () => {
  const cells = new Uint8Array(COLS * ROWS);
  for (let r = 2; r <= 9; r++) cells.fill(1, r * COLS + 2, r * COLS + 30);
  const world = new World({ cells, start: { c: 3, r: 3 } });
  const idle: Policy = { scores: async (g) => new Float32Array(g.neighbours.length), choose: async (g) => g.neighbours[0]! };
  const explorer = new Explorer('ariadne', world, [56, 56], idle);
  expect(explorer.arrive([72, 56])).toBe(false);
  world.edit('drop', 5, 5);
  expect(explorer.arrive([56, 56])).toBe(true);
});

describe('the stonework while a wall falls', () => {
  /** Runs the dungeon and counts the times its stone was laid afresh. */
  const laid = (dungeon: Dungeon, seconds: number) => {
    let times = 0;
    for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
      const before = dungeon.walls.plan;
      dungeon.update(1 / 60);
      if (dungeon.walls.plan !== before) times++;
    }
    return times;
  };

  it('is not touched during the fall, and is laid once when the wall lands', () => {
    const { dungeon } = set();
    const step = vi.spyOn(dungeon.walls, 'step');
    dungeon.effects.drop(8, 8);
    expect(laid(dungeon, 0.43)).toBe(0);
    expect(step.mock.results.filter((r) => r.value)).toEqual([]);
    expect(laid(dungeon, 0.6)).toBe(1);
    expect(block(dungeon, 8, 8)).toEqual([WALL, WALL, WALL, WALL]);
    dungeon.dispose();
  });

  it('still makes a change that was already due when the wall was dropped', () => {
    const { dungeon } = set();
    dungeon.effects.drop(12, 12);
    run(dungeon, 2);
    dungeon.effects.smash(12, 12);
    dungeon.effects.drop(8, 8);
    expect(laid(dungeon, 0.4)).toBe(1);
    expect(block(dungeon, 12, 12)).toEqual([FLOOR, FLOOR, FLOOR, FLOOR]);
    expect(block(dungeon, 8, 8)).toEqual([FLOOR, FLOOR, FLOOR, FLOOR]);
    expect(laid(dungeon, 0.6)).toBe(1);
    expect(block(dungeon, 8, 8)).toEqual([WALL, WALL, WALL, WALL]);
    dungeon.dispose();
  });
});

it('the bloom round a strike lights no ground nobody has seen', () => {
  const made = makeDungeon();
  const blaze: THREE.ShaderMaterial[] = [];
  made.stage.scene.getObjectByName('effects')!.traverse((o) => {
    const material = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
    if (material?.depthTest === false) blaze.push(material);
  });
  expect(blaze).toHaveLength(1);
  expect(blaze[0]!.fragmentShader).toContain('a *= smoothstep(0.05, 0.6, knownAt(');
  expect(blaze[0]!.uniforms.uSoft).toBeDefined();
  made.dungeon.dispose();
});

it('draws nothing while its shaders are built as the race opens', () => {
  const { dungeon, stage } = set(blankKnown());
  const fresh = makeDungeon();
  fresh.dungeon.update(1 / 60);
  const drawn: number[][] = [];
  const matrix = new THREE.Matrix4();
  fresh.stage.scene.getObjectByName('effects')!.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh) || !o.visible || !o.count) return;
    o.getMatrixAt(0, matrix);
    drawn.push(matrix.elements.slice(0, 11));
  });
  expect(drawn.length).toBeGreaterThan(0);
  for (const elements of drawn) expect(elements.every((v) => v === 0)).toBe(true);
  fresh.dungeon.dispose();
  dungeon.dispose();
  void stage;
});

describe('an explorer that meets a change at the moment it decides or is set free', () => {
  const room = () => {
    const cells = new Uint8Array(COLS * ROWS);
    for (let r = 2; r <= 9; r++) cells.fill(1, r * COLS + 2, r * COLS + 30);
    return { cells, start: { c: 3, r: 3 } };
  };
  /** Goes as far east as it is offered. */
  const east: Policy = {
    scores: async (g) => Float32Array.from(g.neighbours, (n) => g.nodes[2 * n]! * 1000 - Math.abs(g.nodes[2 * n + 1]! - g.nodes[2 * g.current + 1]!)),
    choose: async (g) => g.neighbours[0]!,
  };
  const noticed = (events: { type: string }[]) => events.filter((e) => e.type === 'notice').length;

  it('says so when it walks into a dropped wall it did not know of', async () => {
    const race = new Race(room(), { ariadne: east });
    // Put there without its seeing, as a wall met again out of sight is.
    (race as unknown as { world: World }).world.edit('drop', 5, 3);
    const events = await race.tick(1);
    expect(events.map((e) => e.type)).toContain('refused');
    expect(noticed(events)).toBe(1);
  });

  it('says so when a smash it cannot see lets it set off again', async () => {
    const race = new Race(room(), { ariadne: east });
    await race.tick(16);
    race.drain();
    const [runner] = (race as unknown as { runners: { segment: { held: boolean } }[] }).runners;
    runner!.segment.held = true;
    race.edit('drop', 26, 5); // far beyond its sight
    expect(runner!.segment.held).toBe(false);
    expect(noticed(race.drain())).toBe(1);
  });
});
