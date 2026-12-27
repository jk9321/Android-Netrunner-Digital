/**
 * Signing in with Google or Discord: the page is sent to the provider and
 * comes back with a one-time code, which this Worker trades for the person's
 * permanent id and address. The trip is tied to the browser that began it by a
 * cookie: `state` and the PKCE verifier are both derived from it, so nothing
 * is stored. No provider token is kept.
 */
import { keyedHash, cleanEmail } from './auth';

export type Provider = 'google' | 'discord';
export interface ProviderKeys {
  id: string;
  secret: string;
}
/** Who the provider says this is. `email` only when the provider has verified it. */
export interface Person {
  subject: string;
  email: string | null;
}

const PROVIDERS = {
  google: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email', prompt: 'select_account' },
  discord: { authorize: 'https://discord.com/oauth2/authorize', token: 'https://discord.com/api/oauth2/token', scope: 'identify email', prompt: 'consent' },
} as const;

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const verifierOf = (key: string, trip: string) => keyedHash(key, 'verifier', trip);
const callback = (origin: string, provider: Provider) => `${origin}/api/account/${provider}/callback`;

/** Ties a trip to its provider and, when adding a way to sign in, to the account it is for. */
export const tripState = (key: string, provider: Provider, trip: string, account: string | null) => keyedHash(key, 'trip', `${provider}:${account ?? ''}:${trip}`);

/** Where to send the page. */
export async function authorizeUrl(key: string, provider: Provider, keys: ProviderKeys, origin: string, trip: string, account: string | null): Promise<string> {
  const { authorize, scope, prompt } = PROVIDERS[provider];
  const challenge = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(await verifierOf(key, trip)));
  return `${authorize}?${new URLSearchParams({
    client_id: keys.id,
    redirect_uri: callback(origin, provider),
    response_type: 'code',
    scope,
    prompt,
    state: await tripState(key, provider, trip, account),
    code_challenge: base64Url(new Uint8Array(challenge)),
    code_challenge_method: 'S256',
  })}`;
}

/** Google's answer comes straight from Google over TLS, so its signature needs no check of its own; what it says still does. */
function googlePerson(idToken: unknown, clientId: string, now: number): Person | null {
  if (typeof idToken !== 'string') return null;
  const part = idToken.split('.')[1] ?? '';
  const bytes = Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const claims = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') return null;
  if (claims.aud !== clientId || typeof claims.exp !== 'number' || claims.exp * 1000 < now || typeof claims.sub !== 'string' || !claims.sub) return null;
  return { subject: claims.sub, email: claims.email_verified === true ? cleanEmail(claims.email) : null };
}

/** Trades the one-time code for the person, or null when the provider won't. Throws when it can't be reached. */
export async function fetchPerson(key: string, provider: Provider, keys: ProviderKeys, origin: string, trip: string, code: string, now: number): Promise<Person | null> {
  const headers = { Accept: 'application/json', 'User-Agent': 'StackHeap (https://stackheap.run, 1.0)' };
  const res = await fetch(PROVIDERS[provider].token, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callback(origin, provider),
      client_id: keys.id,
      client_secret: keys.secret,
      code_verifier: await verifierOf(key, trip),
    }).toString(),
  });
  if (!res.ok) {
    console.error('Sign-in: the code was refused', provider, res.status);
    return null;
  }
  const token = (await res.json()) as { id_token?: unknown; access_token?: unknown };
  if (provider === 'google') return googlePerson(token.id_token, keys.id, now);
  if (typeof token.access_token !== 'string') return null;
  const me = await fetch('https://discord.com/api/users/@me', { headers: { ...headers, Authorization: `Bearer ${token.access_token}` } });
  if (!me.ok) {
    console.error('Sign-in: no answer about the person', provider, me.status);
    return null;
  }
  const user = (await me.json()) as { id?: unknown; email?: unknown; verified?: unknown };
  if (typeof user.id !== 'string' || !user.id) return null;
  return { subject: user.id, email: user.verified === true ? cleanEmail(user.email) : null };
}
