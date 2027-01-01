import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { addTo, fromText, hiddenFrom, INBOX, JOURNAL, mirror, moveTo, nodeLink, openList, Outline, PRIVATE, remove, ROOT } from '@swanflowy/core';
import { without } from '../src/private.ts';

/** What stays as it is in the outline that agents see, and why that shows them nothing. */
const HARMLESS = {
  'says something only about ids that one has already': ['contentId', 'isDeleted', 'isInside', 'isPurged', 'compare'],
  'finds its bullets with what is covered': ['walk', 'linkedFrom'],
  'is not about any bullet': ['tab', 'epoch', 'cursor', 'version', 'treeVersion', 'searchVersion', 'incomingSearchVersion', 'pendingCount', 'hasUnsent', 'refusedCount', 'confirmedSoFar', 'pendingTabs'],
  'changes something, and only the desk does that, with the whole outline': [
    'run', 'preview', 'oneUndo', 'cancelUndo', 'undo', 'redo', 'load', 'receive', 'retryRefused', 'importPending', 'noteConfirmedElsewhere', 'adopt', 'closePending',
  ],
  'is for the app, which shows all of it': ['subscribe', 'subscribeNode', 'onChange', 'focusProbe'],
};

const covered = Object.keys(without(new Outline(), []));

it('decides about everything that an outline can do whether it could show agents what is private', () => {
  // Only TypeScript knows what is private to the class, and so what a tool can't call anyway.
  const source = readFileSync(new URL('../../core/src/outline.ts', import.meta.url), 'utf8');
  const own = new Set(['constructor', ...[...source.matchAll(/^ {2}private (?:readonly |get |\*)?(\w+)/gm)].map((m) => m[1]!)]);
  const all = [...Object.getOwnPropertyNames(Outline.prototype), ...Object.getOwnPropertyNames(new Outline())].filter((name) => !own.has(name));
  // Something new is missing here: cover it in `without`, or say above why it is harmless.
  expect([...covered, ...Object.values(HARMLESS).flat()].sort()).toEqual(all.sort());
});

it('shows nothing of a hidden page, whatever is asked', () => {
  const o = new Outline();
  const add = (parent: string, text: string) => {
    const { drafts, ids } = addTo(o, parent, fromText(text));
    o.run(drafts);
    return ids[0]!;
  };
  const open = add(ROOT, 'open #tag @2026-12-25\n  below');
  add(INBOX, 'something to do');
  // A day is private wherever it is.
  o.run([...openList(o, '2026-12-24'), ...moveTo(o, ['2026-12-24'], add(ROOT, 'shelf'), null)]);
  for (const page of [PRIVATE, JOURNAL, '2026-12-24']) {
    const secret = add(page, `secret #tag @2026-12-25 [open](${nodeLink(open)})\n  secret detail`);
    o.run(mirror(o, secret, open, null).drafts);
    o.run(mirror(o, open, page, null).drafts);
    o.run(remove(o, [add(page, 'secret in the trash'), add(secret, 'secret in the trash, further down')]));
  }
  const ids = o.all().map((n) => n.id);
  const seen = without(o, hiddenFrom({ journal: false }));
  const hidden = ids.filter((id) => !seen.get(id));
  expect(hidden.length).toBeGreaterThan(10);

  for (const name of [...covered, ...HARMLESS['finds its bullets with what is covered']] as (keyof Outline)[]) {
    const ask = (id: string) => {
      const it = seen[name] as unknown;
      const answer = (typeof it === 'function' ? it.call(seen, id) : it) as Iterable<unknown> | undefined;
      return JSON.stringify(typeof answer === 'object' && 'next' in answer ? [...answer] : answer) ?? '';
    };
    if (['snapshot', 'nextRequest', 'rememberOriginals', 'hasPending', 'pendingReminders', 'runImport', 'finishRename', 'isPreview', 'purgedAt'].includes(name)) expect(() => ask(open)).toThrow(/whole outline/);
    else for (const id of [ROOT, ...ids]) for (const word of ['secret', ...hidden]) expect(ask(id), `${name} of ${id}`).not.toContain(word);
  }
  expect(seen.size).toBe(ids.length - hidden.length);
  expect(seen.all().map((n) => n.text)).toContain('below');
  expect(seen.ancestors(seen.children(open)[0]!).map((n) => n.id)).toEqual([open]);
});
