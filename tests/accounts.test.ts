/** The site Worker's accounts (worker/accounts): signing in with an emailed code, staying signed in, the limits, and deleting an account. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountsEnv, DAILY_CODES_PER_ADDRESS, DAILY_CODES_PER_CONNECTION, DAILY_DECK_READS, DAILY_DECK_WRITES, DAILY_EMAILS, cleanUpAccounts, handleAccounts } from '../worker/accounts';
import { CODE_TRIES, addToAccount, cleanEmail, connectionOf, keyedHash, randomCode } from '../worker/accounts/auth';
import { fakeD1 } from './fakeD1';

const LIVE = 'https://stackheap.run';
const BETA = 'https://beta-android-netrunner-digital.jk9321.workers.dev';
const DAY = 86_400_000;
const START = Date.UTC(2027, 0, 5, 12);

let env: AccountsEnv & { ACCOUNTS_DB: ReturnType<typeof fakeD1>; ACCOUNTS_DB_STAGING: ReturnType<typeof fakeD1> };
/** Who Google and Discord say is there, by one-time code. */
let people: Record<string, { id: string; email?: string; verified?: boolean }>;
let traded: URLSearchParams[];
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
    GOOGLE_CLIENT_ID: 'google-id',
    GOOGLE_CLIENT_SECRET: 'google-secret',
    DISCORD_CLIENT_ID: 'discord-id',
    DISCORD_CLIENT_SECRET: 'discord-secret',
  };
  people = {};
  traded = [];
  sent = [];
  robotOk = mailOk = true;
  now = START;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://discord.com/api/users/@me') return Response.json(people[new Headers(init.headers).get('Authorization')!.slice(7)]);
    if (/oauth2(\.googleapis\.com)?\/token$|googleapis\.com\/token$/.test(url)) {
      const form = new URLSearchParams(String(init.body));
      traded.push(form);
      const person = people[form.get('code')!];
      if (!person || !/^\w+-secret$/.test(form.get('client_secret') ?? '')) return new Response('no', { status: 400 });
      if (url.includes('discord')) return Response.json({ access_token: form.get('code') });
      const claims = { iss: 'https://accounts.google.com', aud: person.id === 'wrong-app' ? 'someone-else' : 'google-id', exp: now / 1000 + 60, sub: person.id, email: person.email, email_verified: person.verified };
      return Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` });
    }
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
  location: string | null = null;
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
    this.location = res.headers.get('Location');
    return { status: res.status, body: (res.status === 303 ? {} : await res.json()) as Record<string, never> & { error?: string; account?: { id: string; ways: { id: string; method: string }[]; joined: string[] } } };
  }
  ask = (email: string) => this.call('code', { email, robot: 'human' });
  /** Goes to the provider and comes back as this person; returns how the page is told it went. */
  async visit(provider: 'google' | 'discord', person: { id: string; email?: string; verified?: boolean } | null, add = false) {
    const { url } = (await this.call('start', { provider, add })).body as unknown as { url: string };
    const code = `code${Object.keys(people).length}`;
    if (person) people[code] = person;
    const state = new URL(url).searchParams.get('state')!;
    await this.call(`${provider}/callback?${new URLSearchParams(person ? { code, state } : { error: 'access_denied', state })}`);
    return this.location!.replace('/?account=', '');
  }
  async me() {
    const account = (await this.call('')).body.account;
    return account && { id: account.id, methods: account.ways.map(w => w.method), joined: account.joined };
  }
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

describe('signing in with Google or Discord', () => {
  const ann = { id: 'g-1', email: 'Ann@example.com', verified: true };

  it('opens the same account every time, whatever happens to the address', async () => {
    const [a, b] = [new Browser(), new Browser()];
    expect(await a.visit('google', ann)).toBe('in');
    expect(await b.visit('google', { ...ann, email: 'new@example.com' })).toBe('in');
    expect((await a.me())!.id).toBe((await b.me())!.id);
    expect(await new Browser().visit('discord', { id: 'g-1' })).toBe('in');
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT COUNT(*) AS n FROM accounts`).get()).toEqual({ n: 2 });
  });

  it('opens one account for one verified address, in any order', async () => {
    const [byMail, google, discord] = [new Browser(), new Browser(), new Browser()];
    await google.visit('google', ann);
    const id = await byMail.signIn('ann@example.com');
    await discord.visit('discord', { id: 'd-1', email: 'ann@example.com', verified: true });
    expect((await google.me())!.id).toBe(id);
    expect(await discord.me()).toMatchObject({ id, methods: ['google', 'email', 'discord'] });
  });

  it('ignores an address the provider has not verified', async () => {
    const id = await new Browser().signIn('ann@example.com');
    for (const provider of ['google', 'discord'] as const) {
      const b = new Browser();
      expect(await b.visit(provider, { id: 'x', email: 'ann@example.com', verified: false })).toBe('in');
      expect((await b.me())!.id).not.toBe(id);
      expect((await b.me())!.methods).toEqual([provider]);
    }
  });

  it('asks for little, and proves the trip with PKCE', async () => {
    const b = new Browser();
    const { url } = (await b.call('start', { provider: 'google' })).body as unknown as { url: string };
    const q = new URL(url).searchParams;
    expect(url).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect([q.get('scope'), q.get('redirect_uri'), q.get('client_id')]).toEqual(['openid email', `${LIVE}/api/account/google/callback`, 'google-id']);
    expect(b.setCookies[0]).toMatch(/^__Host-trip=\w{64}; .*HttpOnly; Secure; SameSite=Lax$/);
    expect(url).not.toContain(b.cookies.get('__Host-trip')!);
    people.c = ann;
    await b.call(`google/callback?code=c&state=${q.get('state')}`);
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(traded[0].get('code_verifier')!))).toString('base64url');
    expect(digest).toBe(q.get('code_challenge'));
  });

  it('refuses a trip this browser did not begin, one for another provider, and a token for another app', async () => {
    const attacker = new Browser();
    const { url } = (await attacker.call('start', { provider: 'google' })).body as unknown as { url: string };
    const state = new URL(url).searchParams.get('state');
    people.c = ann;
    const victim = new Browser();
    await victim.call(`google/callback?code=c&state=${state}`);
    expect(victim.location).toBe('/?account=failed');
    await victim.call('start', { provider: 'google' });
    await victim.call(`google/callback?code=c&state=${state}`);
    expect(victim.location).toBe('/?account=failed');
    await attacker.call(`discord/callback?code=c&state=${state}`);
    expect(attacker.location).toBe('/?account=failed');
    expect(traded).toEqual([]);
    expect(await new Browser().visit('google', { ...ann, id: 'wrong-app' })).toBe('failed');
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM accounts`).all()).toEqual([]);
  });

  it('says so when the player cancels or the provider fails, and stores nothing readable', async () => {
    const b = new Browser();
    expect(await b.visit('discord', null)).toBe('cancelled');
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('down')));
    expect(await b.visit('discord', { id: 'd-9' })).toBe('failed');
    expect(b.cookies.has('__Host-trip')).toBe(false);
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', async () => Response.json({ access_token: 't', id: 'discord-person-77', email: 'ann@example.com', verified: true }));
    expect(await b.visit('discord', { id: 'x' })).toBe('in');
    const all = JSON.stringify(['identities', 'sessions', 'accounts'].map(t => env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM ${t}`).all()));
    for (const s of ['discord-person-77', 'ann@', 'access_token']) expect(all).not.toContain(s);
  });

  it('is offered only with both of its keys', async () => {
    expect((await new Browser().call('')).body.providers).toEqual(['google', 'discord']);
    env = { ...env, GOOGLE_CLIENT_SECRET: undefined, DISCORD_CLIENT_ID: '' } as typeof env;
    expect((await new Browser().call('')).body.providers).toEqual([]);
    expect((await new Browser().call('start', { provider: 'google' })).status).toBe(400);
  });
});

describe('adding a way to sign in', () => {
  const deck = (id: string, name: string, copies = 3) => ({ id, name, side: 'corp', identity: 'X', cards: { 'Hedge Fund': copies } });
  const push = (b: Browser, account: string, ...decks: ReturnType<typeof deck>[]) => b.call('sync', { account, since: 0, changes: decks.map(d => ({ id: d.id, base: 0, deck: d })) });
  const decksOf = async (b: Browser, account: string) =>
    ((await b.call('sync', { account, since: 0, changes: [] })).body.records as unknown as { id: string; deck: ReturnType<typeof deck> | null }[]).map(r => {
      if (r.deck) expect(r.deck.id).toBe(r.id);
      return r.deck && `${r.deck.name}:${r.deck.cards['Hedge Fund']}`;
    });

  it('adds no second of a kind, not even the address that comes with Google', async () => {
    const b = new Browser();
    const id = await b.signIn('ann@example.com');
    await b.ask('evil@example.com');
    expect((await b.call('verify', { code: sent.at(-1)!.code, add: true, account: id })).body.result).toBe('second');
    expect(await b.visit('google', { id: 'g-1', email: 'evil@example.com', verified: true }, true)).toBe('added');
    expect(await b.visit('google', { id: 'g-2' }, true)).toBe('second');
    expect((await b.me())!.methods).toEqual(['email', 'google']);
    now += 61_000;
    expect(await new Browser().signIn('evil@example.com')).not.toBe(id);
  });

  it('takes a way to sign in away again, but never the last', async () => {
    const b = new Browser();
    const id = await b.signIn('ann@example.com');
    await b.visit('discord', { id: 'd-1' }, true);
    const { ways } = (await b.call('')).body.account!;
    // Someone at the player's browser for a minute can't swap the ways in
    expect((await b.call('remove-way', { account: id, way: ways[0].id })).body.error).toBe('recent');
    now += 8 * DAY;
    expect((await b.call('remove-way', { account: 'other', way: ways[1].id })).body.error).toBe('account');
    expect((await b.call('remove-way', { account: id, way: ways[1].id })).body.ways).toHaveLength(1);
    expect((await b.call('remove-way', { account: id, way: ways[0].id })).body.ways).toEqual([ways[0]]);
    const other = new Browser();
    await other.visit('discord', { id: 'd-1' });
    expect((await other.me())!.id).not.toBe(id);
  });

  it('keeps a removed way out, though its address opens the account, until the player adds it again', async () => {
    const b = new Browser();
    const id = await b.signIn('ann@example.com');
    const ann = { id: 'd-1', email: 'ann@example.com', verified: true };
    const other = new Browser();
    await other.visit('discord', ann);
    expect((await other.me())!.id).toBe(id);
    await b.call('remove-way', { account: id, way: (await b.call('')).body.account!.ways[1].id });
    await other.visit('discord', ann);
    const apart = (await other.me())!;
    expect(apart).toMatchObject({ methods: ['discord'] });
    expect(apart.id).not.toBe(id);
    expect(await b.visit('discord', ann, true)).toBe('joined');
    // Joined ways count as new here
    expect((await b.call('remove-way', { account: id, way: (await b.call('')).body.account!.ways[0].id })).body.error).toBe('recent');
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM removed`).all()).toEqual([]);
  });

  it('leaves a removed address out when it comes along with Google', async () => {
    const b = new Browser();
    const id = await b.signIn('ann@example.com');
    await b.visit('discord', { id: 'd-1' }, true);
    now += 8 * DAY;
    await b.call('remove-way', { account: id, way: (await b.call('')).body.account!.ways[0].id });
    expect(await b.visit('google', { id: 'g-1', email: 'ann@example.com', verified: true }, true)).toBe('added');
    expect((await b.me())!.methods).toEqual(['discord', 'google']);
  });

  it('changes nothing when either account is gone, or both join each other', async () => {
    const [mail, disc] = [new Browser(), new Browser()];
    const a = await mail.signIn('ann@example.com');
    await disc.visit('discord', { id: 'd-1' });
    const b = (await disc.me())!.id;
    await push(mail, a, deck('a1', 'A'));
    await push(disc, b, deck('b1', 'B'));
    const hash = (purpose: string, value: string) => keyedHash('a-long-secret', purpose, value);
    const [email, discord] = [await hash('email', 'ann@example.com'), await hash('discord', 'd-1')];
    const db = env.ACCOUNTS_DB;
    expect(await addToAccount(db, 'erased', { provider: 'discord', subject: discord, emailHash: null }, now)).toBe('failed');
    expect(await decksOf(disc, b)).toEqual(['B:3']);
    expect(
      await Promise.all([
        addToAccount(db, a, { provider: 'discord', subject: discord, emailHash: null }, now),
        addToAccount(db, b, { provider: 'email', subject: email, emailHash: null }, now),
      ]),
    ).toContain('joined');
    expect((await decksOf(mail, (await mail.me())!.id)).sort()).toEqual(['A:3', 'B:3']);
    expect((await disc.me())!.id).toBe((await mail.me())!.id);
  });

  it('makes the account again when only its way in is left', async () => {
    const b = new Browser();
    const id = await b.signIn('ann@example.com');
    env.ACCOUNTS_DB.raw.exec(`DELETE FROM accounts`);
    expect(await b.me()).toBeUndefined();
    expect(await b.signIn('ann@example.com')).toBe(id);
    expect((await push(b, id, deck('a', 'A'))).body).toMatchObject({ accepted: { a: 1 } });
  });

  it('opens the account by the new way too', async () => {
    const b = new Browser();
    const id = await b.signIn('ann@example.com');
    expect(await b.visit('discord', { id: 'd-1', email: 'other@example.com', verified: true }, true)).toBe('added');
    expect(await b.visit('discord', { id: 'd-1' }, true)).toBe('added');
    const x = new Browser();
    await x.visit('discord', { id: 'd-1' });
    expect((await x.me())!.id).toBe(id);
  });

  it('joins two accounts, keeping every deck of both and one of exact copies', async () => {
    const [mail, disc] = [new Browser(), new Browser()];
    const into = await mail.signIn('ann@example.com');
    await disc.visit('discord', { id: 'd-1' });
    const from = (await disc.me())!.id;
    await push(mail, into, deck('a', 'Same'), deck('b', 'Clash', 1), deck('gone', 'Deleted here'));
    await mail.call('sync', { account: into, since: 0, changes: [{ id: 'gone', base: 1, deck: null }] });
    const { version } = (await push(disc, from, deck('a2', 'Same'), deck('b', 'Clash', 2), deck('gone', 'Deleted here'), deck('c', 'Only there'))).body as unknown as { version: number };
    expect(version).toBe(1);
    const before = ((await mail.call('sync', { account: into, since: 0, changes: [] })).body as unknown as { version: number }).version;

    expect(await mail.visit('discord', { id: 'd-1' }, true)).toBe('joined');
    expect((await decksOf(mail, into)).filter(Boolean).sort()).toEqual(['Clash:1', 'Clash:2', 'Deleted here:3', 'Only there:3', 'Same:3']);
    // A device in step with the kept account hears of exactly the new ones
    expect((await mail.call('sync', { account: into, since: before, changes: [] })).body.records).toHaveLength(3);
    // The other device is still signed in, and told its account is now this one
    expect(await disc.me()).toEqual({ id: into, methods: ['email', 'discord'], joined: [from] });
    expect((await push(disc, from, deck('z', 'Late'))).body.error).toBe('account');
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT COUNT(*) AS n FROM accounts`).get()).toEqual({ n: 1 });

    // Joined again into a third
    const third = new Browser();
    await third.visit('google', { id: 'g-3' });
    now += 61_000;
    await third.ask('ann@example.com');
    const code = sent.at(-1)!.code;
    // Asked for by a window that showed another account
    expect((await third.call('verify', { code, add: true, account: into })).body.error).toBe('account');
    expect((await third.call('verify', { code, add: true, account: (await third.me())!.id })).body.result).toBe('joined');
    expect((await disc.me())!.joined.sort()).toEqual([from, into].sort());
    await disc.call('delete', { account: (await disc.me())!.id });
    for (const t of ['accounts', 'identities', 'sessions', 'decks', 'joined']) expect(env.ACCOUNTS_DB.raw.prepare(`SELECT * FROM ${t}`).all()).toEqual([]);
  });

  it('adds only to the account that asked', async () => {
    const b = new Browser();
    expect((await b.call('start', { provider: 'google', add: true })).body.error).toBe('signed-out');
    await b.signIn('ann@example.com');
    const { url } = (await b.call('start', { provider: 'google', add: true })).body as unknown as { url: string };
    await b.signIn('bob@example.com');
    people.c = { id: 'g-1' };
    await b.call(`google/callback?code=c&state=${new URL(url).searchParams.get('state')}`);
    expect(b.location).toBe('/?account=failed');
    expect((await b.me())!.methods).toEqual(['email']);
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

  it('counts a home IPv6 line as one connection, and +tags and Gmail dots as one inbox', async () => {
    let ok = 0;
    for (let i = 0; i < 20; i++) if ((await new Browser(LIVE, `2001:db8:1:1::${i.toString(16)}`).ask(`p${i}@example.com`)).status === 200) ok++;
    expect(ok).toBe(DAILY_CODES_PER_CONNECTION);
    expect((await new Browser(LIVE, '2001:db8:1:2::1').ask('Some.One+a@gmail.com')).status).toBe(200);
    expect((await new Browser(LIVE, '2001:db8:1:3::1').ask('someone+b@googlemail.com')).body.error).toBe('wait');
    expect(['2001:DB8:0:01::5', '2001:db8:0:1:9:9:9:9', '2001:db8::1:0:0:0:7', '::ffff:1.2.3.4', '1.2.3.4', '::1'].map(connectionOf)).toEqual(['2001:db8:0:1', '2001:db8:0:1', '2001:db8:0:1', '1.2.3.4', '1.2.3.4', '0:0:0:0']);
    // Still two accounts
    expect(await new Browser(LIVE, '10.0.0.1').signIn('a+1@example.com')).not.toBe(await new Browser(LIVE, '10.0.0.2').signIn('b+1@example.com'));
  });

  it('limits every request, and the decks saved in a day', async () => {
    const b = new Browser();
    const account = await b.signIn('p@example.com');
    const used = () => (env.ACCOUNTS_DB.raw.prepare(`SELECT n FROM counters WHERE key LIKE 'sync:%'`).get() as { n: number }).n;
    const save = (count: number, base: number) =>
      b.call('sync', { account, since: 0, changes: Array.from({ length: count }, (_, i) => ({ id: `d${i}`, base, deck: { id: `d${i}`, name: 'x', side: 'corp', identity: 'X', cards: { 'Hedge Fund': 3 } } })) });
    // Refused changes count as one request
    await save(50, 7);
    expect(used()).toBe(1);
    for (let i = 0; i < DAILY_DECK_WRITES.account / 50 - 1; i++) expect(Object.keys((await save(50, i && i + 1)).body.accepted)).toHaveLength(50);
    expect(used()).toBe(DAILY_DECK_WRITES.account - 49);
    // Too many at once leaves room for one more
    expect((await save(50, 10)).body.error).toBe('limit');
    expect((await save(1, 10)).body.accepted).toEqual({ d0: 11 });
    expect((await b.call('sync', { account, since: 0, changes: [] })).status).toBe(200);
    env.ACCOUNTS_DB.raw.exec(`UPDATE counters SET n = 500 WHERE key LIKE 'sync:%'`);
    expect((await save(1, 11)).body.error).toBe('limit');
    expect(used()).toBe(500);
    expect((await b.call('sync', { account, since: 0, changes: [] })).status).toBe(200);
    env.ACCOUNTS_DB.raw.exec(`UPDATE counters SET n = ${DAILY_DECK_READS} WHERE key LIKE 'read:%'`);
    expect((await b.call('sync', { account, since: 0, changes: [] })).body.error).toBe('limit');
    env.ACCOUNT_CALL_LIMITER = { limit: async () => ({ success: false }) };
    expect((await b.call('')).status).toBe(429);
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
    mailOk = true;
    expect((await b.ask('p@example.com')).status).toBe(200);
    expect(env.ACCOUNTS_DB.raw.prepare(`SELECT n FROM counters WHERE key = 'emails'`).get()).toEqual({ n: 1 });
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
    expect((await a.call('sync', push, { Origin: LIVE.replace('https', 'http') })).status).toBe(403);
  });

  it('can end every other sign-in', async () => {
    const [a, b, stranger] = [new Browser(), new Browser(), new Browser()];
    const account = await a.signIn('p@example.com');
    await b.signIn('p@example.com');
    await stranger.signIn('q@example.com');
    expect((await a.call('sign-out-others', { account })).status).toBe(200);
    expect(await a.me()).toBeDefined();
    expect(await b.me()).toBeUndefined();
    expect(await stranger.me()).toBeDefined();
  });

  it('signs out for good, an earlier sign-in here included', async () => {
    const b = new Browser();
    await b.signIn('p@example.com');
    const older = new Browser();
    older.cookies = new Map(b.cookies);
    await b.signIn('p@example.com');
    expect(await older.me()).toBeUndefined();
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
