import { describe, expect, it, vi } from 'vitest';
import { createQuality } from '../src/scene/quality';

describe('quality', () => {
  const run = (q: ReturnType<typeof createQuality>, fps: number, seconds: number) => {
    for (let i = 0; i < Math.round(fps * seconds); i++) q.sample(1 / fps);
  };
  const fake = () => ({ setPixelRatio: vi.fn() });

  it('drops one tier after 2 s under 45 fps', () => {
    const q = createQuality(fake());
    const seen: number[] = [];
    q.onChange((t) => seen.push(t));
    run(q, 40, 1.8);
    expect(q.tier).toBe(0);
    run(q, 40, 0.4);
    expect(q.tier).toBe(1);
    expect(seen).toEqual([1]);
  });

  it('climbs back only after 10 s above 58 fps', () => {
    const q = createQuality(fake());
    run(q, 30, 2.1);
    expect(q.tier).toBe(1);
    run(q, 60, 9);
    expect(q.tier).toBe(1);
    run(q, 50, 1);
    run(q, 60, 9);
    expect(q.tier).toBe(1);
    run(q, 60, 1.5);
    expect(q.tier).toBe(0);
  });

  it('stops bouncing between two tiers', () => {
    const q = createQuality(fake());
    let changes = 0;
    q.onChange(() => changes++);
    for (let t = 0; t < 3600; ) {
      const fps = q.tier === 0 ? 40 : 60;
      q.sample(1 / fps);
      t += 1 / fps;
    }
    expect(changes).toBeLessThan(20);
    expect(q.tier).toBe(1);
  });

  it('lowers resolution only at tier 4 and stops there', () => {
    const renderer = fake();
    const q = createQuality(renderer);
    run(q, 20, 30);
    expect(q.tier).toBe(4);
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(0.75);
  });

  it('can be pinned, and ignores a hidden tab', () => {
    const pinned = createQuality(fake(), 0);
    run(pinned, 10, 20);
    expect(pinned.tier).toBe(0);
    const q = createQuality(fake());
    for (let i = 0; i < 10; i++) q.sample(5);
    expect(q.tier).toBe(0);
  });
});

