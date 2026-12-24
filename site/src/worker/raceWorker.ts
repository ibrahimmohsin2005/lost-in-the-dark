/** The one worker: every decision of every race is made here, off the page's thread. */
import { loadPolicy, setWasmFolder } from '../engine/policy';
import { download } from './download';
import { createHost } from './host';
import type { ToWorker } from './protocol';

const host = createHost({
  post: (message, transfer) => postMessage(message, { transfer: transfer as ArrayBuffer[] | undefined }),
  setup: setWasmFolder,
  download,
  create: loadPolicy,
  now: () => performance.now(),
  later: (run, ms) => void setTimeout(run, ms),
});

addEventListener('message', (event: MessageEvent<ToWorker>) => host.receive(event.data));
