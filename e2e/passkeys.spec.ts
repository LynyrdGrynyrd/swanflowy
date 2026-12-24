import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices, type Page } from '@playwright/test';
import { expect, part, PASSWORD, synced, test, write, type TestServer } from './fixtures.ts';

/** Gives a page a device that keeps passkeys, where a fingerprint is always right. */
async function withPasskeys(page: Page) {
  const chrome = await page.context().newCDPSession(page);
  await chrome.send('WebAuthn.enable');
  const { authenticatorId } = await chrome.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return {
    credentials: async () => (await chrome.send('WebAuthn.getCredentials', { authenticatorId })).credentials,
    verified: (isUserVerified: boolean) => chrome.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified }),
  };
}

async function openPasskeys(page: Page, server: TestServer) {
  await page.goto(`${server.url}/#/settings`);
  await part(page, 'Signing in');
}

async function add(page: Page, name = 'My laptop') {
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await page.getByLabel('Name, to tell them apart').fill(name);
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.part .entry', { hasText: name })).toContainText('not used yet');
}

async function signOut(page: Page) {
  await part(page, 'Signed-in devices');
  await page.getByRole('button', { name: 'Sign out here' }).click();
  // The page is loaded again then, and the form is there a moment before that.
  const loaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await loaded;
  await expect(page.getByLabel('Password')).toBeVisible();
}

test('a passkey: add one, sign in with it, and remove it', async ({ app, server }) => {
  const device = await withPasskeys(app);
  await write(app, 'Hello');
  await synced(app);
  await openPasskeys(app, server);
  await app.getByRole('button', { name: 'Add a passkey' }).click();
  await app.getByLabel('Your password').fill('not the password');
  await app.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.getByRole('alert')).toHaveText('Wrong password');
  await app.getByRole('button', { name: 'Cancel' }).click();
  await add(app);
  expect(await device.credentials()).toMatchObject([{ isResidentCredential: true, rpId: 'localhost' }]);
  // A second one in the same place would only be confusing.
  await app.getByRole('button', { name: 'Add a passkey' }).click();
  await app.getByLabel('Your password').fill(PASSWORD);
  await app.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.getByRole('alert')).toContainText('There is a passkey for this address already');
  await app.getByRole('button', { name: 'Cancel' }).click();

  await signOut(app);
  await app.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(app.locator('.outline')).toContainText('Hello');
  await openPasskeys(app, server);
  await expect(app.locator('.part .entry', { hasText: 'My laptop' })).toContainText('last used');

  await app.getByRole('button', { name: 'Remove' }).click();
  await expect(app.getByText('My laptop can’t sign in any more')).toBeVisible();
  await expect(app.locator('.part .entry')).toHaveCount(0);
  await app.reload();
  await signOut(app);
  await expect(app.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(app.getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0);
});

test('only passkeys are allowed: the password is refused, and the passkey takes its place', async ({ app, server }) => {
  const laptop = await withPasskeys(app);
  await openPasskeys(app, server);
  await add(app);
  const only = app.getByLabel('Only allow passkeys');
  await expect(only).toBeDisabled();
  await signOut(app);
  await app.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await app.waitForSelector('.outline');
  await openPasskeys(app, server);
  await laptop.verified(false);
  await only.click();
  await expect(app.getByText('No passkey was used')).toBeVisible();
  await expect(only).not.toBeChecked();
  await laptop.verified(true);
  await only.click();
  await expect(only).toBeChecked();
  await expect(app.locator('.part > summary', { hasText: 'Signing in' })).toContainText('Only passkeys');

  // The last way in can't be taken away.
  await app.getByRole('button', { name: 'Remove' }).click();
  await expect(app.getByText('Allow the password again first')).toBeVisible();
  // Changing the password asks for the passkey.
  await app.getByRole('button', { name: 'Change password' }).click();
  await expect(app.getByLabel('Current password')).toHaveCount(0);
  await app.getByLabel('New password').fill('another long password');
  await app.getByRole('button', { name: 'Change password' }).click();
  await expect(app.getByText('Password changed')).toBeVisible();

  await part(app, 'Signed-in devices');
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await app.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(app.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible();
  await expect(app.getByLabel('Password')).toHaveCount(0);
  const refused = await app.evaluate(async (password) => (await fetch('/api/login', { method: 'POST', headers: { 'x-swanflowy': '1' }, body: JSON.stringify({ password }) })).status, 'another long password');
  expect(refused).toBe(403);
  await app.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await app.waitForSelector('.outline');
  await openPasskeys(app, server);
  await only.click();
  await expect(only).not.toBeChecked();
});

test('the page for agents, and the one for the Android app, take a passkey', async ({ app, server }) => {
  const laptop = await withPasskeys(app);
  await openPasskeys(app, server);
  await add(app);
  let got = '';
  const program = createServer((req, res) => {
    if (req.url!.startsWith('/callback')) got = req.url!;
    res.end('done');
  });
  await new Promise<void>((r) => program.listen(0, '127.0.0.1', r));
  const redirect = `http://localhost:${(program.address() as AddressInfo).port}/callback`;
  const { client_id } = (await (await fetch(`${server.url}/oauth/register`, { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }) })).json()) as { client_id: string };
  await app.goto(`${server.url}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id, redirect_uri: redirect, code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' })}`);
  const button = app.getByRole('button', { name: 'Use a passkey' });
  await button.click(); // nothing chosen yet: the browser asks for it
  await app.getByLabel('Only read').check();
  await laptop.verified(false);
  await button.click();
  await expect(app.getByRole('alert')).toContainText('No passkey was used');
  await laptop.verified(true);
  await button.click();
  await expect(app.locator('body')).toHaveText('done');
  expect(new URL(got, redirect).searchParams.get('code')).toMatch(/^[\w-]{43}$/);
  program.close();

  // What the app does: open the page with the hash of its secret, and trade in the code that the page hands it.
  const verifier = 'v'.repeat(43);
  const code_challenge = Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(verifier))).toString('base64url');
  await app.goto(`${server.url}/api/app/sign-in?${new URLSearchParams({ code_challenge, state: 's'.repeat(43) })}`);
  await app.getByRole('button', { name: 'Use a passkey' }).click();
  await expect(app.getByRole('heading')).toHaveText('You are signed in');
  const link = await app.getByRole('link', { name: 'Open Swanflowy' }).getAttribute('href');
  expect(link).toMatch(/^intent:\/\/signed-in\?code=[\w-]{43}&state=s{43}#Intent;scheme=app\.swanflowy;package=app\.swanflowy;end$/);
  const answer = await fetch(`${server.url}/api/login`, {
    method: 'POST', headers: { 'x-swanflowy': '1', origin: 'https://localhost' }, body: JSON.stringify({ code: link!.match(/code=([\w-]+)/)![1], verifier, token: true }),
  });
  expect(((await answer.json()) as { token: string }).token).toMatch(/^[\w-]{43}$/);
});

test('the Android app signs in through the browser, also when Android closed it meanwhile', async ({ app, server, browser }) => {
  void app; // the server has its password from it
  const phone = await browser.newContext(devices['Pixel 7']);
  let link = '';
  await phone.exposeFunction('openedWith', () => link);
  // As much of Android as this takes: what the app calls there does nothing, but tells which address opened the app.
  await phone.addInitScript(() => {
    if (location.host !== 'localhost') return;
    const methods = ['addListener', 'schedule', 'connect', 'answered', 'permission', 'speech', 'setStyle'].map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' }));
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: ['App', 'Phone', 'Reminders', 'SystemBars'].map((name) => ({ name, methods })),
        nativePromise: () => Promise.resolve({ done: [] }),
        nativeCallback: (_plugin: string, _method: string, { eventName }: { eventName: string }, tell: (e: { url: string }) => void) => {
          if (eventName === 'appUrlOpen') void (window as unknown as { openedWith: () => Promise<string> }).openedWith().then((url) => url && tell({ url }));
          return Promise.resolve('id');
        },
      },
    });
  });
  // The app is at https://localhost on a phone, and the server at an address of its own.
  await phone.route(/^https:\/\/(localhost|notes\.example\.com)\//, async (route) => {
    const { host, pathname, search } = new URL(route.request().url());
    const response = await route.fetch({ url: server.url + pathname + search, headers: { ...(await route.request().allHeaders()), host, 'x-forwarded-proto': 'https' } });
    // The files are in the app there, and come without the rules of the server's pages.
    if (host === 'localhost') return route.fulfill({ body: await response.body(), contentType: response.headers()['content-type'] });
    if (pathname !== '/api/status') return route.fulfill({ response });
    return route.fulfill({ response, json: { ...(await response.json()) as object, passkey: true } });
  });
  const page = await phone.newPage();
  await page.goto('https://localhost/');
  await page.getByLabel('Server address').fill('notes.example.com');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page).toHaveURL(/^https:\/\/notes\.example\.com\/api\/app\/sign-in\?code_challenge=[\w-]{43}&state=[\w-]{43}$/);
  await page.getByLabel('Your Swanflowy password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const href = (await page.getByRole('link', { name: 'Open Swanflowy' }).getAttribute('href'))!;
  const back = href.replace(/^intent:/, 'app.swanflowy:').replace(/#Intent.*/, '');

  // Another app may send ours such an address. It has no idea what we asked for.
  link = back.replace(/state=.*/, `state=${'x'.repeat(43)}`);
  await page.goto('https://localhost/');
  await expect(page.getByLabel('Server address')).toBeVisible();
  link = back;
  await page.reload();
  await page.waitForFunction(() => location.hash === '#/today');
  await page.goto('https://localhost/#/');
  await write(page, 'Written on the phone');
  await synced(page);
  // Android tells it again when it opens the app from the list of recent ones.
  await page.reload();
  await expect(page.locator('.outline')).toContainText('Written on the phone');
  await expect(page.locator('.toast')).toHaveCount(0);
  await phone.unrouteAll({ behavior: 'ignoreErrors' });
  await phone.close();
});
