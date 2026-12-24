/** What stands about: torch brackets, barrels, crates, chests, rubble, bones and braziers. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { COLS, ROWS } from '../engine/grid';
import type { Assets } from './assets';
import { front, type Fixture, type Layout, type Prop } from './layout';
import { lumpy } from './noise';
import type { Ruins } from './rock';
import { dress, hiddenDepth } from './shade';

export const TORCH_Y = 1.12;
export const TORCH_OUT = 0.24;
export const EDGE_Y = 1.6;

const cellUv = (cell: number) => (cell < 0 ? [-1, -1] : [((cell % COLS) + 0.5) / COLS, (Math.floor(cell / COLS) + 0.5) / ROWS]);

export interface Instances {
  mesh: THREE.InstancedMesh;
  set(items: readonly { matrix: THREE.Matrix4; cell: number }[]): void;
}

/** Room for `room` copies of one thing; `set` says where they stand now. */
export function instances(geometry: THREE.BufferGeometry, material: THREE.Material, room: number, cast = false): Instances {
  const mesh = new THREE.InstancedMesh(geometry, material, room);
  const cells = new THREE.InstancedBufferAttribute(new Float32Array(room * 2), 2);
  mesh.geometry.setAttribute('aCell', cells);
  mesh.count = 0;
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = hiddenDepth();
  return {
    mesh,
    set(items) {
      mesh.count = Math.min(room, items.length);
      for (let i = 0; i < mesh.count; i++) {
        mesh.setMatrixAt(i, items[i]!.matrix);
        const [u, v] = cellUv(items[i]!.cell) as [number, number];
        cells.setXY(i, u, v);
      }
      mesh.instanceMatrix.needsUpdate = cells.needsUpdate = true;
    },
  };
}

/** Frees a set of instanced things; materials and geometries may be shared, which is harmless. */
export function disposeInstances(all: readonly Instances[]) {
  for (const { mesh } of all) {
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
    (mesh.customDepthMaterial as THREE.Material).dispose();
    mesh.dispose();
    mesh.removeFromParent();
  }
}

export const wallMatrix = (f: Fixture, y: number) =>
  new THREE.Matrix4().makeRotationY(Math.atan2(f.nx, f.nz)).setPosition(f.x, y, f.z);

/** A model brought to `size` across its widest horizontal part, standing on y = 0. */
function model(assets: Assets, name: 'wine_barrel_01' | 'wooden_crate_02' | 'treasure_chest' | 'rock_07' | 'stone_fire_pit', size: number, triangles: number) {
  const root = assets.models[name].scene;
  root.updateMatrixWorld(true);
  const parts: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }[] = [];
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geometry = (o.geometry as THREE.BufferGeometry).clone();
    // Quantised attributes cannot take a transform: widen them first.
    for (const key of ['position', 'normal', 'tangent']) {
      const a = geometry.getAttribute(key);
      if (!a) continue;
      const wide = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) wide[i * a.itemSize + k] = a.getComponent(i, k);
      geometry.setAttribute(key, new THREE.BufferAttribute(wide, a.itemSize));
    }
    geometry.deleteAttribute('color');
    // The scans carry far more triangles than a prop this small can show.
    const index = geometry.getIndex();
    if (index && index.count > triangles * 3) {
      const [fewer] = MeshoptSimplifier.simplify(Uint32Array.from(index.array), geometry.getAttribute('position').array as Float32Array, 3, triangles * 3, 0.25);
      geometry.setIndex(new THREE.BufferAttribute(fewer, 1));
    }
    geometry.applyMatrix4(o.matrixWorld);
    geometry.computeBoundingBox();
    box.union(geometry.boundingBox!);
    const material = dress((o.material as THREE.MeshStandardMaterial).clone(), { hides: true, grime: 0.6 });
    material.vertexColors = false;
    parts.push({ geometry, material });
  });
  const extent = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const scale = size / Math.max(extent.x, extent.z);
  for (const part of parts) part.geometry.translate(-centre.x, -box.min.y, -centre.z).scale(scale, scale, scale);
  return parts;
}

function bracket(): { iron: THREE.BufferGeometry; wood: THREE.BufferGeometry } {
  const iron = [
    new THREE.BoxGeometry(0.18, 0.36, 0.05).translate(0, -0.14, 0.03),
    new THREE.BoxGeometry(0.05, 0.05, 0.24).translate(0, -0.22, 0.14),
    new THREE.TorusGeometry(0.075, 0.022, 4, 8).rotateX(Math.PI / 2).translate(0, -0.2, TORCH_OUT),
    new THREE.CylinderGeometry(0.105, 0.062, 0.13, 8, 1, true).translate(0, 0.01, TORCH_OUT),
  ];
  return {
    iron: mergeGeometries(iron.map((g) => g.toNonIndexed()))!,
    wood: new THREE.CylinderGeometry(0.052, 0.032, 0.42, 7).translate(0, -0.17, TORCH_OUT),
  };
}

export interface Dressing {
  object: THREE.Group;
  set(plan: Layout, fallen: Ruins): void;
  dispose(): void;
}

export function createProps(assets: Assets): Dressing {
  const group = new THREE.Group();
  const all: Instances[] = [];
  const make = (geometry: THREE.BufferGeometry, material: THREE.Material, room: number, cast = false) => {
    const made = instances(geometry, material, room, cast);
    all.push(made);
    group.add(made.mesh);
    return made;
  };
  const holder = bracket();
  const paint = (g: THREE.BufferGeometry, hex: number) => {
    const c = new THREE.Color(hex);
    const flat = g.index ? g.toNonIndexed() : g;
    flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: flat.getAttribute('position').count }, () => [c.r, c.g, c.b]).flat(), 3));
    return flat;
  };
  const sconce = mergeGeometries([paint(holder.iron, 0x2a2624), paint(holder.wood, 0x4a3220)])!;
  const forged = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide }), { hides: true });
  const sconces = make(sconce, forged, 300);

  const matrix = (x: number, z: number, turn: number, scale: number, y = 0) =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(scale, scale, scale));
  type Spot = { x: number; z: number; turn: number; scale: number; cell: number; y?: number };
  const spots = (list: readonly Spot[]) => list.map((i) => ({ matrix: matrix(i.x, i.z, i.turn, i.scale, i.y), cell: i.cell }));
  const scanned = (name: Parameters<typeof model>[1], size: number, triangles: number, room: number) => {
    const parts = model(assets, name, size, triangles).map((part) => make(part.geometry, part.material, room, name !== 'stone_fire_pit'));
    return (list: readonly Spot[]) => parts.forEach((part) => part.set(spots(list)));
  };
  const barrels = scanned('wine_barrel_01', 0.5, 700, 200);
  const crates = scanned('wooden_crate_02', 0.52, 900, 80);
  const chests = scanned('treasure_chest', 0.62, 1600, 80);
  // Broken stone: grit underfoot, heaps in the corners, rubble lying on the rock.
  const lump = new THREE.OctahedronGeometry(0.1, 0);
  const at = lump.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < at.count; i++) {
    const push = 1 + 0.45 * lumpy(at.getX(i) * 9, at.getY(i) * 9, at.getZ(i) * 9, 2);
    at.setXYZ(i, at.getX(i) * push * 1.3, at.getY(i) * push * 0.6, at.getZ(i) * push);
  }
  lump.computeVertexNormals();
  const broken = dress(new THREE.MeshStandardMaterial({ color: 0x554c41, roughness: 1, flatShading: true }), { hides: true, grime: 0.6, moss: true });
  const loose = make(lump, broken, 6000);

  // A few old bones at the foot of a wall.
  const bone = (length: number, x: number, z: number, turn: number) =>
    mergeGeometries([
      new THREE.CylinderGeometry(0.018, 0.018, length, 5).rotateZ(Math.PI / 2),
      ...[-1, 1].flatMap((end) => [-1, 1].map((side) => new THREE.SphereGeometry(0.028, 5, 3).translate((end * length) / 2, 0, side * 0.018))),
    ])!
      .rotateY(turn)
      .translate(x, 0.03, z);
  const pile = mergeGeometries([
    bone(0.3, 0, 0, 0.3),
    bone(0.24, 0.05, 0.07, 1.7),
    bone(0.2, -0.1, 0.05, -0.8),
    new THREE.SphereGeometry(0.075, 8, 6).scale(1, 0.9, 1.15).translate(0.14, 0.065, -0.08),
    new THREE.BoxGeometry(0.075, 0.045, 0.07).translate(0.14, 0.025, -0.005),
  ])!;
  const ivory = dress(new THREE.MeshStandardMaterial({ color: 0x6e604a, roughness: 0.8 }), { hides: true, grime: 0.5 });
  const bones = make(pile, ivory, 200);

  scanned('stone_fire_pit', 1.35, 600, 4)(braziers().map((b) => ({ x: b.x, z: b.z, turn: b.x, scale: 1, cell: -1, y: 2.0 })));

  return {
    object: group,
    set(plan, fallen) {
      sconces.set([...plan.torches, ...edgeTorches()].map((f) => ({ matrix: wallMatrix(f, f.cell < 0 ? EDGE_Y : TORCH_Y), cell: f.cell < 0 ? -1 : front(f) })));
      const of = (kind: Prop['kind']) => plan.props.filter((q) => q.kind === kind);
      barrels(of('barrel').flatMap((q, i) => (i % 2 ? [q] : [q, { ...q, x: q.x + 0.05, z: q.z + 0.05, y: 0, scale: q.scale * 0.72 }])));
      crates(of('crate').map((q) => ({ ...q, turn: Math.round(q.turn) * (Math.PI / 2) + 0.2 })));
      chests(of('chest').map((q) => ({ ...q, turn: Math.atan2(-Math.sign(q.x - Math.floor(q.x) - 0.5), 0.2) })));
      const grit = plan.pebbles.map((p) => ({ ...p, y: 0.02, scale: p.scale * 1.3 }));
      const heaps = of('rocks').flatMap((q) => [0, 1, 2, 3].map((k) => ({ ...q, x: q.x + Math.sin(k * 2.4) * 0.13, z: q.z + Math.cos(k * 2.4) * 0.13, y: 0.04, scale: 1.4 - k * 0.22, turn: q.turn + k })));
      loose.set(spots([...grit, ...heaps, ...fallen.rubble]));
      bones.set(plan.bones.map((b) => ({ matrix: matrix(b.x, b.z, b.turn, b.scale), cell: b.cell })));
    },
    dispose() {
      disposeInstances(all);
      group.removeFromParent();
    },
  };
}

/** Torches along the table edge, always burning: they frame the board. */
export function edgeTorches() {
  const out: { x: number; z: number; nx: number; nz: number; cell: number }[] = [];
  for (const side of [-1, 1]) {
    for (const x of [-10, 0, 10]) out.push({ x, z: side * (ROWS / 2 + 0.02), nx: 0, nz: -side, cell: -1 });
    for (const z of [-5, 5]) out.push({ x: side * (COLS / 2 + 0.02), z, nx: -side, nz: 0, cell: -1 });
  }
  return out;
}

/** The four great fires on the corner posts of the table edge. */
export function braziers() {
  return [-1, 1].flatMap((x) => [-1, 1].map((z) => ({ x: x * (COLS / 2 + 0.75), z: z * (ROWS / 2 + 0.75) })));
}
