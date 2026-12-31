// Whether the app's active service worker handles pushes, and having one take over that does. A new
// build's worker waits while an earlier build's is in use (see src/service-worker/index.ts), and
// the builds from before notifications have none for pushes: a push to one is accepted and shown by
// nobody, and iOS then takes the permission away. So the worker is asked before the device
// subscribes. The service worker uses this file too, so it touches no DOM.
import { expectTakeover, skipWaitingMessage } from '#lib/offline/update.js';
import { within } from './within.js';

const question = { type: 'handles-push' } as const;

// A worker that isn't running starts first. One from before notifications never answers.
const answerLimit = 3000;
// In which a new worker has to be found, installed and in charge.
const takeoverLimit = 20_000;

/** The build of the worker that answers, which handles pushes. */
interface Answer {
  build: string;
}

/** Answers the page's question, in the worker of build; whether the message was that. */
export function answerPushQuestion(
  { data, ports }: Pick<MessageEvent, 'data' | 'ports'>,
  build: string,
): boolean {
  if ((data as { type?: unknown } | null)?.type !== question.type) return false;
  ports[0]?.postMessage({ build } satisfies Answer);
  return true;
}

type Worker = Pick<ServiceWorker, 'postMessage' | 'addEventListener'> & { state: string };
type Registration = { active: Worker | null; waiting: Worker | null; installing: Worker | null } & {
  update(): Promise<unknown>;
};

/** The build of worker, or undefined if it doesn't answer: it handles no pushes. */
function buildOf(worker: Worker): Promise<string | undefined> {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise<string>((resolve) => {
    port1.onmessage = ({ data }: MessageEvent<Answer>) => resolve(data.build);
    worker.postMessage(question, [port2]);
  });
  return within(answer, answerLimit, undefined).finally(() => port1.close());
}

/** Resolves once is(worker's state), or after ms. */
function until(worker: Worker, is: (state: string) => boolean, ms: number): Promise<void> {
  const reached = new Promise<void>((resolve) => {
    const check = () => {
      if (is(worker.state)) resolve();
    };
    worker.addEventListener('statechange', check);
    check();
  });
  return within(reached, ms, undefined);
}

/**
 * Resolves once the active worker handles pushes: at once if it does, and else after having the
 * new one take over. Rejects, with what the person can do, if there is none in time. build is this
 * page's.
 */
export async function pushWorker(registration: Registration, build: string): Promise<void> {
  const end = Date.now() + takeoverLimit;
  const left = () => Math.max(0, end - Date.now());
  let looked = false;
  do {
    const { active } = registration;
    if (active) {
      if ((await buildOf(active)) !== undefined) return;
    } else await new Promise((resolve) => setTimeout(resolve, 100));
    if (!looked && !registration.waiting && !registration.installing) {
      looked = true;
      await within(registration.update(), left(), undefined);
    }
    const next = registration.waiting ?? registration.installing;
    if (!next) continue;
    await until(next, (state) => state !== 'installing', left());
    if (registration.waiting !== next) continue;
    // One that doesn't answer either would take over for nothing.
    const its = await buildOf(next);
    if (its === undefined) continue;
    // This page is of that build, so it stays as it is. Of a still newer one, it is told as when
    // another tab updates the app.
    if (its === build) expectTakeover(next);
    next.postMessage(skipWaitingMessage);
    await until(next, (state) => state === 'activated' || state === 'redundant', left());
  } while (left() > 0);
  throw new Error('an older version of the app is still running. Close the app and open it again.');
}
