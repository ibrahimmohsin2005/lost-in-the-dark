/**
 * results.json as the findings page reads it (lab/eval/summarise.py writes it),
 * and which rows it shows. Nothing numeric is made up here: a file that lacks
 * what the page needs is refused whole.
 */
import { IDS, ROBOT_COLOURS, ROBOT_NAMES, type RobotId } from '../scene/robots';

export interface Share {
  count: number;
  share: number;
  ci: [number, number];
}

export interface Condition {
  n: number;
  explored: Share;
  stopped: Share;
  trapped: Share;
  stuck: Share;
  limit: Share;
  distance: { mean: number | null; n: number };
  /** Mean changes per race: those whose turn came, and those that altered a wall. */
  edits?: { due?: number | null; changed?: number | null };
}

/** `a` minus `b`; `clear` when its interval leaves zero out. */
export interface Difference {
  diff: number | null;
  clear: boolean;
  /** False where the matched check does not bear the difference out, or there is none to go by (R36). */
  supported?: boolean | null;
  /** False where one of the two was not raced again; the file then decides `clear`. */
  checked?: boolean;
}

export interface Pair {
  a: string;
  b: string;
  distance: Difference;
  explored: Difference;
}

/** A row raced again with only the changes ARiADNE met. */
export interface Matched {
  explored: Share;
}

export interface Robot {
  name?: string;
  sensorPx: number;
  sizeMB: number;
  params: number;
  decisionMs: number;
  modelSha256?: string;
  minUtility?: number | null;
  [rule: string]: unknown;
}

export interface Claim {
  explorer: string;
  paper: string;
  ref: string;
  quantity: string;
  value: number | number[];
  spread?: number | number[];
  unit: string;
  setting?: string;
  comparable?: string | boolean;
  why?: string;
}

export interface Report {
  meta: {
    mazes: number;
    mainRule: string;
    rules: Record<string, string>;
    conditions: string[];
    date?: string;
    commit?: string;
    machine?: string;
    decisionNote?: string;
  };
  robots: Record<string, Robot>;
  pairs: Record<string, Record<string, Pair[]>>;
  claims: Claim[];
  /** By rule, condition and explorer; absent from older files. */
  exposureMatched?: Record<string, unknown>;
}

function need(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(`results.json: ${what}`);
}
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const share = (v: unknown) => object(v) && number(v.count) && number(v.share) && Array.isArray(v.ci) && v.ci.length === 2 && v.ci.every(number);

export function conditionsOf(robot: Robot, rule: string): Record<string, Condition> {
  return (robot[rule] as { conditions: Record<string, Condition> }).conditions;
}

export function parseReport(raw: unknown): Report {
  need(object(raw) && object(raw.meta) && object(raw.robots) && object(raw.pairs), 'parts are missing');
  const { meta, robots, pairs } = raw as unknown as Report;
  need(number(meta.mazes) && typeof meta.mainRule === 'string' && object(meta.rules) && meta.mainRule in meta.rules, 'meta');
  need(Array.isArray(meta.conditions) && meta.conditions.length, 'conditions');
  need(Object.keys(robots).length, 'no explorers');
  const rules = Object.keys(meta.rules);
  for (const [id, robot] of Object.entries(robots)) {
    need(object(robot) && number(robot.sensorPx) && number(robot.sizeMB) && number(robot.params) && number(robot.decisionMs), id);
    for (const rule of rules) {
      need(object(robot[rule]) && object((robot[rule] as { conditions: unknown }).conditions), `${id} ${rule}`);
      for (const c of meta.conditions) {
        const got = conditionsOf(robot, rule)[c];
        need(object(got) && number(got.n), `${id} ${rule} ${c}`);
        need([got.explored, got.stopped, got.trapped, got.stuck, got.limit].every(share), `${id} ${rule} ${c} shares`);
        need(object(got.distance) && number(got.distance.n) && (got.distance.mean === null || number(got.distance.mean)), `${id} ${rule} ${c} distance`);
      }
    }
  }
  for (const rule of rules) {
    for (const list of Object.values(pairs[rule] ?? {})) {
      need(Array.isArray(list) && list.every((p) => object(p) && object(p.distance) && object(p.explored)), 'pairs');
    }
  }
  const claims = (Array.isArray((raw as { claims?: unknown }).claims) ? (raw as unknown as Report).claims : []).filter(
    (c) => object(c) && typeof c.explorer === 'string' && typeof c.paper === 'string' && typeof c.ref === 'string' &&
      typeof c.quantity === 'string' && (number(c.value) || (Array.isArray(c.value) && c.value.every(number))),
  );
  const matched = (raw as { exposureMatched?: unknown }).exposureMatched;
  return { meta, robots, pairs, claims, ...(object(matched) ? { exposureMatched: matched } : {}) };
}

export interface Row {
  id: string;
  name: string;
  /** The explorer it is, or is a variant of: it wears that one's colour. */
  base: string;
  colour: string;
  /** Another setting of an explorer's network: shown beside it, never in the headline. */
  variant: boolean;
  robot: Robot;
}

/** The matched check's figure for one row, where the file has it. */
export function matchedOf(report: Report, rule: string, condition: string, id: string): Matched | null {
  const got = (report.exposureMatched?.[rule] as Record<string, Record<string, unknown>> | undefined)?.[condition]?.[id];
  return object(got) && share(got.explored) ? (got as unknown as Matched) : null;
}

/** For an id the page knows nothing about. */
const PLAIN = '#8a7a62';
const known = (id: string): id is RobotId => (IDS as readonly string[]).includes(id);

/**
 * The explorers in the race's order, each followed by its variants, then any the
 * page does not know. A variant runs a known explorer's network (or is named
 * after it with a number) with a setting changed.
 */
export function rowsOf(report: Report): Row[] {
  const entries = Object.entries(report.robots);
  const baseOf = (id: string, robot: Robot) =>
    known(id)
      ? id
      : IDS.find((b) => report.robots[b] && ((robot.modelSha256 && report.robots[b].modelSha256 === robot.modelSha256) || new RegExp(`^${b}[-_]?\\d+$`).test(id)));
  const rows = entries.map(([id, robot]): Row => {
    const base = baseOf(id, robot);
    const said = typeof robot.name === 'string' ? robot.name : undefined;
    if (!base) return { id, name: said ?? id, base: id, colour: PLAIN, variant: false, robot };
    const from = report.robots[base]!;
    const changed: string[] = [];
    if (base !== id) {
      if (robot.sensorPx !== from.sensorPx) changed.push(`${robot.sensorPx} px sensor`);
      if (number(robot.minUtility) && robot.minUtility !== from.minUtility) changed.push(`minimum ${robot.minUtility}`);
    }
    const name = base === id ? ROBOT_NAMES[base as RobotId] : changed.length ? `${ROBOT_NAMES[base as RobotId]}, ${changed.join(', ')}` : id;
    return { id, name: said ?? name, base, colour: ROBOT_COLOURS[base as RobotId], variant: base !== id, robot };
  });
  const place = (row: Row) => (known(row.base) ? IDS.indexOf(row.base) : IDS.length);
  return rows.sort((a, b) => place(a) - place(b) || Number(a.variant) - Number(b.variant) || a.id.localeCompare(b.id));
}
