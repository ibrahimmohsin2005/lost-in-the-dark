// Renders the exported GLB in Three.js under warm torchlight on dark stone.
// ?glb=knight&shot=close|turn|game|walk|debug
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const q = new URLSearchParams(location.search);
const shot = q.get('shot') ?? 'close';
const name = q.get('glb') ?? 'knight';
const ACCENTS = { knight: '#35D6FF', ranger: '#FFB02E', wizard: '#A974FF', rogue: '#A6F24B' };
let ACCENT = new THREE.Color(ACCENTS[name]);
const W = +(q.get('w') ?? 1600), H = +(q.get('h') ?? 1000);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07070a);

// an environment for the steel to reflect: a dim hall with a warm and a cool opening
function hall() {
  const env = new THREE.Scene();
  const panel = (colour, k, w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 1, 0);
    env.add(m);
  };
  env.background = new THREE.Color(0x1a1714);
  panel(0xffa860, 4.5, 2.2, 3, 4, 3, 3);
  panel(0x8fb0e0, 2.6, 2, 4, -5, 2.5, -2);
  panel(0xffe2c0, 1.6, 8, 3, 0, 7, 0);
  panel(0x6a5a48, 1.0, 9, 2, 0, 1.5, 7);
  panel(0x281c12, 1.0, 20, 20, 0, -2, 0);
  return new THREE.PMREMGenerator(renderer).fromScene(env, 0.03).texture;
}
scene.environment = hall();
scene.environmentIntensity = 0.9;

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function stone(w, h, cols, rows, base) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#0d0b0a'; g.fillRect(0, 0, w, h);
  const rh = h / rows;
  for (let j = 0; j < rows; j++) {
    let x = -rnd() * (w / cols);
    while (x < w) {
      const bw = (w / cols) * (0.7 + rnd() * 0.7);
      const s = 0.75 + rnd() * 0.45;
      g.fillStyle = `rgb(${base.map((v) => Math.round(v * s)).join(',')})`;
      g.beginPath(); g.roundRect(x + 3, j * rh + 3, bw - 6, rh - 6, 10); g.fill();
      x += bw;
    }
  }
  for (let i = 0; i < w * h / 60; i++) {
    const v = rnd() < 0.5 ? 0 : 130;
    g.fillStyle = `rgba(${v},${v},${v},${rnd() * 0.22})`;
    const r = rnd() ** 4 * 6 + 1;
    g.fillRect(rnd() * w, rnd() * h, r, r);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
const floorTex = stone(1024, 1024, 4, 4, [86, 78, 70]);
floorTex.repeat.set(12, 12);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(48, 48).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ map: floorTex, bumpMap: floorTex, bumpScale: 2.5, roughness: 0.93, envMapIntensity: 0.25 }));
floor.receiveShadow = true;
scene.add(floor);
function wall(x, z, len, height, turn = 0) {
  const tex = stone(1024, 512, 4, 4, [96, 88, 78]);
  tex.repeat.set(len / 2.4, height / 1.2);
  const m = new THREE.MeshStandardMaterial({ map: tex, bumpMap: tex, bumpScale: 4, roughness: 0.95, envMapIntensity: 0.25 });
  const w = new THREE.Mesh(new THREE.BoxGeometry(len, height, 0.45), m);
  w.position.set(x, height / 2, z);
  w.rotation.y = turn;
  w.castShadow = w.receiveShadow = true;
  scene.add(w);
}

const load = async (who) => {
  const g = await new GLTFLoader().loadAsync(`/glb/${who}.glb`);
  return { who, scene: g.scene, clips: Object.fromEntries(g.animations.map((a) => [a.name, a])) };
};
const cast = shot === 'all' || shot === 'row' ? await Promise.all(Object.keys(ACCENTS).map(load)) : [await load(name)];

function figure({ x = 0, z = 0, yaw = 0, clip = 'idle', t = 0, light = 1, shadow = false, who = cast[0] }) {
  const model = clone(who.scene);
  const { clips } = who;
  ACCENT = new THREE.Color(ACCENTS[who.who]);
  model.position.set(x, 0, z);
  model.rotation.y = yaw;
  let flame;
  model.traverse((o) => {
    if (o.name === 'flame') flame = o;
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    for (const k of ['map', 'normalMap', 'roughnessMap']) if (o.material[k]) o.material[k].anisotropy = 8;
  });
  scene.add(model);
  if (clips[clip]) {
    const mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(clips[clip]).play();
    mixer.setTime(t * clips[clip].duration);
  }
  model.updateMatrixWorld(true);
  if (flame) fire(flame.getWorldPosition(new THREE.Vector3()), light, shadow, who.who === 'rogue' ? 0.45 : 1);   // a lantern wick is small
  return model;
}

function fire(at, light, shadow, size = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const tongue = (cx, cy, rx, ry, stops) => {
    g.save(); g.translate(cx, cy); g.scale(rx, ry);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    stops.forEach(([p, col]) => grad.addColorStop(p, col));
    g.fillStyle = grad; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
  };
  const col = (a, k = 1) => `rgba(${[ACCENT.r, ACCENT.g, ACCENT.b].map((v) => Math.round(Math.min(1, v ** 0.4545 * k)) === 1 ? 255 : Math.round(v ** 0.4545 * k * 255)).join(',')},${a})`;
  tongue(64, 80, 26, 44, [[0, col(1)], [0.6, col(0.65)], [1, col(0)]]);
  tongue(58, 58, 13, 36, [[0, col(0.9)], [1, col(0)]]);
  tongue(72, 66, 10, 28, [[0, col(0.8)], [1, col(0)]]);
  tongue(64, 92, 13, 22, [[0, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.material.color.setScalar(1.7);
  s.scale.set(0.2 * size, 0.3 * size, 1);
  s.position.copy(at).add(new THREE.Vector3(0, 0.075 * size, 0));
  scene.add(s);
  if (!light) return;
  const p = new THREE.PointLight(ACCENT, 0.9 * light * (size < 1 ? 0.55 : 1), 6, 1.8);
  p.position.copy(at).add(new THREE.Vector3(0, 0.1, 0.06));
  if (shadow) { p.castShadow = true; p.shadow.bias = -0.004; p.shadow.radius = 4; }
  scene.add(p);
}

function lights(span = 4, at = new THREE.Vector3(), dim = 1) {
  scene.add(new THREE.HemisphereLight(0x7f8fb8, 0x2c1d12, 0.55 * dim));
  const sun = (colour, k, x, y, z, cast) => {
    const l = new THREE.DirectionalLight(colour, k * dim);
    l.position.set(x, y, z).add(at);
    l.target.position.copy(at);
    if (cast) {
      l.castShadow = true;
      l.shadow.mapSize.set(4096, 4096);
      Object.assign(l.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 0.5, far: 30 });
      l.shadow.bias = -0.0003;
      l.shadow.normalBias = 0.012;
      l.shadow.radius = 3;
    }
    scene.add(l, l.target);
  };
  sun(0xffb574, 2.5, 3.2, 4.4, 3.4, true);   // the warm wall torch
  sun(0x86a8e8, 2.0, -4, 3.2, -3.5, false);  // cold rim from the dark
  sun(0xffe4cc, 0.6, -2.5, 1.6, 4, false);  // soft fill
  sun(0xc09070, 0.5, 2, 0.3, 4, false);     // bounce off the flagstones
}

const camera = new THREE.PerspectiveCamera(26, W / H, 0.1, 200);
function look(target, distance, elevation, azimuth = 0) {
  const e = THREE.MathUtils.degToRad(elevation), a = THREE.MathUtils.degToRad(azimuth);
  camera.position.set(target.x + Math.sin(a) * Math.cos(e) * distance, target.y + Math.sin(e) * distance, target.z + Math.cos(a) * Math.cos(e) * distance);
  camera.lookAt(target);
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const deg = THREE.MathUtils.degToRad;

if (shot === 'close') {
  wall(0, -1.9, 12, 2.4);
  figure({ yaw: deg(-28), t: 0, shadow: true });
  lights(3);
  look(V(0, 1.04, 0), 5.0, 8);
} else if (shot === 'bust') {
  wall(0, -1.9, 12, 2.4);
  figure({ yaw: deg(+(q.get('yaw') ?? -28)) });
  lights(3);
  look(V(0, +(q.get('y') ?? 1.5), 0), +(q.get('d') ?? 2.4), +(q.get('el') ?? 6));
} else if (shot === 'turn') {
  wall(0, -2.4, 14, 2.4);
  [[-1.55, 0], [0, 90], [1.55, 180]].forEach(([x, yaw]) => figure({ x, yaw: deg(yaw), light: 0.35 }));
  lights(4);
  look(V(0, 1.02, 0), 9.4, 7);
} else if (shot === 'walk') {
  wall(0, -2.2, 16, 1.6);
  for (let i = 0; i < 6; i++) figure({ x: (i - 2.5) * 1.22, yaw: deg(78), clip: 'walk', t: i / 6, light: 0.12 });
  lights(5);
  look(V(0, 1.0, 0), 11.0, 7);
} else if (shot === 'sheet') {
  // working views: front, three quarter, side, back
  wall(0, -2.4, 14, 2.4);
  const clip = q.get('clip') ?? 'idle', t = +(q.get('t') ?? 0);
  [0, -40, 90, 180].forEach((yaw, i) => figure({ x: (i - 1.5) * 1.3, yaw: deg(yaw), light: 0.25, clip, t }));
  lights(4);
  look(V(0, 1.02, 0), 10.6, +(q.get('el') ?? 6));
} else if (shot === 'all') {
  // the set side by side, and a row seen as in the game
  wall(0, -2.0, 16, 2.6);
  cast.forEach((who, i) => figure({ who, x: (i - 1.5) * 1.45, yaw: deg(-20), light: 0.45 }));
  lights(5);
  look(V(0, 1.03, 0), 11.2, 7);
} else if (shot === 'row') {
  // all four as the game shows them: from above, about 100 px tall, mid-walk, at three headings
  const px = +(q.get('px') ?? 100);
  const distance = (2.0 * H) / (2 * Math.tan(deg(13)) * px) * Math.cos(deg(50));
  wall(0, -2.4, 14, 1.2);
  cast.forEach((who, i) => {
    figure({ who, x: (i - 1.5) * 2.6 - 0.75, z: -0.3, yaw: deg(-25), light: 1.0 });
    figure({ who, x: (i - 1.5) * 2.6 + 0.55, z: 1.1, yaw: deg(150), clip: 'walk', t: 0.15, light: 0.6 });
  });
  lights(9, new THREE.Vector3(), 0.75);
  for (const x of [-5, 0, 5]) {
    const torch = new THREE.PointLight(0xff8a38, 8, 8, 1.7);
    torch.position.set(x, 1.45, -1.8);
    scene.add(torch);
  }
  look(V(0, 0.7, 0.2), distance, 50);
} else if (shot === 'stuck') {
  wall(0, -2.2, 16, 1.6);
  for (let i = 0; i < 4; i++) figure({ x: (i - 1.5) * 1.5, yaw: deg(-20), clip: 'stuck', t: [0, 0.2, 0.46, 0.8][i], light: 0.2 });
  lights(5);
  look(V(0, 1.0, 0), 11, 9);
} else {
  // game camera: the whole board is far away; a figure is about 100 px tall
  const px = +(q.get('px') ?? 80);
  const distance = (2.0 * H) / (2 * Math.tan(deg(13)) * px) * Math.cos(deg(50));
  wall(-1.9, -0.2, 3.4, 1.2, deg(90));
  wall(0.6, -2.2, 5.4, 1.2);
  wall(4.6, 0.8, 3.0, 1.2, deg(90));
  if (q.get('row')) {
    cast.forEach(() => 0);
  }
  figure({ x: -0.55, z: -0.2, yaw: deg(15), light: 1.2, shadow: true });
  figure({ x: 1.5, z: 0.6, yaw: deg(-105), clip: 'walk', t: 0.15, light: 1.2 });
  figure({ x: 3.1, z: -0.7, yaw: deg(165), clip: 'walk', t: 0.65, light: 1.2 });
  lights(9, new THREE.Vector3(), 0.6);
  for (const [x, z] of [[-1.5, -1.7], [3.4, -1.8]]) {
    const torch = new THREE.PointLight(0xff8a38, 9, 8, 1.7);
    torch.position.set(x, 1.45, z);
    torch.castShadow = true;
    torch.shadow.bias = -0.005;
    scene.add(torch);
    const flame = new THREE.Mesh(new THREE.SphereGeometry(0.06), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 2.6, 0.7) }));
    flame.position.copy(torch.position).add(new THREE.Vector3(0, 0, -0.2));
    scene.add(flame);
  }
  look(V(0.9, 0.6, -0.2), distance, +(q.get('el') ?? 50));
}

const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), 0.28, 0.4, 1.6));
composer.addPass(new OutputPass());
composer.render();
window.ready = true;
