import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { describeMoment, newId } from '@swanflowy/core';
import type { Draft, Writing } from '../data/drafts.ts';
import { localDrafts } from '../data/engine.ts';
import { useStore } from '../store.ts';
import { captureKey, fail, openCapture, toast, ui, type CaptureRequest } from '../ui.ts';
import { useDraftWarning } from '../Veil.tsx';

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
      const here = [...localDrafts.here.values()].some((item) => item.session === session && (item.origin === key || item.draft.key === key));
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
export function useWriting(origin: string, initial: Writing, focus: () => void,
  { external = false, files = false, moved, onDiscard }: { external?: boolean; files?: boolean; moved?: CaptureRequest; onDiscard?: () => void } = {}) {
  const session = useStore(localDrafts.state, (s) => s.session);
  // Pair the text with the setting at the time of writing. Opting in later must not save older words.
  const [{ draft: value, session: writing }, setValue] = useState(() => {
    const drafts = external ? [] : [...localDrafts.here.values()];
    const here = drafts.findLast((item) => item.origin === origin) ?? drafts.findLast((item) => item.draft.key === origin);
    return here || { draft: { ...initial, key: origin, id: newId(), owner: localDrafts.owner, attached: false, at: 0 }, session: '' };
  });
  // Remember where the box opened only in this tab. On disk the draft belongs to its chosen place.
  const key = moved ? captureKey(moved) : value.key;
  const to = moved?.to ?? value.to;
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
    const item = { ...value, key, to, attached: files || value.attached };
    const from = localDrafts.here.get(item.id)?.origin ?? origin;
    localDrafts.here.delete(item.id);
    if (hasText) localDrafts.here.set(item.id, { draft: item, session: writing, origin: from });
    if (!active || writing !== session) return;
    let live = true;
    void localDrafts.save(item.id, hasText ? item : undefined).then((ok) => {
      if (live && ok) { setSaved({ value, key }); setProblem(false); }
    }, () => { if (live) setProblem(true); });
    return () => { live = false; };
  }, [value, key, to, origin, files, external, active, session, writing]);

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
      localDrafts.here.set(taken.id, { draft: taken, session, origin });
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

  return { value, to, update, forget, note, notice, description: missing ? label : undefined };
}
