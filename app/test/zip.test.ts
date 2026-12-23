import { expect, it } from 'vitest';
import { readZip } from '../src/data/zip.ts';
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
});
