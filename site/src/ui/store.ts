/** Mazes saved in this browser, and mazes passed around as links. */
import { MazeDraft } from './draft';

export const MAX_SAVED = 50;
const KEY = 'lost-in-the-dark.mazes';

export interface Saved {
  code: string;
  /** The gallery maze it was based on. */
  source?: number;
}

export interface Outcome {
  ok: boolean;
  message: string;
}

/** Whether a code is a maze that can be raced; nothing else is stored or shown. */
export function raceable(code: unknown): code is string {
  try {
    MazeDraft.saved(code as string).toMaze();
    return true;
  } catch {
    return false;
  }
}

const BACKUP = `${KEY}.backup`;
const SLOTS = 9;

type Box = Pick<Storage, 'getItem' | 'setItem'>;

/** An entry this version understands, or null. A bad source is dropped, not the maze. */
function saved(entry: unknown): Saved | null {
  const { code, source } = (entry ?? {}) as { code?: unknown; source?: unknown };
  if (!raceable(code)) return null;
  return Number.isInteger(source) && (source as number) > 0 ? { code, source: source as number } : { code };
}

interface Stored {
  /** As found, or null when nothing has been stored. */
  raw: string | null;
  /** Every entry, understood or not, to be written back as it is. */
  entries: unknown[];
  mazes: Saved[];
  /** The text is not a list at all, so writing would replace it. */
  garbled: boolean;
  strange: unknown[];
}

/** `storage` is asked for each time: reading it can itself throw. */
export function createStore(storage: () => Box) {
  /** Null when the browser will not let the storage be read. */
  const read = (): Stored | null => {
    let raw: string | null;
    try {
      raw = storage().getItem(KEY);
    } catch {
      return null;
    }
    let data: unknown = [];
    try {
      if (raw !== null) data = JSON.parse(raw);
    } catch {
      data = undefined;
    }
    const entries: unknown[] = Array.isArray(data) ? data : [];
    return {
      raw,
      entries,
      mazes: entries.map(saved).filter((m) => m !== null),
      garbled: !Array.isArray(data),
      strange: entries.filter((e) => !saved(e)),
    };
  };

  /** Makes sure whatever is not understood has a copy elsewhere; false if it cannot. */
  const backUp = ({ raw, garbled, strange }: Stored): boolean => {
    if (!garbled && !strange.length) return true;
    try {
      const box = storage();
      const keys = Array.from({ length: SLOTS }, (_, i) => (i ? `${BACKUP}.${i + 1}` : BACKUP));
      const kept = keys.map((k) => box.getItem(k));
      if (kept.includes(raw)) return true;
      // Entries that are written back need only be in some earlier copy.
      if (!garbled && strange.every((e) => kept.some((k) => k?.includes(JSON.stringify(e))))) return true;
      const free = kept.indexOf(null);
      if (free < 0) return false;
      box.setItem(keys[free]!, raw!);
      return true;
    } catch {
      return false;
    }
  };

  const write = (from: Stored, entries: unknown[]): boolean => {
    if (!backUp(from)) return false;
    try {
      storage().setItem(KEY, JSON.stringify(entries));
      return true;
    } catch {
      return false;
    }
  };

  const refused = { ok: false, message: "This browser won't save it. Copy the link instead." };

  return {
    list: (): Saved[] => read()?.mazes.slice(0, MAX_SAVED) ?? [],
    /** What to tell someone looking for their mazes, or null if all is well. */
    problem(): string | null {
      const found = read();
      if (!found) return "This browser won't let the site read saved mazes.";
      return found.garbled || found.strange.length ? 'Some saved mazes could not be read. Nothing has been deleted.' : null;
    },
    save(maze: Saved): Outcome {
      if (!raceable(maze.code)) return { ok: false, message: 'Finish the maze before saving it.' };
      const found = read();
      if (!found) return refused;
      if (found.mazes.some((m) => m.code === maze.code)) return { ok: true, message: 'Already saved under My mazes.' };
      if (found.mazes.length >= MAX_SAVED) return { ok: false, message: `You already have ${MAX_SAVED} saved mazes. Delete one first.` };
      if (!write(found, [...found.entries, maze])) return refused;
      return {
        ok: true,
        message: found.garbled ? 'Saved. Older saved mazes could not be read; a copy of them has been kept.' : 'Saved. You will find it under My mazes.',
      };
    },
    remove(code: string): Outcome {
      const found = read();
      const rest = found?.entries.filter((e) => saved(e)?.code !== code);
      return found && write(found, rest!)
        ? { ok: true, message: 'Deleted.' }
        : { ok: false, message: 'That maze could not be deleted: this browser will not save the change.' };
    },
  };
}

export type Store = ReturnType<typeof createStore>;

export function linkFor(code: string, href: string) {
  const url = new URL(href);
  url.search = '';
  url.hash = `m=${code}`;
  return url.href;
}

export type Link = { kind: 'none' } | { kind: 'broken' } | { kind: 'maze'; code: string };

/** A maze in the address bar. Anything damaged or not raceable is `broken`. */
export function readLink(hash: string): Link {
  if (!hash.startsWith('#m=')) return { kind: 'none' };
  const code = hash.slice(3);
  return raceable(code) ? { kind: 'maze', code } : { kind: 'broken' };
}
