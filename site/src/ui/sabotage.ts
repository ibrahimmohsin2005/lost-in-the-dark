/** The wall tools' rules of thumb for the screen: when to grey the marker, and how hot a stuck trail burns. */
import { inEditRange, tooClose, type EditKind } from '../engine/world';

/**
 * Whether the race would refuse this edit for where it is. Only the outer wall and
 * where the explorers stand decide it, so the marker says nothing about the maze.
 */
export function refused(kind: EditKind, c: number, r: number, runners: readonly { x: number; y: number }[]): boolean {
  if (!inEditRange(c, r)) return true;
  return kind === 'drop' && runners.some(({ x, y }) => tooClose([Math.floor(x), Math.floor(y)], c, r));
}

/** Passes before a trail is as bright as it gets. */
const PASSES = 6;

/** How brightly a stuck explorer's trail burns, 0 when it is not stuck; each pass adds to it. */
export function createStuckWatch() {
  let passes = 0;
  return {
    heat(stuck: boolean, arrived: number): number {
      if (!stuck) return (passes = 0);
      passes = Math.min(PASSES, passes + arrived);
      return 1 - (0.7 * (PASSES - passes)) / PASSES;
    },
  };
}
