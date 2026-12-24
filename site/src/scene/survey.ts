/**
 * What the robots light right now and what each has lit so far: the owner of the
 * lit texture and of the known maps, for anything that has no belief map of its own.
 */
import { createFieldTexture, type Fog, type Slot } from './fog';
import { computeLit, LIT_H, LIT_W } from './lights';
import { uniforms } from './materials';

export interface Survey {
  /** Recomputes the light; `robots` are maze pixels, in slot order. */
  light(pixels: Uint8Array, robots: readonly { x: number; y: number }[]): void;
  /** Adds what this robot's light reaches to what it knows, and tells the fog. */
  learn(robot: Slot): void;
  /** Forgets everything. */
  reset(): void;
  dispose(): void;
}

const SLOTS = [0, 1, 2, 3] as const;

export function createSurvey(fog: Pick<Fog, 'setKnown'>): Survey {
  const lit = new Uint8Array(LIT_W * LIT_H * 4);
  const texture = createFieldTexture(lit);
  uniforms.uLit.value = texture;
  const known = SLOTS.map(() => new Uint8Array(LIT_W * LIT_H));

  return {
    light(pixels, robots) {
      computeLit(pixels, robots, lit);
      texture.needsUpdate = true;
    },
    learn(robot) {
      const map = known[robot]!;
      let grew = false;
      for (let i = 0; i < map.length; i++)
        if (!map[i] && lit[i * 4 + robot]) {
          map[i] = 1;
          grew = true;
        }
      if (grew) fog.setKnown(robot, map);
    },
    reset() {
      for (const slot of SLOTS) {
        known[slot]!.fill(0);
        fog.setKnown(slot, known[slot]!);
      }
    },
    dispose() {
      texture.dispose();
      if (uniforms.uLit.value === texture) uniforms.uLit.value = null;
    },
  };
}
