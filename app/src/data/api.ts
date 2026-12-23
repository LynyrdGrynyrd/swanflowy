import { Capacitor } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();

export class ApiError extends Error {
  /** 0 when the server could not be reached. */
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ServerStatus {
  app: string;
  version: string;
  /** Which edits it knows; absent in the first version. */
  sync?: number;
  setUp: boolean;
  signedIn: boolean;
}

/** What the server has to know for the edits that this app makes. */
export const NEEDS_SYNC = 2;

/** Talks to the server: with a cookie on the web, with a stored token in the Android app. */
export class Api {
  readonly url: string;
  readonly token: string | null;

  constructor(url = '', token: string | null = null) {
    this.url = url;
    this.token = token;
  }

  async send(path: string, init: RequestInit & { json?: unknown; timeout?: number } = {}): Promise<Response> {
    const { json, timeout = 30_000, signal, ...rest } = init;
    const headers: Record<string, string> = { 'X-Swanflowy': '1' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(this.url + path, {
        ...rest, headers, credentials: this.url ? 'omit' : 'same-origin', cache: 'no-store',
        method: init.method ?? (json === undefined ? 'GET' : 'POST'),
        body: json === undefined ? init.body : JSON.stringify(json),
        signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ApiError(0, 'Can’t reach the server');
    }
    if (response.ok) return response;
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    // A proxy in front of a stopped server answers with its own error page.
    const down = response.status >= 502 && response.status <= 504;
    throw new ApiError(down ? 0 : response.status, body?.error ?? `The server answered with error ${response.status}`);
  }

  async json<T>(path: string, init?: Parameters<Api['send']>[1]): Promise<T> {
    const response = await this.send(path, init);
    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiError(0, 'That address answers, but it isn’t Swanflowy');
    }
  }

  async status(): Promise<ServerStatus> {
    const status = await this.json<ServerStatus>('/api/status', { timeout: 10_000 });
    if (status.app !== 'swanflowy') throw new ApiError(0, 'That address answers, but it isn’t Swanflowy');
    return status;
  }
}

export function deviceName(): string {
  if (isNative) return 'Android app';
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : 'Linux';
  return `${browser} on ${system}`;
}
