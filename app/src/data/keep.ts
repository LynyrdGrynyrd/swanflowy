import { fromKeep, isKeepNote, type FileRef, type Imported, type KeepNote } from '@swanflowy/core';
import { storeFile } from './files.ts';
import { readZip, type Entry } from './zip.ts';

const base = (path: string) => path.split('/').at(-1)!;
const stem = (path: string) => base(path).replace(/\.\w+$/, '');

/** Reads the notes in a Google export: the .zip files, or what was in them. */
export async function readKeep(chosen: File[], progress: (done: number, all: number) => void): Promise<Imported> {
  const entries: Entry[] = [];
  for (const file of chosen) {
    if (/\.zip$/i.test(file.name) || file.type === 'application/zip') entries.push(...(await readZip(file)));
    else entries.push({ name: file.name, read: async () => file });
  }
  const notes: { note: KeepNote; files: FileRef[] }[] = [];
  const pictures = new Map<string, Entry>();
  for (const e of entries) if (!/\.(json|html|txt|css)$/i.test(e.name)) pictures.set(base(e.name), e).set(stem(e.name), e);
  const texts = entries.filter((e) => /\.json$/i.test(e.name));
  for (const [i, e] of texts.entries()) {
    progress(i, texts.length);
    let note: unknown;
    try {
      note = JSON.parse(await (await e.read()).text());
    } catch {
      continue; // not a note
    }
    if (!isKeepNote(note)) continue;
    const files: FileRef[] = [];
    for (const { filePath, mimetype } of (!note.isTrashed && note.attachments) || []) {
      // Attachments need https; the texts are worth having without. Google writes .jpeg in the note and names the file .jpg.
      const found = filePath && (pictures.get(base(filePath)) ?? pictures.get(stem(filePath)));
      if (found && crypto.subtle) files.push(await storeFile(new File([await found.read()], base(found.name), { type: mimetype })));
    }
    notes.push({ note, files });
  }
  return fromKeep(notes);
}
