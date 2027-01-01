/** Only IDs, never the text of a page or a search. Read again for changes made in other tabs. */
export const recentKey = 'swanflowy.recent';
let leaving = false;

export function recent(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]');
    if (Array.isArray(ids)) return ids.filter((id) => typeof id === 'string').slice(0, 8);
  } catch { /* Storage may be unavailable. */ }
  return [];
}

export function remember(id: string) {
  if (leaving) return;
  try {
    localStorage.setItem(recentKey, JSON.stringify([id, ...recent().filter((k) => k !== id)].slice(0, 8)));
  } catch { /* Navigation also works without a history. */ }
}

export function forgetRecent(signingOut = false) {
  // Replacing the address before reload can still take this tab to Notes.
  leaving = signingOut;
  try { localStorage.removeItem(recentKey); } catch { /* No storage. */ }
}
