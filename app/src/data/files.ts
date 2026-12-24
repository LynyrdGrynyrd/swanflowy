import { useEffect, useState } from 'react';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { newId, type FileRef } from '@swanflowy/core';
import { ApiError, isNative, messageOf } from './api.ts';
import { api, connected, disk, onSynced, sync } from './engine.ts';

const isImage = (type: string) => /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(type);
export const showsInline = (f: FileRef) => isImage(f.type);

/** Stores a file on this device and queues it for the server. */
export async function storeFile(file: File): Promise<FileRef> {
  if (!crypto.subtle) throw new Error('Attachments need a secure (https) connection to your server');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const hash = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
  const ref: FileRef = { id: newId(), hash, name: file.name || 'image', type: file.type || 'application/octet-stream', size: file.size };
  if (isImage(file.type)) {
    const size = await measure(file);
    if (size) Object.assign(ref, size);
  }
  await disk.putBlob(hash, new Blob([file], { type: ref.type }), true);
  await uploadNew();
  return ref;
}

/** To be called when files were put on this device that the server may not have. */
export async function uploadNew() {
  untidy = true;
  sync.set({ files: (await disk.waitingUploads()).length });
  void upload();
}

async function measure(file: Blob): Promise<{ w: number; h: number } | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

let uploading = false;
/** Whether something was stored, or can be dropped, since the last look at what takes up space. */
let untidy = true;
async function upload() {
  if (uploading || !connected()) return;
  uploading = true;
  let problem = '';
  try {
    for (const { hash, blob } of await disk.waitingUploads()) {
      try {
        await api.send(`/api/files/${hash}`, { method: 'PUT', body: blob, timeout: 30 * 60_000 });
      } catch (error) {
        // Without a connection or a sign-in there is no use in going on. What the server or the proxy did not take stays on
        // this device, and does not hold up the others.
        if (!(error instanceof ApiError) || error.status === 0 || error.status === 401) return;
        problem = `${error.status === 413 ? 'It is too large for the server.' : 'Your server did not accept it.'} ${error.message}`;
        continue;
      }
      await disk.markUploaded(hash);
      untidy = true;
    }
    if (untidy) {
      untidy = false;
      await disk.trimBlobs();
    }
  } finally {
    uploading = false;
    sync.set({ files: (await disk.waitingUploads()).length, fileProblem: problem });
  }
}
onSynced(() => void upload());

/** The contents of a file, from the server when they are not here. They stay here then, unless `keep` is false. */
export async function loadFile(ref: FileRef, keep = true): Promise<Blob> {
  const local = await disk.getBlob(ref.hash);
  if (local) return local;
  if (sync.get().state === 'local') throw new Error('This file is not on this device');
  const response = await api.send(`/api/files/${ref.hash}`, { timeout: 30 * 60_000 });
  // The type comes from the bullet; the server sends everything as an anonymous download.
  const blob = new Blob([await response.blob()], { type: isImage(ref.type) || ref.type === 'application/pdf' ? ref.type : 'application/octet-stream' });
  if (keep) {
    await disk.putBlob(ref.hash, blob, false);
    untidy = true;
  }
  return blob;
}

const urls = new Map<string, Promise<string>>();
function fileUrl(ref: FileRef): Promise<string> {
  let url = urls.get(ref.hash);
  if (!url) {
    url = loadFile(ref).then((b) => URL.createObjectURL(b));
    url.catch(() => urls.delete(ref.hash));
    urls.set(ref.hash, url);
  }
  return url;
}

/** Lets the owner choose files. `accept` narrows down which ones can be chosen. */
export function chooseFiles(use: (files: File[]) => void, { accept = '', multiple = true } = {}) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = multiple;
  // Android's file chooser does not know all of the endings, so anything can be chosen there.
  if (!isNative) input.accept = accept;
  input.onchange = () => input.files?.length && use([...input.files]);
  input.click();
}

export function useFileUrl(ref: FileRef): { url?: string; error?: string } {
  const [result, setResult] = useState<{ url?: string; error?: string }>({});
  useEffect(() => {
    let live = true;
    let retry: ReturnType<typeof setTimeout>;
    const load = (attempt: number) => {
      fileUrl(ref).then(
        (url) => live && setResult({ url }),
        (error: unknown) => {
          if (!live) return;
          const missing = error instanceof ApiError && error.status === 404;
          setResult({ error: missing ? 'Still uploading from another device' : messageOf(error, 'Not available') });
          retry = setTimeout(() => load(attempt + 1), Math.min(60_000, 3000 * 2 ** attempt));
        },
      );
    };
    load(0);
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [ref.hash]);
  return result;
}

/** Characters that are not allowed in the name of a file everywhere. */
export const fileName = (name: string) => name.replace(/[/\\:*?"<>|]/g, '_');

/** A large file goes to Android in pieces. Each is a multiple of three bytes, so that they fit together in base64. */
const PIECE = 3 * 1024 * 1024;

/** Hands a file to the user: a download in the browser, the share sheet on Android. False when that was dismissed. */
export async function saveFile(name: string, blob: Blob): Promise<boolean> {
  if (isNative) {
    const directory = Directory.Cache;
    // The last one was only kept until now because another app may still have been reading it.
    await Filesystem.rmdir({ path: 'shared', directory, recursive: true }).catch(() => {});
    const path = `shared/${fileName(name)}`;
    const { uri } = await Filesystem.writeFile({ path, data: await base64(blob.slice(0, PIECE)), directory, recursive: true });
    for (let at = PIECE; at < blob.size; at += PIECE) {
      await Filesystem.appendFile({ path, data: await base64(blob.slice(at, at + PIECE)), directory });
    }
    return Share.share({ title: name, files: [uri] }).then(() => true, () => false);
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return true;
}

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export async function openFile(ref: FileRef): Promise<void> {
  await saveFile(ref.name, await loadFile(ref));
}
