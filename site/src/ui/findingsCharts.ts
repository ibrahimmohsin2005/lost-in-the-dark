/**
 * The two charts, in plain page elements: the share of mazes finished as dots
 * with their intervals, and the distance walked as bars from zero. Every mark
 * carries its explorer's name, so colour is never the only sign of who is who.
 */
import { CELL } from '../engine/grid';
import { el } from './dom';
import { conditionsOf, type Report, type Row } from './findingsData';

export const CONDITION_NAMES: Record<string, string> = {
  unchanged: 'Walls left alone',
  drop: 'Walls dropped',
  smash: 'Walls smashed',
  both: 'Walls dropped and smashed',
};
export const conditionName = (id: string) => CONDITION_NAMES[id] ?? id;

export const pct = (share: number) => `${(share * 100).toFixed(1)}%`;
export const walked = (px: number) => (px / CELL).toFixed(1);

/** A row's colour and, for a variant, its pattern. */
export function wear<T extends HTMLElement>(element: T, row: Row): T {
  element.style.setProperty('--own', row.colour);
  element.classList.toggle('variant', row.variant);
  element.dataset.robot = row.id;
  return element;
}

const at = (element: HTMLElement, left: number, width?: number) => {
  element.style.left = `${left}%`;
  if (width !== undefined) element.style.width = `${width}%`;
  return element;
};

const line = (row: Row, name: string, track: HTMLElement, value: string, tip: string) =>
  wear(el('li', { class: 'plot-row', 'data-tip': tip, tabindex: '0', 'aria-label': tip }, el('span', { class: 'who' }, name), track, el('span', { class: 'val' }, value)), row);

export function finishedChart(report: Report, rows: readonly Row[]): HTMLElement {
  const rule = report.meta.mainRule;
  const cells = report.meta.conditions.flatMap((c) => rows.map((r) => conditionsOf(r.robot, rule)[c]!.explored));
  // One scale for every panel, starting at a round ten below the lowest interval.
  const low = Math.max(0, Math.floor((Math.min(...cells.map((s) => s.ci[0])) * 100 - 2) / 10) * 10);
  const x = (share: number) => Math.max(0, ((share * 100 - low) / (100 - low)) * 100);
  const step = 100 - low > 50 ? 25 : 100 - low > 20 ? 10 : 5;
  const ticks = Array.from({ length: Math.floor((100 - low) / step) + 1 }, (_, i) => 100 - i * step).reverse();

  const axis = () =>
    el(
      'div',
      { class: 'plot-row axis', 'aria-hidden': 'true' },
      el('span', {}),
      el('span', { class: 'track' }, ...(low > 0 ? [el('i', { class: 'break' })] : []), ...ticks.map((t) => at(el('b', {}, `${t}%`), x(t / 100)))),
      el('span', {}),
    );
  const panels = report.meta.conditions.map((c) =>
    el(
      'figure',
      { class: 'panel-plot', 'data-condition': c },
      el('figcaption', {}, conditionName(c)),
      el(
        'ul',
        {},
        ...rows.map((r) => {
          const s = conditionsOf(r.robot, rule)[c]!.explored;
          const track = el(
            'span',
            { class: 'track' },
            at(el('i', { class: 'span' }), x(s.ci[0]), x(s.ci[1]) - x(s.ci[0])),
            at(el('i', { class: 'mark' }), x(s.share)),
          );
          const tip = `${r.name}: ${pct(s.share)} finished (${s.count} of ${conditionsOf(r.robot, rule)[c]!.n}); interval ${pct(s.ci[0])} to ${pct(s.ci[1])}`;
          return line(r, r.name, track, pct(s.share), tip);
        }),
      ),
      axis(),
    ),
  );
  return el(
    'section',
    { class: 'card-sheet', 'data-testid': 'chart-finished' },
    el('h2', {}, 'Mazes finished'),
    el('p', {}, 'The dot is the share of mazes finished. The line through it is the 95% interval: the range the true share plausibly lies in.'),
    ...(low > 0 ? [el('p', { class: 'cut', 'data-testid': 'axis-cut' }, `The scale starts at ${low}%, not at zero (marked ⫽), so that the differences can be seen.`)] : []),
    el('div', { class: 'plots' }, ...panels),
  );
}

export function distanceChart(report: Report, rows: readonly Row[]): HTMLElement {
  const rule = report.meta.mainRule;
  const means = report.meta.conditions.flatMap((c) => rows.map((r) => conditionsOf(r.robot, rule)[c]!.distance.mean ?? 0));
  const far = Math.max(1, ...means);
  const panels = report.meta.conditions.map((c) => {
    // A setting's own row may have missed some of them, so the count is an explorer's.
    const n = conditionsOf((rows.find((r) => !r.variant) ?? rows[0]!).robot, rule)[c]!.distance.n;
    return el(
      'figure',
      { class: 'panel-plot', 'data-condition': c },
      el('figcaption', {}, conditionName(c), el('small', {}, `n = ${n} mazes that every explorer finished`)),
      el(
        'ul',
        {},
        ...rows.map((r) => {
          const { mean, n: own } = conditionsOf(r.robot, rule)[c]!.distance;
          const track = el('span', { class: 'track bars' }, at(el('i', { class: 'bar' }), 0, ((mean ?? 0) / far) * 100));
          const value = mean === null ? '—' : walked(mean);
          const name = own === n ? r.name : `${r.name} (n = ${own})`;
          return line(r, name, track, value, `${r.name}: ${value} squares walked on average, ${own} mazes`);
        }),
      ),
    );
  });
  return el(
    'section',
    { class: 'card-sheet', 'data-testid': 'chart-distance' },
    el('h2', {}, 'Distance walked'),
    el('p', {}, 'Average squares walked to map a maze. Shorter is better. Only mazes that every explorer finished are counted, so giving up early cannot shorten anyone’s average. The bars start at zero.'),
    el('div', { class: 'plots' }, ...panels),
  );
}
