import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';

export class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

export type Json = Record<string, unknown>;
export const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** What was sent where a text belongs. `String` throws for something like {"toString":1}. */
export const textOf = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** Whether the visitor's side of a reverse proxy is encrypted. The header can be made up, but only by whoever gets the answer. */
export const isSecure = (req: IncomingMessage) => String(req.headers['x-forwarded-proto'] ?? '').startsWith('https');
export const takesGzip = (req: IncomingMessage) => /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));

export async function readBody(req: IncomingMessage, limit: number, seconds = 30): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Strangers may send the small ones, and could otherwise leave many of them unfinished to fill the memory.
  const timer = limit <= 50_000 ? setTimeout(() => req.destroy(new HttpError(408, 'That took too long')), seconds * 1000) : undefined;
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) throw new HttpError(413, 'Request is too large', { Connection: 'close' });
      chunks.push(chunk);
    }
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks);
}

/** Small unless a route says otherwise, and `empty` is what no body at all stands for. */
export async function readJson(req: IncomingMessage, limit = 10_000, empty = ''): Promise<Record<string, unknown>> {
  const body = await readBody(req, limit);
  try {
    const value: unknown = JSON.parse(body.toString('utf8') || empty);
    if (typeof value === 'object' && value !== null) return value as Record<string, unknown>;
  } catch { /* reported below */ }
  throw new HttpError(400, 'Expected a JSON object, such as {"text":"Buy milk"}');
}

export function json(req: IncomingMessage, res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) {
  let body = Buffer.from(JSON.stringify(value));
  const zip = body.length > 2000 && takesGzip(req);
  if (zip) body = gzipSync(body, { level: 4 });
  res.writeHead(status, {
    'Content-Type': 'application/json', 'Content-Length': body.length, ...(zip ? { 'Content-Encoding': 'gzip' } : {}), ...headers,
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

export const bearerOf = (req: IncomingMessage) => req.headers.authorization?.match(/^Bearer +(\S+)$/i)?.[1];
