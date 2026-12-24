/** So far a finger has to go for something to happen. */
const FAR = 90;

/** For something in a list: moving it to the right with a finger does one thing, to the left another. */
export function swipe(e: React.PointerEvent<HTMLElement>, right: () => void, left: () => void) {
  if (e.pointerType !== 'touch' || !e.isPrimary) return;
  const el = e.currentTarget;
  const from = e.clientX;
  const off = new AbortController();
  let dx = 0;
  const end = () => {
    off.abort();
    delete el.dataset.swipe;
    el.style.removeProperty('--dx');
  };
  const on = (type: 'pointermove' | 'pointerup' | 'pointercancel', fn: (e: PointerEvent) => void) => el.addEventListener(type, fn, { signal: off.signal });
  on('pointermove', (move) => {
    dx = move.clientX - from;
    if (!el.dataset.swipe && Math.abs(dx) < 12) return;
    if (!el.dataset.swipe) el.setPointerCapture(move.pointerId);
    el.dataset.swipe = `${dx > 0 ? 'right' : 'left'}${Math.abs(dx) > FAR ? ' far' : ''}`;
    el.style.setProperty('--dx', `${dx}px`);
  });
  on('pointerup', () => {
    end();
    if (Math.abs(dx) > FAR) (dx > 0 ? right : left)();
  });
  // Otherwise the browser goes on moving for a second after a quick swipe, and a tap on Undo would only stop that.
  el.addEventListener('touchmove', (move) => { if (el.dataset.swipe) move.preventDefault(); }, { signal: off.signal, passive: false });
  // The browser takes over when the finger goes up or down: that scrolls.
  on('pointercancel', end);
}
