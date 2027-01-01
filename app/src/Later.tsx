import { useEffect, useState } from 'react';

/** What is seldom needed. It is loaded when it is opened, so that nobody waits for it at the start. With `quiet`, it says nothing until then. */
export function Later<T>({ load, quiet, children }: { load: () => Promise<T>; quiet?: boolean; children: (loaded: T) => React.ReactNode }) {
  const [now, setNow] = useState<T | null>();
  useEffect(() => void load().then(setNow, () => setNow(null)), []);
  return now ? children(now) : !quiet && <p>{now === undefined ? 'One moment…' : 'This did not load. Reload the page when the server can be reached.'}</p>;
}
