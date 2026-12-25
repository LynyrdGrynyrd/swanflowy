import type { Page } from '@playwright/test';
import { addDays, addTo, CHECK_INS, checkIn, formatDate, Outline, WEATHER, type Place } from '@swanflowy/core';
import { expect, part, test } from './fixtures.ts';

const PLACES: Place[] = [
  { name: 'Springfield, Illinois, United States', latitude: 39.8, longitude: -89.64, timezone: 'America/Chicago' },
  { name: 'Springfield, Ohio, United States', latitude: 39.92, longitude: -83.81, timezone: 'America/New_York' },
];
const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);

test('a place is found by its name, and the weather is off until one is chosen', async ({ app, server }) => {
  // What the service says is made up here. Nothing goes there: there is no day yet to ask about.
  await app.route('**/api/services/places?*', (route) => route.fulfill({ json: new URL(route.request().url()).searchParams.get('name') === 'springfield' ? PLACES : [] }));
  await app.goto(`${server.url}/#/settings`);
  const now = app.locator('.part .part').filter({ hasText: 'Weather' }).locator('summary small');
  await part(app, 'Weather');
  await expect(now).toHaveText('Off');
  await app.getByLabel('Town').fill('nowhere');
  await app.keyboard.press('Enter');
  await expect(app.getByText('No such place was found')).toBeVisible();
  await app.getByLabel('Town').fill('springfield');
  await app.getByRole('button', { name: 'Find' }).click();
  await app.getByRole('button', { name: 'Springfield, Ohio' }).click();
  await expect(now).toHaveText('Springfield');
  await app.reload();
  await part(app, 'Weather');
  await expect(app.getByText('The place is Springfield, Ohio, United States.')).toBeVisible();
  await expect(app.getByRole('link', { name: 'Open-Meteo.com' })).toHaveAttribute('href', 'https://open-meteo.com/');
  await app.getByRole('button', { name: 'Turn off' }).click();
  await expect(now).toHaveText('Off');
});

test('the weather is on the days that have it, and there is nothing to tap on the others', async ({ app, server }) => {
  const yesterday = formatDate(addDays(new Date(), -1));
  const o = new Outline();
  // The server gives those that it adds an id that says so.
  for (const [id, text, note] of [['walk', 'Walk', '#walk yes or no'], [`${WEATHER}1`, 'Rain', '#rain yes or no'], [`${WEATHER}2`, 'Daily high', '#daily-high number in °F']] as const) {
    o.run(addTo(o, CHECK_INS, [{ text, note, children: [] }]).drafts.map((d) => (d.t === 'create' && d.node.parent === CHECK_INS ? { ...d, id, node: { ...d.node, id } } : d)));
  }
  for (const [key, kind, value] of [['walk', 'yes', 1], ['rain', 'yes', 1], ['daily-high', 'number', 48]] as const) o.run(checkIn(o, yesterday, { key, kind }, value));
  const sent = await app.request.post(`${server.url}/api/sync`, { data: o.nextRequest(), headers: { 'x-swanflowy': '1' } });
  expect(sent.ok(), await sent.text()).toBe(true);

  await go(app, `#/${yesterday}`);
  await expect(app.locator('.title .check-line')).toHaveText('WalkRain48 °F daily highWeather data by Open-Meteo.com');
  await app.locator('.title').getByRole('button', { name: 'Rain' }).click();
  await expect(app.locator('.title .check-line')).toHaveText('Walk48 °F daily highWeather data by Open-Meteo.com');
  await go(app, '#/today');
  await expect(app.locator('.check-line')).toHaveText('Walk');
  await go(app, '#/journal');
  await expect(app.locator('.day h2 small')).toHaveText('walk · 48 °F daily high');
  await expect(app.locator('.page > .source')).toHaveText('Weather data by Open-Meteo.com');
  // It is something to compare with, and has no button and no chart of its own.
  await expect(app.locator('.chips')).toHaveText('Walk');
  await go(app, '#/trends');
  await expect(app.locator('.trends h2')).toHaveText(['Walk']);
});
