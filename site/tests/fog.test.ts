import { describe, expect, it } from 'vitest';
import { createFog, KNOWN_EASE_MS } from '../src/scene/fog';
import { uniforms } from '../src/scene/materials';

const seen = (index: number) => {
  const known = new Uint8Array(160 * 120);
  known[index] = 1;
  return known;
};
const texel = (i: number) => (uniforms.uKnown.value!.image.data as Uint8Array)[i]!;

describe('createFog', () => {
  it('eases a discovery in over 400 ms, in that robot’s channel', () => {
    const fog = createFog();
    expect(KNOWN_EASE_MS).toBe(400);
    fog.setKnown(2, seen(5));
    fog.update(0.2);
    expect(texel(5 * 4 + 2)).toBeGreaterThan(100);
    expect(texel(5 * 4 + 2)).toBeLessThan(160);
    fog.update(0.25);
    expect(texel(5 * 4 + 2)).toBe(255);
    expect(texel(5 * 4)).toBe(0);
    fog.dispose();
  });

  it('chooses whose knowledge is shown, and burns away', () => {
    const fog = createFog();
    fog.setView([0, 1, 0, 0]);
    expect(uniforms.uView.value.toArray()).toEqual([0, 1, 0, 0]);
    expect(uniforms.uBurn.value).toBe(0);
    fog.burnAway();
    fog.update(10);
    expect(uniforms.uBurn.value).toBe(1);
    fog.dispose();
    expect(uniforms.uBurn.value).toBe(0);
  });
});
