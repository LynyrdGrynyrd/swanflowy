import type { IncomingHttpHeaders } from 'node:http';
import { isObject, type FileRef } from '@swanflowy/core';
import { FULL, isFull } from './db.ts';
import { textOf, type Json } from './http.ts';
import { instructions, LIMIT, promptsFor, runTool, ToolError, TOOLS, toolsFor, type Context } from './tools.ts';

/**
 * The Model Context Protocol over HTTP, in the two forms that are around: since
 * 2026-07-28 each request stands on its own, before that there was a handshake.
 * No session is kept for either.
 *
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
 */
const MODERN = '2026-07-28';
const OLDER = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META = 'io.modelcontextprotocol';
/** Claude takes pictures of up to 10 MB in base64 and 8000 pixels, and makes them as small as it needs them by itself. */
const PICTURE = { bytes: 7_000_000, pixels: 8000 };

export interface Answer {
  status: number;
  /** Absent when there is nothing to say, as after a notification. */
  body?: unknown;
}

class RpcError extends Error {
  readonly status: number;
  readonly code: number;
  readonly data?: unknown;
  constructor(status: number, code: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function answer(message: unknown, headers: IncomingHttpHeaders, ctx: Context, version: string): Answer {
  // Version 2025-03-26 could send several at once.
  if (Array.isArray(message)) {
    if (!message.length || message.length > 50) return failure(null, new RpcError(400, -32600, 'Invalid request'));
    const all = message.map((m) => one(m, headers, { ...ctx, isBatch: true }, version).body).filter((b) => b !== undefined);
    return all.length ? { status: 200, body: all } : { status: 202 };
  }
  return one(message, headers, ctx, version);
}

function failure(id: unknown, e: RpcError): Answer {
  return { status: e.status, body: { jsonrpc: '2.0', id, error: { code: e.code, message: e.message, ...(e.data === undefined ? {} : { data: e.data }) } } };
}

function one(message: unknown, headers: IncomingHttpHeaders, ctx: Context, version: string): Answer {
  const id = isObject(message) && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null;
  try {
    if (!isObject(message) || message.jsonrpc !== '2.0') throw new RpcError(400, -32600, 'Expected a JSON-RPC 2.0 message');
    // An answer to something we asked; we never ask anything.
    if (message.method === undefined && ('result' in message || 'error' in message)) return { status: 202 };
    if (typeof message.method !== 'string') throw new RpcError(400, -32600, 'The method is missing');
    const params = isObject(message.params) ? message.params : {};
    const modern = checkVersion(message.method, params, headers);
    if (id === null) return { status: 202 };
    const result = respond(message.method, params, modern, ctx, version);
    return { status: 200, body: { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result } : result } };
  } catch (error) {
    if (error instanceof RpcError) return failure(id, error);
    const why = isFull(error) ? FULL : null;
    console.error('An agent\'s request failed:', why ?? error);
    return failure(id, new RpcError(500, -32603, why ?? 'Something went wrong on the server'));
  }
}

/** Whether the request is in the form without a handshake; those repeat the essentials in headers, which have to agree. */
function checkVersion(method: string, params: Json, headers: IncomingHttpHeaders): boolean {
  const header = single(headers['mcp-protocol-version']);
  const meta = isObject(params._meta) ? params._meta : {};
  const inBody = meta[`${META}/protocolVersion`];
  const isOld = header === undefined || OLDER.includes(header);
  if (inBody === undefined && isOld) return false;
  const supported = { supported: [MODERN, ...OLDER], requested: header ?? inBody };
  if (inBody === undefined && header !== MODERN) throw new RpcError(400, -32022, `Protocol version ${header} is not supported`, supported);
  if (header !== inBody) {
    throw new RpcError(400, -32020, `Header mismatch: MCP-Protocol-Version is ${header ?? 'missing'}, the request says ${textOf(inBody) || 'nothing'}`);
  }
  if (inBody !== MODERN) throw new RpcError(400, -32022, `Protocol version ${textOf(inBody)} is not supported`, supported);
  if (single(headers['mcp-method']) !== method) throw new RpcError(400, -32020, 'Header mismatch: Mcp-Method does not match the method in the request');
  if (['tools/call', 'prompts/get'].includes(method) && decoded(single(headers['mcp-name'])) !== params.name) {
    throw new RpcError(400, -32020, 'Header mismatch: Mcp-Name does not match the name in the request');
  }
  return true;
}

const single = (h: string | string[] | undefined) => (Array.isArray(h) ? h[0] : h)?.trim();
/** Names that do not fit in a header are sent as "=?base64?...?=". */
const decoded = (h: string | undefined) => {
  const m = h?.match(/^=\?base64\?(.*)\?=$/);
  return m ? Buffer.from(m[1]!, 'base64').toString('utf8') : h;
};

function respond(method: string, params: Json, modern: boolean, ctx: Context, version: string): Json {
  const serverInfo = { name: 'swanflowy', title: 'Swanflowy', version };
  const capabilities = { tools: {}, prompts: {} };
  // What an agent may do can change at any time, and differs per agent.
  const caching = modern ? { ttlMs: 300_000, cacheScope: 'private' } : {};
  switch (method) {
    case 'server/discover':
      if (!modern) break;
      return { supportedVersions: [MODERN, ...OLDER], capabilities, instructions: instructions(ctx.agent), _meta: { [`${META}/serverInfo`]: serverInfo }, ...caching };
    case 'initialize': {
      if (modern) break;
      const wanted = textOf(params.protocolVersion);
      return { protocolVersion: OLDER.includes(wanted) ? wanted : OLDER[0], capabilities, serverInfo, instructions: instructions(ctx.agent) };
    }
    case 'ping':
      if (modern) break;
      return {};
    case 'tools/list':
      return {
        tools: toolsFor(ctx.agent).map((t) => ({
          name: t.name, title: t.title, description: t.description, inputSchema: t.input,
          annotations: { title: t.title, readOnlyHint: t.needs === 'read', destructiveHint: t.destructive ?? false, idempotentHint: t.needs === 'read', openWorldHint: false },
        })),
        ...caching,
      };
    case 'tools/call': {
      const name = textOf(params.name);
      // One that exists, but not for this agent, gets an answer below: a model may not be shown what is wrong with a request.
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) throw new RpcError(modern ? 400 : 200, -32602, `Unknown tool: ${name}`);
      try {
        const { text, data, file } = runTool(name, params.arguments, ctx);
        // The owner may have removed the agent, or put the bullet somewhere else, by the time that a link is opened.
        const mayHave = () => {
          const agent = ctx.agentNow();
          try {
            return agent !== undefined && runTool(name, params.arguments, { ...ctx, agent }).file?.hash === file?.hash;
          } catch {
            return false;
          }
        };
        if (file) return { content: inside(file, text, ctx, mayHave), isError: false };
        return { content: [{ type: 'text', text }], ...(tool.asJson ? { structuredContent: data } : {}), isError: false };
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        return { content: [{ type: 'text', text: error.message }], isError: true };
      }
    }
    case 'prompts/list':
      return { prompts: promptsFor(ctx.agent).map(({ name, title, description }) => ({ name, title, description })), ...caching };
    case 'prompts/get': {
      const name = textOf(params.name);
      const prompt = promptsFor(ctx.agent).find((p) => p.name === name);
      if (!prompt) throw new RpcError(modern ? 400 : 200, -32602, `Unknown prompt: ${name}`);
      return { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: prompt.text } }] };
    }
  }
  throw new RpcError(modern ? 404 : 200, -32601, `Method not found: ${method}`);
}

/**
 * A file for a model: a picture or a text as it is, and a link to anything else, or to what is too much for one answer. A
 * whole file in base64 would fill up the conversation of a program that does not know what to do with it. What we say
 * about the file is apart from what is in it.
 */
function inside(file: FileRef, about: string, { files, address, isBatch }: Context, mayHave: () => boolean): Json[] {
  const { bytes, isAll } = files.start(file.hash, PICTURE.bytes);
  const say = (more: string) => ({ type: 'text', text: `${about}${more}` });
  const link = () => `${address}/api/v1/files/${files.lend(file, mayHave)} (it works once, within 10 minutes, without a key)`;
  const mimeType = pictureType(bytes);
  if (mimeType) {
    if (!isAll || isBatch || Math.max(file.w ?? 0, file.h ?? 0) > PICTURE.pixels) return [say(`\nIt is too large to show here. Get it from ${link()}`)];
    return [say(''), { type: 'image', data: bytes.toString('base64'), mimeType }];
  }
  const text = readText(bytes);
  if (text === null) return [say(`\nThis kind of file can't be shown here. Get it from ${link()}`)];
  if (!text.trim()) return [say('\nThere is nothing in it.')];
  const part = text.slice(0, LIMIT.read).replace(/\p{Cs}$/u, '');
  return [say(isAll && part.length === text.length ? '' : `\nThis is how it begins. Get all of it from ${link()}`), { type: 'text', text: part }];
}

/** By how it begins. The type that came with a file can be wrong, and a picture of another type than was said is refused. */
function pictureType(bytes: Buffer): string | undefined {
  const start = bytes.toString('latin1', 0, 12);
  if (start.startsWith('\x89PNG')) return 'image/png';
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('GIF8')) return 'image/gif';
  return /^RIFF.{4}WEBP/s.test(start) ? 'image/webp' : undefined;
}

/** Null when it is not text. The last character may be cut in half. */
function readText(bytes: Buffer): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}
