/**
 * The four explorers, as listed in public/assets/explorers.json: swap a model by
 * editing that file. A model stands with its feet at y = 0 and faces +z. `arm`
 * (upper, fore, hand bone names) is raised to hold the torch; without it the
 * flame hangs at the figure's left.
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { ROBOT_COLOURS, ROBOT_NAMES, type RobotId } from '../scene/robots';
import { dress, uniforms } from './shade';

export const IDS: readonly RobotId[] = ['ariadne', 'large', 'hdplanner', 'ours'];
export { ROBOT_COLOURS, ROBOT_NAMES };

export interface Entry {
  glb: string;
  scale: number;
  walk: string;
  idle: string;
  arm?: [string, string, string];
}
export type Cast = Record<RobotId, Entry & { model: GLTF }>;

export async function loadCast(): Promise<Cast> {
  const manifest = (await (await fetch('./assets/explorers.json')).json()) as Record<RobotId, Entry>;
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded = await Promise.all(IDS.map(async (id) => [id, { ...manifest[id], model: await gltf.loadAsync(`./assets/${manifest[id].glb}`) }] as const));
  return Object.fromEntries(loaded) as Cast;
}

export interface Figure {
  id: RobotId;
  object: THREE.Group;
  /** Where its flame burns, in world space. */
  flame: THREE.Vector3;
  /** Top of the figure, for its name tag. */
  height: number;
  /** `stride` is 0..1 through a walk cycle, or null to stand. */
  pose(x: number, z: number, heading: number, stride: number | null): void;
}

/** Turns `bone` so that the line to `child` points along `want` (world space). */
function aim(bone: THREE.Object3D, child: THREE.Object3D, want: THREE.Vector3) {
  bone.updateWorldMatrix(true, true);
  const from = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  const to = new THREE.Vector3().setFromMatrixPosition(child.matrixWorld);
  const turn = new THREE.Quaternion().setFromUnitVectors(to.sub(from).normalize(), want.clone().normalize());
  const world = bone.getWorldQuaternion(new THREE.Quaternion());
  const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(parent.invert().multiply(turn.multiply(world)));
}

/** How an explorer burns. Amber is pushed to gold so it stands apart from the wall torches. */
export function fireOf(id: RobotId): { light: THREE.Color; core?: THREE.Color; gain: number } {
  if (id !== 'large') return { light: new THREE.Color(ROBOT_COLOURS[id]), gain: 1 };
  return { light: new THREE.Color(1.0, 0.72, 0.06), core: new THREE.Color(1.3, 1.2, 0.55), gain: 1.3 };
}

/** Draws a figure's parts that share a skeleton and material in one call. */
function weld(model: THREE.Object3D) {
  const groups = new Map<string, THREE.SkinnedMesh[]>();
  model.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const material = o.material as THREE.Material;
    const shape = Object.keys((o.geometry as THREE.BufferGeometry).attributes).sort().join();
    const key = [material.uuid, o.skeleton.bones.map((b) => b.uuid).join(), o.bindMatrix.elements.join(), o.matrix.elements.join(), o.parent!.uuid, shape].join('|');
    groups.set(key, [...(groups.get(key) ?? []), o]);
  });
  for (const [first, ...rest] of groups.values()) {
    if (!first || !rest.length) continue;
    const merged = mergeGeometries([first, ...rest].map((m) => m.geometry as THREE.BufferGeometry));
    if (!merged) continue;
    first.geometry = merged;
    for (const other of rest) other.removeFromParent();
  }
}

/** A circle of the explorer's colour on the floor, readable from the far camera. */
function ring(colour: THREE.Color, gain: number) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.3, 2.3).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uColour: { value: colour }, uTime: uniforms.uTime, uGain: { value: gain } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
uniform vec3 uColour; uniform float uTime, uGain; varying vec2 vUv;
void main() {
  float d = length(vUv) * 2.0;
  float a = atan(vUv.y, vUv.x);
  float outer = smoothstep(0.035 + 0.03 * uGain, 0.012, abs(d - 0.8));
  float runes = smoothstep(0.03, 0.0, abs(d - 0.66)) * step(0.45, fract(a * 3.8197 + uTime * 0.15));
  float pool = (1.0 - smoothstep(0.0, 0.85, d)) * 0.08;
  gl_FragColor = vec4(uColour * (outer * 1.1 + runes * 0.4 + pool) * uGain, 1.0);
}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  mesh.position.y = 0.035;
  mesh.renderOrder = 3;
  return mesh;
}

export function createFigure(id: RobotId, cast: Cast): Figure {
  const entry = cast[id];
  const colour = new THREE.Color(ROBOT_COLOURS[id]);
  const model = clone(entry.model.scene);
  const bones = new Map<string, THREE.Object3D>();
  const dressed = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  model.traverse((o) => {
    if (!bones.has(o.name)) bones.set(o.name, o);
    if (!(o instanceof THREE.Mesh)) return;
    const source = o.material as THREE.MeshStandardMaterial;
    if (!dressed.has(source)) dressed.set(source, dress(source.clone(), { rim: colour.clone().multiplyScalar(0.75), take: [0.75, 0.14] }));
    o.material = dressed.get(source)!;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
  });
  weld(model);
  const mixer = new THREE.AnimationMixer(model);
  const clip = (name: string) => mixer.clipAction(THREE.AnimationClip.findByName(entry.model.animations, name)!);

  const sized = new THREE.Group();
  sized.add(model);
  sized.scale.setScalar(entry.scale);

  const torch = new THREE.Group();
  const paint = (g: THREE.BufferGeometry, hex: number) => {
    const c = new THREE.Color(hex);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.getAttribute('position').count }, () => [c.r, c.g, c.b]).flat(), 3));
    return g;
  };
  torch.add(
    new THREE.Mesh(
      mergeGeometries([paint(new THREE.CylinderGeometry(0.045, 0.03, 0.55, 7), 0x4a3220), paint(new THREE.CylinderGeometry(0.09, 0.055, 0.12, 8).translate(0, 0.3, 0), 0x35302c)])!,
      dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.3 })),
    ),
  );

  const turned = new THREE.Group();
  turned.add(sized, torch);
  const object = new THREE.Group();
  const fire = fireOf(id);
  object.add(turned, ring(fire.light, fire.gain));

  clip(entry.idle).play();
  mixer.update(0);
  object.updateMatrixWorld(true);
  const height = new THREE.Box3().setFromObject(model, true).max.y;

  const flame = new THREE.Vector3();
  return {
    id,
    object,
    flame,
    height,
    pose(x, z, heading, stride) {
      object.position.set(x, 0, z);
      // Models look along +z; heading is measured from +x towards +z.
      turned.rotation.y = Math.PI / 2 - heading;
      mixer.stopAllAction();
      const action = clip(stride === null ? entry.idle : entry.walk);
      action.reset().play();
      mixer.update((stride ?? 0.1) * action.getClip().duration);
      object.updateMatrixWorld(true);

      torch.position.set(0.55, height * 0.62, 0.25);
      const [upper, fore, hand] = (entry.arm ?? []).map((n) => bones.get(n));
      if (upper && fore && hand) {
        const q = turned.getWorldQuaternion(new THREE.Quaternion());
        const local = (vx: number, vy: number, vz: number) => new THREE.Vector3(vx, vy, vz).applyQuaternion(q);
        aim(upper, fore, local(0.75, -0.28, 0.45));
        aim(fore, hand, local(0.18, 0.65, 0.75));
        object.updateMatrixWorld(true);
        torch.position.copy(turned.worldToLocal(hand.getWorldPosition(new THREE.Vector3()))).add(new THREE.Vector3(0.03, 0.14, 0.07));
      }
      object.updateMatrixWorld(true);
      torch.localToWorld(flame.set(0, 0.4, 0));
    },
  };
}
