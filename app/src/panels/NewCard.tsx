import { useState } from 'react';
import { addCard, formatDate, spendUntil } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline } from '../data/engine.ts';
import { nameOf } from '../outline/names.ts';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';

const close = () => ui.set({ newCard: null });

/** A few dates of a new card or account, which become its to-dos. For one that was opened today, the name is enough. */
export function NewCardBox() {
  const page = useStore(ui, (s) => s.newCard);
  return page && <Box page={page} />;
}

function Box({ page }: { page: string }) {
  const today = formatDate(new Date());
  const [opened, setOpened] = useState(today);
  // It follows the day before it, until it is changed.
  const [chosen, choose] = useState<string | null>(null);
  const [amount, setAmount] = useState('');

  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const { drafts, column, card } = addCard(outline, page, {
      name: String(data.get('name')).trim(), opened, spendBy: String(data.get('spendBy')), amount: Number(amount.replace(/[$,\s]/g, '')) || null, hasFee: data.get('fee') !== null,
    });
    run(drafts);
    close();
    toast(`Added to ${nameOf(column)}`, { label: 'Open', run: () => openBullet(card) }, 4000);
    // On a phone, that column is half beside the screen.
    requestAnimationFrame(() => document.querySelector(`.card[data-key$="${card}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' }));
  };

  return (
    <Veil close={close} form>
      <div className="dialog check-in" role="dialog" aria-label="New card or account">
        <form className="stack" onSubmit={save}>
          <label>Name<input name="name" required pattern=".*\S.*" title="A name, such as Blue card" maxLength={60} autoFocus autoComplete="off" autoCapitalize="words" placeholder="Blue card" /></label>
          <div className="pair">
            <label>Opened on<input type="date" required min="1980-01-01" max={today} value={opened} onChange={(e) => setOpened(e.target.value)} /></label>
            <label className="tick"><input name="fee" type="checkbox" defaultChecked />Yearly fee</label>
          </div>
          <div className="pair">
            <label>Spend by<input name="spendBy" type="date" required={!!amount.trim()} min={opened} value={chosen ?? spendUntil(opened)} onChange={(e) => choose(e.target.value)} /></label>
            <label>Amount<input inputMode="numeric" pattern="\s*[$]? ?([0-9]{1,3}(,[0-9]{3})+|[0-9]{1,7})\s*" title="Whole dollars, such as 4,000" autoComplete="off" placeholder="$4,000" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          </div>
          <div className="actions">
            <button type="button" onClick={close}>Cancel</button>
            <button className="primary">Add</button>
          </div>
        </form>
      </div>
    </Veil>
  );
}
