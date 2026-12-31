import { caretIn, expect, focusedText, test } from './fixtures.ts';

test('a moment moves to its day when written, edited and undone', async ({ app }) => {
  await app.clock.setFixedTime(new Date('2024-05-08T10:00:00'));
  await app.getByRole('button', { name: 'Add a page…' }).click();
  await app.getByLabel('Moments').fill('Kim');
  await app.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  const add = async (words: string) => {
    await app.getByRole('button', { name: 'Write one down' }).click();
    const box = app.getByRole('dialog', { name: 'Quick add' });
    await box.locator('textarea').fill(words);
    await app.keyboard.press('ControlOrMeta+Enter');
    await expect(box).toBeHidden();
  };
  await add('First steps');
  await add('At the park @2024-05-07 18:00');
  const days = app.locator('.outline .written-on');
  const words = app.locator('.outline .row .text');
  await expect(days).toHaveText(['Today', 'Yesterday']);
  await expect(words).toContainText(['First steps', 'At the park']);

  await caretIn(app, 'First steps');
  await app.keyboard.insertText(' @2024-05-06');
  await expect(days).toHaveText(['Yesterday', 'Mon, May 6']);
  await expect(words).toContainText(['At the park', 'First steps']);
  await expect.poll(() => focusedText(app)).toBe('First steps @2024-05-06|');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(days).toHaveText(['Today', 'Yesterday']);
  await expect(words).toContainText(['First steps', 'At the park']);
});

test('dragging can reorder moments within their day, even just below a newer day', async ({ app }) => {
  await app.getByRole('button', { name: 'Add a page…' }).click();
  await app.getByLabel('Moments').fill('Kim');
  await app.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  // Home is last in storage, but first on screen.
  for (const words of ['Home @2024-05-08', 'Park @2024-05-07', 'Beach @2024-05-07']) {
    await app.getByRole('button', { name: 'Write one down' }).click();
    const box = app.getByRole('dialog', { name: 'Quick add' });
    await box.locator('textarea').fill(words);
    await app.keyboard.press('ControlOrMeta+Enter');
    await expect(box).toBeHidden();
  }

  const rows = app.locator('.outline .row');
  const dragPark = async (to: string, part: number) => {
    const dot = (await rows.filter({ hasText: 'Park' }).locator('.bullet').boundingBox())!;
    const target = (await rows.filter({ hasText: to }).boundingBox())!;
    await app.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await app.mouse.down();
    await app.mouse.move(dot.x + 9, target.y + target.height * part, { steps: 8 });
    await app.mouse.up();
  };
  await expect(rows).toContainText(['Home', 'Beach', 'Park']);
  await dragPark('Home', 0.1);
  await expect(rows).toContainText(['Home', 'Beach', 'Park']);
  await dragPark('Beach', 0.1);
  await expect(rows).toContainText(['Home', 'Park', 'Beach']);
  await dragPark('Beach', 0.9);
  await expect(rows).toContainText(['Home', 'Beach', 'Park']);
});
