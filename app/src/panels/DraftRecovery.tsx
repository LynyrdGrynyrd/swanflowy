import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { describeMoment, newId } from '@swanflowy/core';
import type { Draft, Writing } from '../data/drafts.ts';
import { localDrafts } from '../data/engine.ts';
import { useStore } from '../store.ts';
import { captureKey, fail, openCapture, toast, ui } from '../ui.ts';
import { useDraftWarning } from '../Veil.tsx';
import { Part } from './Part.tsx';

export function DraftRecovery() {
  const on = useStore(localDrafts.state, (s) => !!s.session);
  return <Part title="Draft recovery" now={on ? 'On' : 'Off'}>{() => <Options on={on} />}</Part>;
}

/** Starting a bullet does not recover a Quick add draft. Show the way back without revealing its words. */
export function DraftReminder() {
  const session = useStore(localDrafts.state, (s) => s.session);
  const open = useStore(ui, (s) => !!s.capture);
  const [available, setAvailable] = useState('');
  useEffect(() => {
    if (!session || open) return;
    let live = true;
    const key = captureKey();
    const check = async () => {
      const here = [...localDrafts.here.values()].some((item) => item.session === session && item.draft.key === key);
      const found = here || (await localDrafts.available(key)).length > 0;
      if (live) setAvailable(found ? session : '');
    };
    const refresh = () => void check().catch(() => { if (live) setAvailable(''); });
    refresh();
    addEventListener('focus', refresh);
    return () => { live = false; removeEventListener('focus', refresh); };
  }, [session, open]);
  return session && available === session ? <button className="jot" onClick={() => openCapture()}>Open draft in Quick add</button> : null;
}

function Options({ on }: { on: boolean }) {
  const action = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [items, setItems] = useState<Draft[]>([]);
  useEffect(() => {
    if (!on) {
      setSure(false);
      setItems([]);
      return;
    }
    let live = true;
    const refresh = () => void localDrafts.available().then((items) => { if (live) setItems(items); }, fail);
    refresh();
    addEventListener('focus', refresh);
    return () => {
      live = false;
      removeEventListener('focus', refresh);
    };
  }, [on, sure]);
  const toggle = async () => {
    if (on) action.current?.focus();
    setBusy(true);
    try {
      await localDrafts.enable(!on);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p id="draft-storage">Keep unfinished text from Quick add and Three for tomorrow on this device. Reopen the same box to continue.
        Drafts stay on this device and are left out of backups. Choose attachments again after a restart.</p>
      <p id="draft-privacy">Anyone using this app here can read these drafts. Signing out or turning this off removes the saved drafts.</p>
      {on && items.length > 0 && <details>
        <summary>Read saved drafts ({items.length})</summary>
        {items.map((d) => <div key={d.id} className="draft-copy">
          <small>{d.key.startsWith('tomorrow:') ? 'Three for tomorrow' : 'Quick add'} · {describeMoment(d.at, false)}</small>
          <p>{d.text}</p>
        </div>)}
      </details>}
      {on && sure && <p role="alert" id="draft-delete">Delete all saved drafts on this device? Open tabs still remember their own text until they close.</p>}
      <div className="buttons">
        {/* A second press of Enter cancels. Deleting takes a separate move. */}
        <button ref={action} aria-disabled={busy} aria-describedby={on ? undefined : 'draft-storage draft-privacy'}
          onClick={() => !busy && (on ? setSure(!sure) : void toggle())}>
          {!on ? 'Keep drafts on this device' : sure ? 'Cancel' : 'Turn off draft recovery'}
        </button>
        {on && sure && <button disabled={busy} aria-describedby="draft-delete" onClick={() => void toggle()}>Delete drafts and turn off</button>}
      </div>
    </>
  );
}

/** Wait for a pause in typing before announcing a date or a saved draft. */
export function useAfterTyping(text: string, words: string, quiet = false) {
  const [said, say] = useState('');
  useEffect(() => {
    if (quiet) return say('');
    const timer = setTimeout(() => say(words), 1000);
    return () => clearTimeout(timer);
  }, [text, words, quiet]);
  return said;
}

/** A dismissed capture comes back in this tab. A saved draft from a previous visit always needs an explicit choice. */
export function useWriting(key: string, initial: Writing, focus: () => void,
  { external = false, files = false, onDiscard }: { external?: boolean; files?: boolean; onDiscard?: () => void } = {}) {
  const session = useStore(localDrafts.state, (s) => s.session);
  // Pair the text with the setting at the time of writing. Opting in later must not save older words.
  const [{ draft: value, session: writing }, setValue] = useState(() => {
    const here = !external && [...localDrafts.here.values()].findLast(({ draft }) => draft.key === key);
    return here || { draft: { ...initial, key, id: newId(), owner: localDrafts.owner, attached: false, at: 0 }, session: '' };
  });
  const update = (patch: Partial<Writing>) => setValue(({ draft }) => ({
    draft: { ...draft, ...patch, at: Date.now() }, session,
  }));
  const [offer, setOffer] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [saved, setSaved] = useState<{ value: Draft; key: string }>();
  const active = !!session && !external;
  const hasText = !!value.text.trim();
  const committed = active && writing === session && value === saved?.value && key === saved.key;
  useDraftWarning((hasText && !committed) || files);

  // On resume, discard or Add, the field must already hold the new words when a reader hears it.
  const previous = useRef(value.id);
  useLayoutEffect(() => {
    if (previous.current !== value.id) focus();
    previous.current = value.id;
  }, [value.id]);

  const forget = (submitted = true) => {
    localDrafts.here.delete(value.id);
    setValue({ draft: { ...value, text: '', keep: [], attached: false, at: 0, id: newId() }, session });
    setProblem(false);
    if (active) void localDrafts.save(value.id, undefined, submitted).catch(() => toast('Couldn’t remove the saved draft.'));
  };

  useLayoutEffect(() => {
    if (external || !value.at) return;
    // The destination can also change in the picker without a keystroke.
    const item = { ...value, key, to: initial.to ?? value.to, attached: files || value.attached };
    localDrafts.here.delete(item.id);
    if (hasText) localDrafts.here.set(item.id, { draft: item, session: writing });
    if (!active || writing !== session) return;
    let live = true;
    void localDrafts.save(item.id, hasText ? item : undefined).then((ok) => {
      if (live && ok) { setSaved({ value, key }); setProblem(false); }
    }, () => { if (live) setProblem(true); });
    return () => { live = false; };
  }, [value, key, initial.to, files, external, active, session, writing]);

  useEffect(() => {
    setOffer(undefined);
    if (!active || value.text || files) return;
    let live = true;
    void localDrafts.available(key).then(([first]) => {
      if (live) setOffer(first);
    }, () => { if (live) setProblem(true); });
    return () => { live = false; };
  }, [key, session, active, !!value.text, files]);

  const latest = useRef(value);
  latest.current = value;
  const resume = async () => {
    if (!offer || busy) return;
    setBusy(true);
    try {
      const taken = await localDrafts.take(offer);
      setOffer(undefined);
      if (!taken) {
        focus();
        return toast('This draft is no longer available here.');
      }
      if (localDrafts.state.get().session !== session) return;
      localDrafts.here.set(taken.id, { draft: taken, session });
      if (latest.current.text) return;
      setValue({ draft: taken, session });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const discard = () => {
    onDiscard?.();
    forget(false);
  };
  const label = useId();
  const available = active && !problem && !value.text && !files && offer;
  const missing = active && !problem && value.attached && !files && hasText;
  const notice = available ? 'A saved draft is available.' : hasText && committed && !missing ? 'Draft saved here.' : '';
  const note = !active ? null : problem ? <p className="draft-recovery" role="alert">Couldn’t save this draft. Keep this tab open.</p>
    : available ? <div className="draft-recovery">
        <button type="button" aria-describedby={label} disabled={busy} onClick={() => void resume()}>Continue draft</button>
        <span id={label}>{describeMoment(available.at, false)}</span>
      </div>
    : hasText ? <div className="draft-recovery">
        <span id={label}>{missing ? 'Choose the files again.' : committed ? 'Draft saved on this device.' :
          writing === session ? 'Saving draft…' : 'Edit to save this draft on this device.'}
          {committed && !missing && key === captureKey() && ' Reopen Quick add here to continue.'}
          {committed && files && ' Choose the files again after reopening.'}</span>
        <button type="button" aria-describedby={label} onClick={discard}>Discard draft</button>
      </div> : null;

  return { value, update, forget, note, notice, description: missing ? label : undefined };
}
