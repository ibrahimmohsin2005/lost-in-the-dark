/** The wall of maps: 120 ready-made mazes and the ones saved in this browser. */
import { decode, type GalleryMaze, type Level } from '../engine/grid';
import { button, el } from './dom';
import { drawPlan, star } from './plan';
import { HOW_MANY } from './racers';
import type { Store } from './store';

export interface Choice {
  code: string;
  /** The gallery maze it is, or was based on. */
  source?: number;
  saved?: boolean;
}

export interface GalleryOptions {
  gallery: readonly GalleryMaze[];
  store: Store;
  race(choice: Choice): void;
  edit(choice: Choice): void;
  draw(): void;
  /** To what the test on many mazes found. */
  findings(): void;
}

type Filter = 'All' | Level | 'My mazes';
const FILTERS: Filter[] = ['All', 'Easy', 'Medium', 'Hard', 'My mazes'];
const PIPS: Record<Level, number> = { Easy: 1, Medium: 2, Hard: 3 };

function canvasFor(code: string, width: number) {
  const canvas = el('canvas', { width: String(width), height: String((width * 3) / 4) });
  return { canvas, draw: () => drawPlan(canvas, decode(code)) };
}

const seal = (level: Level | undefined) =>
  level
    ? el('span', { class: `seal ${level.toLowerCase()}` }, level, el('i', { 'aria-hidden': 'true' }, '◆'.repeat(PIPS[level]) + '◇'.repeat(3 - PIPS[level])))
    : el('span', { class: 'seal custom' }, 'Custom');

export function createGallery(options: GalleryOptions) {
  const { gallery, store } = options;
  let filter: Filter = 'All';

  const notice = el('div', { class: 'broken', role: 'alert', hidden: '' });
  const grid = el('ul', { class: 'maps' });
  const trouble = el('p', { class: 'broken', role: 'alert', hidden: '' });
  const empty = el('p', { class: 'empty', hidden: '' }, 'No saved mazes yet. Draw one, then press Save.');
  const tabs = FILTERS.map((name) => button(name, 'tab', () => choose(name)));
  const key = el('canvas', { width: '40', height: '40', class: 'key' });
  const view = el('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Chosen maze', hidden: '' });

  const scroller = el(
    'div',
    { class: 'gallery-scroll' },
    el(
      'header',
      {},
      el('div', { class: 'title' }, el('h1', {}, 'Lost in the Dark'), el('p', {}, `Choose a maze. ${HOW_MANY} explorers race to map all of it in the dark.`)),
      el('div', { class: 'headline-actions' }, button('Test results', 'btn big', options.findings), button('Draw your own', 'btn big', options.draw), button('Surprise me', 'btn big gold', surprise)),
    ),
    notice,
    el('nav', { class: 'filters', 'aria-label': 'Which mazes' }, ...tabs, el('span', { class: 'legend' }, key, 'Explorers start here')),
    trouble,
    empty,
    grid,
  );
  const element = el('section', { class: 'gallery' }, scroller, view);
  star(key.getContext('2d')!, 20, 20, 17);

  // Plans are drawn as they come near the screen.
  const pending = new Map<Element, () => void>();
  const watcher = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        pending.get(e.target)?.();
        pending.delete(e.target);
        watcher.unobserve(e.target);
      }
    },
    { root: scroller, rootMargin: '600px' },
  );

  const levelOf = (id: number | undefined) => gallery.find((m) => m.id === id)?.level;

  function card(choice: Choice, name: string, level: Level | undefined) {
    const plan = canvasFor(choice.code, 400);
    const open = button('', 'plan', () => show(choice, name, level));
    open.setAttribute('aria-label', `Look at ${name}`);
    open.append(plan.canvas);
    pending.set(plan.canvas, plan.draw);
    watcher.observe(plan.canvas);
    const actions = el(
      'div',
      { class: 'actions' },
      button('Race', 'btn gold', () => options.race(choice)),
      button('Edit', 'btn', () => options.edit(choice)),
    );
    if (choice.saved) {
      const remove = button('Delete', 'btn small', () => {
        // Twice to delete, so a stray tap costs nothing.
        if (remove.dataset.sure) {
          const out = store.remove(choice.code);
          if (out.ok) return choose('My mazes');
          trouble.textContent = out.message;
          trouble.hidden = false;
        } else {
          remove.dataset.sure = 'yes';
          remove.textContent = 'Sure?';
        }
      });
      actions.append(remove);
    }
    return el('li', { class: 'card', 'data-testid': 'maze-card' }, open, el('div', { class: 'caption' }, el('b', {}, name), seal(level)), actions);
  }

  function shown(): HTMLElement[] {
    if (filter === 'My mazes')
      return store.list().map((m, i) => card({ code: m.code, source: m.source, saved: true }, `My maze ${i + 1}`, undefined));
    return gallery
      .filter((m) => filter === 'All' || m.level === filter)
      .map((m) => card({ code: m.code, source: m.id }, `No. ${m.id}`, m.level));
  }

  function choose(name: Filter) {
    filter = name;
    tabs.forEach((t, i) => t.setAttribute('aria-pressed', String(FILTERS[i] === name)));
    watcher.disconnect();
    pending.clear();
    grid.replaceChildren(...shown());
    const problem = name === 'My mazes' ? store.problem() : null;
    trouble.hidden = !problem;
    trouble.textContent = problem;
    empty.hidden = name !== 'My mazes' || grid.childElementCount > 0 || !!problem;
    scroller.scrollTop = 0;
  }

  /** One map, large, with what can be done with it. */
  function show(choice: Choice, name: string, level: Level | undefined, again = false) {
    const plan = canvasFor(choice.code, 1200);
    plan.draw();
    const race = button('Race on this map', 'btn big gold', () => options.race(choice));
    view.replaceChildren(
      el(
        'div',
        { class: 'sheet' },
        el('div', { class: 'caption' }, el('b', {}, name), seal(level ?? levelOf(choice.source))),
        plan.canvas,
        el(
          'div',
          { class: 'actions' },
          race,
          button('Edit it first', 'btn big', () => options.edit(choice)),
          ...(again ? [button('Another one', 'btn big', surprise)] : []),
          button('Close', 'btn big', close),
        ),
      ),
    );
    view.hidden = false;
    race.focus();
  }
  function close() {
    view.hidden = true;
    view.replaceChildren();
  }
  function surprise() {
    const pool = gallery.filter((m) => !(filter === 'Easy' || filter === 'Medium' || filter === 'Hard') || m.level === filter);
    const m = pool[Math.floor(Math.random() * pool.length)]!;
    show({ code: m.code, source: m.id }, `No. ${m.id}`, m.level, true);
  }
  view.addEventListener('click', (e) => e.target === view && close());
  addEventListener('keydown', (e) => e.key === 'Escape' && !element.hidden && close());

  choose('All');

  return {
    element,
    /** `problem` is said at the top, for a link that would not open. */
    show(problem?: string) {
      notice.hidden = !problem;
      notice.textContent = problem ? `${problem}. Choose a map below instead.` : '';
      close();
      // Saved mazes may have changed while away; the rest stay as they were.
      if (filter === 'My mazes') choose(filter);
      element.hidden = false;
    },
    hide() {
      element.hidden = true;
    },
  };
}
