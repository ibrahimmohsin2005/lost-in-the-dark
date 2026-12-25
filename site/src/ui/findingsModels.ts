/** Model sizes, and the time a decision takes: on the lab laptop, and measured here. */
import data from './timingMaze.json';
import { button, el } from './dom';
import { wear } from './findingsCharts';
import type { Report, Row } from './findingsData';
import type { Engine } from './engine';
import type { FromWorker } from '../worker/protocol';
import { RACERS } from './racers';

/** Decisions timed for each explorer. */
export const DECISIONS = 40;
/** Longer than this and something will not finish. */
const GIVE_UP_MS = 120_000;

export function modelsSection(report: Report, rows: readonly Row[], engine: () => Engine) {
  // Variants run a network that is already listed.
  const own = rows.filter((r) => !r.variant);
  const here = new Map(own.map((r) => [r.id, el('td', { class: 'here', 'data-testid': `here-${r.id}` }, '—')]));
  const status = el('p', { class: 'timing-status', role: 'status', 'data-testid': 'timing-status' }, '');

  let waiting = new Set<string>();
  let used: Engine | undefined;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  let phase: 'idle' | 'loading' | 'timing' = 'idle';

  /** Why an explorer has no figure here. */
  const missed = new Map<string, string>();
  const miss = (id: string, why: string) => {
    missed.set(id, why);
    here.get(id)!.textContent = why;
  };
  const finish = (words: string) => {
    phase = 'idle';
    clearTimeout(giveUp);
    measure.disabled = false;
    status.textContent = words;
  };
  const start = () => {
    const ready = used!.ready().filter((id) => here.has(id));
    if (!ready.length) return finish("The explorers' networks couldn't load. Check the connection and try again.");
    phase = 'timing';
    waiting = new Set(ready);
    const racing: readonly string[] = RACERS;
    for (const r of own) if (!waiting.has(r.id)) miss(r.id, racing.includes(r.id) ? "couldn't load" : 'not in the race');
    for (const id of ready) here.get(id)!.textContent = 'measuring…';
    status.textContent = 'Measuring on this computer: the real networks are making decisions…';
    used!.post({ type: 'time', code: data.code, decisions: DECISIONS });
  };
  const step = () => {
    if (phase !== 'loading') return;
    if (used!.settled()) return start();
    status.textContent = `Waiting for the networks to download (${used!.ready().length} of ${RACERS.length} here)…`;
  };
  const hear = (message: FromWorker) => {
    if (message.type !== 'timed') return step();
    if (phase !== 'timing' || !waiting.delete(message.robot)) return;
    if (message.ms === null) miss(message.robot, "couldn't measure");
    else here.get(message.robot)!.textContent = `${message.ms.toFixed(1)} ms`;
    if (waiting.size) return;
    const without = own.flatMap((r) => (missed.has(r.id) ? [`${r.name} (${missed.get(r.id)})`] : []));
    finish(
      `Measured on this computer: the middle of ${DECISIONS} or so decisions each.` + (without.length ? ` Not measured: ${without.join(', ')}.` : ''),
    );
  };
  const measure = button('Measure on this PC', 'btn big gold', () => {
    measure.disabled = true;
    missed.clear();
    for (const cell of here.values()) cell.textContent = '—';
    used = engine();
    used.refresh();
    used.listen(hear);
    phase = 'loading';
    giveUp = setTimeout(() => {
      used!.post({ type: 'stop' }); // or the worker goes on measuring
      for (const id of waiting) here.get(id)!.textContent = '—';
      finish('The measurement did not finish.');
    }, GIVE_UP_MS);
    step();
  });

  const table = el(
    'table',
    { 'data-testid': 'models' },
    el('thead', {}, el('tr', {}, ...['Explorer', 'Model file', 'Parameters', 'One decision, lab laptop', 'One decision, THIS PC'].map((h) => el('th', {}, h)))),
    el(
      'tbody',
      {},
      ...own.map((r) =>
        el(
          'tr',
          {},
          wear(el('th', { class: 'name' }, r.name), r),
          el('td', {}, `${r.robot.sizeMB.toFixed(1)} MB`),
          el('td', {}, r.robot.params.toLocaleString('en-GB')),
          el('td', {}, `${r.robot.decisionMs.toFixed(1)} ms`),
          here.get(r.id)!,
        ),
      ),
    ),
  );
  const element = el(
    'section',
    { class: 'card-sheet' },
    el('h2', {}, 'Size and speed'),
    el('div', { class: 'scroll-x' }, table),
    el(
      'p',
      {},
      `The lab laptop's figure was measured with a different program${report.meta.machine ? ` (${report.meta.machine})` : ''}. ${report.meta.decisionNote ?? 'Do not rank explorers by it: a few milliseconds either way depends on the machine.'}`,
    ),
    el('div', { class: 'measure' }, measure, status),
  );
  return {
    element,
    dispose() {
      clearTimeout(giveUp);
      if (!used) return;
      used.listen(undefined);
      used.post({ type: 'stop' });
    },
  };
}
