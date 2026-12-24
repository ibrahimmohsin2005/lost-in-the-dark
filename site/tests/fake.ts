/** Stand-ins for the downloaded assets, so scene modules can be built without a browser. */
import * as THREE from 'three';
import type { Assets } from '../src/dungeon/assets';

export function fakeAssets(): Assets {
  const texture = new THREE.Texture();
  const maps = { diff: texture, nor: texture, arm: texture };
  const model = () => ({ scene: new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())) });
  return {
    maps: { floor: maps, block: maps, rubble: maps, dressed: maps },
    models: { wine_barrel_01: model(), wooden_crate_02: model(), treasure_chest: model(), rock_07: model(), stone_fire_pit: model() },
  } as unknown as Assets;
}
