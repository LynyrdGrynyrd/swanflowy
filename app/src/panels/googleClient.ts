import { isObject } from '@swanflowy/core';

// Same limits as the sign-in form on the server.
const field = (value: unknown): value is string => typeof value === 'string' && /^[\x21-\x7e]{1,500}$/.test(value);

/** Read only the two fields the owner could also type. */
export function googleClient(text: string, back: string): { id: string; secret: string } {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    file = null; // The parser's error can include part of the file.
  }
  if (!isObject(file) || !isObject(file.web) || 'installed' in file) {
    throw new Error('Choose the JSON file Google gave you for a Web application.');
  }
  const { client_id: id, client_secret: secret, redirect_uris: addresses } = file.web;
  if (!field(id) || !field(secret)) throw new Error('This file needs both a client ID and a client secret.');
  if (!Array.isArray(addresses) || !addresses.every((a) => typeof a === 'string') || !addresses.includes(back)) {
    throw new Error('This file doesn’t list the exact redirect URI. Add it at Google and download the file again.');
  }
  return { id, secret };
}
