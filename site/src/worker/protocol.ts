/** What the page and the race worker say to each other. Plain data only. */
import type { RobotId } from '../engine/policy';
import type { EditResult, RaceEvent, RobotState } from '../engine/race';
import type { EditKind } from '../engine/world';

export interface ModelFile {
  id: RobotId;
  url: string;
  /** Its size, where known; else what the server says, which is wrong if it compresses. */
  bytes?: number;
}

export type ToWorker =
  | { type: 'load'; wasm: string; wasmBytes?: number; models: ModelFile[] }
  /**
   * A new race, held until `resume`. `race` numbers it, so late messages can be told apart.
   * `ids` are the explorers on screen: a network that has arrived since is not raced.
   */
  | { type: 'start'; race: number; code: string; speed: number; ids?: RobotId[] }
  | { type: 'edit'; id: number; kind: EditKind; c: number; r: number }
  | { type: 'speed'; x: number }
  | { type: 'pause' }
  | { type: 'resume' }
  /** No more edits: whoever is waiting for one ends. */
  | { type: 'finish' }
  | { type: 'stop' }
  /** Time each loaded network making `decisions` or so on the maze `code`, one explorer after another. */
  | { type: 'time'; code: string; decisions: number }
  /** For the browser tests: this model throws from now on. */
  | { type: 'break'; robot: RobotId };

/** An explorer without its maps, which are sent only when they change. */
export type Runner = Omit<RobotState, 'known' | 'sensing'>;
export type Maps = Pick<RobotState, 'id' | 'known' | 'sensing'>;

export interface Frame {
  race: number;
  /** ms of race time: it stands still while paused. */
  t: number;
  done: boolean;
  robots: Runner[];
  ranking: RobotId[];
  maps: Maps[];
  events: RaceEvent[];
  /** Race time gained for each second that passed, 1 when the computer keeps up. */
  rate: number;
}

/**
 * Milliseconds spent on each explorer's decisions so far: `count` were worked
 * out, `acted` of them used.
 */
export type Timings = Partial<Record<RobotId, { count: number; acted: number; total: number; worst: number }>>;

export type FromWorker =
  | { type: 'progress'; robot: RobotId; loaded: number; total: number }
  | { type: 'ready'; robot: RobotId }
  | { type: 'failed'; robot: RobotId; message: string }
  | ({ type: 'frame'; timings: Timings } & Frame)
  /** The middle time of one whole decision, in ms; null where none could be made. */
  | { type: 'timed'; robot: RobotId; ms: number | null }
  | { type: 'editResult'; race: number; id: number; kind: EditKind; result: EditResult }
  | { type: 'error'; race: number; message: string }
  /** Said every second of a running race, so that a wait on a model is not silence. */
  | { type: 'alive'; race: number };
