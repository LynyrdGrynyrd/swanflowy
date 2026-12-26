import { fromKeep, isKeepNote, type FileRef, type Imported, type KeepNote } from '@swanflowy/core';
import { storeFile } from './files.ts';
import { readZip, type Entry } from './zip.ts';

const base = (path: string) => path.split('/').at(-1)!;
const otherJpeg = (name: string) => name.replace(/\.jpe?g$/i, (ext) => ext.length === 4 ? '.jpeg' : '.jpg');

/** Reads the notes in a Google export: the .zip files, or what was in them. */
export async function readKeep(chosen: File[], progress: (done: number, all: number) => void): Promise<Imported & { missing: number }> {
  const entries: Entry[] = [];
  for (const file of chosen) {
    if (/\.zip$/i.test(file.name) || file.type === 'application/zip') entries.push(...(await readZip(file)));
    else entries.push({ name: file.name, read: async () => file });
  }
  const notes: { note: KeepNote; files: FileRef[]; missing: string[] }[] = [];
  const pictures = new Map<string, Entry>();
  for (const e of entries) if (!/\.(json|html|txt|css)$/i.test(e.name)) pictures.set(base(e.name), e);
  const texts = entries.filter((e) => /\.json$/i.test(e.name));
  for (const [i, e] of texts.entries()) {
    progress(i, texts.length);
    let note: unknown;
    try {
      note = JSON.parse(await (await e.read()).text());
    } catch {
      continue; // not a note
    }
    if (!isKeepNote(note) || note.isTrashed) continue;
    const files: FileRef[] = [];
    const missing: string[] = [];
    for (const { filePath, mimetype } of note.attachments ?? []) {
      // Attachments need https; the texts are worth having without. Google writes .jpeg in the note and names the file .jpg.
      const name = filePath && base(filePath);
      const found = name && (pictures.get(name) ?? pictures.get(otherJpeg(name)));
      const contents = found && crypto.subtle && await found.read().catch(() => null);
      if (found && contents) files.push(await storeFile(new File([contents], base(found.name), { type: mimetype })));
      else missing.push(name || 'unnamed file');
    }
    notes.push({ note, files, missing });
  }
  return { ...fromKeep(notes), missing: notes.reduce((sum, n) => sum + n.missing.length, 0) };
}
