/**
 * Watches the frame rate and picks an effects tier. Each step up drops one more
 * effect: 0 everything, 1 no reflections, 2 no dust, 3 no glow, 4 lower resolution.
 */
export type Tier = 0 | 1 | 2 | 3 | 4;

export interface Quality {
  readonly tier: Tier;
  sample(dt: number): void;
  onChange(cb: (tier: Tier) => void): void;
}

/** `pinned` holds one tier whatever the frame rate, for screenshots and checks. */
export function createQuality(renderer: { setPixelRatio(ratio: number): void }, pinned?: Tier): Quality {
  const full = Math.min(globalThis.devicePixelRatio || 1, 1.5);
  const listeners: ((tier: Tier) => void)[] = [];
  let tier: Tier = pinned ?? 0;
  let slowTime = 0;
  let slowFrames = 0;
  let fastTime = 0;
  let checkTime = 0;
  let checkFrames = 0;
  // A climb that does not hold doubles the wait for the next, so two tiers cannot trade places.
  let climbAfter = 10;
  let climbed = false;

  const reset = () => (slowTime = slowFrames = fastTime = checkTime = checkFrames = 0);
  const apply = () => renderer.setPixelRatio(tier === 4 ? full * 0.75 : full);
  const move = (step: 1 | -1) => {
    reset();
    const next = Math.min(4, Math.max(0, tier + step)) as Tier;
    if (next === tier) return;
    tier = next;
    apply();
    for (const cb of listeners) cb(tier);
  };
  apply();

  return {
    get tier() {
      return tier;
    },
    sample(dt) {
      if (pinned !== undefined) return;
      // A long gap means the tab was hidden or the page stalled, not a slow PC.
      if (dt > 0.5) return void reset();
      slowTime += dt;
      slowFrames++;
      checkTime += dt;
      checkFrames++;
      if (checkTime >= 0.5 - 1e-9) {
        fastTime = checkFrames / checkTime > 58 ? fastTime + checkTime : 0;
        checkTime = checkFrames = 0;
      }
      if (slowTime >= 2 - 1e-9) {
        if (slowFrames / slowTime < 45) {
          if (climbed) climbAfter *= 2;
          climbed = false;
          return move(1);
        }
        slowTime = slowFrames = 0;
      }
      if (fastTime >= climbAfter - 1e-9) {
        climbed = tier > 0;
        move(-1);
      }
    },
    onChange(cb) {
      listeners.push(cb);
    },
  };
}
