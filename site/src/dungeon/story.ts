/** The things that tell you where you are: banners, chains, drain grates, tombs, candles, arms. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Assets } from './assets';
import type { Flame } from './flames';
import { front, type Layout, type Prop } from './layout';
import { disposeInstances, instances, wallMatrix, type Instances } from './props';
import { dress } from './shade';

const UP = new THREE.Vector3(0, 1, 0);

function paint(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  return canvas;
}

function painted(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void) {
  // Outside a browser there is nothing to paint on; the shapes are what matters.
  if (typeof document === 'undefined') return new THREE.Texture();
  const t = new THREE.CanvasTexture(paint(width, height, draw));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const shape = (g: CanvasRenderingContext2D, fill: string, points: [number, number][]) => {
  g.fillStyle = fill;
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
};

const FOLDS = 3;

/** Cloth with a shield sewn on it: a lily on crimson, or a tower over midnight blue. */
function banner(cloth: string, metal: string, device: 'lily' | 'tower') {
  return paint(256, 424, (g) => {
    g.fillStyle = cloth;
    g.fillRect(0, 0, 256, 424);
    // Weave and wear.
    for (let i = 0; i < 5200; i++) {
      g.fillStyle = i % 3 ? `rgba(0,0,0,${((i * 37) % 17) / 90})` : 'rgba(255,230,200,0.07)';
      g.fillRect((i * 53) % 256, (i * 97) % 424, 1 + (i % 2), 7);
    }
    g.strokeStyle = metal;
    g.lineWidth = 12;
    g.strokeRect(16, 16, 224, 392);
    g.lineWidth = 3;
    g.strokeRect(30, 30, 196, 364);
    const shield = (inset: number): void => {
      g.beginPath();
      g.moveTo(56 + inset, 104 + inset);
      g.lineTo(200 - inset, 104 + inset);
      g.lineTo(200 - inset, 196);
      g.quadraticCurveTo(192 - inset, 270 - inset, 128, 306 - inset * 1.4);
      g.quadraticCurveTo(64 + inset, 270 - inset, 56 + inset, 196);
      g.closePath();
    };
    g.fillStyle = metal;
    shield(0);
    g.fill();
    g.fillStyle = '#17100c';
    shield(10);
    g.fill();
    if (device === 'lily') {
      g.fillStyle = metal;
      g.beginPath(); // the tall middle petal
      g.moveTo(128, 120);
      g.bezierCurveTo(166, 160, 150, 196, 136, 224);
      g.lineTo(120, 224);
      g.bezierCurveTo(106, 196, 90, 160, 128, 120);
      g.fill();
      for (const side of [-1, 1]) {
        g.beginPath(); // and the two that curl out from it
        g.moveTo(128 + side * 8, 224);
        g.bezierCurveTo(128 + side * 14, 150, 128 + side * 66, 150, 128 + side * 58, 196);
        g.bezierCurveTo(128 + side * 56, 212, 128 + side * 38, 212, 128 + side * 40, 196);
        g.bezierCurveTo(128 + side * 34, 188, 128 + side * 22, 200, 128 + side * 18, 224);
        g.fill();
      }
      g.fillRect(94, 222, 68, 14);
      shape(g, metal, [[118, 236], [138, 236], [150, 268], [128, 258], [106, 268]]);
    } else {
      g.fillStyle = metal;
      g.fillRect(96, 162, 64, 92);
      g.fillRect(86, 148, 84, 18);
      for (const x of [86, 119, 152]) g.fillRect(x, 130, 18, 20);
      g.fillStyle = '#17100c';
      g.fillRect(117, 218, 22, 36);
      g.fillRect(122, 178, 12, 24);
    }
    // Light and shadow lying in the folds.
    for (let x = 0; x < 256; x++) {
      const s = Math.sin((x / 256) * FOLDS * Math.PI * 2);
      g.fillStyle = s > 0 ? `rgba(255,235,205,${s * 0.16})` : `rgba(0,0,0,${-s * 0.42})`;
      g.fillRect(x, 0, 1, 424);
    }
  });
}

/** One kind of thing and where a plan puts it. */
type Kind = { made: Instances[]; set(plan: Layout): void };
const hung = (made: Instances[], items: (plan: Layout) => Parameters<Instances['set']>[0]): Kind => ({ made, set: (plan) => made.forEach((m) => m.set(items(plan))) });

function banners(): Kind {
  const W = 0.78;
  const H = 1.2;
  const cloth = new THREE.PlaneGeometry(W, H, FOLDS * 6, 5);
  const p = cloth.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    let y = p.getY(i);
    const hang = (H / 2 - y) / H;
    if (y < -H / 2 + 0.01) y += 0.24 * (1 - Math.abs(x) / (W / 2));
    // Gathered at the rod, falling into deeper folds below it.
    p.setXYZ(i, x * (1 - 0.06 * Math.sin(hang * Math.PI)), y, Math.sin((x / W + 0.5) * FOLDS * Math.PI * 2) * (0.012 + 0.065 * hang) + 0.12 + hang * 0.03);
  }
  cloth.computeVertexNormals();
  // Two banners side by side on one sheet; each instance says which half it wears.
  const sheet = painted(512, 424, (g) => {
    g.drawImage(banner('#8d1f17', '#e9b54c', 'lily'), 0, 0);
    g.drawImage(banner('#1d3566', '#d5d9df', 'tower'), 256, 0);
  });
  const uv = cloth.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) / 2);
  const worn = dress(new THREE.MeshStandardMaterial({ map: sheet, roughness: 0.92, side: THREE.DoubleSide }), { hides: true, halves: true });
  const flags = instances(cloth, worn, 100);
  cloth.setAttribute('aHalf', new THREE.InstancedBufferAttribute(Float32Array.from({ length: 100 }, (_, i) => (i % 2) / 2), 1));
  const rod = mergeGeometries([
    new THREE.CylinderGeometry(0.03, 0.03, 0.98, 6).rotateZ(Math.PI / 2),
    ...[-0.49, 0.49].map((x) => new THREE.OctahedronGeometry(0.06).translate(x, 0, 0)),
  ].map((g) => (g.index ? g.toNonIndexed() : g)))!.translate(0, H / 2 + 0.01, 0.13);
  const brass = dress(new THREE.MeshStandardMaterial({ color: 0xa07a38, roughness: 0.35, metalness: 0.75 }), { hides: true });
  return hung([flags, instances(rod, brass, 100)], (plan) => plan.banners.map((f) => ({ matrix: wallMatrix(f, 0.86), cell: front(f) })));
}

/** Two rings in the wall, a heavy swag between them and a shackle hanging from each end. */
function chains(): Kind {
  const parts: THREE.BufferGeometry[] = [];
  const link = (x: number, y: number, z: number, along: number, flat: boolean) =>
    parts.push(
      new THREE.TorusGeometry(0.05, 0.017, 4, 7)
        .scale(1.3, 0.85, 1)
        .rotateX(flat ? Math.PI / 2 : 0)
        .rotateZ(along)
        .translate(x, y, z),
    );
  const HALF = 0.36;
  for (const side of [-1, 1]) {
    parts.push(new THREE.TorusGeometry(0.085, 0.024, 4, 10).translate(side * HALF, 0.02, 0.07));
    parts.push(new THREE.BoxGeometry(0.11, 0.11, 0.06).translate(side * HALF, 0.09, 0.03));
    for (let k = 1; k < 6; k++) link(side * HALF, -k * 0.095, 0.085, Math.PI / 2, k % 2 === 0);
    parts.push(new THREE.TorusGeometry(0.075, 0.028, 4, 9, Math.PI * 1.6).translate(side * HALF, -0.63, 0.09));
  }
  const links = 10;
  for (let k = 1; k < links; k++) {
    const t = k / links;
    const x = -HALF + 2 * HALF * t;
    const y = -0.34 * 4 * t * (1 - t);
    link(x, y, 0.1, Math.atan2(-0.34 * 4 * (1 - 2 * t), 2 * HALF), k % 2 === 0);
  }
  const iron = dress(new THREE.MeshStandardMaterial({ color: 0xa79c8e, roughness: 0.3, metalness: 0.72 }), { hides: true });
  return hung([instances(mergeGeometries(parts)!.scale(1.25, 1.25, 1), iron, 100)], (plan) => plan.chains.map((f) => ({ matrix: wallMatrix(f, 0.98), cell: front(f) })));
}

/** A drain painted into the floor: flush stones, a dark shaft, and bars across it. */
function grates(): Kind {
  const map = painted(256, 256, (g) => {
    g.fillStyle = 'rgb(62, 54, 44)';
    g.fillRect(0, 0, 256, 256);
    const stone = (points: [number, number][], tone: number) => shape(g, `rgb(${tone}, ${tone - 8}, ${tone - 18})`, points);
    stone([[4, 6], [250, 2], [212, 44], [44, 44]], 70);
    stone([[4, 6], [44, 44], [44, 212], [2, 250]], 66);
    stone([[250, 2], [252, 252], [212, 212], [212, 44]], 62);
    stone([[2, 250], [44, 212], [212, 212], [252, 252]], 68);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = i % 2 ? 'rgba(0,0,0,0.28)' : 'rgba(255,240,210,0.05)';
      g.fillRect((i * 67) % 256, (i * 131) % 256, 2 + (i % 3), 2 + ((i >> 2) % 3));
    }
    g.fillStyle = '#030202';
    g.fillRect(44, 44, 168, 168);
    const depth = g.createLinearGradient(0, 44, 0, 212);
    depth.addColorStop(0, 'rgba(0,0,0,0)');
    depth.addColorStop(1, 'rgba(70,60,46,0.45)');
    g.fillStyle = depth;
    g.fillRect(44, 44, 168, 168);
    for (let x = 58; x < 205; x += 29) {
      g.fillStyle = '#2b2622';
      g.fillRect(x, 44, 12, 168);
      g.fillStyle = '#574e45';
      g.fillRect(x, 44, 3, 168);
    }
    for (const y of [86, 164]) {
      g.fillStyle = '#342e29';
      g.fillRect(44, y, 168, 10);
      g.fillStyle = '#5c5248';
      g.fillRect(44, y, 168, 2);
    }
    // The lip throws shade down the near side of the hole.
    const lip = g.createLinearGradient(0, 44, 0, 90);
    lip.addColorStop(0, 'rgba(0,0,0,0.9)');
    lip.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = lip;
    g.fillRect(44, 44, 168, 46);
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.lineWidth = 5;
    g.strokeRect(3, 4, 249, 247);
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 2;
    g.strokeRect(43, 43, 170, 170);
  });
  const flat = new THREE.PlaneGeometry(0.86, 0.86).rotateX(-Math.PI / 2).translate(0, 0.005, 0);
  const material = dress(new THREE.MeshStandardMaterial({ map, roughness: 0.95, color: 0xb8b0a8 }), { hides: true, grime: 0.6 });
  return hung([instances(flat, material, 100)], (plan) =>
    plan.grates.map((f) => ({ matrix: new THREE.Matrix4().makeTranslation(f.x + f.nx * 0.62, 0, f.z + f.nz * 0.62), cell: front(f) })),
  );
}

const colour = (g: THREE.BufferGeometry, hex: number) => {
  const c = new THREE.Color(hex);
  const flat = g.index ? g.toNonIndexed() : g;
  const n = flat.getAttribute('position').count;
  flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
  return flat;
};

const placed = (list: Prop[]) =>
  list.map((p) => ({ matrix: new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromAxisAngle(UP, p.turn)).setPosition(p.x, 0, p.z), cell: p.cell }));

/** A stone coffin with a cross raised on its lid. */
function tombs(assets: Assets): Kind {
  const box = (w: number, h: number, d: number, y: number, x = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, 0);
  const geometry = mergeGeometries([
    box(0.98, 0.08, 0.38, 0.04),
    box(0.86, 0.3, 0.3, 0.23),
    ...[-0.4, 0, 0.4].map((x) => box(0.07, 0.3, 0.34, 0.23, x)),
    box(0.96, 0.09, 0.38, 0.43),
    box(0.58, 0.05, 0.07, 0.49),
    box(0.07, 0.05, 0.24, 0.49, -0.14),
  ])!;
  const stone = dress(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.85, 0.82, 0.76), roughness: 1 }), {
    maps: { ...assets.maps.block, scale: 0.7, bump: 0.8 },
    hides: true,
    grime: 0.7,
  });
  return hung([instances(geometry, stone, 8)], (plan) => placed(plan.tombs));
}

/** A round shield and a long sword, left leaning where their owner put them down. */
function arms(): Kind {
  const LEAN = -0.24;
  const shield = mergeGeometries([
    colour(new THREE.CylinderGeometry(0.25, 0.25, 0.045, 14).rotateX(Math.PI / 2), 0x6b241a),
    colour(new THREE.TorusGeometry(0.25, 0.024, 4, 14), 0x8d8478),
    colour(new THREE.SphereGeometry(0.075, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).translate(0, 0, 0.02), 0xa59a88),
    colour(new THREE.BoxGeometry(0.06, 0.46, 0.012).translate(0, 0, 0.026), 0xa8843c),
  ])!
    .translate(0, 0.25, 0)
    .rotateX(LEAN)
    .translate(-0.17, 0, 0.07);
  const sword = mergeGeometries([
    colour(new THREE.BoxGeometry(0.075, 0.6, 0.018).translate(0, 0.34, 0), 0xc4c6c8),
    colour(new THREE.ConeGeometry(0.052, 0.09, 4).rotateX(Math.PI).scale(1, 1, 0.25).translate(0, 0.0, 0), 0xc4c6c8),
    colour(new THREE.BoxGeometry(0.28, 0.045, 0.05).translate(0, 0.66, 0), 0xa8843c),
    colour(new THREE.CylinderGeometry(0.026, 0.026, 0.17, 6).translate(0, 0.76, 0), 0x3a2417),
    colour(new THREE.SphereGeometry(0.045, 7, 5).translate(0, 0.87, 0), 0xa8843c),
  ])!
    .translate(0, 0.04, 0)
    .rotateX(LEAN)
    .rotateY(0.12)
    .translate(0.2, 0, 0.13);
  const metal = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.55 }), { hides: true, grime: 0.3 });
  return hung([instances(mergeGeometries([shield, sword])!, metal, 8)], (plan) => placed(plan.arms));
}

/** Where each stub stands in a cluster: x, z, height. */
const STUBS = [[0, 0, 0.26], [0.1, 0.03, 0.17], [-0.09, 0.05, 0.12], [0.03, 0.1, 0.08], [-0.05, -0.04, 0.19]] as const;

function candles(): Kind {
  const geometry = mergeGeometries([
    ...STUBS.map(([x, z, h]) => colour(new THREE.CylinderGeometry(0.028, 0.034, h, 6).translate(x, h / 2, z), 0xd9c9a0)),
    colour(new THREE.CylinderGeometry(0.16, 0.19, 0.014, 9).translate(0, 0.007, 0.02), 0xab9a74),
  ])!;
  const wax = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), { hides: true });
  return hung([instances(geometry, wax, 16)], (plan) => placed(plan.candles));
}

/** The little flames on the candles that have been discovered. */
export function candleFlames(plan: Layout): Flame[] {
  const fire = new THREE.Color(1.0, 0.45, 0.1);
  return plan.candles.flatMap((p) =>
    STUBS.map(([x, z, h], k) => {
      const at = new THREE.Vector3(x, h + 0.035, z).applyAxisAngle(UP, p.turn);
      return { x: p.x + at.x, y: at.y, z: p.z + at.z, size: 0.065, colour: fire, core: new THREE.Color(0.9, 0.55, 0.15), seed: p.cell * 8 + k };
    }),
  );
}

export function createStory(assets: Assets): { object: THREE.Group; set(plan: Layout): void; dispose(): void } {
  const kinds = [banners(), chains(), grates(), tombs(assets), arms(), candles()];
  const group = new THREE.Group();
  group.add(...kinds.flatMap((k) => k.made.map((m) => m.mesh)));
  return {
    object: group,
    set: (plan) => kinds.forEach((k) => k.set(plan)),
    dispose() {
      // The cloth and the drain were painted here, so they are freed here.
      for (const { mesh } of kinds.flatMap((k) => k.made)) {
        const map = (mesh.material as THREE.MeshStandardMaterial).map;
        if (map instanceof THREE.CanvasTexture) map.dispose();
      }
      disposeInstances(kinds.flatMap((k) => k.made));
      group.removeFromParent();
    },
  };
}
