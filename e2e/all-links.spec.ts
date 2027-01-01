import { devices, type Page } from '@playwright/test';
import { addTo, fromText, link, moveTo, nodeLink, NOTES, openList, Outline, PRIVATE, searchLink } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, synced, test, write } from './fixtures.ts';

const open = (page: Page) => page.locator('aside').getByRole('button', { name: 'Links', exact: true });
const links = (page: Page) => page.getByRole('dialog', { name: 'Links', exact: true });
const web = 'https://rail.example/times?from=A&to=B#departures';

test('Links opens from the keyboard, stays inside the box and returns to the selected bullet', async ({ app }) => {
  const box = links(app);
  await open(app).press('Enter');
  await expect(box.getByRole('searchbox')).toBeFocused();
  await expect(box.getByRole('button', { name: 'Web', pressed: true })).toBeVisible();
  await expect(box).toContainText('No web links');
  await box.getByRole('button', { name: 'In this outline' }).press('Enter');
  await expect(box).toContainText('No links in this outline');
  await box.getByRole('button', { name: 'Close' }).focus();
  await app.keyboard.press('Tab');
  await expect(box.locator(':focus')).toHaveCount(1);
  await app.keyboard.press('Escape');
  await expect(open(app)).toBeFocused();
  await write(app, Array.from({ length: 70 }, (_, i) => 'Line ' + i + '.').join('\n'));
  await caretIn(app, 'Line 61.');
  await app.keyboard.press('Escape');
  const at = await app.evaluate(() => scrollY);
  expect(at).toBeGreaterThan(0);
  const before = app.url();
  await open(app).click();
  await box.getByRole('searchbox').fill('book');
  await app.keyboard.press('Escape');
  await expect(open(app)).toBeFocused();
  await expect(app).toHaveURL(before);
  await expect(bullet(app, 'Line 61.')).toHaveClass(/selected/);
  expect(await app.evaluate(() => scrollY)).toBe(at);
});

test('finds a note by label, host or path without visiting the site and keeps the whole address', async ({ app, server }) => {
  const o = new Outline();
  const made = addTo(o, NOTES, [{ text: 'Paris', children: [
    { text: 'Saturday', note: 'Take the early ' + link('Train', web), children: [] },
    { text: 'Sunday', note: 'https://museum.example', children: [] },
  ] }]);
  o.run(made.drafts);
  await exchange(o, app, server);
  await app.reload();
  await expect(bullet(app, 'Paris')).toBeVisible();
  const requests: string[] = [];
  app.on('request', (r) => { if (new URL(r.url()).hostname.endsWith('.example')) requests.push(r.url()); });
  await app.evaluate(() => { window.open = (url) => { document.body.dataset.opened = String(url); return null; }; });
  await open(app).click();
  const box = links(app);
  const input = box.getByRole('searchbox');
  const results = box.getByRole('listitem');
  await input.fill('PARIS');
  await expect(results).toHaveCount(2);
  for (const word of ['Train', 'rail.example', 'Saturday']) {
    await input.fill(word);
    await expect(results).toHaveCount(1);
    await expect(results).toContainText('Paris › Saturday');
    await expect(results).toContainText('Take the early Train');
  }
  expect(requests).toEqual([]);
  expect(await app.locator('body').getAttribute('data-opened')).toBeNull();
  await box.getByRole('button', { name: /Open.*Train/ }).click();
  await expect(app.locator('body')).toHaveAttribute('data-opened', web);
  await expect(box).toBeVisible();
  await box.getByRole('link', { name: /Open source/ }).press('Enter');
  await expect(app.locator('.title .text')).toHaveText('Saturday');
  await expect(app.getByRole('heading', { level: 1 })).toBeFocused();
});

test('a link can open in another tab, and becomes unavailable when its target moves to Private', async ({ app, server }) => {
  const o = new Outline();
  const target = addTo(o, NOTES, fromText('Original title'));
  o.run(target.drafts);
  const id = target.ids[0]!;
  const search = searchLink('platform #1', id);
  const from = addTo(o, NOTES, [{
    text: 'Trip', note: link('Tickets', nodeLink(id)) + ' and ' + link('Departures', search), children: [],
  }]);
  o.run(from.drafts);
  await exchange(o, app, server);
  await app.reload();
  await expect(bullet(app, 'Trip')).toBeVisible();
  await open(app).click();
  const box = links(app);
  await box.getByRole('button', { name: 'In this outline' }).click();
  const tickets = box.getByRole('link', { name: /Open link.*Tickets/ });
  await expect(box.getByRole('link', { name: /Open link.*Departures/ })).toHaveAttribute('href', search);
  const [tab] = await Promise.all([app.context().waitForEvent('page'), tickets.click({ modifiers: ['ControlOrMeta'] })]);
  await expect(tab.locator('.title .text')).toHaveText('Original title');
  await tab.close();
  await expect(box).toBeVisible();
  o.run([...openList(o, PRIVATE), ...moveTo(o, [id], PRIVATE, null)]);
  o.run([{ t: 'text', id, f: 'text', base: 'Original title', v: 'Secret name' }]);
  await exchange(o, app, server);
  await expect(box.getByText('Unavailable')).toHaveCount(2);
  await expect(tickets).toHaveCount(0);
  await expect(box).not.toContainText('Secret name');
  await box.getByRole('link', { name: /Open source/ }).first().click();
  await expect(app.locator('.title .text')).toHaveText('Trip');
});

test('a narrow phone opens Links for the first time offline and Back returns to the menu', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 600 }, colorScheme: 'dark' });
  await write(phone, 'See ' + web);
  await synced(phone);
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await phone.context().setOffline(true);
  await phone.reload();
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '24px'));
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await open(phone).tap();
  const box = links(phone);
  const source = box.getByRole('link', { name: /Open source/ });
  await expect(source).toBeVisible();
  expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(await source.evaluate((el) => Math.min(el.clientWidth, el.clientHeight))).toBeGreaterThanOrEqual(44);
  await phone.goBack();
  await expect(box).toHaveCount(0);
  await expect(open(phone)).toBeFocused();
  await open(phone).tap();
  await source.tap();
  await expect(phone.getByRole('dialog')).toHaveCount(0);
  await expect(phone.locator('.title .text')).toHaveText('See ' + web);
  await expect(phone.getByRole('heading', { level: 1 })).toBeFocused();
});

test('a long list loads in sections, filters beyond them and closes on sign-out', async ({ app }) => {
  await write(app, Array.from({ length: 90 }, (_, i) => 'Day ' + i + ' ' + web).join('\n'));
  await synced(app);
  await open(app).click();
  const box = links(app);
  await expect(box.getByRole('status')).toHaveText('90 links');
  const last = box.getByRole('link', { name: /Open source Day 89/ });
  await expect(last).toHaveCount(0);
  await box.getByRole('button', { name: 'Show more' }).click();
  await expect(last).toBeVisible();
  await last.press('ControlOrMeta+f');
  await expect(box.getByRole('searchbox')).toBeFocused();
  await app.keyboard.type('Day 89');
  await expect(box.getByRole('listitem')).toHaveCount(1);
  await expect(last).toBeVisible();
  await app.route('**/api/sync', (r) => r.fulfill({ status: 401, json: { error: 'Not signed in' } }));
  await app.evaluate(() => dispatchEvent(new Event('online')));
  await expect(app.getByText('This device is signed out.')).toBeVisible();
  await expect(box).toHaveCount(0);
});

test('Links leaves Add a page within reach on a short phone', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 568 } });
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  const add = phone.locator('aside').getByRole('button', { name: 'Add a page…' });
  // A sticky footer can cover a button that is inside the viewport, even after Tab puts focus on it.
  for (const button of [open(phone), add]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    expect(await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
  }
  await add.tap();
  await expect(phone.getByRole('dialog', { name: 'Add a page' })).toBeVisible();
});
