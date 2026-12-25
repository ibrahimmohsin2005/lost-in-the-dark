/**
 * The masonry, rock and props of everything known, rebuilt as more is found or
 * walls change. A rebuild is spread over two frames: laid stone and props first,
 * then the rock. What is new dissolves in; rock that changes shape dissolves over.
 */
import * as THREE from 'three';
import { COLS, ROWS } from '../engine/grid';
import type { Assets } from '../dungeon/assets';
import { blankKnown, FLOOR, inside, UNKNOWN, WALL, type Known } from '../dungeon/known';
import { layout, type Layout } from '../dungeon/layout';
import { createMasonry, type Leaving } from '../dungeon/masonry';
import { createProps } from '../dungeon/props';
import { cellRock, COVER, rockPlan, ruins, type RockPlan, type Ruins, type Solid } from '../dungeon/rock';
import { uniforms } from '../dungeon/shade';
import { createStory } from '../dungeon/story';

/** A `smash` is gone at once, its pieces drawn by the effects; the rest dissolve over. */
export type SetMode = 'drop' | 'smash' | 'instant';

export interface Walls {
  object: THREE.Group;
  /** What stands now. */
  readonly plan: Layout;
  /** The knowledge it was built from. */
  readonly built: Known;
  /** Build for this knowledge, over the next calls of `step`. */
  setKnown(known: Known): void;
  /** A known cell becomes wall or floor. An unknown one is left to be discovered. */
  setCell(c: number, r: number, wall: boolean, mode: SetMode): boolean;
  /** Draws this cell as floor, whatever is known, until it is released: a wall still falling. */
  hold(cell: number): void;
  /** Stands a held wall up at once. */
  release(cell: number): void;
  /**
   * Over many more steps, none of them large: for the reveal, which rebuilds the
   * whole board again and again.
   */
  spread(on: boolean): void;
  /** Does one stage of a waiting rebuild; true when it has just finished one. */
  step(): boolean;
  /** Advances the fading; dt is in seconds. */
  update(dt: number): void;
  /** Fades everything known in from nothing. */
  rise(): Promise<void>;
  /** Finishes any rebuild and fading at once. */
  settle(): void;
  dispose(): void;
}

const FADE_S = 0.45;

/** How bright the cover lies at a spot; the shader does the same sum. */
function coverShade(field: Float32Array, x: number, z: number) {
  const u = x + COLS / 2 - 0.5;
  const v = z + ROWS / 2 - 0.5;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const read = (k: number) => {
    const d = (c: number, r: number) => field[(Math.min(ROWS - 1, Math.max(0, r)) * COLS + Math.min(COLS - 1, Math.max(0, c))) * 2 + k]!;
    const top = d(i, j) * (i + 1 - u) + d(i + 1, j) * (u - i);
    const bottom = d(i, j + 1) * (i + 1 - u) + d(i + 1, j + 1) * (u - i);
    return top * (j + 1 - v) + bottom * (v - j);
  };
  const unit = (a: number) => Math.max(0, Math.min(1, a));
  return unit((3.6 - read(0)) / 2.6) * unit((read(1) - 0.9) / 1.3);
}

/** A cover cell as it last looked, its shading painted on. */
function dimmed(cell: number, field: Float32Array): Solid {
  const solid = cellRock(cell, COVER);
  const colours = solid.colours.slice();
  for (let i = 0; i < colours.length; i += 3) {
    const k = coverShade(field, solid.positions[i]!, solid.positions[i + 2]!);
    for (let n = 0; n < 3; n++) colours[i + n]! *= k;
  }
  return { ...solid, colours };
}

const trimOf = (plan: RockPlan, cell: number) => {
  const trim = plan.rock.get(cell);
  return trim ? `${trim.top}:${trim.inset}` : plan.cover.has(cell) ? 'cover' : '';
};

/** Cells whose rock or cover is not what it was. */
export function changedRock(before: RockPlan, after: RockPlan): Set<number> {
  const out = new Set<number>();
  for (let cell = 0; cell < COLS * ROWS; cell++) if (trimOf(before, cell) !== trimOf(after, cell)) out.add(cell);
  return out;
}

/** Where walls are, blurred, for the shade and grime at their feet. */
function createWallBlur() {
  const S = 8;
  const sharp = typeof document === 'undefined' ? undefined : document.createElement('canvas');
  const soft = typeof document === 'undefined' ? undefined : document.createElement('canvas');
  for (const c of [sharp, soft]) if (c) [c.width, c.height] = [COLS * S, ROWS * S];
  const texture = soft ? new THREE.CanvasTexture(soft) : new THREE.Texture();
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return {
    texture,
    paint(known: Known) {
      if (!sharp || !soft) return;
      const s = sharp.getContext('2d')!;
      s.fillStyle = '#000';
      s.fillRect(0, 0, sharp.width, sharp.height);
      s.fillStyle = '#fff';
      known.forEach((v, i) => {
        if (v === WALL) s.fillRect((i % COLS) * S, Math.floor(i / COLS) * S, S, S);
      });
      const g = soft.getContext('2d')!;
      g.filter = `blur(${S * 0.3}px)`;
      g.drawImage(sharp, 0, 0);
      texture.needsUpdate = true;
    },
  };
}

/** `heard` is told of every change made by hand, so the knowledge can remember it. */
export function createWalls(assets: Assets, heard: (c: number, r: number, wall: boolean) => void = () => {}): Walls {
  const masonry = createMasonry(assets);
  const props = createProps(assets);
  const story = createStory(assets);
  const object = new THREE.Group();
  object.add(masonry.object, props.object, story.object);

  const blur = createWallBlur();
  uniforms.uWallBlur.value = blur.texture;
  // Per cell: how far its things, and its rock, have faded in.
  const mask = new THREE.DataTexture(new Uint8Array(COLS * ROWS * 2), COLS, ROWS, THREE.RGFormat);
  uniforms.uCellMask.value = mask;
  const things = new Float32Array(COLS * ROWS).fill(1);
  const stone = new Float32Array(COLS * ROWS).fill(1);
  const writeMask = () => {
    const data = mask.image.data as Uint8Array;
    for (let i = 0; i < things.length; i++) {
      data[i * 2] = things[i]! * 255;
      data[i * 2 + 1] = stone[i]! * 255;
    }
    mask.needsUpdate = true;
  };

  const wanted = blankKnown();
  const built = blankKnown();
  let plan: Layout;
  let fallen: Ruins;
  let rock = rockPlan(blankKnown());
  let stage = 0;
  let part = 0;
  let spreading = false;
  let fading = false;
  let risen: (() => void) | undefined;
  const leaving = new Map<number, Leaving>();
  /** Cells held as floor, and those whose next change is shown at once. */
  const held = new Set<number>();
  const snap = new Set<number>();
  /** Cells a wall is being put on, which its stones dissolve on to. */
  const appearing = new Set<number>();
  let snapping: number[] = [];
  const target = (i: number) => (held.has(i) ? FLOOR : wanted[i]!);
  const current = () => built.every((v, i) => v === target(i));
  // A rebuild not yet begun is called off if there is nothing left for it: a wall
  // that falls is set and at once held. One half done is finished.
  const due = () => {
    if (stage === 0 || (stage === 1 && part === 0)) stage = current() ? 0 : 1;
  };

  // A rebuild, in parts that can each be a frame's work.
  const STONES = [
    () => {
      for (let i = 0; i < built.length; i++)
        if (built[i] === UNKNOWN && wanted[i] !== UNKNOWN) {
          things[i] = 0;
          fading = true;
        }
      for (const i of appearing) {
        if (target(i) !== WALL || built[i] === WALL) continue;
        things[i] = 0;
        fading = true;
      }
      for (let i = 0; i < built.length; i++) built[i] = target(i);
      appearing.clear();
      snapping = [...snap];
      snap.clear();
      // What is new is hidden before any of it is laid.
      writeMask();
    },
    () => void (plan = layout(built, plan)),
    () => void (fallen = ruins(built, fallen)),
    () => masonry.stones(plan, fallen, built),
    () => {
      props.set(plan, fallen);
      story.set(plan);
    },
  ];

  let next: RockPlan;
  /** Cells whose rock changes, each with how it last looked, if it did. */
  let changes: [cell: number, old: Leaving | null][] = [];
  const ROCK = [
    () => void (next = rockPlan(built)),
    () => {
      changes = [];
      for (const cell of changedRock(rock, next)) {
        const before = rock.rock.get(cell);
        // New cover rises with the darkness easing; only changed or replaced rock dissolves.
        if (before) changes.push([cell, { rock: cellRock(cell, before) }]);
        else if (rock.cover.has(cell)) changes.push([cell, { cover: dimmed(cell, rock.field) }]);
        else if (next.rock.has(cell)) changes.push([cell, null]);
      }
    },
    () => {
      let left = false;
      for (const [cell, old] of changes) {
        if (old) {
          leaving.set(cell, old);
          left = true;
        }
        stone[cell] = 0;
        fading = true;
      }
      // Stone that falls or breaks changes there and then.
      for (const cell of snapping) {
        stone[cell] = 1;
        things[cell] = 1;
        left = leaving.delete(cell) || left;
      }
      rock = next;
      masonry.rock(rock);
      if (left) masonry.leaving(leaving);
      blur.paint(built);
      writeMask();
    },
  ];

  const finish = () => {
    fading = false;
    risen?.();
    risen = undefined;
  };

  const self: Walls = {
    object,
    get plan() {
      return plan;
    },
    built,
    setKnown(known) {
      wanted.set(known);
      due();
    },
    setCell(c, r, wall, mode) {
      if (!inside(c, r)) return false;
      heard(c, r, wall);
      const i = r * COLS + c;
      const next = wall ? WALL : FLOOR;
      if (wanted[i] === UNKNOWN || wanted[i] === next) return false;
      wanted[i] = next;
      if (mode === 'smash') snap.add(i);
      if (mode === 'drop') appearing.add(i);
      due();
      return true;
    },
    hold(cell) {
      held.add(cell);
      due();
    },
    release(cell) {
      if (!held.delete(cell)) return;
      snap.add(cell);
      appearing.delete(cell);
      due();
    },
    spread(on) {
      spreading = on;
    },
    step() {
      if (!stage) return false;
      const parts = stage === 1 ? STONES : ROCK;
      do parts[part++]!();
      while (!spreading && part < parts.length);
      if (part < parts.length) return false;
      part = 0;
      if (stage === 1) {
        stage = 2;
        return false;
      }
      stage = current() ? 0 : 1;
      return true;
    },
    update(dt) {
      if (!fading) return;
      const step = dt / FADE_S;
      let busy = false;
      let gone = false;
      for (let i = 0; i < things.length; i++) {
        if (things[i]! < 1) {
          things[i] = Math.min(1, things[i]! + step);
          busy = true;
        }
        if (stone[i]! < 1) {
          stone[i] = Math.min(1, stone[i]! + step);
          busy = true;
          if (stone[i] === 1) gone = leaving.delete(i) || gone;
        }
      }
      if (gone) masonry.leaving(leaving);
      writeMask();
      if (!busy) finish();
    },
    rise() {
      finish();
      things.fill(0);
      stone.fill(0);
      writeMask();
      fading = true;
      return new Promise<void>((resolve) => (risen = resolve));
    },
    settle() {
      held.clear();
      due();
      while (stage) self.step();
      things.fill(1);
      stone.fill(1);
      leaving.clear();
      masonry.leaving(leaving);
      writeMask();
      finish();
    },
    dispose() {
      finish();
      masonry.dispose();
      props.dispose();
      story.dispose();
      mask.dispose();
      blur.texture.dispose();
      object.removeFromParent();
    },
  };
  // The table edge and its fires stand before anything is known.
  for (const work of [...STONES, ...ROCK]) work();
  self.settle();
  return self;
}
