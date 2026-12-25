import { rmSync, writeFileSync } from 'node:fs';
import { putInPlace } from './files.ts';

/** Writes a file that only the server can read, or removes it with null. Such files are not part of the backups. */
export function keepSecret(file: string, value: object | null): void {
  if (!value) return rmSync(file, { force: true });
  const fresh = `${file}.new`;
  rmSync(fresh, { force: true });
  writeFileSync(fresh, JSON.stringify(value), { mode: 0o600 });
  putInPlace(fresh, file);
}
