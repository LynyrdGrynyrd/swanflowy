import { expect, it } from 'vitest';
import { googleClient } from '../src/panels/googleClient.ts';

// Google’s Web application example at https://googleapis.github.io/google-api-python-client/docs/client-secrets.html
const back = 'https://www.example.com/api/google/back';
const web = {
  client_id: 'example-id',
  client_secret: 'example-secret',
  redirect_uris: ['https://www.example.com/oauth2callback', back],
  auth_uri: 'https://accounts.google.com/o/oauth2/auth',
  token_uri: 'https://accounts.google.com/o/oauth2/token',
};

it('takes just the ID and secret when one of the listed addresses matches', () => {
  expect(googleClient(JSON.stringify({ web }), back)).toEqual({ id: web.client_id, secret: web.client_secret });
});

it('rejects other files without repeating their contents, even on a JSON parse error', () => {
  for (const text of ['example-secret', 'null', JSON.stringify({ installed: web }), JSON.stringify({ web, installed: web })]) {
    expect(() => googleClient(text, back)).toThrow(new Error('Choose the JSON file Google gave you for a Web application.'));
  }
});

it('requires both fields as strings that the server can use', () => {
  for (const field of ['client_id', 'client_secret']) {
    for (const value of [undefined, '', ' ', 123, ['example'], 'line\nbreak', 'a'.repeat(501)]) {
      const text = JSON.stringify({ web: { ...web, [field]: value } });
      expect(() => googleClient(text, back)).toThrow(new Error('This file needs both a client ID and a client secret.'));
    }
  }
});

it('requires an exact redirect address in a list of strings', () => {
  for (const redirect_uris of [undefined, back, [], [back, null], [back + '/'], [back.toUpperCase()], [' ' + back]]) {
    const text = JSON.stringify({ web: { ...web, redirect_uris } });
    expect(() => googleClient(text, back)).toThrow(new Error('This file doesn’t list the exact redirect URI. Add it at Google and download the file again.'));
  }
});
