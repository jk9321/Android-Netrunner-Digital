/** The site Worker's accounts (worker/accounts): signing in with an emailed code, staying signed in, the limits, and deleting an account. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountsEnv, DAILY_CODES_PER_ADDRESS, DAILY_CODES_PER_CONNECTION, DAILY_EMAILS, cleanUpAccounts, handleAccounts } from '../worker/accounts';
import { CODE_TRIES, cleanEmail, randomCode } from '../worker/accounts/auth';
import { fakeD1 } from './fakeD1';

const LIVE = 'https://stackheap.run';
const BETA = 'https://beta-android-netrunner-digital.jk9321.workers.dev';
const DAY = 86_400_000;
const START = Date.UTC(2027, 0, 5, 12);

let env: AccountsEnv & { ACCOUNTS_DB: ReturnType<typeof fakeD1>; ACCOUNTS_DB_STAGING: ReturnType<typeof fakeD1> };
let sent: { to: string; code: string; body: string }[];
let robotOk: boolean;
let mailOk: boolean;
let now: number;

beforeEach(() => {
  env = {
    ACCOUNTS_DB: fakeD1(),
    ACCOUNTS_DB_STAGING: fakeD1(),
    ACCOUNT_KEY: 'a-long-secret',
    RESEND_API_KEY: 'mail-key',
    ACCOUNT_EMAIL_FROM: 'Stack Heap <login@example.test>',
    TURNSTILE_SITE_KEY: 'site-key',
    TURNSTILE_SECRET_KEY: 'robot-key',
  };
  sent = [];
  robotOk = mailOk = true;
  now = START;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.includes('turnstile')) return Response.json({ success: robotOk && body.secret === 'robot-key' && body.response === 'human' });
    if (!mailOk) return new Response('no', { status: 422 });
    sent.push({ to: body.to[0], code: /\d{6}/.exec(body.text)![0], body: String(init.body) });
    return Response.json({ id: 'x' });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A browser: keeps the cookies it is given. */
class Browser {
  cookies = new Map<string, string>();
  setCookies: string[] = [];
  constructor(
    public site = LIVE,
    public ip = '203.0.113.9',
  ) {}
  async call(action: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await handleAccounts(
      new Request(`${this.site}/api/account${action && `/${action}`}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Origin: this.site, 'CF-Connecting-IP': this.ip, Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      now,
    );
    this.setCookies = res.headers.getSetCookie();
    for (const c of this.setCookies) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
      if (/Max-Age=0/.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return { status: res.status, body: (await res.json()) as Record<string, never> & { error?: string; account?: { id: string; methods: string[] } } };
  }
  ask = (email: string) => this.call('code', { email, robot: 'human' });
  async signIn(email: string) {
    expect((await this.ask(email)).status).toBe(200);
    expect((await this.call('verify', { code: sent.at(-1)!.code })).status).toBe(200);
    now += 61_000;
    return (await this.call('')).body.account!.id;
  }
}

describe('signing in by email', () => {
  it('opens the same account from another device, however the address is typed', async () => {
    const first = await new Browser().signIn('Player@Example.com');
    expect(await new Browser().signIn('  player@example.com ')).toBe(first);
    expect(await new Browser().signIn('other@example.com')).not.toBe(first);
  });

  it('sets cookies no script can read', async () => {
    const b = new Browser();
    await b.ask('p@example.com');
    expect(b.setCookies[0]).toMatch(/^__Host-signin=\w{64}; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Strict$/);
    await b.call('verify', { code: sent[0].code });
    expect(b.setCookies[0]).toMatch(/^__Host-session=\w{64}; Path=\/; Max-Age=15552000; HttpOnly; Secure; SameSite=Lax$/);
  });

  it('stores no address, code or cookie', async () => {
    const b = new Browser();
    await b.ask('player@example.com');
    const tables = ['accounts', 'identities', 'sessions', 'codes', 'decks', 'counters'];
    const dump = () => JSON.stringify(tables.map(t => env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM ${t}`).all()));
    const during = dump();
    await b.call('verify', { code: sent[0].code });
    const all = during + dump();
    for (const secret of ['player', 'example.com', b.ip, sent[0].code, ...b.cookies.values()]) expect(all).not.toContain(secret);
  });

  it('works only in the browser that asked, and only once', async () => {
    const b = new Browser();
    await b.ask('p@example.com');
    const { code } = sent[0];
    expect((await new Browser().call('verify', { code })).body.error).toBe('expired');
    const flow = new Map(b.cookies);
    expect((await b.call('verify', { code })).status).toBe(200);
    const replay = new Browser();
    replay.cookies = flow;
    expect((await replay.call('verify', { code })).body.error).toBe('expired');
  });

  it('gives up after five wrong codes, or ten minutes', async () => {
    const b = new Browser();
    await b.ask('p@example.com');
    const wrong = sent[0].code === '000000' ? '111111' : '000000';
    for (let i = 1; i < CODE_TRIES; i++) expect((await b.call('verify', { code: wrong })).body.error).toBe('code');
    expect((await b.call('verify', { code: wrong })).body.error).toBe('expired');
    expect((await b.call('verify', { code: sent[0].code })).body.error).toBe('expired');
    now += 61_000;
    await b.ask('p@example.com');
    now += 10 * 60_000;
    expect((await b.call('verify', { code: sent[1].code })).body.error).toBe('expired');
  });

  it('makes one account from two first sign-ins at once', async () => {
    const [a, b] = [new Browser(), new Browser()];
    await a.ask('p@example.com');
    now += 61_000;
    await b.ask('p@example.com');
    await Promise.all([a.call('verify', { code: sent[0].code }), b.call('verify', { code: sent[1].code })]);
    expect((await a.call('')).body.account!.id).toBe((await b.call('')).body.account!.id);
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT COUNT(*) AS n FROM accounts`).get()).toEqual({ n: 1 });
  });

  it('tells addresses from other text', () => {
    expect(cleanEmail(' A.b+c@Mail.example.co ')).toBe('a.b+c@mail.example.co');
    for (const bad of ['', 'a', 'a@b', 'a b@c.de', 'a@b.de, c@d.ef', 'a@b.de\nBcc: x@y.zz', '<a@b.de>', 5, null, `${'a'.repeat(250)}@b.de`]) expect(cleanEmail(bad)).toBeNull();
    for (let i = 0; i < 200; i++) expect(randomCode()).toMatch(/^\d{6}$/);
  });
});

describe('limits on sending codes', () => {
  it('needs the bot check and the site itself', async () => {
    const b = new Browser();
    expect((await b.call('code', { email: 'p@example.com' })).body.error).toBe('robot');
    robotOk = false;
    expect((await b.ask('p@example.com')).body.error).toBe('robot');
    expect((await b.call('code', { email: 'p@example.com', robot: 'human' }, { Origin: 'https://evil.test' })).status).toBe(403);
    expect(sent).toEqual([]);
  });

  it('sends an address one code a minute and five a day', async () => {
    const ask = (i: number) => new Browser(LIVE, `198.51.100.${i}`).ask('p@example.com');
    await ask(0);
    expect((await ask(1)).body.error).toBe('wait');
    for (let i = 1; i < DAILY_CODES_PER_ADDRESS; i++) {
      now += 61_000;
      expect((await ask(i)).status).toBe(200);
    }
    now += 61_000;
    expect((await ask(9)).body.error).toBe('limit');
    now += DAY;
    expect((await ask(9)).status).toBe(200);
  });

  it('caps one connection, and the whole site at 50 a day (10 off the live site)', async () => {
    const b = new Browser();
    for (let i = 0; i < DAILY_CODES_PER_CONNECTION; i++) expect((await b.ask(`p${i}@example.com`)).status).toBe(200);
    expect((await b.ask('more@example.com')).body.error).toBe('limit');
    const send = async (site: string, count: number, from: number) => {
      for (let i = from; i < count; i++) expect((await new Browser(site, `10.0.0.${i}`).ask(`q${i}@example.com`)).status).toBe(200);
      return (await new Browser(site, '10.0.1.1').ask('last@example.com')).body.error;
    };
    expect(await send(LIVE, DAILY_EMAILS.live, DAILY_CODES_PER_CONNECTION)).toBe('busy');
    expect(await send(BETA, DAILY_EMAILS.preview, 0)).toBe('busy');
    expect(sent).toHaveLength(60);
  });

  it('says so when the email could not be sent, and logs no address', async () => {
    mailOk = false;
    const b = new Browser();
    expect((await b.ask('p@example.com')).body.error).toBe('send');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('example.com');
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM codes`).all()).toEqual([]);
  });
});

describe('a signed-in browser', () => {
  const deck = { id: 'd1', name: 'Mine', side: 'corp', identity: 'X', cards: { 'Hedge Fund': 3 } };

  it('stays signed in while it is used, and not for ever', async () => {
    const b = new Browser();
    await b.signIn('p@example.com');
    for (let i = 0; i < 4; i++) {
      now += 100 * DAY;
      expect((await b.call('')).body.account).toBeDefined();
      expect(b.setCookies).toHaveLength(1);
    }
    expect((await b.call('')).body.account).toBeDefined();
    expect(b.setCookies).toHaveLength(0);
    now += 181 * DAY;
    expect((await b.call('')).body.account).toBeUndefined();
  });

  it('syncs its own decks only', async () => {
    const [a, b] = [new Browser(), new Browser()];
    const accountA = await a.signIn('a@example.com');
    const accountB = await b.signIn('b@example.com');
    const push = { account: accountA, since: 0, changes: [{ id: 'd1', base: 0, deck }] };
    expect((await a.call('sync', push)).body).toMatchObject({ accepted: { d1: 1 }, records: [{ id: 'd1', rev: 1, deck }] });
    expect((await b.call('sync', { account: accountB, since: 0, changes: [] })).body.records).toEqual([]);
    expect((await b.call('sync', push)).body.error).toBe('account');
    expect((await new Browser().call('sync', push)).body.error).toBe('signed-out');
    expect((await a.call('sync', { ...push, changes: 'x' })).body.error).toBe('bad-request');
    expect((await a.call('sync', push, { Origin: 'https://evil.test' })).status).toBe(403);
  });

  it('signs out for good', async () => {
    const b = new Browser();
    await b.signIn('p@example.com');
    const stolen = new Map(b.cookies);
    await b.call('sign-out', {});
    b.cookies = stolen;
    expect((await b.call('')).body.account).toBeUndefined();
  });

  it('deletes everything, on every device', async () => {
    const [a, b] = [new Browser(), new Browser()];
    const account = await a.signIn('p@example.com');
    await b.signIn('p@example.com');
    await a.call('sync', { account, since: 0, changes: [{ id: 'd1', base: 0, deck }] });
    expect((await a.call('delete', { account: 'other' })).status).toBe(409);
    expect((await a.call('delete', { account })).status).toBe(200);
    expect((await b.call('')).body.account).toBeUndefined();
    for (const t of ['accounts', 'identities', 'sessions', 'decks']) expect(env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM ${t}`).all()).toEqual([]);
    expect(await a.signIn('p@example.com')).not.toBe(account);
  });
});

describe('where accounts are on', () => {
  it('keeps the live site and every preview apart', async () => {
    const live = await new Browser(LIVE).signIn('p@example.com');
    expect(await new Browser(BETA).signIn('p@example.com')).not.toBe(live);
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT COUNT(*) AS n FROM accounts`).get()).toEqual({ n: 1 });
  });

  it('is off without its database or any of its keys, and the local mode never works on a real address', async () => {
    for (const missing of ['ACCOUNTS_DB', 'ACCOUNT_KEY', 'RESEND_API_KEY', 'ACCOUNT_EMAIL_FROM', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'] as const) {
      const full = env;
      env = { ...env, [missing]: undefined, ACCOUNTS_LOCAL: '1' } as typeof env;
      expect((await new Browser().call('')).body).toEqual({ enabled: false });
      expect((await new Browser().ask('p@example.com')).status).toBe(503);
      env = full;
    }
  });

  it('answers unknown paths and methods without doing anything', async () => {
    expect((await new Browser().call('nope')).status).toBe(404);
    expect((await new Browser().call('', {})).status).toBe(405);
    expect((await new Browser().call('sign-out')).status).toBe(405);
  });

  it('cleans both databases, new ones too', async () => {
    await new Browser().ask('p@example.com');
    now += 2 * DAY;
    await cleanUpAccounts(env, now);
    for (const t of ['codes', 'counters']) expect(env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM ${t}`).all()).toEqual([]);
  });
});
