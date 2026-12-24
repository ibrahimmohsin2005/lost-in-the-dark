/**
 * A maze being drawn: the two-wide brush, the start, undo, and what is still
 * wrong with it. No page and no 3D here. The gallery entry it began from is a
 * code, so nothing done here can change it.
 */
import { COLS, decode, encode, MazeError, ROWS, type GalleryMaze, type Maze } from '../engine/grid';

export interface Cell {
  c: number;
  r: number;
}
export type Tool = 'carve' | 'fill';
export type Issue = { kind: 'no-start' | 'too-small' | 'unreachable'; cells?: Cell[] };

/** Open squares the explorers must be able to reach. */
export const MIN_FREE = 60;
const HISTORY = 500;
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

interface State {
  cells: Uint8Array;
  start: Cell | null;
}

const copy = (s: State): State => ({ cells: s.cells.slice(), start: s.start && { ...s.start } });
const same = (a: State, b: State) =>
  a.start?.c === b.start?.c && a.start?.r === b.start?.r && a.cells.every((v, i) => v === b.cells[i]);
const inBoard = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

/** The top-left of the 2 x 2 brush, kept clear of the border. */
export const brushAt = (c: number, r: number): Cell => ({
  c: Math.min(COLS - 3, Math.max(1, c)),
  r: Math.min(ROWS - 3, Math.max(1, r)),
});

/** Whether a cell lies in some 2 x 2 square of open floor. */
function wide(cells: Uint8Array, i: number) {
  const c = i % COLS;
  const r = Math.floor(i / COLS);
  const free = (x: number, y: number) => inBoard(x, y) && cells[y * COLS + x] === 1;
  return [-1, 0].some((x) => [-1, 0].some((y) => free(c + x, r + y) && free(c + x + 1, r + y) && free(c + x, r + y + 1) && free(c + x + 1, r + y + 1)));
}

export class MazeDraft {
  private now: State;
  private readonly origin: State;
  private past: State[] = [];
  private future: State[] = [];
  /** The state before the stroke under way. */
  private stroke: State | null = null;

  private constructor(
    state: State,
    readonly sourceId: number | undefined,
    /** A saved or shared maze is custom even before anything is changed. */
    private readonly alwaysCustom: boolean,
  ) {
    this.now = state;
    this.origin = copy(state);
  }

  static blank() {
    return new MazeDraft({ cells: new Uint8Array(COLS * ROWS), start: null }, undefined, true);
  }

  /** A copy of the gallery maze `sourceId`, or of a shared code. Throws MazeError. */
  static from(code: string, sourceId?: number) {
    return new MazeDraft(decode(code), sourceId, sourceId === undefined);
  }

  /** A maze someone saved, perhaps once based on a gallery maze. */
  static saved(code: string, sourceId?: number) {
    return new MazeDraft(decode(code), sourceId, true);
  }

  get cells(): Readonly<Uint8Array> {
    return this.now.cells;
  }
  get start(): Readonly<Cell> | null {
    return this.now.start;
  }
  get isCustom() {
    return this.alwaysCustom || !same(this.now, this.origin);
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  get changed() {
    return !same(this.now, this.origin);
  }

  /** Groups what follows, up to `end`, into one step of undo. */
  begin() {
    this.stroke ??= copy(this.now);
  }
  end() {
    const before = this.stroke;
    this.stroke = null;
    if (!before || same(before, this.now)) return;
    this.past.push(before);
    if (this.past.length > HISTORY) this.past.shift();
    this.future = [];
  }
  private act(work: () => void) {
    if (this.stroke) return work();
    this.begin();
    work();
    this.end();
  }

  carve(c: number, r: number) {
    this.act(() => this.brush(brushAt(c, r), 1));
  }

  fill(c: number, r: number) {
    this.act(() => {
      const was = this.now.cells.slice();
      this.brush(brushAt(c, r), 0);
      this.narrow(was);
    });
  }

  private brush({ c, r }: Cell, value: 0 | 1) {
    for (const [x, y] of [[c, r], [c + 1, r], [c, r + 1], [c + 1, r + 1]] as const) this.now.cells[y * COLS + x] = value;
    this.dropStart();
  }

  private dropStart() {
    const s = this.now.start;
    if (s && !this.now.cells[s.r * COLS + s.c]) this.now.start = null;
  }

  /** Fills the floor that filling has just left only one cell wide. */
  private narrow(was: Uint8Array) {
    const cells = this.now.cells;
    for (let again = true; again; ) {
      again = false;
      for (let i = 0; i < cells.length; i++)
        if (cells[i] && !wide(cells, i) && wide(was, i)) {
          cells[i] = 0;
          again = true;
        }
    }
    this.dropStart();
  }

  /** Drags the brush, one step along one axis at a time, so nothing is skipped or pinched. */
  line(tool: Tool, from: Cell, to: Cell) {
    this.act(() => {
      let { c, r } = from;
      this[tool](c, r);
      const dc = Math.abs(to.c - c);
      const dr = Math.abs(to.r - r);
      for (let x = 0, y = 0; x < dc || y < dr; ) {
        if (y >= dr || (x < dc && (x + 0.5) / dc <= (y + 0.5) / dr)) {
          c += Math.sign(to.c - c);
          x++;
        } else {
          r += Math.sign(to.r - r);
          y++;
        }
        this[tool](c, r);
      }
    });
  }

  setStart(c: number, r: number): boolean {
    if (!inBoard(c, r) || !this.now.cells[r * COLS + c]) return false;
    this.act(() => (this.now.start = { c, r }));
    return true;
  }

  clear() {
    this.act(() => {
      this.now.cells.fill(0);
      this.now.start = null;
    });
  }

  /** Back to the maze it began from; undo brings the changes back. */
  reset() {
    this.act(() => (this.now = copy(this.origin)));
  }

  fillUnreachable() {
    const cut = this.validate().find((i) => i.kind === 'unreachable')?.cells ?? [];
    this.act(() => {
      for (const { c, r } of cut) this.now.cells[r * COLS + c] = 0;
    });
  }

  private step(from: State[], to: State[]) {
    this.end();
    const next = from.pop();
    if (!next) return false;
    to.push(this.now);
    this.now = next;
    return true;
  }
  undo() {
    return this.step(this.past, this.future);
  }
  redo() {
    return this.step(this.future, this.past);
  }

  /** Cells reached from the start by steps to a neighbouring open cell. */
  private reach(): Set<number> {
    const s = this.now.start;
    if (!s) return new Set();
    const seen = new Set([s.r * COLS + s.c]);
    for (const i of seen)
      for (const [dc, dr] of DIRS) {
        const c = (i % COLS) + dc;
        const r = Math.floor(i / COLS) + dr;
        if (inBoard(c, r) && this.now.cells[r * COLS + c]) seen.add(r * COLS + c);
      }
    return seen;
  }

  /** How many open squares count: those reachable, or all of them before there is a start. */
  openSquares() {
    return this.now.start ? this.reach().size : this.now.cells.reduce((n, v) => n + v, 0);
  }

  validate(): Issue[] {
    const issues: Issue[] = [];
    if (!this.now.start) issues.push({ kind: 'no-start' });
    if (this.openSquares() < MIN_FREE) issues.push({ kind: 'too-small' });
    if (this.now.start) {
      const reached = this.reach();
      const cells: Cell[] = [];
      this.now.cells.forEach((free, i) => {
        if (free && !reached.has(i)) cells.push({ c: i % COLS, r: Math.floor(i / COLS) });
      });
      if (cells.length) issues.push({ kind: 'unreachable', cells });
    }
    return issues;
  }

  /** The maze to race on. Throws rather than hand out one that cannot be raced. */
  toMaze(): Maze {
    const blocking = this.validate().filter((i) => i.kind !== 'unreachable');
    if (blocking.length) throw new MazeError(blocking.map((i) => i.kind).join(', '));
    return decode(encode({ cells: this.now.cells, start: this.now.start! }));
  }

  /** The shareable code; only ever of a maze that can be raced. */
  code() {
    return encode(this.toMaze());
  }
}

/** What to call the maze on screen. */
export function badge(draft: MazeDraft, gallery: readonly GalleryMaze[]) {
  const source = gallery.find((m) => m.id === draft.sourceId);
  if (!source) return draft.sourceId === undefined && draft.cells.some((v) => v) ? 'Custom maze' : 'Your own maze';
  const name = `${source.level} #${source.id}`;
  return draft.isCustom ? `Custom, based on ${name}` : name;
}
