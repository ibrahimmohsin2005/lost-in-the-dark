/** Explorer view in the real dungeon: one explorer's own map and nothing else. */
import { beforeAll, describe, expect, it } from 'vitest';
import { blankKnown, FLOOR, UNKNOWN, WALL } from '../src/dungeon/known';
import { COLS } from '../src/engine/grid';
import { fakePage, makeDungeon } from './fake-dungeon';

beforeAll(fakePage);
const at = (c: number, r: number) => r * COLS + c;

function two() {
  const made = makeDungeon();
  const mine = blankKnown();
  mine[at(8, 8)] = FLOOR;
  const other = blankKnown();
  other[at(30, 20)] = WALL;
  made.dungeon.fog.setKnown(0, mine);
  made.dungeon.fog.setKnown(1, other);
  made.dungeon.update(1 / 60);
  return made;
}

describe('explorer view', () => {
  it('shows only that explorer: its map, its figure and its flame', () => {
    const { dungeon } = two();
    dungeon.solo(0);
    expect(dungeon.fog.known[at(8, 8)]).toBe(FLOOR);
    expect(dungeon.fog.known[at(30, 20)]).toBe(UNKNOWN);
    expect(dungeon.robots.map((r) => r.object.visible)).toEqual([true, false, false, false]);
    expect(dungeon.robots[1]!.fire(1).power).toBe(0);
    dungeon.solo(null);
    expect(dungeon.fog.known[at(30, 20)]).toBe(WALL);
    expect(dungeon.robots.every((r) => r.object.visible && r.fire(1).power > 0)).toBe(true);
    dungeon.dispose();
  });

  it('does not show a change by hand that its explorer has not seen', () => {
    const { dungeon } = two();
    dungeon.solo(0);
    dungeon.fog.observe(8, 8, true);
    expect(dungeon.fog.known[at(8, 8)]).toBe(FLOOR);
    dungeon.solo(null);
    expect(dungeon.fog.known[at(8, 8)]).toBe(WALL);
    dungeon.dispose();
  });
});
