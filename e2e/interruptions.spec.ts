import type { Page } from '@playwright/test';
import { caretIn, expect, expectOutline, holdWrites, synced, test } from './fixtures.ts';

async function offline(page: Page) {
  await synced(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.context().setOffline(true);
  await expect(page.locator('.sync')).toHaveClass(/offline/);
}

test('a quick add survives going offline and reopening, and undo leaves the other device’s words alone', async ({ app, device }) => {
  const laptop = await device();
  for (const page of [app, laptop]) {
    await page.getByRole('link', { name: 'Inbox' }).press('Enter');
    await expect(page).toHaveURL(/#\/inbox$/);
  }
  const field = app.getByRole('dialog', { name: 'Quick add' }).getByRole('textbox');
  await app.keyboard.press('ControlOrMeta+j');
  await expect(field).toBeFocused();
  await app.keyboard.type('Get tickets');
  await app.keyboard.press('Enter');
  await expectOutline(laptop, 'Get tickets');
  await offline(app);
  await app.keyboard.press('ControlOrMeta+j');
  await expect(field).toBeFocused();
  await app.keyboard.type('Pack lunch');
  // Chromium suspends this tab as it would a page in the background.
  const session = await app.context().newCDPSession(app);
  await session.send('Page.setWebLifecycleState', { state: 'frozen' });
  await session.send('Page.setWebLifecycleState', { state: 'active' });
  await session.detach();
  await expect(field).toHaveValue('Pack lunch');
  await app.keyboard.press('Enter');
  const captured = 'Pack lunch\nGet tickets';
  await expectOutline(app, captured);
  await app.reload();
  await expectOutline(app, captured);
  await caretIn(app, 'Get tickets', 0);
  await app.keyboard.type('London: ');
  await caretIn(laptop, 'Get tickets');
  await laptop.keyboard.type(' for two');
  await synced(laptop);
  await app.context().setOffline(false);
  for (const page of [app, laptop]) await expectOutline(page, 'Pack lunch\nLondon: Get tickets for two');
  await app.keyboard.press('ControlOrMeta+z');
  for (const page of [app, laptop]) {
    await expectOutline(page, 'Pack lunch\nGet tickets for two');
    await synced(page);
    await page.reload();
    await expectOutline(page, 'Pack lunch\nGet tickets for two');
  }
});

async function stay(app: Page) {
  const dialog = app.waitForEvent('dialog');
  const load = app.evaluate(() => location.reload());
  const warning = await dialog;
  expect(warning.type()).toBe('beforeunload');
  await warning.dismiss();
  await load;
}

test('closing the day survives an offline restart at each step with double-size text', async ({ app, device }) => {
  const today = `${new Date().getFullYear() - 1}-06-11`;
  const evening = new Date(`${today}T19:00:00`);
  await app.clock.setFixedTime(evening);
  await app.getByRole('link', { name: 'Journal' }).click();
  await app.getByRole('button', { name: 'Walk', exact: true }).click();
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  for (const text of ['Call Ana today', 'Buy stamps']) {
    await app.keyboard.press('ControlOrMeta+j');
    await app.getByRole('dialog', { name: 'Quick add' }).getByRole('textbox').fill(text);
    await app.keyboard.press('Enter');
  }
  await app.getByRole('link', { name: 'Today' }).click();
  await offline(app);
  const close = app.getByRole('button', { name: 'Close the day…' });
  const box = app.getByRole('dialog', { name: 'Close the day' });
  const press = (name: string | RegExp) => box.getByRole('button', { name, exact: true }).click();
  const at = async (title: string) => {
    await expect(box.getByRole('heading')).toHaveText(title);
    await expect(box.getByRole('heading')).toBeFocused();
    expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  };
  const resume = async (title: string) => {
    await app.reload();
    await expect(app.locator('.page h1')).toHaveText('Today');
    await app.evaluate(() => document.documentElement.style.setProperty('--size', '32px'));
    await close.click();
    await at(title);
  };
  await resume('What is left');
  await press('Tomorrow: Call Ana');
  await expect(box).toContainText('That was all of it.');
  await resume('In the inbox');
  await press('Tomorrow: Buy stamps');
  await expect(box).toContainText('That was all of it.');
  await resume('Three for tomorrow');
  const priority = box.getByRole('button', { name: /^Call Ana/ });
  await priority.click();
  await expect(priority).toHaveAttribute('aria-pressed', 'true');
  await resume('Three for tomorrow');
  await expect(priority).toHaveAttribute('aria-pressed', 'true');
  await press('Next');
  await at('How was today?');
  // A read can keep the first check-in (creating the day and writing the note) waiting.
  await holdWrites(app);
  await press('Walk');
  await expect(box.getByRole('button', { name: 'Walk' })).toHaveAttribute('aria-pressed', 'true');
  await stay(app);
  await app.evaluate(() => { sessionStorage.release = 'yes'; });
  await expect.poll(() => app.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
  await resume('Three for tomorrow');
  await press('Next');
  await at('Done for today');
  await expect(box).toContainText('Tomorrow begins with Call Ana.');
  await app.reload();
  await expect(app.locator('.page h1')).toHaveText('Today');
  await expect(close).toHaveCount(0);
  await app.context().setOffline(false);
  await synced(app);
  const other = await device();
  await other.clock.setFixedTime(evening);
  await other.getByRole('link', { name: 'Today' }).click();
  await expect(other.getByRole('button', { name: 'Walk', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await other.clock.setFixedTime(new Date(`${today.slice(0, 4)}-06-12T08:00:00`));
  await other.locator('aside').getByRole('link', { name: 'Notes' }).click();
  await other.getByRole('link', { name: 'Today' }).click();
  await expect(other.locator('.page section .what > span')).toHaveText(['Call Ana', 'Buy stamps']);
  await expect(other.locator('.page section .p1')).toHaveCount(1);
});

test('a dismissed draft stays with its own destination, even after a different quick add', async ({ app }) => {
  const box = app.getByRole('dialog', { name: 'Quick add' });
  const field = box.getByRole('textbox');
  await app.keyboard.press('ControlOrMeta+j');
  await box.getByRole('radio', { name: 'Note' }).click();
  await field.fill('Unfinished note');
  await field.press('Escape');
  await app.getByRole('link', { name: 'Ideas' }).click();
  await app.keyboard.press('ControlOrMeta+j');
  await expect(field).toHaveValue('');
  await field.fill('Learn welding');
  await field.press('Enter');
  await expect(box).toHaveCount(0);
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  await app.keyboard.press('ControlOrMeta+j');
  await expect(field).toHaveValue('Unfinished note');
  await expect(box.getByRole('radio', { name: 'Note' })).toBeChecked();
  await field.fill('');
  await field.press('Escape');
  await app.keyboard.press('ControlOrMeta+j');
  await expect(field).toHaveValue('');
});

test('reload gives the writer a chance to keep unsubmitted words', async ({ app }) => {
  const saved = async () => {
    await app.evaluate(() => { sessionStorage.release = 'yes'; });
    await expect(app.getByRole('dialog')).toContainText('Draft saved on this device');
    await expect.poll(() => app.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
  };
  await app.keyboard.press('ControlOrMeta+j');
  const words = app.getByRole('dialog', { name: 'Quick add' }).getByRole('textbox');
  // A fast disk can finish the last keystroke before the reload.
  await holdWrites(app, 'meta');
  await words.pressSequentially('Buy lemons');
  await stay(app);
  await expect(words).toHaveValue('Buy lemons');
  await saved();
  await words.press('Enter');
  await synced(app);
  // Today offers Close the day only after noon.
  await app.clock.setFixedTime(new Date(`${new Date().getFullYear() - 1}-06-11T19:00:00`));
  await app.getByRole('link', { name: 'Today' }).click();
  await app.getByRole('button', { name: 'Close the day…' }).click();
  const box = app.getByRole('dialog', { name: 'Close the day' });
  await box.getByRole('button', { name: 'Next' }).click();
  const first = box.getByLabel('Something new for tomorrow');
  await holdWrites(app, 'meta');
  await first.pressSequentially('Buy oranges');
  await stay(app);
  await expect(first).toHaveValue('Buy oranges');
  await saved();
});

test('resume writing returns to the same character in this tab', async ({ app }) => {
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  await app.keyboard.type('Get tickets');
  await caretIn(app, 'Get tickets', 4);
  await app.getByRole('link', { name: 'Today' }).click();
  await app.getByRole('button', { name: 'Resume writing' }).click();
  await app.keyboard.type('train ');
  await expectOutline(app, 'Get train tickets');
});
