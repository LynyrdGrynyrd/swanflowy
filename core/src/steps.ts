/**
 * Work on every bullet that can be interrupted: it pauses often, so that a very large outline does not hold up typing.
 * `finish` does it in one go.
 */
export type Steps<T> = Generator<void, T>;
/** How many bullets are looked at between pauses. */
export const STEP = 100;

export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
