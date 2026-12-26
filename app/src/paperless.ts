import type { FoundDocument, Services } from '@swanflowy/core';
import { api, connected } from './data/engine.ts';
import { save, saved } from './ui.ts';

/** Whether there is a Paperless to look in. That is remembered, so that a list that opens while typing never waits for the server. */
export const hasPaperless = () => connected() && saved('paperless') === 'yes';
/** An older server says nothing of it. */
export const rememberPaperless = ({ paperless }: Services) => save('paperless', paperless?.url ? 'yes' : 'no');

/** It may have been set up, or turned off, on another device. */
export function askForPaperless() {
  if (connected()) return api.json<Services>('/api/services', { timeout: 5000 }).then(rememberPaperless, () => {});
}

export const findDocuments = (words: string) => api.json<FoundDocument[]>(`/api/services/documents?${new URLSearchParams({ q: words.slice(0, 500) })}`);
