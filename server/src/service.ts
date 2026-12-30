import { HttpError } from './http.ts';
import { fileIn, open } from './webpage.ts';

const PATIENCE = 20_000;
/** Of a service that has more to say than this, the answer is not understood. */
const MOST = 20 * 1024 * 1024;

/** Where a service of the owner is. The address that was typed may be copied from one of its pages; its host may be called like one. */
export const homeOf = ({ origin, pathname }: URL, pages: RegExp): string => origin + pathname.replace(pages, '').replace(/\/+$/, '');

/** What such a service answers; null when that can't be read. A key among the headers is for nobody else, so it follows nowhere. The body goes as JSON, or as a form. */
export async function askService(address: string, headers: Record<string, string>, { body, method, signal }: { body?: object | URLSearchParams; method?: string; signal?: AbortSignal } = {}): Promise<{ status: number; answer: unknown }> {
  const { host } = new URL(address);
  const wrong = (why: string) => () => { throw new HttpError(424, why); };
  const until = AbortSignal.timeout(PATIENCE);
  const isForm = body instanceof URLSearchParams;
  const { response } = await open(address, {
    headers: { 'User-Agent': 'node', Accept: 'application/json', ...(body ? { 'Content-Type': isForm ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers },
    body: body && Buffer.from(isForm ? body.toString() : JSON.stringify(body)), method, signal: signal ? AbortSignal.any([signal, until]) : until, chosen: true, follow: false,
  }).catch(wrong(`The server can’t reach ${host}`));
  const file = await fileIn(response, MOST).catch(wrong(`The answer from ${host} broke off`));
  const { statusCode: status = 0 } = response;
  if (status >= 300 && status < 400) wrong(`${host} sends on to another address. Enter that one`)();
  try {
    return { status, answer: JSON.parse(file.toString()) as unknown };
  } catch {
    return { status, answer: null };
  }
}
