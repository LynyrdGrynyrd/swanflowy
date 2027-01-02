/** Where the focus goes when what had it goes away. Otherwise a keyboard would have to begin at the top of the page again. */

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select, textarea, summary, [tabindex="0"]';

/** What Tab goes through in a part of the page. */
export const stops = (part: ParentNode) => [...part.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && !el.closest('[inert]'));

const isGone = (el: HTMLElement) => !el.isConnected || el.matches(':disabled');

/** Nothing has the focus, or something in a menu that is closed by now. */
export const isLost = () => !document.activeElement || document.activeElement === document.body || document.activeElement.closest('[inert]') !== null;

/** Remembers a place. What it returns finds it again: that itself or, on a page like Today, what comes after it. */
export function placeOf(el: HTMLElement): () => HTMLElement | undefined {
  const page = el.closest<HTMLElement>('.page');
  const after = page ? stops(page).filter((e) => el.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) : [];
  return () => {
    if (!isGone(el)) return el;
    if (!page?.isConnected) return undefined;
    const last = stops(page).at(-1);
    // Behind the end of a list, the first button of its last one: its last may be the one that deletes.
    const next = after.find((e) => !isGone(e)) ?? stops(last?.closest('.entry') ?? page).at(last?.closest('.entry') ? 0 : -1);
    // In a list, the same button of the next one.
    return (el.className && next?.closest('.entry')?.querySelector<HTMLElement>(`button.${el.classList[0]}`)) || next;
  };
}

/** On a page like Today, the focus goes on to what comes next when a to-do is done, or a button has done its work. */
export function keepGoing() {
  const off = new AbortController();
  let last: HTMLElement | undefined;
  let place: ReturnType<typeof placeOf> | undefined;
  const changes = new MutationObserver(() => requestAnimationFrame(() => {
    if (last && isGone(last) && isLost()) place!()?.focus({ preventScroll: true });
  }));
  document.addEventListener('focusin', ({ target }) => {
    changes.disconnect();
    const page = target instanceof HTMLElement && target.closest('.page');
    last = page ? target : undefined;
    if (!page) return;
    place = placeOf(target);
    changes.observe(page, { childList: true, subtree: true });
  }, { signal: off.signal });
  return () => {
    changes.disconnect();
    off.abort();
  };
}
