/**
 * The maze format: 40 x 30 cells of 16 px, and its shareable code.
 *
 * A code is "1." plus the base64url (unpadded) of 152 bytes: 150 bytes of cells,
 * row-major, most significant bit first, 1 = free; then start column and start row.
 * lab/darklab/grid.py is the Python twin of this module.
 */
export const COLS = 40;
export const ROWS = 30;
export const CELL = 16;
const WALL_PX = 1;
const FREE_PX = 255;
const CELL_BYTES = (COLS * ROWS) / 8;
const CODE = /^1\.[A-Za-z0-9_-]{203}$/;

export interface Maze {
  /** COLS * ROWS values, row-major, 1 = free. */
  cells: Uint8Array;
  start: { c: number; r: number };
}

export type Level = 'Easy' | 'Medium' | 'Hard';

export interface GalleryMaze {
  id: number;
  level: Level;
  code: string;
}

export class MazeError extends Error {
  override name = 'MazeError';
}

export function encode({ cells, start }: Maze): string {
  const data = new Uint8Array(CELL_BYTES + 2);
  for (let i = 0; i < cells.length; i++) {
    if (cells[i]) data[i >> 3]! |= 0x80 >> (i & 7);
  }
  data.set([start.c, start.r], CELL_BYTES);
  const base64 = btoa(String.fromCharCode(...data));
  return `1.${base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/** The code comes from a shared link, so anything malformed throws MazeError. */
export function decode(code: string): Maze {
  if (typeof code !== 'string' || !CODE.test(code)) throw new MazeError('not a maze code');
  const binary = atob(`${code.slice(2).replace(/-/g, '+').replace(/_/g, '/')}=`);
  const cells = new Uint8Array(COLS * ROWS);
  for (let i = 0; i < cells.length; i++) {
    cells[i] = (binary.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
  }
  const start = { c: binary.charCodeAt(CELL_BYTES), r: binary.charCodeAt(CELL_BYTES + 1) };

  const border = (i: number) => {
    const c = i % COLS;
    const r = Math.floor(i / COLS);
    return c === 0 || c === COLS - 1 || r === 0 || r === ROWS - 1;
  };
  if (cells.some((free, i) => free === 1 && border(i))) throw new MazeError('the border must be wall');
  if (start.c >= COLS || start.r >= ROWS) throw new MazeError('the start is outside the maze');
  if (!cells[start.r * COLS + start.c]) throw new MazeError('the start is on a wall');

  const maze = { cells, start };
  // One code per maze: the two unused bits of the last character must be zero.
  if (encode(maze) !== code) throw new MazeError('not a maze code');
  return maze;
}

/** 640 x 480 pixels, row-major: 1 = wall, 255 = free. */
export function toPixels({ cells }: Maze): Uint8Array {
  const width = COLS * CELL;
  const px = new Uint8Array(width * ROWS * CELL).fill(WALL_PX);
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    const x = (i % COLS) * CELL;
    const y = Math.floor(i / COLS) * CELL;
    for (let dy = 0; dy < CELL; dy++) {
      px.fill(FREE_PX, (y + dy) * width + x, (y + dy) * width + x + CELL);
    }
  }
  return px;
}

/** [x, y] of the robot's first position, the same pixel the authors use. */
export function startPx({ start }: Maze): [number, number] {
  return [start.c * CELL + 15, start.r * CELL + 7];
}
