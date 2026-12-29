import type { Answered } from './answers.ts';
import { isMadeAlike, isShared } from './id.ts';
import { isOrder } from './order.ts';
import { isId } from './text.ts';
import { isKind, type FileRef, type Node, type Op, type ScalarField, type ScalarFields } from './types.ts';

/** Checks what comes from outside, edits for the server and copies for the app, so that nothing is stored that breaks the rest. */

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isTimeOrNull = (v: unknown): v is number | null => v === null || isTime(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= 1_000_000;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

const SCALARS: Record<ScalarField, (v: unknown) => boolean> = {
  done: isTimeOrNull, starred: isTimeOrNull, deleted: isTimeOrNull, collapsed: isBool,
  kind: isKind,
  view: (v) => v === 'list' || v === 'board' || v === 'table',
  // Older apps do not know these, and send none.
  priority: (v) => v === undefined || v === null || v === 1 || v === 2 || v === 3,
  lastDone: (v) => v === undefined || isTimeOrNull(v),
};

export function readFileRef(v: unknown): FileRef | null {
  if (!isObject(v) || !isId(v.id) || typeof v.hash !== 'string' || !/^[0-9a-f]{64}$/.test(v.hash)) return null;
  if (!isText(v.name) || !isText(v.type) || !isTime(v.size)) return null;
  const size = isTime(v.w) && isTime(v.h) ? { w: v.w, h: v.h } : {};
  return { id: v.id, hash: v.hash, name: v.name.slice(0, 500), type: v.type.slice(0, 200), size: v.size, ...size };
}

export function readNode(v: unknown, id: string): Node | null {
  if (!isObject(v) || !isId(v.parent) || v.parent === id || typeof v.order !== 'string' || !isOrder(v.order) || !isText(v.text) || !isText(v.note)) return null;
  if (!isTime(v.created) || !isTime(v.updated) || !(v.mirrorOf === null || (isId(v.mirrorOf) && v.mirrorOf !== id))) return null;
  const fields = Object.entries(SCALARS);
  if (!fields.every(([f, ok]) => ok(v[f]))) return null;
  if (!Array.isArray(v.files) || !isObject(v.st)) return null;
  const files = v.files.map(readFileRef);
  if (files.includes(null)) return null;
  const st = Object.fromEntries(Object.entries(v.st).filter(([k, t]) => (k === 'move' || k in SCALARS) && isTime(t)));
  // One that may be missing is left out when it says nothing.
  const scalars = Object.fromEntries(fields.flatMap(([f, ok]) => (v[f] || !ok(undefined) ? [[f, v[f]]] : []))) as unknown as ScalarFields;
  return {
    id, parent: v.parent, order: v.order, text: v.text, note: v.note, files: files as FileRef[], mirrorOf: v.mirrorOf, ...scalars,
    ...(typeof v.by === 'string' && v.by ? { by: v.by.slice(0, 100) } : {}), created: v.created, updated: v.updated, st, seq: 0,
  };
}

const isMoment = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v);

export function readAnswered(v: unknown): Answered[] {
  const ok = (d: unknown) => isObject(d) && isId(d.id) && isMoment(d.at) && isMoment(d.now) && isTime(d.time);
  return Array.isArray(v) ? (v.filter(ok) as Answered[]) : [];
}

export function readOp(v: unknown): Op | null {
  if (!isObject(v) || !isId(v.op) || !isId(v.id) || !isTime(v.ts)) return null;
  const base = { op: v.op, id: v.id, ts: v.ts };
  switch (v.t) {
    case 'create': {
      const n = readNode(v.node, v.id);
      return n && { ...base, t: 'create', node: n, ...(v.again === true ? { again: true } : {}) };
    }
    case 'restore': {
      if (!isObject(v.node) || v.node.id !== v.id) return null;
      const node = readNode(v.node, v.id);
      if (!node || [v.fill, v.reverse, v.purgedAt].filter((x) => x !== undefined).length > 1) return null;
      const op = { ...base, t: 'restore' as const, node };
      if (v.fill !== undefined) return v.fill === true && isShared(v.id) ? { ...op, fill: true } : null;
      if (v.reverse !== undefined) return isId(v.reverse) && !isShared(v.id) ? { ...op, reverse: v.reverse } : null;
      if (v.purgedAt !== undefined) {
        return isTime(v.purgedAt) && isMadeAlike(v.id) && !isShared(v.id) ? { ...op, purgedAt: v.purgedAt } : null;
      }
      return op;
    }
    case 'set':
      if (typeof v.f !== 'string' || !Object.hasOwn(SCALARS, v.f) || !SCALARS[v.f as ScalarField](v.v)) return null;
      return { ...base, t: 'set', f: v.f, v: v.v } as Op;
    case 'text':
      if ((v.f !== 'text' && v.f !== 'note') || !isText(v.base) || !isText(v.v)) return null;
      return { ...base, t: 'text', f: v.f, base: v.base, v: v.v };
    case 'move':
      return isId(v.parent) && typeof v.order === 'string' && isOrder(v.order) ? { ...base, t: 'move', parent: v.parent, order: v.order } : null;
    case 'file+':
    case 'file-': {
      const f = readFileRef(v.file);
      return f && { ...base, t: v.t, file: f };
    }
    case 'purge':
      return { ...base, t: 'purge' };
    default:
      return null;
  }
}
