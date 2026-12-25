/** The cameras' rules: when the director cuts, how Free is limited, and the reveal's flight. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { flight, FLIGHT_S, FREE_LIMITS, topPose } from '../src/scene/camera';
import { createDirector, discovered, holding, type Shot } from '../src/scene/director';
import { blankKnown, FLOOR, WALL } from '../src/dungeon/known';
import { COLS } from '../src/engine/grid';

const DT = 0.1;
const two = [{ id: 'ariadne' as const, gain: 10, done: false }, { id: 'large' as const, gain: 90, done: false }];

/** Runs the director for `seconds`, with news at every step, and returns when it cut. */
function watch(seconds: number, busy = () => false, news = true) {
  const director = createDirector();
  const cuts: { at: number; shot: Shot }[] = [];
  let last = director.shot;
  for (let t = DT; t <= seconds; t += DT) {
    // Out of step with the 4 s gap, so both kinds are the newest at some cut.
    if (news) director.note(Math.round(t / DT) % 3 ? { type: 'edit', x: t % 7, z: 1 } : { type: 'stuck', id: 'ariadne' });
    const shot = director.step(DT, { busy: busy(), explorers: two });
    if (shot !== last) cuts.push({ at: t, shot });
    last = shot;
  }
  return cuts;
}

describe('the director', () => {
  it('never cuts more than once every 4 s, however much happens', () => {
    const cuts = watch(120);
    expect(cuts.length).toBeGreaterThan(10);
    for (let i = 1; i < cuts.length; i++) expect(cuts[i]!.at - cuts[i - 1]!.at).toBeGreaterThanOrEqual(4 - 1e-6);
  });

  it('cuts to a changed wall, and to a newly stuck explorer', () => {
    const kinds = watch(120).map((c) => c.shot.kind);
    expect(kinds).toContain('spot');
    expect(kinds).toContain('explorer');
  });

  it('does not cut while the audience is aiming', () => {
    expect(watch(60, () => true)).toEqual([]);
  });

  it('turns by itself from the whole map to the busiest explorer and back', () => {
    const shots = watch(30, () => false, false).map((c) => c.shot);
    expect(shots[0]).toEqual({ kind: 'explorer', id: 'large' });
    expect(shots[1]).toEqual({ kind: 'wide' });
  });

  it('forgets news that has gone stale while it was held', () => {
    const director = createDirector();
    director.note({ type: 'edit', x: 3, z: 3 });
    for (let t = 0; t < 20; t += DT) director.step(DT, { busy: true, explorers: two });
    expect(director.step(DT, { busy: false, explorers: two }).kind).not.toBe('spot');
  });
});

it('picking up a tool takes the director back to the whole map at once', () => {
  const director = createDirector();
  director.note({ type: 'stuck', id: 'ariadne' });
  for (let t = 0; t < 5; t += DT) director.step(DT, { busy: false, explorers: two });
  expect(director.shot.kind).toBe('explorer');
  director.widen();
  expect(director.shot).toEqual({ kind: 'wide' });
  // And it counts as a cut: nothing else follows for 4 s.
  director.note({ type: 'edit', x: 1, z: 1 });
  expect(director.step(DT, { busy: false, explorers: two }).kind).toBe('wide');
});

it('the camera holds still while a tool is over the maze, just after one is picked, and just after one is used', () => {
  const idle = { now: 100, tool: false, over: false, pickedAt: -100, usedAt: -100 };
  expect(holding(idle)).toBe(false);
  expect(holding({ ...idle, tool: true, over: true })).toBe(true);
  expect(holding({ ...idle, tool: true, pickedAt: 98 })).toBe(true);
  expect(holding({ ...idle, tool: true, pickedAt: 80 })).toBe(false);
  expect(holding({ ...idle, usedAt: 98 })).toBe(true);
  expect(holding({ ...idle, usedAt: 90 })).toBe(false);
});

it('an edit is looked at only on discovered ground', () => {
  const known = blankKnown();
  expect(discovered(known, 5, 5)).toBe(false);
  known[6 * COLS + 6] = WALL;
  expect(discovered(known, 5, 5)).toBe(true);
  known[6 * COLS + 6] = 0;
  known[5 * COLS + 5] = FLOOR;
  expect(discovered(known, 5, 5)).toBe(true);
});

it('the free camera cannot go under the floor', () => {
  expect(FREE_LIMITS.maxPolarAngle).toBeLessThan(Math.PI / 2 - 0.2);
});

it('the reveal flight takes three seconds, from where the camera was to high over the board', () => {
  const from = { position: new THREE.Vector3(3, 12, 14), aim: new THREE.Vector3(1, 0, 2) };
  const to = topPose(26, 16 / 9);
  expect(FLIGHT_S).toBe(3);
  expect(flight(from, to, 0).position.distanceTo(from.position)).toBeLessThan(1e-9);
  expect(flight(from, to, 3).position.distanceTo(to.position)).toBeLessThan(1e-9);
  expect(flight(from, to, 9).aim.distanceTo(to.aim)).toBeLessThan(1e-9);
  const mid = flight(from, to, 1.5).position;
  expect(mid.y).toBeGreaterThan(from.position.y);
  expect(mid.y).toBeLessThan(to.position.y);
});
