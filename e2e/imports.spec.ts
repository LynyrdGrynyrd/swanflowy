import { makeZip } from '../app/test/make-zip.ts';
import { bullet, expect, expectOutline, test } from './fixtures.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64');

test('import a Google Keep export as it is, pictures included', async ({ app, server }) => {
  const note = (n: object) => JSON.stringify({ isTrashed: false, isArchived: false, isPinned: false, userEditedTimestampUsec: 1.7e15, createdTimestampUsec: 1.6e15, ...n });
  const zip = makeZip({
    'Takeout/Keep/Paint.json': note({ title: 'Paint', textContent: 'green\nblue', labels: [{ name: 'House' }], attachments: [{ filePath: 'abc.jpeg', mimetype: 'image/png' }] }),
    'Takeout/Keep/Paint.html': '<p>green</p>', 'Takeout/Keep/abc.jpg': PNG, 'Takeout/Keep/Labels.txt': 'House', 'Takeout/archive_browser.html': '',
    'Takeout/Keep/Shop.json': note({ title: 'Shop', isPinned: true, listContent: [{ text: 'milk', isChecked: true }, { text: 'bread', isChecked: false }] }),
  });
  await app.goto(`${server.url}/#/settings`);
  await app.getByText('From Google Keep').click();
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.getByRole('button', { name: 'Choose the export' }).click()]);
  await chooser.setFiles({ name: 'takeout.zip', mimeType: 'application/zip', buffer: zip });
  await expect(app.locator('.toast')).toContainText('Imported 2 notes');
  await expectOutline(app, `
    + Shop
    + Paint #House`);
  await expect(bullet(app, 'Paint').locator('img')).toBeVisible();
  await bullet(app, 'Shop').getByRole('button', { name: 'Expand' }).click();
  await expectOutline(app, `
    Shop
      x milk
      bread
    + Paint #House`);
});

test('import from Todoist, and take it back', async ({ app, server }) => {
  let token = '';
  await app.route('**/api/import/todoist', async (route) => {
    token = (route.request().postDataJSON() as { token: string }).token;
    await route.fulfill({ json: {
      inbox: null, projects: [{ id: 'p', name: 'Work' }], sections: [], notes: [],
      items: [{ id: '1', project_id: 'p', content: 'Report', priority: 4, due: { date: '2030-01-07', string: 'every monday', is_recurring: true } }],
    } });
  });
  await app.goto(`${server.url}/#/settings`);
  await app.getByText('From Todoist', { exact: true }).click();
  await app.getByLabel('API token').fill('secret-token');
  await app.getByRole('button', { name: 'Import from Todoist' }).click();
  await expect(app.locator('.toast')).toContainText('Imported 1 task');
  expect(token).toBe('secret-token');
  await expectOutline(app, `
    Work
      Report @2030-01-07 every mon`);
  await app.locator('.toast button').first().click();
  await app.goto(`${server.url}/#/`);
  await expect(app.locator('.rows .row')).toHaveCount(0);
});
