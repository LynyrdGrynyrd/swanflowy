import type { Page } from '@playwright/test';
import { Outline } from '@swanflowy/core';
import { caretIn, exchange, expect, expectOutline, focusedText, menu, synced, test, write } from './fixtures.ts';

const command = 'Use as template…';
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Use as template' });
const date = (page: Page) => dialog(page).getByLabel('Date', { exact: true });
const action = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });

test('review a template by keyboard, cancel, then insert a whole list with one Undo and Redo', async ({ app }) => {
  await write(app, 'Meeting {{date}}\n  Agenda\n    Minutes\nNext meeting');
  await caretIn(app, 'Minutes');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('Send on {{date}}');
  const source = 'Meeting {{date}}\n  Agenda\n    Minutes | Send on {{date}}';
  const before = source + '\nNext meeting';
  const after = source + '\nMeeting 2028-02-29\n  Agenda\n    Minutes | Send on 2028-02-29\nNext meeting';
  const actions = app.getByRole('button', { name: 'Actions for Meeting {{date}}' });
  await actions.press('Enter');
  await app.getByRole('menuitem', { name: 'More…' }).press('Enter');
  await app.getByRole('menuitem', { name: command }).press('Enter');
  await expect(date(app)).toBeFocused();
  await date(app).fill('2028-02-29');
  await expect(dialog(app)).toContainText('Meeting {{date}}');
  await expect(dialog(app)).toContainText('Meeting 2028-02-29');
  await expect(dialog(app)).toContainText('Send on 2028-02-29');
  await app.keyboard.press('Escape');
  await expect(actions).toBeFocused();
  await expectOutline(app, before);

  await menu(app, 'Meeting', command);
  await date(app).fill('2028-02-29');
  await action(app, 'Insert copy').press('Enter');
  await expectOutline(app, after);
  await expect.poll(() => focusedText(app)).toBe('|Meeting 2028-02-29');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, before);
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expectOutline(app, after);
});

test('a peer changing a child note requires another review with the chosen date', async ({ app, server }) => {
  await write(app, 'Trip {{date}}\n  Train');
  await synced(app);
  const peer = new Outline();
  await exchange(peer, app, server);
  const train = peer.all().find((n) => n.text === 'Train')!;
  await menu(app, 'Trip', command);
  await date(app).fill('2028-10-29');
  await expect(action(app, 'Insert copy')).toBeEnabled();
  peer.run([{ t: 'text', id: train.id, f: 'note', base: '', v: 'Depart {{date}}' }]);
  await exchange(peer, app, server);
  await expect(dialog(app).getByRole('alert')).toBeVisible();
  await expect(action(app, 'Insert copy')).toBeDisabled();
  await date(app).fill('2028-10-30');
  await expect(action(app, 'Insert copy')).toBeDisabled();
  await action(app, 'Review again').press('Enter');
  await expect(dialog(app)).toContainText('Depart 2028-10-30');
  await action(app, 'Insert copy').click();
  await expectOutline(app, 'Trip {{date}}\n  Train | Depart {{date}}\nTrip 2028-10-30\n  Train | Depart 2028-10-30');
});

test('a child that would schedule a reminder blocks the template but Duplicate keeps the literal text', async ({ app }) => {
  const source = 'Trip {{date}}\n  Reserve seats @{{date}} 09:00';
  await write(app, source);
  await menu(app, 'Trip', command);
  await expect(dialog(app).getByRole('alert')).toContainText(/date|reminder|schedule/i);
  await expect(action(app, 'Insert copy')).toBeDisabled();
  await action(app, 'Cancel').click();
  await expectOutline(app, source);
  await menu(app, 'Trip', 'Duplicate');
  await expectOutline(app, source + '\n' + source);
});

test('a narrow template preview works offline across midnight and syncs plain dates across time zones', async ({ device }) => {
  const west = await device({ timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 600 } });
  const source = 'Departure {{date}} 09:00';
  const after = source + '\nDeparture 2028-03-11 09:00';
  await write(west, source);
  await synced(west);
  await west.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await west.context().setOffline(true);
  await west.reload();
  // From 11:59 PM Pacific time through the spring clock change to 9 AM.
  await west.clock.setFixedTime(new Date('2028-03-12T07:59:59Z'));
  await menu(west, 'Departure', command);
  await expect(date(west)).toHaveValue('2028-03-11');
  expect(await dialog(west).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const morning = new Date('2028-03-12T16:00:00Z');
  await west.clock.setFixedTime(morning);
  await expect(date(west)).toHaveValue('2028-03-11');
  await action(west, 'Insert copy').click();
  await expectOutline(west, after);
  await west.waitForFunction(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await west.reload();
  await expectOutline(west, after);
  await west.context().setOffline(false);
  await synced(west);

  const east = await device({ timezoneId: 'Asia/Tokyo' });
  await east.clock.setFixedTime(morning);
  await expectOutline(east, after);
  await menu(east, 'Departure', command);
  await expect(date(east)).toHaveValue('2028-03-13');
  await action(east, 'Cancel').click();
  await east.getByRole('searchbox').fill('has:date');
  await expect(east.getByRole('status')).toHaveText('Nothing found');
});

test('a phone can review a long template from the editing toolbar', async ({ device }) => {
  const phone = await device({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  const source = ['Itinerary', ...Array.from({ length: 32 }, (_, i) => '  Stop ' + (i + 1)), '  Return {{date}}'].join('\n');
  await write(phone, source);
  await caretIn(phone, 'Itinerary');
  await phone.getByRole('toolbar', { name: 'Edit bullet' }).getByRole('button', { name: 'More', exact: true }).tap();
  await phone.getByRole('menuitem', { name: 'More…' }).tap();
  await phone.getByRole('menuitem', { name: command }).tap();
  await date(phone).fill('2028-03-12');
  await expect(dialog(phone)).not.toContainText('Return');
  await action(phone, 'Show more').tap();
  await expect(dialog(phone)).toContainText('Return 2028-03-12');
  for (const name of ['Cancel', 'Insert copy']) await expect(action(phone, name)).toBeInViewport({ ratio: 1 });
  await action(phone, 'Insert copy').tap();
  await expectOutline(phone, source + '\n' + source.replace('{{date}}', '2028-03-12'));
});
