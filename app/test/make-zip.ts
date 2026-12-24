import { crc32, deflateRawSync } from 'node:zlib';

/** A zip file the way exports are written: sizes only in the list at the end. */
export function makeZip(files: Record<string, string | Uint8Array>, options: { stored?: boolean; comment?: string } = {}): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content as string);
    const packed = options.stored ? data : deflateRawSync(data);
    const [title, method, sum] = [Buffer.from(name), options.stored ? 0 : 8, crc32(data)];
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(0x0808, 6);
    head.writeUInt16LE(method, 8);
    head.writeUInt16LE(title.length, 26);
    const after = Buffer.alloc(16);
    after.writeUInt32LE(0x08074b50, 0);
    after.writeUInt32LE(sum, 4);
    after.writeUInt32LE(packed.length, 8);
    after.writeUInt32LE(data.length, 12);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(0x0808, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(sum, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(title.length, 28);
    entry.writeUInt32LE(at, 42);
    parts.push(head, title, packed, after);
    list.push(entry, title);
    at += 30 + title.length + packed.length + 16;
  }
  const [index, comment] = [Buffer.concat(list), Buffer.from(options.comment ?? '')];
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(at, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...parts, index, end, comment]);
}
