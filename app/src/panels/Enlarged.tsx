import { X } from 'lucide-react';
import type { FileRef } from '@swanflowy/core';
import { useFileUrl } from '../data/files.ts';
import { ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { pinch } from './pinch.ts';

/** A picture over the whole screen. Two fingers make it larger, and a tap anywhere closes it. */
export function Enlarged({ file }: { file: FileRef }) {
  const { url, error } = useFileUrl(file);
  const close = () => ui.set({ picture: null });
  return (
    <Veil close={close}>
      <figure className="enlarged" ref={pinch} role="dialog" aria-label={file.name} onClick={close}>
        {url ? <img src={url} alt={file.name} /> : <span>{error ?? 'Loading…'}</span>}
        <button aria-label="Close" autoFocus><X size={20} /></button>
      </figure>
    </Veil>
  );
}
