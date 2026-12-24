import { devices } from '@playwright/test';
import { expect, expectOutline, part, synced, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

const entries = (page: Page) => page.locator('.entry .what > span').allTextContents();
const box = (page: Page) => page.getByLabel('What is on your mind?');

/** What another app shares arrives like this in the browser, and in the Android app with the same words. */
const share = async (page: Page, text: string, as = 'note') => {
  await page.evaluate(([as, text]) => { location.hash = `#/add?as=${as}&text=${encodeURIComponent(text!)}`; }, [as, text]);
  await expect(box(page)).toHaveValue(text);
};
const add = (page: Page) => page.getByRole('button', { name: 'Add', exact: true }).click();

test('many links at once are each an idea, and none is there twice', async ({ app }) => {
  await share(app, '1. https://www.example.com/pumps\n2. https://example.org/boats');
  await expect(app.getByRole('radio', { name: 'Idea' })).toBeChecked();
  await add(app);
  await expect(app.locator('.toast')).toContainText('Added 2 to Ideas');
  await share(app, 'About welding\nhttps://example.net/welding');
  await add(app);
  await share(app, 'https://example.org/boats\nhttps://example.net/welding\nhttps://example.com/new');
  await add(app);
  await expect(app.locator('.toast')).toContainText('Added to Ideas. 2 were there already');

  await app.evaluate(() => { location.hash = '#/ideas'; });
  await expect.poll(() => entries(app)).toEqual(['https://example.com/new', 'About welding', 'https://www.example.com/pumps', 'https://example.org/boats']);
  // The site is shown when the title doesn't say it, and the page is one tap away.
  const welding = app.locator('.entry').filter({ hasText: 'About welding' });
  await expect(welding.locator('small')).toContainText('example.net');
  await expect(welding.getByRole('link', { name: 'Open the page of About welding' })).toHaveAttribute('href', 'https://example.net/welding');

  await share(app, 'https://example.net/welding');
  await add(app);
  await expect(app.locator('.toast')).toContainText('That is in Ideas already');
  await app.getByRole('button', { name: 'Show' }).click();
  await expect(app.locator('.title .text')).toHaveText('[About welding](https://example.net/welding)');

  await app.evaluate(() => { location.hash = '#/ideas'; });
  await app.getByRole('button', { name: 'Add idea' }).click();
  await app.keyboard.type('a small boat #outdoors');
  await app.keyboard.press('Enter');
  await expect.poll(() => entries(app)).toHaveLength(5);
  await app.getByRole('group', { name: 'Tags' }).getByRole('button', { name: 'Links' }).click();
  await expect.poll(() => entries(app)).toHaveLength(4);
});

test('a link can still be a note, and words with a link stay what they are', async ({ app }) => {
  await share(app, 'About welding\nhttps://example.net/welding');
  await app.getByRole('radio', { name: 'Note' }).click();
  await add(app);
  await expect(app.locator('.toast')).toContainText('Added to Notes');
  await share(app, 'Ask Kim\nabout this\nhttps://example.net/welding', 'todo');
  await expect(app.getByRole('radio', { name: 'To-do' })).toBeChecked();
  await app.keyboard.press('Escape');
  await app.evaluate(() => { location.hash = '#/notes'; });
  await expectOutline(app, '    [About welding](https://example.net/welding)');
});

test('looking up titles can be switched off', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Titles of links');
  const box = app.getByLabel('Look up what a page is called');
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  await app.reload();
  await expect(app.locator('.part').filter({ hasText: 'Titles of links' }).locator('summary small')).toHaveText('Off');
});

test('a server that knows nothing of titles has no switch for it', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.route('**/api/services', (route) => route.fulfill({ status: 404, json: { error: 'Not found' } }));
  await phone.evaluate(() => { location.hash = '#/settings'; });
  await expect(phone.getByRole('heading', { name: 'Voice notes' })).toBeVisible();
  await synced(phone);
  await expect(phone.getByRole('heading', { name: 'Titles of links' })).toHaveCount(0);
});
