import type { Page } from '@playwright/test';
import { day, expect, outlineOf, paste, synced, test, write } from './fixtures.ts';

async function openTask(app: Page, title: string, task: string) {
  await write(app, 'First');
  await paste(app, '\n- [ ] ' + task);
  await synced(app);
  await app.evaluate(() => { location.hash = '#/today'; });
  await app.locator('.entry .what', { hasText: title }).first().click();
  const sheet = app.getByRole('dialog', { name: 'To-do' });
  return {
    title: sheet.getByRole('textbox', { name: 'To-do' }),
    note: sheet.getByRole('textbox', { name: 'Note' }),
  };
}

test('adding a date to the title and editing the note preserves its repeating reminder', async ({ app, device }) => {
  const reminder = '@' + day() + ' 09:00 every week';
  const newDate = '@' + day(2);
  const { title, note } = await openTask(app, 'Call Ana', 'Call Ana\n  > Follow up ' + reminder);
  await expect(note).toHaveValue('Follow up');
  await title.press('End');
  await app.keyboard.type(' ' + newDate);
  await note.press('End');
  await app.keyboard.type(' please');
  await app.keyboard.press('Escape');
  await synced(app);

  // Check the saved record on a fresh device, independently of what the sheet displayed.
  const other = await device();
  await synced(other);
  const saved = (await outlineOf(other)).find((row) => row.includes('Call Ana'));
  expect(saved).toContain(newDate);
  expect(saved).toContain('Follow up please');
  expect(saved).toContain(reminder);
});

test('deleting one entire deadline line leaves the other one on a second device', async ({ app, device }) => {
  const first = 'Deadline @2035-04-15';
  const second = 'Deadline @2035-04-19';
  const { note } = await openTask(app, 'Paint the door', 'Paint the door @' + day() + '\n  > ' + first + '\n  > ' + second);
  await expect(note).toHaveValue(first + '\n' + second);
  await note.focus();
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, el.value.indexOf('\n') + 1));
  await app.keyboard.press('Backspace');
  await expect(note).toHaveValue(second);
  await app.keyboard.press('Escape');
  await synced(app);

  const other = await device();
  await synced(other);
  const saved = (await outlineOf(other)).find((row) => row.includes('Paint the door'));
  expect(saved).not.toContain(first);
  expect(saved).toContain(second);
});
