import { devices, type Page } from '@playwright/test';
import { expect, menu, outlineOf, synced, test, write } from './fixtures.ts';

const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
const side = (page: Page, name: string) => page.locator('aside').getByRole('link', { name, exact: true });
const ask = (page: Page) => page.locator('.ask');
/** All of it in the past: a server does not believe a device whose clock is ahead. */
const LAST = new Date().getFullYear() - 1;
/** Moves the clock, and opens Today. */
async function on(page: Page, day: string) {
  await page.clock.setFixedTime(new Date(`${day}T10:00:00`));
  await go(page, '#/upcoming');
  await go(page, '#/today');
  await expect(page.locator('.page h1')).toHaveText('Today');
}
const trimmed = async (page: Page) => (await outlineOf(page)).map((l) => l.trim());

test('a new year for goals and values: offered on Today, one after the other, and taken back in one step', async ({ app, device }) => {
  await app.clock.setFixedTime(new Date(`${LAST - 1}-10-05T10:00:00`));
  for (const [name, text] of [['Goals', 'Run 10 km'], ['Values', 'Patience']] as const) {
    await press(app, 'Add a page…');
    await press(app, new RegExp(`^${name}`));
    await app.locator('.outline .row').nth(1).locator('.text').click();
    await app.keyboard.type(text);
  }
  await on(app, `${LAST - 1}-12-25`);
  await expect(ask(app)).toHaveCount(0);
  await on(app, `${LAST - 1}-12-28`);
  await expect(ask(app).getByRole('heading')).toHaveText(`Goals for ${LAST}?`);
  // Goals are new ones, values change a little.
  await expect(ask(app).locator('.buttons button')).toHaveText(['Begin empty', 'Begin with a copy', 'Not this year']);
  await press(app, 'Begin empty');
  await expect(app.locator('.title .text')).toHaveText('Goals');
  await expect.poll(() => trimmed(app)).toEqual(['Mine', '', 'Ours', '', `+ ${LAST - 1}`]);
  await press(app, 'Undo');
  await expect.poll(() => trimmed(app)).toEqual(['Mine', 'Run 10 km', 'Ours', '']);

  // The same from the menu, where it is not there a second time.
  await app.locator('.title .more').click();
  await app.getByRole('menuitem', { name: 'Start a new year' }).click();
  await expect(app.getByRole('dialog', { name: 'Start a new year' })).toContainText(`goes under ${LAST - 1}, folded`);
  await press(app, 'Begin empty');
  await expect.poll(() => trimmed(app)).toEqual(['Mine', '', 'Ours', '', `+ ${LAST - 1}`]);
  await app.locator('.title .more').click();
  await expect(app.getByRole('menuitem', { name: 'Share as a file' })).toBeVisible();
  await expect(app.getByRole('menuitem', { name: 'Start a new year' })).toHaveCount(0);
  await app.keyboard.press('Escape');

  // The next one, on a phone and in the new year.
  await synced(app);
  const phone = await device(devices['Pixel 7']);
  await on(phone, `${LAST}-01-03`);
  await expect(ask(phone).getByRole('heading')).toHaveText(`Values for ${LAST}?`);
  await expect(ask(phone).locator('.buttons button')).toHaveText(['Begin with a copy', 'Begin empty', 'Not this year']);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await press(phone, 'Begin with a copy');
  await expect.poll(() => trimmed(phone)).toEqual(['Mine', 'Patience', 'Ours', '', `+ ${LAST - 1}`]);
  await on(phone, `${LAST}-01-04`);
  await expect(ask(phone)).toHaveCount(0);
});

test('a moment with someone who was quiet for a month: written in one tap, not today, or not asked at all', async ({ app }) => {
  await app.clock.setFixedTime(new Date(`${LAST}-03-01T10:00:00`));
  for (const name of ['Kim', 'Sam']) {
    await press(app, 'Add a page…');
    await app.getByLabel('Moments').fill(name);
    await app.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
    await expect(app.locator('.title .text')).toHaveText(name);
  }
  await on(app, `${LAST}-03-20`);
  await expect(ask(app)).toHaveCount(0);
  await on(app, `${LAST}-04-05`);
  await expect(ask(app).getByRole('heading')).toHaveText('A moment with Kim?');
  await press(app, 'Not today');
  await expect(ask(app)).toHaveCount(0);
  await app.reload();
  await expect(app.locator('.page h1')).toHaveText('Today');
  await expect(ask(app)).toHaveCount(0);

  await on(app, `${LAST}-04-06`);
  await press(app, 'Write one down');
  await expect(app.getByRole('dialog', { name: 'Quick add' })).toContainText('Goes to Kim');
  await app.keyboard.type('First tooth');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.locator('.toast')).toContainText('Added to Kim');
  // One a day. The next day it is about who comes next.
  await expect(ask(app)).toHaveCount(0);
  await on(app, `${LAST}-04-07`);
  await press(app, 'Don’t ask about Sam');
  await expect(ask(app)).toHaveCount(0);
  await on(app, `${LAST}-04-08`);
  await expect(ask(app)).toHaveCount(0);
  // It can be turned on again where the moments are.
  await side(app, 'Sam').click();
  await expect(app.locator('.keep')).toContainText('Today does not ask about Sam');
  await press(app, 'Ask again');
  await expect(app.locator('.keep')).not.toContainText('Today does not ask');
  await side(app, 'Today').click();
  await expect(ask(app).getByRole('heading')).toHaveText('A moment with Sam?');
});

test('on this day: what was written in earlier years, below the to-dos of today', async ({ app }) => {
  const wrote = async (day: string, text: string) => {
    await on(app, day);
    await press(app, /^Write (more )?about today…$/);
    await app.keyboard.type(text);
    await app.keyboard.press('ControlOrMeta+Enter');
    await expect(app.locator('.about .written')).toContainText(text.split('\n')[0]!);
  };
  await wrote(`${LAST - 3}-09-10`, 'The first apples');
  await wrote(`${LAST - 1}-09-10`, 'Rain\nSoup\nEarly to bed');
  await wrote(`${LAST}-09-09`, 'Another day');
  await expect(ask(app)).toHaveCount(0);
  await go(app, '#/');
  await write(app, `Call Ana @${LAST}-09-10`);
  await on(app, `${LAST}-09-10`);
  await expect(ask(app).getByRole('heading')).toHaveText('On this day');
  await expect(ask(app).locator('.written')).toHaveText(['A year agoRainSoupand 1 more', '3 years agoThe first apples']);
  // The to-dos come first, then the journal of today, then this.
  expect(await app.evaluate(() => [...document.querySelectorAll('.entry, .about, .ask')].map((el) => el.classList[0]))).toEqual(['entry', 'about', 'ask']);
  await ask(app).getByText('The first apples').click();
  await expect(app.locator('.title .text')).toContainText(`September 10, ${LAST - 3}`);
});

test('the day is planned in the morning, around what the week is for, when nobody did that the evening before', async ({ app }) => {
  const DAY = `${LAST}-05-12`;
  const at = async (time: string) => {
    await app.clock.setFixedTime(new Date(`${DAY}T${time}:00`));
    await go(app, '#/upcoming');
    await go(app, '#/today');
    await expect(app.locator('.page h1')).toHaveText('Today');
  };
  const plan = app.getByRole('button', { name: 'Plan the day…' });
  const blocks = app.locator('.appointments li');
  await app.clock.setFixedTime(new Date(`${DAY}T06:00:00`));
  await write(app, `
    Plans
      Plan the week @${DAY} every week
      This week
        Finish the slides
        Paint the door
    Call Ana @${DAY}`);
  await at('08:00');
  await expect(app.getByRole('button', { name: 'Close the day…' })).toHaveCount(0);
  await plan.click();
  await expect(app.locator('.title .text')).toHaveText('Plan');
  await expect(app.getByRole('list', { name: 'What is there already' }).getByRole('listitem')).toHaveText(['Today Plan the week, Call Ana', 'This week Finish the slides, Paint the door']);
  // Nothing was written yet, so it is still offered.
  await at('08:10');
  await plan.click();
  await expect(app.locator('.rows > .row')).toHaveCount(1);
  await app.locator('.rows .text').click();
  await app.keyboard.type('11-12 Mail');
  await app.keyboard.press('Enter');
  await app.keyboard.type('9-10:30 Report');
  const preview = app.getByRole('list', { name: 'What is there already' });
  await expect(preview).toContainText('9:00 AM to 10:30 AM');
  const show = app.getByRole('link', { name: 'View on Today' });
  await show.click();
  await expect(blocks).toHaveText(['9:00 AMReport until 10:30 AM', '11:00 AMMail until 12:00 PM']);
  await at('08:20');
  await expect(blocks).toHaveText(['9:00 AMReport until 10:30 AM', '11:00 AMMail until 12:00 PM']);
  await expect(plan).toHaveCount(0);
  // They step back when they are over.
  await at('10:30');
  await expect(app.locator('.appointments .over')).toHaveText(['9:00 AMReport until 10:30 AM']);
  // Crossed out they are gone, but in the afternoon it is too late to begin.
  await blocks.first().getByRole('link').click();
  for (const text of ['Report', 'Mail']) await menu(app, text, 'Complete');
  await at('11:59');
  await expect(blocks).toHaveCount(0);
  await expect(plan).toBeVisible();
  await at('12:00');
  await expect(app.getByRole('button', { name: 'Close the day…' })).toBeVisible();
  await expect(plan).toHaveCount(0);
});
