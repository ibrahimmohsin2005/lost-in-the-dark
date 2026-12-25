/** The race screen's words and buttons: a bar above, the explorers beside. */
import type { RobotId } from '../engine/policy';
import type { EditKind } from '../engine/world';
import { ROBOT_COLOURS, ROBOT_NAMES } from '../scene/robots';
import type { Runner } from '../worker/protocol';
import { button, el } from './dom';
import { RACERS } from './racers';
import type { Timings } from '../worker/protocol';
import { createStats, ONE_RACE } from './stats';
import { clock, doing, ending, percent, squares, verdict } from './words';

export const SPEEDS = [0.5, 1, 2, 4] as const;

export interface HudActions {
  maps(): void;
  again(): void;
  edit(): void;
  speed(x: number): void;
  pause(): void;
  end(): void;
  tool(kind: EditKind | null): void;
  /** The race just run, shown again. */
  replay(): void;
  findings(): void;
}

const own = <T extends HTMLElement>(element: T, id: RobotId) => (element.style.setProperty('--own', ROBOT_COLOURS[id]), element);

/** `recorded`: this is a replay, labelled so, with no tools. */
export function createHud(name: string, actions: HudActions, recorded = false) {
  const time = el('b', { class: 'race-clock', 'data-testid': 'clock' }, clock(0));
  const bar = el(
    'header',
    { class: 'race-bar' },
    button('◀ All maps', 'btn', actions.maps),
    button('Edit maze', 'btn', actions.edit),
    el('h2', { 'data-testid': 'maze-name' }, name),
    time,
  );

  const cards = new Map(
    RACERS.map((id) => {
      const share = el('b', { class: 'share' }, '0%');
      const of = el('span', { class: 'of' }, 'of the maze explored');
      const fill = el('i', {});
      const walked = el('span', { class: 'walked' }, '');
      const state = el('span', { class: 'state' }, '');
      const card = own(
        el(
          'li',
          { class: 'runner', 'data-testid': `runner-${id}` },
          el('h3', {}, ROBOT_NAMES[id]),
          share,
          of,
          el('span', { class: 'meter' }, fill),
          walked,
          state,
        ),
        id,
      );
      return [id, { card, share, of, fill, walked, state }];
    }),
  );

  const tools = (['drop', 'smash'] as const).map((kind) => {
    const node = button(kind === 'drop' ? 'Drop a wall' : 'Smash a wall', 'btn', () =>
      pick(node.getAttribute('aria-pressed') === 'true' ? null : kind),
    );
    node.setAttribute('aria-pressed', 'false');
    node.setAttribute('title', `Key: ${kind === 'drop' ? 'W' : 'S'}`);
    return [kind, node] as const;
  });
  const hint = el('p', { class: 'race-note', role: 'status', 'data-testid': 'note' }, '');
  const turn = el('p', { class: 'race-turn', 'data-testid': 'turn', hidden: '' }, 'Right-drag turns, scroll zooms');
  const pick = (kind: EditKind | null) => {
    if (kind && (recorded || tools[0]![1].disabled)) return;
    for (const [k, node] of tools) node.setAttribute('aria-pressed', String(k === kind));
    turn.hidden = !kind;
    hint.textContent = kind ? `Now click a spot in the maze to ${kind} a wall.` : '';
    actions.tool(kind);
  };

  const speeds = SPEEDS.map((x) => [x, button(`${x}x`, 'btn small', () => actions.speed(x))] as const);
  const pause = button('Pause', 'btn', actions.pause);
  const end = button(recorded ? 'Back to results' : 'End race', 'btn', actions.end);
  const badge = el('div', { class: 'replay-badge', 'data-testid': 'replay', role: 'status' }, 'Replay');
  const slow = el('p', { class: 'race-slow', hidden: '' });
  const side = el(
    'aside',
    { class: 'race-side' },
    el('ul', { class: 'runners' }, ...[...cards.values()].map((c) => c.card)),
    recorded
      ? el('div', { class: 'changes' }, el('h3', {}, 'Replay'), el('p', { class: 'race-note' }, 'The race just run, as it happened. The walls cannot be changed.'))
      : el('div', { class: 'changes' }, el('h3', {}, 'Change the maze'), el('div', { class: 'pair' }, ...tools.map(([, n]) => n)), hint, turn),
    el(
      'div',
      { class: 'controls' },
      slow,
      el('div', { class: 'pair', role: 'group', 'aria-label': 'Speed' }, ...speeds.map(([, n]) => n)),
      el('div', { class: 'pair' }, pause, end),
    ),
  );

  const banner = el('div', { class: 'race-banner', role: 'status', 'data-testid': 'banner', hidden: '' });
  const say = (words: string) => {
    banner.hidden = !words;
    if (banner.textContent !== words) banner.textContent = words;
  };

  /** A card over the dungeon: the result, or what went wrong. */
  const over = el('div', { class: 'race-over', hidden: '' });
  const show = (...children: Node[]) => {
    over.hidden = false;
    over.replaceChildren(el('div', { class: 'race-card', role: 'dialog' }, ...children));
  };

  return {
    elements: [bar, side, banner, over, ...(recorded ? [badge] : [])],
    /** The race is done with: nothing here changes it any more. */
    lock() {
      pick(null);
      say('');
      for (const node of [...tools.map(([, n]) => n), ...speeds.map(([, n]) => n), pause, end]) node.disabled = true;
    },
    say,
    note: (words: string) => void (hint.textContent = words),
    pick,
    time: (t: number) => void (time.textContent = clock(t)),
    speed(x: number) {
      for (const [s, node] of speeds) node.setAttribute('aria-pressed', String(s === x));
    },
    paused(on: boolean) {
      pause.textContent = on ? 'Resume' : 'Pause';
    },
    /** `rate` is race time gained a second: below 1 the computer is not keeping up. */
    rate(rate: number, speed: number) {
      slow.hidden = rate > 0.9;
      slow.textContent = `This computer is managing ${(rate * speed).toFixed(1)}x, not ${speed}x.`;
    },
    /** An explorer whose network never arrived. */
    missing(id: RobotId) {
      const c = cards.get(id)!;
      c.card.classList.add('out', 'alarm');
      c.state.textContent = `${ROBOT_NAMES[id]} couldn't load`;
      c.share.textContent = '—';
    },
    runner(r: Runner) {
      const c = cards.get(r.id)!;
      const { words, alarm } = doing(ROBOT_NAMES[r.id], r.status, r.end, r.waiting);
      // Short enough to stand where the percentage was, beside the longest name.
      c.share.textContent = r.end === 'explored' ? 'Done' : percent(r.share);
      c.share.classList.toggle('done', r.end === 'explored');
      c.of.textContent = r.end === 'explored' ? 'the maze explored' : 'of the maze explored';
      c.fill.style.width = percent(r.share);
      c.walked.textContent = `Walked ${squares(r.distance)}`;
      c.state.textContent = words;
      c.card.classList.toggle('alarm', alarm);
    },
    result(ranked: readonly Runner[], timings: Timings, edits: number) {
      say('');
      // The recording is over: what stands now is the result of the race itself.
      badge.remove();
      // The summary first: three numbers each, large. The rest is a click away.
      const title = el('h2', {}, verdict(ranked.map((r) => ({ name: ROBOT_NAMES[r.id], end: r.end, distance: r.distance }))));
      const summary = el(
          'ol',
          { class: 'ranking', 'data-testid': 'ranking' },
          ...ranked.map((r) =>
            own(
              el(
                'li',
                { 'data-robot': r.id },
                el('h3', {}, ROBOT_NAMES[r.id]),
                el('span', { class: 'big' }, r.end === 'explored' ? 'Complete' : `${percent(r.share)} explored`),
                el('span', { class: 'big' }, `${squares(r.distance)} walked`),
                el('span', { class: 'big' }, r.finishedAt === null ? 'not finished' : `in ${clock(r.finishedAt)}`),
                el('span', { class: 'state' }, r.end === 'error' ? `${ROBOT_NAMES[r.id]} stopped working` : ending(r.end)),
              ),
              r.id,
            ),
          ),
        );
      // In the order of the cards beside the dungeon, not of the ranking.
      const stats = createStats(RACERS.flatMap((id) => ranked.filter((r) => r.id === id)), timings, edits);
      stats.hidden = true;
      const more = button('Full stats', 'btn big', () => {
        stats.hidden = !stats.hidden;
        summary.toggleAttribute('hidden', !stats.hidden);
        once.hidden = !stats.hidden; // the stats say it in their own note
        more.textContent = stats.hidden ? 'Full stats' : 'Summary';
        over.classList.toggle('wide', !stats.hidden);
      });
      const once = el('p', { class: 'one-race' }, ONE_RACE);
      show(
        title,
        summary,
        once,
        stats,
        el(
          'div',
          { class: 'card-actions' },
          more,
          button('Race again', 'btn big gold', actions.again),
          button('Replay', 'btn big', actions.replay),
          button('Edit maze', 'btn big', actions.edit),
          button('Pick another', 'btn big', actions.maps),
          button('Test results', 'btn big', actions.findings),
        ),
      );
    },
    broken(words: string) {
      say('');
      show(
        el('h2', {}, words),
        el('div', { class: 'card-actions' }, button('Start again', 'btn big gold', actions.again), button('Pick another', 'btn big', actions.maps)),
      );
    },
    clear() {
      over.classList.remove('wide');
      over.hidden = true;
    },
  };
}
