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

export async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request is too large', { Connection: 'close' });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  const body = await readBody(req, limit);
  try {
    const value: unknown = JSON.parse(body.toString('utf8'));
    if (typeof value === 'object' && value !== null) return value as Record<string, unknown>;
  } catch { /* reported below */ }
  throw new HttpError(400, 'Expected JSON');
}

export function json(req: IncomingMessage, res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) {
  let body = Buffer.from(JSON.stringify(value));
  const zip = body.length > 2000 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  if (zip) body = gzipSync(body, { level: 4 });
  res.writeHead(status, {
    'Content-Type': 'application/json', 'Content-Length': body.length, ...(zip ? { 'Content-Encoding': 'gzip' } : {}), ...headers,
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

export const bearerOf = (req: IncomingMessage) => req.headers.authorization?.match(/^Bearer +(\S+)$/i)?.[1];
