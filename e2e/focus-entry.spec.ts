import { MIN_PASSWORD } from '@swanflowy/core';
import { expect, expectOutline, part, test, write } from './fixtures.ts';

test('Skip to the page goes straight to writing on an empty outline, and Tab can leave its title', async ({ app }) => {
  const start = app.getByRole('button', { name: 'Start writing' });
  await app.keyboard.press('Tab');
  await expect(app.getByRole('button', { name: 'Skip to the page' })).toBeFocused();
  await app.keyboard.press('Enter');
  await expect(start).toBeFocused();
  await app.keyboard.press('Shift+Tab');
  await expect(app.locator('.title .text')).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(start).toBeFocused();

  await app.keyboard.press('Enter');
  await app.keyboard.type('Garden');
  await app.keyboard.press('Enter');
  await app.keyboard.press('Tab');
  await app.keyboard.type('Beans');
  await expectOutline(app, 'Garden\n  Beans');
  await app.keyboard.press('Shift+Tab');
  await expectOutline(app, 'Garden\nBeans');
});

test('Quick add has one Tab stop for the kind and the arrows select as they go', async ({ app }) => {
  const open = app.getByRole('button', { name: 'Quick add', exact: true });
  const box = app.getByRole('dialog', { name: 'Quick add' });
  const close = box.getByRole('button', { name: 'Close' });
  const field = box.getByRole('textbox');
  await open.press('Enter');
  await expect(field).toBeFocused();
  await app.keyboard.type('Bread');
  await app.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await app.keyboard.press('Shift+Tab');
  await expect(box.getByRole('radio', { name: 'To-do' })).toBeFocused();
  for (const [key, name] of [['ArrowRight', 'Note'], ['Space', 'Note'], ['ArrowDown', 'Idea'],
    ['ArrowRight', 'To-do'], ['ArrowLeft', 'Idea'], ['ArrowUp', 'Note']] as const) {
    await app.keyboard.press(key);
    await expect(box.getByRole('radio', { name, checked: true })).toBeFocused();
  }
  await app.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Bread');
  await app.keyboard.press('Shift+Tab');
  await app.keyboard.press('Shift+Tab');
  await expect(box.getByRole('radio', { name: 'Note' })).toBeFocused();
  await app.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(open).toBeFocused();
});

test('Fill-up is a separate choice after the kinds and only opens on request', async ({ app }) => {
  await write(app, 'Wagon\n  110 mi · 5 gal · $20.00 · Jan 1, 2025');
  await app.keyboard.press('ControlOrMeta+j');
  const box = app.getByRole('dialog', { name: 'Quick add' });
  await box.getByRole('radio', { name: 'To-do' }).press('ArrowLeft');
  await expect(box.getByRole('radio', { name: 'Idea', checked: true })).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(box.getByRole('button', { name: 'Fill-up' })).toBeFocused();
  await app.keyboard.press('Enter');
  const form = app.getByRole('dialog', { name: 'Fill-up' });
  await expect(form).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
});

test('a tap on a Quick add kind goes straight back to writing', async ({ device }) => {
  const phone = await device({ hasTouch: true, viewport: { width: 320, height: 568 } });
  await phone.keyboard.press('ControlOrMeta+j');
  const box = phone.getByRole('dialog', { name: 'Quick add' });
  await box.getByRole('radio', { name: 'Note' }).tap();
  await expect(box.getByRole('textbox')).toBeFocused();
  await box.getByRole('radio', { name: 'Idea' }).click();
  await expect(box.getByRole('textbox')).toBeFocused();
});

test('the theme follows the arrows and remains the only Tab stop in its group', async ({ app }) => {
  await app.getByRole('link', { name: 'Settings' }).click();
  await part(app, 'Appearance');
  const themes = app.getByRole('radiogroup', { name: 'Theme' });
  await themes.getByRole('radio', { name: 'Like the device' }).press('ArrowLeft');
  const dark = themes.getByRole('radio', { name: 'Dark', checked: true });
  await expect(dark).toBeFocused();
  await app.keyboard.press('Shift+Tab');
  await expect(app.locator('summary').filter({ hasText: 'Appearance' })).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(dark).toBeFocused();
});

test('showing and hiding a password leaves the field name alone', async ({ page, server, device }) => {
  await page.goto(server.url);
  for (const name of [`New password (at least ${MIN_PASSWORD} characters)`, 'Password']) {
    const field = page.getByLabel(name, { exact: true });
    await expect(field).toHaveAccessibleName(name);
    await field.press('Tab');
    await expect(page.getByRole('button', { name: 'Show what is typed' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(field).toHaveAttribute('type', 'text');
    await expect(field).toHaveAccessibleName(name);
    await page.keyboard.press('Space');
    await expect(field).toHaveAttribute('type', 'password');
    if (name !== 'Password') {
      // Setup on another device leaves this one to sign in.
      await device();
      await page.reload();
    }
  }
});
