/**
 * The drawing board: the dungeon itself, seen from above with every torch lit and
 * no explorers, plus the brush, the start mark and the glow on cut-off floor.
 * World units are cells, with the board centred on the origin.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import type { Assets } from '../dungeon/assets';
import { blankKnown, FLOOR, WALL, type Known } from '../dungeon/known';
import { createDungeon } from '../scene/dungeon';
import type { Tier } from '../scene/quality';
import type { Cast } from '../scene/robots';
import type { Stage, View } from '../scene/stage';
import type { Cell } from './draft';
import { el } from './dom';

/** Seconds without drawing before the stone is rebuilt. */
const SETTLE_S = 0.2;
/** How long the sketch of a change stays once the stone is there, and how long it takes to go. */
const LINGER_S = 0.25;
const GO_S = 0.2;

/** The height the pointer is read at, between the floor and the wall tops. */
const POINT_Y = 0.6;

export const boardKnown = (cells: Readonly<Uint8Array>): Known => {
  const known = blankKnown();
  cells.forEach((free, i) => (known[i] = free ? FLOOR : WALL));
  return known;
};

/** From high above, the playing area filling the picture. */
export function topView(): View {
  const points = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [0, 1.3].map((y) => new THREE.Vector3(x * (COLS / 2 + 1), y, z * (ROWS / 2 + 1)))));
  return { points, elevation: 80, azimuth: 0, fill: 0.99 };
}

export type Brush = 'carve' | 'fill' | 'start';
const BRUSH_COLOUR: Record<Brush, number> = { carve: 0xffd66b, fill: 0xdfe8ff, start: 0x8fd0ff };

const flat = (colour: number, opacity: number) =>
  new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthTest: false, depthWrite: false });

export function createBoard(options: { stage: Stage; assets: Assets; cast: Cast; host: HTMLElement; cells: Readonly<Uint8Array> }) {
  const { stage, host } = options;
  const dungeon = createDungeon({ ...options, ids: [] });
  const shown = Uint8Array.from(options.cells);
  dungeon.fog.setKnown(0, boardKnown(shown));
  dungeon.hold(topView());
  dungeon.settle();
  /** The cells as drawn. The stone (`shown`) catches up when the drawing pauses. */
  const drawn = shown.slice();

  const overlay = new THREE.Group();
  // More light than a race has, so uncut rock reads as stone on a projector.
  overlay.add(new THREE.HemisphereLight(0xffe2bc, 0x5a4632, 0.7));
  stage.scene.add(overlay);
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, order: number, parent: THREE.Object3D) => {
    const m = new THREE.Mesh(geometry.rotateX(-Math.PI / 2), material);
    m.renderOrder = order;
    parent.add(m);
    return m;
  };

  /** A square outline `size` cells across. */
  const outline = (size: number, width: number) => {
    const outer = size / 2 + width / 2;
    const inner = size / 2 - width / 2;
    const square = (to: THREE.Path, h: number) => to.moveTo(-h, -h).lineTo(h, -h).lineTo(h, h).lineTo(-h, h).closePath();
    const shape = new THREE.Shape();
    square(shape, outer);
    const hole = new THREE.Path();
    square(hole, inner);
    shape.holes.push(hole);
    return new THREE.ShapeGeometry(shape);
  };

  // The brush.
  const cursor = new THREE.Group();
  const edge = flat(0xffffff, 0.95);
  const wash = flat(0xffffff, 0.2);
  mesh(outline(2, 0.22), edge, 12, cursor);
  mesh(new THREE.PlaneGeometry(2, 2), wash, 11, cursor);
  cursor.visible = false;
  overlay.add(cursor);

  // The start: a ringed compass star, like the one on the maps.
  const mark = new THREE.Group();
  mesh(new THREE.CircleGeometry(0.82, 40), flat(0x0d2b4a, 0.9), 8, mark);
  mesh(new THREE.RingGeometry(0.82, 1.02, 40), flat(0xfff0c0, 1), 9, mark);
  const points = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4 + Math.PI / 2;
    const reach = i % 2 ? 0.28 : 1;
    return new THREE.Vector2(Math.cos(a) * reach, Math.sin(a) * reach);
  });
  mesh(new THREE.ShapeGeometry(new THREE.Shape(points.map((p) => p.multiplyScalar(0.72)))), flat(0xffd66b, 1), 10, mark);
  mark.visible = false;
  overlay.add(mark);

  // Floor nobody can reach.
  const glow = flat(0xff4fb0, 0.6);
  const rim = flat(0xffd0ec, 0.9);
  const cut = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), glow, COLS * ROWS);
  cut.renderOrder = 7;
  cut.count = 0;
  cut.frustumCulled = false;
  overlay.add(cut);
  const edges = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.2).rotateX(-Math.PI / 2), rim, COLS * ROWS * 4);
  edges.renderOrder = 8;
  edges.count = 0;
  edges.frustumCulled = false;
  overlay.add(edges);

  // A change is sketched in flat floor or rock at once, and the stone follows.
  const changed = new Set<number>();
  const sketch = (map: THREE.Texture, colour: THREE.Color) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['uv', 2]] as const)
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(COLS * ROWS * 6 * size), size).setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0, 0);
    const material = new THREE.MeshBasicMaterial({ map, color: colour, transparent: true, depthTest: false, depthWrite: false });
    const m = new THREE.Mesh(geometry, material);
    m.renderOrder = 6;
    m.frustumCulled = false;
    overlay.add(m);
    return m;
  };
  const sketches = [
    sketch(options.assets.maps.rubble.diff, new THREE.Color(0.34, 0.31, 0.28)),
    sketch(options.assets.maps.floor.diff, new THREE.Color(2.1, 1.25, 0.7)),
  ];
  const redraw = () => {
    const count = [0, 0];
    for (const i of changed) {
      const which = drawn[i]!;
      const geometry = sketches[which]!.geometry;
      const position = geometry.getAttribute('position') as THREE.BufferAttribute;
      const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
      const c = i % COLS;
      const r = Math.floor(i / COLS);
      for (const [dx, dz] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] as const) {
        const n = count[which]!++;
        position.setXYZ(n, c + dx - COLS / 2, POINT_Y, r + dz - ROWS / 2);
        uv.setXY(n, (c + dx) / 4, (r + dz) / 4);
      }
    }
    sketches.forEach((m, which) => {
      m.geometry.setDrawRange(0, count[which]!);
      for (const a of Object.values(m.geometry.attributes)) a.needsUpdate = true;
    });
  };
  let held = false;
  let idle = 0;
  let built = 0;

  const layer = el('div', { class: 'board-labels' });
  const startLabel = el('div', { class: 'pin start' }, 'Start');
  const cutLabel = el('div', { class: 'pin cut' }, 'No way in');
  layer.append(startLabel, cutLabel);
  host.append(layer);
  let startAt: THREE.Vector3 | null = null;
  let cutAt: THREE.Vector3 | null = null;

  const world = (u: number, v: number, y = POINT_Y) => new THREE.Vector3(u - COLS / 2, y, v - ROWS / 2);
  const screen = (at: THREE.Vector3) => {
    const p = at.clone().project(stage.camera);
    const box = stage.renderer.domElement.getBoundingClientRect();
    return { x: box.left + ((p.x + 1) / 2) * box.width, y: box.top + ((1 - p.y) / 2) * box.height };
  };
  const place = (label: HTMLElement, at: THREE.Vector3 | null) => {
    label.hidden = !at;
    if (!at) return;
    const { x, y } = screen(at);
    label.style.translate = `${x}px ${y}px`;
  };
  const untag = stage.onDraw(() => {
    place(startLabel, startAt);
    place(cutLabel, cutAt);
  });

  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -POINT_Y);
  const hit = new THREE.Vector3();
  const spot = new THREE.Matrix4();
  let time = 0;

  return {
    /** Shows these cells: sketched at once, built in stone once the drawing pauses. */
    show(cells: Readonly<Uint8Array>) {
      let any = false;
      cells.forEach((free, i) => {
        if (free === drawn[i]) return;
        drawn[i] = free;
        changed.add(i);
        any = true;
      });
      if (!any) return;
      idle = built = 0;
      for (const m of sketches) m.material.opacity = 1;
      redraw();
    },
    /** While a stroke is under way the stone waits for it. */
    hold(on: boolean) {
      held = on;
    },
    setStart(start: Readonly<Cell> | null) {
      mark.visible = !!start;
      // The explorers' first pixel is at the right edge of the start cell.
      startAt = start ? world(start.c + 0.95, start.r + 0.45, 1.3) : null;
      if (startAt) mark.position.set(startAt.x, POINT_Y, startAt.z);
    },
    setCutOff(cells: readonly Cell[]) {
      const has = new Set(cells.map(({ c, r }) => r * COLS + c));
      cut.count = cells.length;
      let n = 0;
      cells.forEach(({ c, r }, i) => {
        cut.setMatrixAt(i, spot.makeTranslation(world(c + 0.5, r + 0.5, 1.25)));
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          if (has.has((r + dr) * COLS + c + dc)) continue;
          spot.makeRotationY(dc ? Math.PI / 2 : 0).setPosition(world(c + 0.5 + dc * 0.5, r + 0.5 + dr * 0.5, 1.26));
          edges.setMatrixAt(n++, spot);
        }
      });
      edges.count = n;
      cut.instanceMatrix.needsUpdate = edges.instanceMatrix.needsUpdate = true;
      const first = cells[0];
      cutAt = first ? world(first.c + 1, first.r, 1.3) : null;
    },
    /** The brush over the 2 x 2 block whose top-left cell this is, or over the start. */
    setCursor(at: Readonly<Cell> | null, brush: Brush) {
      cursor.visible = !!at;
      if (!at) return;
      edge.color.set(BRUSH_COLOUR[brush]);
      wash.color.set(BRUSH_COLOUR[brush]);
      cursor.position.copy(world(at.c + 1, at.r + 1));
    },
    /** Where on the board a pointer is, in cells with fractions; null when off it. */
    pick(clientX: number, clientY: number): { u: number; v: number } | null {
      const box = stage.renderer.domElement.getBoundingClientRect();
      const x = ((clientX - box.left) / box.width) * 2 - 1;
      const y = 1 - ((clientY - box.top) / box.height) * 2;
      ray.setFromCamera(new THREE.Vector2(x, y), stage.camera);
      if (!ray.ray.intersectPlane(plane, hit)) return null;
      const u = hit.x + COLS / 2;
      const v = hit.z + ROWS / 2;
      return u < -1 || v < -1 || u > COLS + 1 || v > ROWS + 1 ? null : { u, v };
    },
    /** Where a point of the board is on the page. */
    screenOf: (u: number, v: number) => screen(world(u, v)),
    update(dt: number) {
      time += dt;
      glow.opacity = 0.38 + 0.3 * Math.sin(time * 4);
      idle += dt;
      if (!held && idle >= SETTLE_S && drawn.some((v, i) => v !== shown[i])) {
        shown.set(drawn);
        // All in one report: cell by cell would join the knowledge hundreds of times.
        dungeon.fog.setKnown(0, boardKnown(shown));
      }
      dungeon.update(dt);
      // On the board nothing dissolves or eases in: it is there, or it is not yet.
      dungeon.walls.update(1);
      dungeon.fog.settle();
      if (!changed.size) return;
      const standing = dungeon.walls.built;
      if (!drawn.every((free, i) => standing[i] === (free ? FLOOR : WALL))) return;
      built += dt;
      const opacity = Math.min(1, Math.max(0, 1 - (built - LINGER_S) / GO_S));
      for (const m of sketches) m.material.opacity = opacity;
      if (opacity > 0) return;
      changed.clear();
      redraw();
      for (const m of sketches) m.material.opacity = 1;
    },
    setTier: (tier: Tier) => dungeon.setTier(tier),
    dispose() {
      untag();
      layer.remove();
      overlay.removeFromParent();
      overlay.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      });
      cut.dispose();
      edges.dispose();
      dungeon.dispose();
    },
  };
}
