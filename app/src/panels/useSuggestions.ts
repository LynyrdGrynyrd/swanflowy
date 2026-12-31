import { useLayoutEffect, type RefObject } from 'react';

/** The keyboard has to open with the box, even while the list is loading. */
export function useSuggestions(field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, id?: string) {
  useLayoutEffect(() => {
    const el = field.current!;
    const off = new AbortController();
    const { signal } = off;
    const first = el.value;
    let composing = false;
    el.addEventListener('compositionstart', () => { composing = true; }, { signal });
    el.addEventListener('compositionend', () => { composing = false; }, { signal });
    void import('./boxSuggestions.ts').then(({ attach }) => {
      if (!signal.aborted) attach(el, id, signal, () => composing, first !== el.value);
    }, () => {});
    return () => off.abort();
  }, [id]);
}
