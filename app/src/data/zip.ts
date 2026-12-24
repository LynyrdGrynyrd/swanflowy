/** One file in an archive. Its contents are only read when asked for. */
export interface Entry { name: string; read(): Promise<Blob> }

/** A small archive can be made to unpack into more than this device has room for. No photo or note in one is as large as this. */
const MOST = 300 * 1024 * 1024;

/** The files in a .zip, such as a Google export. Reads only the parts it needs, so the archive can be large. */
export async function readZip(zip: Blob): Promise<Entry[]> {
  const view = async (from: number, to: number) => new DataView(await zip.slice(from, to).arrayBuffer());
  // The list of files is at the end, after which there may be a comment.
  const tailFrom = Math.max(0, zip.size - 65_557);
  const tail = await view(tailFrom, zip.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('That is not a zip file, or only a part of one');
  const [count, size, start] = [tail.getUint16(end + 10, true), tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)];
  if (count === 0xffff || start === 0xffffffff) throw new Error('This archive is too large. Export only Keep, or unpack it and choose the files.');

  const list = await view(start, start + size);
  const entries: Entry[] = [];
  for (let at = 0, i = 0; i < count && at + 46 <= list.byteLength && list.getUint32(at, true) === 0x02014b50; i++) {
    const method = list.getUint16(at + 10, true);
    const packed = list.getUint32(at + 20, true);
    const [nameLength, extra, comment] = [list.getUint16(at + 28, true), list.getUint16(at + 30, true), list.getUint16(at + 32, true)];
    const offset = list.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameLength));
    at += 46 + nameLength + extra + comment;
    if (name.endsWith('/')) continue;
    entries.push({
      name,
      read: async () => {
        const head = await view(offset, offset + 30);
        const from = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const data = zip.slice(from, from + packed);
        if (method === 0) return data;
        if (method !== 8) throw new Error(`${name} is packed in a way this browser cannot read`);
        let size = 0;
        const measure = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
          transform(chunk, to) {
            if ((size += chunk.length) > MOST) throw new Error(`${name} gets too large when it is unpacked`);
            to.enqueue(chunk);
          },
        });
        return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(measure)).blob();
      },
    });
  }
  return entries;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

/** Puts files into a .zip as they are: photos would hardly get smaller. */
export async function writeZip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const list: BlobPart[] = [];
  let [at, listed] = [0, 0];
  for (const { name, blob } of files) {
    let sum = -1;
    for (const byte of new Uint8Array(await blob.arrayBuffer())) sum = CRC[(sum ^ byte) & 0xff]! ^ (sum >>> 8);
    const title = new TextEncoder().encode(name);
    // The same in front of the file and in the list at the end: names in UTF-8, not packed, no date.
    const about = new DataView(new ArrayBuffer(26));
    [20, 0x0800, 0, 0, 0x21].forEach((v, i) => about.setUint16(i * 2, v, true));
    [~sum >>> 0, blob.size, blob.size].forEach((v, i) => about.setUint32(10 + i * 4, v, true));
    about.setUint16(22, title.length, true);
    parts.push(bytes(0x04034b50), about.buffer, title, blob);
    list.push(bytes(0x02014b50), new Uint8Array([20, 0]), about.buffer, new Uint8Array(10), bytes(at), title);
    at += 30 + title.length + blob.size;
    listed += 46 + title.length;
  }
  if (files.length > 0xfffe || at + listed > 0xfffffffe) throw new Error('That is too much for one file');
  const end = new DataView(new ArrayBuffer(18));
  [files.length, files.length].forEach((v, i) => end.setUint16(4 + i * 2, v, true));
  [listed, at].forEach((v, i) => end.setUint32(8 + i * 4, v, true));
  return new Blob([...parts, ...list, bytes(0x06054b50), end.buffer], { type: 'application/zip' });
}

const bytes = (v: number) => new Uint8Array([v, v >>> 8, v >>> 16, v >>> 24]);
