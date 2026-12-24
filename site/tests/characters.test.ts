// @ts-expect-error no @types/node here; the test itself runs on node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The game budget for an exported explorer (see art/characters).
const FILE = new URL('../public/assets/characters/knight.glb', import.meta.url);
const json = () => {
  const b = readFileSync(FILE);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
};

describe('knight.glb', () => {
  it('fits the size and triangle budget in one draw call', () => {
    const g = json();
    const prims = g.meshes.flatMap((m: any) => m.primitives);
    const triangles = prims.reduce((n: number, p: any) => n + g.accessors[p.indices].count / 3, 0);
    expect(readFileSync(FILE).length).toBeLessThan(4 * 1024 * 1024);
    expect(triangles).toBeGreaterThanOrEqual(15000);
    expect(triangles).toBeLessThanOrEqual(25000);
    expect(prims).toHaveLength(1);
  });

  it('has the clips, the flame node and baked maps', () => {
    const g = json();
    expect(g.animations.map((a: any) => a.name).sort()).toEqual(['idle', 'stuck', 'walk']);
    expect(g.nodes.some((n: any) => n.name === 'flame')).toBe(true);
    const m = g.materials[0];
    for (const t of [m.pbrMetallicRoughness.baseColorTexture, m.pbrMetallicRoughness.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture]) {
      expect(t).toBeDefined();
    }
  });

  it('stands about two units tall on the origin', () => {
    const g = json();
    const { min, max } = g.accessors[g.meshes[0].primitives[0].attributes.POSITION];
    expect(min[1]).toBeGreaterThan(-0.03);
    expect(min[1]).toBeLessThan(0.05);
    expect(max[1]).toBeGreaterThan(1.9);
    expect(max[1]).toBeLessThan(2.2);
  });
});
