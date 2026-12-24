/**
 * TEMPORARY: the look test, deleted when the live race arrives. One robot walks
 * a fixed tour of the maze and the other three stand where they are put.
 *
 * ?t=20 holds the tour at 20 s, ?r2=12,9 places a robot on a grid corner,
 * ?stuck=2 breaks one, ?sweep=400 holds every sweep at 400 ms, ?close=1 zooms in.
 */
import * as THREE from 'three';
import { CELL, COLS, ROWS, toPixels, type Maze } from './engine/grid';
import { createFieldTexture, createFog, type Slot } from './scene/fog';
import { computeLit, LIT_H, LIT_W } from './scene/lights';
import { uniforms } from './scene/materials';
import type { Quality } from './scene/quality';
import { createRobots } from './scene/robots';
import type { Stage } from './scene/stage';
import type { Walls } from './scene/walls';

interface Point {
  x: number;
  y: number;
}

const SPEED = 40; // px per second
const SWEEP_EVERY = 48; // px of travel
const FOG_IN_MS = 1200;
const SLOTS = [0, 1, 2, 3] as const;

/** Grid corners with all four cells round them free: room for a robot. */
function corners({ cells }: Maze) {
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS && cells[r * COLS + c] === 1;
  return (c: number, r: number) => free(c, r) && free(c - 1, r) && free(c, r - 1) && free(c - 1, r - 1);
}

/** Breadth first over the open corners, from one of them. */
function search(open: (c: number, r: number) => boolean, from: number) {
  const parent = new Map<number, number>([[from, from]]);
  const order = [from];
  for (let head = 0; head < order.length; head++) {
    const i = order[head]!;
    for (const [dc, dr] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const c = (i % COLS) + dc;
      const r = Math.floor(i / COLS) + dr;
      const next = r * COLS + c;
      if (!open(c, r) || parent.has(next)) continue;
      parent.set(next, i);
      order.push(next);
    }
  }
  return { parent, order };
}

const point = (i: number): Point => ({ x: (i % COLS) * CELL, y: Math.floor(i / COLS) * CELL });

/** A repeatable walk that passes near everywhere, and places for the other three. */
function plan(maze: Maze) {
  const open = corners(maze);
  const all: number[] = [];
  for (let r = 1; r < ROWS; r++) for (let c = 1; c < COLS; c++) if (open(c, r)) all.push(r * COLS + c);
  const startAt = { x: (maze.start.c + 0.5) * CELL, y: (maze.start.r + 0.5) * CELL };
  const gap = (i: number) => Math.hypot(point(i).x - startAt.x, point(i).y - startAt.y);
  const start = all.reduce((a, b) => (gap(b) < gap(a) ? b : a));

  // The others start a short way off, spread out from each other.
  const near = search(open, start).order;
  const chosen = [start];
  const apart = (i: number, j: number) => Math.hypot((i % COLS) - (j % COLS), Math.floor(i / COLS) - Math.floor(j / COLS));
  for (const share of [0.12, 0.24, 0.4]) {
    const from = Math.floor(near.length * share);
    chosen.push(near.slice(from).find((i) => chosen.every((j) => apart(i, j) >= 5)) ?? near[from]!);
  }
  // The tour keeps clear of them, unless that would cut off much of the maze.
  const around = (c: number, r: number) => open(c, r) && chosen.slice(1).every((i) => apart(i, r * COLS + c) >= 2);
  const roomy = search(around, start).order.length > near.length * 0.8 ? around : open;

  const covered = new Set<number>();
  const cover = (i: number) => {
    for (let r = -3; r <= 3; r++) for (let c = -3; c <= 3; c++) covered.add(i + r * COLS + c);
  };
  const path = [start];
  cover(start);
  for (;;) {
    const { parent, order } = search(roomy, path.at(-1)!);
    const goal = order.find((i) => !covered.has(i));
    if (goal === undefined) break;
    const leg: number[] = [];
    for (let i = goal; i !== path.at(-1); i = parent.get(i)!) leg.push(i);
    for (const i of leg.reverse()) {
      path.push(i);
      cover(i);
    }
  }
  return { path: path.map(point), parked: chosen.slice(1).map(point) };
}

export function startLook(options: {
  stage: Stage;
  walls: Walls;
  maze: Maze;
  params: URLSearchParams;
  quality: Quality;
  host: HTMLElement;
}) {
  const { stage, maze, params, quality, host } = options;
  const pixels = toPixels(maze);
  const { path, parked } = plan(maze);
  const length = (path.length - 1) * CELL;

  const fog = createFog();
  const robots = createRobots(['ariadne', 'large', 'hdplanner', 'ours']);
  const lit = computeLit(pixels, []);
  const litTexture = createFieldTexture(lit);
  uniforms.uLit.value = litTexture;
  const known = SLOTS.map(() => new Uint8Array(LIT_W * LIT_H));

  const poses = [{ ...path[0]!, heading: 0 }, ...parked.map((p, i) => ({ ...p, heading: [2.4, -0.7, 0.9][i]! }))];
  SLOTS.forEach((slot) => {
    const given = params.get(`r${slot + 1}`)?.split(',').map(Number);
    if (given?.length === 2 && given.every(Number.isFinite)) Object.assign(poses[slot]!, { x: given[0]! * CELL, y: given[1]! * CELL });
  });

  let travelled = 0;
  let paused = false;
  let started = false;
  let held = false;
  let selected: Slot = 0;
  let fogAge = 0;
  let sinceSweep = 0;

  const along = (distance: number) => {
    const d = Math.min(length, Math.max(0, distance));
    const i = Math.min(path.length - 2, Math.floor(d / CELL));
    const [a, b] = [path[i]!, path[i + 1]!];
    const v = d / CELL - i;
    return { x: a.x + (b.x - a.x) * v, y: a.y + (b.y - a.y) * v, heading: Math.atan2(b.y - a.y, b.x - a.x) };
  };

  const shine = () => {
    computeLit(pixels, poses, lit);
    litTexture.needsUpdate = true;
    SLOTS.forEach((slot) => {
      const map = known[slot]!;
      let grew = false;
      for (let i = 0; i < map.length; i++)
        if (!map[i] && lit[i * 4 + slot]) {
          map[i] = 1;
          grew = true;
        }
      if (grew) fog.setKnown(slot, map);
      robots[slot]!.setPose(poses[slot]!.x, poses[slot]!.y, poses[slot]!.heading);
    });
  };

  const walk = (distance: number) => {
    travelled = distance;
    const next = along(travelled);
    // Turn smoothly into corners.
    const turn = Math.atan2(Math.sin(next.heading - poses[0]!.heading), Math.cos(next.heading - poses[0]!.heading));
    poses[0] = { x: next.x, y: next.y, heading: poses[0]!.heading + turn * 0.18 };
  };

  // ---- the page ---------------------------------------------------------
  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = `<div class="label">LOOK TEST, NOT A LIVE RACE</div>
    <div class="stats"><div class="fps"></div><div class="gpu"></div></div>
    <div class="help">1–4 pick a robot, click the floor to place it · S sweep · X stuck · Space pause</div>`;
  const gl = stage.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  hud.querySelector('.gpu')!.textContent = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const fps = hud.querySelector('.fps')!;
  let frames = 0;
  let since = 0;

  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ray = new THREE.Raycaster();
  stage.renderer.domElement.addEventListener('click', (event) => {
    if (!started) return;
    const { left, top, width, height } = stage.renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - left) / width) * 2 - 1, 1 - ((event.clientY - top) / height) * 2), stage.camera);
    const hit = ray.ray.intersectPlane(floor, new THREE.Vector3());
    if (!hit) return;
    const c = Math.round(hit.x + COLS / 2);
    const r = Math.round(hit.z + ROWS / 2);
    if (!corners(maze)(c, r)) return;
    if (selected === 0) paused = true;
    Object.assign(poses[selected]!, { x: c * CELL, y: r * CELL });
    shine();
    robots[selected]!.sweep();
  });
  const stuck = new Set<number>();
  addEventListener('keydown', (event) => {
    const pick = ['1', '2', '3', '4'].indexOf(event.key);
    if (pick >= 0) selected = pick as Slot;
    else if (event.key === ' ') paused = !paused;
    else if (event.key === 's') robots[selected]!.sweep();
    else if (event.key === 'x') {
      if (!stuck.delete(selected)) stuck.add(selected);
      robots[selected]!.setState(stuck.has(selected) ? 'stuck' : 'ok');
    }
  });

  stage.onFrame((dt) => {
    frames++;
    since += dt;
    if (since >= 0.5) {
      fps.textContent = `${Math.round(frames / since)} fps`;
      frames = since = 0;
    }
    if (!started) return;
    fog.object.visible = quality.tier < 2;
    const step = Math.min(dt, 0.05);
    fogAge += step * 1000;
    if (!held) uniforms.uFog.value = Math.min(1, fogAge / FOG_IN_MS);
    fog.update(step);
    if (!held && !paused) {
      walk(travelled + SPEED * step);
      shine();
      sinceSweep += SPEED * step;
      if (sinceSweep >= SWEEP_EVERY) {
        sinceSweep = 0;
        robots[0]!.sweep();
      }
      // Start the tour again, in the dark.
      if (travelled > length + SPEED * 4) {
        travelled = 0;
        known.forEach((map, slot) => {
          map.fill(0);
          fog.setKnown(slot as Slot, map);
        });
      }
    }
    if (!params.has('sweep')) robots.forEach((robot) => robot.update(step));
  });

  return {
    /** Called once the walls have risen; `still` holds the moment given by ?t. */
    begin(still: boolean) {
      started = true;
      held = still;
      stage.scene.add(fog.object, ...robots.map((r) => r.object));
      host.append(hud);
      if (still) {
        const end = Math.min(length, Math.max(0, Number(params.get('t')) * SPEED || 0));
        for (let d = 0; d < end; d += 6) {
          walk(d);
          shine();
        }
        walk(end);
        const ahead = along(end);
        poses[0] = { ...poses[0]!, heading: ahead.heading };
        uniforms.uFog.value = 1;
      }
      shine();
      fog.update(10); // what is already known needs no easing
      const broken = Number(params.get('stuck')) - 1;
      if (robots[broken]) robots[broken].setState('stuck');
      robots.forEach((robot) => {
        robot.update(0);
        if (!params.has('sweep')) return void (still || robot.sweep());
        robot.sweep();
        robot.update(Number(params.get('sweep')) / 1000 || 0);
      });
      if (params.has('close')) {
        const box = new THREE.Box3();
        for (const robot of robots) box.expandByPoint(robot.object.position);
        stage.frame(box.expandByVector(new THREE.Vector3(1.6, 1.4, 1.8)));
      }
    },
  };
}
