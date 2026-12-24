/** Renderer, camera, the one shadow-casting light and the finishing passes. */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export interface View {
  /** Points that must stay in frame. */
  box: THREE.Box3;
  /** Degrees above the floor, and round from straight on. */
  elevation: number;
  azimuth: number;
  fill: number;
}

const GRADE = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  // Cool in the shadows, warm in the highlights, a touch more bite.
  c += mix(vec3(-0.006, 0.000, 0.012), vec3(0.018, 0.004, -0.018), smoothstep(0.0, 0.6, l)) * smoothstep(0.0, 0.08, l);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.18);
  vec2 q = (vUv - 0.5) * vec2(1.0, 0.9);
  c *= 1.0 - smoothstep(0.34, 0.75, length(q)) * 0.62;
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 200.0;
  gl_FragColor = vec4(c, 1.0);
}`,
};

export function createStage(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.38;
  renderer.shadowMap.enabled = true;
  renderer.info.autoReset = false;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x020101);
  const camera = new THREE.PerspectiveCamera(26, 1, 1, 400);

  scene.add(new THREE.HemisphereLight(0x8c9cc4, 0x46301e, 1.0));
  const moon = new THREE.DirectionalLight(0xaebcdc, 1.15);
  moon.position.set(-11, 24, 17);
  moon.castShadow = true;
  moon.shadow.mapSize.set(4096, 4096);
  Object.assign(moon.shadow.camera, { left: -26, right: 26, top: 22, bottom: -22, near: 5, far: 60 });
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.02;
  scene.add(moon, moon.target);

  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.55, 1.05);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  composer.addPass(new ShaderPass(GRADE));

  let view: View | undefined;
  const fit = () => {
    if (!view) return;
    const { box, fill } = view;
    const elevation = THREE.MathUtils.degToRad(view.elevation);
    const azimuth = THREE.MathUtils.degToRad(view.azimuth);
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
      (i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z),
    );
    const back = new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
    const aim = box.getCenter(new THREE.Vector3());
    const tanY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * fill;
    const tanX = tanY * camera.aspect;
    for (let pass = 0; pass < 6; pass++) {
      const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
      const up = back.clone().cross(right);
      let distance = 1;
      for (const corner of corners) {
        const p = corner.clone().sub(aim);
        distance = Math.max(distance, p.dot(back) + Math.max(Math.abs(p.dot(right)) / tanX, Math.abs(p.dot(up)) / tanY));
      }
      camera.position.copy(aim).addScaledVector(back, distance);
      camera.lookAt(aim);
      camera.updateMatrixWorld();
      const seen = new THREE.Box2().setFromPoints(corners.map((c) => new THREE.Vector2().copy(c.clone().project(camera) as unknown as THREE.Vector2)));
      const off = seen.getCenter(new THREE.Vector2());
      const half = distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      if (pass < 5) aim.addScaledVector(right, off.x * half * camera.aspect).addScaledVector(up, off.y * half);
    }
  };
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fit();
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  return {
    scene,
    camera,
    renderer,
    frame(next: View) {
      view = next;
      fit();
    },
    render() {
      renderer.info.reset();
      composer.render();
    },
  };
}
