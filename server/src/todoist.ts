import type { TodoistData } from '@swanflowy/core';
import { HttpError } from './http.ts';

const API = 'https://api.todoist.com/api/v1/sync';
const KINDS = ['projects', 'sections', 'items', 'notes'] as const;

/** Reads everything from a Todoist account, once. Pages cannot do it themselves, as they may only talk to this server. The token is not kept. */
export async function readTodoist(token: string, api = API): Promise<TodoistData> {
  if (!/^[\x21-\x7e]{10,200}$/.test(token)) throw new HttpError(400, 'That does not look like an API token');
  const found = { projects: new Map(), sections: new Map(), items: new Map(), notes: new Map() } as Record<(typeof KINDS)[number], Map<string, unknown>>;
  let inbox: string | null = null;
  let cursor = '*';
  // Todoist may answer the first request with a slightly older copy of a large account; the second one brings what has changed since.
  for (let round = 0; round < 2; round++) {
    let response: Response;
    try {
      response = await fetch(api, {
        method: 'POST', headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(60_000),
        body: new URLSearchParams({ sync_token: cursor, resource_types: JSON.stringify([...KINDS, 'user']) }),
      });
    } catch (error) {
      console.error('Reading Todoist failed:', error);
      throw new HttpError(424, 'The server can’t reach Todoist');
    }
    if (response.status === 401 || response.status === 403) throw new HttpError(424, 'Todoist does not accept that token');
    const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !answer || !Array.isArray(answer.items)) throw new HttpError(424, `Todoist answered with error ${response.status}`);
    for (const kind of KINDS) for (const x of (answer[kind] ?? []) as { id: string }[]) found[kind].set(x.id, x);
    // The rest of what it says about the account stays here.
    inbox = (answer.user as { inbox_project_id?: string } | undefined)?.inbox_project_id ?? inbox;
    cursor = String(answer.sync_token ?? '');
    if (!cursor) break;
  }
  return { inbox, ...(Object.fromEntries(KINDS.map((k) => [k, [...found[k].values()]])) as Omit<TodoistData, 'inbox'>) };
}
