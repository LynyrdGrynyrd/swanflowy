/** One file in an archive. Its contents are only read when asked for. */
export interface Entry { name: string; read(): Promise<Blob> }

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
        return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
    });
  }
  return entries;
}
