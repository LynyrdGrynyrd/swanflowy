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
  await part(app, 'Links');
  const box = app.getByLabel('Look up what a page is called');
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  await app.reload();
  await part(app, 'Links');
  await expect(app.locator('.part .part').filter({ hasText: 'Links' }).locator('summary small')).toHaveText('Off');
});

test('tags and a line about each page: with a key from OpenAI, and only when that is switched on', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Links');
  const box = app.getByLabel('Add a tag and a line about it');
  await expect(box).toBeDisabled();
  // Before that is turned on, it says what is sent, and to whom.
  await expect(app.locator('.part .part').filter({ hasText: 'Links' }).locator('p').last()).toContainText('the words of the page, and nothing else, go to OpenAI');
  await app.getByRole('button', { name: 'Add a key' }).click();
  await app.getByLabel('Key from OpenAI').fill('k-123');
  await app.locator('form', { has: app.getByLabel('Key from OpenAI') }).getByRole('button', { name: 'Save' }).click();
  await expect(box).toBeEnabled();
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(box).toBeChecked();
  await app.getByLabel('Look up what a page is called').click();
  await expect(box).toBeDisabled();
  await expect(box).not.toBeChecked();

  // What it writes is an ordinary tag and note, which Ideas shows.
  await share(app, '- [?] [Bread](https://example.com/bread) #food\n  > How to bake with little yeast and much time.', 'idea');
  await add(app);
  await app.evaluate(() => { location.hash = '#/ideas'; });
  await expect(app.locator('.entry small')).toHaveText('example.com  ·  How to bake with little yeast and much time.');
  await app.getByRole('group', { name: 'Tags' }).getByRole('button', { name: '#food' }).click();
  await expect.poll(() => entries(app)).toEqual(['Bread #food']);
});

test('a server that knows nothing of titles has no switch for it', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.route('**/api/services', (route) => route.fulfill({ status: 404, json: { error: 'Not found' } }));
  await phone.evaluate(() => { location.hash = '#/settings'; });
  await part(phone, 'Voice notes');
  await synced(phone);
  await expect(phone.getByRole('heading', { name: 'Links' })).toHaveCount(0);
});
