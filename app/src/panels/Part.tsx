import { useEffect, useState } from 'react';
import { ApiError, messageOf } from '../data/api.ts';
import { api } from '../data/engine.ts';
import { Fold } from '../outline/Fold.tsx';
import { useStore } from '../store.ts';
import { fail, save, saved, toast, ui, type PartName } from '../ui.ts';

interface PartProps {
  title: PartName;
  /** How it stands, so that there is no need to open it for that. Null while that is not known yet: it has its place already. */
  now?: React.ReactNode;
  /** The parts that are in it. */
  holds?: PartName[];
  children: () => React.ReactNode;
}

/** A part of the settings: one line, which opens. */
export function Part({ title, now, holds = [], children }: PartProps) {
  const wanted = useStore(ui, (s) => [title, ...holds].some((t) => t === s.part));
  return <Fold className="part" unfolded={wanted} title={<><h3>{title}</h3>{now !== undefined && <small>{now}</small>}</>}>{children}</Fold>;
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

/** In the place of what the server did not tell, or not yet. */
export const NoAnswer = ({ now }: { now: undefined | null | false }) => <p>{now === undefined ? 'One moment…' : 'This shows when the server can be reached.'}</p>;

/** What is seldom needed. It is loaded when it is opened, so that nobody waits for it at the start. With `quiet`, it says nothing until then. */
export function Later<T>({ load, quiet, children }: { load: () => Promise<T>; quiet?: boolean; children: (loaded: T) => React.ReactNode }) {
  const [now, setNow] = useState<T | null>();
  useEffect(() => void load().then(setNow, () => setNow(null)), []);
  return now ? children(now) : !quiet && <p>{now === undefined ? 'One moment…' : 'This did not load. Reload the page when the server can be reached.'}</p>;
}

export const Attention = () => <b className="error">Need attention</b>;

interface ServerPartProps<T> {
  title: PartName;
  value: Answer<T>;
  now: (value: T) => React.ReactNode;
  children: (value: T) => React.ReactNode;
}

/**
 * A part about something on the server. It is there before the server has answered, so that nothing moves then. Only a
 * server that is too old for it has no such part. This device remembers that for the next time. What went wrong is seen
 * without opening it.
 */
export function ServerPart<T extends object>({ title, value, now, children }: ServerPartProps<T>) {
  const key = `without.${title}`;
  const wasMissing = saved(key) === 'yes';
  const isMissing = value === undefined || value === null ? wasMissing : value === false;
  useEffect(() => { if (isMissing !== wasMissing) save(key, isMissing ? 'yes' : 'no'); });
  if (isMissing) return null;
  const line = value && ('problem' in value && value.problem ? <Attention /> : now(value));
  return <Part title={title} now={line || null}>{() => (value ? children(value) : <NoAnswer now={value} />)}</Part>;
}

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

interface AskFormProps {
  /** What the button says. */
  label: string;
  /** What to do with what was filled in. */
  send: (typed: Record<string, string>) => Promise<void>;
  /** Null when there is nothing to go back to. */
  close: (() => void) | null;
  /** In a frame, between other things. */
  isBanner?: boolean;
  children: React.ReactNode;
}

/** A form that waits for an answer. When something goes wrong it says so, and keeps what was filled in. */
export function AskForm({ label, send, close, isBanner = false, children }: AskFormProps) {
  const { busy, error, attempt } = useAttempt();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const typed = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void attempt(() => send(typed));
  };
  return (
    <form className={isBanner ? 'stack banner' : 'stack'} onSubmit={submit}>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons">
        <button className="primary" disabled={busy}>{busy ? 'One moment…' : label}</button>
        {close && <button type="button" onClick={close}>Cancel</button>}
      </div>
    </form>
  );
}

interface ConnectionProps {
  /** How it is now. The key itself never comes back. */
  kept: { url: string; hasKey: boolean };
  send: (to: Record<string, string> | null) => Promise<void>;
  /** Such as "http://192.168.1.20:8080". */
  example: string;
  /** What the service calls its key, and where that is found. */
  keyName: string;
  about: React.ReactNode;
  /** What else there is once it is connected. */
  children?: React.ReactNode;
}

/** The address and the key of a service that the owner runs. An empty key leaves the one that is there. */
export function Connection({ kept: { url, hasKey }, send, example, keyName, about, children }: ConnectionProps) {
  const [changing, change] = useState(false);
  const connect = async (to: Record<string, string> | null) => {
    await send(to);
    change(false);
    toast(to ? 'Connected' : 'Turned off');
  };
  if (url && !changing) {
    return <>{children}<div className="buttons"><button onClick={() => change(true)}>Change</button><button onClick={() => void connect(null).catch(fail)}>Turn off</button></div></>;
  }
  return (
    <AskForm label="Connect" send={({ key, ...rest }) => connect({ ...rest, ...(key ? { key } : {}) })} close={changing ? () => change(false) : null}>
      <label>Address<input name="url" type="url" required autoFocus={changing} defaultValue={url} placeholder={example} /></label>
      <label>{keyName}<input name="key" type="password" autoComplete="off" placeholder={hasKey ? 'Saved on your server' : ''} /></label>
      <p>{about}</p>
    </AskForm>
  );
}

/** For what waits for an answer, and says itself what went wrong. */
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
