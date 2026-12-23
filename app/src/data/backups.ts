import type { BackupStatus } from '@swanflowy/core';
import { api, onSynced, sync } from './engine.ts';
import { toast } from '../ui.ts';

let asked = 0;
/** Backups that fail are only noticed when it is too late, unless the app says so. Once a day is enough. */
onSynced(() => {
  if (Date.now() - asked < 86_400_000) return;
  asked = Date.now();
  void api.json<BackupStatus | null>('/api/backups').then((status) => {
    if (status?.problem && sync.get().state !== 'signed-out') toast(status.problem, undefined, 15_000);
  }, () => {});
});
