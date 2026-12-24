import { useEffect, useState } from 'react';
import { ApiError, messageOf } from '../data/api.ts';
import { api } from '../data/engine.ts';
import { Fold } from '../outline/Fold.tsx';
import { useStore } from '../store.ts';
import { ui } from '../ui.ts';

/** A part of the settings: one line, which opens. `now` says how it stands, so that there is no need to open it for that. */
export function Part({ title, now, children }: { title: string; now?: React.ReactNode; children: () => React.ReactNode }) {
  const wanted = useStore(ui, (s) => s.part === title);
  return <Fold key={String(wanted)} className="part" unfolded={wanted} title={<><h2>{title}</h2><small>{now}</small></>}>{children}</Fold>;
}

/** Undefined until the server has answered, null when it did not, and false when it is an older one that knows no such thing. */
export type Answer<T> = T | undefined | null | false;

/** What the server has at an address. A change is answered with how it stands then. */
export function useServer<T>(path: string) {
  const [now, setNow] = useState<Answer<T>>();
  const load = () => void api.json<T>(path).then(setNow, (error) => setNow(error instanceof ApiError && error.status === 404 ? false : null));
  useEffect(load, []);
  const send = async (init: Parameters<typeof api.send>[1], to = path) => setNow(await api.json<T>(to, init));
  return { now, load, send };
}
export type OnServer<T> = ReturnType<typeof useServer<T>>;

/** In the place of what the server did not tell. */
export const NoAnswer = ({ now }: { now: Answer<unknown> }) => (now === null || now === false) && <p>This shows when the server can be reached.</p>;

/** What the device says, also when its owner comes back from the settings of the device. */
export function useDevice<T>(ask: () => Promise<T>) {
  const [now, setNow] = useState<T>();
  useEffect(() => {
    const look = () => void ask().then(setNow, () => {});
    look();
    addEventListener('focus', look);
    return () => removeEventListener('focus', look);
  }, []);
  return [now, setNow] as const;
}

/** For a form that waits for an answer, and says itself what went wrong. */
export function useAttempt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (x) {
      setError(messageOf(x));
    }
    setBusy(false);
  };
  return { busy, error, attempt };
}
