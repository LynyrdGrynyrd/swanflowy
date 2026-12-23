import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readTodoist } from '../src/todoist.ts';

let api: Server;
let url: string;
let asked: URLSearchParams[];
let answers: { status: number; body: unknown }[];
beforeEach(async () => {
  asked = [];
  api = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      asked.push(new URLSearchParams(body));
      const a = answers.shift()!;
      res.writeHead(req.headers.authorization === 'Bearer 0123456789abcdef' ? a.status : 401).end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/v1/sync`;
});
afterEach(() => { api.close(); vi.restoreAllMocks(); });

it('reads everything, and what changed meanwhile, without the account itself', async () => {
  answers = [
    { status: 200, body: { sync_token: 'next', projects: [{ id: 'p', name: 'Work' }], sections: [], items: [{ id: '1', content: 'Old' }, { id: '2', content: 'Same' }], notes: [], user: { inbox_project_id: 'p', email: 'me@example.org', token: 'x' } } },
    { status: 200, body: { sync_token: 'later', items: [{ id: '1', content: 'New' }] } },
  ];
  expect(await readTodoist('0123456789abcdef', url)).toEqual({
    inbox: 'p', projects: [{ id: 'p', name: 'Work' }], sections: [], items: [{ id: '1', content: 'New' }, { id: '2', content: 'Same' }], notes: [],
  });
  expect(asked.map((a) => a.get('sync_token'))).toEqual(['*', 'next']);
  expect(JSON.parse(asked[0]!.get('resource_types')!)).toEqual(['projects', 'sections', 'items', 'notes', 'user']);
});

it('says what is wrong', async () => {
  answers = [{ status: 200, body: {} }, { status: 500, body: {} }];
  await expect(readTodoist('short', url)).rejects.toThrow('does not look like');
  await expect(readTodoist('fedcba9876543210', url)).rejects.toThrow('does not accept');
  await expect(readTodoist('0123456789abcdef', url)).rejects.toThrow('error 500');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(readTodoist('0123456789abcdef', 'http://127.0.0.1:1/')).rejects.toThrow('can’t reach');
});
