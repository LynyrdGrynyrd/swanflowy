import { nodeLink, startYear, VALUES, yearToEnd } from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { Veil } from './overlays.tsx';

const close = () => ui.set({ newYear: null });

function begin(page: string, year: number, withCopy: boolean) {
  run(startYear(outline, page, withCopy));
  close();
  go(nodeLink(page));
  toast(`${year + 1} begins. ${year} is folded below.`, { label: 'Undo', run: undo });
}

/** Goals are mostly new ones; values change a little. So the one that is more likely comes first. */
export function Beginnings({ page, year, children }: { page: string; year: number; children?: React.ReactNode }) {
  const ways = [
    <button key="empty" onClick={() => begin(page, year, false)}>Begin empty</button>,
    <button key="copy" onClick={() => begin(page, year, true)}>Begin with a copy</button>,
  ];
  return (
    <>
      <p>What is there now goes under {year}, folded. You begin again with only the headings, or with a copy to change.</p>
      <div className="buttons">{page === VALUES ? ways.reverse() : ways}{children}</div>
    </>
  );
}

/** From the menu of the goals and the values, at any time of the year. */
export function NewYear() {
  const page = useStore(ui, (s) => s.newYear);
  const year = page && yearToEnd(outline, page);
  return page && year && (
    <Veil close={close}>
      <div className="dialog new-year" role="dialog" aria-label="Start a new year" tabIndex={-1} ref={(el) => el?.focus()}>
        <h2>{nameOf(page)} for {year + 1}</h2>
        <Beginnings page={page} year={year} />
      </div>
    </Veil>
  );
}
