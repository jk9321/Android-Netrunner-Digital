import { afterEach, describe, expect, it, vi } from 'vitest';
import { DECKLIST_API, dotwKey, handleDecksOfTheWeek, nextTuesday, parseDotwPage } from '../worker/decksOfTheWeek';
import type { ArtBucket } from '../worker/cardArt';
import { fetchWeekPage } from '../src/data/decksOfTheWeek';
import { DOTW_PAGES, DOTW_URL } from '../src/data/decksOfTheWeekProtocol';
import { resetNrdbCards } from '../src/data/nrdbCards';

const id = (n: number) => `${String(n).padStart(8, '0')}-9feb-4d5e-999d-ea123adb4235`;
/** Each deck is linked twice on the real page (phone and desktop). */
const page = (ids: string[]) => ids.map(i => `<a href="/en/decklist/${i}/a-name">A</a><a href="/en/decklist/${i}/a-name">A</a><a href="/en/profile/1/x">x</a>`).join('');
const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;

function memoryBucket() {
  const store = new Map<string, string>();
  const bucket: ArtBucket = {
    get: async key => (store.has(key) ? { body: new Response(store.get(key)).body } : null),
    put: async (key, value) => void store.set(key, new TextDecoder().decode(value)),
  };
  return { bucket, store };
}

/** A NetrunnerDB whose page lists `state.ids`; `state.down` fails every request, `state.broken` single decks. */
function stubNrdb(state: { ids: string[]; html?: string; down?: boolean; broken?: string[] }) {
  const mock = vi.fn(async (url: string) => {
    if (state.down) return new Response('', { status: 503 });
    if (url.startsWith(DOTW_URL)) return new Response(state.html ?? page(state.ids));
    const deck = url.replace(`${DECKLIST_API}/`, '');
    if (state.broken?.includes(deck)) return new Response('', { status: 500 });
    return Response.json({ data: [{ name: `Deck ${Number(deck.slice(0, 8))}`, user_name: 'tester', date_creation: '2026-12-24T21:33:03+00:00', cards: { '30030': 3 } }] });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

async function ask(bucket?: ArtBucket, method = 'GET', query = '') {
  const waiting: Promise<unknown>[] = [];
  const res = await handleDecksOfTheWeek(new Request(`https://site.example/api/decks-of-the-week${query}`, { method }), { CARD_ART: bucket }, { waitUntil: p => void waiting.push(p) });
  const names = res.ok ? ((await res.json()) as { decks: { name: string }[] }).decks.map(d => d.name) : null;
  await Promise.all(waiting);
  return { status: res.status, names, background: waiting.length };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('decks of the week route', () => {
  it('reads each decklist once, in page order', () => {
    expect(parseDotwPage(page([id(2), id(1)]))).toEqual([id(2), id(1)]);
  });

  it('checks on Tuesdays', () => {
    const at = (iso: string) => new Date(nextTuesday(Date.parse(iso))).toISOString();
    expect(at('2026-12-30T14:00:00Z')).toBe('2027-01-05T12:00:00.000Z'); // a Wednesday
    expect(at('2027-01-05T11:59:00Z')).toBe('2027-01-05T12:00:00.000Z');
    expect(at('2027-01-05T12:00:00Z')).toBe('2027-01-12T12:00:00.000Z');
  });

  it('reads the first page again on Tuesday, then daily until a new deck is there, and keeps the decks that dropped off', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-30T14:00:00Z') });
    const state = { ids: [id(2), id(1)] };
    const mock = stubNrdb(state);
    const { bucket } = memoryBucket();
    expect((await ask(bucket)).names).toEqual(['Deck 2', 'Deck 1']);
    vi.setSystemTime(Date.parse('2027-01-05T11:00:00Z'));
    await ask(bucket);
    expect(mock).toHaveBeenCalledTimes(3);

    // Tuesday, no new pick yet: one look at the page, and another a day later
    vi.setSystemTime(Date.parse('2027-01-05T13:00:00Z'));
    await ask(bucket);
    await ask(bucket);
    expect(mock).toHaveBeenCalledTimes(4);
    state.ids = [id(3), id(2)];
    vi.setSystemTime(Date.parse('2027-01-06T13:00:01Z'));
    // The visitor who finds it due gets the saved list at once
    expect(await ask(bucket)).toMatchObject({ names: ['Deck 2', 'Deck 1'], background: 1 });
    expect((await ask(bucket)).names).toEqual(['Deck 3', 'Deck 2', 'Deck 1']);
    expect(mock).toHaveBeenCalledTimes(6);
    vi.setSystemTime(Date.parse('2027-01-12T11:00:00Z'));
    await ask(bucket);
    expect(mock).toHaveBeenCalledTimes(6);
  });

  it('keeps the saved list when NetrunnerDB is down or its page changes, and waits before trying again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const failure of [{ down: true }, { html: '<p>redesigned</p>' }]) {
      const { bucket } = memoryBucket();
      stubNrdb({ ids: [id(1)] });
      await ask(bucket);
      vi.setSystemTime(Date.now() + WEEK);
      const mock = stubNrdb({ ids: [], ...failure });
      await ask(bucket);
      expect((await ask(bucket)).names).toEqual(['Deck 1']);
      expect(mock).toHaveBeenCalledTimes(1);
    }
  });

  it('reads an older page once, keeps each page on its own and serves no page past the last', async () => {
    const mock = stubNrdb({ ids: [id(1)] });
    const { bucket, store } = memoryBucket();
    expect((await ask(bucket, 'GET', '?page=2')).names).toEqual(['Deck 1']);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 4 * WEEK });
    await ask(bucket, 'GET', '?page=2');
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock).toHaveBeenCalledWith(`${DOTW_URL}/2`, expect.anything());
    expect([...store.keys()]).toEqual([dotwKey(2)]);
    for (const page of ['0', '1.5', 'x', String(DOTW_PAGES + 1)]) expect((await ask(bucket, 'GET', `?page=${page}`)).status).toBe(404);
  });

  it('leaves out a deck that could not be fetched and tries it again soon', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const state = { ids: [id(2), id(1)], broken: [id(2)] };
    stubNrdb(state);
    const { bucket, store } = memoryBucket();
    expect((await ask(bucket)).names).toEqual(['Deck 1']);
    expect(JSON.parse(store.get(dotwKey(1))!).nextCheck - Date.now()).toBeLessThan(HOUR);
    state.broken = [];
    vi.setSystemTime(Date.now() + HOUR);
    await ask(bucket);
    expect((await ask(bucket)).names).toEqual(['Deck 2', 'Deck 1']);
  });

  it('answers 503 with nothing saved and NetrunnerDB down, without asking on every visit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const mock = stubNrdb({ ids: [], down: true });
    const { bucket } = memoryBucket();
    expect((await ask(bucket)).status).toBe(503);
    expect((await ask(bucket)).status).toBe(503);
    expect(mock).toHaveBeenCalledTimes(1);
    expect((await ask(undefined)).status).toBe(503);
    expect((await ask(bucket, 'POST')).status).toBe(405);
  });
});

describe('decks of the week in the import window', () => {
  const site = (nrdbUp: boolean) => {
    const asked: string[] = [];
    const deck = (n: number, cards: Record<string, number>) => ({ id: id(n), name: `Deck ${n}`, author: 'tester', date: '2026-12-24', cards });
    const fetchFn = (async (url: string) => {
      asked.push(url.replace(/.*\/public\//, ''));
      if (url === '/api/decks-of-the-week?page=1') {
        // 01050 is the original Sure Gamble, a card we have under another code
        return Response.json({ decks: [deck(1, { '30010': 1, '01050': 3 }), deck(2, { '30010': 1, '99999': 1 }), deck(3, { '99998': 1, '30030': 1 }), deck(4, { '30010': 1, '30030': 3 })] });
      }
      if (!nrdbUp) return new Response('', { status: 403 });
      if (url.endsWith('/packs')) return Response.json({ data: [{ code: 'xx', name: 'Future Set' }] });
      const card = (code: string, title: string, type_code = 'event') => ({ code, title, type_code, pack_code: 'xx' });
      return Response.json({
        data: [
          card('30010', 'The Catalyst: Convention Breaker', 'identity'),
          card('30030', 'Sure Gamble'),
          card('01050', 'Sure Gamble'),
          card('99999', 'Unknown Future Card'),
          card('99998', 'Someone: Future Runner', 'identity'),
        ],
      });
    }) as unknown as typeof fetch;
    return { fetchFn, asked };
  };

  it('lists only decks we have every card for, reprints and identity included', async () => {
    resetNrdbCards();
    const { fetchFn, asked } = site(true);
    const decks = await fetchWeekPage(1, fetchFn);
    expect(decks.map(d => d.name)).toEqual(['Deck 1', 'Deck 4']);
    expect(decks[0]).toMatchObject({ url: `https://netrunnerdb.com/en/decklist/${id(1)}`, deck: { side: 'runner', credit: 'tester', cards: { 'Sure Gamble': 3 } } });
    await fetchWeekPage(1, fetchFn);
    expect(asked.filter(a => a === 'cards')).toHaveLength(1);
  });

  it('still lists the decks it can be sure of when NetrunnerDB is down', async () => {
    resetNrdbCards();
    expect((await fetchWeekPage(1, site(false).fetchFn)).map(d => d.name)).toEqual(['Deck 4']);
  });
});
