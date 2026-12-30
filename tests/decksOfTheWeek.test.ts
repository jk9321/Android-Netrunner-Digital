import { afterEach, describe, expect, it, vi } from 'vitest';
import { DECKLIST_API, DOTW_KEY, DOTW_PAGE, handleDecksOfTheWeek, parseDotwPage } from '../worker/decksOfTheWeek';
import type { ArtBucket } from '../worker/cardArt';
import { fetchDecksOfTheWeek } from '../src/data/decksOfTheWeek';
import { deckContentsKey } from '../src/data/deckImport';

const id = (n: number) => `${String(n).padStart(8, '0')}-9feb-4d5e-999d-ea123adb4235`;
/** Each deck is linked twice on the real page (phone and desktop). */
const page = (ids: string[]) => ids.map(i => `<a href="/en/decklist/${i}/a-name">A</a><a href="/en/decklist/${i}/a-name">A</a><a href="/en/profile/1/x">x</a>`).join('');
const DAY = 24 * 60 * 60 * 1000;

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
    if (url === DOTW_PAGE) return new Response(state.html ?? page(state.ids));
    const deck = url.replace(`${DECKLIST_API}/`, '');
    if (state.broken?.includes(deck)) return new Response('', { status: 500 });
    return Response.json({ data: [{ name: `Deck ${Number(deck.slice(0, 8))}`, user_name: 'tester', date_creation: '2026-12-24T21:33:03+00:00', cards: { '30030': 3 } }] });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

async function ask(bucket?: ArtBucket, method = 'GET') {
  const waiting: Promise<unknown>[] = [];
  const res = await handleDecksOfTheWeek(new Request('https://site.example/api/decks-of-the-week', { method }), { CARD_ART: bucket }, { waitUntil: p => void waiting.push(p) });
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

  it('asks NetrunnerDB once a day, and then only for decks new to the list', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const state = { ids: [id(2), id(1)] };
    const mock = stubNrdb(state);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { bucket } = memoryBucket();
    expect((await ask(bucket)).names).toEqual(['Deck 2', 'Deck 1']);
    expect(mock).toHaveBeenCalledTimes(3);
    await ask(bucket);
    expect(mock).toHaveBeenCalledTimes(3);

    state.ids = [id(3), id(2)];
    vi.setSystemTime(Date.now() + DAY + 1);
    // The visitor who finds it due gets the saved list at once
    expect(await ask(bucket)).toMatchObject({ names: ['Deck 2', 'Deck 1'], background: 1 });
    expect(mock).toHaveBeenCalledTimes(5);
    expect((await ask(bucket)).names).toEqual(['Deck 3', 'Deck 2']);
  });

  it('keeps the saved list when NetrunnerDB is down or its page changes, and waits before trying again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const failure of [{ down: true }, { html: '<p>redesigned</p>' }]) {
      const { bucket } = memoryBucket();
      stubNrdb({ ids: [id(1)] });
      await ask(bucket);
      vi.setSystemTime(Date.now() + DAY + 1);
      const mock = stubNrdb({ ids: [], ...failure });
      await ask(bucket);
      expect((await ask(bucket)).names).toEqual(['Deck 1']);
      expect(mock).toHaveBeenCalledTimes(1);
    }
  });

  it('leaves out a deck that could not be fetched and tries it again soon', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const state = { ids: [id(2), id(1)], broken: [id(2)] };
    stubNrdb(state);
    const { bucket, store } = memoryBucket();
    expect((await ask(bucket)).names).toEqual(['Deck 1']);
    expect(JSON.parse(store.get(DOTW_KEY)!).nextCheck - Date.now()).toBeLessThan(DAY / 24);
    state.broken = [];
    vi.setSystemTime(Date.now() + DAY / 24);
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
  it('matches each deck to our cards, reprints included, and asks for each unknown card once', async () => {
    const asked: string[] = [];
    const fetchFn = (async (url: string) => {
      if (url === '/api/decks-of-the-week') {
        const deck = (n: number, cards: Record<string, number>) => ({ id: id(n), name: `Deck ${n}`, author: 'tester', date: '2026-12-24', cards });
        // 01050 is the original Sure Gamble, a card we have under another code
        return Response.json({ decks: [deck(1, { '30010': 1, '01050': 3 }), deck(2, { '30010': 1, '01050': 2, '99999': 1 }), deck(3, { '99998': 1, '01050': 1 })] });
      }
      const path = url.split('/public/')[1];
      asked.push(path);
      if (path === 'card/01050') return Response.json({ data: [{ title: 'Sure Gamble', pack_code: 'core' }] });
      if (path === 'card/99999') return Response.json({ data: [{ title: 'Unknown Future Card', pack_code: 'xx' }] });
      if (path === 'card/99998') return Response.json({ data: [{ title: 'Someone: Future Runner', type_code: 'identity', pack_code: 'xx' }] });
      return Response.json({ data: [{ code: 'xx', name: 'Future Set' }] });
    }) as unknown as typeof fetch;
    const [a, b, c] = await fetchDecksOfTheWeek(fetchFn);
    expect(a.result).toMatchObject({ playable: true, deck: { name: 'Deck 1', side: 'runner', credit: 'tester', cards: { 'Sure Gamble': 3 } } });
    expect(b.result.missing).toEqual([{ title: 'Unknown Future Card', count: 1, set: 'Future Set' }]);
    // An identity we lack is named as such, not swapped silently
    expect(c.identity).toBe('Someone: Future Runner');
    expect(c.result.missing).toEqual([{ title: 'Someone: Future Runner', count: 1, set: 'Future Set' }]);
    expect(a.url).toBe(`https://netrunnerdb.com/en/decklist/${id(1)}`);
    expect(asked.sort()).toEqual(['card/01050', 'card/99998', 'card/99999', 'packs']);
    expect(deckContentsKey(a.result.deck!)).not.toBe(deckContentsKey(b.result.deck!));
  });
});
