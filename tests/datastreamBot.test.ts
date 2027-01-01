/** The Datastream bot against a service played by hand: invites, moves, refusals, a move taken back, and its sign-in. */
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { Api, ApiError, SignedOut } from '../src/datastream/bot/api';
import { Bot, DEFAULT_CONFIG, ourDeck } from '../src/datastream/bot/bot';
import { Store } from '../src/datastream/bot/store';
import { dsDeck, ourCard } from '../src/datastream/cards';
import type { DsDeck, DsPage } from '../src/datastream/page';
import { standIn } from '../src/datastream/standIn';
import { Mirror } from './datastream/mirror';

const corp = ourDeck('std-no-docs-allowed');
const runner = ourDeck('std-esa-strike-back');
let dir: string;
let store: Store;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bot-'));
  store = new Store(dir);
});
afterEach(() => {
  rmSync(dir, { recursive: true });
  vi.unstubAllGlobals();
});

/** The Corp's first question of a game, as the site would show it. */
function firstPage(): DsPage {
  const mirror = new Mirror('corp');
  mirror.see(createInitialGameState(deckGameSetup(4, corp, runner)));
  return mirror.page()!;
}

const listOf = (d: DsDeck) => ({ identity: { card_id: d.identity }, groups: [{ cards: d.cards }] });

/** A service with these invites and one game; `moved` answers a move. */
function service(invites: object[], page: DsPage, moved: (body: { option: string }) => object, links: object[] = []) {
  const calls: { path: string; body?: object }[] = [];
  const whole = (p: DsPage, status = 'playing') => ({ game: { id: 'g', status }, view: p.view, log: p.log });
  const answer = (path: string, body?: object): object => {
    calls.push({ path, body });
    if (path.startsWith('/me/changes')) return { cursor: 'c', items: [] };
    if (path === '/me/invites') return { items: invites.splice(0) };
    if (path === '/me') return { default_format: 'standard' };
    if (path === '/me/links') return { items: links };
    if (path.endsWith('/deck')) return { ...listOf(dsDeck(corp)), opponent: { list: null } };
    if (path.endsWith('/moves')) return moved(body as { option: string });
    return whole(page);
  };
  const api = { get: async (p: string) => answer(p), post: async (p: string, b?: object) => answer(p, b), put: async (p: string, b: object) => answer(p, b) } as unknown as Api;
  return { api, calls, whole, bot: new Bot(api, store, DEFAULT_CONFIG, () => {}, async () => {}) };
}
const invite = (more: object) => ({ game_id: 'g', your_side: 'corp', tempo: 'fast', format: 'standard', ...more });

it("changes the format of its link only where that offers one it can't play", async () => {
  const link = (id: string, formats: string[] | 'any' | undefined, format: string) => ({ id, format, ...(formats && { formats }) });
  const links = [link('chosen', ['core', 'standard'], 'core'), link('casual', ['casual', 'standard'], 'casual'), link('any', 'any', 'standard'), link('older', undefined, 'casual')];
  const { bot, calls } = service([], firstPage(), () => ({}), links);
  await bot.round();
  expect(calls.filter(c => c.path.startsWith('/me/links/')).map(c => [c.path, c.body])).toEqual(['casual', 'any', 'older'].map(id => [`/me/links/${id}`, { format: 'standard' }]));
});

describe('invites', () => {
  it('declines bots, time travel, games played on and formats whose cards we lack', async () => {
    const page = firstPage();
    const { bot, calls } = service([invite({ from_bot: true }), invite({ time_travel: {} }), invite({ resumed_from: {} }), invite({ format: 'casual' })], page, () => ({}));
    await bot.round();
    expect(calls.filter(c => c.path === '/games/g/decline')).toHaveLength(4);
    expect(calls.some(c => c.path.endsWith('/accept'))).toBe(false);
  });

  it("accepts with one of our decks by the site's ids, plays, and reports the end without keeping who it was", async () => {
    const page = firstPage();
    const over = { ...page, view: { ...page.view, prompt: null, winner: 'corp' as const } };
    const s = service([invite({ from_handle: 'someone' })], page, () => ({ ...s.whole(over, 'over') }));
    await s.bot.round();
    const accepted = s.calls.find(c => c.path.endsWith('/accept'))!.body as { deck: { identity: string; cards: Record<string, number> }; accept_tempo: string };
    expect(accepted.accept_tempo).toBe('fast');
    expect(DEFAULT_CONFIG.decks.standard.corp.map(id => ourDeck(id).identity)).toContain(ourCard({ card_id: accepted.deck.identity })?.title);
    expect(accepted.deck.cards.spin_doctor ?? accepted.deck.cards.hedge_fund).toBeGreaterThan(0);
    expect(s.calls.find(c => c.path.endsWith('/moves'))!.body).toMatchObject({ prompt_id: page.view.prompt!.id, since: 0 });
    expect(s.calls.at(-1)!.path).toBe('/games/g/end_seen');
    expect(store.games()).toEqual([]);
  });
});

describe('a game', () => {
  it('sends another option when the site refuses ours, and gives up for now when it refuses all', async () => {
    const page = firstPage();
    const { bot, calls } = service([invite({})], page, () => {
      throw new ApiError(400, 'rejected', 'no');
    });
    await bot.round();
    const sent = calls.filter(c => c.path.endsWith('/moves')).map(c => (c.body as { option: string }).option);
    expect(new Set(sent.slice(0, 2)).size).toBe(2);
    expect(sent).toHaveLength(8);
  });

  it('answers without the AI once the program has died twice on the same question', async () => {
    const page = firstPage();
    const s = service([], page, () => s.whole({ ...page, view: { ...page.view, prompt: null } }));
    const own = dsDeck(corp);
    store.saveGame('g', { own, opponent: null, guess: null, memory: null, moves: 0, fallbacks: [], thinking: { prompt: page.view.prompt!.id, tries: 2 } });
    await s.bot.round();
    expect(store.game('g')!.fallbacks).toEqual([expect.stringContaining('stopped twice')]);
    expect(store.game('g')!.moves).toBe(1);
  });

  it('forgets what it remembers when moves were taken back', async () => {
    const page = firstPage();
    const s = service([], page, () => s.whole({ ...page, view: { ...page.view, prompt: null } }));
    const memory = { carried: { shadow: null, ids: { ghost: 'inst-1' }, since: {}, seq: 10_000, bare: {} }, asked: null, picks: ['inst-3'] };
    store.saveGame('g', { own: dsDeck(corp), opponent: dsDeck(runner), guess: null, memory: memory as never, moves: 9, fallbacks: [], thinking: null });
    await s.bot.round();
    expect(store.game('g')!.fallbacks).toEqual([]);
    expect(store.game('g')!.memory!.carried.seq).toBeLessThan(10_000);
  });
});

describe('a hidden decklist', () => {
  it('is guessed at the size of theirs, with the cards shown in it from then on', () => {
    const { view } = firstPage();
    const first = standIn(view, null);
    expect(first.deck.cards).toHaveLength(view.runner.grip_count + view.runner.stack_count);
    expect(ourCard({ card_id: first.deck.identity })?.title).toBe(runner.identity);
    const heap = ['boomerang', 'boomerang'].map((card_id, i) => ({ oid: `h${i}`, faceup: true, card_id }));
    const next = standIn({ ...view, runner: { ...view.runner, heap } }, first);
    expect(next.deck.cards.filter(c => c.card_id === 'boomerang').length).toBeGreaterThanOrEqual(2);
    expect(standIn(view, next).deck).toEqual(next.deck);
  });

  it('leans on the lists that hold the cards shown, and a facedown card keeps its type', () => {
    const { view } = firstPage();
    const first = standIn(view, null);
    const list = dsDeck(ourDeck('std-i-love-hate'));
    const held = new Set(list.cards.map(c => c.card_id));
    const right = (d: DsDeck) => d.cards.filter(c => held.has(c.card_id)).length;
    const shown = list.cards.slice(0, 8);
    const heap = shown.map(({ card_id }, i) => ({ oid: `h${i}`, faceup: true, card_id }));
    const next = standIn({ ...view, runner: { ...view.runner, heap } }, first);
    expect(right(next.deck)).toBeGreaterThan(right(first.deck) + shown.length);
    const types = (d: DsDeck) => d.cards.map(c => ourCard(c)?.type_code);
    const moved = types(next.deck).filter((t, i) => t !== types(first.deck)[i] && !next.seen.includes(i));
    expect(moved).toEqual([]);
  });
});

describe('the sign-in', () => {
  const json = (status: number, body: object, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const api = () => new Api({ base: 'http://site', gapMs: 0, wait: async () => {} }, store);

  it('renews itself, keeps the new refresh token, and is for its own user only', async () => {
    store.saveCredentials({ kind: 'app', clientId: 'app_x', access: 'dso_1', refresh: 'dsr_1', expiresAt: 0 });
    const used: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/oauth/token')) {
        used.push((init.body as URLSearchParams).get('refresh_token')!);
        return json(200, { access_token: 'dso_2', refresh_token: 'dsr_2', expires_in: 3600 });
      }
      used.push((init.headers as Record<string, string>).Authorization);
      return json(200, { ok: true, data: {} });
    });
    await api().get('/me');
    await api().get('/me');
    expect(used).toEqual(['dsr_1', 'Bearer dso_2', 'Bearer dso_2']);
    expect(store.credentials()).toMatchObject({ refresh: 'dsr_2' });
    expect(statSync(join(dir, 'sign-in.json')).mode & 0o077).toBe(0);
  });

  it('says so when it is over, and waits when told to slow down', async () => {
    store.saveCredentials({ kind: 'token', token: 'dst_1' });
    const answers = [json(429, { message: 'slow' }, { 'Retry-After': '1' }), json(200, { ok: true, data: 7 }), json(401, {})];
    vi.stubGlobal('fetch', async () => answers.shift());
    expect(await api().get('/me')).toBe(7);
    await expect(api().get('/me')).rejects.toThrow(SignedOut);
  });
});
