/**
 * The end of a race: the camera rises, the darkness burns back from the start
 * until the whole maze stands there, and every explorer's way is drawn at once.
 * Then the result. It can be skipped, and with reduced motion nothing flies.
 */
import * as THREE from 'three';
import { CELL, COLS, ROWS } from '../engine/grid';
import type { RobotId } from '../engine/policy';
import { FLOOR, UNKNOWN, WALL } from '../dungeon/known';
import { NOISE, uniforms } from '../dungeon/shade';
import { FLIGHT_S, mazePoints, type createCamera } from '../scene/camera';
import type { Dungeon } from '../scene/dungeon';
import { createRoutes } from '../scene/routes';
import { ROBOT_COLOURS, ROBOT_NAMES } from '../scene/robots';
import type { Stage } from '../scene/stage';
import { button, el } from './dom';
import { squares } from './words';

/** Seconds: when the burning begins and how long it takes, then the trails. */
const BURN_FROM = 0.5;
const BURN_S = 2.6;
const ROUTES_FROM = FLIGHT_S + 0.2;
const ROUTES_S = 4;
const AFTER_S = 1.3;
/** How often the burnt ground is laid as stone. */
const STEP_S = 0.22;
/** Until it has been seen this long, a press or a key does not end it. */
const SKIP_AFTER = 0.7;

/** The front of the burning: a ring of embers running out over the board. */
function embers(centre: THREE.Vector2) {
  const material = new THREE.ShaderMaterial({
    uniforms: { uCentre: { value: centre }, uReach: { value: 0 }, uShown: { value: 0 }, uTime: uniforms.uTime },
    vertexShader: `varying vec2 vAt; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
uniform vec2 uCentre; uniform float uReach, uShown, uTime; varying vec2 vAt;
${NOISE}
void main() {
  vec2 p = vAt - uCentre;
  float n = fbm(vAt * 0.8 + vec2(uTime * 0.4, -uTime * 0.7));
  float d = length(p) + (n - 0.5) * 3.2 - uReach;
  float front = exp(-d * d * 3.5);
  float wake = smoothstep(-3.5, 0.0, d) * (1.0 - smoothstep(-0.1, 0.1, d));
  float flecks = step(0.78, fbm(vAt * 4.0 - vec2(0.0, uTime * 3.0)));
  vec3 c = vec3(1.0, 0.3, 0.035) * (front * 0.75 + wake * (0.06 + flecks * 0.7)) + vec3(1.0, 0.7, 0.3) * pow(front, 6.0) * 0.35;
  gl_FragColor = vec4(c * uShown, 1.0);
}`,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(COLS, ROWS).rotateX(-Math.PI / 2), material);
  mesh.position.y = 1.2;
  mesh.renderOrder = 6;
  mesh.visible = false;
  return mesh;
}

export interface RevealOptions {
  stage: Stage;
  dungeon: Dungeon;
  camera: ReturnType<typeof createCamera>;
  /** The maze as it now stands: 1 for floor. */
  truth: Uint8Array;
  start: { c: number; r: number };
  /** In maze pixels. */
  ways: readonly { id: RobotId; points: readonly { x: number; y: number }[] }[];
  host: HTMLElement;
  done(): void;
}

export function createReveal({ stage, dungeon, camera, truth, start, ways, host, done }: RevealOptions) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const centre = new THREE.Vector2(start.c + 1 - COLS / 2, start.r + 1 - ROWS / 2);
  const away = Array.from(truth, (_, i) => Math.hypot((i % COLS) + 0.5 - (start.c + 1), Math.floor(i / COLS) + 0.5 - (start.r + 1)));
  const furthest = Math.max(...away);

  const flat = ways.map((w) => ({
    id: w.id,
    colour: ROBOT_COLOURS[w.id],
    points: w.points.map((p) => ({ x: p.x / CELL - COLS / 2, y: p.y / CELL - ROWS / 2 })),
  }));
  const routes = createRoutes(flat);
  const ring = embers(centre);
  stage.scene.add(routes.object, ring);

  const counts = ways.map((w) => {
    const figure = el('b', {}, squares(0));
    const item = el('li', {}, ROBOT_NAMES[w.id], figure);
    item.style.setProperty('--own', ROBOT_COLOURS[w.id]);
    let length = 0;
    for (let i = 1; i < w.points.length; i++) length += Math.hypot(w.points[i]!.x - w.points[i - 1]!.x, w.points[i]!.y - w.points[i - 1]!.y);
    return { figure, item, length };
  });
  const legend = el('div', { class: 'reveal-legend', 'data-testid': 'reveal' }, el('h2', {}, 'The whole dungeon'), el('ul', {}, ...counts.map((c) => c.item)));
  const skipper = button('Skip', 'btn reveal-skip', () => self.ask());
  const veil = el('div', { class: 'reveal-veil' });
  host.append(legend, skipper);
  if (still) host.append(veil);

  let t = 0;
  let laid = -1;
  let finished = false;
  const burn = (reach: number) => {
    const shown = new Uint8Array(truth.length);
    for (let i = 0; i < truth.length; i++) shown[i] = away[i]! <= reach ? (truth[i] ? FLOOR : WALL) : UNKNOWN;
    // All of it newly looked at, so that it outweighs anything remembered.
    dungeon.fog.setKnown(0, shown, shown);
  };
  const draw = (distance: number) => {
    routes.draw(distance / CELL);
    for (const c of counts) c.figure.textContent = squares(Math.min(distance, c.length));
  };
  const longest = Math.max(1, ...counts.map((c) => c.length));
  const finish = () => {
    if (finished) return;
    finished = true;
    skipper.remove();
    // The result takes the stage; the trails stay behind it.
    legend.remove();
    done();
  };

  dungeon.fog.burnAway();
  dungeon.walls.spread(true);
  // The maze fills the picture below the title and the counters.
  const canvas = stage.renderer.domElement;
  const clear = (legend.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top + 14) / canvas.clientHeight;
  void camera.reveal(still, mazePoints(truth), clear);
  if (still) burn(furthest);

  const self = {
    get finished() {
      return finished;
    },
    update(dt: number) {
      if (finished) return;
      t += dt;
      if (still) {
        draw(longest);
        if (t >= AFTER_S) finish();
        return;
      }
      const k = Math.max(0, Math.min(1, (t - BURN_FROM) / BURN_S));
      const reach = furthest * k ** 1.3;
      ring.visible = k > 0 && k < 1;
      const u = ring.material.uniforms;
      u.uReach!.value = reach;
      u.uShown!.value = Math.min(1, k * 6, (1 - k) * 5);
      const step = k >= 1 ? Infinity : Math.floor((t - BURN_FROM) / STEP_S);
      if (k > 0 && step !== laid) {
        laid = step;
        burn(reach);
      }
      draw(Math.max(0, Math.min(1, (t - ROUTES_FROM) / ROUTES_S)) * longest);
      if (t >= ROUTES_FROM + ROUTES_S + AFTER_S) finish();
    },
    /** The audience asks to skip: not by a press or key meant for the race. */
    ask() {
      if (t >= SKIP_AFTER) self.skip();
    },
    /** Straight to the end. */
    skip() {
      if (finished) return;
      burn(furthest);
      dungeon.settle();
      camera.skip();
      ring.visible = false;
      draw(longest);
      finish();
    },
    dispose() {
      routes.dispose();
      ring.removeFromParent();
      ring.geometry.dispose();
      ring.material.dispose();
      legend.remove();
      skipper.remove();
      veil.remove();
    },
  };
  return self;
}
export type Reveal = ReturnType<typeof createReveal>;
