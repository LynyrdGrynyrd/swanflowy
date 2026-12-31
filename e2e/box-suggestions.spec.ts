import { devices, type Page } from '@playwright/test';
import { day, expect, expectOutline, paste, test, write } from './fixtures.ts';

const quick = (page: Page) => page.getByRole('dialog', { name: 'Quick add' });
const list = (page: Page) => page.getByRole('dialog').getByRole('listbox', { name: 'Suggestions' });

test('Quick add offers only existing links, tags, people and dates, and keeps the browser’s Undo', async ({ app }) => {
  await write(app, 'Recipe book\nBuy #groceries @Ana');
  await app.keyboard.press('ControlOrMeta+j');
  const field = quick(app).getByRole('textbox');
  const options = list(app).getByRole('option');
  // A fast writer can pick before the opening animation ends, then undo after it.
  await quick(app).evaluate((box) => { box.style.animationDuration = '10s'; });
  await field.fill('Bring #gro');
  await expect(options).toHaveText(['#groceries1']);
  await expect(field).toHaveAttribute('aria-controls', (await list(app).getAttribute('id'))!);
  await field.press('Enter');
  await expect(field).toHaveValue('Bring #groceries ');
  await expect(field).toBeFocused();
  await expect(list(app)).toHaveCount(0);
  await quick(app).evaluate((box) => { for (const animation of box.getAnimations()) animation.finish(); });
  await field.press('ControlOrMeta+z');
  await expect(field).toHaveValue('Bring #gro');
  await field.fill('Ask @An');
  await expect(options).toHaveText(['@Ana1']);
  await field.press('Tab');
  await expect(field).toHaveValue('Ask @Ana ');
  await expect(field).toBeFocused();
  await app.keyboard.type('[[Recip');
  await expect(options).toHaveText(['Recipe book']);
  await options.click();
  await expect(field).toHaveValue(/^Ask @Ana \[Recipe book\]\(#\/[^)]+\) $/);
  await expect(field).toBeFocused();

  await field.fill('When @');
  await expect(options).toHaveCount(4);
  await expect(list(app)).not.toContainText('Pick a date');
  await field.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(field).toHaveAttribute('aria-activedescendant', (await options.nth(1).getAttribute('id'))!);
  await field.press('ArrowUp');
  await field.press('Enter');
  await expect(field).toHaveValue(`When @${day()} `);
  await expect(list(app)).toHaveCount(0);
  for (const literal of ['/', '((Recip', '[[Private words']) {
    await field.fill(literal);
    await expect(list(app)).toHaveCount(0);
  }
  await field.fill('#gro');
  await expect(list(app)).toBeVisible();
  await field.press('Escape');
  await expect(field).toBeFocused();
  await expect(field).not.toHaveAttribute('aria-controls');
  await field.press('Escape');
  await expect(quick(app)).toHaveCount(0);
  await expectOutline(app, 'Recipe book\nBuy #groceries @Ana');
  await expect(app.locator('aside')).not.toContainText('Private words');
  await expect(app.locator('aside').getByRole('link', { name: /Inbox/ }).locator('small')).toHaveCount(0);
});

test('the to-do and its note pick in place, keeping later words and the hidden work date', async ({ app }) => {
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  await paste(app, `Call @Ana about #groceries\n- [ ] Shop @${day()}`);
  await expectOutline(app, `Call @Ana about #groceries\n  Shop @${day()}`);
  await app.evaluate(() => { location.hash = '#/today'; });
  await app.locator('.entry .what', { hasText: 'Shop' }).click();
  const box = app.getByRole('dialog', { name: 'To-do' });
  const field = box.getByRole('textbox', { name: 'To-do' });
  await field.fill('Shop at home');
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
  await app.keyboard.type('#gro');
  await expect(list(app)).toBeVisible();
  await field.press('Enter');
  await expect(field).toHaveValue('Shop #groceries at home');
  await expect(box.getByRole('button', { name: 'Today' })).toBeVisible();
  const note = box.getByRole('textbox', { name: 'Note' });
  await note.fill('With @An');
  await expect(list(app)).toBeVisible();
  await note.press('Tab');
  await expect(note).toHaveValue('With @Ana ');
  await app.keyboard.type('#gro');
  await expect(list(app)).toBeVisible();
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await expect(list(app)).toHaveCount(0);
  await field.press('Enter');
  await expect(box).toHaveCount(0);
});

test('in Three for tomorrow Enter picks a tag before it adds the to-do', async ({ app }) => {
  await write(app, 'Bread #groceries');
  await app.clock.setFixedTime(new Date('2027-06-11T19:00:00'));
  await app.evaluate(() => { location.hash = '#/today'; });
  await app.getByRole('button', { name: 'Close the day…' }).click();
  const field = app.getByLabel('Something new for tomorrow');
  await field.fill('Milk #gro');
  await expect(list(app)).toBeVisible();
  await field.press('Enter');
  await expect(field).toHaveValue('Milk #groceries ');
  await expect(app.locator('.closing .entry')).toHaveCount(0);
  await field.press('Enter');
  await expect(app.locator('.closing .entry')).toContainText('Milk #groceries');
  await expect(field).toHaveValue('');
});

test('phone keyboards that build words letter by letter finish the word before a tap replaces it', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 568 } });
  await write(phone, 'Bread #groceries');
  await phone.keyboard.press('ControlOrMeta+j');
  const field = quick(phone).getByRole('textbox');
  await field.fill('Buy #');
  const keys = await phone.context().newCDPSession(phone);
  await keys.send('Input.imeSetComposition', { text: 'gro', selectionStart: 3, selectionEnd: 3 });
  const choice = list(phone).getByRole('option', { name: /groceries/ });
  await expect(choice).toBeInViewport();
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await choice.tap();
  await expect(field).toHaveValue('Buy #gro');
  await keys.send('Input.insertText', { text: 'gro' });
  await expect(field).toHaveValue('Buy #groceries ');
  await expect(field).toBeFocused();
});

test.extend({ webkitProfile: 'routes' })('a late contact cannot replace a newer list, and a pick inserts just the name', async ({ app }) => {
  await app.route('**/api/appointments?*', (r) => r.fulfill({ json: { calendars: [{ id: 'birthdays', name: 'Birthdays', host: 'google.com', read: 1 }], appointments: [] } }));
  let release: (() => void) | undefined;
  await app.route('**/api/contacts', async (r) => {
    await new Promise<void>((done) => { release = done; });
    await r.fulfill({ json: { read: 1, contacts: [{ name: 'Ana Souza', phones: [], mails: [{ value: 'ana@example.com' }] }] } });
  });
  const loaded = app.waitForResponse('**/api/appointments?*');
  await app.reload();
  await loaded;
  await write(app, 'Plan #groceries');
  await app.keyboard.press('ControlOrMeta+j');
  const field = quick(app).getByRole('textbox');
  await field.fill('Ask @An');
  await expect.poll(() => !!release).toBe(true);
  await field.fill('Go #gr');
  const answer = app.waitForResponse('**/api/contacts');
  release!();
  await answer;
  await expect(list(app).getByRole('option')).toHaveText(['#groceries1']);
  await field.fill('Ask @An');
  await expect(list(app)).toContainText('ana@example.com');
  await field.press('Enter');
  await expect(field).toHaveValue('Ask @Ana_Souza ');
});
