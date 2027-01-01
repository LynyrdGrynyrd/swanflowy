import { attach, bullet, caretIn, expect, expectOutline, menu, pasteFiles, PNG, song, test, withFiles, write } from './fixtures.ts';

test('the heading and window title follow the search scope and return to Notes', async ({ app }) => {
  await app.locator('aside').getByRole('link', { name: 'Inbox' }).click();
  await write(app, 'Trip\n  Ferry tickets');
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  const heading = app.getByRole('heading', { level: 1 });
  const search = app.getByRole('searchbox');
  await search.fill('Ferry');
  await expect(heading).toHaveAccessibleName('Search');
  await expect(app).toHaveTitle('Search – Swanflowy');
  await expectOutline(app, 'Inbox\n  Trip\n    Ferry tickets');
  await expect(app.getByRole('status')).toHaveText('1 found');

  const only = app.getByRole('button', { name: 'Only in Notes' });
  await only.click();
  await expect(heading).toHaveAccessibleName('Search in Notes');
  await expect(app).toHaveTitle('Search in Notes – Swanflowy');
  await expect(app.getByRole('status')).toHaveText('Nothing found');
  await only.click();
  await expect(heading).toHaveAccessibleName('Search');
  await search.press('Escape');
  await expect(heading).toHaveAccessibleName('Notes');
  await expect(app).toHaveTitle('Swanflowy');
});

test('clearing a scoped search returns to the title of the open list', async ({ app }) => {
  await write(app, 'Trip\n  Ferry tickets');
  await bullet(app, 'Trip').locator('.bullet').click();
  await app.getByRole('searchbox').fill('Ferry');
  await app.getByRole('button', { name: 'Only in Trip' }).click();
  const heading = app.getByRole('heading', { level: 1 });
  await expect(heading).toHaveAccessibleName('Search in Trip');
  await expect(app).toHaveTitle('Search in Trip – Swanflowy');
  await app.getByRole('button', { name: 'Clear search' }).click();
  await expect(heading).toHaveAccessibleName('Trip');
  await expect(app).toHaveTitle('Trip – Swanflowy');
});

withFiles('actions and file removal distinguish a mirror and its contents from the original', async ({ app }) => {
  await write(app, 'Trip\n  Ferry\n    Timetable\nChecklist');
  await attach(app, 'Ferry', [
    { name: 'ticket.txt', mimeType: 'text/plain', buffer: Buffer.from('Board at noon') },
    { name: 'map.png', mimeType: 'image/png', buffer: PNG },
    { name: 'guide.wav', mimeType: 'audio/wav', buffer: song(1) },
  ]);
  await expect(bullet(app, 'Ferry').getByRole('button', { name: /^Remove / })).toHaveCount(3);
  await caretIn(app, 'Timetable');
  await pasteFiles(app, 'times.txt');
  await menu(app, 'Ferry', 'Mirror to');
  await app.keyboard.type('Checklist');
  await app.keyboard.press('Enter');
  const mirror = app.locator('.mirror');
  await mirror.getByRole('button', { name: 'Expand Ferry, mirror', exact: true }).click();

  const button = (name: string) => app.getByRole('button', { name, exact: true });
  for (const name of ['Actions for Ferry', 'Remove ticket.txt', 'Remove map.png', 'Remove guide.wav']) {
    await expect(mirror.getByRole('button', { name: name + ', mirror', exact: true })).toHaveCount(1);
    await expect(button(name)).toHaveCount(1);
  }
  for (const name of ['Actions for Timetable', 'Remove times.txt']) {
    await expect(button(name + ', in a mirror')).toHaveCount(1);
    await expect(button(name)).toHaveCount(1);
  }
});
