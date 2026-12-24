import { describe, expect, it, vi } from 'vitest';
import { uniforms } from '../src/scene/materials';
import { createSurvey } from '../src/scene/survey';

const pixels = new Uint8Array(640 * 480).fill(255);
const here = { x: 160, y: 160 };
const fog = () => ({ setKnown: vi.fn() });

describe('createSurvey', () => {
  it('owns the lit texture and lets go of it', () => {
    const survey = createSurvey(fog());
    const texture = uniforms.uLit.value!;
    const freed = vi.fn();
    texture.addEventListener('dispose', freed);
    survey.light(pixels, [here]);
    const data = texture.image.data as Uint8Array;
    expect(data[(40 * 160 + 40) * 4]).toBeGreaterThan(0);
    survey.dispose();
    expect(freed).toHaveBeenCalledOnce();
    expect(uniforms.uLit.value).toBeNull();
  });

  it('remembers what each robot has lit, and tells the fog only when that grows', () => {
    const sink = fog();
    const survey = createSurvey(sink);
    survey.light(pixels, [here]);
    survey.learn(0);
    survey.learn(0);
    expect(sink.setKnown).toHaveBeenCalledTimes(1);
    expect(sink.setKnown.mock.lastCall![0]).toBe(0);
    const known = sink.setKnown.mock.lastCall![1] as Uint8Array;
    survey.light(pixels, [{ x: 480, y: 320 }]);
    survey.learn(0);
    expect(known[40 * 160 + 40]).toBe(1); // still remembered
    expect(known[80 * 160 + 120]).toBe(1);
    survey.reset();
    expect(known.some(Boolean)).toBe(false);
    expect(sink.setKnown).toHaveBeenCalledTimes(6); // two discoveries, then all four cleared
    survey.dispose();
  });
});
