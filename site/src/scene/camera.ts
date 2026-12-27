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
/** How long a move the audience asked for goes on, held or not. */
const MOVE_S = 1.4;
/** World units from its view within which the camera counts as there. */
const NEAR = 4;

/** The closest the reveal goes: this much floor, however small the maze. */
const LEAST_X = 16;
const LEAST_Z = 10;

/** The maze's own ground, walls included, for the reveal to frame. */
export function mazePoints(truth: Uint8Array): THREE.Vector3[] {
  let c0 = COLS, c1 = 0, r0 = ROWS, r1 = 0;
  truth.forEach((floor, i) => {
    if (floor !== 1) return;
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    [c0, c1, r0, r1] = [Math.min(c0, c), Math.max(c1, c + 1), Math.min(r0, r), Math.max(r1, r + 1)];
  });
  if (c1 <= c0) return boardPoints();
  const x = (c0 + c1) / 2 - COLS / 2;
  const z = (r0 + r1) / 2 - ROWS / 2;
  const halfX = Math.max(LEAST_X, c1 - c0 + 2.5) / 2;
  const halfZ = Math.max(LEAST_Z, r1 - r0 + 2.5) / 2;
  const out: THREE.Vector3[] = [];
  for (const dx of [-halfX, halfX]) for (const dz of [-halfZ, halfZ]) for (const y of [0, 1.6]) out.push(new THREE.Vector3(x + dx, y, z + dz));
  return out;
}

/** High over `ground`, with the top `clear` of the picture left empty for the reveal's names. */
export function topPose(fov: number, aspect: number, ground: readonly THREE.Vector3[] = boardPoints(), clear = 0.18): Pose {
  const tan = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const inner = THREE.MathUtils.radToDeg(2 * Math.atan(tan * (1 - clear)));
  const { position, aim } = fitPose(ground, 72, 0, 0.96, inner, aspect / (1 - clear));
  // Raised by what was left out, so the ground sits in the lower part.
  const up = new THREE.Vector3().subVectors(position, aim);
  const lift = clear * tan * up.length();
  up.normalize();
  up.set(0, up.z, -up.y);
  return { position: position.addScaledVector(up, lift), aim: aim.addScaledVector(up, lift) };
}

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
  /** A wall tool is in hand. */
  tool: boolean;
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
  let press: { x: number; y: number; id: number } | null = null;
  /** A tool is in hand: the left button and one finger are its own. */
  let armed = false;
  let overhead: { ground?: THREE.Vector3[]; clear?: number } = {};

  const goFree = () => {
    if (mode === 'free' || mode === 'reveal') return;
    mode = 'free';
    onFree();
  };
  const down = (e: PointerEvent) => {
    // With a tool, only the right or middle button, or a second finger, turns the view.
    if (armed && e.button === 0 && e.isPrimary !== false) return;
    press = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const move = (e: PointerEvent) => {
    if (press && e.pointerId === press.id && e.buttons && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) goFree();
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

  /** A view the audience chose: it starts there and then. */
  const asked = () => {
    goal = undefined;
    finishing = MOVE_S;
    if (calm) cut = true;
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
    /** Asked for: it is taken at once, held or not. With a tool in hand, the whole map. */
    follow(inHand = false) {
      mode = 'director';
      if (inHand) director.widen();
      asked();
    },
    /** A wall tool is in hand: the whole map, so that any of it can be aimed at. `grown`: more of it is shown than a moment ago. */
    widen(grown = false) {
      if (mode !== 'director') return;
      // Already there: nothing moves under a hand that is about to aim.
      const there = !grown && director.shot.kind === 'wide' && shot === director.shot && goal && pose.position.distanceTo(goal.position) < NEAR;
      director.widen();
      if (!there) finishing = MOVE_S;
    },
    /** While a tool is in hand, a left drag or one finger no longer turns the view. */
    armed(on: boolean) {
      armed = on;
      const { ROTATE, DOLLY, PAN } = THREE.MOUSE;
      controls.mouseButtons = { LEFT: on ? null : ROTATE, MIDDLE: DOLLY, RIGHT: on ? ROTATE : PAN };
      controls.touches = { ONE: on ? null : THREE.TOUCH.ROTATE, TWO: on ? THREE.TOUCH.DOLLY_ROTATE : THREE.TOUCH.DOLLY_PAN };
    },
    free() {
      sync();
      mode = 'free';
    },
    robot(next: number) {
      mode = 'robot';
      slot = next;
      asked();
    },
    update(dt: number, sight: Sight) {
      if (mode === 'reveal') {
        flown += dt;
        const to = topPose(stage.camera.fov, stage.camera.aspect, overhead.ground, overhead.clear);
        const at = flight(from!, to, flown);
        pose.position.copy(at.position);
        pose.aim.copy(at.aim);
        if (flown >= FLIGHT_S) {
          arrived?.();
          arrived = undefined;
        }
        return;
      }
      // Explorers are still noted while it is held or another view is up, so that
      // news is not lost and old news goes stale.
      director.step(dt, { ...sight, busy: sight.busy || sight.tool || mode !== 'director' });
      if (mode === 'free') {
        controls.target.x = Math.max(-COLS / 2, Math.min(COLS / 2, controls.target.x));
        controls.target.z = Math.max(-ROWS / 2, Math.min(ROWS / 2, controls.target.z));
        pose.position.copy(hand.position);
        pose.aim.copy(controls.target);
        return;
      }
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
    /** Rises over `ground`, leaving `clear` of the top empty; with `still`, is there at once. */
    reveal(still: boolean, ground?: THREE.Vector3[], clear?: number): Promise<void> {
      mode = 'reveal';
      overhead = { ground, clear };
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
