import { CLIENT } from '../server/test/made-up-google.ts';
import { choose, expect, part, test as base } from './fixtures.ts';
import { withGoogle } from './made-up-google.ts';

const test = base.extend({
  server: async ({}, use) => withGoogle(async (server) => use(server)),
});

function download(back: string) {
  return JSON.stringify({ web: {
    client_id: CLIENT.id, client_secret: CLIENT.secret, redirect_uris: [back],
    project_id: 'not-sent', token_uri: 'https://example.org/not-used',
  } });
}

test('a Google client file only fills the two fields until the writer signs in', async ({ app, server }) => {
  const back = server.url + '/api/google/back';
  const sent: string[] = [];
  app.on('request', (r) => {
    if (r.method() === 'POST' && r.url() === server.url + '/api/google') sent.push(r.postData()!);
  });
  await app.getByRole('link', { name: 'Settings', exact: true }).click();
  await part(app, 'Google');
  const pick = app.getByRole('button', { name: 'Choose Google client file' });
  const file = (contents: string) => choose(app, () => pick.press('Enter'), {
    name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(contents),
  });
  const id = app.getByLabel('Client ID');
  const secret = app.getByLabel('Client secret');
  const alert = app.getByRole('alert');
  await file('not-json-' + CLIENT.secret);
  await expect(alert).toContainText('Web application');
  await expect(alert).not.toContainText(CLIENT.secret);
  await file(download(back + '/'));
  await expect(alert).toContainText('exact redirect URI');
  await expect(id).toHaveValue('');
  await expect(secret).toHaveValue('');
  await file(download(back));
  await expect(id).toHaveValue(CLIENT.id);
  await expect(secret).toHaveAttribute('type', 'password');
  await expect(secret).toHaveValue(CLIENT.secret);
  await expect(alert).toHaveCount(0);
  await file(download(back + '/'));
  await expect(alert).toContainText('exact redirect URI');
  await expect(id).toHaveValue('');
  await expect(secret).toHaveValue('');
  await file(download(back));
  await expect(secret).toHaveValue(CLIENT.secret);
  await part(app, 'Google');
  await expect(id).toHaveCount(0);
  await part(app, 'Google');
  await expect(id).toHaveValue('');
  await expect(secret).toHaveValue('');
  await file(download(back));
  await expect(secret).toHaveValue(CLIENT.secret);
  expect(sent).toEqual([]);
  expect(await app.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(CLIENT.secret);
  await app.getByRole('button', { name: 'Sign in with Google' }).click();
  await expect(app.getByRole('link', { name: 'Only contacts' })).toBeVisible();
  expect(sent.map((body) => JSON.parse(body))).toEqual([CLIENT]);
});

test('an unfinished file read cannot overwrite a manual entry or refill a reopened form', async ({ app, server }) => {
  await app.getByRole('link', { name: 'Settings', exact: true }).click();
  await part(app, 'Google');
  await app.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      const text = await read.call(this);
      const wait = new Promise<void>((resolve) => addEventListener('finish-read', () => resolve(), { once: true }));
      document.body.dataset.waiting = 'yes';
      await wait;
      return text;
    };
  });
  for (const close of [false, true]) {
    await choose(app, () => app.getByRole('button', { name: 'Choose Google client file' }).click(), {
      name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(download(server.url + '/api/google/back')),
    });
    await expect(app.locator('body')).toHaveAttribute('data-waiting', 'yes');
    if (close) {
      await part(app, 'Google');
      await expect(app.getByLabel('Client ID')).toHaveCount(0);
      await part(app, 'Google');
    } else await app.getByLabel('Client ID').fill('typed instead');
    await app.evaluate(() => { delete document.body.dataset.waiting; dispatchEvent(new Event('finish-read')); });
    await expect(app.getByLabel('Client ID')).toHaveValue(close ? '' : 'typed instead');
    await expect(app.getByLabel('Client secret')).toHaveValue('');
  }
});
