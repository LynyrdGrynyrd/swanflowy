import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { MIN_PASSWORD } from '@swanflowy/core';
import { Api, isNative, messageOf } from '../data/api.ts';
import { connect } from '../data/engine.ts';

/** A password that can be looked at, because it is only asked for once. */
export function Secret(props: React.ComponentProps<'input'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <span className="secret">
      <input {...props} type={shown ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" className="icon" aria-label={shown ? 'Hide what is typed' : 'Show what is typed'} onClick={() => setShown(!shown)}><Icon size={17} /></button>
    </span>
  );
}

/** Sign in, or choose the first password. In the Android app it also asks where the server is. */
export function ConnectForm({ setUp = true, onDone }: { setUp?: boolean; onDone?: () => void }) {
  const [url, setUrl] = useState('');
  const [found, setFound] = useState<{ url: string; setUp: boolean } | null>(isNative ? null : { url: '', setUp });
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
  const find = () => attempt(async () => {
    const typed = url.trim().replace(/\/+$/, '');
    if (/^http:/i.test(typed)) throw new Error('Use an https address, so that your password and notes are encrypted on the way');
    const address = new URL(/^https:/i.test(typed) ? typed : `https://${typed}`).origin;
    setFound({ url: address, setUp: (await new Api(address).status()).setUp });
  });
  const enter = (form: FormData) => attempt(async () => {
    const code = found!.setUp ? undefined : String(form.get('code'));
    await connect(found!.url, { password: String(form.get('password')), code });
    onDone?.();
  });

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void (found ? enter(new FormData(e.currentTarget)) : find()); }}>
      {!found ? (
        <label>Server address
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="nas.your-tailnet.ts.net" autoCapitalize="none" autoCorrect="off" inputMode="url" required />
        </label>
      ) : (
        <>
          {isNative && <p>{found.url.replace('https://', '')} <button type="button" className="plain" onClick={() => setFound(null)}>Change</button></p>}
          {!found.setUp && (
            <>
              <p>This server has no password yet. Enter the setup code from its log, to prove that it is yours, and choose a password.</p>
              <label>Setup code<input name="code" autoComplete="off" autoCapitalize="characters" placeholder="ABCD-EFGH-JKLM" required autoFocus /></label>
            </>
          )}
          <label>{found.setUp ? 'Password' : `New password (at least ${MIN_PASSWORD} characters)`}
            <Secret name="password" autoComplete={found.setUp ? 'current-password' : 'new-password'} minLength={found.setUp ? undefined : MIN_PASSWORD} required autoFocus={found.setUp} />
          </label>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'One moment…' : !found ? 'Continue' : found.setUp ? 'Sign in' : 'Start using Swanflowy'}</button>
    </form>
  );
}

export function Welcome({ setUp, onDone, onSkip }: { setUp: boolean; onDone: () => void; onSkip?: () => void }) {
  return (
    <main className="welcome">
      <img src="/icon.svg" alt="" width="64" height="64" />
      <h1>Swanflowy</h1>
      <ConnectForm setUp={setUp} onDone={onDone} />
      {onSkip && <button className="plain" onClick={onSkip}>Use it on this phone only for now</button>}
    </main>
  );
}
