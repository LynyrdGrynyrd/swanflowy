import { type Page } from '@playwright/test';
import { addTo, Outline, ROOT, type Tree } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, processorTime, synced, test } from './fixtures.ts';

const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);

/** Lists of 311 bullets each. */
const lists = (from: number, to: number): Tree[] => Array.from({ length: to - from }, (_, i) => ({
  text: `List ${from + i}.`, collapsed: true,
  children: Array.from({ length: 10 }, (_, part) => ({
    text: `Part ${part} of ${from + i}`,
    children: Array.from({ length: 30 }, (_, n) => ({ text: `Bullet ${(from + i) * 300 + part * 30 + n} has some words${n % 10 ? '' : ` #tag${part}`}`, kind: n % 5 ? 'bullet' as const : 'todo' as const, children: [] })),
  })),
}));

/**
 * Compared with a small outline on the same machine a moment before, so that it does not matter how fast that is. When this
 * was written, a letter took 1.7 times as much, a page as much, and a search 4.5 times. If one is over the limit, something
 * new goes through all bullets where it did not: look for that before the limit is raised.
 */
test('30,000 bullets are not much slower than 900', async ({ app, server }) => {
  test.slow();
  const o = new Outline();
  const add = async (from: number, to: number) => {
    const { ids, drafts } = addTo(o, ROOT, lists(from, to));
    o.run(drafts);
    await exchange(o, app, server);
    await app.reload();
    await expect(bullet(app, `List ${to - 1}.`)).toBeAttached({ timeout: 30_000 });
    return ids;
  };
  /** How much of the processor each thing takes, in ms. */
  const measure = async (pages: string[]) => {
    const open = [0, 1, 2, 0, 1, 2].map((n) => async () => {
      await go(app, `#/${pages[n]}`);
      await expect(app.locator('.title .text')).toHaveText(`List ${n}.`);
    });
    await open[2]!();
    const opening = await processorTime(app, ...open);
    // Only the part of a page that is looked at is drawn.
    expect(await app.locator('*').count(), 'elements on the page').toBeLessThan(2500);
    await caretIn(app, 'has some words');
    const letter = await processorTime(app, async () => {
      for (let i = 0; i < 40; i++) await app.keyboard.press('a');
      await synced(app);
    }) / 40;
    await go(app, '#/');
    const field = app.getByLabel('Search', { exact: true });
    const search = await processorTime(app, ...[['Bullet 17', 'Bullet 17 has'], ['some #tag3', 'Bullet 90 has'], ['Part 4', 'Part 4 of 0'], ['words #tag8', 'Bullet 240 has'], ['zebra', 'matches “zebra”']].map(([words, found]) => async () => {
      await field.fill(words!);
      // Not with a locator: looking for a row in this way takes longer than the search.
      await app.waitForFunction((it) => document.querySelector('main')!.textContent!.includes(it!), found, { polling: 50 });
    }));
    await field.fill('');
    return { letter, opening, search };
  };
  const pages = await add(0, 3);
  const few = await measure(pages);
  await add(3, 97);
  const many = await measure(pages);
  for (const [it, limit] of [['letter', 3], ['opening', 2], ['search', 8]] as const) {
    const times = many[it] / few[it];
    console.log(`      ${it} with ${o.size} bullets: ${many[it].toFixed(0)} ms, ${times.toFixed(1)} times as much as with few`);
    expect.soft(times, it).toBeLessThan(limit);
  }

  const search = app.getByLabel('Search', { exact: true });
  // Nearly every bullet matches. The page still draws only the first part until it is scrolled.
  await search.fill('some words');
  // Looking through every row while the search is running can starve the search itself.
  await expect(app.locator('.outline')).toHaveAttribute('aria-busy', 'false');
  const match = app.locator('.rows .text').nth(2); // after the list and its first part
  await expect(match).toContainText('Bullet 0 has some words');
  await expect(match).toBeVisible();
  expect(await app.locator('.rows > .row').count(), 'rows drawn for a broad search').toBeLessThan(500);

  // Press Enter before the latest results have had time to replace the old ones.
  const first = app.locator('.rows .text').first();
  await search.fill('List 20.');
  await expect(first).toHaveText('List 20.');
  await search.fill('List 67.');
  await app.keyboard.press('Enter');
  await expect(first).toHaveText('List 67.');
  await expect(first).toBeFocused();

  await app.keyboard.press('ControlOrMeta+k');
  const jump = app.getByRole('combobox', { name: 'Go to…' });
  await jump.fill('List 20.');
  await expect(app.getByRole('option').first()).toContainText('List 20.');
  await jump.fill('List 41.');
  await jump.fill('List 67.');
  await app.keyboard.press('Enter');
  await expect(app.locator('.title .text')).toHaveText('List 67.');

  // The arrow may arrive before a choice has been drawn. Enter during composition is for the keyboard itself.
  await app.keyboard.press('ControlOrMeta+k');
  await jump.fill('List 3');
  await expect(app.getByRole('option').first().locator('span')).toHaveText('List 3.');
  const wanted = await app.getByRole('option').nth(1).locator('span').innerText();
  await jump.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await expect(jump).toBeFocused();
  await jump.fill('List 20.');
  await jump.fill('List 3');
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('Enter');
  await expect(app.locator('.title .text')).toHaveText(wanted);
});

/**
 * All code and styles that are loaded before the app shows, in kB as they are sent. When this was written, 202.
 * When the limit is reached, first see whether a package came in or grew. Then load what is seldom opened when it is, with
 * `Later`, as the imports in Settings; `sw.js` has it without a connection too. Raise the limit only for something that
 * everyone should wait for.
 */
test('the app stays small', async ({ app }) => {
  const size = await app.evaluate(() => (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
    .filter((it) => /\.(js|css)$/.test(it.name)).reduce((sum, it) => sum + it.encodedBodySize, 0)) / 1000;
  console.log(`      the first load is ${size.toFixed(1)} kB`);
  expect(size).toBeGreaterThan(100);
  expect(size).toBeLessThan(215);
});
