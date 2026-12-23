/** Id of the invisible top of the outline. It is never stored as a row. */
export const ROOT = 'root';

export type Kind = 'bullet' | 'todo' | 'h1' | 'h2' | 'h3' | 'quote' | 'code';
export type ViewMode = 'list' | 'board';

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
}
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
  created: number;
  updated: number;
  /** When each scalar field, and the position, was last changed. */
  st: Partial<Record<ScalarField | 'move', number>>;
  /** Server sequence number of the last change; 0 for rows the server has not confirmed. */
  seq: number;
  /** Permanently deleted. Only a stub remains so that late edits cannot bring it back. */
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
export type CreateOp = OpBase & { t: 'create'; node: Node };
export type SetOp = { [F in ScalarField]: OpBase & { t: 'set'; f: F; v: ScalarFields[F] } }[ScalarField];
/** Text edits carry the text they started from, so concurrent edits can be merged. */
export type TextOp = OpBase & { t: 'text'; f: TextField; base: string; v: string };
export type MoveOp = OpBase & { t: 'move'; parent: string; order: string };
export type AddFileOp = OpBase & { t: 'file+'; file: FileRef };
export type RemoveFileOp = OpBase & { t: 'file-'; file: FileRef };
export type PurgeOp = OpBase & { t: 'purge' };
export type Op = CreateOp | SetOp | TextOp | MoveOp | AddFileOp | RemoveFileOp | PurgeOp;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An op before it has been given its id and timestamp. */
export type Draft = DistributiveOmit<Op, 'op' | 'ts'>;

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
  /** More rows are waiting; sync again. */
  more: boolean;
  /** The server's database is not the one we synced with: start over (no ops were applied). */
  reset?: true;
}
