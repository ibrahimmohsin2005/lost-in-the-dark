import * as THREE from 'three';
import { createGlow } from './glow';
import { BACKGROUND, createTableMaterial, MIST_LAYER, REFLECTION_LAYER, uniforms } from './materials';
import type { Tier } from './quality';

export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  onFrame(cb: (dt: number) => void): void;
  /** Keeps these ground points (and the walls over them) in view, at any window size. */
  frame(box: THREE.Box3): void;
  setTier(tier: Tier): void;
  dispose(): void;
}

const ELEVATION = THREE.MathUtils.degToRad(52);
const AZIMUTH = THREE.MathUtils.degToRad(-13);
const FILL = 0.9; // share of the window the model may use

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(BACKGROUND);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 1, 600);
  camera.layers.enable(REFLECTION_LAYER);
  camera.layers.enable(MIST_LAYER);

  const table = new THREE.Mesh(new THREE.PlaneGeometry(300, 300).rotateX(-Math.PI / 2), createTableMaterial());
  scene.add(table);

  let box = new THREE.Box3(new THREE.Vector3(-20, 0, -15), new THREE.Vector3(20, 1.2, 15));

  const fit = () => {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
      (i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z),
    );
    const back = new THREE.Vector3(
      Math.sin(AZIMUTH) * Math.cos(ELEVATION),
      Math.sin(ELEVATION),
      Math.cos(AZIMUTH) * Math.cos(ELEVATION),
    );
    const target = box.getCenter(new THREE.Vector3());
    const tanY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * FILL;
    const tanX = tanY * camera.aspect;
    // Fit, then slide the aim until the margins match, and fit again.
    for (let pass = 0; pass < 5; pass++) {
      const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
      const up = back.clone().cross(right);
      let distance = 1;
      for (const corner of corners) {
        const p = corner.clone().sub(target);
        distance = Math.max(distance, p.dot(back) + Math.max(Math.abs(p.dot(right)) / tanX, Math.abs(p.dot(up)) / tanY));
      }
      camera.position.copy(target).addScaledVector(back, distance);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const seen = new THREE.Box2().setFromPoints(
        corners.map((c) => {
          const n = c.clone().project(camera);
          return new THREE.Vector2(n.x, n.y);
        }),
      );
      const off = seen.getCenter(new THREE.Vector2());
      const half = distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      if (pass < 4) target.addScaledVector(right, off.x * half * camera.aspect).addScaledVector(up, off.y * half);
    }
  };

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fit();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  const glow = createGlow();
  const callbacks: ((dt: number) => void)[] = [];
  let last: number | undefined;
  renderer.setAnimationLoop((now: number) => {
    const dt = last === undefined ? 0 : (now - last) / 1000;
    last = now;
    for (const cb of callbacks) cb(dt);
    // Count the whole frame, glow passes included.
    renderer.info.autoReset = false;
    renderer.info.reset();
    renderer.render(scene, camera);
    if (uniforms.uGlow.value > 0 && uniforms.uFog.value > 0) glow.render(renderer, scene, camera);
    renderer.info.autoReset = true;
  });

  return {
    scene,
    camera,
    renderer,
    onFrame: (cb) => void callbacks.push(cb),
    frame(next) {
      box = next.clone();
      const size = box.getSize(new THREE.Vector3());
      const centre = box.getCenter(new THREE.Vector3());
      uniforms.uFocus.value.set(centre.x, centre.z, Math.max(size.x, size.z) * 0.8);
      fit();
    },
    setTier(tier) {
      const reflect = tier === 0;
      table.material.uniforms.uReflect!.value = reflect ? 0.3 : 0;
      if (reflect) camera.layers.enable(REFLECTION_LAYER);
      else camera.layers.disable(REFLECTION_LAYER);
      if (tier < 2) camera.layers.enable(MIST_LAYER); // the dust tier
      else camera.layers.disable(MIST_LAYER);
      uniforms.uGlow.value = tier >= 3 ? 0 : 1;
      resize(); // the pixel ratio may have changed
    },
    dispose() {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      glow.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      renderer.dispose();
    },
  };
}
