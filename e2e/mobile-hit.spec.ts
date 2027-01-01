import { devices } from '@playwright/test';
import { caretIn, expect, focusedText, pasteFiles, synced, withFiles as test, write } from './fixtures.ts';

const phone = { ...devices['Pixel 7'], viewport: { width: 320, height: 568 } };

test('Go to still fits its button beside search with large text', async ({ device }) => {
  const page = await device(phone);
  const jump = page.getByRole('button', { name: 'Go to…' });
  await page.evaluate(() => document.fonts.ready);
  await jump.evaluate((el) => { el.style.fontSize = '24px'; });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 568 });
    expect(await jump.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return text.getBoundingClientRect().right <= el.getBoundingClientRect().right;
    })).toBe(true);
  }
});

test('a file and Quick add are both reachable at the bottom of a phone', async ({ device }) => {
  const page = await device(phone);
  const name = 'Passenger schedule for afternoon departures.txt';
  const list = 'Packing and travel checklist for the long coastal weekend with the Saturday walking group';
  await write(page, 'Coastal walk\n  Book the afternoon ferry\n' + list);
  await caretIn(page, 'Book the afternoon ferry');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.insertText('Choose a seat outside if it is dry.');
  await pasteFiles(page, name);
  await caretIn(page, list);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('((ferry');
  await expect(page.getByRole('option').first()).toContainText('Book the afternoon ferry');
  await page.keyboard.press('Enter');
  const remove = page.getByRole('button', { name: 'Remove ' + name });
  await expect(remove).toHaveCount(2);
  await synced(page);
  await page.reload();
  await expect(remove).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  for (const y of [0, 105]) {
    await page.evaluate((y) => window.scrollTo(0, y), y);
    const add = page.getByRole('button', { name: 'Quick add' });
    await expect(add).toBeInViewport({ ratio: 1 });
    await add.tap();
    await page.getByRole('dialog', { name: 'Quick add' }).getByRole('button', { name: 'Close' }).tap();
    const box = (await remove.last().boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(remove).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).tap();
    await expect(remove).toHaveCount(2);
  }
});

test('an empty Today leads to Notes and the other tools without a swipe', async ({ device }) => {
  const page = await device(phone);
  await page.evaluate(() => { location.hash = '#/today'; });
  await page.getByRole('link', { name: 'Open Notes' }).tap({ timeout: 5000 });
  await write(page, 'Ticket');
  await caretIn(page, 'Ticket');
  const bar = page.getByRole('toolbar', { name: 'Edit bullet' });
  const next = bar.getByRole('button', { name: 'Next tools' });
  const back = bar.getByRole('button', { name: 'First tools' });
  await expect(next).toBeVisible();
  const seen = new Set<string>();
  for (let i = 0; i < 4; ++i) {
    for (const name of await bar.getByRole('button').evaluateAll((buttons) => buttons.flatMap((b) => {
      const box = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) ? [b.getAttribute('aria-label')!] : [];
    }))) seen.add(name);
    if (!(await next.isVisible())) break;
    await next.tap();
  }
  expect([...seen]).toEqual(expect.arrayContaining(['Indent', 'Move down', 'Date', 'Note', 'Attach', 'Link to a bullet', 'Tag']));
  await expect(back).toBeVisible();
  // Check the actual target because the last buttons stay above the others.
  const tag = bar.getByRole('button', { name: 'Tag', exact: true });
  await tag.tap();
  await expect.poll(() => focusedText(page)).toBe('Ticket #|');
  await back.tap();
  await expect(next).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Indent', exact: true })).toBeInViewport({ ratio: 1 });

  // A swipe needs the scroll event. A tap must update its label even when that event is still waiting.
  await bar.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(back).toBeVisible();
  await bar.evaluate((el) => el.addEventListener('scroll', (e) => e.stopImmediatePropagation(), { capture: true, once: true }));
  await back.tap();
  await expect(next).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Indent', exact: true })).toBeInViewport({ ratio: 1 });
});

test('the phone menu uses a valid dialog host and hands focus back to Menu', async ({ device }) => {
  const page = await device(phone);
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.tap();
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await expect(drawer).toBeFocused();
  await expect(drawer).toHaveAttribute('aria-modal', 'true');
  await page.keyboard.press('Tab');
  await expect(drawer.getByRole('link').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
});
