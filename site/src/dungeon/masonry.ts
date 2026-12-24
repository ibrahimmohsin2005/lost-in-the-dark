/** The dungeon itself: flagstones, laid stone walls, broken rock tops and the table edge. */
import * as THREE from 'three';
import { COLS, ROWS, type Maze } from '../engine/grid';
import type { Assets } from './assets';
import { inside, stream, WALL_H, type Block, type Layout } from './layout';
import { rockGeometry, ruins, slabs } from './rock';
import { dress, hiddenDepth } from './shade';
import { chamfered } from './stone';

const cellUv = (cell: number): [number, number] =>
  cell < 0 ? [-1, -1] : [((cell % COLS) + 0.5) / COLS, (Math.floor(cell / COLS) + 0.5) / ROWS];

/** How bright rock stays beside the unknown, so it runs into the cover over it. */
const DIM = 0.45;

function laid(list: Block[], stone: ReturnType<typeof chamfered>, material: THREE.Material, base: THREE.Color, spread: number, tints?: (b: Block) => THREE.Color) {
  const geometry = stone.geometry.clone();
  const mesh = new THREE.InstancedMesh(geometry, material, list.length);
  const cells = new Float32Array(list.length * 2);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tip = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const front = new THREE.Vector3(0, 0, 1);
  const colour = new THREE.Color();
  list.forEach((b, i) => {
    q.setFromAxisAngle(up, b.turn).multiply(tip.setFromAxisAngle(front, b.lean ?? 0));
    m.compose(new THREE.Vector3(b.x, b.y, b.z), q, new THREE.Vector3(...b.size));
    mesh.setMatrixAt(i, m);
    const warm = (b.tint * 7.31) % 1;
    colour.copy(tints?.(b) ?? base).multiplyScalar(1 - spread / 2 + spread * b.tint);
    colour.r *= 0.94 + warm * 0.14;
    colour.b *= 1.06 - warm * 0.16;
    mesh.setColorAt(i, colour);
    cells.set(cellUv(b.cell), i * 2);
  });
  geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = hiddenDepth();
  // The chamfered stone is drawn; a plain box stands in for it in the shadow pass.
  const draw = (range: { start: number; count: number }) => () => void geometry.setDrawRange(range.start, range.count);
  mesh.onBeforeShadow = draw(stone.shadow);
  mesh.onBeforeRender = draw(stone.seen);
  return mesh;
}

/** The discovered rock, and the dim cover over everything near the known that is not. */
function rock(maze: Maze, cells: Uint8Array, maps: Assets['maps']['rubble']) {
  const open = (c: number, r: number) => inside(c, r) && maze.cells[r * COLS + c] === 1;
  const shown = (c: number, r: number) => inside(c, r) && cells[r * COLS + c] === 1;
  const floorShown = (c: number, r: number) => shown(c, r) && open(c, r);
  const around = (c: number, r: number, test: (c: number, r: number) => boolean) =>
    [-1, 0, 1].some((y) => [-1, 0, 1].some((x) => test(c + x, r + y)));
  const at = (cell: number) => [cell % COLS, Math.floor(cell / COLS)] as const;

  const known = slabs().filter(({ cell }) => shown(...at(cell)) && !open(...at(cell)));
  const solid = rockGeometry(
    known,
    (cell) => {
      const [c, r] = at(cell);
      return {
        // Beside a room it stays under the capstones, so the walls read.
        top: around(c, r, open) ? WALL_H + 0.04 : WALL_H + 0.5,
        inset: [open(c - 1, r) ? 0.24 : 0, open(c + 1, r) ? 0.24 : 0, open(c, r - 1) ? 0.24 : 0, open(c, r + 1) ? 0.24 : 0],
      };
    },
  );

  // The cover uses only what is known: which cells are shown, and where known floor lies.
  const far = new Float32Array(COLS * ROWS).fill(9);
  for (let i = 0; i < far.length; i++) {
    const [c, r] = at(i);
    for (let y = -4; y <= 4; y++)
      for (let x = -4; x <= 4; x++) if (shown(c + x, r + y)) far[i] = Math.min(far[i]!, Math.hypot(x, y));
  }
  // And how far each cell lies from known floor, where the cover must not stand like a wall.
  const fromFloor = new Float32Array(COLS * ROWS).fill(4);
  for (let i = 0; i < fromFloor.length; i++) {
    const [c, r] = at(i);
    for (let y = -3; y <= 3; y++)
      for (let x = -3; x <= 3; x++) if (floorShown(c + x, r + y)) fromFloor[i] = Math.min(fromFloor[i]!, Math.hypot(x, y));
  }
  /** Smoothly between the cell centres. */
  const sample = (field: Float32Array, x: number, z: number) => {
    const u = x + COLS / 2 - 0.5;
    const v = z + ROWS / 2 - 0.5;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const d = (c: number, r: number) => field[Math.min(ROWS - 1, Math.max(0, r)) * COLS + Math.min(COLS - 1, Math.max(0, c))]!;
    const top = d(i, j) * (i + 1 - u) + d(i + 1, j) * (u - i);
    const bottom = d(i, j + 1) * (i + 1 - u) + d(i + 1, j + 1) * (u - i);
    return top * (j + 1 - v) + bottom * (v - j);
  };
  const unit = (v: number) => Math.max(0, Math.min(1, v));
  const hidden = slabs().filter(({ cell }) => {
    const [c, r] = at(cell);
    return !shown(c, r) && far[cell]! < 4 && !around(c, r, floorShown);
  });
  const cover = rockGeometry(
    hidden,
    () => ({ top: WALL_H + 0.3, inset: [0, 0, 0, 0] }),
    (x, z) => unit((3.6 - sample(far, x, z)) / 2.6) * unit((sample(fromFloor, x, z) - 0.9) / 1.3),
  );

  const material = (params: { unknown: number; hides: boolean; moss: boolean; take: [number, number]; fades?: boolean }, tone: number) =>
    dress(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, vertexColors: true, color: new THREE.Color(0.42, 0.4, 0.37).multiplyScalar(tone) }), {
      maps: { ...maps, scale: 0.42, bump: 1.1 },
      matte: true,
      ...params,
    });
  const a = new THREE.Mesh(solid, material({ unknown: DIM, hides: true, moss: true, take: [0.55, 0.55] }, 1));
  // Its cells are by definition not shown, so it is not hidden by them, and takes no torchlight.
  const bare = cover.clone();
  bare.deleteAttribute('aCell');
  const b = new THREE.Mesh(bare, material({ unknown: 1, hides: false, moss: true, take: [0, 0], fades: true }, 0.75));
  for (const mesh of [a, b]) {
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
  }
  return [a, b];
}

/** A flat dark bed under all the rock, so nothing shows through between stones. */
function rockBed(maze: Maze) {
  const positions: number[] = [];
  const cells: number[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (maze.cells[r * COLS + c]) continue;
      const open = (dx: number, dz: number) => maze.cells[(r + dz) * COLS + c + dx] === 1;
      const x0 = c - COLS / 2 + (open(-1, 0) ? 0.24 : 0);
      const x1 = c - COLS / 2 + 1 - (open(1, 0) ? 0.24 : 0);
      const z0 = r - ROWS / 2 + (open(0, -1) ? 0.24 : 0);
      const z1 = r - ROWS / 2 + 1 - (open(0, 1) ? 0.24 : 0);
      for (const [x, z] of [[x0, z0], [x0, z1], [x1, z0], [x1, z0], [x0, z1], [x1, z1]] as const) {
        positions.push(x, WALL_H - 0.42, z);
        cells.push(...cellUv(r * COLS + c));
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('aCell', new THREE.Float32BufferAttribute(cells, 2));
  g.computeVertexNormals();
  return g;
}

export function createMasonry(maze: Maze, plan: Layout, assets: Assets, cells: Uint8Array): THREE.Group {
  const object = new THREE.Group();
  const { block, floor, rubble, dressed } = assets.maps;
  const textured = (maps: typeof block, scale: number, options: { hides?: boolean; grime?: number; matte?: boolean }, params: THREE.MeshStandardMaterialParameters = {}) =>
    dress(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...params }), {
      maps: { ...maps, scale },
      ...options,
    });

  const faced = chamfered(1);
  const whole = chamfered(2, true);
  const wallStone = textured({ ...dressed, bump: 1.15 } as typeof block, 0.21, { hides: true, grime: 1 });
  const capStone = textured({ ...block, bump: 0.6 } as typeof block, 0.45, { hides: true });
  const warm = new THREE.Color(1.05, 0.96, 0.84);
  object.add(laid(plan.blocks.filter((b) => !b.solid), faced, wallStone, warm, 0.75));
  object.add(laid(plan.blocks.filter((b) => b.solid && (b.needs === undefined || cells[b.needs])), whole, wallStone, warm, 0.6));

  // Dark mortar behind the stones, so no gap looks into a void.
  const mortar: Block[] = plan.faces.map((f) => ({
    x: f.x - f.nx * 0.2,
    y: WALL_H / 2,
    z: f.z - f.nz * 0.2,
    turn: Math.atan2(f.nx, f.nz),
    size: [1.0, WALL_H, 0.08],
    variant: 0,
    tint: 0.5,
    cell: f.cell,
  }));
  const slab = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const all = { start: 0, count: slab.getAttribute('position').count };
  const behind = laid(mortar, { geometry: slab, seen: all, shadow: all }, textured(rubble, 0.8, { hides: true, grime: 1, matte: true }), new THREE.Color(0.12, 0.1, 0.085), 0);
  behind.castShadow = false;
  object.add(behind);

  const bed = new THREE.Mesh(rockBed(maze), dress(new THREE.MeshStandardMaterial({ color: 0x0d0b09, roughness: 1 }), { hides: true, take: [0.4, 0.4] }));
  bed.frustumCulled = false;
  object.add(bed);
  object.add(...rock(maze, cells, rubble));

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(COLS, ROWS).rotateX(-Math.PI / 2),
    textured(floor, 0.27, { grime: 1 }, { color: new THREE.Color(0.92, 0.86, 0.8), roughness: 0.92 }),
  );
  ground.receiveShadow = true;
  object.add(ground);

  // ---- the table edge: a kerb of great dressed stones round the whole board ----
  const random = stream(99);
  const kerb: Block[] = [];
  const ring = (inset: number, y: number, h: number, depth: number) => {
    for (const [along, across, turned] of [[COLS, ROWS / 2 + inset, false], [ROWS, COLS / 2 + inset, true]] as const)
      for (const side of [-1, 1])
        for (let u = -along / 2 - inset; u < along / 2 + inset - 0.01; ) {
          const length = Math.min(along / 2 + inset - u, 1.3 + random() * 1.4);
          const at = u + length / 2;
          kerb.push({
            x: turned ? side * across : at,
            y: y + (random() - 0.5) * 0.06,
            z: turned ? at : side * across,
            turn: (turned ? Math.PI / 2 : 0) + (random() - 0.5) * 0.015,
            size: [length - 0.04, h, depth],
            variant: 0,
            tint: random(),
            cell: -1,
          });
          u += length;
        }
  };
  ring(0.55, 0.62, 1.24, 1.05);
  ring(1.55, 0.2, 0.8, 0.95);
  for (const x of [-1, 1])
    for (const z of [-1, 1])
      [0, 1, 2].forEach((k) =>
        kerb.push({
          x: x * (COLS / 2 + 0.75),
          y: 0.36 + k * 0.72,
          z: z * (ROWS / 2 + 0.75),
          turn: 0.02 * k,
          size: k === 2 ? [2, 0.4, 2] : [1.6, 0.74, 1.6],
          variant: 0,
          tint: 0.6 + k * 0.15,
          cell: -1,
        }),
      );
  // Capstones, the table edge and the ruins on the rock share one stone.
  const { stones: fallen, drums } = ruins(maze);
  const capped = new THREE.Color(0.66, 0.63, 0.58);
  const edge = new THREE.Color(0.32, 0.31, 0.3);
  const ruined = new THREE.Color(0.48, 0.46, 0.41);
  const isEdge = new Set(kerb);
  const isRuin = new Set(fallen);
  object.add(laid([...plan.caps, ...kerb, ...fallen], whole, capStone, capped, 0.45, (b) => (isEdge.has(b) ? edge : isRuin.has(b) ? ruined : capped)));
  const round = new THREE.CylinderGeometry(0.46, 0.5, 1, 9).toNonIndexed();
  const sides = { start: 0, count: round.getAttribute('position').count };
  const columns = laid(drums, { geometry: round, seen: sides, shadow: sides }, capStone, ruined, 0.45);
  columns.castShadow = false;
  object.add(columns);
  const under = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x010101 }),
  );
  under.position.y = -0.05;
  object.add(under);
  return object;
}
