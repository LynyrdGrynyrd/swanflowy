import { devices, type Locator, type Page } from '@playwright/test';
import { addTo, fromText, INBOX, mirror, NOTES, Outline } from '@swanflowy/core';
import { exchange, expect, outlineOf, paste, synced, test } from './fixtures.ts';

/** Two days in the past: a server does not believe a device whose clock is ahead. */
const LAST = new Date().getFullYear() - 1;
const [TODAY, TOMORROW] = [`${LAST}-06-11`, `${LAST}-06-12`];

const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);
const box = (page: Page) => page.getByRole('dialog', { name: 'Close the day' });
const press = (page: Page, name: string | RegExp) => box(page).getByRole('button', { name, exact: true }).click();
const step = (page: Page) => box(page).getByRole('heading');
const items = (page: Page) => box(page).locator('.entry .what > span');
const chosen = (page: Page) => box(page).locator('.entry[aria-pressed=true] .what > span');
const line = (page: Page) => page.getByRole('button', { name: 'Close the day…' });
/** In the evening it stands out. */
const isTime = (page: Page) => expect(line(page)).toHaveAttribute('data-now');
const isNotTime = (page: Page) => expect(line(page)).not.toHaveAttribute('data-now');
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
  await page.getByRole('button', { name: 'New check-in' }).click();
  await page.getByRole('button', { name: 'Grateful for', exact: true }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
}

test('the day is closed on a phone, one step after the other and without a network, and the three are on top in the morning', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.clock.setFixedTime(new Date(`${TODAY}T10:00:00`));
  await todos(phone, `Pay the dentist @${LAST}-06-09`, `Call Ana @${TODAY}`, `Water the plants @${TODAY} every week`, `Return the books @${TODAY}`,
    `Order firewood @${TODAY} 15:00`, `Read the contract @${TOMORROW}`, 'Slides for the meeting');
  await track(phone);
  await at(phone, TODAY, '16:30');
  await isNotTime(phone);
  await at(phone, TODAY, '17:00');
  await isTime(phone);
  await synced(phone);
  await phone.context().setOffline(true);
  await line(phone).tap();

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
  await expect(said(phone)).toHaveText('No date any more. It is still in Notes');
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
  await expect(line(phone)).toHaveCount(0);
  await phone.context().setOffline(false);
  await phone.reload();
  await expect(phone.locator('.page h1')).toHaveText('Today');
  await expect(line(phone)).toHaveCount(0);
  // Another device sees that the three are chosen.
  const laptop = await device();
  await at(laptop, TODAY, '20:00');
  await expect(laptop.getByRole('button', { name: 'Add to-do' })).toBeVisible();
  await isNotTime(laptop);

  await at(phone, TOMORROW, '07:00');
  await expect(line(phone)).toHaveCount(0);
  await expect(phone.locator('.page section').first().locator('.what > span')).toHaveText(['Bake a cake', 'Order firewood', 'Read the contract', 'Slides for the meeting']);
  await expect(phone.locator('.page section .p1')).toHaveCount(3);
  await at(phone, TOMORROW, '18:00');
  await isTime(phone);
});

test('tomorrow is planned after that, without a network, and is on Today in the morning', async ({ device }) => {
  const [phone, laptop] = [await device(devices['Pixel 7']), await device()];
  await phone.clock.setFixedTime(new Date(`${TODAY}T10:00:00`));
  await todos(phone, `Read the contract @${TOMORROW}`, `Call Ana @${TOMORROW} 15:00`);
  await track(phone);
  await synced(phone);
  const toTheEnd = async (page: Page) => {
    await at(page, TODAY, '20:00');
    await line(page).click();
    for (const name of ['Three for tomorrow', 'How was today?']) {
      await expect(step(page)).toHaveText(name);
      await press(page, 'Next');
    }
    await expect(step(page)).toHaveText('Done for today');
  };
  // Nobody has to. Then there is nothing of it.
  await toTheEnd(laptop);
  await press(laptop, 'Done');
  await go(laptop, `#/${TOMORROW}`);
  await expect(laptop.locator('.title .text')).toContainText('June 12');
  expect(await outlineOf(laptop)).toEqual([]);
  // Nor is there anything to check in on a day that did not begin.
  await expect(laptop.getByRole('group', { name: 'Check-ins' })).toHaveCount(0);

  await phone.context().setOffline(true);
  await toTheEnd(phone);
  await press(phone, 'Plan tomorrow…');
  await expect(box(phone)).toHaveCount(0);
  await expect(phone.locator('.title .text')).toHaveText('Plan');
  await expect(phone.getByRole('list', { name: 'What is there already' }).getByRole('listitem')).toHaveText(['Tomorrow Call Ana 3:00 PM, Read the contract']);
  // One line is there to write on.
  await expect(phone.locator('.rows > .row')).toHaveCount(1);
  await phone.locator('.rows .text').tap();
  await phone.keyboard.type('9-10:30 Report');
  await phone.keyboard.press('Enter');
  await phone.keyboard.type('Something small');
  // Back, and into the plan again: there is one.
  await phone.goBack();
  await go(phone, `#/${TOMORROW}`);
  await expect.poll(() => outlineOf(phone)).toEqual(['Plan', '  9-10:30 Report', '  Something small']);

  await at(phone, TOMORROW, '07:00');
  const blocks = (page: Page) => page.locator('.appointments li');
  await expect(blocks(phone)).toHaveText(['9:00 AMReport until 10:30 AM']);
  await expect(phone.getByRole('button', { name: 'Plan the day…' })).toHaveCount(0);
  await phone.context().setOffline(false);
  await synced(phone);
  await at(laptop, TOMORROW, '07:00');
  await expect(blocks(laptop)).toHaveText(['9:00 AMReport until 10:30 AM']);
  // The day changes: a tap on a block is where to change it.
  await blocks(laptop).getByRole('link', { name: /^Report/ }).click();
  await expect(laptop.locator('.title .text')).toHaveText('Plan');
  const preview = laptop.getByRole('list', { name: 'What is there already' }).getByRole('listitem');
  await expect(preview).toHaveText(['Today 9:00 AM to 10:30 AM · Call Ana 3:00 PM, Read the contract']);
  // What is added there is another line, and not a to-do. Each line is one.
  await laptop.keyboard.press('ControlOrMeta+j');
  await laptop.keyboard.type('11-12 Mail');
  await laptop.keyboard.press('Shift+Enter');
  await laptop.keyboard.type('2-3 Slides');
  await laptop.keyboard.press('ControlOrMeta+Enter');
  await expect(said(laptop)).toHaveText('Added to Plan');
  await expect(preview).toHaveText(['Today 9:00 AM to 10:30 AM, 11:00 AM to 12:00 PM, 2:00 PM to 3:00 PM · Call Ana 3:00 PM, Read the contract']);
  await go(laptop, '#/today');
  await expect(blocks(laptop)).toHaveText(['9:00 AMReport until 10:30 AM', '11:00 AMMail until 12:00 PM', '2:00 PMSlides until 3:00 PM']);
  // In the journal it is not something that happened.
  await go(laptop, '#/journal');
  await expect(laptop.locator('.journal')).toBeVisible();
  await expect(laptop.locator('main')).not.toContainText('Plan');
});

test('stopped in the middle, with the keyboard and before the evening: what was done stays, and it goes on with what is left', async ({ app }) => {
  await app.clock.setFixedTime(new Date(`${TODAY}T10:00:00`));
  await todos(app, `Call Ana @${TODAY}`, `Return the books @${TODAY}`);
  for (const text of ['A new lamp', 'A present for Sam']) {
    await app.keyboard.press('ControlOrMeta+j');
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
  await line(app).click();
  await expect(items(app)).toHaveText(['Return the books']);
  await press(app, 'Next');
  await press(app, 'Next');
  // Also what was typed, without Enter.
  await expect(chosen(app)).toHaveText(['Write to Kim', 'Call Ana']);
  await app.goBack();
  await expect(box(app)).toHaveCount(0);
  await expect(app.locator('.page h1')).toHaveText('Today');
  await isTime(app);
});

test('closing the day can file an Inbox note and a mirror without moving its original', async ({ device, server }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 568 } });
  const o = new Outline();
  const notes = addTo(o, NOTES, fromText('Kitchen\nA recipe'));
  o.run(notes.drafts);
  const [kitchen, recipe] = notes.ids;
  const note = addTo(o, INBOX, fromText('New oven'));
  o.run(note.drafts);
  const copy = mirror(o, recipe!, INBOX, null);
  o.run(copy.drafts);
  await exchange(o, phone, server);
  await phone.reload();
  await at(phone, TODAY, '17:30');
  await isTime(phone);
  await line(phone).tap();
  await expect(step(phone)).toHaveText('In the inbox');
  await expect(items(phone)).toHaveText(['A recipe', 'New oven']);
  expect(await box(phone).locator('.step').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const picker = phone.getByRole('combobox', { name: 'Move to…' });
  await press(phone, 'Move to…: A recipe');
  await expect(picker).toBeFocused();
  await phone.keyboard.press('Escape');
  await expect(items(phone)).toHaveText(['A recipe', 'New oven']);

  for (const text of ['A recipe', 'New oven']) {
    await press(phone, 'Move to…: ' + text);
    await picker.fill('Kitchen');
    await phone.getByRole('option', { name: /^Kitchen/ }).tap();
    await expect(items(phone).filter({ hasText: text })).toHaveCount(0);
  }
  await expect(box(phone)).toContainText('That was all of it.');
  await press(phone, 'Stop here');
  await synced(phone);
  await exchange(o, phone, server);
  expect(o.children(INBOX)).toEqual([]);
  expect(o.get(recipe!)!.parent).toBe(NOTES);
  expect(o.get(copy.id)).toMatchObject({ parent: kitchen, mirrorOf: recipe });
  expect(o.get(note.ids[0]!)!.parent).toBe(kitchen);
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
  await isNotTime(app);
  // The page is open when the evening comes, and nothing else draws it again.
  await synced(app);
  await app.context().setOffline(true);
  await app.clock.fastForward('03:00');
  await isTime(app);
  await line(app).click();
  await expect(step(app)).toHaveText('Three for tomorrow');
  await expect(box(app)).toContainText('4 have priority 1 for tomorrow already. Tap the one that matters least.');
  await press(app, /^Soup/);
  await expect(chosen(app)).toHaveText(['Bread', 'Cake', 'Tea']);
  await expect(box(app).getByRole('button', { name: /^Soup/ })).toBeDisabled();
  await press(app, 'Next');
  await expect(box(app)).toContainText('Tomorrow begins with Bread, Cake and Tea.');
});

test('what is still in the field when the third is chosen is kept for tomorrow, behind the three', async ({ app }) => {
  await app.clock.setFixedTime(new Date(`${TODAY}T17:30:00`));
  await todos(app, ...['Bread', 'Cake', 'Soup'].map((t) => `${t} @${TOMORROW}`));
  await go(app, '#/today');
  await line(app).click();
  await expect(step(app)).toHaveText('Three for tomorrow');
  await press(app, /^Bread/);
  await press(app, /^Cake/);
  await box(app).getByRole('textbox').fill('Write to Kim');
  await press(app, /^Soup/);
  // It can still be changed, and it is not one of the three.
  await expect(box(app).getByRole('textbox')).toHaveValue('Write to Kim');
  await box(app).getByRole('textbox').fill('Write to Kim and Sam');
  await press(app, 'Next');
  await expect(box(app)).toContainText('Tomorrow begins with Bread, Cake and Soup.');
  await go(app, '#/inbox');
  await expect.poll(() => outlineOf(app)).toEqual([`Write to Kim and Sam @${TOMORROW}`]);
  await expect(app.locator('.outline .p1')).toHaveCount(0);
});

test('at double text size on a small phone, the evening buttons leave the entry field and Add in reach', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 568 } });
  await at(phone, TODAY, '20:00');
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '32px'));
  await line(phone).tap();
  await expect(step(phone)).toBeFocused();
  const field = box(phone).getByRole('textbox', { name: 'Something new for tomorrow' });
  const add = box(phone).getByRole('button', { name: 'Add', exact: true });
  // Focus by keyboard first. A tap alone can scroll a covered control into view.
  const inReach = (control: Locator) => expect.poll(() => control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
  })).toBe(true);
  await inReach(field);
  await phone.keyboard.press('Tab');
  await expect(field).toBeFocused();
  await phone.keyboard.type('Draft the proposal for the team to review');
  await phone.keyboard.press('Tab');
  await expect(add).toBeFocused();
  await inReach(add);
  await add.tap();
  await expect(chosen(phone)).toHaveText(['Draft the proposal for the team to review']);
  await press(phone, 'Next');
  await expect(step(phone)).toBeFocused();
  await press(phone, 'Plan tomorrow…');
  const choose = phone.getByRole('button', { name: /^Set aside time for Draft/ });
  await expect(choose).toBeVisible();
  expect(await choose.evaluate((el) => el.getBoundingClientRect().right <= document.documentElement.clientWidth)).toBe(true);
  await choose.tap();
  await expect(phone.getByRole('textbox', { name: /^Time for Draft/ })).toBeFocused();
});

test('Three for tomorrow keeps the words in the title even when they look like a day or a priority', async ({ app }) => {
  await at(app, TODAY, '20:00');
  await line(app).click();
  const field = box(app).getByRole('textbox');
  for (const title of ['Send the numbers from today', 'Paint room p3']) {
    await field.fill(title);
    await field.press('Enter');
  }
  await expect(chosen(app)).toHaveText(['Paint room p3', 'Send the numbers from today']);
});

test('the keyboard returns to the priority whose time was edited', async ({ app }) => {
  await at(app, TODAY, '20:00');
  await line(app).click();
  const field = box(app).getByRole('textbox');
  for (const title of ['Bake bread', 'Call Ana']) {
    await field.fill(title);
    await field.press('Enter');
  }
  await press(app, 'Next');
  await press(app, 'Plan tomorrow…');
  const choose = app.getByRole('button', { name: 'Set aside time for Bake bread' });
  const change = app.getByRole('button', { name: 'Change 9-10 for Bake bread' });
  await synced(app);
  await app.context().setOffline(true);
  await choose.press('Enter');
  await expect(app.getByLabel('Time for Bake bread', { exact: true })).toBeFocused();
  await app.keyboard.type('9-10');
  await app.keyboard.press('Enter');
  await expect(change).toBeFocused();
  await app.keyboard.press('Enter');
  await app.keyboard.press('Escape');
  await expect(change).toBeFocused();
  await app.keyboard.press('Enter');
  await app.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(change).toBeFocused();
  await app.keyboard.press('Enter');
  // The server confirms this block while its form is open.
  await expect(app.getByRole('button', { name: 'Remove block' })).toBeVisible();
  await app.context().setOffline(false);
  await synced(app);
  await app.getByRole('button', { name: 'Remove block' }).press('Enter');
  await expect(choose).toBeFocused();
});

test('a priority gets a time block offline and is still one to-do after syncing', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.clock.setFixedTime(new Date(TODAY + 'T10:00:00'));
  await todos(phone, 'Call Ana @' + TOMORROW + ' 15:00', 'Bake bread @' + TOMORROW);
  await synced(phone);
  await at(phone, TODAY, '20:00');
  await phone.context().setOffline(true);
  await line(phone).tap();
  await press(phone, /^Call Ana/);
  await press(phone, 'Next');
  await press(phone, 'Plan tomorrow…');
  const choose = phone.getByRole('button', { name: 'Set aside time for Call Ana' });
  const field = phone.getByLabel('Time for Call Ana', { exact: true });
  const save = phone.getByRole('button', { name: 'Save block' });
  await choose.tap();
  await field.fill('9-10:30 Report');
  await expect(save).toBeDisabled();
  await field.fill('9-10:30');
  await expect(phone.locator('.blocks [role=status]')).toHaveText('9:00 AM to 10:30 AM');
  await save.tap();
  const change = phone.getByRole('button', { name: /Change .* for Call Ana/ });
  await change.tap();
  await field.fill('11-12');
  await save.tap();
  await expect(change).toContainText('11-12');
  await change.tap();
  await save.tap();
  await expect(change).toContainText('11-12');
  await change.tap();
  await phone.getByRole('button', { name: 'Remove block' }).tap();
  await expect(choose).toBeVisible();
  await phone.locator('.toast').getByRole('button', { name: 'Undo' }).tap();
  await expect(change).toContainText('11-12');
  await phone.context().setOffline(false);
  await synced(phone);
  const laptop = await device();
  await at(laptop, TOMORROW, '07:00');
  const planned = laptop.locator('.appointments li');
  await expect(planned.getByRole('link')).toHaveText('11:00 AM until 12:00 PM');
  await expect(planned.getByRole('button', { name: /Date of Call Ana/ })).toContainText('3:00 PM');
  await expect(laptop.getByRole('checkbox', { name: 'Complete Call Ana' })).toHaveCount(1);
  await planned.getByRole('checkbox').click();
  await expect(planned).toHaveCount(0);
  await laptop.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(planned).toBeVisible();
  await go(laptop, '#/');
  await expect.poll(() => outlineOf(laptop)).toContain('Call Ana @' + TOMORROW + ' 15:00');
});

test('a time block changed on another device cannot be removed from an old form', async ({ app, device }) => {
  await at(app, TODAY, '20:00');
  await line(app).click();
  await box(app).getByRole('textbox').fill('Bake bread');
  await box(app).getByRole('textbox').press('Enter');
  await press(app, 'Next');
  await press(app, 'Plan tomorrow…');
  await app.getByRole('button', { name: 'Set aside time for Bake bread' }).click();
  await app.getByLabel('Time for Bake bread', { exact: true }).fill('9-10');
  await app.getByRole('button', { name: 'Save block' }).click();
  await synced(app);
  const change = (page: Page) => page.getByRole('button', { name: 'Change 9-10 for Bake bread' });
  await change(app).click();
  const other = await device();
  await other.clock.setFixedTime(new Date(TODAY + 'T20:00:00'));
  await go(other, new URL(app.url()).hash);
  await change(other).click();
  await other.getByLabel('Time for Bake bread', { exact: true }).fill('11-12');
  await other.getByRole('button', { name: 'Save block' }).click();
  await synced(other);
  await expect.poll(() => outlineOf(app)).toContainEqual(expect.stringContaining('11-12'));
  await app.getByRole('button', { name: 'Remove block' }).click();
  await expect(said(app)).toContainText('The plan changed');
  await expect(app.getByRole('button', { name: 'Change 11-12 for Bake bread' })).toBeVisible();
});
