import { makeAgain, offers } from './again.ts';
import { applyToRow, forRecovery, isLive, isOffer, newest, sameContent, waitsFor, writes } from './apply.ts';
import { isMadeAlike, isReplacement, isShared, lineId, newId } from './id.ts';
import { renameLinks } from './mentions.ts';
import { isMoments, momentDay } from './moments.ts';
import { compareSiblings, isOrder, tiedOrder } from './order.ts';
import { nodeLink, remindersAround, remindersIn, type Reminder } from './text.ts';
import { ROOT, type Draft, type FileRef, type Node, type Op, type ScalarField, type SyncRequest, type SyncResponse } from './types.ts';

/** An edit the server has not confirmed yet. */
export interface Pending {
  /** Position in the queue; stable even when the op is amended by later typing. */
  n: number;
  op: Op;
  /** Which browser tab made it. */
  tab: string;
}

/** What has to be written to disk after a change. */
export interface Change {
  putOps: Pending[];
  /** An import that was written before it was shown. */
  saved?: 'alone' | 'shared';
  delOps: string[];
  putRows: Node[];
  clearRows: boolean;
  /** Cursor the rows were fetched from; undefined when only ops changed. */
  synced?: { from: number; cursor: number; epoch: string };
}

export interface Snapshot {
  rows: Node[];
  pending: Pending[];
  cursor: number;
  epoch: string | null;
}

interface UndoEntry {
  /** Where a sort left each bullet. Never sent to another device. */
  positions?: Map<string, Pick<Node, 'parent' | 'order'>>;
  group?: symbol;
  generated?: Map<string, Node>;
  drafts: Draft[];
  focus: unknown;
  typing?: { id: string; field: string; since: number; last: number };
}

const NO_CHILDREN: readonly string[] = [];
const stillTyping = (writing: NonNullable<UndoEntry['typing']>, now: number) => now - writing.last < 1000 && now - writing.since < 6000;
/** Characters in one request. The server takes 32 MB, and a character can be several bytes. */
const MAX_BATCH = 4_000_000;
const TREE_FIELDS = ['parent', 'order', 'deleted', 'collapsed', 'view', 'mirrorOf', 'done'] as const;

/** Whether something in a bullet leads to another one. */
export function linksTo(node: Node, id: string): boolean {
  const to = `](${nodeLink(id)})`;
  return node.text.includes(to) || node.note.includes(to);
}

/**
 * The device's copy of the outline.
 *
 *   base    = rows exactly as the server last confirmed them
 *   pending = edits made here that the server has not confirmed
 *   view    = base with pending applied on top: what is on screen
 *
 * Because the server decides the final order of edits and every device rebuilds
 * its view from the server's rows, all devices end up identical.
 */
export class Outline {
  readonly tab: string;
  epoch: string | null = null;
  cursor = 0;
  /** Bumped when anything that affects which bullets are shown, or where, changes. */
  treeVersion = 0;
  /** Content, filters and placement, without the server confirming what is already on screen. */
  searchVersion = 0;
  /** The last of those changes that came from another tab or device. */
  incomingSearchVersion = 0;
  /** Bumped on every change. */
  version = 0;
  onChange: (change: Change) => void = () => {};
  /** Lets the UI remember where the caret was, so undo can put it back. */
  focusProbe: () => unknown = () => null;

  private base = new Map<string, Node>();
  private view = new Map<string, Node>();
  private pending = new Map<string, Pending>();
  private pendingById = new Map<string, Set<string>>();
  private inFlight = new Set<string>();
  /** Confirmed, but the resulting rows are still on their way. */
  private acked = new Set<string>();
  /** Edits this server cannot store. They stay here until it can, or until they are changed. */
  private refused = new Set<string>();
  /** Ops of other tabs that those tabs report as confirmed; dropped after our next pull. */
  private confirmedElsewhere = new Set<string>();
  /** The bullets that the sync that is going on has changed, as the server had them before. */
  private was = new Map<string, Node | undefined>();
  /** A restart must replay all pages needed to recover work after a purge. */
  private checkpoint?: { cursor: number; rows: Map<string, Node> };
  /** Those among them in which another device wrote something, while they were deleted for good here. */
  private unseen = new Set<string>();
  private kids = new Map<string, string[]>();
  private mirrors = new Map<string, Set<string>>();
  private deletedIds = new Set<string>();
  /** Bullets that are starred or have an @ in them. */
  private marked = new Set<string>();
  /** Bullets that have a # in them. */
  private tagged = new Set<string>();
  /** Lists and days that are shown, but not made yet. */
  private previews = new Map<string, Draft & { t: 'create' }>();
  private undoStack: UndoEntry[] = [];
  private renaming?: UndoEntry;
  private redoStack: UndoEntry[] = [];
  private group?: symbol;
  private lastTs = 0;
  private lastN = 0;
  private lastEntry: Pending | null = null;
  private nodeListeners = new Map<string, Set<() => void>>();
  private listeners = new Set<() => void>();
  private now: () => number;
  private closesAfter: number;
  private lastEdit = 0;

  /**
   * `closesAfter`: when nothing was edited here for so many milliseconds, another tab may have taken over what waits, and the
   * word of that got lost. What comes next is an edit of its own then.
   */
  constructor(options: { tab?: string; now?: () => number; closesAfter?: number } = {}) {
    this.tab = options.tab ?? newId(8);
    this.now = options.now ?? Date.now;
    this.closesAfter = options.closesAfter ?? Infinity;
  }

  // ---- reading ----------------------------------------------------------

  get(id: string): Node | undefined {
    return this.view.get(id);
  }

  /** The node whose text and children are shown for `id`: itself, or a mirror's original. */
  content(id: string): Node | undefined {
    const node = this.view.get(id);
    return node?.mirrorOf ? this.view.get(node.mirrorOf) : node;
  }

  contentId(id: string): string {
    return this.view.get(id)?.mirrorOf ?? id;
  }

  /** Direct children in order, without deleted ones. */
  children(id: string): readonly string[] {
    return this.kids.get(id) ?? NO_CHILDREN;
  }

  mirrorsOf(id: string): string[] {
    return [...(this.mirrors.get(id) ?? [])].filter((m) => !this.isDeleted(m));
  }

  /** Whether the node or anything above it is in the trash. */
  isDeleted(id: string): boolean {
    return this.inTrash(id, this.view);
  }

  private inTrash(id: string, rows: ReadonlyMap<string, Node>): boolean {
    let steps = 0;
    for (let p = id; p !== ROOT; ) {
      const node = rows.get(p);
      // Halfway through a sync, moved bullets can be inside each other for a moment: out of reach, like deleted ones.
      if (!isLive(node) || node.deleted !== null || ++steps > rows.size) return true;
      p = node.parent;
    }
    return false;
  }

  /** Ancestors from the top of the outline down to, but not including, the node. */
  ancestors(id: string): Node[] {
    const out: Node[] = [];
    for (let p = this.view.get(id)?.parent; p !== undefined && p !== ROOT; ) {
      const node = this.view.get(p);
      if (!node) break;
      out.unshift(node);
      p = node.parent;
    }
    return out;
  }

  isInside(id: string, ancestor: string): boolean {
    if (ancestor === ROOT) return true;
    for (let p: string | undefined = id; p !== undefined && p !== ROOT; p = this.view.get(p)?.parent) {
      if (p === ancestor) return true;
    }
    return false;
  }

  /** Every node under `from` that is not deleted, parents before children. */
  *walk(from: string = ROOT): Generator<Node> {
    const stack = [...this.children(from)].reverse();
    while (stack.length) {
      const id = stack.pop()!;
      const node = this.view.get(id);
      if (!node) continue;
      yield node;
      const kids = this.children(id);
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
  }

  /**
   * What `walk` finds that is starred, or can have a date (or a mention), in no particular order. Few bullets do, so
   * this is quick enough for every key press.
   */
  *walkMarked(): Generator<Node> {
    for (const id of this.marked) if (!this.isDeleted(id)) yield this.view.get(id)!;
  }

  /** The same for what can have a #tag, or a link to another bullet. */
  *walkTagged(): Generator<Node> {
    for (const id of this.tagged) if (!this.isDeleted(id)) yield this.view.get(id)!;
  }

  /** Every bullet with a link to this one, in the order of the outline. */
  linkedFrom(id: string): Node[] {
    const rows: Node[] = [];
    // While typing, walk up to the root only for actual links. Most #tags have nothing to do with this bullet.
    for (const key of this.tagged) {
      const row = this.get(key); // A filtered outline may hide the row or its original.
      if (row && key !== id && linksTo(row, id) && !this.isDeleted(key)) rows.push(row);
    }
    return rows.sort((a, b) => this.compare(a.id, b.id));
  }

  /** Negative when `a` comes before `b` in the outline. */
  compare(a: string, b: string): number {
    const [x, y] = [a, b].map((id) => [...this.ancestors(id), this.view.get(id)!]) as [Node[], Node[]];
    let i = 0;
    while (x[i] && x[i] === y[i]) i++;
    return x[i] && y[i] ? compareSiblings(x[i]!, y[i]!) : x.length - y.length;
  }

  /** Deleted bullets, most recent first. Empty leftovers are not worth listing. */
  trash(includeEmpty = false): Node[] {
    return [...this.deletedIds]
      .map((id) => this.view.get(id)!)
      .filter((n) => includeEmpty || n.text || n.note || n.files.length || n.mirrorOf || this.children(n.id).length)
      .sort((a, b) => (b.deleted ?? 0) - (a.deleted ?? 0) || (a.id < b.id ? -1 : 1));
  }

  /** Bullets inside `id` that were deleted on their own, not counting ones inside another of those. */
  deletedInside(id: string): string[] {
    const inside = [...this.deletedIds].filter((d) => d !== id && this.isInside(d, id));
    return inside.filter((d) => !inside.some((other) => other !== d && this.isInside(d, other)));
  }

  /** Same count as all(). Opening Notes on a fresh device must still show the sign-in screen. */
  get size(): number {
    let count = this.view.size;
    for (const id of this.previews.keys()) if (this.isPreview(id)) count--;
    return count;
  }

  /** Every bullet, also the ones in the trash. */
  all(): Node[] {
    return [...this.view.values()].filter((n) => !this.isPreview(n.id));
  }

  /** Whether a bullet with this id was deleted for good. A new one can't have it, except for the lists and days with fixed ids. */
  isPurged(id: string): boolean {
    return this.purgedAt(id) !== undefined;
  }

  purgedAt(id: string): number | undefined {
    const row = this.latest(id);
    return row?.purged ? row.updated : undefined;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  /** Times the closed phone must keep or suppress until sync. A changed title alone leaves the alarm unchanged. */
  pendingReminders(now = new Date()): Pick<Reminder, 'id' | 'at'>[] {
    if (!this.pendingCount) return [];
    const alarms = (node: Node | undefined, rows: ReadonlyMap<string, Node>) =>
      node && !node.mirrorOf && node.done === null && !this.inTrash(node.id, rows) ? remindersIn(node) : [];
    const added: Reminder[] = [], removed: Reminder[] = [];
    // A whole list may have gone into Trash. Also check edits that removed the last @ from a bullet.
    const ids = new Set(this.marked);
    for (const id of this.pendingById.keys()) ids.add(id);
    const deleted = new Set<string>();
    for (const { op } of this.pending.values()) {
      if (op.t === 'set' && op.f === 'deleted' && op.v !== null) deleted.add(op.id);
    }
    for (const id of ids) {
      const edits = this.pendingById.get(id);
      // A lost reply can also leave the deletion and restoration of a parent both in the queue.
      const restored = deleted.size > 0 && !this.isDeleted(id) && this.ancestors(id).some((n) => deleted.has(n.id));
      if (!edits && !restored && this.inTrash(id, this.base) === this.inTrash(id, this.view)) continue;
      let row = this.base.get(id);
      let before = alarms(row, this.base);
      const changes = new Map<string, Reminder>();
      const compare = (after: Reminder[]) => {
        const times = new Set(after.map((r) => r.at));
        for (const r of before) if (!times.delete(r.at)) changes.set(r.at, r);
        for (const r of after) if (times.has(r.at)) changes.set(r.at, r);
        before = after;
      };
      // The server may already have an earlier edit whose reply never reached the phone.
      if (edits && edits.size > 1) {
        for (const key of [...edits].slice(0, -1)) {
          row = applyToRow(row, this.pending.get(key)!.op);
          compare(alarms(row, this.view));
        }
      }
      const after = alarms(this.view.get(id), this.view);
      if (restored) compare([]);
      compare(after);
      const current = new Set(after.map((r) => r.at));
      for (const r of changes.values()) (current.has(r.at) ? added : removed).push(r);
    }
    // Moving a time can change both lists. Apply the phone's limits separately, after comparing them.
    return [...remindersAround(removed, now), ...remindersAround(added, now)].map(({ id, at }) => ({ id, at }));
  }

  hasPending(opId: string): boolean {
    return this.pending.has(opId);
  }

  /** Whether this tab still has edits to send. */
  get hasUnsent(): boolean {
    const held = this.heldBack();
    for (const [id, entry] of this.pending) if (entry.tab === this.tab && !held.has(id)) return true;
    return false;
  }

  /** Edits the server did not accept, with those that build on them. */
  get refusedCount(): number {
    return this.heldBack().size;
  }

  /** Those edits, and with `isUnmade` also those that build on a bullet that only another tab has so far. */
  private heldBack(isUnmade?: (entry: Pending) => boolean): Set<string> {
    const held = new Set<string>();
    if (!this.refused.size && !isUnmade) return held;
    const missing = new Set<string>();
    for (const [id, entry] of this.pending) if (waitsFor(entry.op, missing, this.refused.has(id) || isUnmade?.(entry))) held.add(id);
    return held;
  }

  /** Offer them once more: the server may have been updated. */
  retryRefused(): void {
    this.refused.clear();
  }

  private savedRows(): Node[] {
    const rows = [...this.base.values()];
    return this.checkpoint ? rows.map((row) => this.checkpoint!.rows.get(row.id) ?? row) : rows;
  }

  /** All there is to store. */
  snapshot(): Snapshot {
    const pending = [...this.pending.values()].filter((e) => e.tab === this.tab);
    return { rows: this.savedRows(), pending, cursor: this.checkpoint?.cursor ?? this.cursor, epoch: this.epoch };
  }

  // ---- change notification ----------------------------------------------

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  subscribeNode(id: string, fn: () => void): () => void {
    let set = this.nodeListeners.get(id);
    if (!set) this.nodeListeners.set(id, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) this.nodeListeners.delete(id);
    };
  }

  private notify(ids: Iterable<string>) {
    this.version++;
    for (const id of ids) for (const fn of [...(this.nodeListeners.get(id) ?? [])]) fn();
    for (const fn of [...this.listeners]) fn();
  }

  // ---- editing ----------------------------------------------------------

  /**
   * Apply edits. They show at once, are queued for the server, and form a
   * single undo step. `typing` joins consecutive keystrokes into one step.
   * `focus` is where the caret was, if that is not where it is now.
   * `guardMoves` skips bullets moved or deleted since a sort when replaying its history.
   * Returns the edits that would undo them.
   */
  run(drafts: Draft[], options: { undo?: boolean; typing?: boolean; focus?: unknown; guardMoves?: boolean } = {}): Draft[] {
    if (!drafts.length) return [];
    const first = drafts[0]!;
    const writing = this.renaming?.typing;
    const title = !this.group && drafts.length === 1 && first.t === 'text' && first.f === 'text';
    if (writing && (!options.typing || !title || first.id !== writing.id || !stillTyping(writing, this.now()))) this.finishRename();
    // Like Undo, bringing a row back from Trash can rejoin a former tie.
    const undeletes = (d: Draft) => d.t === 'set' && d.f === 'deleted' && d.v === null;
    const inverse = this.perform(drafts.some(undeletes) ? drafts.flatMap((d) => undeletes(d) ? this.returning(d) : d) : drafts);
    if (options.undo !== false && inverse.length) {
      this.remember(drafts, inverse, options.typing, options.focus, options.guardMoves);
      if (title && this.tagged.size) {
        this.renaming = this.undoStack.at(-1);
        if (!options.typing) this.finishRename();
      }
    }
    return inverse;
  }

  /** Follow a finished title edit once, not its intermediate spellings. The same Undo takes both back. */
  finishRename() {
    const entry = this.renaming;
    if (!entry) return;
    this.renaming = undefined;
    const text = entry.drafts[0];
    if (entry !== this.undoStack.at(-1) || text?.t !== 'text' || this.get(text.id)?.text !== text.base) return;
    const edits = renameLinks(this, text.id, text.v, text.base);
    if (!edits.length) return;
    entry.typing = undefined;
    entry.drafts = entry.drafts.concat(this.perform(edits));
  }

  /**
   * Save a new tree, ZIP restore or capture before it becomes visible to undo, other tabs or sync.
   * A ZIP can also repair files alone. Returns whether there is anything to undo.
   */
  async runImport(drafts: Draft[], save: (entries: Iterable<Pending>) => Promise<'alone' | 'shared'>, source: 'import' | 'capture' = 'import'): Promise<boolean> {
    this.finishRename();
    // A capture in an empty Inbox or a new day also needs the lists that so far only exist on screen.
    const parents = new Map<string, Draft>();
    const include = (id: string) => {
      if (parents.has(id) || !this.isPreview(id)) return;
      const list = this.previews.get(id)!;
      include(list.node.parent);
      parents.set(id, list);
    };
    if (source === 'capture') for (const draft of drafts) {
      if (draft.t === 'create') include(draft.node.parent);
      if (draft.t === 'move') include(draft.parent);
    }
    if (parents.size) drafts = [...parents.values(), ...drafts];
    const change = emptyChange();
    change.saved = await save(this.importEntries(drafts, change.putOps, source === 'capture'));
    if (change.putOps.length !== drafts.length) throw new Error('The file was not saved in full.');
    if (!drafts.length) return false;
    for (const id of parents.keys()) if (this.isPreview(id)) {
      this.previews.delete(id);
      this.setView(id, undefined);
    }
    const inverse = this.perform(drafts, change);
    if (inverse.length) this.remember(drafts, inverse);
    return inverse.length > 0;
  }

  private *importEntries(drafts: Draft[], saved: Pending[], capture: boolean) {
    let ts = this.lastTs;
    let n = this.lastN;
    for (const draft of drafts) {
      // Unlike imported trees, addTo can open a built-in list, or bring it back from Trash.
      const opens = capture && (draft.t === 'move' || draft.t === 'set' || (draft.t === 'create' && isShared(draft.id)));
      if (!opens && draft.t !== 'restore' && (draft.t !== 'create' || this.view.has(draft.id) || isShared(draft.id))) throw new Error('Expected a new bullet.');
      ts = Math.max(this.now(), this.lastTs + 1, ts + 1);
      n = Math.max(this.lastN + 1, n + 1, ts);
      const entry = { n, tab: this.tab, op: { ...draft, op: newId(), ts } };
      saved.push(entry);
      yield entry;
    }
  }

  /**
   * Shows a list or a day that nobody made yet, instead of the one before. The first edit that is about it makes it;
   * looking at it leaves nothing behind. When something for it has to come out of the trash, that happens at once.
   */
  preview(make: () => Draft[]): void {
    const before = [...this.previews.keys()];
    this.previews.clear();
    const changed = new Set(before.filter((id) => this.setView(id, this.compute(id))));
    const drafts = make();
    if (drafts.some((d) => d.t !== 'create')) this.run(drafts, { undo: false });
    else for (const d of drafts) if (d.t === 'create') this.previews.set(d.id, d);
    for (const id of this.previews.keys()) if (this.setView(id, this.compute(id))) changed.add(id);
    if (changed.size) this.notify(changed);
  }

  /** Not when another device or tab has made it meanwhile. */
  isPreview(id: string): boolean {
    const preview = this.previews.get(id);
    return preview !== undefined && this.view.get(id) === preview.node;
  }

  /** What has to be made before this edit can be. */
  private unmade(d: Draft): Draft[] {
    // A day that was only viewed must not become an ordinary write during a ZIP restore.
    if (d.t === 'restore') {
      if (this.isPreview(d.id)) {
        this.previews.delete(d.id);
        this.setView(d.id, undefined);
      }
      return [];
    }
    const about = d.t === 'create' ? [d.node.parent, d.node.mirrorOf ?? ROOT] : d.t === 'move' ? [d.id, d.parent] : [d.id];
    // An edit of something around it may delete that, with everything in it.
    if (d.t !== 'create') about.push(...[...this.previews.keys()].filter((id) => this.isInside(id, d.id)));
    return about.flatMap((id) => {
      if (!this.isPreview(id)) return [];
      const preview = this.previews.get(id)!;
      const first = this.unmade(preview);
      this.previews.delete(id);
      this.setView(id, this.compute(id));
      return [...first, preview];
    });
  }

  /** A command can make several edits. Pass the same key to include the next keystroke in a field too. */
  oneUndo<T>(act: () => T, key?: symbol): T {
    if (!key || this.group) return act();
    this.group = key;
    try { return act(); } finally { this.group = undefined; }
  }

  private positions(inverse: Draft[]) {
    const positions = new Map<string, Pick<Node, 'parent' | 'order'>>();
    for (const d of inverse) {
      if (d.t !== 'move') continue;
      const { parent, order } = this.get(d.id)!;
      positions.set(d.id, { parent, order });
    }
    return positions;
  }

  private remember(drafts: Draft[], inverse: Draft[], isTyping = false, focus: unknown = null, guardMoves = false) {
    this.redoStack = [];
    const now = this.now();
    const first = drafts[0]!;
    const group = this.group;
    const typing =
      !group && isTyping && drafts.length === 1 && first.t === 'text'
        ? { id: first.id, field: first.f, since: now, last: now }
        : undefined;
    const top = this.undoStack.at(-1);
    const undoText = top?.drafts[0];
    if (
      typing && top?.typing && top.typing.id === typing.id && top.typing.field === typing.field &&
      stillTyping(top.typing, now) &&
      undoText?.t === 'text' && first.t === 'text' && undoText.base === first.base
    ) {
      undoText.base = this.view.get(first.id)![first.f];
      top.typing.last = now;
      return;
    }
    // Another device may have filled the same blank or written on the same day's log line.
    let generated: Map<string, Node> | undefined;
    for (const d of drafts) {
      // Completing again on the same day brings the original log line back from Trash.
      const node = d.t === 'create' ? d.node : d.t === 'set' && d.f === 'deleted' && d.v === null ? this.get(d.id) : undefined;
      if (!node) continue;
      const log = isMadeAlike(d.id) && d.id === lineId(node.parent, d.id.slice(-10));
      if (log || (d.t === 'create' && isReplacement(d.id))) (generated ??= new Map()).set(d.id, node);
    }
    if (group && top?.group === group) {
      // A number is stored after each digit. One inverse avoids replaying partial values.
      if (drafts.length === 1 && first.t === 'text' && undoText?.t === 'text' &&
          undoText.id === first.id && undoText.f === first.f && undoText.base === first.base) {
        undoText.base = this.view.get(first.id)![first.f];
        if (top.drafts.length === 1 && undoText.base === undoText.v) this.undoStack.pop();
      } else {
        top.drafts = inverse.concat(top.drafts);
        if (generated) top.generated = new Map([...(top.generated ?? []), ...generated]);
      }
      return;
    }
    const positions = guardMoves ? this.positions(inverse) : undefined;
    this.undoStack.push({ drafts: inverse, focus: focus ?? this.focusProbe(), typing, generated, group, positions });
    if (this.undoStack.length > 500) this.undoStack.shift();
  }

  /** Escape can also take back a day that the first digit brought out of Trash. */
  cancelUndo(key: symbol) {
    if (this.undoStack.at(-1)?.group !== key) return false;
    this.replay(this.undoStack, []);
    return true;
  }

  /** Returns the focus to restore, or undefined when there is nothing to undo. */
  undo() {
    return this.replay(this.undoStack, this.redoStack);
  }

  redo() {
    return this.replay(this.redoStack, this.undoStack);
  }

  private replay(from: UndoEntry[], to: UndoEntry[]) {
    this.finishRename();
    const entry = from.pop();
    if (!entry) return undefined;
    const focus = this.focusProbe();
    let skipped = 0;
    const drafts = entry.drafts.flatMap((draft) => {
      // A later move takes precedence. Moving a child of a trashed list could even restore the list.
      const expected = entry.positions?.get(draft.id);
      if (expected) {
        const now = this.get(draft.id);
        if (!now || now.parent !== expected.parent || now.order !== expected.order || this.isDeleted(draft.id)) {
          skipped++;
          return [];
        }
      }
      const original = entry.generated?.get(draft.id);
      if (original && draft.t === 'set' && draft.f === 'deleted' && draft.v !== null) {
        const row = this.get(draft.id);
        if (row && (!sameContent(row, original) || this.children(row.id).length)) return [];
      }
      return this.returning(draft);
    });
    const inverse = drafts.length ? this.perform(drafts) : [];
    if (!entry.positions || inverse.length) {
      const positions = entry.positions && this.positions(inverse);
      to.push({ drafts: inverse, focus, generated: entry.generated, positions });
    }
    // Only edits that took effect have an inverse. Keep the stack itself private.
    // Replaying the entry reverses its order. Keep Show on the original edit both ways.
    const change = inverse.at(from === this.redoStack ? 0 : -1);
    return { focus: entry.focus, skipped, change: change && { id: change.id, kind: change.t === 'set' ? change.f : change.t } };
  }

  /** A move or deletion may have left a tie before an insertion separated the remaining siblings. */
  private returning(draft: Draft): Draft[] {
    const row = draft.t === 'move' ? draft
      : draft.t === 'set' && draft.f === 'deleted' && draft.v === null ? this.get(draft.id) : undefined;
    if (!row) return [draft];
    const list = this.children(row.parent);
    const prefix = row.order + '00';
    const start = this.place(list, { order: prefix, id: '' });
    for (let i = start; i < list.length; i++) {
      const other = this.get(list[i]!)!;
      if (!other.order.startsWith(prefix)) break;
      const base = row.order + other.order.slice(prefix.length).match(/^0*/)![0];
      if (other.order !== tiedOrder(base, other.id)) continue;
      const order = tiedOrder(base, row.id);
      if (!isOrder(order)) break;
      if (draft.t === 'move') return [{ ...draft, order }];
      return [draft, { t: 'move', id: row.id, parent: row.parent, order, repair: { order: row.order, at: this.get(row.id)!.st.move ?? 0 } }];
    }
    return [draft];
  }

  private place(list: readonly string[], row: Pick<Node, 'order' | 'id'>): number {
    // An import usually appends siblings in order.
    if (list.length && compareSiblings(this.view.get(list.at(-1)!)!, row) < 0) return list.length;
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareSiblings(this.view.get(list[mid]!)!, row) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Applies drafts to the view, queues them, and returns the edits that undo them. */
  private perform(drafts: Draft[], saved?: Change): Draft[] {
    if (this.now() - this.lastEdit > this.closesAfter) this.closePending();
    this.lastEdit = this.now();
    // It stays when the edit is undone, like a page that was opened.
    if (!saved) {
      const first = drafts.flatMap((d) => this.unmade(d));
      if (first.length) this.perform(first);
    }
    const inverse: Draft[] = [];
    const touched = new Set<string>();
    const change = saved ?? emptyChange();
    let hidden: Map<string, boolean> | undefined;
    for (const [i, draft] of drafts.entries()) {
      if (saved && draft.t === 'restore') this.unmade(draft);
      const before = draft.t === 'restore' && draft.purgedAt !== undefined ? this.latest(draft.id) : this.view.get(draft.id);
      if (draft.t === 'move' && this.isInside(draft.parent, draft.id)) continue;
      const entry = saved?.putOps[i];
      // Keep the old move stamp on a tie repair so a real move on another
      // device wins, even on older servers.
      let op: Op;
      const repair = draft.t === 'move' && draft.repair;
      if (draft.t === 'move' && repair) {
        if (!before || before.deleted !== null || before.parent !== draft.parent ||
            before.order !== repair.order || (before.st.move ?? 0) !== repair.at) continue;
        op = { t: 'move', op: newId(), id: draft.id, parent: draft.parent, order: draft.order, ts: repair.at };
      } else op = entry?.op ?? { ...draft, op: newId(), ts: this.tick() } as Op;
      const after = applyToRow(before, op);
      // A saved restore may have met another copy during commit. It still has to leave the journal.
      if (entry) {
        this.sawOp(entry);
        this.addPending(entry);
        this.lastEntry = entry;
        touched.add(op.id);
      }
      if (after === before) continue;
      // A child in a deleted list must not acquire a deletion of its own on Undo.
      let inTrash = false;
      if (op.t === 'restore' && !op.reverse) {
        hidden ??= new Map();
        inTrash = after!.deleted !== null || (hidden.get(after!.parent) ?? this.isDeleted(after!.parent));
        hidden.set(op.id, inTrash);
      }
      const undo = repair || inTrash ? null : invert(op, before, after!);
      if (undo) inverse.push(undo);
      this.setView(op.id, after);
      if (!entry) this.enqueue(op, change);
      touched.add(op.id);
    }
    if (touched.size) {
      this.onChange(change);
      this.notify(touched);
    }
    return inverse.reverse();
  }

  /** Strictly increasing, and later than any edit seen so far, whatever this device's clock says. */
  private tick(): number {
    return (this.lastTs = Math.max(this.now(), this.lastTs + 1));
  }

  private enqueue(op: Op, change: Change) {
    // Typing produces an op per keystroke. Fold it into the previous unsent op
    // for the same field, so that a long offline session stays small. Not so for
    // deletions: one that jumped ahead of edits made inside the deleted list
    // would look to the server as if those edits came later, and be undone.
    const foldable = !(op.t === 'set' && op.f === 'deleted');
    const own = foldable ? [...(this.pendingById.get(op.id) ?? [])] : [];
    // A day or a list that was deleted for good can be made again. What is in the new one stays out of the old one.
    const start = own.findLastIndex((x) => this.pending.get(x)!.op.t === 'purge') + 1;
    for (const opId of own.slice(start)) {
      const entry = this.pending.get(opId)!;
      if (entry.tab !== this.tab || this.inFlight.has(opId) || this.confirmedElsewhere.has(opId)) continue;
      const prev = entry.op;
      let folded: Op | null = null;
      // Another device may have made the same day, list or replacement cell. Of two that are made one stays, so what is in it has to be an edit.
      // The same goes for what a server gets back that lost something: other devices have that too.
      // And for text that goes on from what another tab wrote: that arrives by itself.
      if (
        prev.t === 'create' && !prev.again && !isMadeAlike(op.id) && !isReplacement(op.id) &&
        (op.t === 'text' ? prev.node[op.f] === op.base : op.t === 'set' || op.t === 'file+' || op.t === 'file-')
      ) {
        folded = { ...prev, node: applyToRow(prev.node, op)! };
      } else if (prev.t === 'text' && op.t === 'text' && prev.f === op.f && prev.v === op.base) {
        // When another device's edit came in between, this one does not continue from the last, and stays separate.
        folded = { ...prev, v: op.v, ts: op.ts };
      } else if (prev.t === 'set' && op.t === 'set' && prev.f === op.f) {
        folded = { ...op, op: prev.op };
      }
      if (folded) {
        entry.op = folded;
        if (this.refused.has(opId)) this.retryRefused();
        change.putOps.push(entry);
        return;
      }
    }
    // A run of moves of one bullet only needs its last position. This is only
    // safe back to back: other moves in between may depend on the earlier one.
    const last = this.lastEntry;
    if (
      op.t === 'move' && last?.op.t === 'move' && last.op.id === op.id &&
      this.pending.has(last.op.op) && !this.inFlight.has(last.op.op)
    ) {
      last.op = { ...op, op: last.op.op };
      change.putOps.push(last);
      return;
    }
    this.lastN = Math.max(this.lastN + 1, op.ts);
    const entry: Pending = { n: this.lastN, op, tab: this.tab };
    this.addPending(entry);
    this.lastEntry = entry;
    change.putOps.push(entry);
  }

  private addPending(entry: Pending) {
    this.pending.set(entry.op.op, entry);
    let set = this.pendingById.get(entry.op.id);
    if (!set) this.pendingById.set(entry.op.id, (set = new Set()));
    set.add(entry.op.op);
  }

  /** Puts all that waits in this order. */
  private lineUp(entries: Pending[]) {
    this.pending.clear();
    this.pendingById.clear();
    for (const entry of entries) this.addPending(entry);
  }

  private dropPending(opId: string): string | undefined {
    const entry = this.pending.get(opId);
    if (!entry) return undefined;
    this.pending.delete(opId);
    const set = this.pendingById.get(entry.op.id);
    set?.delete(opId);
    if (!set?.size) this.pendingById.delete(entry.op.id);
    return entry.op.id;
  }

  // ---- loading and syncing ----------------------------------------------

  load(snapshot: Snapshot): void {
    this.epoch = snapshot.epoch;
    this.cursor = snapshot.cursor;
    for (const row of snapshot.rows) {
      this.base.set(row.id, row);
      this.sawRow(row);
    }
    for (const entry of [...snapshot.pending].sort((a, b) => a.n - b.n)) {
      this.addPending(entry);
      this.sawOp(entry);
    }
    // Bulk build: much cheaper than inserting children one at a time.
    const ids = new Set([...this.base.keys(), ...this.pendingById.keys()]);
    for (const id of ids) {
      const row = this.compute(id);
      if (row) this.view.set(id, row);
    }
    for (const row of this.view.values()) {
      if (row.mirrorOf) this.linkMirror(row.mirrorOf, row.id);
      if (isMarked(row)) this.marked.add(row.id);
      if (isTagged(row)) this.tagged.add(row.id);
      if (row.deleted !== null) this.deletedIds.add(row.id);
      else {
        const list = this.kids.get(row.parent);
        if (list) list.push(row.id);
        else this.kids.set(row.parent, [row.id]);
      }
    }
    for (const list of this.kids.values()) {
      list.sort((a, b) => compareSiblings(this.view.get(a)!, this.view.get(b)!));
    }
    this.breakLoops(this.pendingById.keys());
    this.treeVersion++;
    this.searchVersion++;
    this.notify([]);
  }

  /**
   * The next batch to send. From here on its ops are frozen: if no answer comes
   * we cannot know whether they arrived, so they must be resent unchanged.
   *
   * With `patient`, edits wait for older ones that another tab still has to
   * send. They may build on those, and would clash if they arrived first. What is about a bullet that the other tab made
   * always waits until the server has that bullet: it would drop it.
   */
  nextRequest(limit = 500, patient = false): SyncRequest {
    let barrier = Infinity;
    if (patient) {
      for (const [id, entry] of this.pending) {
        if (entry.tab !== this.tab && !this.confirmedElsewhere.has(id)) barrier = Math.min(barrier, entry.n);
      }
    }
    // An acknowledgement alone doesn't tell us whether a restore inserted the row.
    // Wait for the last page before sending edits that depend on it.
    const isUnmade = ({ op, tab }: Pending) => op.t === 'restore'
      ? (tab !== this.tab || this.acked.has(op.op)) && !isLive(this.base.get(op.id))
      : op.t === 'create' && tab !== this.tab && !this.confirmedElsewhere.has(op.op) && !isLive(this.base.get(op.id));
    this.refuseTooLarge();
    const held = this.heldBack(isUnmade);
    const ops: Op[] = [];
    let size = 0;
    for (const entry of this.pending.values()) {
      if (entry.tab !== this.tab || this.acked.has(entry.op.op) || entry.n > barrier || held.has(entry.op.op)) continue;
      // An older server cannot tell which edits depend on an unfamiliar restore.
      if (ops.length && (entry.op.t === 'restore') !== (ops[0]!.t === 'restore')) break;
      if (entry.op.t === 'purge' && isMadeAlike(entry.op.id) && this.waitsForRow(entry.op)) break;
      size += weight(entry.op);
      if (ops.length === limit || size > MAX_BATCH) break;
      ops.push(entry.op);
    }
    for (const op of ops) this.inFlight.add(op.op);
    return { epoch: this.epoch, cursor: this.cursor, ops };
  }

  /** Another tab or a lost reply may have put the old day on the server beyond our cursor.
   * Fetch it before purging, or the server skips the purge and mixes the new day with the old. */
  private waitsForRow(op: Op): boolean {
    for (const earlier of this.pendingById.get(op.id)!) {
      if (earlier === op.op) break;
      if (this.inFlight.has(earlier) || this.confirmedElsewhere.has(earlier)) return true;
    }
    return false;
  }

  receive(request: SyncRequest, response: SyncResponse, confirmedBefore: Iterable<string> = []): void {
    if (response.reset) {
      // A restore between pages can hide the offers the old server acknowledged.
      // Send them once under the old name so the new server sees the interruption.
      if (this.acked.size && !request.ops.some(isOffer) && [...this.acked].some((id) => {
        const entry = this.pending.get(id);
        return entry?.tab === this.tab && isOffer(entry.op);
      })) {
        this.acked.clear();
        return;
      }
      this.startOver(response.epoch);
      return;
    }
    const change = emptyChange();
    const touched = new Set<string>();
    const from = this.checkpoint?.cursor ?? request.cursor;
    // Our own edits come back on the last page. Until then keep showing them from
    // the queue, or the text being typed would briefly jump back.
    const refused = new Set(response.refused);
    for (const op of response.acked) if (!refused.has(op)) this.acked.add(op);
    this.keepRefused(refused, change);
    for (const row of response.rows) this.spare(row, change);
    const sent: Op[] = [];
    let purges: Op[] = [];
    if (!response.more) {
      for (const opId of [...this.acked, ...confirmedBefore]) {
        this.inFlight.delete(opId);
        this.confirmedElsewhere.delete(opId);
        const entry = this.pending.get(opId);
        if (!entry) continue;
        const { op } = entry;
        this.dropPending(opId);
        sent.push(op);
        if (op.t === 'purge' && entry.tab === this.tab) purges.push(op);
        // A day that was made again since is a new one.
        if (op.t === 'create' || (op.t === 'restore' && op.purgedAt !== undefined)) purges = purges.filter(({ id }) => id !== op.id);
        touched.add(op.id);
        change.delOps.push(opId);
      }
      this.acked.clear();
    }
    // A tab can be the first to pull the reply, then take over from the writer.
    const foreign = [...this.pending.values()].some((p) => p.tab !== this.tab);
    for (const row of response.rows) {
      if (!this.was.has(row.id)) this.was.set(row.id, this.base.get(row.id));
      this.base.set(row.id, row);
      this.sawRow(row);
      touched.add(row.id);
      // Keep the original of a purged or revived bullet for makeAgain, even
      // after a restart. Unrelated rows remain available for offline editing.
      if ((response.more || foreign) && this.pending.size) {
        const before = forRecovery(this.was.get(row.id), row);
        if (before && (row.purged || [...(this.pendingById.get(row.id) ?? [])].some((id) => writes(this.pending.get(id)!.op)))) {
          (this.checkpoint ??= { cursor: from, rows: new Map() }).rows.set(row.id, before);
        }
      }
      change.putRows.push(this.checkpoint?.rows.get(row.id) ?? row);
    }
    if (!response.more) {
      // The server deletes nothing for good that changed after this device last looked. If nobody wrote in it, it can go now.
      const undone = purges.filter(({ id }) => isLive(this.base.get(id)));
      const isKnown = ({ id }: Op) => !this.unseen.has(id);
      const once = undone.some((op) => isKnown(op) && this.was.has(op.id)) ? undone.filter(isKnown).map((op) => ({ ...op, op: newId() })) : [];
      const waiting = [...once, ...[...this.pending.values()].map((x) => x.op)];
      const mayHaveArrived = ({ op }: Op) => this.inFlight.has(op) && this.pending.get(op)?.tab === this.tab && !this.confirmedElsewhere.has(op);
      const recovery = makeAgain(this.base, this.was, sent.filter((op) => !undone.includes(op)), waiting, mayHaveArrived);
      const first = [...once, ...recovery.first];
      this.was.clear();
      if (this.checkpoint) {
        for (const [id, before] of this.checkpoint.rows) {
          if (foreign) this.was.set(id, before);
          else change.putRows.push(this.base.get(id)!);
        }
        if (!foreign) this.checkpoint = undefined;
      }
      this.unseen.clear();
      if (first.length) this.putFirst(first, change, recovery.retry);
      for (const { id } of first) touched.add(id);
    }
    this.cursor = response.cursor;
    this.epoch = response.epoch;
    change.synced = { from, cursor: this.checkpoint?.cursor ?? this.cursor, epoch: this.epoch };
    const changed = this.applyIncoming(touched);
    this.onChange(change);
    if (changed.length) this.notify(changed);
    else for (const fn of [...this.listeners]) fn();
  }

  /**
   * What is deleted for good here was meant to be gone as it was. When a bullet arrives in which another device wrote something,
   * it stays in the trash.
   */
  private spare(row: Node, change: Change) {
    const ops = [...(this.pendingById.get(row.id) ?? [])].map((id) => this.pending.get(id)!);
    const first = ops.findIndex(({ op }) => op.t === 'purge');
    if (first < 0 || row.purged) return;
    const until = (from: Node | undefined, entries: Pending[]) => entries.reduce((n, { op }) => applyToRow(n, op), from);
    const had = until(this.base.get(row.id), ops.slice(0, first));
    const has = until(row, ops.slice(0, first).filter(({ op }) => !this.acked.has(op.op)))!;
    // One that somebody made again says the same as before, but later.
    if (had && has.updated <= had.updated && sameContent(had, has)) return;
    this.unseen.add(row.id);
    for (const { op, tab } of ops) {
      if (op.t !== 'purge' || tab !== this.tab || this.acked.has(op.op)) continue;
      this.dropPending(op.op);
      this.inFlight.delete(op.op);
      change.delOps.push(op.op);
    }
  }

  /** No server takes an edit that is larger than a whole request, and nothing after it would ever arrive. */
  private refuseTooLarge() {
    const large = [...this.pending.values()].filter(({ op, tab }) => tab === this.tab && weight(op) > MAX_BATCH).map(({ op }) => op.op);
    if (!large.length) return;
    const change = emptyChange();
    this.keepRefused(new Set(large), change);
    // Joined with what was typed since, it may be small enough.
    for (const id of large) if (this.pending.has(id) && weight(this.pending.get(id)!.op) <= MAX_BATCH) this.refused.delete(id);
    if (change.putOps.length) this.onChange(change);
  }

  private keepRefused(ids: Set<string>, change: Change) {
    for (const id of ids) if (this.pending.has(id)) this.refused.add(id);
    for (const id of ids) {
      this.inFlight.delete(id);
      const entry = this.pending.get(id);
      if (entry?.op.t !== 'text') continue;
      // Typing that went on meanwhile becomes one edit with it, so that shortening a text that is too long helps.
      for (const next of [...this.pendingById.get(entry.op.id)!].map((x) => this.pending.get(x)!)) {
        const { op } = next;
        if (next === entry || op.t !== 'text' || op.f !== entry.op.f || op.base !== entry.op.v) continue;
        if (next.tab !== this.tab || (this.inFlight.has(op.op) && !ids.has(op.op))) continue;
        entry.op = { ...entry.op, v: op.v, ts: op.ts };
        this.dropPending(op.op);
        this.refused.delete(op.op);
        change.putOps.push(entry);
        change.delOps.push(op.op);
      }
    }
  }

  /**
   * The server lost data: its database is new, or an earlier copy of it was
   * put back. Offer it everything this device has. Bullets that are missing
   * there are added, and of the others the newest state stays.
   */
  private startOver(epoch: string) {
    const change = emptyChange();
    change.clearRows = true;
    // What was sent before stays closed: the server may still know that edit, and would not look at what was added to it.
    this.acked.clear();
    this.refused.clear();
    // What another tab sent may be lost now, and that tab closed.
    for (const id of this.confirmedElsewhere) {
      const entry = this.pending.get(id);
      if (!entry) continue;
      entry.tab = this.tab;
      this.inFlight.add(id);
      change.putOps.push(entry);
    }
    this.confirmedElsewhere.clear();
    this.was.clear();
    this.unseen.clear();
    for (const entry of [...this.pending.values()]) {
      const { op, tab } = entry;
      if (tab !== this.tab) continue;
      if (op.t === 'purge') {
        // Nobody knows what the server has there now.
        this.dropPending(op.op);
        change.delOps.push(op.op);
      } else if (op.t === 'create' && op.again) {
        // It was for the server as it was. Now it is one of those that this device has.
        entry.op = { ...op, ts: op.node.created };
        change.putOps.push(entry);
      }
    }
    this.putFirst(offers(this.savedRows().filter((r) => !r.purged)), change);
    this.checkpoint = undefined;
    this.base.clear();
    this.cursor = 0;
    this.epoch = epoch;
    change.synced = { from: 0, cursor: 0, epoch };
    this.onChange(change);
    this.notify([]);
  }

  /** Queues edits before those that wait already, which may build on them. */
  private putFirst(ops: Op[], change: Change, retry?: Set<string>) {
    const older = [...this.pending.values()];
    // A move refused to avoid a loop can still be waiting after a lost reply. Give it a fresh
    // id so the server tries it after the repair, at its original time and place in the queue.
    if (retry?.size) for (const entry of older) {
      if (!retry.has(entry.op.op)) continue;
      this.inFlight.delete(entry.op.op);
      change.delOps.push(entry.op.op);
      entry.op = { ...entry.op, op: newId() };
      change.putOps.push(entry);
    }
    let n = older.reduce((first, e) => Math.min(first, e.n), this.now()) - ops.length - 1;
    const first = ops.map((op): Pending => ({ n: n++, op, tab: this.tab }));
    // Not all at once: there can be more than fit into one call.
    for (const entry of first) change.putOps.push(entry);
    this.lineUp([...first, ...older]);
  }

  // ---- other tabs of the same browser -------------------------------------

  /** Show edits made in another tab. That tab stays responsible for sending them. */
  importPending(entries: Pending[]): void {
    const touched = new Set<string>();
    const change = emptyChange();
    let isLate = false;
    for (const entry of entries) {
      if (entry.tab === this.tab) continue;
      const known = this.pending.get(entry.op.op);
      if (known?.tab === this.tab) this.splitFrom(known, entry.op, change);
      else if (known && known.tab === entry.tab) {
        // The journal and the tab message may arrive in either order. More typing
        // can amend an unsent edit without giving it a new operation id.
        if (known.op.t === 'create' && entry.op.t === 'create') {
          const node = newest(known.op.node, entry.op.node);
          if (node === known.op.node) continue;
          known.op = { ...known.op, node };
        } else if (entry.op.ts > known.op.ts) known.op = entry.op;
        else continue;
      } else if (known) known.op = entry.op;
      else {
        this.addPending(entry);
        isLate ||= entry.n < this.lastN;
      }
      this.sawOp(entry);
      touched.add(entry.op.id);
    }
    // What another tab had to split off goes to where it was made.
    if (isLate) this.lineUp([...this.pending.values()].sort((a, b) => a.n - b.n));
    const changed = this.applyIncoming(touched);
    if (change.putOps.length) this.onChange(change);
    this.notify(changed);
  }

  /**
   * Another tab took this one for closed, because it did not answer in time, and sends its edit as it was then. What was
   * added to it since goes right behind it, as edits of their own. Both tabs may send it: the server takes it once.
   */
  private splitFrom(mine: Pending, sent: Op, change: Change) {
    this.inFlight.add(sent.op);
    const since = editsBetween(sent, mine.op);
    if (!since.length) return;
    mine.op = sent;
    change.putOps.push(mine);
    const rest = since.map((op, i): Pending => ({ n: mine.n + (i + 1) / (since.length + 1), op, tab: this.tab }));
    this.lineUp([...this.pending.values()].flatMap((entry) => (entry === mine ? [mine, ...rest] : [entry])));
    for (const next of rest) {
      // What is typed next has to be later than this, also in a bullet from an import that says it was changed in the future.
      this.sawOp(next);
      change.putOps.push(next);
    }
  }

  noteConfirmedElsewhere(opIds: string[]): void {
    for (const id of opIds) if (this.pending.has(id)) this.confirmedElsewhere.add(id);
  }

  /** Taken before a pull: whatever is confirmed by then is included in its rows. */
  confirmedSoFar(): string[] {
    return [...this.confirmedElsewhere];
  }

  pendingTabs(): Set<string> {
    return new Set([...this.pending.values()].map((e) => e.tab));
  }

  /**
   * Another tab may take over what waits here, and send it as it is now. So nothing is added to it any more: what comes next
   * is an edit of its own. Only what the server refused has to change before it can go.
   */
  closePending(): void {
    for (const [id, { tab }] of this.pending) if (tab === this.tab && !this.refused.has(id)) this.inFlight.add(id);
  }

  /** A closed writer may have saved an edit without telling this tab. */
  rememberOriginals(rows: Node[]) {
    for (const before of rows) {
      const row = this.base.get(before.id);
      if (row && forRecovery(before, row) && (row.purged || this.pendingById.has(row.id))) this.was.set(row.id, before);
    }
  }

  /** Take over unsent edits of tabs that were closed. They are frozen: they may already have been sent. */
  adopt(isGone: (tab: string) => boolean): void {
    const change = emptyChange();
    for (const [id, entry] of this.pending) {
      if (entry.tab === this.tab || !isGone(entry.tab) || this.confirmedElsewhere.has(id)) continue;
      entry.tab = this.tab;
      this.inFlight.add(entry.op.op);
      change.putOps.push(entry);
    }
    if (change.putOps.length) this.onChange(change);
  }

  // ---- internals ----------------------------------------------------------

  private sawRow(row: Node) {
    for (const ts of Object.values(row.st)) if (ts > this.lastTs) this.lastTs = ts;
    if (row.updated > this.lastTs) this.lastTs = row.updated;
  }

  private sawOp(entry: Pending) {
    this.lastTs = Math.max(this.lastTs, entry.op.ts);
    this.lastN = Math.max(this.lastN, entry.n);
  }

  private latest(id: string): Node | undefined {
    let row = this.base.get(id);
    for (const opId of this.pendingById.get(id) ?? []) row = applyToRow(row, this.pending.get(opId)!.op);
    return row;
  }

  private compute(id: string): Node | undefined {
    const row = this.latest(id);
    return row && !row.purged ? row : this.previews.get(id)?.node;
  }

  /**
   * An unconfirmed move here can clash with one that just arrived (A into B, B
   * into A). Show the arrived one; the server is about to refuse ours anyway.
   */
  private breakLoops(ids: Iterable<string>) {
    for (const start of [...ids]) {
      const seen = new Set<string>();
      let p: string = start;
      while (p !== ROOT && !seen.has(p)) {
        seen.add(p);
        p = this.view.get(p)?.parent ?? ROOT;
      }
      if (p === ROOT) continue;
      for (const id of seen) {
        const row = this.view.get(id)!;
        const moves = (op: Op) => op.t === 'move' || (op.t === 'create' && op.again);
        if (![...(this.pendingById.get(id) ?? [])].some((o) => moves(this.pending.get(o)!.op))) continue;
        const confirmed = this.base.get(id);
        const parent = confirmed?.parent ?? ROOT;
        this.setView(id, { ...row, parent, order: confirmed?.order ?? row.order });
      }
    }
  }

  private applyIncoming(touched: Set<string>) {
    const before = this.searchVersion;
    const changed: string[] = [];
    for (const id of touched) if (this.setView(id, this.compute(id))) changed.push(id);
    this.breakLoops(changed);
    if (this.searchVersion !== before) this.incomingSearchVersion = this.searchVersion;
    return changed;
  }

  private shownAsMoment(node: Node): boolean {
    if (isMoments(this, node.parent)) return true;
    const mirrors = this.mirrors.get(node.id);
    if (mirrors) for (const id of mirrors) if (isMoments(this, this.view.get(id)!.parent)) return true;
    return false;
  }

  private setView(id: string, row: Node | undefined): boolean {
    const next = row?.purged ? undefined : row;
    const prev = this.view.get(id);
    if (prev === next) return false;
    const listedBefore = prev?.deleted === null ? prev : undefined;
    const listedNow = next?.deleted === null ? next : undefined;
    const moved = listedBefore?.parent !== listedNow?.parent || listedBefore?.order !== listedNow?.order;
    // While the old key is still in the view, binary search finds the row even in a tie.
    if (moved && listedBefore) {
      const list = this.kids.get(listedBefore.parent)!;
      list.splice(this.place(list, listedBefore), 1);
      if (!list.length) this.kids.delete(listedBefore.parent);
    }
    if (next) this.view.set(id, next);
    else this.view.delete(id);
    if (next && isMarked(next)) this.marked.add(id);
    else this.marked.delete(id);
    if (next && isTagged(next)) this.tagged.add(id);
    else this.tagged.delete(id);

    // A change of day can move a moment without changing its position in storage.
    const treeChanged = !prev || !next || TREE_FIELDS.some((f) => prev[f] !== next[f]) ||
      (this.shownAsMoment(next) && momentDay(prev) !== momentDay(next));
    // A fresh copy of the same row has a new sequence number but answers the same questions.
    if (treeChanged || prev.text !== next.text || prev.note !== next.note || prev.updated !== next.updated ||
        prev.created !== next.created || prev.by !== next.by || prev.kind !== next.kind || prev.priority !== next.priority ||
        prev.starred !== next.starred || (prev.files !== next.files && (prev.files.length || next.files.length) && !sameContent(prev, next))) {
      this.searchVersion++;
    }
    if (!treeChanged) return true;
    this.treeVersion++;

    if (moved && listedNow) {
      let list = this.kids.get(listedNow.parent);
      if (!list) this.kids.set(listedNow.parent, (list = []));
      list.splice(this.place(list, listedNow), 0, id);
    }
    if (next && next.deleted !== null) this.deletedIds.add(id);
    else this.deletedIds.delete(id);
    if (prev?.mirrorOf !== next?.mirrorOf) {
      if (prev?.mirrorOf) this.mirrors.get(prev.mirrorOf)?.delete(id);
      if (next?.mirrorOf) this.linkMirror(next.mirrorOf, id);
    }
    return true;
  }

  private linkMirror(source: string, mirror: string) {
    const set = this.mirrors.get(source);
    if (set) set.add(mirror);
    else this.mirrors.set(source, new Set([mirror]));
  }
}

const isMarked = (node: Node) => node.starred !== null || node.text.includes('@') || node.note.includes('@');
const isTagged = (node: Node) => node.text.includes('#') || node.note.includes('#');
const weight = (op: Op) =>
  op.t === 'text' ? op.base.length + op.v.length : op.t === 'create' || op.t === 'restore' ? op.node.text.length + op.node.note.length + op.node.files.length * 300 : 0;

function emptyChange(): Change {
  return { putOps: [], delOps: [], putRows: [], clearRows: false };
}

/** What an unsent edit was given after it was as `earlier`: the other way around for all that `enqueue` folds into one. */
function editsBetween(earlier: Op, later: Op): Op[] {
  const make = (draft: object, ts: number) => ({ ...draft, id: later.id, op: newId(), ts }) as Op;
  if (earlier.t !== 'create' || later.t !== 'create') {
    if (later.ts <= earlier.ts) return [];
    return [make(earlier.t === 'text' ? { ...later, base: earlier.v } : later, later.ts)];
  }
  const [was, is] = [earlier.node, later.node];
  const set = (Object.keys(is.st) as ScalarField[]).filter((f) => is.st[f]! > (was.st[f] ?? 0)).map((f) => make({ t: 'set', f, v: is[f] }, is.st[f]!));
  if (is.updated <= was.updated) return set;
  const text = (['text', 'note'] as const).filter((f) => is[f] !== was[f]).map((f) => make({ t: 'text', f, base: was[f], v: is[f] }, is.updated));
  const without = (a: FileRef[], b: FileRef[]) => a.filter(({ id }) => !b.some((x) => x.id === id));
  const added = without(is.files, was.files).map((file) => make({ t: 'file+', file }, is.updated));
  const removed = without(was.files, is.files).map((file) => make({ t: 'file-', file }, is.updated));
  return [...set, ...text, ...added, ...removed];
}

/** The edit that undoes `op`, given the row as it was before and after. */
function invert(op: Op, before: Node | undefined, after: Node): Draft | null {
  switch (op.t) {
    case 'restore': {
      // The server checks the exact operation and revision before reversing it.
      if (op.fill || isShared(op.id)) return null;
      const deleted = op.reverse ? before!.deleted : op.ts;
      return { t: 'restore', id: op.id, node: { ...after, deleted }, reverse: op.op };
    }
    case 'create':
      // Another device may have put something in the same day or list, so an empty one stays.
      return isShared(op.id) ? null : { t: 'set', id: op.id, f: 'deleted', v: op.ts };
    case 'set':
      return { t: 'set', id: op.id, f: op.f, v: before![op.f] ?? null } as Draft;
    case 'text':
      return { t: 'text', id: op.id, f: op.f, base: after[op.f], v: before![op.f] };
    case 'move':
      return { t: 'move', id: op.id, parent: before!.parent, order: before!.order };
    case 'file+':
      return { t: 'file-', id: op.id, file: op.file };
    case 'file-':
      return { t: 'file+', id: op.id, file: op.file };
    case 'purge':
      return null;
  }
}
