import { ALT, IN_OUT, MOD, MOVE } from '../keys.ts';
import { ui, usesTouch } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import './dialogs.css';

const KEYS: [string, [string, string][]][] = (() => {
  const [M, A] = [MOD, ALT].map((k) => k.replace('+', ''));
  return [
    ['Write', [['Enter', 'New bullet'], ['Shift Enter', 'Note'], ['Tab / Shift Tab', 'Indent / outdent, or cell to cell'], [`${MOVE} ↑ ↓`, 'Move bullet'],
      [`${M} J`, 'Quick add'], [`${M} Enter`, 'Complete'], [`${M} D`, 'Duplicate'], [`${M} Shift M`, 'Move to…'], [`${M} Shift Backspace`, 'Delete'], [`${M} Z / ${M} Shift Z`, 'Undo / redo']]],
    ['Look around', [[`${M} ↑ ↓`, 'Collapse / expand'], [IN_OUT, 'Open bullet / go up'], [`${M} K`, 'Go to a bullet or page'], [`${M} F`, 'Search'], [`${M} Shift F`, 'Find and replace on this page'], [`${A} Enter`, 'Open the link'], [`${M} click`, 'Open a link in a new tab'],
      ['Shift ↑ ↓', 'Select bullets'], [`${M} A`, 'Select words, bullet, page'], ['Esc Esc Tab', 'To its files, then out of the list'], [`${M} Shift O`, 'Show or hide completed']]],
    ['Format', [[`${M} B / I / E`, 'Bold / italic / code'], [`${M} Shift X / H`, 'Strike / highlight'], ['# @', 'Tag, person or date'],
      [`${M} K`, 'Link selected words'], ['[[', 'Link to a bullet or a new page'], ['((', 'Mirror a bullet'], ['/', 'All actions'], ['/time', 'Write the time']]],
    ['Lookups', [['[[recipe', 'Find a recipe'], ['Settings → Other services', 'Set up lookups']]],
    ['In Quick add', [['friday 3pm', 'Day and time'], ['every 2 weeks', 'Repeat'], ['deadline apr 15', 'Deadline'], ['p1  p2  p3', 'Priority']]],
    ['Search for', [['#tag  @person', 'Tags and people'], ['-word  "a phrase"', 'Exclusions and phrases'], ['yesterday  friday  dec 24', 'Days, also in Go to'], ['this OR that', 'Either'], ['is:done  is:todo  is:idea  is:starred  is:table', 'State'], ['priority:1  by:agent', 'Priority, author'],
      ['has:note  has:file  has:date', 'Contents'], ['date:today  date:week  date:overdue', 'Dates'], ['before:jan_5  after:fri', 'Date range'], ['changed:2d  created:1w', 'Recent work']]],
  ];
})();

export function Help() {
  const close = () => ui.set({ help: false });
  const search = usesTouch();
  return (
    <Veil close={close}>
      <div className="dialog help" role="dialog" aria-label={search ? 'Search help' : 'Keyboard and search help'}>
        {KEYS.filter(([name]) => !search || name === 'Search for').map(([name, keys]) => (
          <section key={name}>
            <h2>{name}</h2>
            <dl>{keys.map(([k, what]) => <div key={k}><dt>{what}</dt><dd>{name === 'Search for' || name === 'In Quick add' || name === 'Lookups' ? <code>{k}</code> : k.split(' ').map((part, i) => (part === '/' && k !== '/' ? ' / ' : <kbd key={i}>{part}</kbd>))}</dd></div>)}</dl>
          </section>
        ))}
        {search && <div className="actions"><button onClick={close}>Close</button></div>}
      </div>
    </Veil>
  );
}
