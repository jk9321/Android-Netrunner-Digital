/** The page's own account code (src/account/client.ts) in several browsers against the real Worker on SQLite: signing out, erased accounts and other times a deck could be lost. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountsEnv, DAILY_DECK_WRITES, handleAccounts } from '../worker/accounts';
import { fakeD1 } from './fakeD1';

const SITE = 'https://beta-android-netrunner-digital.jk9321.workers.dev';
const DECKS = 'netrunner.customDecks.v1';
const deck = (id: string, name = id, copies = 3) => ({ id, name, side: 'corp' as const, identity: 'Weyland Consortium: Built to Last', cards: { 'Hedge Fund': copies }, source: 'custom' as const });
type Deck = ReturnType<typeof deck>;
const named = (d: Pick<Deck, 'name' | 'cards'>) => `${d.name}:${d.cards['Hedge Fund']}`;

let db: ReturnType<typeof fakeD1>;
let env: AccountsEnv;
let now: number;
let lastCode: string;

const outside = async (url: string, init: RequestInit) => {
  if (url.includes('turnstile')) return Response.json({ success: true });
  lastCode = /\d{6}/.exec(JSON.parse(String(init.body)).text)![0];
  return Response.json({ id: 'x' });
};

/** One browser: its cookies, its storage, and the page open in it. */
class Device {
  cookies = new Map<string, string>();
  store = new Map<string, string>();
  before: Record<string, () => Promise<unknown>> = {};
  page!: typeof import('../src/account/client');
  saved!: typeof import('../src/data/customDecks');
  constructor(public ip: string) {}

  async call(action: string, body?: string): Promise<Response> {
    await this.before[action]?.();
    vi.stubGlobal('fetch', outside);
    const res = await handleAccounts(
      new Request(`${SITE}/api/account${action && `/${action}`}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Origin: SITE, 'CF-Connecting-IP': this.ip, Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
        body,
      }),
      env,
      now,
    );
    for (const c of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
      if (/Max-Age=0/.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    this.use();
    return res;
  }
  /** Makes this the browser the page's code runs in. */
  use() {
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => this.store.get(k) ?? null, setItem: (k: string, v: string) => void this.store.set(k, v), removeItem: (k: string) => void this.store.delete(k) },
    });
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => this.call(url.replace(/^\/api\/account\/?/, ''), init?.body as string | undefined));
  }
  async do<T>(work: (page: Device['page'], saved: Device['saved']) => T | Promise<T>): Promise<T> {
    this.use();
    return work(this.page, this.saved);
  }
  /** Signs in with an emailed code on a freshly opened page. */
  async signIn(email: string) {
    now += 61_000;
    this.use();
    vi.resetModules();
    this.page = await import('../src/account/client');
    this.saved = await import('../src/data/customDecks');
    expect((await this.page.requestCode(email, 'human')).ok).toBe(true);
    expect((await this.page.verifyCode(lastCode)).ok).toBe(true);
  }
  save = (...decks: Deck[]) => this.do((_, saved) => saved.storeCustomDecks(decks));
  remove = (id: string) => this.do((_, saved) => saved.removeCustomDeck(id));
  sync = () => this.do(page => page.syncNow());
  signOut = (removeDecks: boolean) => this.do(page => page.signOut(removeDecks));
  get decks(): string[] {
    return (JSON.parse(this.store.get(DECKS) ?? '[]') as Deck[]).map(named).sort();
  }
  get view() {
    return this.page.accountView();
  }
}

const inAccount = () => (db.raw.prepare(`SELECT body FROM decks WHERE deleted_at IS NULL`).all() as { body: string }[]).map(r => named(JSON.parse(r.body) as Deck)).sort();

let laptop: Device;
let phone: Device;
beforeEach(async () => {
  db = fakeD1();
  now = Date.UTC(2027, 0, 5, 12);
  env = { ACCOUNTS_DB_STAGING: db, ACCOUNT_KEY: 'k', RESEND_API_KEY: 'm', ACCOUNT_EMAIL_FROM: 'x', TURNSTILE_SITE_KEY: 's', TURNSTILE_SECRET_KEY: 'r' };
  laptop = new Device('198.51.100.1');
  phone = new Device('198.51.100.2');
  await laptop.signIn('p@example.com');
  await laptop.save(deck('a'), deck('b'));
  await laptop.sync();
  await phone.signIn('p@example.com');
  expect(phone.decks).toEqual(['a:3', 'b:3']);
});
afterEach(() => vi.unstubAllGlobals());

it('brings back decks deleted here while signed out', async () => {
  expect(await laptop.signOut(false)).toBe('out');
  await laptop.remove('a');
  await laptop.remove('b');
  await laptop.signIn('p@example.com');
  await phone.sync();
  expect([laptop.decks, phone.decks, inAccount()]).toEqual(Array(3).fill(['a:3', 'b:3']));
  // Signed in, a deletion counts again
  await laptop.remove('a');
  await laptop.sync();
  await phone.sync();
  expect([phone.decks, inAccount()]).toEqual([['b:3'], ['b:3']]);
});

it('still deletes everywhere what was deleted before signing out', async () => {
  await laptop.remove('a');
  await laptop.signOut(false);
  await laptop.signIn('p@example.com');
  await phone.sync();
  expect([laptop.decks, phone.decks]).toEqual([['b:3'], ['b:3']]);
});

it('keeps the decks when the sign-in had ended elsewhere, and a later deletion is only for this device', async () => {
  await laptop.do(async page => expect(await page.signOutOthers()).toBe(true));
  await phone.sync();
  expect(phone.view.phase).toBe('out');
  await phone.remove('a');
  await phone.signIn('p@example.com');
  expect([phone.decks, inAccount()]).toEqual([['a:3', 'b:3'], ['a:3', 'b:3']]);
});

it('takes the synced decks away on request, and keeps one too big to sync', async () => {
  const long = 'N'.repeat(301);
  await laptop.save(deck('a', long, 1));
  await laptop.sync();
  expect(laptop.view.unsyncable).toBe(1);
  expect(await laptop.signOut(true)).toBe('kept');
  expect(laptop.decks).toEqual([`${long}:1`]);
  expect(await phone.signOut(true)).toBe('out');
  expect(phone.decks).toEqual([]);
});

it.each(['sync', 'sign-out'])('never takes the last copies when the account was erased before its %s', async action => {
  phone.before[action] = async () => {
    delete phone.before[action];
    await laptop.do(page => page.deleteAccount());
  };
  expect(await phone.signOut(true)).toBe('kept');
  expect([phone.view.phase, phone.view.id]).toEqual(['out', undefined]);
  expect([laptop.decks, phone.decks, inAccount()]).toEqual([['a:3', 'b:3'], ['a:3', 'b:3'], []]);
});

it('keeps the decks when they could not be synced before signing out, or belong to another account', async () => {
  phone.before.sync = () => Promise.reject(new Error('offline'));
  expect(await phone.signOut(true)).toBe('kept');
  phone.before = {};
  await phone.signIn('q@example.com');
  expect(phone.view.otherAccount).toBe(true);
  expect(await phone.signOut(true)).toBe('kept');
  expect(phone.decks).toEqual(['a:3', 'b:3']);
});

it('uploads what the account lost when it is put back to an earlier day', async () => {
  await laptop.save(deck('new'));
  await laptop.sync();
  await phone.sync();
  db.raw.exec(`DELETE FROM decks WHERE id = 'new'; UPDATE accounts SET version = 1`);
  await laptop.sync();
  await phone.sync();
  expect([laptop.decks, phone.decks, inAccount()]).toEqual(Array(3).fill(['a:3', 'b:3', 'new:3']));
});

it('still fetches past the day’s allowance, and says it is not in step', async () => {
  await laptop.save(deck('new'));
  await laptop.sync();
  db.raw.exec(`UPDATE counters SET n = ${DAILY_DECK_WRITES.account} WHERE key LIKE 'sync:%'`);
  await phone.save(deck('late'));
  await phone.sync();
  expect(phone.decks).toEqual(['a:3', 'b:3', 'late:3', 'new:3']);
  expect(phone.view.sync).toBe('failed');
  expect(await phone.signOut(true)).toBe('kept');
  expect(phone.decks).toContain('late:3');
});

it('sends an edit past any number of new decks there is no room for', async () => {
  laptop.store.set(DECKS, JSON.stringify([...Array.from({ length: 700 }, (_, i) => deck(`x${i}`)), deck('a'), deck('b')]));
  await laptop.sync();
  await laptop.save(deck('a', 'a', 1));
  expect(await laptop.sync()).toBe(true);
  expect(laptop.view.full).toBe(602);
  expect(inAccount()).toContain('a:1');
});

it('does not send the decks there is no room for again and again', async () => {
  await laptop.save(...Array.from({ length: 150 }, (_, i) => deck(`x${i}`)));
  await laptop.sync();
  const used = () => (db.raw.prepare(`SELECT n FROM counters WHERE key LIKE 'sync:%'`).get() as { n: number }).n;
  const before = used();
  expect(before).toBeLessThan(110);
  for (let i = 0; i < 20; i++) await laptop.sync();
  expect(used()).toBe(before);
  expect(laptop.view.full).toBe(52);
  // Room made here is used at once
  await laptop.remove('a');
  await laptop.sync();
  expect([laptop.view.full, inAccount().length]).toEqual([51, 100]);
});

it('syncs again after a late answer to an older sign-in marked this browser signed out', async () => {
  const state = () => JSON.parse(laptop.store.get('netrunner.deckSync.v1')!) as { signedOut?: true };
  laptop.store.set('netrunner.deckSync.v1', JSON.stringify({ ...state(), signedOut: true }));
  await laptop.save(deck('new'));
  expect(await laptop.sync()).toBe(true);
  expect(state().signedOut).toBeUndefined();
  expect(inAccount()).toContain('new:3');
});
