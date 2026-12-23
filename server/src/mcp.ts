import type { IncomingHttpHeaders } from 'node:http';
import { instructions, runTool, ToolError, toolsFor, type Context } from './tools.ts';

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

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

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
    const all = message.map((m) => one(m, headers, ctx, version).body).filter((b) => b !== undefined);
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
    console.error('An agent\'s request failed:', error);
    return failure(id, new RpcError(500, -32603, 'Something went wrong on the server'));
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
    throw new RpcError(400, -32020, `Header mismatch: MCP-Protocol-Version is ${header ?? 'missing'}, the request says ${String(inBody ?? 'nothing')}`);
  }
  if (inBody !== MODERN) throw new RpcError(400, -32022, `Protocol version ${String(inBody)} is not supported`, supported);
  if (single(headers['mcp-method']) !== method) throw new RpcError(400, -32020, 'Header mismatch: Mcp-Method does not match the method in the request');
  if (method === 'tools/call' && decoded(single(headers['mcp-name'])) !== params.name) {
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
  const capabilities = { tools: {} };
  // What an agent may do can change at any time, and differs per agent.
  const caching = modern ? { ttlMs: 300_000, cacheScope: 'private' } : {};
  switch (method) {
    case 'server/discover':
      if (!modern) break;
      return { supportedVersions: [MODERN, ...OLDER], capabilities, instructions: instructions(), _meta: { [`${META}/serverInfo`]: serverInfo }, ...caching };
    case 'initialize': {
      if (modern) break;
      const wanted = String(params.protocolVersion);
      return { protocolVersion: OLDER.includes(wanted) ? wanted : OLDER[0], capabilities, serverInfo, instructions: instructions() };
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
      const name = String(params.name);
      const tool = toolsFor(ctx.agent).find((t) => t.name === name);
      if (!tool) throw new RpcError(modern ? 400 : 200, -32602, `Unknown tool: ${name}`);
      try {
        const { text, data } = runTool(name, params.arguments, ctx);
        return { content: [{ type: 'text', text }], ...(tool.asJson ? { structuredContent: data } : {}), isError: false };
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        return { content: [{ type: 'text', text: error.message }], isError: true };
      }
    }
  }
  throw new RpcError(modern ? 404 : 200, -32601, `Method not found: ${method}`);
}
