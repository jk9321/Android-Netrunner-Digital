/**
 * Who is signed in. An email address is proved with a 6-digit code and kept
 * only as a keyed hash (ACCOUNT_KEY), so the database alone doesn't say whose
 * it is. Sign-ins and codes are kept as hashes too: a copy of the database
 * can't be used to sign in.
 */
import type { SignInMethod, SignInWay } from '../../src/account/protocol';
import { Database } from './db';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const SESSION_DAYS = 180;
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;

const SESSION_COOKIE = '__Host-session';
const FLOW_COOKIE = '__Host-signin';
const TRIP_COOKIE = '__Host-trip';

const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

export function randomToken(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

/** A keyed hash; `purpose` keeps an email's hash from ever matching a code's. */
export async function keyedHash(secret: string, purpose: string, value: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${purpose}:${value}`))));
}

/** Six digits, each equally likely. */
export function randomCode(): string {
  const limit = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint32Array(1));
    if (n < limit) return String(n % 1_000_000).padStart(6, '0');
  }
}

/** The address as it is hashed and sent to, or null when it isn't one. */
export function cleanEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>",;:\\()[\]]+@[^\s@<>",;:\\()[\]]+\.[^\s@<>",;:\\()[\].]{2,}$/.test(email) ? email : null;
}

/** The mailbox an address reaches, for counting only: many addresses can lead to one inbox (+tags, and Gmail's dots). */
export function mailboxOf(email: string): string {
  const at = email.lastIndexOf('@');
  const name = email.slice(0, at).replace(/(?!^)\+.*$/, '');
  const domain = email.slice(at + 1);
  return /^(gmail|googlemail)\.com$/.test(domain) ? `${name.replaceAll('.', '')}@gmail.com` : `${name}@${domain}`;
}

/** The connection an internet address belongs to: a home gets a whole /64 of IPv6 addresses. */
export function connectionOf(ip: string): string {
  if (!ip.includes(':') || ip.includes('.')) return ip.replace(/^::ffff:/i, '');
  const [head, tail] = ip.toLowerCase().split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    while (groups.length + end.length < 8) groups.push('0');
    groups.push(...end);
  }
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':');
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

const cookie = (name: string, value: string, seconds: number, sameSite: 'Lax' | 'Strict') =>
  `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=${sameSite}`;
export const sessionCookie = (token: string) => cookie(SESSION_COOKIE, token, SESSION_DAYS * 24 * 60 * 60, 'Lax');
export const endSessionCookie = () => cookie(SESSION_COOKIE, '', 0, 'Lax');
const flowCookie = (token: string) => cookie(FLOW_COOKIE, token, CODE_MINUTES * 60, 'Strict');
export const endFlowCookie = () => cookie(FLOW_COOKIE, '', 0, 'Strict');

/** For a trip to Google or Discord. Lax: the way back starts on their site. */
export const tripCookie = (token: string) => cookie(TRIP_COOKIE, token, CODE_MINUTES * 60, 'Lax');
export const endTripCookie = () => cookie(TRIP_COOKIE, '', 0, 'Lax');
export const readTrip = (request: Request) => readCookie(request, TRIP_COOKIE);

/** Stores a code for this address and returns the code with the cookie that ties it to the browser asking. */
export async function startCode(db: Database, secret: string, emailHash: string, now: number): Promise<{ code: string; flowHash: string; cookie: string }> {
  const flow = randomToken();
  const code = randomCode();
  const flowHash = await keyedHash(secret, 'flow', flow);
  await db
    .prepare(`INSERT INTO codes (flow_hash, email_hash, code_hash, expires_at) VALUES (?1, ?2, ?3, ?4)`)
    .bind(flowHash, emailHash, await keyedHash(secret, 'code', `${flow}:${code}`), now + CODE_MINUTES * MINUTE)
    .run();
  return { code, flowHash, cookie: flowCookie(flow) };
}

export const forgetCode = (db: Database, flowHash: string) => db.prepare(`DELETE FROM codes WHERE flow_hash = ?1`).bind(flowHash).run();

/** The email hash a right code proves. Every try counts before it is judged, and a right code works once. */
export async function checkCode(db: Database, secret: string, request: Request, code: string, now: number): Promise<{ emailHash: string } | 'code' | 'expired'> {
  const flow = readCookie(request, FLOW_COOKIE);
  if (!flow) return 'expired';
  const flowHash = await keyedHash(secret, 'flow', flow);
  const row = await db
    .prepare(`UPDATE codes SET tries = tries + 1 WHERE flow_hash = ?1 AND expires_at > ?2 AND tries < ?3 RETURNING code_hash, tries`)
    .bind(flowHash, now, CODE_TRIES)
    .first<{ code_hash: string; tries: number }>();
  if (!row) return 'expired';
  if (row.code_hash !== (await keyedHash(secret, 'code', `${flow}:${code}`))) return row.tries >= CODE_TRIES ? 'expired' : 'code';
  const used = await db.prepare(`DELETE FROM codes WHERE flow_hash = ?1 RETURNING email_hash`).bind(flowHash).first<{ email_hash: string }>();
  return used ? { emailHash: used.email_hash } : 'expired';
}

/** The account this proven identity opens, made now if there is none. */
export async function accountFor(db: Database, provider: SignInMethod, subject: string, now: number): Promise<string> {
  const id = randomToken().slice(0, 32);
  // Two first sign-ins at once: one identity row wins, and only its account is made. An identity whose account is gone gets it back, empty.
  await db.batch([
    db.prepare(`INSERT INTO identities (provider, subject, account_id, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING`).bind(provider, subject, id, now),
    db.prepare(`INSERT INTO accounts (id, created_at) SELECT account_id, ?3 FROM identities WHERE provider = ?1 AND subject = ?2 ON CONFLICT DO NOTHING`).bind(provider, subject, now),
  ]);
  const row = await db.prepare(`SELECT account_id FROM identities WHERE provider = ?1 AND subject = ?2`).bind(provider, subject).first<{ account_id: string }>();
  if (!row) throw new Error('identity missing after insert');
  return row.account_id;
}

const holderOf = async (db: Database, provider: SignInMethod, subject: string) =>
  (await db.prepare(`SELECT account_id FROM identities WHERE provider = ?1 AND subject = ?2`).bind(provider, subject).first<{ account_id: string }>())?.account_id ?? null;

/** Lets this identity open the account, unless it already opens one or the account has another of its kind. */
const addIdentity = (db: Database, provider: SignInMethod, subject: string, account: string, now: number) =>
  db
    .prepare(`INSERT INTO identities (provider, subject, account_id, created_at) SELECT ?1, ?2, id, ?4 FROM accounts WHERE id = ?3 AND NOT EXISTS (SELECT 1 FROM identities WHERE account_id = ?3 AND provider = ?1) ON CONFLICT DO NOTHING`)
    .bind(provider, subject, account, now)
    .run();

const wasRemoved = async (db: Database, account: string, provider: SignInMethod, subject: string) =>
  !!(await db.prepare(`SELECT 1 FROM removed WHERE account_id = ?1 AND provider = ?2 AND subject = ?3`).bind(account, provider, subject).first());

/** A proven identity: a hash of the provider's id for the person, and of the address the provider has verified. */
export interface Proof {
  provider: SignInMethod;
  subject: string;
  emailHash: string | null;
}

/** The account someone signing in with Google or Discord gets: theirs already, else the one their address opens (unless the player took this way out of it), else a new one. */
export async function accountForPerson(db: Database, { provider, subject, emailHash }: Proof, now: number): Promise<string> {
  if (await holderOf(db, provider, subject)) return accountFor(db, provider, subject, now);
  const byEmail = emailHash && (await holderOf(db, 'email', emailHash));
  if (byEmail && !(await wasRemoved(db, byEmail, provider, subject))) await addIdentity(db, provider, subject, byEmail, now);
  const account = await accountFor(db, provider, subject, now);
  // From now on a code sent to the same address, or the other provider with it, opens this account too
  if (emailHash) await addIdentity(db, 'email', emailHash, account, now);
  return account;
}

/**
 * Adds a way to sign in to `account`. If it opened another account, that one
 * becomes part of this one, decks and all. A second of a kind is refused:
 * nobody would notice it among the ways listed.
 */
export async function addToAccount(db: Database, account: string, { provider, subject, emailHash }: Proof, now: number): Promise<'added' | 'joined' | 'second' | 'failed'> {
  await addIdentity(db, provider, subject, account, now);
  const holder = await holderOf(db, provider, subject);
  const other = holder !== account;
  if (other) {
    if ((await waysOf(db, account)).some(w => w.method === provider)) return 'second';
    if (!holder || !(await joinAccounts(db, holder, account, now))) return 'failed';
  }
  await db.prepare(`DELETE FROM removed WHERE account_id = ?1 AND provider = ?2 AND subject = ?3`).bind(account, provider, subject).run();
  if (emailHash && !(await wasRemoved(db, account, 'email', emailHash))) await addIdentity(db, 'email', emailHash, account, now);
  return other ? 'joined' : 'added';
}

/**
 * Moves everything of `from` into `into`. Decks both have exactly alike become one; the rest are all kept, even past MAX_DECKS.
 * Every step needs both accounts to be there still, so an account erased or joined elsewhere meanwhile changes nothing: then false.
 */
async function joinAccounts(db: Database, from: string, into: string, now: number): Promise<boolean> {
  const there = `EXISTS (SELECT 1 FROM accounts WHERE id = ?1) AND EXISTS (SELECT 1 FROM accounts WHERE id = ?2)`;
  const move = (sql: string) => db.prepare(sql).bind(from, into);
  const results = await db.batch([
    move(`UPDATE accounts SET version = version + 1 WHERE id = ?2 AND ${there}`),
    // A deck id both accounts used gets a new one, inside the body as well
    move(
      `INSERT INTO decks (account_id, id, rev, base, body, deleted_at)
       SELECT ?2, n.id, a.version, 0, json_set(n.body, '$.id', n.id), NULL
       FROM accounts a, (
         SELECT body, CASE WHEN EXISTS (SELECT 1 FROM decks t WHERE t.account_id = ?2 AND t.id = d.id) THEN substr(d.id, 1, 60) || '-' || substr(?1, 1, 12) ELSE d.id END AS id
         FROM decks d
         WHERE d.account_id = ?1 AND d.deleted_at IS NULL AND d.body IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM decks s WHERE s.account_id = ?2 AND s.deleted_at IS NULL AND json_remove(s.body, '$.id') = json_remove(d.body, '$.id'))
       ) n
       WHERE a.id = ?2 AND ${there}
       ON CONFLICT (account_id, id) DO UPDATE SET rev = excluded.rev, base = excluded.base, body = excluded.body, deleted_at = NULL`,
    ),
    // New to this account, whatever their age (removeWay)
    db.prepare(`UPDATE identities SET account_id = ?2, created_at = ?3 WHERE account_id = ?1 AND ${there}`).bind(from, into, now),
    move(`UPDATE OR IGNORE removed SET account_id = ?2 WHERE account_id = ?1 AND ${there}`),
    move(`UPDATE sessions SET account_id = ?2 WHERE account_id = ?1 AND ${there}`),
    move(`UPDATE joined SET account_id = ?2 WHERE account_id = ?1 AND ${there}`),
    move(`INSERT INTO joined (old_id, account_id) SELECT ?1, ?2 WHERE ${there} ON CONFLICT DO NOTHING`),
    move(`DELETE FROM decks WHERE account_id = ?1 AND ${there}`),
    // Last, because the steps above look for it
    move(`DELETE FROM accounts WHERE id = ?1 AND ${there} RETURNING id`),
  ]);
  return results.at(-1)!.results.length > 0;
}

/** Accounts that became part of this one. */
export async function joinedInto(db: Database, account: string): Promise<string[]> {
  const { results } = await db.prepare(`SELECT old_id FROM joined WHERE account_id = ?1`).bind(account).all<{ old_id: string }>();
  return results.map(r => r.old_id);
}

/** Signs this browser in and returns the cookie's token. */
export async function startSession(db: Database, secret: string, account: string, now: number): Promise<string> {
  const token = randomToken();
  await db
    .prepare(`INSERT INTO sessions (token_hash, account_id, renewed_at, expires_at) VALUES (?1, ?2, ?3, ?4)`)
    .bind(await keyedHash(secret, 'session', token), account, now, now + SESSION_DAYS * DAY)
    .run();
  return token;
}

export interface Session {
  account: string;
  tokenHash: string;
  /** Set when the sign-in was extended: send it back, so the browser's copy lasts as long. */
  renewed?: string;
}

/** The request's sign-in, extended at most once a day while it is used. */
export async function readSession(db: Database, secret: string, request: Request, now: number): Promise<Session | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await keyedHash(secret, 'session', token);
  const row = await db
    .prepare(`SELECT s.account_id, s.renewed_at FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?1 AND s.expires_at > ?2`)
    .bind(tokenHash, now)
    .first<{ account_id: string; renewed_at: number }>();
  if (!row) return null;
  if (now - row.renewed_at < DAY) return { account: row.account_id, tokenHash };
  await db.prepare(`UPDATE sessions SET renewed_at = ?2, expires_at = ?3 WHERE token_hash = ?1`).bind(tokenHash, now, now + SESSION_DAYS * DAY).run();
  return { account: row.account_id, tokenHash, renewed: sessionCookie(token) };
}

export const endSession = (db: Database, tokenHash: string) => db.prepare(`DELETE FROM sessions WHERE token_hash = ?1`).bind(tokenHash).run();

/** Ends whatever sign-in the browser had, when it signs in anew: its cookie is replaced, so nothing could end it later. */
export async function endPreviousSession(db: Database, secret: string, request: Request): Promise<void> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await endSession(db, await keyedHash(secret, 'session', token));
}

export const endOtherSessions = (db: Database, { account, tokenHash }: Session) =>
  db.prepare(`DELETE FROM sessions WHERE account_id = ?1 AND token_hash <> ?2`).bind(account, tokenHash).run();

/** The start of the subject's keyed hash names a way in. */
const WAY_ID = `substr(subject, 1, 16)`;

export async function waysOf(db: Database, account: string): Promise<SignInWay[]> {
  const { results } = await db.prepare(`SELECT ${WAY_ID} AS id, provider AS method, created_at AS added FROM identities WHERE account_id = ?1 ORDER BY created_at, rowid`).bind(account).all<SignInWay>();
  return results;
}

export const SETTLE_DAYS = 7;

/**
 * Takes away a way to sign in, but never the last one, nor one older than a
 * way added in the past SETTLE_DAYS: someone with the player's browser for a
 * minute could otherwise add their own and lock the player out.
 */
export async function removeWay(db: Database, account: string, way: string, now: number): Promise<'removed' | 'recent'> {
  const allowed = `account_id = ?1 AND ${WAY_ID} = ?2 AND (SELECT COUNT(*) FROM identities WHERE account_id = ?1) > 1
    AND NOT EXISTS (SELECT 1 FROM identities n WHERE n.account_id = ?1 AND (n.created_at, n.rowid) > (identities.created_at, identities.rowid) AND n.created_at > ?3)`;
  const since = now - SETTLE_DAYS * DAY;
  await db.batch([
    db.prepare(`INSERT INTO removed (account_id, provider, subject) SELECT account_id, provider, subject FROM identities WHERE ${allowed} ON CONFLICT DO NOTHING`).bind(account, way, since),
    db.prepare(`DELETE FROM identities WHERE ${allowed}`).bind(account, way, since),
  ]);
  const ways = await waysOf(db, account);
  return ways.length > 1 && ways.some(w => w.id === way) ? 'recent' : 'removed';
}

/** Erases the account and everything under it. */
export async function deleteAccount(db: Database, account: string): Promise<void> {
  await db.batch(
    [`DELETE FROM decks WHERE account_id = ?1`, `DELETE FROM sessions WHERE account_id = ?1`, `DELETE FROM identities WHERE account_id = ?1`, `DELETE FROM joined WHERE account_id = ?1`, `DELETE FROM removed WHERE account_id = ?1`, `DELETE FROM accounts WHERE id = ?1`].map(sql =>
      db.prepare(sql).bind(account),
    ),
  );
}
