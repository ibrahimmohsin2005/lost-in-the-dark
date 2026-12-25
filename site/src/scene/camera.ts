/**
 * The race's cameras: the director, the explorer view, the free camera and the
 * reveal's flight. The stage draws from wherever this says.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { COLS, ROWS } from '../engine/grid';
import { boardPoints, fitPose, glide, knownPoints, type Pose } from '../dungeon/framing';
import type { Known } from '../dungeon/known';
import { createDirector, type Shot, type Watched } from './director';
import type { Stage } from './stage';

export type Mode = 'director' | 'free' | 'robot' | 'reveal';

export const FLIGHT_S = 3;
/** Never level with the floor, and never below it. */
export const FREE_LIMITS = { minPolarAngle: 0.05, maxPolarAngle: 1.2, minDistance: 7, maxDistance: 95 };
/** A press that moves further than this is a drag, not a click. */
export const DRAG_PX = 6;

/** High over the whole board, with room left above it for the reveal's names. */
export const topPose = (fov: number, aspect: number): Pose =>
  fitPose([...boardPoints(), new THREE.Vector3(0, 0, -ROWS / 2 - 5.5)], 72, 0, 0.99, fov, aspect);

const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

export function flight(from: Pose, to: Pose, t: number): Pose {
  const k = ease(Math.max(0, Math.min(1, t / FLIGHT_S)));
  return { position: from.position.clone().lerp(to.position, k), aim: from.aim.clone().lerp(to.aim, k) };
}

/** The corners of a patch of floor, headroom included. */
function patch(x: number, z: number, halfX: number, halfZ: number) {
  const out: THREE.Vector3[] = [];
  for (const dx of [-halfX, halfX]) for (const dz of [-halfZ, halfZ]) for (const y of [0, 2.4]) out.push(new THREE.Vector3(x + dx, y, z + dz));
  return out;
}

/** What is known within a few squares of a figure: the close shot frames that, not the dark beside it. */
function around(known: Known, stand: THREE.Vector3): Known {
  return known.map((v, i) => {
    const x = (i % COLS) + 0.5 - COLS / 2;
    const z = Math.floor(i / COLS) + 0.5 - ROWS / 2;
    return Math.abs(x - stand.x) <= 6.5 && Math.abs(z - stand.z) <= 4.5 ? v : 0;
  });
}

export interface Sight {
  known: Known;
  /** Where each figure stands, by slot. */
  stands: readonly THREE.Vector3[];
  explorers: readonly Watched[];
  busy: boolean;
}

export function createCamera(stage: Stage) {
  const pose = stage.pose();
  stage.pilot(() => pose);
  const canvas = stage.renderer.domElement;
  const director = createDirector();

  // The controls steer a camera of their own, kept where the picture is until a
  // drag takes over, so that the first drag already turns it.
  const hand = new THREE.PerspectiveCamera();
  const controls = new OrbitControls(hand, canvas);
  Object.assign(controls, FREE_LIMITS, { screenSpacePanning: false });
  const sync = () => {
    hand.position.copy(pose.position);
    controls.target.copy(pose.aim);
    hand.lookAt(pose.aim);
  };
  sync();

  let mode: Mode = 'director';
  let slot = 0;
  let goal: Pose | undefined;
  let shot: Shot | undefined;
  let clock = 0;
  let stale = 0;
  let cut = false;
  /** Seconds a move the audience asked for has left, held or not. */
  let finishing = 0;
  /** With reduced motion nothing sways, and a change of view is a cut, not a flight. */
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let from: Pose | undefined;
  let flown = 0;
  let arrived: (() => void) | undefined;
  let onFree = () => {};
  let press: { x: number; y: number } | null = null;

  const goFree = () => {
    if (mode === 'free' || mode === 'reveal') return;
    mode = 'free';
    onFree();
  };
  const down = (e: PointerEvent) => void (press = { x: e.clientX, y: e.clientY });
  const move = (e: PointerEvent) => {
    if (press && e.buttons && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) goFree();
  };
  const up = () => void (press = null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('wheel', goFree, { passive: true });
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);

  const aimAt = (sight: Sight): Pose => {
    const { fov, aspect } = stage.camera;
    const sway = calm ? 0 : Math.sin((clock * Math.PI * 2) / 48);
    if (mode === 'robot') {
      const stand = sight.stands[slot]!;
      return fitPose(knownPoints(sight.known, [stand]), 60, 0, 0.93, fov, aspect);
    }
    const now = director.shot;
    if (now.kind === 'explorer') {
      const stand = sight.stands[sight.explorers.findIndex((e) => e.id === now.id)]!;
      return fitPose(knownPoints(around(sight.known, stand), [stand]), 47, 9 + 13 * sway, 0.97, fov, aspect);
    }
    if (now.kind === 'spot') return fitPose(patch(now.x, now.z, 5.5, 4), 50, -8 + 10 * sway, 0.97, fov, aspect);
    return fitPose(knownPoints(sight.known, sight.stands), 55, -3 + 15 * sway, 0.95, fov, aspect);
  };

  return {
    director,
    get mode() {
      return mode;
    },
    get slot() {
      return slot;
    },
    /** Told when a drag or the wheel has taken the camera. */
    onFree(tell: () => void) {
      onFree = tell;
    },
    /** Stands at its view at the next update, without flying there. */
    snap() {
      cut = true;
    },
    follow() {
      mode = 'director';
      goal = undefined;
    },
    /** A wall tool is in hand: the whole map, so that any of it can be aimed at. */
    widen() {
      if (mode !== 'director' || director.shot.kind === 'wide') return;
      director.widen();
      finishing = 1.4;
    },
    free() {
      sync();
      mode = 'free';
    },
    robot(next: number) {
      mode = 'robot';
      slot = next;
      goal = undefined;
    },
    update(dt: number, sight: Sight) {
      if (mode === 'reveal') {
        flown += dt;
        const to = topPose(stage.camera.fov, stage.camera.aspect);
        const at = flight(from!, to, flown);
        pose.position.copy(at.position);
        pose.aim.copy(at.aim);
        if (flown >= FLIGHT_S) {
          arrived?.();
          arrived = undefined;
        }
        return;
      }
      if (mode === 'free') {
        controls.target.x = Math.max(-COLS / 2, Math.min(COLS / 2, controls.target.x));
        controls.target.z = Math.max(-ROWS / 2, Math.min(ROWS / 2, controls.target.z));
        pose.position.copy(hand.position);
        pose.aim.copy(controls.target);
        return;
      }
      // Explorers are still noted while it is held, so that news is not lost.
      if (mode === 'director') director.step(dt, sight);
      finishing = Math.max(0, finishing - dt);
      if (!sight.busy || finishing > 0) {
        clock += dt;
        stale -= dt;
        // Framing walks every known cell: a few times a second is plenty.
        if (!goal || stale <= 0 || director.shot !== shot) {
          if (calm && director.shot !== shot) cut = true;
          shot = director.shot;
          goal = aimAt(sight);
          stale = 0.25;
        }
        glide(pose.position, goal.position, dt, 2.4);
        glide(pose.aim, goal.aim, dt, 2.4);
      }
      if (cut) {
        cut = false;
        goal = aimAt(sight);
        pose.position.copy(goal.position);
        pose.aim.copy(goal.aim);
      }
      if (!press) sync();
    },
    /** Rises over the whole board; with `still`, is there at once. */
    reveal(still: boolean): Promise<void> {
      mode = 'reveal';
      from = { position: pose.position.clone(), aim: pose.aim.clone() };
      flown = still ? FLIGHT_S : 0;
      return new Promise((resolve) => (arrived = resolve));
    },
    skip() {
      flown = FLIGHT_S;
    },
    dispose() {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('wheel', goFree);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      controls.dispose();
      stage.pilot(null);
    },
  };
}
