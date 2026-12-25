/**
 * The figures of the race just run, side by side, and its curve: how much of the
 * maze each explorer had mapped against how far it had walked. Every value is
 * read from the engine's record of the race.
 */
import { CELL } from '../engine/grid';
import { ROBOT_COLOURS, ROBOT_NAMES, type RobotId } from '../scene/robots';
import type { Runner, Timings } from '../worker/protocol';
import { el } from './dom';
import { clock, percent, tenths } from './words';

export const ONE_RACE = 'One race on one maze, not the paper benchmark.';

export interface StatRow {
  label: string;
  values: string[];
  best: boolean[];
}

export function statRows(runners: readonly Runner[], timings: Timings): StatRow[] {
  /** `value` null says there is none; `good` 1 marks the highest, -1 the lowest, 0 none. */
  const row = (label: string, value: (r: Runner) => number | null, show: (v: number) => string, good: 1 | -1 | 0, none = '—'): StatRow => {
    const found = runners.map(value);
    const values = found.map((v) => (v === null ? none : show(v)));
    const known = found.filter((v): v is number => v !== null).map((v) => v * good);
    const top = known.length ? values[found.findIndex((v) => v !== null && v * good === Math.max(...known))] : undefined;
    // What reads the same is as good: ties are all marked.
    return { label, values, best: found.map((v, i) => good !== 0 && v !== null && values[i] === top) };
  };
  const squares = (px: number) => String(Math.round(px / CELL));
  const finished = (r: Runner) => r.end === 'explored';
  const rows = [
    row('Maze mapped', (r) => r.share, tenths, 1),
    // A short walk that left the maze unmapped is no good walk.
    row('Squares walked', (r) => r.distance, squares, -1),
    row('Time to finish', (r) => r.finishedAt, clock, -1, 'not finished'),
    row('Floor mapped per square walked', (r) => (r.distance ? r.area / (CELL * CELL) / (r.distance / CELL) : null), (v) => v.toFixed(1), 1),
    row('Squares walked to reach 90%', (r) => r.at90, squares, -1, 'not reached'),
    row('Decisions made', (r) => timings[r.id]?.acted ?? 0, String, 0),
    row('Time per decision', (r) => { const t = timings[r.id]; return t?.count ? t.total / t.count : null; }, (v) => `${Math.round(v)} ms`, -1),
    row('Moves refused by a wall', (r) => r.refused, String, 0),
    row('Turned back by a dropped wall', (r) => r.turnedBack, String, 0),
  ];
  const walked = rows[1]!;
  const least = Math.min(...runners.filter(finished).map((r) => r.distance));
  walked.best = runners.map((r, i) => finished(r) && walked.values[i] === squares(least));
  // A rate from a walk cut short says little beside one that finished.
  if (!runners.every(finished)) rows[3]!.best = runners.map(() => false);
  return rows;
}

const SVG = 'http://www.w3.org/2000/svg';
const node = (name: string, attributes: Record<string, string | number>, text?: string) => {
  const made = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  if (text !== undefined) made.textContent = text;
  return made;
};

const [W, H, LEFT, RIGHT, TOP, BOTTOM] = [620, 380, 58, 150, 14, 50];

/** Share mapped (up) against squares walked (across), a line for each explorer. */
function chart(runners: readonly Runner[]) {
  const far = Math.max(10, ...runners.map((r) => r.distance / CELL));
  const x = (squares: number) => LEFT + (squares / far) * (W - LEFT - RIGHT);
  const y = (share: number) => TOP + (1 - share) * (H - TOP - BOTTOM);
  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Share of the maze mapped against squares walked' });
  for (const share of [0, 0.25, 0.5, 0.75, 1]) {
    svg.append(node('line', { x1: LEFT, x2: W - RIGHT, y1: y(share), y2: y(share), class: 'rule' }));
    svg.append(node('text', { x: LEFT - 8, y: y(share) + 5, 'text-anchor': 'end' }, percent(share)));
  }
  const step = [5, 10, 25, 50, 100, 200, 500].find((s) => far / s <= 6) ?? 1000;
  for (let at = 0; at <= far; at += step) svg.append(node('text', { x: x(at), y: H - BOTTOM + 20, 'text-anchor': 'middle' }, String(at)));
  svg.append(node('text', { x: (LEFT + W - RIGHT) / 2, y: H - 8, 'text-anchor': 'middle' }, 'Squares walked'));

  // Names at the lines' ends, moved apart where they would overlap.
  const ends = runners.map((r) => ({ r, at: y(r.share) })).sort((a, b) => a.at - b.at);
  ends.forEach((e, i) => (e.at = Math.max(e.at, i ? ends[i - 1]!.at + 20 : TOP + 6)));
  for (const r of runners) {
    const points = r.curve.map(([d, s]) => `${x(d / CELL).toFixed(1)},${y(s).toFixed(1)}`).join(' ');
    const colour = ROBOT_COLOURS[r.id];
    // Edged in ink: the explorers' colours are pale on parchment.
    svg.append(node('polyline', { points, class: 'edge' }), node('polyline', { points, class: 'line', stroke: colour, 'data-robot': r.id }));
    const end = ends.find((e) => e.r === r)!;
    const [ex, ey] = [x(r.distance / CELL), y(r.share)];
    svg.append(node('line', { x1: ex, y1: ey, x2: W - RIGHT + 14, y2: end.at, class: 'rule' }));
    svg.append(node('circle', { cx: ex, cy: ey, r: 5, fill: colour, class: 'dot' }));
    svg.append(node('rect', { x: W - RIGHT + 16, y: end.at - 7, width: 12, height: 12, fill: colour, class: 'dot' }));
    svg.append(node('text', { x: W - RIGHT + 34, y: end.at + 5, class: 'name' }, ROBOT_NAMES[r.id]));
  }

  const cursor = node('line', { y1: TOP, y2: H - BOTTOM, class: 'cursor', visibility: 'hidden' });
  svg.append(cursor);
  const read = el('p', { class: 'chart-read', 'data-testid': 'chart-read' }, 'Point at the chart to read it.');
  const point = (event: PointerEvent) => {
    const box = svg.getBoundingClientRect();
    const squares = Math.max(0, Math.min(far, ((((event.clientX - box.left) / box.width) * W - LEFT) / (W - LEFT - RIGHT)) * far));
    cursor.setAttribute('x1', String(x(squares)));
    cursor.setAttribute('x2', String(x(squares)));
    cursor.setAttribute('visibility', 'visible');
    const said = runners.map((r) => {
      // Where it had got by then, or where it stopped.
      const passed = r.curve.filter(([d]) => d / CELL <= squares + 1e-9).at(-1) ?? r.curve[0]!;
      return `${ROBOT_NAMES[r.id]} ${tenths(passed[1])}`;
    });
    read.textContent = `${Math.round(squares)} squares walked: ${said.join(' · ')}`;
  };
  svg.addEventListener('pointermove', point);
  svg.addEventListener('pointerdown', point);
  return el('div', { class: 'chart-box' }, svg, read);
}

export function createStats(runners: readonly Runner[], timings: Timings, edits: number) {
  const rows = statRows(runners, timings);
  const table = el(
    'table',
    { class: 'stats', 'data-testid': 'stats' },
    el('thead', {}, el('tr', {}, el('th', {}), ...runners.map((r) => {
      const head = el('th', { 'data-robot': r.id }, ROBOT_NAMES[r.id]);
      head.style.setProperty('--own', ROBOT_COLOURS[r.id as RobotId]);
      return head;
    }))),
    el('tbody', {}, ...rows.map((row) =>
      el('tr', {}, el('th', {}, row.label), ...row.values.map((v, i) =>
        el('td', row.best[i] ? { class: 'best', title: 'Best' } : {}, v))),
    )),
  );
  // Every use of the tools counts, so as not to tell which did anything.
  const used = edits
    ? `The audience used the wall tools ${edits === 1 ? 'once' : `${edits} times`} in this race.`
    : 'The audience did not touch the walls in this race.';
  const fell = runners.some((r) => r.curve.some((p, i) => i > 0 && p[1] < r.curve[i - 1]![1] - 1e-9));
  const notes = [
    '★ best in its row.',
    'Complete means less than about one square is still unseen.',
    ...(fell ? ['A line falls where a change to the walls changed how much there is to explore.'] : []),
    ONE_RACE,
    used,
  ];
  return el(
    'div',
    { class: 'full-stats' },
    el('div', { class: 'stats-pair' }, table, chart(runners)),
    el('p', { class: 'stats-note' }, notes.join(' ')),
  );
}
