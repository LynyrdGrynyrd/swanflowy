import type { Locator, Page } from '@playwright/test';
import { choose, expect, part, test } from './fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const year = new Date().getFullYear() - 1;
const evening = (page: Page) => page.clock.setFixedTime(new Date(`${year}-06-11T17:30:00`));

// A screen reader gets the value at the moment focus moves, which can differ from the value a moment later.
const valuesOnFocus = (field: Locator) => field.evaluateHandle((el) => {
  const values: string[] = [];
  el.addEventListener('focus', () => values.push((el as HTMLInputElement).value));
  return values;
});

test('pressing Enter twice on Delete saved drafts keeps all saved drafts', async ({ app }) => {
  await app.keyboard.press('ControlOrMeta+j');
  const box = app.getByRole('dialog', { name: 'Quick add' });
  await box.getByRole('textbox').fill('Keep the receipts');
  await expect(box).toContainText('Draft saved on this device');
  await app.keyboard.press('Escape');
  await app.getByRole('link', { name: 'Settings' }).click();
  await part(app, 'Read saved drafts');
  const clear = button(app, 'Delete saved drafts');
  await expect(clear).toHaveAccessibleDescription(/Anyone using this app here can read/);
  await clear.press('Enter');
  await app.keyboard.press('Enter');
  await expect(clear).toBeFocused();
  await expect(app.getByText('Keep the receipts')).toBeVisible();
  await clear.press('Enter');
  await expect(button(app, 'Cancel')).toBeFocused();
  await app.keyboard.press('Tab');
  const remove = button(app, 'Delete drafts');
  await expect(remove).toBeFocused();
  await expect(remove).toHaveAccessibleDescription(/Delete all saved drafts on this device/);
  await app.keyboard.press('Enter');
  await expect(clear).toBeFocused();
  await expect(clear).toBeDisabled();
  await expect(clear).toHaveAccessibleDescription(/No saved drafts/);
  await expect(app.getByText('Keep the receipts')).toHaveCount(0);
});

test('Quick add describes the saved date and missing files and focuses the right words', async ({ app }) => {
  await evening(app);
  const box = app.getByRole('dialog', { name: 'Quick add' });
  const field = box.getByRole('textbox');
  await app.keyboard.press('ControlOrMeta+j');
  await choose(app, () => button(app, 'Attach file').press('Enter'), { name: 'tickets.txt', mimeType: 'text/plain', buffer: Buffer.from('two seats') });
  await expect(box).toContainText('tickets.txt');
  await field.fill('Print these');
  await expect(box).toContainText('Draft saved on this device');
  await expect(box).toContainText('Choose the files again after reopening.');
  await app.reload();
  // The button can appear before the page has registered its keyboard shortcuts.
  await button(app, 'Quick add').press('Enter');
  await expect(field).toBeFocused();
  const focused = await valuesOnFocus(field);
  await expect(box.getByRole('status')).toContainText('A saved draft is available');
  await app.keyboard.press('Tab');
  const resume = button(app, 'Continue draft');
  await expect(resume).toBeFocused();
  await expect(resume).toHaveAccessibleDescription(`Jun 11, ${year}`);
  await app.keyboard.press('Enter');
  await expect(field).toHaveValue('Print these');
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription('Choose the files again.');
  await button(app, 'Discard draft').press('Enter');
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription('');
  expect(await focused.jsonValue()).toEqual(['Print these', '']);
});

test('tomorrow’s draft is in the field when focus returns, and adding keeps the keyboard in place', async ({ app }) => {
  await evening(app);
  await app.getByRole('link', { name: 'Today' }).click();
  const close = button(app, 'Close the day…');
  const box = app.getByRole('dialog', { name: 'Close the day' });
  const field = box.getByRole('textbox', { name: 'Something new for tomorrow' });
  await close.press('Enter');
  await field.fill('Walk to the station');
  await expect(box).toContainText('Draft saved on this device');
  await app.reload();
  await close.press('Enter');
  await expect(box.getByRole('heading')).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(field).toBeFocused();
  const focused = await valuesOnFocus(field);
  await expect(button(app, 'Continue draft')).toBeVisible();
  await app.keyboard.press('Tab');
  await app.keyboard.press('Enter');
  await expect(field).toHaveValue('Walk to the station');
  await expect(field).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(button(app, 'Add')).toBeFocused();
  await app.keyboard.press('Enter');
  await expect(field).toBeFocused();
  expect(await focused.jsonValue()).toEqual(['Walk to the station', '']);
  await expect(box.getByRole('status').last()).toHaveText('1 of 3 chosen');
});

test('an evening check-in gives Quick add the question and takes focus back on Escape', async ({ app }) => {
  await evening(app);
  await app.getByRole('link', { name: 'Journal' }).click();
  await button(app, 'Walk').click();
  await button(app, 'New check-in').click();
  await button(app, 'Grateful for').click();
  await button(app, 'Add').click();
  await app.getByRole('link', { name: 'Today' }).click();
  await button(app, 'Close the day…').click();
  await button(app, 'Next').click();
  const ask = app.getByRole('dialog', { name: 'Close the day' }).getByRole('button', { name: /grateful for/i });
  const question = await ask.innerText();
  await ask.press('Enter');
  const field = app.getByRole('dialog', { name: 'Quick add' }).getByRole('textbox');
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(question);
  await app.keyboard.press('Escape');
  await expect(ask).toBeFocused();

  // An update to the sync status can redraw the step in the frame when Quick add closes.
  await ask.press('Enter');
  await expect(field).toBeFocused();
  await field.evaluate((el) => {
    const observer = new MutationObserver(() => {
      if (el.isConnected) return;
      observer.disconnect();
      dispatchEvent(new Event('offline'));
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await app.keyboard.press('Escape');
  await expect(ask).toBeFocused();
});
