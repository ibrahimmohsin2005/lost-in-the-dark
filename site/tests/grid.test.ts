import { describe, expect, it } from 'vitest';
import { decode, encode, MazeError, startPx, toPixels, type Maze } from '../src/engine/grid';
import fixtures from './fixtures/codes.json';

function fromRows(rows: string[], [c, r]: number[]): Maze {
  return { cells: Uint8Array.from(rows.join(''), (ch) => (ch === '.' ? 1 : 0)), start: { c, r } };
}

function room(c = 1, r = 1): Maze {
  const cells = new Uint8Array(1200);
  for (let y = 1; y < 5; y++) cells.fill(1, y * 40 + 1, y * 40 + 6);
  return { cells, start: { c, r } };
}

describe('codes shared with Python', () => {
  it('has 20 mazes', () => expect(fixtures).toHaveLength(20));

  it.each(fixtures)('$file encodes and decodes the same', ({ rows, start, code }) => {
    const maze = fromRows(rows, start);
    expect(encode(maze)).toBe(code);
    expect(decode(code)).toEqual(maze);
  });
});

describe('pixels', () => {
  it('draws free cells as 255, walls as 1', () => {
    const px = toPixels(room());
    expect(px).toHaveLength(640 * 480);
    expect(px.filter((v) => v === 255)).toHaveLength(20 * 256);
    expect(px.filter((v) => v === 1)).toHaveLength(640 * 480 - 20 * 256);
    expect(px[16 * 640 + 16]).toBe(255);
    expect(px[15 * 640 + 16]).toBe(1);
    expect(px[79 * 640 + 95]).toBe(255);
    expect(px[79 * 640 + 96]).toBe(1);
  });

  it('places the start where the authors do', () => {
    expect(startPx(room(3, 2))).toEqual([63, 39]);
  });
});

describe('decode rejects', () => {
  const good = encode(room());
  const withCell = (i: number) => {
    const maze = room();
    maze.cells[i] = 1;
    return encode(maze);
  };
  const bad: [string, string][] = [
    ['empty', ''],
    ['wrong prefix', `2.${good.slice(2)}`],
    ['no prefix', good.slice(2)],
    ['too short', good.slice(0, -1)],
    ['too long', `${good}A`],
    ['padded', `${good}=`],
    ['bad character', `${good.slice(0, -2)}!${good.slice(-1)}`],
    ['standard base64 character', `${good.slice(0, 10)}+${good.slice(11)}`],
    ['non-latin character', `${good.slice(0, 10)}\u{1F600}${good.slice(12)}`],
    ['trailing newline', `${good}\n`],
    ['unused bits set', good.slice(0, -1) + String.fromCharCode(good.charCodeAt(good.length - 1) + 1)],
    ['start on a wall', encode(room(10, 10))],
    ['start column out of range', encode(room(40, 1))],
    ['start row out of range', encode(room(1, 30))],
    ['open top border', withCell(3)],
    ['open bottom border', withCell(29 * 40 + 3)],
    ['open left border', withCell(3 * 40)],
    ['open right border', withCell(3 * 40 + 39)],
    ['very long', `1.${'A'.repeat(100_000)}`],
  ];

  it.each(bad)('%s', (_name, code) => {
    expect(() => decode(code)).toThrow(MazeError);
  });

  it('values that are not strings', () => {
    for (const value of [undefined, null, 7, {}]) {
      expect(() => decode(value as unknown as string)).toThrow(MazeError);
    }
  });
});
