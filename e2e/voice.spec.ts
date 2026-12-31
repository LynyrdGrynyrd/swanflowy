import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices, type Locator } from '@playwright/test';
import { formatDate } from '@swanflowy/core';
import { expect, expectOutline, part, synced, test as base } from './fixtures.ts';

// A one-second reading can come and go between the usual assertion retries.
const oneSecond = (status: Locator) => expect.poll(() => status.allTextContents(), { intervals: [100] }).toEqual(['0:01']);

/** Stands in for the service that turns speech into text. */
type Service = { url: string; text: string | null | Promise<string>; heard: number[] };
const test = base.extend<{ service: Service }>({
  service: async ({}, use) => {
    const service: Service = { url: '', text: '', heard: [] };
    const http = createServer((req, res) => {
      let size = 0;
      req.on('data', (c: Buffer) => { size += c.length; }).on('end', async () => {
        service.heard.push(size);
        const text = await service.text;
        res.writeHead(text === null ? 500 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(text === null ? {} : { text }));
      });
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    service.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/v1`;
    await use(service);
    http.close();
  },
});

test('speak: set up, record, add, and nothing gets lost when the service fails', async ({ app, server, service, problems }) => {
  const box = app.getByRole('dialog', { name: 'Quick add' });
  // Without anything that writes it down there is no microphone, unless someone came to speak.
  await app.keyboard.press('ControlOrMeta+j');
  await expect(box.getByRole('button', { name: 'Attach file' })).toBeVisible();
  await expect(box.getByRole('button', { name: 'Speak' })).toHaveCount(0);
  await app.keyboard.press('Escape');
  await app.goto(`${server.url}/#/add?voice`);
  await expect(box.getByRole('alert')).toContainText('needs a service');
  await box.getByRole('button', { name: 'Set up' }).click();
  // It brings you to the right part of the settings.
  await app.getByText('Another service').click();
  await app.getByLabel('Address').fill(service.url);
  await app.getByLabel('Key from OpenAI').fill('k-123');
  await app.locator('form', { has: app.getByLabel('Address') }).getByRole('button', { name: 'Save' }).click();
  const entry = app.locator('.entry', { hasText: new URL(service.url).host });
  await expect(entry).toBeVisible();
  await entry.getByRole('button', { name: 'Change' }).click();
  await expect(app.getByLabel('Key', { exact: true })).toHaveAttribute('placeholder', 'Saved on your server');
  await app.goto(`${server.url}/#/`);

  service.text = 'Remind me to call Ana tomorrow at nine.';
  await app.keyboard.press('ControlOrMeta+j');
  await box.getByRole('button', { name: 'Speak' }).click();
  await oneSecond(box.getByRole('status'));
  await expect(box.getByRole('status')).toHaveAttribute('aria-live', 'off');
  await expect(box.locator('[aria-live=polite]')).toHaveText('Listening');
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('Call Ana tomorrow at 9');
  await expect(box.locator('.chips')).toContainText('Tomorrow 9:00');
  await expect(box.getByRole('status')).toHaveText('Tomorrow 9:00 AM. Draft saved here.');
  expect(service.heard[0]).toBeGreaterThan(1000);

  // Adding while still speaking takes along what is being said.
  service.text = 'Buy milk.';
  await box.getByRole('button', { name: 'Speak' }).click();
  await oneSecond(box.getByRole('status'));
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(box).toHaveCount(0);
  const tomorrow = new Date(Date.now() + 86_400_000);
  await app.locator('.toast').getByRole('button', { name: 'Show' }).click();
  await expectOutline(app, `
    Call Ana @${formatDate(tomorrow)} 09:00
    Buy milk`);

  service.text = null;
  await app.keyboard.press('ControlOrMeta+j');
  await box.getByRole('radio', { name: 'Note' }).click();
  await box.getByRole('button', { name: 'Speak' }).click();
  await oneSecond(box.getByRole('status'));
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.getByRole('alert')).toContainText('error 500');
  service.text = 'It works again.';
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('It works again');
  service.text = null;
  await box.getByRole('button', { name: 'Speak' }).click();
  await oneSecond(box.getByRole('status'));
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.getByRole('alert')).toBeVisible();
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.locator('.toast')).toContainText('Added to Inbox');
  await app.locator('aside').getByRole('link', { name: /^Inbox/ }).click();
  await expect(app.locator('.files').first()).toContainText('Voice note');

  // Escape first ends the listening, and then closes the box.
  await app.keyboard.press('ControlOrMeta+j');
  await box.getByRole('button', { name: 'Speak' }).click();
  await oneSecond(box.getByRole('status'));
  await box.getByRole('textbox').press('Escape');
  await expect(box.getByRole('button', { name: 'Speak' })).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  // The browser itself reports the two failed requests.
  problems.splice(0, problems.length, ...problems.filter((p) => !/status of 424/.test(p)));
});

test('typing while speaking survives both a late transcript and Escape', async ({ app, server, service }) => {
  // Configure the service before opening Quick add. Hold only the transcript, not the readiness check.
  const ready = await app.request.post(`${server.url}/api/voice`, { data: { url: service.url, key: 'k' }, headers: { 'x-swanflowy': '1' } });
  expect(await ready.json()).toMatchObject({ ready: true });
  let release!: (text: string) => void;
  service.text = new Promise<string>((done) => { release = done; });
  await app.keyboard.press('ControlOrMeta+j');
  const box = app.getByRole('dialog', { name: 'Quick add' });
  const field = box.getByRole('textbox');
  const speak = box.getByRole('button', { name: 'Speak' });
  await field.fill('Pack');
  await speak.click();
  await oneSecond(box.getByRole('status'));
  await field.fill('Pack lunch');
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.getByRole('status')).toHaveText('Writing it down…');
  await field.fill('Pack lunch for two');
  release('Bring tickets.');
  await expect(field).toHaveValue('Pack lunch for two\nBring tickets');
  await speak.click();
  await expect(box.getByRole('button', { name: 'Stop' })).toBeVisible();
  await field.fill('Just the tickets');
  await field.press('Escape');
  await expect(speak).toBeVisible();
  await expect(field).toHaveValue('Just the tickets');
});

test('canceling a retry leaves the original recording available to attach', async ({ app }) => {
  await app.route('**/api/voice', (route) => route.fulfill({ json: { ready: true } }));
  let release!: () => void;
  const wait = new Promise<void>((done) => { release = done; });
  let retry = false;
  await app.route('**/api/transcribe', async (route) => {
    if (!retry) return route.fulfill({ json: { text: '' } });
    await wait;
    await route.fulfill({ json: { text: 'Too late' } });
  });
  await app.keyboard.press('ControlOrMeta+j');
  const box = app.getByRole('dialog', { name: 'Quick add' });
  await box.getByRole('button', { name: 'Speak' }).click();
  await oneSecond(box.getByRole('status'));
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.getByRole('alert')).toContainText('No words were understood');
  retry = true;
  await box.getByRole('button', { name: 'Try again' }).click();
  await expect(box.getByRole('status')).toHaveText('Writing it down…');
  await box.getByRole('textbox').press('Escape');
  const reply = app.waitForResponse('**/api/transcribe');
  release();
  await reply;
  await expect(box.getByRole('button', { name: 'Attach the recording' })).toBeVisible();
  await box.getByRole('button', { name: 'Attach the recording' }).click();
  await expect(box.locator('.chips')).toContainText('Voice note');
  await expect(box.getByRole('textbox')).toHaveValue('');
});

test('typing into a phone transcript survives later words and the final result', async ({ page, server }) => {
  // The phone sends the whole transcript so far, and may still correct it at the end.
  await page.addInitScript(() => {
    const methods = ['addListener', 'removeListener', 'speech', 'listen', 'stop', 'cancel', 'schedule', 'connect', 'answered', 'permission', 'setStyle']
      .map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' }));
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: ['App', 'Phone', 'Reminders', 'SystemBars'].map((name) => ({ name, methods })),
        nativePromise: async () => ({ available: true, done: [], state: 'granted' }),
        nativeCallback: (_plugin: string, _method: string, { eventName }: { eventName: string }, tell: (data: { text: string }) => void) => {
          addEventListener(eventName, (e) => tell({ text: (e as CustomEvent<string>).detail }));
          return Promise.resolve('id');
        },
      },
    });
  });
  const say = (event: string, detail: string) => page.evaluate(([event, detail]) =>
    dispatchEvent(new CustomEvent(event, { detail })), [event, detail] as const);
  await page.goto(server.url + '/#/');
  await page.getByRole('button', { name: /this phone only/ }).click();
  await page.getByRole('button', { name: 'Quick add', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Quick add' });
  const field = box.getByRole('textbox');
  await field.fill('Pack');
  await box.getByRole('button', { name: 'Speak' }).click();
  await expect(box.getByRole('button', { name: 'Stop' })).toBeVisible();
  await say('words', 'Bring');
  await expect(field).toHaveValue('Pack\nBring');
  await field.fill('Pack lunch\nBring');
  await say('words', 'Bring tickets');
  await expect(field).toHaveValue('Pack lunch\nBring');
  await say('ended', 'Bring both tickets.');
  await expect(field).toHaveValue('Pack lunch\nBring both tickets');
});

test('several keys: the next one is tried when one does not work', async ({ app, server, service, problems }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Voice notes');
  const form = app.locator('form', { has: app.getByLabel(/^Key/) });
  const add = async (name: string, url: string) => {
    if (name) await app.getByRole('button', { name: 'Add another key' }).click();
    await app.getByText('Another service', { exact: true }).click();
    await app.getByLabel(/^Key/).fill(`k-${name}`);
    if (name) await app.getByLabel('Name').fill(name);
    await app.getByLabel('Address').fill(url);
    await form.getByRole('button', { name: 'Save' }).click();
  };
  // What goes wrong is said in the form, which keeps what was filled in.
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText('Enter a key');
  await add('', 'ftp://127.0.0.1/v1');
  await expect(form.getByRole('alert')).toContainText('has to start with');
  await expect(form.getByLabel('Key from OpenAI')).toHaveValue('k-');
  problems.splice(0, problems.length, ...problems.filter((p) => !/status of 400/.test(p)));
  await app.reload();
  await part(app, 'Voice notes');
  // Nothing answers at the first one.
  await add('', 'http://127.0.0.1:9/v1');
  await add('Second', service.url);
  const entries = app.locator('.entry .what span');
  await expect(entries).toHaveText(['127.0.0.1:9', 'Second']);

  service.text = 'Buy milk.';
  const box = app.getByRole('dialog', { name: 'Quick add' });
  await app.keyboard.press('ControlOrMeta+j');
  await box.getByRole('button', { name: 'Speak' }).click();
  await oneSecond(box.getByRole('status'));
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('Buy milk');
  await app.keyboard.press('Escape');
  await app.reload();
  await part(app, 'Voice notes');
  await expect(app.locator('.entry').first()).toContainText('Last time:');

  await app.getByRole('button', { name: 'Put first' }).click();
  await expect(entries).toHaveText(['Second', '127.0.0.1:9']);
  await app.locator('.entry').last().getByRole('button', { name: 'Remove' }).click();
  await expect(entries).toHaveText(['Second']);
  problems.splice(0);
});

test('a moment keeps the voice itself, also when nothing can write it down', async ({ app, server, service }) => {
  const box = app.getByRole('dialog', { name: 'Quick add' });
  const speak = async () => {
    await app.getByRole('button', { name: 'Write one down' }).click();
    await box.getByRole('button', { name: 'Speak' }).click();
    await oneSecond(box.getByRole('status'));
  };
  await app.getByRole('button', { name: 'Add a page…' }).click();
  await app.getByLabel('Moments').fill('Kim');
  await app.keyboard.press('Enter');
  await expect(app.locator('.title .text')).toHaveText('Kim');
  await speak();
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expectOutline(app, '    Voice note');

  // With a service the words are there too.
  await app.request.post(`${server.url}/api/voice`, { data: { url: service.url, key: 'k' }, headers: { 'x-swanflowy': '1' } });
  service.text = 'She asked why the moon follows us.';
  await speak();
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.locator('.chips')).toContainText('Voice note');
  await expect(box.getByLabel('What is on your mind?')).toHaveValue('She asked why the moon follows us');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expectOutline(app, `
    She asked why the moon follows us
    Voice note`);
  await synced(app);
  await expect(app.locator('.attachment')).toHaveCount(2);
  await app.getByRole('button', { name: /^Play Voice note/ }).first().click();
  await expect.poll(() => app.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
});

test('on a phone, one to-do after another is spoken, and a recording belongs to one of them', async ({ device, server, service, problems }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.request.post(`${server.url}/api/voice`, { data: { url: service.url, key: 'k' }, headers: { 'x-swanflowy': '1' } });
  await phone.reload();
  const box = phone.getByRole('dialog', { name: 'Quick add' });
  const added = box.locator('.added');
  await phone.getByRole('button', { name: 'Quick add' }).tap();
  const speak = async (end: 'Add' | 'Stop') => {
    await box.getByRole('button', { name: 'Speak' }).tap();
    await oneSecond(box.locator('.voice-state'));
    await box.getByRole('button', { name: end, exact: true }).tap();
  };
  for (const text of ['Buy milk', 'Call Ana']) {
    service.text = `${text}.`;
    await speak('Add');
    await expect(box.locator('.voice-state')).toHaveCount(0);
    await expect(added).toHaveText('Added to Inbox');
    await expect(box.getByRole('textbox')).toHaveValue('');
  }

  // Nobody could write it down, so the recording goes along with the to-do it was made for, and with no other.
  service.text = null;
  await box.getByRole('textbox').fill('Water the plants');
  await speak('Stop');
  await expect(box.getByRole('alert')).toContainText('error 500');
  await box.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(added).toBeVisible();
  await expect(box.getByRole('alert')).toHaveCount(0);
  await box.getByRole('textbox').fill('Return the books');
  await box.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(added).toBeVisible();
  await phone.goto(`${server.url}/#/inbox`);
  await expectOutline(phone, `
    Return the books
    Water the plants
    Call Ana
    Buy milk`);
  await expect(phone.locator('.outline .attachment')).toHaveCount(1);
  problems.splice(0, problems.length, ...problems.filter((p) => !/status of 424/.test(p)));
});
