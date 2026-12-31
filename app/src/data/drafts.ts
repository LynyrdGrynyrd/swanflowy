import { newId, type Capture } from '@swanflowy/core';
import { createStore } from '../store.ts';
import type { Disk } from './disk.ts';

export interface Writing {
  text: string;
  as: Capture;
  today: boolean;
  to?: string;
  keep: string[];
}

export interface Draft extends Writing {
  id: string;
  key: string;
  owner: string;
  at: number;
  attached: boolean;
}

interface Book {
  session: string;
  items: Draft[];
}

/** Only in this tab. Keep numbers as typed, even halfway through a decimal. */
interface Forms {
  notebook?: string;
  moments?: string;
  fillUp?: { car: string; name: string; odometer: string; gallons: string; cost: string; day: string; full: boolean };
}

/** Text stays in this device's metadata. Neither sync nor a copy of the outline reads it. */
export class Drafts {
  forms: Forms = {};
  readonly state = createStore({ session: '' });
  readonly here = new Map<string, { draft: Draft; session: string; origin: string }>();
  private channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('swanflowy.drafts') : null;

  private readonly disk: Disk;
  readonly owner: string;

  constructor(disk: Disk, owner: string) {
    this.disk = disk;
    this.owner = owner;
    // A tab that takes over syncing a closed tab's edits does not take over its drafts.
    void navigator.locks?.request('draft:' + owner, () => new Promise(() => {})).catch(() => {});
    if (this.channel) this.channel.onmessage = () => void this.load().catch(() => this.state.set({ session: '' }));
  }

  async load() {
    const book = await this.disk.getMeta<Book>('drafts');
    this.state.set({ session: book?.session ?? '' });
  }

  leave() {
    this.forms = {};
    this.here.clear();
    this.state.set({ session: '' });
  }

  async enable(on: boolean) {
    await this.disk.changeMeta<Book>('drafts', (book) => on ? book ?? { session: newId(), items: [] } : undefined);
    await this.load();
    this.channel?.postMessage('changed');
  }

  /** Only the tab that started this draft can replace it. A late write after sign-out or opt-out cannot recreate it. */
  async save(id: string, draft?: Draft, afterEdit = false) {
    const { session } = this.state.get();
    if (!session) return false;
    let saved = false;
    await this.disk.changeMeta<Book>('drafts', (book) => {
      if (book?.session !== session) return book;
      saved = true;
      const items = book.items.filter((d) => d.id !== id);
      if (draft) items.push(draft);
      return { session, items };
    }, afterEdit);
    if (!saved) await this.load();
    return saved;
  }

  async available(key?: string): Promise<Draft[]> {
    const book = await this.disk.getMeta<Book>('drafts');
    if (!book || book.session !== this.state.get().session) return [];
    if (key === undefined) return book.items.reverse();
    const locks = await navigator.locks?.query().catch(() => undefined);
    const busy = new Set(locks?.held?.map((l) => l.name));
    // Our own drafts are already available in memory, or waiting to be removed after Add.
    return book.items.filter((d) => key === d.key && d.owner !== this.owner && !busy.has('draft:' + d.owner)).reverse();
  }

  /** A simultaneous recovery in a second tab must not take the same draft. */
  async take(draft: Draft): Promise<Draft | undefined> {
    const { session } = this.state.get();
    let taken: Draft | undefined;
    await this.disk.changeMeta<Book>('drafts', (book) => {
      const current = book?.items.find((d) => d.id === draft.id);
      if (book?.session !== session || current?.at !== draft.at || current.key !== draft.key) return book;
      taken = { ...current, owner: this.owner, id: newId() };
      return { session, items: [...book.items.filter((d) => d.id !== draft.id), taken] };
    });
    return taken;
  }
}
