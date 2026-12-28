/** Id of the invisible top of the outline. It is never stored as a row. */
export const ROOT = 'root';

/** Where things go that are written down in a hurry. Fixed ids, so that every device makes the same list. */
export const INBOX = 'inbox';
export const IDEAS = 'idea-list';
export const NOTES = 'notes';
/** The journal, with a bullet for each day, and in it the list of what can be checked in. */
export const JOURNAL = 'journal';
export const CHECK_INS = 'check-ins';
/** For who wants them: goals and values, and moments, with a bullet for each person that they are about. */
export const GOALS = 'goals';
export const VALUES = 'values';
export const MOMENTS = 'moments';
/** What no agent ever sees, whatever else it may see. */
export const PRIVATE = 'private';
/** Where the newer versions of bullets go when the owner puts an old backup back. */
export const NEWER = 'newer-versions';

/**
 * The app's own lists, and all that is different about them. The `name` is there before there is anything in the list;
 * without one it is a list like any other, once it is made. It `takes` what is written down without saying where, the
 * newest first. A `yearly` one can begin again every year. What agents see goes for all that is in it, and
 * `ask` is only when the owner lets them.
 */
export const OWN: Record<string, { name?: string; takes?: 'todo' | 'note' | 'idea'; yearly?: true; agents: 'see' | 'ask' | 'never' }> = {
  [INBOX]: { name: 'Inbox', takes: 'todo', agents: 'see' },
  [NOTES]: { name: 'Notes', takes: 'note', agents: 'see' },
  [IDEAS]: { name: 'Ideas', takes: 'idea', agents: 'see' },
  [JOURNAL]: { name: 'Journal', agents: 'ask' },
  [CHECK_INS]: { name: 'Check-ins', agents: 'ask' },
  [GOALS]: { name: 'Goals', yearly: true, agents: 'see' },
  [VALUES]: { name: 'Values', yearly: true, agents: 'see' },
  [MOMENTS]: { name: 'Moments', agents: 'ask' },
  [PRIVATE]: { name: 'Private', agents: 'never' },
  [NEWER]: { agents: 'never' },
};

/** An idea is something to come back to, not something to do. */
export const KINDS = ['bullet', 'todo', 'idea', 'h1', 'h2', 'h3', 'quote', 'code'] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (v: unknown): v is Kind => KINDS.includes(v as Kind);
export type ViewMode = 'list' | 'board' | 'table';

export interface FileRef {
  id: string;
  /** sha-256 of the content; also the name the blob is stored under. */
  hash: string;
  name: string;
  type: string;
  size: number;
  w?: number;
  h?: number;
}

/** Fields where the most recent edit simply wins. */
export interface ScalarFields {
  done: number | null;
  collapsed: boolean;
  starred: number | null;
  kind: Kind;
  view: ViewMode;
  deleted: number | null;
  /** 1 is the most urgent. Rows from before there were priorities do not have it. */
  priority?: Priority | null;
  /** When something that repeats was last completed: it is open again right away, so `done` does not tell. */
  lastDone?: number | null;
}
export type Priority = 1 | 2 | 3;
export type ScalarField = keyof ScalarFields;
export type TextField = 'text' | 'note';

export interface Node extends ScalarFields {
  id: string;
  parent: string;
  /** Fractional index: siblings sort by (order, id). */
  order: string;
  text: string;
  note: string;
  files: FileRef[];
  /** When set, this node is a mirror: it has its own place but shows another node's content. */
  mirrorOf: string | null;
  /** The agent that added it; absent when it was the owner. */
  by?: string;
  created: number;
  updated: number;
  /** When each scalar field, and the position, was last changed. */
  st: Partial<Record<ScalarField | 'move', number>>;
  /** Server sequence number of the last change; 0 for rows the server has not confirmed. */
  seq: number;
  /** Permanently deleted. Only a stub remains, so that late edits do not bring it back unless something was written in them. */
  purged?: true;
}

interface OpBase {
  /** Unique id, so that resending an op is harmless. */
  op: string;
  /** Node the op applies to. */
  id: string;
  /** Time of the edit; strictly increasing on each device. */
  ts: number;
}
/**
 * `again` is for a server that lost bullets, or the last edits to them: it holds the state that server had confirmed, and `ts`
 * is when the bullet was made. Also for a bullet that was deleted for good while the device that sends this still worked on
 * it, and then `ts` is when it was last changed.
 */
export type CreateOp = OpBase & { t: 'create'; node: Node; again?: true };
/** A ZIP can supply missing bullets without reviving deleted lists. */
export type RestoreOp = OpBase & {
  t: 'restore';
  node: Node;
  /** Add a missing note or attachments to a shared list already seen on this device. */
  fill?: true;
  /** Only replace the particular purged log entry seen when reading the ZIP. */
  purgedAt?: number;
  /** Undo or redo only the named restore, while the row is still unchanged. */
  reverse?: string;
};
export type SetOp = { [F in ScalarField]: OpBase & { t: 'set'; f: F; v: ScalarFields[F] } }[ScalarField];
/** Text edits carry the text they started from, so concurrent edits can be merged. */
export type TextOp = OpBase & { t: 'text'; f: TextField; base: string; v: string };
export type MoveOp = OpBase & { t: 'move'; parent: string; order: string };
export type AddFileOp = OpBase & { t: 'file+'; file: FileRef };
export type RemoveFileOp = OpBase & { t: 'file-'; file: FileRef };
export type PurgeOp = OpBase & { t: 'purge' };
export type Op = CreateOp | RestoreOp | SetOp | TextOp | MoveOp | AddFileOp | RemoveFileOp | PurgeOp;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An op before it has been given its id and timestamp. */
export type Draft = DistributiveOmit<Exclude<Op, MoveOp>, 'op' | 'ts'>
  | (Omit<MoveOp, 'op' | 'ts'> & { repair?: { order: string; at: number } });

export interface SyncRequest {
  /** Identity of the server database this device last synced with; null on first contact. */
  epoch: string | null;
  cursor: number;
  ops: Op[];
}
export interface SyncResponse {
  epoch: string;
  cursor: number;
  rows: Node[];
  acked: string[];
  /** Those among them that this server cannot store, because it is older than the app or the text is too long. */
  refused?: string[];
  /** More rows are waiting; sync again. */
  more: boolean;
  /** The server's database is not the one we synced with: start over (no ops were applied). */
  reset?: true;
}
