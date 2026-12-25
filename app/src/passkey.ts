import type { PasskeyInvite } from '@swanflowy/core';
import { isNative } from './data/api.ts';

/** Browsers want https for a passkey, and a name in place of numbers. The pages of the Android app are at no address of the server's. */
export const canPasskey = !isNative && 'PublicKeyCredential' in globalThis && !/^[\d.]+$|^\[/.test(location.hostname);

export const toBase64Url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const read = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Browsers say little about why not, and not in words for people. */
async function ask(credential: Promise<Credential | null>): Promise<PublicKeyCredential> {
  try {
    return (await credential) as PublicKeyCredential;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAllowedError' || name === 'AbortError') throw new Error('No passkey was used. Try again when you are ready.');
    if (name === 'InvalidStateError') throw new Error('There is a passkey for this address already, where you wanted to keep this one.');
    throw error;
  }
}

/** Makes one, and returns what the server wants to know of it. */
export async function makePasskey({ challenge, user, algorithms, exclude }: PasskeyInvite) {
  const made = await ask(navigator.credentials.create({
    publicKey: {
      challenge: read(challenge), rp: { name: 'Swanflowy' }, user: { id: read(user), name: location.host, displayName: 'Swanflowy' },
      pubKeyCredParams: algorithms.map((alg) => ({ type: 'public-key', alg })), excludeCredentials: exclude.map((id) => ({ type: 'public-key', id: read(id) })),
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, attestation: 'none',
    },
  }));
  const { clientDataJSON, attestationObject } = made.response as AuthenticatorAttestationResponse;
  return { clientDataJSON: toBase64Url(clientDataJSON), attestationObject: toBase64Url(attestationObject) };
}

/** Has one sign the challenge. The page of server/src/oauth.ts does the same. */
export async function signWithPasskey({ challenge }: { challenge: string }) {
  const used = await ask(navigator.credentials.get({ publicKey: { challenge: read(challenge), userVerification: 'required' } }));
  const { clientDataJSON, authenticatorData, signature, userHandle } = used.response as AuthenticatorAssertionResponse;
  return {
    id: toBase64Url(used.rawId), clientDataJSON: toBase64Url(clientDataJSON), authenticatorData: toBase64Url(authenticatorData), signature: toBase64Url(signature),
    userHandle: userHandle && toBase64Url(userHandle),
  };
}
