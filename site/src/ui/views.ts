/** The strip under the dungeon that chooses the view, and the race's keys. */
import type { RobotId } from '../engine/policy';
import type { Mode } from '../scene/camera';
import { ROBOT_COLOURS, ROBOT_NAMES } from '../scene/robots';
import { button, el } from './dom';

export type KeyAction =
  | { type: 'explorer'; slot: number }
  | { type: 'director' | 'free' | 'restart' | 'pause' | 'drop' | 'smash' | 'cancel' };

const LETTERS: Record<string, Exclude<KeyAction['type'], 'explorer'>> = {
  d: 'director', f: 'free', r: 'restart', ' ': 'pause', w: 'drop', s: 'smash', escape: 'cancel',
};

/** What a key asks for, or null. `ids` are the explorers racing, in slot order. */
export function keyAction(event: KeyboardEvent, ids: readonly RobotId[]): KeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return null;
  const at = event.target as (HTMLElement & { tagName?: string }) | null;
  if (at && (['INPUT', 'TEXTAREA', 'SELECT'].includes(at.tagName ?? '') || at.isContentEditable)) return null;
  // Space on a button presses that button.
  if (event.key === ' ' && at?.tagName === 'BUTTON') return null;
  const number = '1234'.indexOf(event.key);
  if (number >= 0) return number < ids.length ? { type: 'explorer', slot: number } : null;
  const type = LETTERS[event.key.toLowerCase()];
  return type ? { type } : null;
}

export interface ViewActions {
  director(): void;
  free(): void;
  explorer(slot: number): void;
  restart(): void;
}

export function createViews(ids: readonly RobotId[], actions: ViewActions) {
  const keyed = (label: string, key: string, press: () => void) => {
    const node = button(label, 'btn', press);
    node.append(el('kbd', { 'aria-hidden': 'true' }, key));
    node.setAttribute('aria-label', label);
    node.setAttribute('title', `Key: ${key}`);
    return node;
  };
  const director = keyed('Director', 'D', actions.director);
  const free = keyed('Free camera', 'F', actions.free);
  const explorers = ids.map((id, slot) => {
    const node = keyed(ROBOT_NAMES[id], String(slot + 1), () => actions.explorer(slot));
    node.classList.add('own');
    node.style.setProperty('--own', ROBOT_COLOURS[id]);
    return node;
  });
  const bar = el(
    'nav',
    { class: 'race-views', 'aria-label': 'View' },
    el('div', { class: 'group' }, director, free),
    el('div', { class: 'group' }, el('span', {}, 'Explorer view'), ...explorers),
    el('div', { class: 'group' }, keyed('Restart', 'R', actions.restart)),
  );
  const caption = el('p', { class: 'race-caption', 'data-testid': 'caption', hidden: '' });
  const tip = el('div', { class: 'race-tip', 'data-testid': 'tip', hidden: '' });

  return {
    elements: [bar, caption, tip],
    tip,
    show(mode: Mode, slot: number) {
      director.setAttribute('aria-pressed', String(mode === 'director'));
      free.setAttribute('aria-pressed', String(mode === 'free'));
      explorers.forEach((n, i) => n.setAttribute('aria-pressed', String(mode === 'robot' && i === slot)));
      caption.hidden = mode !== 'robot';
      if (mode === 'robot') {
        caption.textContent = `Only what ${ROBOT_NAMES[ids[slot]!]} has mapped. Lines are the moves it chose between: brighter is likelier. Point at one for the figure.`;
      }
      if (mode !== 'robot') tip.hidden = true;
    },
    /** For the reveal: the views are its own. Restart still works. */
    lock() {
      for (const node of [director, free, ...explorers]) node.disabled = true;
      caption.hidden = tip.hidden = true;
    },
  };
}
