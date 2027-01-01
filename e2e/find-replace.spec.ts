import { devices, type Page } from '@playwright/test';
import { addTo, moveTo, nodeLink, NOTES, openList, Outline, PRIVATE } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, expectOutline, synced, test, write } from './fixtures.ts';

const open = (page: Page) => page.locator('aside').getByRole('button', { name: 'Find and replace…' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Find and replace' });
const find = (page: Page) => dialog(page).getByRole('textbox', { name: 'Find', exact: true });
const replacement = (page: Page) => dialog(page).getByRole('textbox', { name: 'Replace with', exact: true });
const action = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });

test('the keyboard uses the selected words, waits for composition and restores the selection on cancel', async ({ app }) => {
  await write(app, 'Take metro home');
  await caretIn(app, 'Take metro', 5);
  for (let i = 0; i < 5; i++) await app.keyboard.press('Shift+ArrowRight');
  const selection = () => app.evaluate(() => getSelection()?.toString());
  expect(await selection()).toBe('metro');
  await app.keyboard.press('ControlOrMeta+Shift+f');
  await expect(find(app)).toHaveValue('metro');
  const field = replacement(app);
  await field.fill('bus');
  await expect(dialog(app)).toContainText('Take bus home');
  await field.evaluate((el) => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await expect(action(app, 'Replace')).toBeDisabled();
  await expect(action(app, 'Review all')).toBeDisabled();
  // A composition may end before the browser dispatches the last input event.
  await field.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, 'バス');
    el.dispatchEvent(new CompositionEvent('compositionend', { data: 'バス', bubbles: true }));
  });
  await expect(field).toHaveValue('バス');
  await expect(dialog(app)).toContainText('Take バス home');
  await expect(action(app, 'Replace')).toBeEnabled();
  await app.keyboard.press('Escape');
  await expect(dialog(app)).toHaveCount(0);
  await expectOutline(app, 'Take metro home');
  await expect.poll(selection).toBe('metro');
  await app.keyboard.insertText('tram');
  await expectOutline(app, 'Take tram home');
});

test('editing the replacement keeps the chosen word and Ctrl+F stays in the dialog', async ({ app }) => {
  await write(app, 'Bus bus BUS');
  await open(app).click();
  await find(app).fill('bus');
  await replacement(app).fill('van');
  await action(app, 'Next match').press('Enter');
  await expect(dialog(app)).toContainText('Bus van BUS');
  await replacement(app).fill('Bus');
  await expect(dialog(app)).toContainText('Bus Bus BUS');
  const match = dialog(app).getByRole('checkbox', { name: 'Match case' });
  await match.check();
  await expect(dialog(app)).toContainText('1 of 1');
  await match.uncheck();
  await expect(dialog(app)).toContainText('Bus Bus BUS');
  await app.keyboard.press('ControlOrMeta+f');
  await expect(find(app)).toBeFocused();
  await app.keyboard.insertText('BUS');
  await expect(find(app)).toHaveValue('BUS');
});

test('Replace changes just the selected occurrence and advances past the longer replacement', async ({ app }) => {
  await write(app, 'bus bus bus');
  await open(app).press('Enter');
  const box = dialog(app);
  await find(app).fill('bus');
  await replacement(app).fill('train');
  await expect(box).toContainText('1 of 3');
  await action(app, 'Next match').press('Enter');
  await expect(box).toContainText('bus train bus');
  await action(app, 'Previous match').press('Enter');
  await expect(box).toContainText('train bus bus');
  await action(app, 'Next match').press('Enter');
  await expect(box).toContainText('2 of 3');
  await action(app, 'Replace').press('Enter');
  await expectOutline(app, 'bus train bus');
  await expect(box).toContainText('bus train train');
  await expect(action(app, 'Replace')).toBeFocused();
  await action(app, 'Cancel').click();
  await expect(open(app)).toBeFocused();
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'bus bus bus');
});

test('review respects the open page, literal punctuation, accents, case and exclusions in one Undo', async ({ app, server }) => {
  const other = new Outline();
  const note = 'café.1, CAFÉ.1, café-1, cafe.1 and cafe\u0301.1';
  const made = addTo(other, NOTES, [
    { text: 'Friday café.1', note, children: [{ text: 'Keep café.1', children: [] }, { text: 'Change café.1', children: [] }] },
    { text: 'Outside café.1', children: [] },
  ]);
  other.run(made.drafts);
  const id = made.ids[0]!;
  const [kept, changed] = other.children(id);
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Friday café.1')).toBeVisible();
  await app.goto(server.url + '/' + nodeLink(id));
  const title = app.locator('.title .text');
  await expect(title).toHaveText('Friday café.1');
  await open(app).click();
  const box = dialog(app);
  await find(app).fill('café.1');
  await replacement(app).fill('inn');
  await expect(box).toContainText('1 of 5');
  await box.getByRole('checkbox', { name: 'Match case' }).check();
  await expect(box).toContainText('1 of 4');
  await action(app, 'Review all').click();
  await expect(box).toContainText('Friday café.1');
  await expect(box).not.toContainText('Outside');
  await box.getByRole('checkbox', { name: /Keep café\.1/ }).uncheck();
  await expect(box).toContainText('3 occurrences');
  await action(app, 'Replace all').click();
  await expect(app.locator('.toast')).toContainText('Replaced 3 occurrences');
  await expect(title).toHaveText('Friday inn');
  await synced(app);
  await exchange(other, app, server);
  expect(other.get(id)?.note).toBe(note.replace('café.1', 'inn'));
  expect(other.get(kept!)?.text).toBe('Keep café.1');
  expect(other.get(changed!)?.text).toBe('Change inn');
  expect(other.get(made.ids[1]!)?.text).toBe('Outside café.1');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(title).toHaveText('Friday café.1');
  await synced(app);
  await exchange(other, app, server);
  expect(other.get(id)?.note).toBe(note);
  expect(other.get(changed!)?.text).toBe('Change café.1');
});

test('deleting words shows the removal before the batch and leaves emoji intact', async ({ app }) => {
  const before = 'Ferry 🚢 old route\nMap old old now';
  await write(app, before);
  await open(app).click();
  await find(app).fill(' old');
  await expect(replacement(app)).toHaveValue('');
  await expect(action(app, 'Remove')).toBeEnabled();
  await action(app, 'Review all').click();
  await expect(dialog(app)).toContainText('Ferry 🚢 route');
  await expect(dialog(app)).toContainText('Map now');
  await expectOutline(app, before);
  await action(app, 'Remove all').click();
  await expect(app.locator('.toast')).toContainText('Removed 3 occurrences');
  await expectOutline(app, 'Ferry 🚢 route\nMap now');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, before);
});

test('a sync elsewhere preserves the exclusion and keyboard position in a batch', async ({ app, server }) => {
  const other = new Outline();
  await write(app, 'First bus stop\nSecond bus stop');
  await synced(app);
  await exchange(other, app, server);
  await open(app).click();
  await find(app).fill('bus');
  await replacement(app).fill('train');
  await action(app, 'Review all').click();
  const keep = dialog(app).getByRole('checkbox', { name: /Second bus/ });
  await keep.press('Space');
  await expect(keep).not.toBeChecked();
  other.run(addTo(other, NOTES, [{ text: 'Buy a map', children: [] }]).drafts);
  await exchange(other, app, server);
  await expect(bullet(app, 'Buy a map')).toBeVisible();
  await expect(keep).toBeFocused();
  await expect(keep).not.toBeChecked();
  await expect(dialog(app)).toContainText('1 occurrence in 1 bullet');
});

test('a changed note and a move to Private on another device invalidate the batch and hide the old words', async ({ app, server }) => {
  const other = new Outline();
  other.run(openList(other, PRIVATE));
  const made = addTo(other, NOTES, [{ text: 'Trip', note: 'Old bus route', children: [] }, { text: 'Quiet bus stop', children: [] }]);
  other.run(made.drafts);
  const [trip, quiet] = made.ids;
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Trip')).toBeVisible();
  await open(app).click();
  const box = dialog(app);
  await find(app).fill('bus');
  await replacement(app).fill('rail');
  await action(app, 'Review all').click();
  await expect(box).toContainText('Old rail route');
  await expect(box).toContainText('Quiet rail stop');
  other.run([
    { t: 'text', id: trip!, f: 'note', base: 'Old bus route', v: 'New bus route' },
    ...moveTo(other, [quiet!], PRIVATE, null),
  ]);
  await exchange(other, app, server);
  const again = action(app, 'Review again');
  await expect(again).toBeVisible();
  await expect(action(app, 'Replace all')).not.toBeEnabled();
  await expect(box).not.toContainText(/Old|Quiet/);
  await again.click();
  await expect(box).toContainText('New rail route');
  await expect(box).not.toContainText('Quiet');
  await action(app, 'Cancel').click();
  await expectOutline(app, 'Trip | New bus route');
});

test('a narrow phone replaces text offline and keeps it through a reload', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 600 }, colorScheme: 'dark' });
  const word = 'a'.repeat(60);
  await write(phone, word + ' bus\nTicket bus');
  await synced(phone);
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await phone.context().setOffline(true);
  await phone.reload();
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '24px'));
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await open(phone).tap();
  const box = dialog(phone);
  await find(phone).fill('bus');
  await replacement(phone).fill('train');
  await action(phone, 'Review all').tap();
  await expect(box).toContainText('Ticket train');
  expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await action(phone, 'Replace all').tap();
  await expect(box).toHaveCount(0);
  await phone.waitForFunction(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await phone.reload();
  await expectOutline(phone, word + ' train\nTicket train');
  await phone.context().setOffline(false);
  await synced(phone);
  await expectOutline(await device(), word + ' train\nTicket train');
});

test('a new date is rejected and a multiline note keeps its other spellings and protected text', async ({ app, server }) => {
  const other = new Outline();
  const note = "don't pick\ndon’t pick\n`don't` [don't](https://example.org)\nDeadline @2032-04-23";
  const made = addTo(other, NOTES, [{ text: 'Choosing', note, children: [] }]);
  other.run(made.drafts);
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Choosing')).toBeVisible();
  await open(app).click();
  await find(app).fill("don't");
  await replacement(app).fill('@2030-09-01');
  await expect(dialog(app)).toContainText('Skipped 1');
  await expect(action(app, 'Replace')).toBeDisabled();
  await replacement(app).fill('wait\nthen');
  await expect(dialog(app)).toContainText('wait then pick');
  await action(app, 'Replace').click();
  await action(app, 'Cancel').click();
  await synced(app);
  await exchange(other, app, server);
  expect(other.get(made.ids[0]!)?.note).toBe(note.replace("don't", 'wait\nthen'));
});
