import type { Page } from '@playwright/test';
import { day, expect, expectOutline, PNG, synced, test, withFiles } from './fixtures.ts';

async function moment(app: Page) {
  await app.getByRole('button', { name: 'Add a page…' }).click();
  await app.getByLabel('Moments').fill('Kim');
  await app.keyboard.press('Enter');
  await app.getByRole('button', { name: 'Write one down' }).click();
  const box = app.getByRole('dialog', { name: 'Quick add' });
  await expect(box.getByLabel('What is on your mind?')).toBeFocused();
  return box;
}

test('a moment uses the chosen place and keeps the words when switching lists', async ({ app }) => {
  const box = await moment(app);
  const kind = box.getByRole('radiogroup', { name: 'Kind' });
  await expect(kind).toHaveCount(0);
  await box.getByLabel('What is on your mind?').fill('First concert');
  for (const name of ['Notes', 'Kim']) {
    await box.locator('.place').click();
    const field = app.getByRole('combobox', { name: 'Add to…' });
    await field.fill(name);
    await field.press('Enter');
    await expect(box.locator('.place')).toHaveText('Goes to ' + name);
    await expect(box.getByLabel('What is on your mind?')).toHaveValue('First concert');
    if (name === 'Notes') {
      await kind.getByRole('radio', { name: 'To-do' }).click();
    } else await expect(kind).toHaveCount(0);
  }
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expectOutline(app, 'First concert');
  await expect(app.locator('.rows .kind-todo')).toHaveCount(0);
});

withFiles('a moment previews multiple photos and saves only those kept, even on a narrow screen', async ({ app }) => {
  const box = await moment(app);
  await app.setViewportSize({ width: 320, height: 610 });
  await app.emulateMedia({ colorScheme: 'dark' });
  await app.evaluate(() => { document.documentElement.style.fontSize = '21px'; });
  const photo = box.getByRole('button', { name: 'Add photos' });
  await expect(photo).toBeVisible();
  const waiting = app.waitForEvent('filechooser');
  await photo.click();
  const chooser = await waiting;
  expect(chooser.isMultiple()).toBe(true);
  expect(await chooser.element().getAttribute('accept')).toBe('image/*');
  await chooser.setFiles(['one.png', 'two.png'].map((name) => ({ name, mimeType: 'image/png', buffer: PNG })));
  for (const name of ['one.png', 'two.png']) {
    const remove = box.getByRole('button', { name: 'Remove ' + name });
    await expect(remove.locator('img')).toBeVisible();
    await expect.poll(() => remove.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(10);
    await expect(remove).not.toContainText(name);
  }
  await box.getByRole('button', { name: 'Remove one.png' }).click();
  await expect(box.locator('img')).toHaveCount(1);
  await expect(box.getByRole('button', { name: 'Attach file' })).toBeVisible();
  await box.getByLabel('Date of moment').fill('2024-02-29');
  const add = box.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeInViewport({ ratio: 1 });
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await add.click();
  await expectOutline(app, 'two.png @2024-02-29');
  await synced(app);
  await app.reload();
  await expect(app.getByRole('button', { name: 'Enlarge two.png' })).toBeVisible();
  await expect(app.getByRole('button', { name: /^Enlarge / })).toHaveCount(1);
});

test('a moment can be dated before typing and the first date can change without losing its time', async ({ app }) => {
  const box = await moment(app);
  const date = box.getByLabel('Date of moment');
  await expect(date).toHaveValue(day());
  await date.fill('2024-02-29');
  const text = box.getByLabel('What is on your mind?');
  await expect(text).toHaveValue(/@2024-02-29/);
  await text.fill('Met @2024-02-29 12:15 after lunch\nCall @2024-03-02');
  await date.fill('2024-02-28');
  await expect(text).toHaveValue('Met @2024-02-28 12:15 after lunch\nCall @2024-03-02');
  await app.keyboard.press('Escape');
  await app.keyboard.press('ControlOrMeta+j');
  await expect(date).toHaveValue('2024-02-28');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expectOutline(app, 'Met @2024-02-28 12:15 after lunch\n  Call @2024-03-02');
});

test('a moment keeps its day separate from a web link on the next line', async ({ app }) => {
  const box = await moment(app);
  await box.getByLabel('What is on your mind?').fill('The show\nhttps://example.com/show');
  await box.getByLabel('Date of moment').fill('2024-02-29');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expectOutline(app, '[The show](https://example.com/show) @2024-02-29');
  await expect(app.locator('.rows .date')).toHaveAttribute('data-date', '2024-02-29');
});
