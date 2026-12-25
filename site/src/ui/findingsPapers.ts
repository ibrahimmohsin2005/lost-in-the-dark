/** The three papers: what each does, what it reports, and why our figures differ. */
import { ROBOT_NAMES } from '../scene/robots';
import { el } from './dom';
import { walked, wear } from './findingsCharts';
import { conditionsOf, type Claim, type Report, type Row } from './findingsData';

export const PAPERS = [
  {
    id: 'ariadne',
    title: 'ARiADNE',
    venue: 'ICRA 2023',
    url: 'https://ieeexplore.ieee.org/document/10160565/',
    text: 'The explorer turns the map it has so far into a web of spots it could stand on. A network trained by trial and error, using attention, picks the next spot to step to, learning which parts of the maze are worth going to.',
  },
  {
    id: 'large',
    title: 'Large-Scale Robot Exploration',
    venue: 'RA-L 2024',
    url: 'https://ieeexplore.ieee.org/document/10476684/',
    text: 'Built the same way, but during training it is judged by a critic that can see the whole true maze, which teaches it to guess what lies unseen. It also thins out its web of spots, so that a model trained on small maps works on large ones.',
  },
  {
    id: 'hdplanner',
    title: 'HDPlanner',
    venue: 'RA-L 2025',
    url: 'https://ieeexplore.ieee.org/document/10767278/',
    text: 'It decides in two layers: one part of the network picks a promising unexplored area to make for, another picks the next step towards it. The paper uses it both for exploring and for finding the way to a goal.',
  },
] as const;

const COMPARABLE: Record<string, string> = { roughly: 'Roughly comparable', false: 'Not comparable', 'ratio only': 'Only the ratio compares' };

function figure(c: Claim): string {
  const values = [c.value].flat();
  const spread = c.spread === undefined ? [] : [c.spread].flat();
  const said = values.map((v, i) => `${v}${spread[i] === undefined ? '' : ` ± ${spread[i]}`}`).join(' / ');
  const squares = c.unit === 'px' ? ` (about ${values.map((v) => walked(v)).join(' / ')} squares)` : '';
  return `${said} ${c.unit ?? ''}${squares}`;
}

/** Ours beside theirs, only where it is the same quantity in the same unit. */
function ours(c: Claim, report: Report): string | null {
  const robot = report.robots[c.explorer];
  if (!robot || c.unit !== 'px' || c.comparable === false || Array.isArray(c.value)) return null;
  const got = conditionsOf(robot, report.meta.mainRule).unchanged?.distance;
  return got?.mean == null
    ? null
    : `Our figure, walls left alone: ${Math.round(got.mean)} px (${walked(got.mean)} squares), the mean over the ${got.n} mazes that every explorer finished.`;
}

function claim(c: Claim, report: Report) {
  const beside = ours(c, report);
  const why = [COMPARABLE[String(c.comparable)], c.why].filter(Boolean).join('. ');
  return el(
    'li',
    { class: 'claim' },
    el('p', {}, el('b', {}, figure(c)), `: ${c.quantity}. `, el('span', { class: 'where' }, c.ref)),
    ...(c.setting ? [el('p', { class: 'small' }, `Their setting: ${c.setting}.`)] : []),
    ...(beside ? [el('p', {}, beside)] : []),
    ...(why ? [el('p', { class: 'small' }, why)] : []),
  );
}

/** `report` is null when the results could not be read: the papers still stand. */
export function papersSection(report: Report | null, rows: readonly Row[]) {
  return el(
    'section',
    { class: 'card-sheet', 'data-testid': 'papers' },
    el('h2', {}, 'The three papers'),
    ...PAPERS.map((p) => {
      const claims = report?.claims.filter((c) => c.explorer === p.id) ?? [];
      const row = rows.find((r) => r.id === p.id);
      const heading = el('h3', {}, `${ROBOT_NAMES[p.id]}: `, el('a', { href: p.url, rel: 'noreferrer' }, `${p.title} (${p.venue})`), ' on IEEE Xplore');
      const article = el(
        'article',
        {},
        heading,
        el('p', {}, p.text),
        ...(claims.length
          ? [el('h4', {}, `What the paper reports (${claims[0]!.paper})`), el('ul', {}, ...claims.map((c) => claim(c, report!)))]
          : []),
      );
      return row ? wear(article, row) : article;
    }),
  );
}
