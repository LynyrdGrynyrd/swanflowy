import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { MIN_PASSWORD, type ServerStatus } from '@swanflowy/core';
import { Api, isNative } from '../data/api.ts';
import { connect } from '../data/engine.ts';
import { canPasskey, signInWithBrowser, signWithPasskey } from '../passkey.ts';
import { useAttempt } from './Part.tsx';

/** A password that can be looked at, because it is only asked for once. */
export function Secret({ label, ...props }: { label: string } & React.ComponentProps<'input'>) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <span className="secret">
      <label htmlFor={id} id={id + '-label'}>{label}</label>
      <input {...props} id={id} type={shown ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" className="icon" aria-controls={id} aria-describedby={id + '-label'} aria-label={shown ? 'Hide what is typed' : 'Show what is typed'} onClick={() => setShown(!shown)}><Icon size={17} /></button>
    </span>
  );
}

/** What a server says about signing in there. */
export type Ways = Pick<ServerStatus, 'setUp' | 'passkey' | 'onlyPasskeys'>;

/** Sign in, or choose the first password. In the Android app it also asks where the server is. */
export function ConnectForm({ ways = { setUp: true }, onDone }: { ways?: Ways; onDone?: () => void }) {
  const [url, setUrl] = useState('');
  const [found, setFound] = useState<Ways & { url: string } | null>(isNative ? null : { url: '', ...ways });
  const { busy, error, attempt } = useAttempt();

  const find = () => attempt(async () => {
    const typed = url.trim().replace(/\/+$/, '');
    if (/^http:/i.test(typed)) throw new Error('Use an https address, so that your password and notes are encrypted on the way');
    const address = new URL(/^https:/i.test(typed) ? typed : `https://${typed}`).origin;
    setFound({ ...(await new Api(address).status()), url: address });
  });
  const enter = (form: FormData) => attempt(async () => {
    const password = String(form.get('password'));
    await (found!.setUp ? connect(found!.url, { password }) : connect(found!.url, { password, code: String(form.get('code')) }, '/api/setup'));
    onDone?.();
  });
  const enterWithPasskey = () => attempt(async () => {
    if (isNative) return signInWithBrowser(found!.url);
    await connect('', { passkey: await signWithPasskey(await new Api().json('/api/login/challenge')) });
    onDone?.();
  });
  const hasPasskey = found?.setUp === true && found.passkey === true && (isNative || canPasskey);
  const hasPassword = !found?.setUp || !found.onlyPasskeys;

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
              <p>Enter the setup code from your server and choose a password.</p>
              <details>
                <summary>Where is the setup code?</summary>
                <p>Look at the end of the installer output. On a NAS, open the Swanflowy container’s log. With Docker Compose, run <code>docker compose logs</code> in the installation folder.</p>
              </details>
              <label>Setup code<input name="code" autoComplete="off" autoCapitalize="characters" placeholder="ABCD-EFGH-JKLM" required autoFocus /></label>
            </>
          )}
          {hasPassword && <Secret label={found.setUp ? 'Password' : `New password (at least ${MIN_PASSWORD} characters)`}
            name="password" autoComplete={found.setUp ? 'current-password' : 'new-password'} minLength={found.setUp ? undefined : MIN_PASSWORD} required autoFocus={found.setUp} />}
          {!hasPassword && !hasPasskey && <p>This server only allows passkeys, and none of them is for this address. Go to the address where you made one.</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {hasPassword && <button className="primary" disabled={busy}>{busy ? 'One moment…' : !found ? 'Continue' : found.setUp ? 'Sign in' : 'Start using Swanflowy'}</button>}
      {hasPasskey && <button type="button" className={hasPassword ? undefined : 'primary'} disabled={busy} onClick={() => void enterWithPasskey()}>Sign in with a passkey</button>}
      {hasPasskey && isNative && <p>Your browser opens for that, and brings you back here.</p>}
    </form>
  );
}

export function Welcome({ ways, onDone, onSkip }: { ways?: Ways; onDone: () => void; onSkip?: () => void }) {
  return (
    <main className="welcome">
      <img src="/icon.svg" alt="" width="64" height="64" />
      <h1>Swanflowy</h1>
      <ConnectForm ways={ways} onDone={onDone} />
      {onSkip && <button className="plain" onClick={onSkip}>Use it on this phone only for now</button>}
    </main>
  );
}
