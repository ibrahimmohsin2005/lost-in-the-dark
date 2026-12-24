/** The dungeon itself: flagstones, laid stone walls, broken rock tops and the table edge. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { COLS, ROWS, type Maze } from '../engine/grid';
import type { Assets } from './assets';
import { inside, stream, WALL_H, type Block, type Layout } from './layout';
import { dress, hiddenDepth } from './shade';

const cellUv = (cell: number): [number, number] =>
  cell < 0 ? [-1, -1] : [((cell % COLS) + 0.5) / COLS, (Math.floor(cell / COLS) + 0.5) / ROWS];

const lumpy = (x: number, y: number, z: number, k: number) =>
  Math.sin(x * 9.1 + k) * Math.sin(y * 11.3 + k * 2.7) * Math.sin(z * 8.3 + k * 1.3);

/** A chamfered stone, knocked about a bit. */
function stone(k: number) {
  const g = new RoundedBoxGeometry(1, 1, 1, 1, 0.085);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const push = 1 + 0.1 * lumpy(v.x, v.y, v.z, k * 3.1) + 0.05 * lumpy(v.y, v.z, v.x, k * 7.7);
    p.setXYZ(i, v.x * push, v.y * push, v.z * push);
  }
  g.computeVertexNormals();
  return g;
}

function laid(list: Block[], geometry: THREE.BufferGeometry, material: THREE.Material, base: THREE.Color, spread: number) {
  const mesh = new THREE.InstancedMesh(geometry.clone(), material, list.length);
  const cells = new Float32Array(list.length * 2);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const colour = new THREE.Color();
  list.forEach((b, i) => {
    m.compose(new THREE.Vector3(b.x, b.y, b.z), q.setFromAxisAngle(up, b.turn), new THREE.Vector3(...b.size));
    mesh.setMatrixAt(i, m);
    const warm = (b.tint * 7.31) % 1;
    colour.copy(base).multiplyScalar(1 - spread / 2 + spread * b.tint);
    colour.r *= 0.94 + warm * 0.14;
    colour.b *= 1.06 - warm * 0.16;
    mesh.setColorAt(i, colour);
    cells.set(cellUv(b.cell), i * 2);
  });
  mesh.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = hiddenDepth();
  return mesh;
}

/** Rough broken stone filling the tops of the rock, sinking into dusk away from the corridors. */
function rockTops(maze: Maze) {
  const open = (c: number, r: number) => inside(c, r) && maze.cells[r * COLS + c] === 1;
  const random = stream(4711);
  const near: Block[] = [];
  const far: Block[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (open(c, r)) continue;
      let gap = 4;
      for (let y = -3; y <= 3; y++)
        for (let x = -3; x <= 3; x++) if (open(c + x, r + y)) gap = Math.min(gap, Math.max(Math.abs(x), Math.abs(y)));
      const beside = (dx: number, dz: number) => open(c + dx, r + dz);
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < 2; i++) {
          const dx = i ? 1 : -1;
          const dz = j ? 1 : -1;
          // The capstones already cover the quarter next to open floor.
          if (beside(dx, 0) || beside(0, dz) || beside(dx, dz)) continue;
          (gap < 2 ? near : far).push({
            x: c - COLS / 2 + 0.25 + i * 0.5 + (random() - 0.5) * 0.12,
            y: WALL_H - 0.08 + random() * (gap < 2 ? 0.1 : 0.2) + (gap < 2 ? 0 : 0.42 * (0.5 + 0.5 * Math.sin(c * 0.83 + r * 0.31) * Math.sin(r * 0.71 - c * 0.23))),
            z: r - ROWS / 2 + 0.25 + j * 0.5 + (random() - 0.5) * 0.12,
            turn: (random() - 0.5) * 0.9,
            size: random() < 0.07 && gap >= 2 ? [1.1, 0.5, 0.95] : [0.45 + random() * 0.24, 0.24 + random() * 0.14, 0.45 + random() * 0.24],
            variant: Math.floor(random() * 4),
            tint: random(),
            cell: r * COLS + c,
          });
        }
    }
  return { near, far };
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
        positions.push(x, WALL_H - 0.04, z);
        cells.push(...cellUv(r * COLS + c));
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('aCell', new THREE.Float32BufferAttribute(cells, 2));
  g.computeVertexNormals();
  return g;
}

/** A rough lump for the broken rock: few faces, flat shaded. */
function lump(k: number) {
  const g = new THREE.BoxGeometry(1, 1, 1, 2, 1, 2).toNonIndexed();
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const push = 1 + 0.3 * lumpy(x, y, z, k * 5.3 + 1);
    // Corners knocked in, the top left uneven.
    const corner = Math.abs(x) > 0.4 && Math.abs(z) > 0.4 ? 0.78 : 1;
    p.setXYZ(i, x * push * corner, y * push + (y > 0 ? 0.22 * lumpy(z, x, y, k * 2.9 + 2) : 0), z * push * corner);
  }
  g.computeVertexNormals();
  return g;
}

export interface Masonry {
  object: THREE.Group;
}

export function createMasonry(maze: Maze, plan: Layout, assets: Assets): Masonry {
  const object = new THREE.Group();
  const { block, floor, rubble, dressed } = assets.maps;
  const textured = (maps: typeof block, scale: number, options: { hides?: boolean; grime?: number; matte?: boolean }, params: THREE.MeshStandardMaterialParameters = {}) =>
    dress(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...params }), {
      maps: { ...maps, scale },
      ...options,
    });

  const stones = [0, 1, 2, 3].map(stone);
  const wallStone = textured({ ...dressed, bump: 1.15 } as typeof block, 0.21, { hides: true, grime: 1 });
  const capStone = textured({ ...block, bump: 0.6 } as typeof block, 0.45, { hides: true });
  stones.forEach((g, v) => {
    object.add(laid(plan.blocks.filter((b) => b.variant === v), g, wallStone, new THREE.Color(1.05, 0.96, 0.84), 0.75));
    object.add(laid(plan.caps.filter((b) => b.variant === v), g, capStone, new THREE.Color(0.66, 0.63, 0.58), 0.45));
  });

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
  object.add(laid(mortar, new THREE.BoxGeometry(1, 1, 1), textured(rubble, 0.8, { hides: true, grime: 1, matte: true }), new THREE.Color(0.12, 0.1, 0.085), 0));

  const bed = new THREE.Mesh(rockBed(maze), dress(new THREE.MeshStandardMaterial({ color: 0x0d0b09, roughness: 1 }), { hides: true, take: [0.4, 0.4] }));
  bed.frustumCulled = false;
  object.add(bed);
  const rock = textured(rubble, 0.5, { hides: true, matte: true });
  const tops = rockTops(maze);
  [0, 1].forEach((v) => {
    const near = laid(tops.near.filter((b) => b.variant % 2 === v), lump(v), rock, new THREE.Color(0.55, 0.5, 0.43), 0.6);
    const far = laid(tops.far.filter((b) => b.variant % 2 === v), lump(v + 2), rock, new THREE.Color(0.26, 0.245, 0.23), 0.6);
    far.castShadow = false;
    object.add(near, far);
  });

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
  object.add(laid(kerb, stones[1]!, textured(block, 0.45, { hides: true }), new THREE.Color(0.32, 0.31, 0.3), 0.4));
  const under = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x010101 }),
  );
  under.position.y = -0.05;
  object.add(under);
  return { object };
}
