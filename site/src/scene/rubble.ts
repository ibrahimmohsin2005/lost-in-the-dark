/**
 * The stone that moves: a length of wall falling into place, and the pieces a
 * struck one breaks into. Laid from the same dressed stone as the walls.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import type { Assets } from '../dungeon/assets';
import { isWall, type Known } from '../dungeon/known';
import { CAP_H, COURSES, stream, WALL_H, type Block } from '../dungeon/layout';
import { laid } from '../dungeon/masonry';
import { dress, hiddenDepth } from '../dungeon/shade';
import { chamfered } from '../dungeon/stone';

/** Walls falling at once, and pieces lying about at once. */
export const SLOTS = 12;
export const PIECES = 192;
const PIECES_PER_CELL = 6;
const GRAVITY = 17;

export interface Spot {
  x: number;
  z: number;
}
export const centreOf = (cell: number): Spot => ({ x: (cell % COLS) - COLS / 2 + 0.5, z: Math.floor(cell / COLS) - ROWS / 2 + 0.5 });

/** The stones of a wall standing on these cells: faced where it shows, capped round its top. */
export function wallStones(cells: readonly number[]): { faces: Block[]; caps: Block[]; heart: Block[] } {
  const faces: Block[] = [];
  const caps: Block[] = [];
  const heart: Block[] = [];
  const h = WALL_H / COURSES;
  for (const cell of cells) {
    const { x, z } = centreOf(cell);
    const random = stream(cell * 97 + 13);
    const stone = (list: Block[], dx: number, y: number, dz: number, turn: number, size: Block['size']) =>
      list.push({ x: x + dx, y, z: z + dz, turn: turn + (random() - 0.5) * 0.04, size, solid: true, variant: 0, tint: random(), cell: -1 });
    const inside = (dx: number, dz: number) => cells.includes(cell + dx + dz * COLS);
    for (const [nx, nz, turn] of [[0, -1, Math.PI], [1, 0, Math.PI / 2], [0, 1, 0], [-1, 0, -Math.PI / 2]] as const) {
      if (inside(nx, nz)) continue;
      /** A stone `length` long, `along` the face from its middle and `back` behind it. */
      const lay = (list: Block[], along: number, y: number, back: number, size: Block['size']) =>
        stone(list, nx * (0.5 - back) + (nz ? along : 0), y, nz * (0.5 - back) + (nx ? along : 0), turn, size);
      for (let k = 0; k < COURSES; k++) {
        const cut = 0.3 + random() * 0.4;
        lay(faces, cut / 2 - 0.5, h * (k + 0.5), 0.15, [cut - 0.022, h - 0.018, 0.3]);
        lay(faces, cut / 2, h * (k + 0.5), 0.15, [1 - cut - 0.022, h - 0.018, 0.3]);
      }
      lay(caps, 0, WALL_H + CAP_H / 2, 0.18, [0.98, CAP_H, 0.47]);
    }
    // Within the capstones, the rough heart of the wall.
    stone(heart, 0, WALL_H - 0.06, 0, 0, [0.99, 0.2, 0.99]);
  }
  return { faces, caps, heart };
}

interface Piece {
  age: number;
  life: number;
  at: THREE.Vector3;
  speed: THREE.Vector3;
  spin: THREE.Vector3;
  turn: THREE.Quaternion;
  size: THREE.Vector3;
}

export function createRubble(assets: Assets) {
  const object = new THREE.Group();
  const { block, dressed } = assets.maps;
  const material = (maps: typeof block, scale: number, bump: number) =>
    dress(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), { maps: { ...maps, scale, bump }, hides: true });
  const faceStone = chamfered(2, true);
  const faceMaterial = material(dressed, 0.21, 1.15);
  const capMaterial = material(block, 0.45, 0.6);
  const faces = laid(faceStone, faceMaterial, new THREE.Color(1.05, 0.96, 0.84), 0.75, SLOTS * 4 * 12);
  const caps = laid(faceStone, capMaterial, new THREE.Color(0.66, 0.63, 0.58), 0.45, SLOTS * 4 * 6);

  // Where it is about to land, darker as it nears.
  const shadowMaterial = new THREE.ShaderMaterial({
    vertexShader: `varying vec2 vUv; varying float vDark; void main() { vUv = uv - 0.5; vDark = instanceColor.r; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; varying float vDark; void main() { float d = max(abs(vUv.x), abs(vUv.y)) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, (1.0 - smoothstep(0.45, 1.0, d)) * vDark); }`,
    transparent: true,
    depthWrite: false,
  });
  const shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadowMaterial, SLOTS * 4);
  shadows.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SLOTS * 4 * 3), 3);
  shadows.count = 0;
  shadows.frustumCulled = false;
  shadows.renderOrder = 2;

  // The pieces: the same stone, with a fade of their own.
  const chip = chamfered(3, true);
  const chipGeometry = chip.geometry.clone();
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(PIECES), 1);
  chipGeometry.setAttribute('aFade', fade);
  chipGeometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(PIECES * 2).fill(-1), 2));
  chipGeometry.setDrawRange(chip.seen.start, chip.seen.count);
  const chipMaterial = material(dressed, 0.45, 1.3);
  const dressing = chipMaterial.onBeforeCompile;
  const key = chipMaterial.customProgramCacheKey();
  chipMaterial.onBeforeCompile = (shader, renderer) => {
    dressing.call(chipMaterial, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFade; varying float vAway;')
      .replace('#include <project_vertex>', 'vAway = aFade;\n#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAway;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= vAway) discard;');
  };
  chipMaterial.customProgramCacheKey = () => `${key}:pieces`;
  const chips = new THREE.InstancedMesh(chipGeometry, chipMaterial, PIECES);
  chips.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(PIECES * 3), 3);
  chips.count = 0;
  chips.castShadow = chips.receiveShadow = true;
  chips.frustumCulled = false;
  chips.customDepthMaterial = hiddenDepth();
  chips.onBeforeShadow = () => chipGeometry.setDrawRange(chip.shadow.start, chip.shadow.count);
  chips.onBeforeRender = () => chipGeometry.setDrawRange(chip.seen.start, chip.seen.count);

  const hearts = laid(faceStone, capMaterial, new THREE.Color(0.42, 0.39, 0.34), 0.5, SLOTS * 4);
  object.add(faces.mesh, caps.mesh, hearts.mesh, shadows, chips);
  faces.mesh.visible = caps.mesh.visible = hearts.mesh.visible = false;

  const pieces: Piece[] = [];
  let standing = 0;
  let next = 0;
  const random = stream(31337);
  const around = (a: number) => (random() - 0.5) * a;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const shown = new THREE.Vector3();
  const colour = new THREE.Color();

  /** Throws one piece; `tone` darkens it. */
  const throwOne = (at: THREE.Vector3, speed: THREE.Vector3, size: THREE.Vector3, life: number) => {
    const slot = next;
    next = (next + 1) % PIECES;
    pieces[slot] = { age: 0, life, at, speed, size, spin: new THREE.Vector3(around(16), around(16), around(16)), turn: new THREE.Quaternion().setFromEuler(new THREE.Euler(around(0.6), around(6.3), around(0.6))) };
    const warm = 0.8 + random() * 0.8;
    chips.setColorAt(slot, colour.setRGB(1.05 * warm, 0.94 * warm, 0.82 * warm));
    chips.instanceColor!.needsUpdate = true;
  };

  return {
    object,
    /** `lift` is how far above its place each cell's stones are; 0 has landed. */
    falling(walls: readonly (ReturnType<typeof wallStones> & { cells: readonly number[]; lift: number; near: number })[]) {
      // Nothing falling, and nothing was: no buffer need be sent again.
      if (!walls.length && !standing) return;
      standing = walls.length;
      const raise = (lift: number) => (b: Block) => (lift ? { ...b, y: b.y + lift } : b);
      faces.set(walls.flatMap((w) => w.faces.map(raise(w.lift))));
      caps.set(walls.flatMap((w) => w.caps.map(raise(w.lift))));
      hearts.set(walls.flatMap((w) => w.heart.map(raise(w.lift))));
      faces.mesh.visible = caps.mesh.visible = hearts.mesh.visible = walls.length > 0;
      let n = 0;
      for (const w of walls)
        for (const cell of w.cells) {
          if (w.near >= 1) continue;
          const { x, z } = centreOf(cell);
          const size = 1.9 - 0.7 * w.near;
          shadows.setMatrixAt(n, m.makeScale(size, 1, size).setPosition(x, 0.03, z));
          shadows.setColorAt(n++, colour.setRGB(0.25 + 0.5 * w.near, 0, 0));
        }
      shadows.count = n;
      shadows.instanceMatrix.needsUpdate = shadows.instanceColor!.needsUpdate = true;
    },
    /** A wall bursting apart, its cells' stones `lift` above where they would stand. */
    burst(cells: readonly number[], lift = 0) {
      const middle = cells.reduce((sum, cell) => ({ x: sum.x + centreOf(cell).x / cells.length, z: sum.z + centreOf(cell).z / cells.length }), { x: 0, z: 0 });
      for (const cell of cells) {
        const { x, z } = centreOf(cell);
        for (let n = 0; n < PIECES_PER_CELL; n++) {
          const at = new THREE.Vector3(x + around(0.8), lift + 0.2 + ((n % 3) + random()) * 0.35, z + around(0.8));
          const speed = new THREE.Vector3((at.x - middle.x) * 3.5 + around(4), 5 + random() * 7, (at.z - middle.z) * 3.5 + around(4));
          // A few great blocks among smaller ones.
          const big = n === 0 ? 0.78 : n < 3 ? 0.55 : 0.32;
          throwOne(at, speed, new THREE.Vector3(big * (0.9 + random() * 0.5), big * (0.6 + random() * 0.3), big * (0.7 + random() * 0.3)), 1.5 + random() * 0.8);
        }
      }
    },
    /** Grit thrown out from under a wall that has landed. */
    grit(cells: readonly number[]) {
      for (const cell of cells) {
        const { x, z } = centreOf(cell);
        for (const [nx, nz] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
          if (cells.includes(cell + nx + nz * COLS)) continue;
          const at = new THREE.Vector3(x + nx * 0.55 + (nz ? around(0.9) : 0), 0.15, z + nz * 0.55 + (nx ? around(0.9) : 0));
          const out = 2 + random() * 3;
          const small = 0.07 + random() * 0.11;
          throwOne(at, new THREE.Vector3(nx * out + around(1.5), 2 + random() * 3, nz * out + around(1.5)), new THREE.Vector3(small, small * 0.7, small), 0.8 + random() * 0.6);
        }
      }
    },
    /** Pieces still to be seen. */
    alive: () => pieces.reduce((n, p) => n + Number(p.age < p.life), 0),
    /** `known` is what stands: pieces bounce off it. */
    update(dt: number, known: Known) {
      if (!pieces.length) return;
      const solid = (x: number, z: number) => isWall(known, Math.floor(x + COLS / 2), Math.floor(z + ROWS / 2));
      let alive = 0;
      pieces.forEach((p, i) => {
        p.age += dt;
        const left = p.life - p.age;
        if (left > 0) {
          alive++;
          p.speed.y -= GRAVITY * dt;
          const x = p.at.x + p.speed.x * dt;
          const z = p.at.z + p.speed.z * dt;
          if (p.at.y < WALL_H && solid(x, p.at.z) && !solid(p.at.x, p.at.z)) p.speed.x *= -0.4;
          else p.at.x = x;
          if (p.at.y < WALL_H && solid(p.at.x, z) && !solid(p.at.x, p.at.z)) p.speed.z *= -0.4;
          else p.at.z = z;
          p.at.y += p.speed.y * dt;
          const floor = p.size.y / 2;
          if (p.at.y <= floor) {
            p.at.y = floor;
            p.speed.y = p.speed.y < -2 ? -p.speed.y * 0.28 : 0;
            const drag = Math.exp(-7 * dt);
            p.speed.x *= drag;
            p.speed.z *= drag;
            p.spin.multiplyScalar(drag);
          }
          const rate = p.spin.length();
          if (rate > 0.01) p.turn.premultiply(q.setFromAxisAngle(axis.copy(p.spin).divideScalar(rate), rate * dt));
        }
        const away = Math.max(0, Math.min(1, left / 0.55));
        fade.setX(i, away);
        chips.setMatrixAt(i, m.compose(p.at, p.turn, shown.copy(p.size).multiplyScalar(left > 0 ? 0.6 + 0.4 * away : 0)));
      });
      if (!alive) pieces.length = next = 0;
      chips.count = pieces.length;
      chips.visible = alive > 0;
      fade.needsUpdate = chips.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      object.removeFromParent();
      for (const stones of [faces, caps, hearts]) {
        stones.mesh.geometry.dispose();
        (stones.mesh.customDepthMaterial as THREE.Material).dispose();
        stones.mesh.dispose();
      }
      for (const mesh of [shadows, chips]) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      (chips.customDepthMaterial as THREE.Material).dispose();
      for (const each of [faceMaterial, capMaterial, chipMaterial, shadowMaterial]) each.dispose();
      faceStone.geometry.dispose();
      chip.geometry.dispose();
    },
  };
}
