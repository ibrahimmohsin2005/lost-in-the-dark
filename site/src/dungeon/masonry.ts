/** The dungeon itself: flagstones, laid stone walls, broken rock tops and the table edge. */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import type { Assets } from './assets';
import { isFloor, isWall, type Known } from './known';
import { front, stream, WALL_H, type Block, type Layout } from './layout';
import { cellRock, COVER, type RockPlan, type Ruins, type Solid } from './rock';
import { dress, hiddenDepth, type Surface } from './shade';
import { chamfered } from './stone';

const cellUv = (cell: number): [number, number] =>
  cell < 0 ? [-1, -1] : [((cell % COLS) + 0.5) / COLS, (Math.floor(cell / COLS) + 0.5) / ROWS];

/** How bright rock stays beside the unknown, so it runs into the cover over it. */
const DIM = 0.45;

/** Room for this many stones of one kind, more than any 40 x 30 maze lays. */
const ROOM = 6000;

export interface Laid {
  mesh: THREE.InstancedMesh;
  set(list: readonly Block[], tints?: (b: Block) => THREE.Color): void;
}

export function laid(stone: ReturnType<typeof chamfered>, material: THREE.Material, base: THREE.Color, spread: number, room = ROOM): Laid {
  const geometry = stone.geometry.clone();
  const mesh = new THREE.InstancedMesh(geometry, material, room);
  const cells = new THREE.InstancedBufferAttribute(new Float32Array(room * 2), 2);
  geometry.setAttribute('aCell', cells);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3);
  mesh.count = 0;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = hiddenDepth();
  // The chamfered stone is drawn; a plain box stands in for it in the shadow pass.
  const draw = (range: { start: number; count: number }) => () => void geometry.setDrawRange(range.start, range.count);
  mesh.onBeforeShadow = draw(stone.shadow);
  mesh.onBeforeRender = draw(stone.seen);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tip = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const front = new THREE.Vector3(0, 0, 1);
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  const colour = new THREE.Color();
  return {
    mesh,
    set(list, tints) {
      mesh.count = Math.min(room, list.length);
      for (let i = 0; i < mesh.count; i++) {
        const b = list[i]!;
        q.setFromAxisAngle(up, b.turn).multiply(tip.setFromAxisAngle(front, b.lean ?? 0));
        mesh.setMatrixAt(i, m.compose(at.set(b.x, b.y, b.z), q, size.set(...b.size)));
        const warm = (b.tint * 7.31) % 1;
        colour.copy(tints?.(b) ?? base).multiplyScalar(1 - spread / 2 + spread * b.tint);
        colour.r *= 0.94 + warm * 0.14;
        colour.b *= 1.06 - warm * 0.16;
        mesh.setColorAt(i, colour);
        cells.setXY(i, ...cellUv(b.cell));
      }
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = cells.needsUpdate = true;
    },
  };
}

/** A mesh of loose triangles that grows its buffers only when it must. */
export interface Soup {
  mesh: THREE.Mesh;
  write(parts: readonly { solid: Solid; cell: number }[]): void;
  dispose(): void;
}

export function createSoup(material: THREE.Material, cells = true): Soup {
  let geometry = new THREE.BufferGeometry();
  let room = 0;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const sizes = { position: 3, normal: 3, color: 3, ...(cells ? { aCell: 2 } : {}) } as Record<string, number>;
  const grow = (vertices: number) => {
    room = Math.ceil((vertices * 1.5) / 3) * 3 + 300;
    geometry.dispose();
    geometry = new THREE.BufferGeometry();
    for (const [name, size] of Object.entries(sizes)) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(room * size), size));
    mesh.geometry = geometry;
  };
  grow(0);
  return {
    mesh,
    write(parts) {
      const total = parts.reduce((n, p) => n + p.solid.positions.length / 3, 0);
      if (total > room) grow(total);
      const array = (name: string) => geometry.getAttribute(name)?.array as Float32Array;
      const [position, normal, color, aCell] = [array('position'), array('normal'), array('color'), array('aCell')];
      let n = 0;
      for (const { solid, cell } of parts) {
        const count = solid.positions.length / 3;
        position!.set(solid.positions, n * 3);
        normal!.set(solid.normals, n * 3);
        color!.set(solid.colours, n * 3);
        if (aCell) {
          const [u, v] = cellUv(cell);
          for (let i = n; i < n + count; i++) {
            aCell[i * 2] = u;
            aCell[i * 2 + 1] = v;
          }
        }
        n += count;
      }
      geometry.setDrawRange(0, total);
      for (const a of Object.values(geometry.attributes)) a.needsUpdate = true;
      mesh.visible = total > 0;
    },
    dispose: () => geometry.dispose(),
  };
}

/** A flat dark bed under all the rock, so nothing shows through between stones. */
function rockBed(known: Known) {
  const out: { solid: Solid; cell: number }[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (!isWall(known, c, r)) continue;
      const open = (dx: number, dz: number) => (isFloor(known, c + dx, r + dz) ? 0.24 : 0);
      const x0 = c - COLS / 2 + open(-1, 0);
      const x1 = c - COLS / 2 + 1 - open(1, 0);
      const z0 = r - ROWS / 2 + open(0, -1);
      const z1 = r - ROWS / 2 + 1 - open(0, 1);
      const positions = new Float32Array([[x0, z0], [x0, z1], [x1, z0], [x1, z0], [x0, z1], [x1, z1]].flatMap(([x, z]) => [x!, WALL_H - 0.42, z!]));
      const up = new Float32Array(18);
      for (let i = 1; i < 18; i += 3) up[i] = 1;
      out.push({ solid: { positions, normals: up, colours: new Float32Array(18).fill(1) }, cell: r * COLS + c });
    }
  return out;
}

export interface Masonry {
  object: THREE.Group;
  /** Lays the stones of `plan`, with what has fallen on the rock. */
  stones(plan: Layout, fallen: Ruins, known: Known): void;
  /** Cuts the rock and cover to `plan`. */
  rock(plan: RockPlan): void;
  /** What the new shape replaces, shown while it fades away. */
  leaving(cells: ReadonlyMap<number, Leaving>): void;
  dispose(): void;
}

/** What one cell held before its rock changed, shown while it fades away. */
export interface Leaving {
  rock?: Solid;
  /** Its colours already dimmed as they last looked. */
  cover?: Solid;
}

export function createMasonry(assets: Assets): Masonry {
  const object = new THREE.Group();
  const { block, floor, rubble, dressed } = assets.maps;
  const materials: THREE.Material[] = [];
  const textured = (maps: typeof block, scale: number, options: { hides?: boolean; grime?: number; matte?: boolean }, params: THREE.MeshStandardMaterialParameters = {}) => {
    const material = dress(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...params }), { maps: { ...maps, scale }, ...options });
    materials.push(material);
    return material;
  };

  const faced = chamfered(1);
  const whole = chamfered(2, true);
  const wallStone = textured({ ...dressed, bump: 1.15 } as typeof block, 0.21, { hides: true, grime: 1 });
  const capStone = textured({ ...block, bump: 0.6 } as typeof block, 0.45, { hides: true });
  const warm = new THREE.Color(1.05, 0.96, 0.84);
  const faces = laid(faced, wallStone, warm, 0.75);
  const corners = laid(whole, wallStone, warm, 0.6, 3000);

  // Dark mortar behind the stones, so no gap looks into a void.
  const slab = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const all = { start: 0, count: slab.getAttribute('position').count };
  const behind = laid({ geometry: slab, seen: all, shadow: all }, textured(rubble, 0.8, { hides: true, grime: 1, matte: true }), new THREE.Color(0.12, 0.1, 0.085), 0, 3000);
  behind.mesh.castShadow = false;

  const bedMaterial = dress(new THREE.MeshStandardMaterial({ color: 0x0d0b09, roughness: 1 }), { hides: true, take: [0.4, 0.4] });
  materials.push(bedMaterial);
  const bed = createSoup(bedMaterial);
  bed.mesh.receiveShadow = false;

  const rockMaterial = (surface: Surface, tone: number) => {
    const material = dress(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, vertexColors: true, color: new THREE.Color(0.42, 0.4, 0.37).multiplyScalar(tone) }), {
      maps: { ...rubble, scale: 0.42, bump: 1.1 },
      matte: true,
      moss: true,
      ...surface,
    });
    materials.push(material);
    return material;
  };
  const known_: Surface = { unknown: DIM, take: [0.55, 0.55], hides: true };
  // The cover takes no torchlight; what it says nothing about stays hidden.
  const over: Surface = { unknown: 1, take: [0, 0], fades: true };
  const rock = createSoup(rockMaterial({ ...known_, rock: 'in' }, 1));
  const cover = createSoup(rockMaterial({ ...over, cover: true }, 0.75), false);
  const rockOut = createSoup(rockMaterial({ ...known_, rock: 'out' }, 1));
  const coverOut = createSoup(rockMaterial({ ...over, hides: true, rock: 'out' }, 0.75));

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(COLS, ROWS).rotateX(-Math.PI / 2),
    textured(floor, 0.27, { grime: 1 }, { color: new THREE.Color(0.92, 0.86, 0.8), roughness: 0.92 }),
  );
  ground.receiveShadow = true;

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
  const capped = new THREE.Color(0.66, 0.63, 0.58);
  const edge = new THREE.Color(0.32, 0.31, 0.3);
  const ruined = new THREE.Color(0.48, 0.46, 0.41);
  const isEdge = new Set(kerb);
  const caps = laid(whole, capStone, capped, 0.45);
  const round = new THREE.CylinderGeometry(0.46, 0.5, 1, 9).toNonIndexed();
  const sides = { start: 0, count: round.getAttribute('position').count };
  const columns = laid({ geometry: round, seen: sides, shadow: sides }, capStone, ruined, 0.45, 900);
  columns.mesh.castShadow = false;
  const under = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x010101 }));
  under.position.y = -0.05;

  const stonework = [faces, corners, behind, caps, columns];
  const soups = [bed, rock, cover, rockOut, coverOut];
  object.add(faces.mesh, corners.mesh, behind.mesh, bed.mesh, rock.mesh, cover.mesh, rockOut.mesh, coverOut.mesh, ground, caps.mesh, columns.mesh, under);

  return {
    object,
    stones(plan, fallen, known) {
      faces.set(plan.blocks.filter((b) => !b.solid));
      corners.set(plan.blocks.filter((b) => b.solid));
      behind.set(
        plan.faces.map((f) => ({
          x: f.x - f.nx * 0.2,
          y: WALL_H / 2,
          z: f.z - f.nz * 0.2,
          turn: Math.atan2(f.nx, f.nz),
          size: [1.0, WALL_H, 0.08],
          variant: 0,
          tint: 0.5,
          cell: front(f),
        })),
      );
      const isRuin = new Set(fallen.stones);
      caps.set([...plan.caps, ...kerb, ...fallen.stones], (b) => (isEdge.has(b) ? edge : isRuin.has(b) ? ruined : capped));
      columns.set(fallen.drums);
      bed.write(rockBed(known));
    },
    rock(plan) {
      rock.write([...plan.rock].map(([cell, trim]) => ({ cell, solid: cellRock(cell, trim) })));
      cover.write([...plan.cover].map((cell) => ({ cell, solid: cellRock(cell, COVER) })));
    },
    leaving(changing) {
      rockOut.write([...changing].flatMap(([cell, l]) => (l.rock ? [{ cell, solid: l.rock }] : [])));
      coverOut.write([...changing].flatMap(([cell, l]) => (l.cover ? [{ cell, solid: l.cover }] : [])));
    },
    dispose() {
      for (const s of stonework) {
        s.mesh.geometry.dispose();
        (s.mesh.customDepthMaterial as THREE.Material).dispose();
        s.mesh.dispose();
      }
      soups.forEach((s) => s.dispose());
      materials.forEach((m) => m.dispose());
      for (const mesh of [ground, under]) mesh.geometry.dispose();
      (under.material as THREE.Material).dispose();
      faced.geometry.dispose();
      whole.geometry.dispose();
      slab.dispose();
      round.dispose();
      object.removeFromParent();
    },
  };
}
