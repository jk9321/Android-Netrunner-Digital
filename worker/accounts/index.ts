/**
 * Optional accounts, so saved decks follow a player between devices:
 * /api/account/* on the site Worker. The live site and every other address
 * (beta, previews) use separate databases, like the game server
 * (server/forward.ts). Without the database and its secrets the site says
 * accounts are off and the page shows no sign-in.
 *
 *   GET  /api/account          who is signed in
 *   POST /api/account/code     { email, robot } sends a 6-digit code
 *   POST /api/account/verify   { code } signs in
 *   POST /api/account/sync     SyncRequest -> SyncResponse
 *   POST /api/account/sign-out
 *   POST /api/account/delete
 */
import type { AccountError, AccountInfo } from '../../src/account/protocol';
import { MAX_SYNC_BYTES } from '../../src/account/protocol';
import { PRODUCTION_HOSTS } from '../../server/forward';
import { json, readBody } from '../../server/http';
import { sameOrigin } from '../bugReport';
import type { RateLimiter } from '../../server/cf';
import { accountFor, checkCode, cleanEmail, deleteAccount, endFlowCookie, endSession, endSessionCookie, forgetCode, keyedHash, methodsOf, readSession, sessionCookie, startCode, startSession } from './auth';
import { Database, cleanUp, nextMidnight, withTables, withinLimit } from './db';
import { parseSync, syncDecks } from './decks';

export interface AccountsEnv {
  ACCOUNTS_DB?: Database;
  ACCOUNTS_DB_STAGING?: Database;
  /** Secret: the key behind every stored hash. Changing it locks everyone out of their account. */
  ACCOUNT_KEY?: string;
  /** Secret: may only send, and only from the site's domain. */
  RESEND_API_KEY?: string;
  /** "Name <address>" the codes come from. */
  ACCOUNT_EMAIL_FROM?: string;
  /** The bot check: its public key (a var) and its secret. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  ACCOUNT_RATE_LIMITER?: RateLimiter;
  /** Set only by `wrangler dev --var` for local tests: the code goes to the console, and there is no bot check. Ignored off localhost. */
  ACCOUNTS_LOCAL?: string;
}

/** Codes sent per day by the whole site: Resend's free 100 are shared with another project (Jeff, 2026-12-26). */
export const DAILY_EMAILS = { live: 50, preview: 10 };
export const DAILY_CODES_PER_ADDRESS = 5;
export const DAILY_CODES_PER_CONNECTION = 10;
/** Sync requests that change something, per account and day. */
export const DAILY_SYNC_WRITES = 1_000;

const PATH = '/api/account';
export const isAccountsPath = (pathname: string) => pathname === PATH || pathname.startsWith(`${PATH}/`);

const isLocal = (env: AccountsEnv, host: string) => env.ACCOUNTS_LOCAL === '1' && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
const isLive = (host: string) => PRODUCTION_HOSTS.includes(host);

const fail = (error: AccountError, status: number) => json({ error }, status);

function withCookies(response: Response, ...cookies: (string | undefined)[]): Response {
  for (const c of cookies) if (c) response.headers.append('Set-Cookie', c);
  return response;
}

async function passesBotCheck(env: AccountsEnv, token: unknown, ip: string): Promise<boolean> {
  if (typeof token !== 'string' || !token || token.length > 4_000) return false;
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip }),
  });
  return res.ok && ((await res.json()) as { success?: boolean }).success === true;
}

async function sendCode(env: AccountsEnv, email: string, code: string): Promise<boolean> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.ACCOUNT_EMAIL_FROM,
      to: [email],
      subject: `${code} is your Stack Heap sign-in code`,
      text: `Your sign-in code is ${code}\n\nType it on the page where you asked for it. It works for 10 minutes.\n\nIf you didn't ask for this, ignore this email. Nobody can sign in without the code.\n`,
    }),
  });
  // The answer can repeat the address, so only the status is logged
  if (!res.ok) console.error('Account code: the email was refused', res.status);
  return res.ok;
}

async function requestCode(request: Request, env: AccountsEnv, db: Database, key: string, body: Record<string, unknown>, now: number): Promise<Response> {
  const host = new URL(request.url).host;
  const local = isLocal(env, host);
  const email = cleanEmail(body.email);
  if (!email) return fail('email', 400);
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const ipHash = await keyedHash(key, 'ip', ip);
  if (env.ACCOUNT_RATE_LIMITER && !(await env.ACCOUNT_RATE_LIMITER.limit({ key: ipHash })).success) return fail('limit', 429);
  if (!local && !(await passesBotCheck(env, body.robot, ip))) return fail('robot', 403);

  const emailHash = await keyedHash(key, 'email', email);
  const midnight = nextMidnight(now);
  if (!(await withinLimit(db, `connection:${ipHash}`, DAILY_CODES_PER_CONNECTION, now, midnight))) return fail('limit', 429);
  if (!(await withinLimit(db, `minute:${emailHash}`, 1, now, now + 60_000))) return fail('wait', 429);
  if (!(await withinLimit(db, `address:${emailHash}`, DAILY_CODES_PER_ADDRESS, now, midnight))) return fail('limit', 429);
  if (!(await withinLimit(db, 'emails', isLive(host) ? DAILY_EMAILS.live : DAILY_EMAILS.preview, now, midnight))) return fail('busy', 503);

  const { code, flowHash, cookie } = await startCode(db, key, emailHash, now);
  if (local) console.log(`Account code for ${email}: ${code}`);
  else if (!(await sendCode(env, email, code))) {
    await forgetCode(db, flowHash);
    return fail('send', 502);
  }
  return withCookies(json({ ok: true }), cookie);
}

async function route(request: Request, env: AccountsEnv, db: Database, key: string, action: string, body: Record<string, unknown>, now: number): Promise<Response> {
  if (action === 'code') return requestCode(request, env, db, key, body, now);
  if (action === 'verify') {
    const code = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : '';
    if (!/^\d{6}$/.test(code)) return fail('code', 400);
    const checked = await checkCode(db, key, request, code, now);
    if (typeof checked === 'string') return fail(checked, 400);
    const account = await accountFor(db, 'email', checked.emailHash, now);
    return withCookies(json({ ok: true }), sessionCookie(await startSession(db, key, account, now)), endFlowCookie());
  }

  const session = await readSession(db, key, request, now);
  if (action === '') {
    const info: AccountInfo = {
      enabled: true,
      turnstileKey: env.TURNSTILE_SITE_KEY,
      account: session ? { id: session.account, methods: await methodsOf(db, session.account) } : undefined,
    };
    return withCookies(json(info), session?.renewed);
  }
  if (!session) return fail('signed-out', 401);
  if (action === 'sign-out') {
    await endSession(db, session.tokenHash);
    return withCookies(json({ ok: true }), endSessionCookie());
  }
  if (action === 'delete') {
    // The page names the account it shows, so another tab's newer sign-in can't be erased by mistake
    if (body.account !== session.account) return fail('account', 409);
    await deleteAccount(db, session.account);
    return withCookies(json({ ok: true }), endSessionCookie());
  }
  const sync = parseSync(body);
  if (!sync) return fail('bad-request', 400);
  if (sync.account !== session.account) return fail('account', 409);
  if (sync.changes.length > 0 && !(await withinLimit(db, `sync:${session.account}`, DAILY_SYNC_WRITES, now, nextMidnight(now)))) return fail('limit', 429);
  return withCookies(json(await syncDecks(db, session.account, sync, now)), session.renewed);
}

const POSTS = ['code', 'verify', 'sync', 'sign-out', 'delete'];

export async function handleAccounts(request: Request, env: AccountsEnv, now = Date.now()): Promise<Response> {
  const { pathname, host } = new URL(request.url);
  const action = pathname.slice(PATH.length + 1);
  if (action !== '' && !POSTS.includes(action)) return fail('bad-request', 404);
  if (request.method !== (action === '' ? 'GET' : 'POST')) return fail('bad-request', 405);

  const db = isLive(host) ? env.ACCOUNTS_DB : env.ACCOUNTS_DB_STAGING;
  const key = env.ACCOUNT_KEY;
  const canSend = env.RESEND_API_KEY && env.ACCOUNT_EMAIL_FROM && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY;
  if (!db || !key || !(canSend || isLocal(env, host))) return action === '' ? json({ enabled: false } satisfies AccountInfo) : fail('server', 503);

  let body: Record<string, unknown> = {};
  if (request.method === 'POST') {
    if (!sameOrigin(request)) return fail('bad-request', 403);
    const read = await readBody(request, action === 'sync' ? MAX_SYNC_BYTES : 8_000);
    if (!read.ok || !read.value || typeof read.value !== 'object') return fail('bad-request', !read.ok && read.tooBig ? 413 : 400);
    body = read.value as Record<string, unknown>;
  }
  try {
    return await withTables(db, () => route(request, env, db, key, action, body, now));
  } catch (error) {
    console.error('Accounts failed', action, error);
    return fail('server', 500);
  }
}

/** The daily clean-up of both databases (wrangler.jsonc triggers). */
export async function cleanUpAccounts(env: AccountsEnv, now = Date.now()): Promise<void> {
  await Promise.all([env.ACCOUNTS_DB, env.ACCOUNTS_DB_STAGING].map(db => db && cleanUp(db, now)));
}
