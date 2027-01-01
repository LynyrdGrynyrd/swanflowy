import { useLayoutEffect, type RefObject } from 'react';

/** The keyboard has to open with the box, even while the list is loading. */
export function useSuggestions(field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, id?: string) {
  useLayoutEffect(() => {
    const el = field.current!;
    const off = new AbortController();
    const { signal } = off;
    let composing = false;
    el.addEventListener('compositionstart', () => { composing = true; }, { signal });
    el.addEventListener('compositionend', () => { composing = false; }, { signal });
    const load = () => {
      const first = el.value;
      void import('./boxSuggestions.ts').then(({ attach }) => {
        if (!signal.aborted) attach(el, id, signal, () => composing, first !== el.value);
      }, () => {});
    };
    // Search is on every page. Leave this out of the first load.
    if (el.type === 'search') el.addEventListener('focus', load, { once: true, signal });
    else load();
    return () => off.abort();
  }, [id]);
}
