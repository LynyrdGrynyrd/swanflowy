import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, PASSWORD, test } from './fixtures.ts';

/** What Claude or ChatGPT does when Swanflowy is added there; `answers` is the program that waits for the result. */
test('a program connects through the sign-in page, and other websites cannot use that page', async ({ app, server }) => {
  const got: string[] = [];
  let evil = '';
  const other = createServer((req, res) => {
    if (req.url!.startsWith('/callback')) got.push(req.url!);
    res.setHeader('content-type', 'text/html').end(req.url === '/evil' ? evil : 'done');
  });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  const redirect = `http://localhost:${(other.address() as AddressInfo).port}/callback`;
  const { client_id } = (await (await fetch(`${server.url}/oauth/register`, { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }) })).json()) as { client_id: string };
  const asked = { response_type: 'code', client_id, redirect_uri: redirect, state: 's', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' };

  evil = `<form method="post" action="${server.url}/oauth/authorize">${Object.entries({ ...asked, access: 'write', answer: 'yes', password: 'a wrong one' })
    .map(([k, v]) => `<input name="${k}" value="${v}">`).join('')}<button>Win a prize</button></form>`;
  for (let i = 0; i < 6; i++) {
    await app.goto(redirect.replace('/callback', '/evil'));
    const [answer] = await Promise.all([app.waitForResponse('**/oauth/authorize'), app.getByRole('button').click()]);
    expect(answer.status()).toBe(403);
  }

  await app.goto(`${server.url}/oauth/authorize?${new URLSearchParams(asked)}`);
  await expect(app.getByRole('heading')).toHaveText('Connect to your outline?');
  await app.getByLabel('Your Swanflowy password').fill(PASSWORD);
  await app.getByRole('button', { name: 'Connect' }).click(); // nothing chosen yet: the browser asks for it
  await expect(app.getByRole('heading')).toHaveText('Connect to your outline?');
  await app.getByLabel('Only read').check();
  await app.getByLabel('Your Swanflowy password').press('Enter'); // the same as Connect, and not Cancel
  await expect(app.locator('body')).toHaveText('done');
  expect(new URL(got[0]!, redirect).searchParams.get('code')).toMatch(/^[\w-]{43}$/);
  other.close();
});
