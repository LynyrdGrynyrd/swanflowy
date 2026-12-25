import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { createApp } from '../src/app.ts';

export const PASSWORD = 'correct horse battery';
/** What the tests' servers have in common. The limits are low, so that they are reached. */
export const OPTIONS = { version: 'test', trustProxy: false, maxUpload: 1000, waitMs: 400 } satisfies Partial<Parameters<typeof createApp>[0]>;

/** Starts a server on a port that is free, and tells its address. */
export async function listen(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** What went wrong with it, or that nothing did. */
export const problem = (work: Promise<unknown>) => work.then(() => 'none', (e: { status: number; message: string }) => `${e.status} ${e.message}`);

export const shut = (server: Server) => new Promise<void>((r) => {
  server.close(() => r());
  server.closeAllConnections();
});
