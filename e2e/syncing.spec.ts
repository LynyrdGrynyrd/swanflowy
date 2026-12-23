import { devices } from '@playwright/test';
import { caretIn, expect, expectOutline, outlineOf, PASSWORD, synced, test, write } from './fixtures.ts';

test('first visit: setup code, password, and signing in again', async ({ page, server }) => {
  await page.goto(server.url);
  await page.getByLabel('Setup code').fill('AAAA-AAAA-AAAA');
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('alert')).toContainText('not right');
  await page.getByLabel('Setup code').fill(server.code.toLowerCase());
  await page.getByRole('button', { name: 'Start' }).click();
  await write(page, 'Secret plan');
  await synced(page);
  await page.locator('aside').getByText('Settings').click();
  await page.getByRole('button', { name: 'Sign out here' }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.welcome')).toBeVisible();
  await page.getByLabel(/password/i).fill('wrong password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong password');
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expectOutline(page, 'Secret plan');
});

test('two devices see each other’s edits within a moment', async ({ app, device }) => {
  const other = await device();
  await write(app, `
    Shared
      One
  `);
  await expectOutline(other, `
    Shared
      One
  `);
  await caretIn(other, 'One');
  await other.keyboard.press('Enter');
  await other.keyboard.type('Two');
  await expectOutline(app, `
    Shared
      One
      Two
  `);
  // Both type in the same bullet at once; neither loses anything.
  await synced(app);
  await caretIn(app, 'One', 0);
  await caretIn(other, 'One');
  await Promise.all([app.keyboard.type('Left ', { delay: 40 }), other.keyboard.type(' right', { delay: 40 })]);
  for (const page of [app, other]) {
    await expect.poll(async () => (await outlineOf(page))[1]).toMatch(/Left/);
    await expect.poll(async () => (await outlineOf(page))[1]).toMatch(/right/);
  }
  expect(await outlineOf(app)).toEqual(await outlineOf(other));
});

test('works offline, starts offline, and catches up', async ({ app, device, server }) => {
  const other = await device();
  await write(app, `
    List
      Base
  `);
  await expectOutline(other, `
    List
      Base
  `);
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await caretIn(app, 'Base');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Written offline');
  await app.reload();
  await expectOutline(app, `
    List
      Base
      Written offline
  `);
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await caretIn(other, 'Base');
  await other.keyboard.type(' camp');
  await synced(other);
  await app.context().setOffline(false);
  for (const page of [app, other]) {
    await expectOutline(page, `
      List
        Base camp
        Written offline
    `);
  }
  await server.stop();
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await caretIn(app, 'List');
  await app.keyboard.type(' x');
  await server.start();
  await expect.poll(async () => (await outlineOf(other))[0], { timeout: 20_000 }).toBe('List x');
});

test('two tabs of one browser stay the same, also without a connection', async ({ app }) => {
  await write(app, 'One');
  await synced(app);
  const tab = await app.context().newPage();
  await tab.goto(app.url());
  await expectOutline(tab, 'One');
  await app.context().setOffline(true);
  await caretIn(app, 'One');
  await app.keyboard.type(' two');
  await expectOutline(tab, 'One two');
  await caretIn(tab, 'One');
  await tab.keyboard.press('Enter');
  await tab.keyboard.type('three');
  await expectOutline(app, `
    One two
    three
  `);
  await app.close();
  await tab.context().setOffline(false);
  await synced(tab);
  await tab.reload();
  await expectOutline(tab, `
    One two
    three
  `);
});

test('a phone: touch, toolbar, long texts fit', async ({ device }) => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
  const phone = await device({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  await write(phone, `
    Groceries
      Milk
      Some very long text that has to wrap around on the narrow screen of a phone, with averyveryveryverylongwordwithoutanyspacesinitwhatsoever
    Work
  `);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await phone.locator('.text', { hasText: 'Work' }).tap();
  await phone.getByRole('button', { name: 'Indent', exact: true }).tap();
  await expect.poll(async () => (await outlineOf(phone)).at(-1)).toBe('  Work');
  await phone.getByRole('button', { name: 'Move up' }).tap();
  await expect.poll(async () => (await outlineOf(phone)).indexOf('  Work')).toBe(2);
  await phone.getByRole('button', { name: 'Complete' }).tap();
  await expect.poll(async () => (await outlineOf(phone))[2]).toBe('  x Work');
  await phone.getByRole('button', { name: 'Undo' }).tap();
  await expect.poll(async () => (await outlineOf(phone))[2]).toBe('  Work');
  await phone.locator('.text', { hasText: 'Milk' }).evaluate((el) => el.blur());
  await phone.getByRole('button', { name: 'Collapse' }).tap();
  await expectOutline(phone, '+ Groceries');
  await phone.getByRole('button', { name: 'Menu' }).tap();
  await phone.locator('aside').getByText('Dates').tap();
  await expect(phone.locator('aside')).not.toBeInViewport();
  await expect(phone.locator('.page')).toBeVisible();
});

test('the page is locked down', async ({ page, server }) => {
  const answer = await page.request.get(server.url);
  const policy = answer.headers()['content-security-policy'] ?? '';
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect((await page.request.post(`${server.url}/api/sync`, { data: {}, headers: { 'x-swanflowy': '1' } })).status()).toBe(401);
});
