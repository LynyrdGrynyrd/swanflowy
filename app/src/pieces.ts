import type { Steps } from '@swanflowy/core';

/** How long a key press may have to wait for this. */
const PIECE = 5;

/**
 * Does long work in pieces, so that typing stays smooth meanwhile. What fits in the first piece is done before this
 * returns. The function it returns stops the work.
 */
export function inPieces<T>(steps: Steps<T>, done: (result: T) => void, failed?: (error: unknown) => void): () => void {
  let channel: MessageChannel | undefined;
  const stop = () => {
    if (!channel) return;
    channel.port1.onmessage = null;
    channel.port1.close();
    channel.port2.close();
  };
  const work = () => {
    const end = performance.now() + PIECE;
    do {
      let step;
      try {
        step = steps.next();
      } catch (error) {
        stop();
        if (!failed) throw error;
        return failed(error);
      }
      if (step.done) {
        stop();
        return done(step.value);
      }
    } while (performance.now() < end);
    // Nested timers add a delay to every piece of a long search. Give input and painting a turn without that wait.
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = work;
    }
    channel.port2.postMessage(null);
  };
  work();
  return stop;
}
