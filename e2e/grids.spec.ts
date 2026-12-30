import { Outline, ROOT, insertTrees } from '@swanflowy/core';
import { exchange, expect, synced, test } from './fixtures.ts';

for (const view of ['table', 'board'] as const) {
  test('a large ' + view + ' keeps the caret, reaches the far end and prints everything', async ({ app, server }) => {
    test.slow();
    const table = view === 'table';
    const outline = new Outline();
    const lines = Array.from({ length: 464 }, (_, i) => ({
      text: 'Line ' + i, children: table ? [{ text: 'Value ' + i, children: [] }] : [],
    }));
    outline.run(insertTrees(outline, [{
      text: 'Inventory', view, children: table ? lines : [{ text: 'Column', children: lines }],
    }, { text: 'After', children: [] }], ROOT, null).drafts);
    await exchange(outline, app, server);
    await app.reload();
    const rows = app.locator(table ? '.cell:first-child .text' : '.card .text');
    const first = rows.first();
    const last = rows.filter({ hasText: /^Line 463$/ });
    await expect(first).toHaveText('Line 0');
    await expect.poll(() => rows.count()).toBeLessThan(240);

    await first.focus();
    await app.keyboard.press('End');
    await app.keyboard.type('!');
    await app.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(last).toBeAttached();
    await expect(first).toBeFocused();
    await expect(first).toHaveText('Line 0!');
    await last.focus();
    await app.keyboard.press('End');
    await app.keyboard.type('?');
    await synced(app);
    await expect.poll(() => rows.count()).toBeLessThan(240);

    // The preceding text at a gap must be drawn before handling the arrow.
    const after = app.locator('.rows > .row .text').last();
    await app.evaluate(() => scrollTo(0, 0));
    await first.focus();
    await expect(rows.filter({ hasText: 'Line 463?' })).toHaveCount(0);
    await after.evaluate((el) => {
      (el as HTMLElement).focus({ preventScroll: true });
      getSelection()!.collapse(el, 0);
    });
    await app.keyboard.press('ArrowLeft');
    await expect(app.locator('.text:focus')).toHaveText(table ? 'Value 463' : 'Line 463?');

    await app.evaluate(() => dispatchEvent(new Event('beforeprint')));
    await expect(rows).toHaveCount(464);
    await expect(rows.last()).toHaveText('Line 463?');
    await app.evaluate(() => dispatchEvent(new Event('afterprint')));
    await expect.poll(() => rows.count()).toBeLessThan(240);
    await app.getByRole('button', { name: table ? 'Show all 464 rows' : 'Show all 464 cards' }).click();
    await expect(rows).toHaveCount(464);
    await expect(rows.first()).toHaveText('Line 0!');
    await expect(rows.last()).toHaveText('Line 463?');
  });
}

test('a new row from a second device keeps the active editor across a page boundary', async ({ app, server }) => {
  const outline = new Outline();
  const lines = Array.from({ length: 128 }, (_, i) => ({ text: 'Line ' + i, children: [] }));
  const made = insertTrees(outline, [{ text: 'Inventory', view: 'table', children: lines }], ROOT, null);
  outline.run(made.drafts);
  await exchange(outline, app, server);
  await app.reload();
  const rows = app.locator('.cell .text');
  const active = rows.filter({ hasText: /^Line 31$/ });
  await active.focus();
  await app.keyboard.press('End');
  outline.run(insertTrees(outline, [{ text: 'Another', children: [] }], made.ids[0]!, null).drafts);
  await exchange(outline, app, server);
  await expect(rows.first()).toHaveText('Another');
  await expect(active).toBeFocused();
  await app.keyboard.type('!');
  await expect(rows.filter({ hasText: 'Line 31!' })).toHaveCount(1);
});
