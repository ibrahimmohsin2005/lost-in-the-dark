/** Everything fetched: all served from the site itself. See public/assets/CREDITS.md. */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export type Maps = { diff: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture };

const MODELS = ['wine_barrel_01', 'wooden_crate_02', 'treasure_chest', 'rock_07', 'stone_fire_pit'] as const;
const SETS = ['floor', 'block', 'rubble', 'dressed'] as const;

export interface Assets {
  models: Record<(typeof MODELS)[number], GLTF>;
  maps: Record<(typeof SETS)[number], Maps>;
}

export async function loadAssets(anisotropy: number): Promise<Assets> {
  await MeshoptSimplifier.ready;
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const images = new THREE.TextureLoader();
  const map = async (name: string, srgb = false) => {
    const t = await images.loadAsync(`./assets/textures/${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const models = await Promise.all(MODELS.map(async (n) => [n, await gltf.loadAsync(`./assets/models/${n}.glb`)] as const));
  const maps = await Promise.all(
    SETS.map(async (n) => [n, { diff: await map(`${n}_diff`, true), nor: await map(`${n}_nor`), arm: await map(`${n}_arm`) }] as const),
  );
  return { models: Object.fromEntries(models), maps: Object.fromEntries(maps) } as Assets;
}
