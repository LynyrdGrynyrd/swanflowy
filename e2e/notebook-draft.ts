import type { Page } from '@playwright/test';

/** A name left in New notebook by an older build, before the button went away. */
export async function leaveNotebook(page: Page, text: string) {
  await page.evaluate((text) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('swanflowy');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('meta', 'readwrite');
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve();
      tx.objectStore('meta').put({ session: 'previous', items: [{
        id: 'name', owner: 'old-tab', key: 'notebook', at: Date.now(), text, as: 'note', today: false, keep: [], attached: false,
      }] }, 'drafts');
      db.close();
    };
  }), text);
  await page.reload();
}
