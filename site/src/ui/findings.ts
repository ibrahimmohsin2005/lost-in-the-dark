/**
 * What the test on many mazes found: a headline, two charts, the full table,
 * size and speed, and the papers. Every figure is read from results.json.
 * It needs no WebGL and none of the dungeon.
 */
import { button, el } from './dom';
import { createEngine, type Engine } from './engine';
import { conditionName, distanceChart, finishedChart, pct, walked, wear } from './findingsCharts';
import { conditionsOf, matchedOf, parseReport, rowsOf, type Report, type Row } from './findingsData';
import { modelsSection } from './findingsModels';
import { oursSection, papersSection } from './findingsPapers';
import { headline, likelyReason, list, rankable } from './headline';
import { textures } from './textures';
import './ui.css';
import './findings.css';

export interface FindingsOptions {
  /** The networks, for timing them; made when first asked for if not given. */
  engine?: () => Engine;
  back?: () => void;
}

const RULE_NAMES: Record<string, string> = { mapped: 'Main count', strict: 'Strict count' };
/** meta.rules in plain words. */
const FINISHED = '“Finished” means that hardly any floor, about one square’s worth, is still unseen in the largest area that can be reached from the start; ground walled off from it is not asked for.';
const RULE_WORDS: Record<string, string> = {
  mapped: `${FINISHED} Where a wall was smashed and the explorer never saw the spot, that spot does not count.`,
  strict: `${FINISHED} The spot where a wall was smashed counts like any other floor.`,
};
const changed = (report: Report) => report.meta.conditions.filter((c) => c !== 'unchanged');

/** How many changes each explorer's races met, under one condition. */
function met(report: Report, rows: readonly Row[], c: string): string {
  const got = rows.flatMap((r) => {
    const due = conditionsOf(r.robot, report.meta.mainRule)[c]?.edits?.due;
    return due == null || r.variant ? [] : [`${r.name} ${due.toFixed(1)}`];
  });
  return got.join(', ');
}

/** One line: conditions whose figures are the same are said together. */
function exposure(report: Report, rows: readonly Row[]) {
  const same = new Map<string, string[]>();
  for (const c of changed(report)) {
    const got = met(report, rows, c);
    if (got) same.set(got, [...(same.get(got) ?? []), conditionName(c).toLowerCase()]);
  }
  const said = [...same].map(([got, names]) => `${names.length === changed(report).length && names.length > 1 ? 'in every set with changes' : list(names)}: ${got}`);
  return el(
    'p',
    { class: 'exposure', 'data-testid': 'exposure' },
    'Not every explorer met as many of them, as changes are timed by decision number and one that makes more decisions meets more.',
    ...(said.length ? [` Changes per race, ${said.join('; ')}.`] : []),
  );
}

/** The published shares beside those of the check in which no explorer met more changes than ARiADNE (R36). */
function matched(report: Report, rows: readonly Row[]) {
  const rule = report.meta.mainRule;
  const conditions = changed(report).filter((c) => rows.some((r) => matchedOf(report, rule, c, r.id)));
  if (!conditions.length) return [];
  const listed = rows.filter((r) => conditions.some((c) => matchedOf(report, rule, c, r.id)));
  const again = listed.filter((r) => r.id !== 'ariadne').map((r) => r.name);
  const not = rows.filter((r) => !listed.includes(r)).map((r) => r.name);
  return [
    el(
      'section',
      { class: 'card-sheet matched', 'data-testid': 'matched' },
      el('h2', {}, 'A check: the same number of changes'),
      el(
        'p',
        {},
        `${list(again)} raced again with only the changes ARiADNE had met on the same maze. Mazes finished in this check, with the published figure beside each.` +
          (not.length ? ` Not raced again this way, so differences involving them are unchecked: ${list(not)}.` : ''),
      ),
      el(
        'div',
        { class: 'scroll-x' },
        el(
          'table',
          {},
          el('thead', {}, el('tr', {}, el('th', {}, 'Explorer'), ...conditions.map((c) => el('th', {}, conditionName(c))))),
          el(
            'tbody',
            {},
            ...listed.map((r) =>
              wear(
                el(
                  'tr',
                  {},
                  el('th', { class: 'name' }, r.name),
                  ...conditions.map((c) => {
                    const got = matchedOf(report, rule, c, r.id);
                    const published = conditionsOf(r.robot, rule)[c]!.explored.share;
                    return el('td', {}, ...(got ? [el('b', {}, pct(got.explored.share)), ` (published ${pct(published)})`] : ['—']));
                  }),
                ),
                r,
              ),
            ),
          ),
        ),
      ),
    ),
  ];
}

function reason(report: Report, rows: readonly Row[]) {
  const why = likelyReason(report, rows);
  if (!why) return [];
  const { large, other, min, theirs, stopped, unfinished, variant } = why;
  return [
    el(
      'p',
      { class: 'reason', 'data-testid': 'reason' },
      `A likely reason for most of ${large.name}'s unfinished mazes with walls dropped (it gave up in ${stopped} of ${unfinished}): it passes over any spot that would show it fewer than ${min} new points on the edge of the unseen (${other.name}: ${theirs}), and dropped walls leave small unseen corners.`,
      ...(variant ? [` With that setting lowered (the row “${variant.name}”), the same network finished clearly more.`] : []),
    ),
  ];
}

function cleared() {
  return el(
    'section',
    { class: 'card-sheet question', 'data-testid': 'cleared-path' },
    el('h2', {}, "Why don't they run to a path we just cleared?"),
    el('p', {}, 'Their goal is to map unseen ground, not to reach an exit, so they head for the edge between what they have seen and what they have not.'),
    el('p', {}, 'If both sides of a new opening are already mapped, it shows them nothing new and there is no reason to go. It may still serve as a shortcut, but they often don’t use it.'),
    el('p', {}, 'If it opens onto unseen ground, it makes a new edge and can draw them in, once they have seen the opening or been told of it, and if the edge is big enough for the model to count.'),
  );
}

function fullTable(report: Report, rows: readonly Row[]) {
  const { mainRule, rules } = report.meta;
  const ordered = [mainRule, ...Object.keys(rules).filter((r) => r !== mainRule)];
  const holder = el('div', { class: 'scroll-x' });
  const note = el('p', { class: 'small', 'data-testid': 'rule-note' });
  const buttons = ordered.map((rule) => button(RULE_NAMES[rule] ?? rule, 'btn', () => show(rule)));

  const share = (s: { share: number; ci: [number, number] }) => [
    el('b', {}, pct(s.share)),
    el('small', {}, `${pct(s.ci[0])} to ${pct(s.ci[1])}`),
  ];
  function show(rule: string) {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(ordered[i] === rule)));
    note.textContent = RULE_WORDS[rule] ?? `Exactly, for “finished”: ${rules[rule]}.`;
    const head = ['Walls', 'Explorer', 'Finished (95% interval)', 'Gave up', 'Trapped', 'Stuck', 'Out of moves', 'Squares walked', 'Mazes compared', 'Changes met'];
    holder.replaceChildren(
      el(
        'table',
        { 'data-testid': 'table', 'data-rule': rule },
        el('thead', {}, el('tr', {}, ...head.map((h) => el('th', {}, h)))),
        ...report.meta.conditions.map((c) =>
          el(
            'tbody',
            { 'data-condition': c },
            ...rows.map((r, i) => {
              const got = conditionsOf(r.robot, rule)[c]!;
              const due = got.edits?.due;
              return wear(
                el(
                  'tr',
                  {},
                  ...(i ? [] : [el('th', { rowspan: String(rows.length), class: 'condition' }, conditionName(c), ...(rankable(rule, c) ? [] : [el('small', {}, 'Do not rank explorers by these rows: they met different numbers of changes.')]))]),
                  el('th', { class: 'name' }, r.name),
                  el('td', {}, ...share(got.explored)),
                  ...[got.stopped, got.trapped, got.stuck, got.limit].map((s) => el('td', {}, String(s.count))),
                  el('td', {}, got.distance.mean === null ? '—' : walked(got.distance.mean)),
                  el('td', {}, String(got.distance.n)),
                  el('td', {}, due == null ? '—' : due.toFixed(1)),
                ),
                r,
              );
            }),
          ),
        ),
      ),
    );
  }
  show(mainRule);
  return el(
    'section',
    { class: 'card-sheet' },
    el('h2', {}, 'The full table'),
    el('div', { class: 'rules', role: 'group', 'aria-label': 'How “finished” is counted' }, ...buttons),
    el(
      'p',
      {},
      'The two counts differ in one thing: the main count forgives the rubble of a smashed wall that the explorer never saw; the strict count does not. The main count was added after the first results had been seen.',
    ),
    note,
    holder,
    el('p', { class: 'small' }, 'Gave up, trapped, stuck and out of moves are numbers of mazes. Many differences were tested without correcting for it, so borderline ones may be chance.'),
  );
}

function caveats(rows: readonly Row[]) {
  const hd = rows.find((r) => r.id === 'hdplanner');
  const own = rows.find((r) => r.variant && r.base === 'hdplanner' && r.robot.sensorPx > (hd?.robot.sensorPx ?? Infinity));
  return el(
    'section',
    { class: 'card-sheet', 'data-testid': 'caveats' },
    el('h2', {}, 'Before you take sides'),
    el('p', {}, 'All three papers come from one research group, at the National University of Singapore. This compares three ideas from one laboratory, not the whole field.'),
    ...(hd
      ? [
          el(
            'p',
            {},
            own
              ? `HDPlanner is handicapped here: it was trained to see ${own.robot.sensorPx} px and in the shared comparison it sees ${hd.robot.sensorPx} px, like the others. The row “${own.name}” shows it at its own range.`
              : 'HDPlanner was trained with a longer sensor range than the one every explorer shares here, which handicaps it.',
          ),
        ]
      : []),
  );
}

function render(report: Report, engine: () => Engine) {
  const rows = rowsOf(report);
  const { title, more } = headline(report, rows);
  const models = modelsSection(report, rows, engine);
  const { date, commit } = report.meta;
  const content = [
    el(
      'header',
      { class: 'find-head' },
      el('h1', { 'data-testid': 'headline' }, title),
      ...(more ? [el('p', { class: 'more', 'data-testid': 'headline-more' }, more)] : []),
      el('p', { class: 'sample' }, `Tested on ${report.meta.mazes} mazes, without the audience: every explorer had the same mazes, starts and planned changes.`),
      exposure(report, rows),
    ),
    finishedChart(report, rows),
    ...reason(report, rows),
    ...matched(report, rows),
    distanceChart(report, rows),
    cleared(),
    fullTable(report, rows),
    models.element,
    papersSection(report, rows),
    oursSection(),
    caveats(rows),
    el('p', { class: 'measured' }, [date && `Measured ${date.slice(0, 10)}`, commit && `code ${commit}`].filter(Boolean).join(', ')),
  ];
  return { content, dispose: models.dispose };
}

export function createFindings(options: FindingsOptions = {}) {
  textures();
  // Made only if the timing is asked for, and closed with the page.
  let own: Engine | undefined;
  const engine = options.engine ?? (() => (own ??= createEngine()));
  const body = el('div', { class: 'find-body' }, el('p', { class: 'find-wait' }, 'Reading the results…'));
  const element = el(
    'section',
    { class: 'findings', 'data-testid': 'findings' },
    el('nav', { class: 'find-nav' }, ...(options.back ? [button('◀ All maps', 'btn', options.back)] : []), el('span', {}, 'Test results')),
    body,
  );
  let dispose = () => {};
  let gone = false;
  void fetch('./data/results.json', { cache: 'no-cache' })
    .then((r) => {
      if (!r.ok) throw new Error(`results.json: ${r.status}`);
      return r.json();
    })
    .then((raw) => {
      if (gone) return;
      const made = render(parseReport(raw), engine);
      dispose = made.dispose;
      body.replaceChildren(...made.content);
    })
    .catch((error: unknown) => {
      console.error(error);
      body.replaceChildren(
        el('p', { class: 'broken', role: 'alert' }, "The test results couldn't be read: the file is missing or damaged."),
        cleared(),
        papersSection(null, []),
      );
    });
  return {
    element,
    dispose() {
      gone = true;
      dispose();
      own?.close();
      own = undefined;
      element.remove();
    },
  };
}

