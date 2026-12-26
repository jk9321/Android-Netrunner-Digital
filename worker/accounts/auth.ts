/**
 * Who is signed in. An email address is proved with a 6-digit code and kept
 * only as a keyed hash (ACCOUNT_KEY), so the database alone doesn't say whose
 * it is. Sign-ins and codes are kept as hashes too: a copy of the database
 * can't be used to sign in.
 */
import type { SignInMethod } from '../../src/account/protocol';
import { Database } from './db';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const SESSION_DAYS = 180;
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;

const SESSION_COOKIE = '__Host-session';
const FLOW_COOKIE = '__Host-signin';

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
  // Two first sign-ins at once: one identity row wins, and only its account is made
  await db.batch([
    db.prepare(`INSERT INTO identities (provider, subject, account_id, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING`).bind(provider, subject, id, now),
    db.prepare(`INSERT INTO accounts (id, created_at) SELECT account_id, ?2 FROM identities WHERE account_id = ?1`).bind(id, now),
  ]);
  const row = await db.prepare(`SELECT account_id FROM identities WHERE provider = ?1 AND subject = ?2`).bind(provider, subject).first<{ account_id: string }>();
  if (!row) throw new Error('identity missing after insert');
  return row.account_id;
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
    .prepare(`SELECT account_id, renewed_at FROM sessions WHERE token_hash = ?1 AND expires_at > ?2`)
    .bind(tokenHash, now)
    .first<{ account_id: string; renewed_at: number }>();
  if (!row) return null;
  if (now - row.renewed_at < DAY) return { account: row.account_id, tokenHash };
  await db.prepare(`UPDATE sessions SET renewed_at = ?2, expires_at = ?3 WHERE token_hash = ?1`).bind(tokenHash, now, now + SESSION_DAYS * DAY).run();
  return { account: row.account_id, tokenHash, renewed: sessionCookie(token) };
}

export const endSession = (db: Database, tokenHash: string) => db.prepare(`DELETE FROM sessions WHERE token_hash = ?1`).bind(tokenHash).run();

export async function methodsOf(db: Database, account: string): Promise<SignInMethod[]> {
  const { results } = await db.prepare(`SELECT provider FROM identities WHERE account_id = ?1 ORDER BY created_at`).bind(account).all<{ provider: SignInMethod }>();
  return [...new Set(results.map(r => r.provider))];
}

/** Erases the account and everything under it. */
export async function deleteAccount(db: Database, account: string): Promise<void> {
  await db.batch(
    [`DELETE FROM decks WHERE account_id = ?1`, `DELETE FROM sessions WHERE account_id = ?1`, `DELETE FROM identities WHERE account_id = ?1`, `DELETE FROM accounts WHERE id = ?1`].map(sql =>
      db.prepare(sql).bind(account),
    ),
  );
}
