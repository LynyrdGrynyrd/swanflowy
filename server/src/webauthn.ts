import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { isObject } from '@swanflowy/core';
import { type Json } from './http.ts';

/**
 * What a passkey's answer has to pass, step by step after https://www.w3.org/TR/webauthn-3/#sctn-rp-operations. All of
 * it throws when something is wrong. Which maker's device a passkey is on ("attestation") is not asked for and not looked at.
 */

export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();

/** Strict, so that nothing can be written in two ways. */
function bytes(value: unknown): Buffer {
  const out = Buffer.from(typeof value === 'string' ? value : '', 'base64url');
  if (!out.length || out.toString('base64url') !== value) throw new Error('something is missing in it');
  return out;
}

/** What passkeys use of CBOR (RFC 8949): no tags, no fractions, nothing of unknown length, and no key twice. */
export class Cbor {
  private data: Buffer;
  private at = 0;

  constructor(data: Buffer) {
    this.data = data;
  }

  get isAtEnd(): boolean {
    return this.at === this.data.length;
  }

  read(depth = 0): unknown {
    if (depth > 8) throw new Error('CBOR: too deep');
    const first = this.take(1)[0]!;
    const kind = first >> 5;
    const info = first & 31;
    if (kind === 7 && info >= 20 && info <= 22) return [false, true, null][info - 20];
    if (kind > 5 || info > 27) throw new Error('CBOR: not used here');
    const n = info < 24 ? info : this.number(2 ** (info - 24));
    if (kind === 0) return n;
    if (kind === 1) return -1 - n;
    if (kind === 2) return this.take(n);
    if (kind === 3) return this.take(n).toString('utf8');
    // Whatever number of things it promises, each takes a byte at least, so this ends with the data.
    if (kind === 4) {
      const list: unknown[] = [];
      while (list.length < n) list.push(this.read(depth + 1));
      return list;
    }
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < n; i++) {
      const key = this.read(depth + 1);
      if ((typeof key !== 'number' && typeof key !== 'string') || map.has(key)) throw new Error('CBOR: not a good key');
      map.set(key, this.read(depth + 1));
    }
    return map;
  }

  private take(n: number): Buffer {
    if (n > this.data.length - this.at) throw new Error('CBOR: ends too early');
    return this.data.subarray(this.at, (this.at += n));
  }

  private number(size: number): number {
    const raw = this.take(size);
    const n = size === 8 ? Number(raw.readBigUInt64BE()) : raw.readUIntBE(0, size);
    if (!Number.isSafeInteger(n)) throw new Error('CBOR: too large');
    return n;
  }
}

/** ES256, EdDSA and RS256, by their numbers in https://www.iana.org/assignments/cose. */
export const ALGORITHMS = [-7, -8, -257];

function readKey(cose: unknown): KeyObject {
  if (!(cose instanceof Map)) throw new Error('it has no key');
  const [type, algorithm, curve] = [cose.get(1), cose.get(3), cose.get(-1)];
  const part = (n: number, least: number, most = least) => {
    const value: unknown = cose.get(n);
    if (!Buffer.isBuffer(value) || value.length < least || value.length > most) throw new Error('its key is not complete');
    return value.toString('base64url');
  };
  // Node refuses a point that is not on the curve.
  if (algorithm === -7 && type === 2 && curve === 1) {
    return createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: part(-2, 32), y: part(-3, 32) } });
  }
  if (algorithm === -8 && type === 1 && curve === 6) return createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: part(-2, 32) } });
  // Of 2048 to 4096 bits, with the one exponent that everybody uses.
  if (algorithm === -257 && type === 3 && part(-2, 3) === 'AQAB') return createPublicKey({ format: 'jwk', key: { kty: 'RSA', n: part(-1, 256, 512), e: 'AQAB' } });
  throw new Error('it has a kind of key that is not used here');
}

/** Whether a challenge is one of ours, for this purpose, and not used before. */
export type Take = (challenge: Buffer) => boolean;

/** What the browser says about the page that asked. Returns the hash of it, which the passkey has signed. */
function checkPage(answer: Json, type: 'webauthn.create' | 'webauthn.get', address: string, take: Take): Buffer {
  const json = bytes(answer.clientDataJSON);
  const page: unknown = JSON.parse(new TextDecoder().decode(json));
  if (!isObject(page) || page.type !== type) throw new Error('it is for something else');
  // One try only, right or wrong.
  if (!take(bytes(page.challenge))) throw new Error('that took too long');
  if (page.origin !== address) throw new Error(`it is for ${JSON.stringify(page.origin)?.slice(0, 200)}, and this is ${address}`);
  // Our pages are never inside those of another website.
  if ((page.crossOrigin ?? false) !== false || page.topOrigin !== undefined) throw new Error('another website asked for it');
  return sha256(json);
}

const FLAGS = { present: 1, verified: 4, canBeCopied: 8, isCopied: 16, hasKey: 64, hasMore: 128 };

/** What the passkey itself says. */
function readDevice(data: Buffer, address: string) {
  if (data.length < 37) throw new Error('it is not complete');
  if (!data.subarray(0, 32).equals(sha256(new URL(address).hostname))) throw new Error('it is for another hostname');
  const has = (flag: number) => (data[32]! & flag) !== 0;
  if (!has(FLAGS.present) || !has(FLAGS.verified)) throw new Error('it did not ask who you are');
  if (has(FLAGS.isCopied) && !has(FLAGS.canBeCopied)) throw new Error('it contradicts itself');
  return { has, count: data.readUInt32BE(33), rest: data.subarray(37) };
}

/** The same for each address, so that a new passkey takes the place of an old one there, and not of one for another port. */
export const userAt = (address: string) => sha256(address).toString('base64url');

export interface PublicPasskey { id: string; key: string; count: number }

/** Reads a new passkey: https://www.w3.org/TR/webauthn-3/#sctn-registering-a-new-credential */
export function readNew(answer: Json, address: string, take: Take): PublicPasskey {
  checkPage(answer, 'webauthn.create', address, take);
  const outer = new Cbor(bytes(answer.attestationObject));
  const object = outer.read();
  const data: unknown = object instanceof Map && outer.isAtEnd ? object.get('authData') : null;
  if (!Buffer.isBuffer(data)) throw new Error('it is not complete');
  const { has, count, rest } = readDevice(data, address);
  // The first 16 bytes name the kind of device.
  const length = has(FLAGS.hasKey) && rest.length > 18 ? rest.readUInt16BE(16) : 0;
  if (!length || length > 1023) throw new Error('it has no key');
  const inner = new Cbor(rest.subarray(18 + length));
  const key = readKey(inner.read());
  if (has(FLAGS.hasMore)) inner.read();
  if (!inner.isAtEnd) throw new Error('there is something behind it');
  return { id: rest.subarray(18, 18 + length).toString('base64url'), key: key.export({ format: 'der', type: 'spki' }).toString('base64url'), count };
}

/** Checks a sign-in, and returns the new count: https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion */
export function checkAnswer(answer: Json, passkey: PublicPasskey & { address: string }, take: Take): number {
  const page = checkPage(answer, 'webauthn.get', passkey.address, take);
  if (answer.userHandle !== userAt(passkey.address)) throw new Error('it is for somebody else');
  const data = bytes(answer.authenticatorData);
  const { count } = readDevice(data, passkey.address);
  const key = createPublicKey({ key: Buffer.from(passkey.key, 'base64url'), format: 'der', type: 'spki' });
  const hash = key.asymmetricKeyType === 'ed25519' ? null : 'sha256';
  if (!verify(hash, Buffer.concat([data, page]), key, bytes(answer.signature))) throw new Error('the signature is wrong');
  // Many never count and always say 0. In one that does, a step back means that there are two of it.
  if ((count || passkey.count) && count <= passkey.count) throw new Error('its counter went back, so somebody may have a copy of it');
  return count;
}
