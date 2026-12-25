import { crc32 } from 'node:zlib';
import { expect, it } from 'vitest';
import { readZip, writeZip } from '../src/data/zip.ts';
import { makeZip } from './make-zip.ts';

const blob = (b: Buffer) => new Blob([new Uint8Array(b)]);

it.each([{}, { stored: true }, { comment: 'made by hand' }])('reads the files in a zip %o', async (options) => {
  const files = await readZip(blob(makeZip({ 'Takeout/': '', 'Takeout/Notizen/Café.json': '{"a":1}', 'x.txt': 'long '.repeat(5000) }, options)));
  expect(files.map((f) => f.name)).toEqual(['Takeout/Notizen/Café.json', 'x.txt']);
  expect(await (await files[0]!.read()).text()).toBe('{"a":1}');
  expect((await files[1]!.read()).size).toBe(25_000);
});

it('refuses what is not a whole zip', async () => {
  await expect(readZip(new Blob(['hello']))).rejects.toThrow('not a zip');
  await expect(readZip(blob(makeZip({ a: 'b' }).subarray(0, 40)))).rejects.toThrow('not a zip');
  const [bomb] = await readZip(blob(makeZip({ 'note.json': Buffer.alloc(320 * 1024 * 1024) })));
  await expect(bomb!.read()).rejects.toThrow('note.json gets too large');
});

it('writes a zip that it can read again, and that others can too', async () => {
  const photo = new Uint8Array(70_000).map((_, i) => (i * 7) % 256);
  const zip = await writeZip([{ name: 'a.json', blob: new Blob(['{"a":1}']) }, { name: 'files/2026-12-24 001 Café #1 👶.jpg', blob: new Blob([photo]) }, { name: 'empty', blob: new Blob([]) }]);
  const files = await readZip(zip);
  expect(files.map((f) => f.name)).toEqual(['a.json', 'files/2026-12-24 001 Café #1 👶.jpg', 'empty']);
  expect(new Uint8Array(await (await files[1]!.read()).arrayBuffer())).toEqual(photo);
  expect(await (await files[0]!.read()).text()).toBe('{"a":1}');
  // Others refuse a file whose checksum is wrong: it stands 14 bytes after the start of each.
  const view = new DataView(await zip.arrayBuffer());
  expect(view.getUint32(14, true)).toBe(crc32('{"a":1}'));
  expect(view.getUint32(30 + 6 + 7 + 14, true)).toBe(crc32(photo));
});
