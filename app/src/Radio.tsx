/** Tab stops on the checked choice. The arrows move both focus and selection within its group. */
function move(e: React.KeyboardEvent<HTMLButtonElement>) {
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const here = e.currentTarget;
  const choices = [...here.closest('[role=radiogroup]')!.querySelectorAll<HTMLButtonElement>('[role=radio]')];
  const next = choices.at((choices.indexOf(here) + step) % choices.length)!;
  next.focus();
  next.click();
}

export function Radio({ checked, onClick, children }: {
  checked: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  children: React.ReactNode;
}) {
  return <button type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} onKeyDown={move} onClick={onClick}>{children}</button>;
}
