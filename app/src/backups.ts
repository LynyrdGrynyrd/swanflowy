import type { BackupStatus } from '@swanflowy/core';
import { api, onSynced, sync } from './data/engine.ts';
import { toast } from './ui.ts';

/** Backups that fail are only noticed when it is too late, unless the app says so. Once a day is enough. */
export function watchBackups() {
  let asked = 0;
  onSynced(() => {
    if (Date.now() - asked < 86_400_000) return;
    asked = Date.now();
    void api.json<BackupStatus | null>('/api/backups').then((status) => {
      if (status?.problem && sync.get().state !== 'signed-out') toast(status.problem, undefined, 15_000);
    }, () => {});
  });
}
