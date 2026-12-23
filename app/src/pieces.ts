import type { Steps } from '@swanflowy/core';

/** How long a key press may have to wait for this. */
const PIECE = 8;

/**
 * Does long work in pieces, so that typing stays smooth meanwhile. What fits in the first piece is done before this
 * returns. The function it returns stops the work.
 */
export function inPieces<T>(steps: Steps<T>, done: (result: T) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = () => {
    const end = performance.now() + PIECE;
    do {
      const step = steps.next();
      if (step.done) return done(step.value);
    } while (performance.now() < end);
    timer = setTimeout(work);
  };
  work();
  return () => clearTimeout(timer);
}
