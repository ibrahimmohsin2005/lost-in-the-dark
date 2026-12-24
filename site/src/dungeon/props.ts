/** What stands about: torch brackets, banners, barrels, crates, chests, rubble and braziers. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COLS, ROWS } from '../engine/grid';
import type { Assets } from './assets';
import type { Fixture, Layout, Prop } from './layout';
import { dress, hiddenDepth } from './shade';

export const TORCH_Y = 1.12;
export const TORCH_OUT = 0.24;
export const EDGE_Y = 1.6;

const cellUv = (cell: number) => (cell < 0 ? [-1, -1] : [((cell % COLS) + 0.5) / COLS, (Math.floor(cell / COLS) + 0.5) / ROWS]);

function instances(geometry: THREE.BufferGeometry, material: THREE.Material, items: { matrix: THREE.Matrix4; cell: number }[]) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const cells = new Float32Array(items.length * 2);
  items.forEach((item, i) => {
    mesh.setMatrixAt(i, item.matrix);
    cells.set(cellUv(item.cell), i * 2);
  });
  mesh.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = hiddenDepth();
  return mesh;
}

const wallMatrix = (f: Fixture, y: number) =>
  new THREE.Matrix4().makeRotationY(Math.atan2(f.nx, f.nz)).setPosition(f.x, y, f.z);

/** A model brought to `size` across its widest horizontal part, standing on y = 0. */
function model(assets: Assets, name: 'wine_barrel_01' | 'wooden_crate_02' | 'treasure_chest' | 'rock_07' | 'stone_fire_pit', size: number) {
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
    new THREE.TorusGeometry(0.075, 0.022, 5, 10).rotateX(Math.PI / 2).translate(0, -0.2, TORCH_OUT),
    new THREE.CylinderGeometry(0.105, 0.062, 0.13, 8, 1, true).translate(0, 0.01, TORCH_OUT),
  ];
  return {
    iron: mergeGeometries(iron.map((g) => g.toNonIndexed()))!,
    wood: new THREE.CylinderGeometry(0.052, 0.032, 0.42, 7).translate(0, -0.17, TORCH_OUT),
  };
}

/** Cloth with a sewn device, painted once and shared by every banner. */
function bannerTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#d8d0c4';
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(0,0,0,${((i * 37) % 17) / 120})`;
    g.fillRect((i * 53) % 128, (i * 97) % 256, 1, 9);
  }
  g.strokeStyle = '#e8b44a';
  g.lineWidth = 7;
  g.strokeRect(9, 9, 110, 238);
  g.fillStyle = '#e8b44a';
  g.beginPath();
  g.moveTo(64, 58);
  g.lineTo(98, 108);
  g.lineTo(64, 186);
  g.lineTo(30, 108);
  g.fill();
  g.fillStyle = '#3a1a10';
  g.fillRect(58, 84, 12, 72);
  g.fillRect(44, 104, 40, 11);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createProps(plan: Layout, assets: Assets): THREE.Group {
  const group = new THREE.Group();

  const iron = dress(new THREE.MeshStandardMaterial({ color: 0x2a2624, roughness: 0.5, metalness: 0.7, side: THREE.DoubleSide }), { hides: true });
  const wood = dress(new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 0.85 }), { hides: true });
  const holder = bracket();
  const torches = [...plan.torches, ...edgeTorches()].map((f) => ({ matrix: wallMatrix(f, f.cell < 0 ? EDGE_Y : TORCH_Y), cell: f.cell }));
  group.add(instances(holder.iron, iron, torches), instances(holder.wood, wood, torches));

  // Banners: cloth hung from a bar, swallow-tailed, with folds.
  const cloth = new THREE.PlaneGeometry(0.72, 1.18, 10, 6);
  const p = cloth.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    let y = p.getY(i);
    if (y < -0.56) y += 0.22 * (1 - Math.abs(x) / 0.36);
    p.setXYZ(i, x, y, Math.sin(x * 24) * 0.028 * (0.6 - y) + 0.07);
  }
  cloth.computeVertexNormals();
  const tint = bannerTexture();
  for (const [colour, pick] of [[0x6e1612, 0], [0x14284a, 1]] as const) {
    const list = plan.banners.filter((_, i) => i % 2 === pick).map((f) => ({ matrix: wallMatrix(f, 0.82), cell: f.cell }));
    group.add(instances(cloth.clone(), dress(new THREE.MeshStandardMaterial({ map: tint, color: colour, roughness: 0.95, side: THREE.DoubleSide }), { hides: true }), list));
  }
  const rod = new THREE.CylinderGeometry(0.028, 0.028, 0.88, 6).rotateZ(Math.PI / 2).translate(0, 0.62, 0.08);
  group.add(instances(rod, iron, plan.banners.map((f) => ({ matrix: wallMatrix(f, 0.82), cell: f.cell }))));

  const matrix = (x: number, z: number, turn: number, scale: number, y = 0) =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(scale, scale, scale));
  const place = (name: Parameters<typeof model>[1], size: number, list: { x: number; z: number; turn: number; scale: number; cell: number; y?: number }[]) => {
    for (const part of model(assets, name, size))
      group.add(instances(part.geometry, part.material, list.map((i) => ({ matrix: matrix(i.x, i.z, i.turn, i.scale, i.y), cell: i.cell }))));
  };
  const of = (kind: Prop['kind']) => plan.props.filter((q) => q.kind === kind);
  place('wine_barrel_01', 0.5, of('barrel').flatMap((q, i) => (i % 2 ? [q] : [q, { ...q, x: q.x + 0.05, z: q.z + 0.05, y: 0, scale: q.scale * 0.72 }])));
  place('wooden_crate_02', 0.52, of('crate').map((q) => ({ ...q, turn: Math.round(q.turn) * (Math.PI / 2) + 0.2 })));
  place('treasure_chest', 0.62, of('chest').map((q) => ({ ...q, turn: Math.atan2(-Math.sign(q.x - Math.floor(q.x) - 0.5), 0.2) })));
  // Loose grit and broken chips: a few faces each, there are hundreds.
  const chip = new THREE.DodecahedronGeometry(0.1, 0).scale(1, 0.5, 0.8).translate(0, 0.02, 0);
  const grit = dress(new THREE.MeshStandardMaterial({ color: 0x5a5046, roughness: 0.95, flatShading: true }), { hides: true, grime: 0.6 });
  group.add(instances(chip, grit, plan.pebbles.map((p) => ({ matrix: matrix(p.x, p.z, p.turn, p.scale * 1.4), cell: p.cell }))));
  place('rock_07', 0.2, [...of('rocks').flatMap((q) => [0, 1, 2, 3].map((k) => ({ ...q, x: q.x + Math.sin(k * 2.4) * 0.13, z: q.z + Math.cos(k * 2.4) * 0.13, scale: 1.7 - k * 0.3, turn: q.turn + k })))]);

  // A few old bones at the foot of a wall.
  const bone = (length: number, x: number, z: number, turn: number) =>
    mergeGeometries([
      new THREE.CylinderGeometry(0.018, 0.018, length, 5).rotateZ(Math.PI / 2),
      ...[-1, 1].flatMap((end) => [-1, 1].map((side) => new THREE.SphereGeometry(0.028, 6, 4).translate((end * length) / 2, 0, side * 0.018))),
    ])!
      .rotateY(turn)
      .translate(x, 0.03, z);
  const pile = mergeGeometries([
    bone(0.3, 0, 0, 0.3),
    bone(0.24, 0.05, 0.07, 1.7),
    bone(0.2, -0.1, 0.05, -0.8),
    new THREE.SphereGeometry(0.075, 10, 8).scale(1, 0.9, 1.15).translate(0.14, 0.065, -0.08),
    new THREE.BoxGeometry(0.075, 0.045, 0.07).translate(0.14, 0.025, -0.005),
  ])!;
  const ivory = dress(new THREE.MeshStandardMaterial({ color: 0x6e604a, roughness: 0.8 }), { hides: true, grime: 0.5 });
  group.add(instances(pile, ivory, plan.bones.map((b) => ({ matrix: matrix(b.x, b.z, b.turn, b.scale), cell: b.cell }))));

  // Chains hanging from a ring, with a shackle at the end.
  const links = [new THREE.TorusGeometry(0.07, 0.018, 5, 12).translate(0, 0.16, 0.06)];
  for (let k = 0; k < 9; k++) links.push(new THREE.TorusGeometry(0.038, 0.012, 4, 8).scale(0.8, 1.2, 1).rotateY((k % 2) * (Math.PI / 2)).translate(0, 0.07 - k * 0.067, 0.075));
  links.push(new THREE.TorusGeometry(0.065, 0.02, 5, 10).translate(0, -0.57, 0.075));
  const chain = mergeGeometries(links)!;
  group.add(
    instances(
      chain,
      iron,
      plan.chains.flatMap((f) => [-0.17, 0.17].map((s) => ({ matrix: wallMatrix({ ...f, x: f.x + (f.nz ? s : 0), z: f.z + (f.nx ? s : 0) }, 0.82), cell: f.cell }))),
    ),
  );

  // Drain grates let into the flags.
  const bars = [new THREE.BoxGeometry(0.7, 0.03, 0.05).translate(0, 0.012, -0.33), new THREE.BoxGeometry(0.7, 0.03, 0.05).translate(0, 0.012, 0.33)];
  for (let k = 0; k < 7; k++) bars.push(new THREE.BoxGeometry(0.045, 0.028, 0.7).translate(-0.33 + k * 0.11, 0.011, 0));
  const hole = new THREE.PlaneGeometry(0.68, 0.68).rotateX(-Math.PI / 2).translate(0, 0.006, 0);
  const at = plan.grates.map((f) => ({ matrix: matrix(f.x + f.nx * 0.62, f.z + f.nz * 0.62, 0, 1), cell: f.cell }));
  // A dressed-stone surround, so it reads as let into the floor.
  const kerbed = mergeGeometries([-1, 1].flatMap((s) => [new THREE.BoxGeometry(0.94, 0.05, 0.12).translate(0, 0.012, s * 0.41), new THREE.BoxGeometry(0.12, 0.05, 0.7).translate(s * 0.41, 0.012, 0)]))!;
  group.add(instances(kerbed, dress(new THREE.MeshStandardMaterial({ color: 0x2f2a24, roughness: 0.9 }), { hides: true, grime: 0.6 }), at));
  group.add(instances(mergeGeometries(bars)!, iron, at), instances(hole, dress(new THREE.MeshStandardMaterial({ color: 0x050403, roughness: 1 }), { hides: true }), at));

  place('stone_fire_pit', 1.35, braziers().map((b) => ({ x: b.x, z: b.z, turn: b.x, scale: 1, cell: -1, y: 2.0 })));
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
