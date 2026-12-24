import data from '../public/data/gallery.json';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSense } from '../src/demo/sense';
import { blankKnown, FLOOR, UNKNOWN, WALL } from '../src/dungeon/known';
import { MAP_X, MAP_Z, PER_UNIT } from '../src/dungeon/lightmap';
import { COLS, decode, ROWS, type GalleryMaze, type Maze } from '../src/engine/grid';
import { LIT_H, LIT_W } from '../src/scene/lights';
import { spread } from '../src/scene/robots';
import { fakePage, fakeStage, makeDungeon, uniforms, type FakeElement } from './fake-dungeon';

const gallery = data as GalleryMaze[];
const maze = (id: number) => decode(gallery.find((m) => m.id === id)!.code);
const at = (c: number, r: number) => r * COLS + c;
const floor = () => blankKnown().fill(FLOOR);
/** A walled room with floor inside. */
const room = () => {
  const known = blankKnown();
  for (let r = 5; r <= 15; r++) for (let c = 5; c <= 20; c++) known[at(c, r)] = r === 5 || r === 15 || c === 5 || c === 20 ? WALL : FLOOR;
  return known;
};
const run = (dungeon: ReturnType<typeof makeDungeon>['dungeon'], frames: number, dt = 1 / 30) => {
  for (let i = 0; i < frames; i++) dungeon.update(dt);
};
const facesAt = (dungeon: ReturnType<typeof makeDungeon>['dungeon'], c: number, r: number) => dungeon.walls.plan.faces.filter((f) => f.cell === at(c, r)).length;

beforeEach(fakePage);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('C1 the explorers own light', () => {
  /** Where the brightness of the flame light lies, near a given spot. */
  const centre = (x: number, z: number) => {
    const map = uniforms.uFlameL.value as THREE.DataTexture;
    const texels = map.image.data as Uint16Array;
    const w = MAP_X * PER_UNIT;
    let sum = 0, sx = 0;
    const ci = Math.round((x + MAP_X / 2) * PER_UNIT);
    const cj = Math.round((z + MAP_Z / 2) * PER_UNIT);
    for (let j = Math.max(0, cj - 45); j < Math.min(MAP_Z * PER_UNIT, cj + 45); j++)
      for (let i = Math.max(0, ci - 60); i < Math.min(w, ci + 60); i++) {
        const k = (j * w + i) * 4;
        const v = THREE.DataUtils.fromHalfFloat(texels[k]!) + THREE.DataUtils.fromHalfFloat(texels[k + 1]!) + THREE.DataUtils.fromHalfFloat(texels[k + 2]!);
        sum += v;
        sx += v * ((i + 0.5) / PER_UNIT - MAP_X / 2);
      }
    return sx / sum;
  };

  it('stays within half a cell of all four walkers at 30 frames a second', () => {
    const { dungeon } = makeDungeon();
    const known = floor();
    dungeon.fog.setKnown(0, known);
    const starts = [[-14, -9], [2, -9], [-14, 9], [2, 9]] as const;
    const pose = (t: number) => dungeon.robots.forEach((r, i) => r.setPose((starts[i]![0] + 2.6 * t + COLS / 2) * 16, (starts[i]![1] + ROWS / 2) * 16, 0));
    pose(0);
    dungeon.settle();
    let worst = 0;
    for (let frame = 1; frame <= 90; frame++) {
      // A reveal every 0.2 s, so rebuilding goes on as in a race.
      if (frame % 6 === 0) {
        known[at(39, (frame / 6) % ROWS)] = WALL;
        dungeon.fog.setKnown(0, known);
      }
      pose(frame / 30);
      dungeon.update(1 / 30);
      if (frame > 30) for (const r of dungeon.robots) worst = Math.max(worst, Math.abs(r.object.position.x - centre(r.object.position.x, r.object.position.z)));
    }
    expect(worst).toBeLessThan(0.5);
    dungeon.dispose();
  });
});

describe('I1 the newest observation of a cell wins', () => {
  it('takes a removed wall down though another explorer remembers it', () => {
    const { dungeon } = makeDungeon();
    const a = room();
    a[at(12, 10)] = WALL;
    dungeon.fog.setKnown(0, a);
    dungeon.fog.setKnown(1, a);
    dungeon.settle();
    expect(facesAt(dungeon, 12, 10)).toBe(4);
    const later = a.slice();
    later[at(12, 10)] = FLOOR;
    dungeon.fog.setKnown(1, later);
    // The first explorer goes on reporting its old memory.
    a[at(21, 10)] = FLOOR;
    dungeon.fog.setKnown(0, a);
    run(dungeon, 60);
    expect(dungeon.walls.built[at(12, 10)]).toBe(FLOOR);
    expect(facesAt(dungeon, 12, 10)).toBe(0);
    dungeon.dispose();
  });

  it('holds for whichever explorers are being shown', () => {
    const { dungeon } = makeDungeon();
    const a = blankKnown();
    a[at(8, 8)] = WALL;
    dungeon.fog.setKnown(0, a);
    const b = blankKnown();
    b[at(8, 8)] = FLOOR;
    dungeon.fog.setKnown(1, b);
    expect(dungeon.fog.known[at(8, 8)]).toBe(FLOOR);
    dungeon.fog.setView([1, 0, 0, 0]);
    expect(dungeon.fog.known[at(8, 8)]).toBe(WALL);
    dungeon.fog.setView([1, 1, 1, 1]);
    expect(dungeon.fog.known[at(8, 8)]).toBe(FLOOR);
    dungeon.dispose();
  });
});

/** Everything the scene made from what it was told. */
function sceneData(dungeon: ReturnType<typeof makeDungeon>['dungeon']) {
  const meshes: unknown[] = [];
  dungeon.walls.object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const count = o instanceof THREE.InstancedMesh ? o.count : undefined;
    meshes.push({
      count,
      range: o.geometry.drawRange.count,
      matrices: o instanceof THREE.InstancedMesh ? [...o.instanceMatrix.array.slice(0, o.count * 16)] : undefined,
      positions: count === undefined ? [...o.geometry.getAttribute('position').array.slice(0, Math.min(o.geometry.drawRange.count, o.geometry.getAttribute('position').count) * 3)] : undefined,
    });
  });
  const pixels = (u: { value: unknown }) => [...((u.value as THREE.DataTexture).image.data as Uint8Array)];
  return { meshes, plan: dungeon.walls.plan, field: pixels(uniforms.uField), soft: pixels(uniforms.uSoft), torches: pixels(uniforms.uTorchL), flames: pixels(uniforms.uFlameL) };
}

/** Cells no light ever fell on, nor on any cell beside them, changed in every way they can be. */
function flipUnseen(m: Maze, lit: Uint8Array) {
  const seen = new Uint8Array(COLS * ROWS);
  for (let j = 0; j < LIT_H; j++) for (let i = 0; i < LIT_W; i++) if (lit[j * LIT_W + i]) seen[at(Math.floor((i * COLS) / LIT_W), Math.floor((j * ROWS) / LIT_H))] = 1;
  const other: Maze = { cells: m.cells.slice(), start: m.start };
  let changed = 0;
  for (let r = 1; r < ROWS - 1; r++)
    for (let c = 1; c < COLS - 1; c++) {
      let near = false;
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) near ||= !!seen[at(c + x, r + y)];
      if (near) continue;
      other.cells[at(c, r)] ^= 1;
      changed++;
    }
  return { other, changed };
}

/**
 * The dungeon puts some work off after a frame that took over 1 ms. Tests that
 * compare two scenes part way through give it a clock, so both put off the same.
 */
type Clock = () => number;
const useClock = (clock: Clock) => vi.spyOn(performance, 'now').mockImplementation(clock);
/** No frame ever looks slow. */
const still: Clock = () => 0;

describe('I2 the undiscovered layout never leaks', () => {
  beforeEach(() => void useClock(still));
  /** Four places an explorer passes, each seen and built on top of the one before. */
  const history = (m: Maze) => [[1, 1], [3, 1], [3, 3], [1, 3]].map(([x, y]) => ({ x: (m.start.c + x!) * 16, y: (m.start.r + y!) * 16 }));

  it.each([1, 81, 101, 120])('maze %i: two mazes that differ only out of sight give one scene, step by step', async (id) => {
    const { look } = await import('../src/demo/sense');
    const m = maze(id);
    const lit = new Uint8Array(LIT_W * LIT_H);
    for (const spot of history(m)) look(m, [spot])[0]!.forEach((v, i) => (lit[i]! |= v));
    const { other, changed } = flipUnseen(m, lit);
    expect(changed).toBeGreaterThan(300);
    const build = (x: Maze) => {
      const { dungeon } = makeDungeon();
      const sense = createSense(1);
      const out = history(m).map((spot) => {
        sense.look(x, [spot]);
        dungeon.fog.setKnown(0, sense.known[0]!);
        dungeon.robots.forEach((r) => r.setPose(spot.x, spot.y, 0));
        run(dungeon, 8);
        return sceneData(dungeon);
      });
      dungeon.dispose();
      return { out, known: sense.known[0]! };
    };
    const a = build(m);
    const b = build(other);
    expect(b.known).toEqual(a.known);
    expect(b.out).toEqual(a.out);
  });

  it('keeps the maze itself out of the scene and the dungeon', () => {
    const sources = import.meta.glob(['../src/scene/**/*.ts', '../src/dungeon/**/*.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(15);
    const found: string[] = [];
    for (const [file, text] of Object.entries(sources)) {
      // lights.ts computes what a sensor reaches: the caller's side, and nothing in the scene uses its input.
      if (file.endsWith('/scene/lights.ts')) continue;
      for (const [line] of text.matchAll(/^import[^;]*;/gm)) if (/\bMaze\b|GalleryMaze|toPixels|\bdecode\b|gallery|\/demo\/|computeLit/.test(line)) found.push(`${file}: ${line}`);
      if (/gallery\.json/.test(text)) found.push(`${file}: reads the gallery`);
    }
    expect(found).toEqual([]);
  });
});

describe('the clock changes only when things are built, never what', () => {
  /** Every frame looks slow. */
  const slow = (): Clock => {
    let t = 0;
    return () => (t += 10);
  };
  /** Slow one time in three, in a fixed order. */
  const uneven = (seed: number): Clock => {
    let t = 0;
    return () => (t += (seed = (seed * 48271) % 2147483647) % 3 ? 0.01 : 5);
  };

  it('finishes with one and the same scene on a fast, a slow and an uneven machine', () => {
    const m = maze(120);
    const build = (clock: Clock) => {
      useClock(clock);
      const { dungeon } = makeDungeon();
      const sense = createSense(1);
      const out = [[1, 1], [3, 1], [3, 3], [1, 3]].map(([x, y]) => {
        const spot = { x: (m.start.c + x!) * 16, y: (m.start.r + y!) * 16 };
        sense.look(m, [spot]);
        dungeon.fog.setKnown(0, sense.known[0]!);
        dungeon.robots.forEach((r) => r.setPose(spot.x, spot.y, 0));
        run(dungeon, 240); // long enough for everything put off to be done
        return sceneData(dungeon);
      });
      dungeon.dispose();
      return out;
    };
    const fast = build(still);
    for (const clock of [slow(), uneven(1), uneven(99)]) expect(build(clock)).toEqual(fast);
  }, 60_000);
});

describe('I3 a wall set by hand (R21)', () => {
  it('changes a known cell at once and stays through other news', () => {
    const { dungeon } = makeDungeon();
    const a = room();
    dungeon.fog.setKnown(0, a);
    dungeon.settle();
    dungeon.walls.setCell(12, 10, true, 'instant');
    run(dungeon, 4);
    expect(facesAt(dungeon, 12, 10)).toBe(4);
    a[at(21, 10)] = FLOOR;
    dungeon.fog.setKnown(0, a);
    run(dungeon, 8);
    expect(facesAt(dungeon, 12, 10)).toBe(4);
    expect(dungeon.fog.known[at(12, 10)]).toBe(WALL);
    // Until a newer observation says otherwise.
    const later = a.slice();
    later[at(12, 10)] = WALL;
    dungeon.fog.setKnown(0, later);
    later[at(12, 10)] = FLOOR;
    dungeon.fog.setKnown(0, later);
    run(dungeon, 8);
    expect(facesAt(dungeon, 12, 10)).toBe(0);
    dungeon.dispose();
  });

  it('draws nothing on an unknown cell, and shows it when an explorer discovers it', () => {
    const { dungeon } = makeDungeon();
    const a = room();
    dungeon.fog.setKnown(0, a);
    dungeon.settle();
    const before = sceneData(dungeon);
    dungeon.walls.setCell(30, 20, true, 'instant');
    dungeon.walls.settle();
    run(dungeon, 4);
    expect(dungeon.walls.built[at(30, 20)]).toBe(UNKNOWN);
    expect(dungeon.fog.known[at(30, 20)]).toBe(UNKNOWN);
    dungeon.settle();
    const after = sceneData(dungeon);
    expect(after.meshes).toEqual(before.meshes);
    expect(after.field).toEqual(before.field);
    for (let r = 19; r <= 21; r++) for (let c = 29; c <= 31; c++) a[at(c, r)] = FLOOR;
    a[at(30, 20)] = WALL;
    dungeon.fog.setKnown(0, a);
    run(dungeon, 8);
    expect(facesAt(dungeon, 30, 20)).toBe(4);
    dungeon.dispose();
  });
});

describe('m1 follow-ups under constant rebuilding', () => {
  it('still lifts the darkness and lights new torches', () => {
    const { dungeon } = makeDungeon();
    dungeon.settle();
    const known = blankKnown();
    const soft = () => (uniforms.uSoft.value as THREE.DataTexture).image.data as Uint8Array;
    const torches = () => ((uniforms.uTorchL.value as THREE.DataTexture).image.data as Uint16Array).reduce((n, v) => n + v, 0);
    const dark = torches();
    const rows = room();
    for (let frame = 0; frame < 120; frame++) {
      // Something new every single frame.
      known.set(rows);
      for (let k = 0; k <= frame; k++) known[at(22 + (k % 16), 2 + Math.floor(k / 16))] = FLOOR;
      dungeon.fog.setKnown(0, known);
      dungeon.update(1 / 10);
    }
    expect(soft().reduce((n, v) => n + v, 0)).toBeGreaterThan(20000);
    expect(torches()).not.toBe(dark);
    dungeon.dispose();
  });
});

describe('m2 an explorer called stuck that still moves', () => {
  it('walks while ground is covered, and struggles once it stops', () => {
    const { dungeon } = makeDungeon();
    const robot = dungeon.robots[0]!;
    const bone = () => robot.object.getObjectByName('bone')!.position.y; // idle 0, walk 1, stuck 2
    robot.setState('stuck');
    let x = 200;
    for (let i = 0; i < 60; i++) {
      robot.setPose((x += 0.7), 200, 0);
      robot.update(1 / 60);
    }
    expect(bone()).toBeCloseTo(1, 1);
    for (let i = 0; i < 60; i++) robot.update(1 / 60);
    expect(bone()).toBeCloseTo(2, 1);
    dungeon.dispose();
  });
});

describe('m5 the rest of what the page relies on', () => {
  it('keeps name tags apart and words them by state', () => {
    const { dungeon, host, drawing } = makeDungeon();
    dungeon.robots.forEach((r) => r.setPose(320, 240, 0));
    dungeon.robots[0]!.setState('trapped');
    dungeon.robots[1]!.setState('stuck');
    drawing.forEach((draw) => draw());
    const tags = host.children[0]!.children as FakeElement[];
    const places = tags.map((t) => String(t.style.transform).match(/-?[\d.]+px/g)!.map(parseFloat));
    for (let i = 0; i < 4; i++)
      for (let j = i + 1; j < 4; j++) expect(Math.abs(places[i]![0]! - places[j]![0]!) >= 110 || Math.abs(places[i]![1]! - places[j]![1]!) >= 30).toBe(true);
    expect(tags.map((t) => (t.children[0] as FakeElement).textContent)).toEqual([' TRAPPED', ' STUCK', '', '']);
    expect(dungeon.robots[0]!.fire(1).colour.getHexString()).toBe('ff3b3b');
    dungeon.dispose();
  });

  it('hides what only a hidden explorer knows, and thins the mist by tier and at the end', () => {
    const { dungeon } = makeDungeon();
    dungeon.fog.setKnown(1, room());
    expect(dungeon.fog.known[at(8, 8)]).toBe(FLOOR);
    dungeon.fog.setView([1, 0, 0, 0]);
    expect(dungeon.fog.known.every((v) => v === UNKNOWN)).toBe(true);
    const layers = dungeon.fog.object.children as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[];
    for (const [tier, count] of [[0, 3], [1, 3], [2, 1], [4, 1], [0, 3]] as const) {
      dungeon.setTier(tier);
      expect(layers.filter((l) => l.visible).length).toBe(count);
    }
    const alpha = () => layers.map((l) => l.material.uniforms.uAlpha!.value as number);
    const full = alpha();
    dungeon.fog.burnAway();
    dungeon.fog.update(1);
    alpha().forEach((a, i) => expect(a).toBeLessThan(full[i]!));
    dungeon.fog.update(5);
    expect(alpha()).toEqual([0, 0, 0]);
    dungeon.dispose();
  });
});

describe('m6 a new race', () => {
  it('is a disposed dungeon and a new one, even in the middle of a rebuild', () => {
    const stage = fakeStage();
    const first = makeDungeon(stage);
    first.dungeon.fog.setKnown(0, room());
    first.dungeon.update(1 / 30);
    const geometries = new Set<THREE.BufferGeometry>();
    first.dungeon.walls.object.traverse((o) => o instanceof THREE.Mesh && geometries.add(o.geometry));
    let freed = 0;
    for (const g of geometries) g.addEventListener('dispose', () => freed++);
    first.dungeon.dispose();
    expect(freed).toBe(geometries.size);
    expect(stage.stage.scene.children).toHaveLength(0);
    expect(stage.drawing.size).toBe(0);
    const second = makeDungeon(stage);
    second.dungeon.settle();
    expect(second.dungeon.walls.built.every((v) => v === UNKNOWN)).toBe(true);
    second.dungeon.dispose();
  });
});

describe('leaving a shared spot', () => {
  const ways = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

  it('never lets two explorers overlap as they part, nor leaves floor', () => {
    for (const turn of [0, 1, 2, 3])
      for (const lag of [0, 0.3]) {
        const spots = [0, 1, 2, 3].map(() => ({ x: 0, z: 0 }));
        // A plus of corridors two cells wide each way from the start.
        const onFloor = (x: number, z: number) => Math.abs(x) <= 1 || Math.abs(z) <= 1;
        let drawn = spread(spots, onFloor);
        let closest = Infinity;
        for (let frame = 1; frame < 150; frame++) {
          const offsets = drawn.map((d, i) => ({ x: d.x - spots[i]!.x, z: d.z - spots[i]!.z }));
          spots.forEach((s, i) => {
            const [dx, dz] = ways[(i + turn) % 4]!;
            const gone = Math.max(0, frame / 60 - i * lag) * 2.6;
            s.x = dx * gone;
            s.z = dz * gone;
          });
          drawn = spread(spots, onFloor, offsets, 1 / 60);
          for (const p of drawn) expect(onFloor(p.x, p.z)).toBe(true);
          for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) closest = Math.min(closest, Math.hypot(drawn[i]!.x - drawn[j]!.x, drawn[i]!.z - drawn[j]!.z));
        }
        expect(closest).toBeGreaterThan(0.9);
        drawn.forEach((d, i) => expect(Math.hypot(d.x - spots[i]!.x, d.z - spots[i]!.z)).toBeLessThan(0.05));
      }
  });

  it('keeps them apart inside the dungeon too', () => {
    const { dungeon } = makeDungeon();
    dungeon.fog.setKnown(0, floor());
    const pose = (t: number) => dungeon.robots.forEach((r, i) => r.setPose((20 + ways[i]![0] * t * 2.6) * 16, (15 + ways[i]![1] * t * 2.6) * 16, 0));
    pose(0);
    dungeon.settle();
    let closest = Infinity;
    for (let frame = 1; frame < 90; frame++) {
      pose(frame / 60);
      dungeon.update(1 / 60);
      const at_ = dungeon.robots.map((r) => r.object.position);
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) closest = Math.min(closest, at_[i]!.distanceTo(at_[j]!));
    }
    expect(closest).toBeGreaterThan(0.9);
    dungeon.dispose();
  });
});

describe('a wall put back where it was last seen (R22)', () => {
  it('shows again when an explorer looks at it, though its report has not changed', () => {
    const { dungeon } = makeDungeon();
    const a = room();
    a[at(12, 10)] = WALL;
    dungeon.fog.setKnown(0, a);
    dungeon.settle();
    // Another sees it gone.
    const other = room();
    dungeon.fog.setKnown(1, other);
    expect(dungeon.fog.known[at(12, 10)]).toBe(FLOOR);
    const lit = new Uint8Array(COLS * ROWS);
    lit[at(12, 10)] = 1;
    dungeon.fog.setKnown(0, a, lit);
    expect(dungeon.fog.known[at(12, 10)]).toBe(WALL);
    dungeon.dispose();
  });
});

describe('a hand-set cell known only to a hidden explorer', () => {
  it('is remembered', () => {
    const { dungeon } = makeDungeon();
    const a = room();
    dungeon.fog.setKnown(1, a);
    dungeon.fog.setView([1, 0, 0, 0]);
    dungeon.walls.setCell(12, 10, true, 'instant');
    dungeon.fog.setView([1, 1, 1, 1]);
    expect(dungeon.fog.known[at(12, 10)]).toBe(WALL);
    dungeon.dispose();
  });
});

describe('a wall closing on where a figure was drawn', () => {
  it('slides it out without a leap, and never into the wall', () => {
    // Open floor that narrows to the middle lane beyond x = 2.
    const onFloor = (x: number, z: number) => z > -0.5 && z < (x < 2 ? 1.6 : 0.5);
    const spot = { x: 1.95, z: 0 };
    let drawn = [{ x: 1.95, z: 1.3 }];
    let worst = 0;
    for (let frame = 0; frame < 60; frame++) {
      const offsets = [{ x: drawn[0]!.x - spot.x, z: drawn[0]!.z - spot.z }];
      spot.x += 2 / 60;
      const before = drawn[0]!;
      drawn = spread([spot], onFloor, offsets, 1 / 60, [before]);
      expect(onFloor(drawn[0]!.x, drawn[0]!.z)).toBe(true);
      worst = Math.max(worst, Math.hypot(drawn[0]!.x - before.x, drawn[0]!.z - before.z));
    }
    expect(worst).toBeLessThan(0.25);
  });
});
