/** The drawing board's tools, what is still wrong with the maze, and what to do with it. */
import { COLS, ROWS, type GalleryMaze, type Maze } from '../engine/grid';
import type { createBoard, Brush } from './board';
import { button, el } from './dom';
import { badge, brushAt, MIN_FREE, type Cell, type MazeDraft } from './draft';
import { linkFor, type Store } from './store';

export { MazeDraft, type Issue } from './draft';

export interface EditorOptions {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  board: ReturnType<typeof createBoard>;
  draft: MazeDraft;
  gallery: readonly GalleryMaze[];
  store: Store;
  race(maze: Maze): void;
  back(): void;
}

const ICONS: Record<string, string> = {
  carve: '<path d="M4 9c4-5 12-6 16-1-5-2-9-1-12 1z"/><path d="M11 8l2 2-8 11-2-2z"/>',
  fill: '<path d="M3 6h8v5H3zM13 6h8v5h-8zM3 13h4v5H3zM9 13h8v5H9zM19 13h2v5h-2z"/>',
  start: '<path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z"/>',
  undo: '<path d="M9 5L3 11l6 6v-4h5a4 4 0 010 8h-2v-3h2a1 1 0 000-2H9v-4z" transform="translate(0 -2)"/>',
  redo: '<path d="M15 3l6 6-6 6v-4h-5a1 1 0 000 2h2v3h-2a4 4 0 010-8h5z"/>',
  clear: '<path d="M5 7h14l-1 14H6zM9 3h6l1 2h4v1H4V5h4z"/>',
  reset: '<path d="M12 4a8 8 0 11-8 8h3a5 5 0 105-5v3L7 6l5-4z"/>',
};
const HINTS: Record<Brush, string> = {
  carve: 'Drag on the board to carve corridors',
  fill: 'Drag on the board to wall them up again',
  start: 'Tap the floor where the explorers should begin',
};

function tool(id: string, label: string, key: string | undefined, onClick: () => void) {
  const node = button('', 'tool', onClick);
  node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg><span></span>`;
  node.querySelector('span')!.textContent = label;
  if (key) node.append(el('kbd', { 'aria-hidden': 'true' }, key));
  node.setAttribute('aria-label', label);
  return node;
}

export function createEditor(options: EditorOptions) {
  const { host, canvas, board, draft, gallery, store } = options;
  let brush: Brush = 'carve';
  /** The last brush position of the stroke under way, and the pointer making it. */
  let dragging: Cell | null = null;
  let pointer: number | null = null;
  let message = '';

  const tools = {
    carve: tool('carve', 'Carve', 'C', () => pick('carve')),
    fill: tool('fill', 'Fill', 'F', () => pick('fill')),
    start: tool('start', 'Move start', 'S', () => pick('start')),
  };
  const undo = tool('undo', 'Undo', undefined, () => after(() => draft.undo()));
  const redo = tool('redo', 'Redo', undefined, () => after(() => draft.redo()));
  const clear = tool('clear', 'Clear', undefined, () => after(() => draft.clear()));
  const reset = tool('reset', 'Reset', undefined, () => after(() => draft.reset()));

  const name = el('h2', { 'data-testid': 'badge' });
  const status = el('div', { class: 'status', 'data-testid': 'status', role: 'status' });
  const race = button('Race', 'btn race gold', () => options.race(draft.toMaze()));
  const save = button('Save', 'btn', () => say(store.save({ code: draft.code(), source: draft.sourceId }).message));
  const share = button('Copy link', 'btn', () => void copy());
  const link = el('input', { class: 'link', readonly: '', 'aria-label': 'Link to this maze', hidden: '' });
  const note = el('p', { class: 'note', 'aria-live': 'polite' });
  const hint = el('p', { class: 'hint' });

  const element = el(
    'section',
    { class: 'editor' },
    el('aside', { class: 'panel tools', 'aria-label': 'Tools' }, tools.carve, tools.fill, tools.start, el('hr'), undo, redo, el('hr'), clear, reset),
    hint,
    el(
      'aside',
      { class: 'panel side' },
      button('◀ All maps', 'btn back', options.back),
      el('div', { class: 'scroll' }, name, status),
      race,
      el('div', { class: 'pair' }, save, share),
      link,
      note,
    ),
  );
  host.append(element);

  function say(text: string) {
    message = text;
    note.textContent = text;
  }

  async function copy() {
    const url = linkFor(draft.code(), location.href);
    link.value = url;
    link.hidden = false;
    link.select();
    try {
      await navigator.clipboard.writeText(url);
      say('Link copied.');
    } catch {
      say('Select the link above and copy it.');
    }
  }

  function pick(next: Brush) {
    brush = next;
    for (const [id, node] of Object.entries(tools)) node.setAttribute('aria-pressed', String(id === next));
    hint.textContent = HINTS[next];
    board.setCursor(null, next);
  }

  /** What is wrong, in plain words, with the button that puts it right. */
  function report() {
    const issues = draft.validate();
    const has = (kind: string) => issues.find((i) => i.kind === kind);
    const rows: HTMLElement[] = [];
    const row = (kind: string, title: string, ...rest: (Node | string)[]) =>
      rows.push(el('div', { class: `problem ${kind}` }, el('b', {}, title), ...rest));
    const open = draft.openSquares();

    if (!draft.cells.some((v) => v)) row('todo', 'A solid block of stone', el('p', {}, 'Drag across the board to carve your first room.'));
    else {
      if (has('no-start')) row('todo', 'No start yet', el('p', {}, 'Where should the explorers begin?'), button('Choose the start', 'btn', () => pick('start')));
      if (has('too-small'))
        row(
          'todo',
          'Too small to race',
          el('p', {}, `Carve more floor: ${open} of ${MIN_FREE} squares.`),
          el('progress', { max: String(MIN_FREE), value: String(open) }),
        );
      const cut = has('unreachable')?.cells;
      if (cut)
        row(
          'cut',
          'Some floor is walled off',
          el('p', {}, `${cut.length} squares glow pink: no explorer can get there. Carve a way in, or fill them.`),
          button('Fill these in', 'btn', () => after(() => draft.fillUnreachable())),
        );
    }
    if (!issues.length) rows.push(el('div', { class: 'problem ready' }, el('b', {}, 'Ready to race'), el('p', {}, 'The explorers can reach every square.')));
    const blocked = issues.some((i) => i.kind !== 'unreachable');
    race.disabled = save.disabled = share.disabled = blocked;
    race.textContent = blocked ? 'Not ready yet' : 'Race!';
    status.replaceChildren(...rows);
  }

  /** Redraws everything that follows from the draft. */
  function refresh() {
    board.show(draft.cells);
    board.setStart(draft.start);
    board.setCutOff(dragging ? [] : (draft.validate().find((i) => i.kind === 'unreachable')?.cells ?? []));
    name.textContent = badge(draft, gallery);
    undo.disabled = !draft.canUndo;
    redo.disabled = !draft.canRedo;
    clear.disabled = !draft.cells.some((v) => v);
    reset.disabled = !draft.changed;
    report();
    link.hidden = true;
    if (message) say('');
  }
  function after(change: () => unknown) {
    change();
    refresh();
  }

  /** The brush's top-left cell, centred under the pointer. */
  const under = (e: PointerEvent): Cell | null => {
    const at = board.pick(e.clientX, e.clientY);
    return at && brushAt(Math.round(at.u - 1), Math.round(at.v - 1));
  };

  /** A tap on open floor moves the start, clear of the wall on its right if it can. */
  function placeStart(e: PointerEvent) {
    const at = board.pick(e.clientX, e.clientY);
    if (!at) return;
    const c = Math.floor(at.u);
    const r = Math.floor(at.v);
    const free = (x: number) => x >= 0 && x < COLS && r >= 0 && r < ROWS && draft.cells[r * COLS + x] === 1;
    if (!free(c)) return say('Tap on carved floor, not on rock.');
    after(() => draft.setStart(free(c + 1) || !free(c - 1) ? c : c - 1, r));
  }

  const down = (e: PointerEvent) => {
    if (dragging || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    if (brush === 'start') return placeStart(e);
    const at = under(e);
    if (!at) return;
    canvas.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    board.hold(true);
    const first = !draft.cells.some((v) => v);
    draft.begin();
    draft[brush](at.c, at.r);
    // The very first room gets the start, so there is one less thing to learn.
    if (first && brush === 'carve') draft.setStart(at.c, at.r);
    dragging = at;
    board.setCursor(at, brush);
    refresh();
  };
  const finish = () => {
    if (!dragging) return;
    dragging = null;
    pointer = null;
    draft.end();
    board.hold(false);
    refresh();
  };
  const move = (e: PointerEvent) => {
    if (dragging ? e.pointerId !== pointer : !e.isPrimary) return;
    // The left button, or the finger, has gone without saying so.
    if (dragging && !(e.buttons & 1)) finish();
    const at = under(e);
    if (brush === 'start') {
      const p = board.pick(e.clientX, e.clientY);
      // A square the size of the brush, on the cell the tap would take.
      return board.setCursor(p && { c: Math.floor(p.u) - 0.5, r: Math.floor(p.v) - 0.5 }, brush);
    }
    board.setCursor(at, brush);
    if (!dragging || !at || (at.c === dragging.c && at.r === dragging.r)) return;
    draft.line(brush, dragging, at);
    dragging = at;
    refresh();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' && e.isPrimary) board.setCursor(null, brush);
    if (e.pointerId === pointer) finish();
  };
  const lost = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    // Chrome also lets go when another mouse button is released: take it back.
    if (e.buttons & 1) canvas.setPointerCapture(e.pointerId);
    else finish();
  };
  // A right click or a long press would open a menu and take the stroke away with it.
  const menu = (e: Event) => e.preventDefault();
  const leave = () => !dragging && board.setCursor(null, brush);
  const key = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k !== 'z' && k !== 'y') return;
      e.preventDefault();
      if (!dragging) after(() => (k === 'y' || e.shiftKey ? draft.redo() : draft.undo()));
    } else if (!dragging && (k === 'c' || k === 'f' || k === 's')) pick(k === 'c' ? 'carve' : k === 'f' ? 'fill' : 'start');
  };

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('lostpointercapture', lost);
  canvas.addEventListener('contextmenu', menu);
  canvas.addEventListener('pointerleave', leave);
  addEventListener('keydown', key);

  pick('carve');
  refresh();

  return {
    dispose() {
      if (dragging) draft.end();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('lostpointercapture', lost);
      canvas.removeEventListener('contextmenu', menu);
      canvas.removeEventListener('pointerleave', leave);
      removeEventListener('keydown', key);
      element.remove();
    },
  };
}
