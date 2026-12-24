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

/** `storage` is asked for each time: reading it can itself throw. */
export function createStore(storage: () => Pick<Storage, 'getItem' | 'setItem'>) {
  const list = (): Saved[] => {
    try {
      const data: unknown = JSON.parse(storage().getItem(KEY) ?? '[]');
      if (!Array.isArray(data)) return [];
      return data.filter((m): m is Saved => raceable(m?.code)).slice(0, MAX_SAVED);
    } catch {
      return [];
    }
  };
  const write = (mazes: Saved[]): boolean => {
    try {
      storage().setItem(KEY, JSON.stringify(mazes));
      return true;
    } catch {
      return false;
    }
  };
  return {
    list,
    save(maze: Saved): Outcome {
      if (!raceable(maze.code)) return { ok: false, message: 'Finish the maze before saving it.' };
      const all = list();
      if (all.some((m) => m.code === maze.code)) return { ok: true, message: 'Already saved under My mazes.' };
      if (all.length >= MAX_SAVED) return { ok: false, message: `You already have ${MAX_SAVED} saved mazes. Delete one first.` };
      return write([...all, maze])
        ? { ok: true, message: 'Saved. You will find it under My mazes.' }
        : { ok: false, message: "This browser won't save it. Copy the link instead." };
    },
    remove(code: string) {
      write(list().filter((m) => m.code !== code));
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
