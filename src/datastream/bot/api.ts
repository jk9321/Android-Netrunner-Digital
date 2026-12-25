/**
 * Datastream's service as the bot uses it (https://datastream.cone.be/developers/): one request at a time with a pause
 * between them, waiting when told to, and a sign-in that renews itself.
 */
import type { Store } from './store';

/** What the bot signs in with: an app sign-in renews itself, a token made on the site runs out after 90 days. */
export type Credentials =
  | { kind: 'app'; clientId: string; access: string; refresh: string; expiresAt: number }
  | { kind: 'token'; token: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(`${status} ${code}: ${message}`);
  }
}

/** The sign-in is over: only a person can start a new one. */
export class SignedOut extends Error {}

export const CLIENT = 'netrunner-ai-bot/1.0';
const HEADERS = { 'User-Agent': CLIENT, 'X-Datastream-Client': CLIENT };
/** A new access token is asked for this long before the old one ends. */
const RENEW_EARLY_MS = 5 * 60_000;
const TIMEOUT_MS = 30_000;
/** How long to wait on a 429 that doesn't say. */
const SLOW_DOWN_MS = 60_000;
const TRIES = 4;

export const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

export interface ApiOptions {
  base: string;
  /** The least time between two requests. */
  gapMs: number;
  wait?: (ms: number) => Promise<void>;
}

export class Api {
  private last = 0;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(
    private readonly options: ApiOptions,
    private readonly store: Store
  ) {
    this.wait = options.wait ?? sleep;
  }

  get<T>(path: string): Promise<T> {
    return this.call('GET', path);
  }

  post<T>(path: string, body?: object): Promise<T> {
    return this.call('POST', path, body);
  }

  put<T>(path: string, body: object): Promise<T> {
    return this.call('PUT', path, body);
  }

  private async call<T>(method: string, path: string, body?: object): Promise<T> {
    let renewed = false;
    for (let i = 1; ; i++) {
      const authorization = `Bearer ${await this.bearer()}`;
      const answer = await this.send(method, path, authorization, body);
      if (answer.ok) return answer.data as T;
      if (answer.status === 401 && !renewed) {
        renewed = true;
        await this.renew(authorization.slice('Bearer '.length));
        continue;
      }
      if (answer.status === 401) throw new SignedOut('the site no longer takes our sign-in');
      if (answer.status === 429 && i < TRIES) {
        await this.wait(answer.retryAfterMs ?? SLOW_DOWN_MS * i);
        continue;
      }
      throw new ApiError(answer.status, answer.code, answer.message);
    }
  }

  private async send(method: string, path: string, authorization: string, body?: object) {
    await this.wait(Math.max(0, this.last + this.options.gapMs - Date.now()));
    this.last = Date.now();
    const response = await fetch(this.options.base + path, {
      method,
      headers: { ...HEADERS, Authorization: authorization, ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The gateway's own refusals are not in the service's envelope, and may not be JSON
    const json = (await response.json().catch(() => ({}))) as { ok?: boolean; data?: unknown; message?: string; error?: { code?: string; message?: string } };
    const retry = Number(response.headers.get('retry-after'));
    return {
      ok: response.ok && json.ok !== false,
      data: json.data,
      status: response.status,
      code: json.error?.code ?? '',
      message: json.error?.message ?? json.message ?? response.statusText,
      retryAfterMs: retry > 0 ? retry * 1000 : undefined,
    };
  }

  private async bearer(): Promise<string> {
    const now = this.signedIn();
    if (now.kind === 'token') return now.token;
    if (Date.now() < now.expiresAt - RENEW_EARLY_MS) return now.access;
    await this.renew(now.access);
    const next = this.signedIn();
    return next.kind === 'app' ? next.access : next.token;
  }

  /** A new access token for `used`, unless the file holds another one by now (a new sign-in). */
  private async renew(used: string): Promise<void> {
    const now = this.signedIn();
    if (now.kind === 'token') {
      if (now.token === used) throw new SignedOut('the token is no longer good');
      return;
    }
    if (now.access !== used) return;
    const answer = await oauth(this.options.base, 'token', { grant_type: 'refresh_token', client_id: now.clientId, refresh_token: now.refresh });
    if (answer.error === 'invalid_grant') throw new SignedOut('the sign-in ran out or was ended');
    if (!answer.access_token) throw new ApiError(503, answer.error ?? 'oauth', 'no new access token');
    // Kept before anything else happens: the old refresh token is used up
    this.store.saveCredentials(fromTokens(now.clientId, answer));
  }

  private signedIn(): Credentials {
    const found = this.store.credentials();
    if (!found) throw new SignedOut('not signed in yet');
    return found;
  }
}

interface OAuthAnswer {
  error?: string;
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  device_code?: string;
  user_code?: string;
  verification_uri?: string;
  verification_uri_complete?: string;
  qr?: string[];
  interval?: number;
}

async function oauth(base: string, what: 'device' | 'token', form: Record<string, string>): Promise<OAuthAnswer> {
  const response = await fetch(`${base}/oauth/${what}`, { method: 'POST', headers: HEADERS, body: new URLSearchParams(form), signal: AbortSignal.timeout(TIMEOUT_MS) });
  return (await response.json().catch(() => ({ error: `HTTP ${response.status}` }))) as OAuthAnswer;
}

const fromTokens = (clientId: string, t: OAuthAnswer): Credentials => ({ kind: 'app', clientId, access: t.access_token!, refresh: t.refresh_token!, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 });

/** Signs the bot in with a code its owner allows on the site. `show` gets the lines to print. */
export async function signIn(base: string, clientId: string, show: (line: string) => void, wait = sleep): Promise<Credentials> {
  const asked = await oauth(base, 'device', { client_id: clientId, scope: 'play', device_name: 'bot server' });
  if (!asked.device_code) throw new Error(`the site refused to start a sign-in (${asked.error ?? 'no reason given'}); is the app id right?`);
  for (const line of qrLines(asked.qr ?? [])) show(line);
  show(`Open ${asked.verification_uri_complete ?? asked.verification_uri} and check that it shows the code ${asked.user_code}.`);
  show('Under "Sign it in as", choose your bot, not yourself. Then allow it. Waiting...');
  let every = asked.interval ?? 5;
  for (;;) {
    await wait(every * 1000);
    const answer = await oauth(base, 'token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: asked.device_code });
    if (answer.access_token) return fromTokens(clientId, answer);
    if (answer.error === 'slow_down') every += 5;
    else if (answer.error === 'access_denied') throw new Error('the sign-in was refused on the site');
    else if (answer.error === 'expired_token') throw new Error('the code ran out; start again');
    else if (answer.error !== 'authorization_pending' && !answer.error?.startsWith('HTTP 5')) throw new Error(`the sign-in failed: ${answer.error}`);
  }
}

/** The site's QR rows ("1" dark), two to a line, light on a dark terminal. */
function qrLines(rows: string[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < rows.length; i += 2) lines.push([...rows[i]].map((top, x) => [['█', '▀'], ['▄', ' ']][Number(top)][Number(rows[i + 1]?.[x] ?? 1)]).join(''));
  return lines;
}
