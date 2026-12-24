/** What stands about: torch brackets, barrels, crates, chests, rubble, bones and braziers. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { COLS, ROWS, type Maze } from '../engine/grid';
import type { Assets } from './assets';
import type { Fixture, Layout, Prop } from './layout';
import { lumpy } from './noise';
import { ruins } from './rock';
import { dress, hiddenDepth } from './shade';

export const TORCH_Y = 1.12;
export const TORCH_OUT = 0.24;
export const EDGE_Y = 1.6;

const cellUv = (cell: number) => (cell < 0 ? [-1, -1] : [((cell % COLS) + 0.5) / COLS, (Math.floor(cell / COLS) + 0.5) / ROWS]);

export function instances(geometry: THREE.BufferGeometry, material: THREE.Material, items: { matrix: THREE.Matrix4; cell: number }[], cast = false) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const cells = new Float32Array(items.length * 2);
  items.forEach((item, i) => {
    mesh.setMatrixAt(i, item.matrix);
    cells.set(cellUv(item.cell), i * 2);
  });
  mesh.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = hiddenDepth();
  return mesh;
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

export function createProps(maze: Maze, plan: Layout, assets: Assets): THREE.Group {
  const group = new THREE.Group();

  const holder = bracket();
  const paint = (g: THREE.BufferGeometry, hex: number) => {
    const c = new THREE.Color(hex);
    const flat = g.index ? g.toNonIndexed() : g;
    flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: flat.getAttribute('position').count }, () => [c.r, c.g, c.b]).flat(), 3));
    return flat;
  };
  const sconce = mergeGeometries([paint(holder.iron, 0x2a2624), paint(holder.wood, 0x4a3220)])!;
  const forged = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide }), { hides: true });
  const torches = [...plan.torches, ...edgeTorches()].map((f) => ({ matrix: wallMatrix(f, f.cell < 0 ? EDGE_Y : TORCH_Y), cell: f.cell }));
  group.add(instances(sconce, forged, torches));

  const matrix = (x: number, z: number, turn: number, scale: number, y = 0) =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(scale, scale, scale));
  const place = (name: Parameters<typeof model>[1], size: number, triangles: number, list: { x: number; z: number; turn: number; scale: number; cell: number; y?: number }[]) => {
    for (const part of model(assets, name, size, triangles))
      group.add(instances(part.geometry, part.material, list.map((i) => ({ matrix: matrix(i.x, i.z, i.turn, i.scale, i.y), cell: i.cell })), name !== 'stone_fire_pit'));
  };
  const of = (kind: Prop['kind']) => plan.props.filter((q) => q.kind === kind);
  place('wine_barrel_01', 0.5, 700, of('barrel').flatMap((q, i) => (i % 2 ? [q] : [q, { ...q, x: q.x + 0.05, z: q.z + 0.05, y: 0, scale: q.scale * 0.72 }])));
  place('wooden_crate_02', 0.52, 900, of('crate').map((q) => ({ ...q, turn: Math.round(q.turn) * (Math.PI / 2) + 0.2 })));
  place('treasure_chest', 0.62, 1600, of('chest').map((q) => ({ ...q, turn: Math.atan2(-Math.sign(q.x - Math.floor(q.x) - 0.5), 0.2) })));
  // Broken stone: grit underfoot, heaps in the corners, rubble lying on the rock.
  const lump = new THREE.OctahedronGeometry(0.1, 0);
  const at = lump.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < at.count; i++) {
    const push = 1 + 0.45 * lumpy(at.getX(i) * 9, at.getY(i) * 9, at.getZ(i) * 9, 2);
    at.setXYZ(i, at.getX(i) * push * 1.3, at.getY(i) * push * 0.6, at.getZ(i) * push);
  }
  lump.computeVertexNormals();
  const broken = dress(new THREE.MeshStandardMaterial({ color: 0x554c41, roughness: 1, flatShading: true }), { hides: true, grime: 0.6, moss: true });
  const grit = plan.pebbles.map((p) => ({ ...p, y: 0.02, scale: p.scale * 1.3 }));
  const heaps = of('rocks').flatMap((q) => [0, 1, 2, 3].map((k) => ({ ...q, x: q.x + Math.sin(k * 2.4) * 0.13, z: q.z + Math.cos(k * 2.4) * 0.13, y: 0.04, scale: 1.4 - k * 0.22, turn: q.turn + k })));
  group.add(instances(lump, broken, [...grit, ...heaps, ...ruins(maze).rubble].map((i) => ({ matrix: matrix(i.x, i.z, i.turn, i.scale, i.y), cell: i.cell }))));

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
  group.add(instances(pile, ivory, plan.bones.map((b) => ({ matrix: matrix(b.x, b.z, b.turn, b.scale), cell: b.cell }))));

  place('stone_fire_pit', 1.35, 600, braziers().map((b) => ({ x: b.x, z: b.z, turn: b.x, scale: 1, cell: -1, y: 2.0 })));
  return group;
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
