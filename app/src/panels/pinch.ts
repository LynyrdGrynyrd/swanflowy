const MOST = 8;

/** Two fingers make the picture in this box larger, and one moves it then. The app on Android has no zoom of its own. */
export function pinch(box: HTMLElement | null) {
  const fingers = new Map<number, PointerEvent>();
  let [size, x, y] = [1, 0, 0];
  /** What the fingers are around, seen from the middle of the box, and how far they are apart. */
  const hold = () => {
    const at = box!.getBoundingClientRect();
    const [a, b = a] = [...fingers.values()];
    return {
      x: (a!.clientX + b!.clientX - at.left - at.right) / 2, y: (a!.clientY + b!.clientY - at.top - at.bottom) / 2,
      apart: Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY) || 1,
    };
  };
  box?.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && fingers.size < 2) fingers.set(e.pointerId, e); });
  for (const type of ['pointerup', 'pointercancel'] as const) box?.addEventListener(type, (e) => fingers.delete(e.pointerId));
  box?.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const before = hold();
    fingers.set(e.pointerId, e);
    const after = hold();
    const larger = Math.min(MOST, Math.max(1, (size * after.apart) / before.apart)) / size;
    size *= larger;
    // What is between the fingers stays there, but the picture cannot get lost.
    const within = (v: number, length: number) => Math.max(-length, Math.min(length, v));
    x = within(after.x - (before.x - x) * larger, ((size - 1) * box.clientWidth) / 2);
    y = within(after.y - (before.y - y) * larger, ((size - 1) * box.clientHeight) / 2);
    box.querySelector('img')?.style.setProperty('transform', `translate(${x}px, ${y}px) scale(${size})`);
  });
}
