import { devices, type Page } from '@playwright/test';
import { expect, outlineOf, paste, synced, test } from './fixtures.ts';

/** Two days in the past: a server does not believe a device whose clock is ahead. */
const LAST = new Date().getFullYear() - 1;
const [TODAY, TOMORROW] = [`${LAST}-06-11`, `${LAST}-06-12`];

const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);
const box = (page: Page) => page.getByRole('dialog', { name: 'Close the day' });
const press = (page: Page, name: string | RegExp) => box(page).getByRole('button', { name, exact: true }).click();
const pressOnPage = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const step = (page: Page) => box(page).getByRole('heading');
const items = (page: Page) => box(page).locator('.entry .what > span');
const chosen = (page: Page) => box(page).locator('.entry[aria-pressed=true] .what > span');
const ask = (page: Page) => page.locator('.ask');
const line = (page: Page) => page.getByRole('button', { name: 'Close the day…' });
const said = (page: Page) => page.locator('.toast > span');

/** Moves the clock, and opens Today. */
async function at(page: Page, day: string, time: string) {
  await page.clock.setFixedTime(new Date(`${day}T${time}:00`));
  await go(page, '#/upcoming');
  await go(page, '#/today');
  await expect(page.locator('.page h1')).toHaveText('Today');
}

/** Fills an empty page with to-dos. */
async function todos(page: Page, ...all: string[]) {
  await page.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  await paste(page, all.map((text) => `[ ] ${text}`).join('\n'));
  await expect.poll(() => outlineOf(page)).toEqual(all);
}

/** A check-in and a question. */
async function track(page: Page) {
  await go(page, '#/journal');
  await page.getByRole('button', { name: 'Walk', exact: true }).click();
  await page.getByRole('button', { name: 'Grateful for', exact: true }).click();
}

test('the day is closed on a phone, one step after the other and without a network, and the three are on top in the morning', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.clock.setFixedTime(new Date(`${TODAY}T10:00:00`));
  await todos(phone, `Pay the dentist @${LAST}-06-09`, `Call Ana @${TODAY}`, `Water the plants @${TODAY} every week`, `Return the books @${TODAY}`,
    `Order firewood @${TODAY} 15:00`, `Read the contract @${TOMORROW}`, 'Slides for the meeting');
  await track(phone);
  await at(phone, TODAY, '16:30');
  await expect(ask(phone)).toHaveCount(0);
  await expect(line(phone)).toBeVisible();
  await at(phone, TODAY, '17:00');
  await expect(ask(phone).getByRole('heading')).toHaveText('Close the day?');
  await expect(line(phone)).toHaveCount(0);
  await synced(phone);
  await phone.context().setOffline(true);
  await phone.getByRole('button', { name: 'Begin', exact: true }).tap();

  await expect(step(phone)).toHaveText('What is left');
  await expect(step(phone)).toBeFocused();
  await expect(items(phone)).toHaveText(['Pay the dentist', 'Call Ana', 'Water the plants', 'Return the books']);
  await expect(box(phone)).toContainText('and 1 more');
  await box(phone).getByRole('checkbox', { name: 'Complete Pay the dentist' }).tap();
  await expect(said(phone)).toHaveText('Completed');
  await press(phone, 'Tomorrow: Order firewood');
  await expect(said(phone)).toHaveText('Moved to tomorrow');
  await press(phone, 'Another day: Call Ana');
  await phone.getByRole('dialog', { name: 'Date' }).getByRole('button', { name: /^Next week/ }).click();
  await press(phone, 'Skip it: Water the plants');
  await expect(said(phone)).toHaveText(/^Skipped\. Next: \w+, Jun 18$/);
  await press(phone, 'Let it go: Return the books');
  await expect(said(phone)).toHaveText('No date any more. It is still in Home');
  await expect(items(phone)).toHaveCount(0);
  await expect(box(phone)).toContainText('That was all of it.');
  // It can be taken back as long as one is here.
  await phone.locator('.toast').getByRole('button', { name: 'Undo' }).tap();
  await expect(items(phone)).toHaveText(['Return the books']);
  await press(phone, 'Let it go: Return the books');
  await press(phone, 'Next');
  await expect(phone.locator('.toast')).toHaveCount(0);

  // There is nothing in the inbox, so that is passed over. What was let go is not offered again.
  await expect(step(phone)).toHaveText('Three for tomorrow');
  await expect(step(phone)).toBeFocused();
  await expect(items(phone)).toHaveText(['Order firewood', 'Read the contract', 'Slides for the meeting']);
  await expect(chosen(phone)).toHaveCount(0);
  await press(phone, /^Slides/);
  await press(phone, /^Read/);
  await press(phone, /^Read/);
  await expect(chosen(phone)).toHaveText(['Slides for the meeting']);
  await press(phone, /^Read/);
  await box(phone).getByLabel('Something new for tomorrow').fill('Bake a cake 7am');
  await phone.keyboard.press('Enter');
  await expect(chosen(phone)).toHaveText(['Bake a cake', 'Read the contract', 'Slides for the meeting']);
  // Three are three.
  await expect(box(phone).getByRole('button', { name: /^Order/ })).toBeDisabled();
  await expect(box(phone).getByRole('textbox')).not.toBeEditable();
  expect(await box(phone).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await press(phone, 'Next');

  await expect(step(phone)).toHaveText('How was today?');
  await press(phone, 'Walk');
  await box(phone).getByRole('button', { name: /grateful for/ }).tap();
  await phone.getByRole('dialog', { name: 'Quick add' }).getByRole('textbox').fill('The long light');
  await phone.getByRole('button', { name: 'Add', exact: true }).tap();
  // The quick box was above it, and this is where one was.
  await expect(box(phone).locator('.written')).toContainText('The long light');
  await press(phone, 'Next');
  await expect(step(phone)).toHaveText('Done for today');
  await expect(box(phone)).toContainText('Tomorrow begins with Bake a cake, Read the contract and Slides for the meeting. The rest can wait.');
  await press(phone, 'Done');
  await expect(box(phone)).toHaveCount(0);
  await expect(ask(phone)).toHaveCount(0);
  await expect(line(phone)).toHaveCount(0);
  await phone.context().setOffline(false);
  await phone.reload();
  await expect(phone.locator('.page h1')).toHaveText('Today');
  await expect(ask(phone)).toHaveCount(0);

  await at(phone, TOMORROW, '07:00');
  await expect(phone.locator('.page section').first().locator('.what > span')).toHaveText(['Bake a cake', 'Order firewood', 'Read the contract', 'Slides for the meeting']);
  await expect(phone.locator('.page section .p1')).toHaveCount(3);
  await expect(ask(phone)).toHaveCount(0);
  await expect(line(phone)).toBeVisible();
  await at(phone, TOMORROW, '18:00');
  await expect(ask(phone).getByRole('heading')).toHaveText('Close the day?');
});

test('stopped in the middle, with the keyboard and before the evening: what was done stays, and it goes on with what is left', async ({ app }) => {
  await app.clock.setFixedTime(new Date(`${TODAY}T10:00:00`));
  await todos(app, `Call Ana @${TODAY}`, `Return the books @${TODAY}`);
  for (const text of ['A new lamp', 'A present for Sam']) {
    await app.keyboard.press('Control+j');
    await app.keyboard.type(text);
    await app.keyboard.press('Enter');
  }
  await at(app, TODAY, '15:00');
  await line(app).focus();
  await app.keyboard.press('Enter');
  await expect(step(app)).toBeFocused();
  // Round and round, and never to the page behind it.
  await app.keyboard.press('Shift+Tab');
  await expect(box(app).getByRole('button', { name: 'Next' })).toBeFocused();
  for (let i = 0; i < 4; i++) await app.keyboard.press('Tab');
  await expect(box(app).getByRole('button', { name: 'Another day: Call Ana' })).toBeFocused();
  await app.keyboard.press('Shift+Tab');
  await app.keyboard.press('Enter');
  // The keyboard goes on with the one that is there now.
  await expect(box(app).getByRole('button', { name: 'Tomorrow: Return the books' })).toBeFocused();
  await press(app, 'Next');
  await expect(step(app)).toHaveText('In the inbox');
  await expect(items(app)).toHaveText(['A present for Sam', 'A new lamp']);
  await press(app, 'Next');
  await expect(items(app)).toHaveText(['Call Ana', 'A present for Sam', 'A new lamp']);
  await press(app, /^Call Ana/);
  await box(app).getByRole('textbox').fill('Write to Kim');
  await app.keyboard.press('Escape');
  await expect(box(app)).toHaveCount(0);

  await at(app, TODAY, '17:30');
  await app.getByRole('button', { name: 'Begin', exact: true }).click();
  await expect(items(app)).toHaveText(['Return the books']);
  await press(app, 'Next');
  await press(app, 'Next');
  // Also what was typed, without Enter.
  await expect(chosen(app)).toHaveText(['Write to Kim', 'Call Ana']);
  await app.goBack();
  await expect(box(app)).toHaveCount(0);
  await expect(app.locator('.page h1')).toHaveText('Today');
  await pressOnPage(app, 'Not today');
  await expect(ask(app)).toHaveCount(0);
  await expect(line(app)).toBeVisible();
  await at(app, TOMORROW, '17:30');
  await pressOnPage(app, 'Don’t offer this');
  await expect(ask(app)).toHaveCount(0);
});

test('more than three that matter most: it says so, and one goes behind the others', async ({ app }) => {
  await app.clock.install({ time: new Date(`${TODAY}T16:58:00`) });
  await todos(app, ...['Bread', 'Cake', 'Soup', 'Tea'].map((t) => `${t} @${TOMORROW}`));
  for (const text of ['Bread', 'Cake', 'Soup', 'Tea']) {
    const row = app.locator('.outline .row').filter({ hasText: text });
    await row.locator('.line').hover();
    await row.locator('.more').click();
    await app.getByRole('menuitemradio', { name: 'Priority 1' }).click();
  }
  await go(app, '#/today');
  await expect(line(app)).toBeVisible();
  // The page is open when the evening comes, and nothing else draws it again.
  await synced(app);
  await app.context().setOffline(true);
  await app.clock.fastForward('03:00');
  await pressOnPage(app, 'Begin');
  await expect(step(app)).toHaveText('Three for tomorrow');
  await expect(box(app)).toContainText('4 have priority 1 for tomorrow already. Tap the one that matters least.');
  await press(app, /^Soup/);
  await expect(chosen(app)).toHaveText(['Bread', 'Cake', 'Tea']);
  await expect(box(app).getByRole('button', { name: /^Soup/ })).toBeDisabled();
  await press(app, 'Next');
  await expect(box(app)).toContainText('Tomorrow begins with Bread, Cake and Tea.');
});
