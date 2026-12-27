/**
 * The start screen (multiplayer phase 2, chunk 2c): how to play first, then
 * only the settings and decks that choice needs; online decks not legal in
 * the game's format are greyed out with the reasons (the server's own test,
 * checkDeck: rules 1.4.1a for Casual); and the lobby calls against a stubbed
 * fetch, with each error the server can give.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeckPicker } from '../src/ui/components/DeckPicker';
import type { SideFilter } from '../src/ui/deckPickerUtils';
import { DeckListColumn } from '../src/ui/components/DeckListColumn';
import type { OnlineRole, PlayMode } from '../src/ui/components/DeckPicker';
import { FACTIONS, filterDecks, inFormat, matchesDeckQuery, needsFilters, randomChoices, summarize } from '../src/ui/deckPickerUtils';
import { STARTER_DECKS, DeckList, betaDefaultDecks, randomDeckPool } from '../src/data/decks';
import { NRDB_TEST_DECKS } from '../src/data/testDecks/nrdb';
import { LOBBY_ERROR_TEXT, codeFromPath, createGame, inviteLink, joinGame, lookupGame, onlineDeckProblems, roomPresence, submission } from '../src/net/lobby';
import { PROTOCOL_VERSION } from '../src/net/protocol';
import type { LobbyInfo } from '../src/net/protocol';
import type { FormatId, SideCode } from '../src/core';

const corpStarter = STARTER_DECKS.find(d => d.side === 'corp')!;
const runnerStarter = STARTER_DECKS.find(d => d.side === 'runner')!;
/** The Corp starter with one Hedge Fund less: a fine deck, but not a starter as it comes (rules 1.4.1a). */
const tweaked: DeckList = { ...corpStarter, id: 'custom-tweaked', name: 'Tweaked starter', source: 'custom', cards: { ...corpStarter.cards, 'Hedge Fund': 2 } };

function stubStorage(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries));
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    },
    location: { origin: 'https://example.test', pathname: '/' },
  });
}

beforeEach(() => stubStorage({ 'netrunner.customDecks.v1': JSON.stringify([tweaked]) }));
afterEach(() => vi.unstubAllGlobals());

const lobby = (over: Partial<LobbyInfo> = {}): LobbyInfo => ({
  code: 'K7QM2X',
  format: 'casual',
  hostSide: 'corp',
  hostIdentity: '30035',
  open: true,
  over: false,
  build: 'test',
  protocol: PROTOCOL_VERSION,
  ...over,
});

function render(mode: PlayMode, opts: { role?: OnlineRole; lobby?: LobbyInfo; host?: { side: SideCode; format: FormatId }; joinCode?: string } = {}) {
  return renderToStaticMarkup(
    <DeckPicker
      initialCorpDeckId={corpStarter.id}
      initialRunnerDeckId={runnerStarter.id}
      onStart={() => {}}
      onOnline={() => {}}
      initialMode={mode}
      initialRole={opts.role}
      initialLobby={opts.lobby}
      initialHost={opts.host}
      joinCode={opts.joinCode ?? null}
    />,
  );
}

/** The chosen decks' headings, in order. */
const columns = (html: string) => [...html.matchAll(/<h2 [^>]*>([^<]*)<\/h2>/g)].map(m => m[1]);
const has = (html: string, testId: string) => html.includes(`data-testid="${testId}"`);

/** The deck entry's opening tag. */
function deckTag(html: string, id: string): string {
  const at = html.indexOf(`data-testid="deck-${id}"`);
  expect(at).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf('<button', at), html.indexOf('>', at) + 1);
}

describe('Start screen: each way of playing shows what it needs', () => {
  it('Play the computer: side (no difficulty choice, Hard is switched off), your deck first, the other labelled as the computer\'s', () => {
    stubStorage({ 'netrunner.opponent': 'ai-corp' });
    const html = render('computer');
    expect(has(html, 'opponent-ai-corp') && has(html, 'opponent-ai-runner')).toBe(true);
    expect(has(html, 'difficulty-normal') || has(html, 'difficulty-hard')).toBe(false);
    expect(columns(html)).toEqual(['Computer plays Corp', 'You play Runner']);
    expect(has(html, 'start-game')).toBe(true);
    stubStorage({ 'netrunner.opponent': 'ai-runner' });
    expect(columns(render('computer'))).toEqual(['You play Corp', 'Computer plays Runner']); // Corp left either way
  });

  it('Pass and play: no settings, both decks as before', () => {
    const html = render('hotseat');
    expect(has(html, 'difficulty-normal') || has(html, 'opponent-ai-corp')).toBe(false);
    expect(columns(html)).toEqual(['Corp', 'Runner']);
    expect(has(html, 'start-game')).toBe(true);
  });

  it('Host a game: side, format, your own deck only, Create game', () => {
    const html = render('online', { role: 'host', host: { side: 'runner', format: 'startup' } });
    for (const id of ['online-host', 'online-join', 'host-side-corp', 'host-side-runner', 'host-format-startup', 'host-format-standard', 'host-format-casual', 'create-game']) {
      expect(has(html, id), id).toBe(true);
    }
    expect(columns(html)).toEqual(['You play Runner']);
    expect(has(html, 'start-game')).toBe(false);
  });

  it('Join with a code: the code field; no decks until the game is found', () => {
    const html = render('online', { role: 'join' });
    expect(has(html, 'join-code') && has(html, 'find-game')).toBe(true);
    expect(columns(html)).toEqual([]);
    expect(has(html, 'join-game')).toBe(false);
  });

  it("Join, game found: the host's side, identity and format, your side, then your decks for that side", () => {
    const html = render('online', { role: 'join', lobby: lobby({ hostSide: 'corp', hostIdentity: submission(corpStarter).identity, format: 'casual' }) });
    expect(html).toContain('data-testid="lobby-identity">The Syndicate: Profit over Principle<');
    expect(html).toContain('data-testid="lobby-format">Casual<');
    expect(html).toContain('data-testid="lobby-your-side">Runner<');
    expect(columns(html)).toEqual(['You play Runner']);
    expect(has(html, 'join-game')).toBe(true);
  });

  it('an invite link opens Join with the code filled in', () => {
    const html = render('online', { joinCode: 'K7QM2X' });
    expect(html).toMatch(/data-testid="join-code"|id="join-code"/);
    expect(html).toContain('value="K7QM-2X"');
  });
});

describe('Start screen: the opening screen', () => {
  it('shows only the ways to play, and no decks until one is picked', () => {
    const html = renderToStaticMarkup(<DeckPicker opening initialCorpDeckId={corpStarter.id} initialRunnerDeckId={runnerStarter.id} onStart={() => {}} />);
    for (const id of ['opening-choices', 'mode-computer', 'mode-hotseat', 'mode-online', 'report-bug', 'picker-import-deck', 'picker-mute-toggle']) expect(has(html, id), id).toBe(true);
    for (const id of ['deck-slots', 'deck-columns', 'start-game', 'start-game-phone']) expect(has(html, id), id).toBe(false);
    expect(has(render('computer'), 'opening-choices')).toBe(false);
  });
});

describe('Start screen: online decks not legal in the format are greyed out', () => {
  it('Casual: a starter identity only with its starter deck as it comes (rules 1.4.1a); a tweaked starter is disabled with the reason', () => {
    const html = render('online', { role: 'host', host: { side: 'corp', format: 'casual' } });
    expect(deckTag(html, corpStarter.id)).not.toContain('aria-disabled');
    const tag = deckTag(html, tweaked.id);
    expect(tag).toContain('aria-disabled="true"');
    expect(tag).toContain('only be played with its System Gateway starter deck');
    expect(has(html, `online-illegal-${tweaked.id}`)).toBe(true);
    expect(has(html, `online-legal-${corpStarter.id}`)).toBe(true);
  });

  it('the legality follows the format: the same tweaked deck in Startup and Standard is judged by validateDeck', () => {
    for (const format of ['startup', 'standard'] as FormatId[]) {
      const html = render('online', { role: 'host', host: { side: 'corp', format } });
      const problems = onlineDeckProblems(tweaked, format, 'corp');
      expect(deckTag(html, tweaked.id).includes('aria-disabled'), format).toBe(problems.length > 0);
    }
  });

  it('the selected deck not legal: Create game is disabled and says why', () => {
    stubStorage({ 'netrunner.customDecks.v1': JSON.stringify([tweaked]) });
    const html = renderToStaticMarkup(
      <DeckPicker initialCorpDeckId={tweaked.id} initialRunnerDeckId={runnerStarter.id} onStart={() => {}} initialMode="online" initialRole="host" initialHost={{ side: 'corp', format: 'casual' }} />,
    );
    expect(has(html, 'host-deck-illegal')).toBe(true);
    expect(html).toMatch(/disabled=""[^>]*data-testid="create-game"/);
  });

  it('the side matters too: a Corp deck is not a Runner deck', () => {
    expect(onlineDeckProblems(corpStarter, 'casual', 'runner')).toEqual(['That deck is not a Runner deck.']);
    expect(onlineDeckProblems(runnerStarter, 'casual', 'runner')).toEqual([]);
  });
});

describe('Lobby calls against a stubbed fetch', () => {
  type Call = { url: string; init?: RequestInit };
  const stub = (status: number, body: unknown, calls: Call[] = []) => async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };

  it('Create game posts side, deck, format and player id, and returns the session', async () => {
    const calls: Call[] = [];
    const res = await createGame({ side: 'corp', deck: corpStarter, format: 'casual', playerId: 'abcdefghijklmnopqrstuv' }, stub(201, { code: 'K7QM2X', seat: 'corp', token: 'secret-token-123' }, calls));
    expect(res).toEqual({ ok: true, session: { code: 'K7QM2X', seat: 'corp', token: 'secret-token-123' } });
    expect(calls[0].url).toBe('/api/games');
    const body = JSON.parse(calls[0].init!.body as string);
    expect(body).toMatchObject({ side: 'corp', format: 'casual', visibility: 'invite', playerId: 'abcdefghijklmnopqrstuv', deck: submission(corpStarter) });
  });

  it('Find game: the lobby; 404, 429, a full or finished game, and another protocol', async () => {
    expect(await lookupGame('K7QM2X', stub(200, lobby()))).toEqual({ ok: true, lobby: lobby() });
    expect(await lookupGame('K7QM2X', stub(404, { error: 'not_found' }))).toMatchObject({ ok: false, message: 'No game with that code' });
    expect(await lookupGame('K7QM2X', stub(429, { error: 'rate_limited' }))).toMatchObject({ ok: false, message: 'Too many tries, wait a minute' });
    expect(await lookupGame('K7QM2X', stub(200, lobby({ open: false })))).toMatchObject({ ok: false, message: 'That game already has two players' });
    expect(await lookupGame('K7QM2X', stub(200, lobby({ open: false, over: true })))).toMatchObject({ ok: false, message: LOBBY_ERROR_TEXT.over });
    expect(await lookupGame('K7QM2X', stub(200, lobby({ protocol: PROTOCOL_VERSION + 1 })))).toMatchObject({ ok: false, refresh: true, message: 'A new version is available' });
  });

  it("Join game: the session; 404, 409, 422 with the server's reasons, 429, no network", async () => {
    const calls: Call[] = [];
    expect(await joinGame('K7QM2X', { deck: runnerStarter, playerId: 'abcdefghijklmnopqrstuv' }, stub(200, { seat: 'runner', token: 'tok-runner-1234' }, calls))).toEqual({
      ok: true,
      session: { code: 'K7QM2X', seat: 'runner', token: 'tok-runner-1234' },
    });
    expect(calls[0].url).toBe('/api/games/K7QM2X/join');
    expect(await joinGame('K7QM2X', { deck: runnerStarter, playerId: 'x'.repeat(22) }, stub(404, { error: 'not_found' }))).toMatchObject({ message: 'No game with that code' });
    expect(await joinGame('K7QM2X', { deck: runnerStarter, playerId: 'x'.repeat(22) }, stub(409, { error: 'full' }))).toMatchObject({ message: 'That game already has two players' });
    expect(await joinGame('K7QM2X', { deck: runnerStarter, playerId: 'x'.repeat(22) }, stub(422, { error: 'illegal_deck', reasons: ['Too few cards.'] }))).toMatchObject({
      ok: false,
      reasons: ['Too few cards.'],
    });
    expect(await joinGame('K7QM2X', { deck: runnerStarter, playerId: 'x'.repeat(22) }, stub(429, { error: 'rate_limited' }))).toMatchObject({ message: 'Too many tries, wait a minute' });
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await joinGame('K7QM2X', { deck: runnerStarter, playerId: 'x'.repeat(22) }, offline)).toMatchObject({ message: LOBBY_ERROR_TEXT.network });
  });

  it('a room is gone only on a 404', async () => {
    expect(await roomPresence('K7QM2X', stub(404, { error: 'not_found' }))).toBe('gone');
    expect(await roomPresence('K7QM2X', stub(200, lobby()))).toBe('there');
    expect(await roomPresence('K7QM2X', stub(500, {}))).toBe('unknown');
    expect(await roomPresence('K7QM2X', stub(429, { error: 'rate_limited' }))).toBe('unknown');
    expect(await roomPresence('K7QM2X', () => Promise.reject(new Error('offline')))).toBe('unknown');
  });

  it('invite links carry only the code', () => {
    expect(inviteLink('K7QM2X', 'https://stackheap.run')).toBe('https://stackheap.run/play/K7QM-2X');
    expect(codeFromPath('/play/K7QM-2X')).toBe('K7QM2X');
    expect(codeFromPath('/play/k7qm2x/')).toBe('K7QM2X');
    expect(codeFromPath('/play/K7QM-20')).toBeNull();
    expect(codeFromPath('/')).toBeNull();
  });
});

describe('Deck picker search', () => {
  const sampleDeck = { name: 'Quick and Dirty', identity: 'Esâ Afontov: Eco-Insurrectionist' };

  it('matches empty or whitespace queries against any deck', () => {
    expect(matchesDeckQuery(sampleDeck, '')).toBe(true);
    expect(matchesDeckQuery(sampleDeck, '   ')).toBe(true);
  });

  it('matches case-insensitively on both deck title and deck identity', () => {
    expect(matchesDeckQuery(sampleDeck, 'quick')).toBe(true);
    expect(matchesDeckQuery(sampleDeck, 'DIRTY')).toBe(true);
    expect(matchesDeckQuery(sampleDeck, 'afontov')).toBe(true);
    expect(matchesDeckQuery(sampleDeck, '  Eco-Insurrectionist  ')).toBe(true);
    expect(matchesDeckQuery(sampleDeck, 'Catalyst')).toBe(false);
  });

  it('matches display format names when provided', () => {
    expect(matchesDeckQuery(sampleDeck, 'startup', ['startup', 'standard'])).toBe(true);
    expect(matchesDeckQuery(sampleDeck, 'standard', ['startup', 'standard'])).toBe(true);
    expect(matchesDeckQuery(sampleDeck, 'casual', ['startup'])).toBe(false);
    expect(matchesDeckQuery(sampleDeck, 'casual', ['casual'])).toBe(true);
  });
});

describe('Deck picker format filter', () => {
  const beta = betaDefaultDecks().map(summarize);
  const find = (id: string) => beta.find(s => s.deck.id === id)!;

  it('files a deck under the format it was built for, so Startup decks do not fill the Standard list', () => {
    const both = beta.find(s => s.deck.id.startsWith('su-') && s.displayFormats.includes('standard'))!;
    expect(inFormat(both, 'startup')).toBe(true);
    expect(inFormat(both, 'standard')).toBe(false);
    // No format of its own: its badges decide
    expect(inFormat(find('nrdb-lizard-enforcement'), 'standard')).toBe(true);
    expect(inFormat(find('syndicate-starter'), 'casual')).toBe(true);
    // Every deck is under at least one format
    expect(beta.filter(s => !(['startup', 'standard', 'casual'] as const).some(f => inFormat(s, f)))).toEqual([]);
  });

  it('shows only for a long list: beta yes, the two starters no', () => {
    expect(needsFilters(beta)).toBe(true);
    expect(needsFilters([find('syndicate-starter'), find('catalyst-starter')])).toBe(false);
  });

  const all: SideFilter = { show: 'all', faction: null };
  const column = (props: Partial<React.ComponentProps<typeof DeckListColumn>> = {}) =>
    renderToStaticMarkup(
      <DeckListColumn
        side="corp"
        selected="syndicate-starter"
        decks={[find('syndicate-starter'), find('nrdb-lizard-enforcement')]}
        query=""
        onQuery={() => {}}
        favorites={[]}
        hidden={[]}
        hiddenCount={0}
        showHidden={false}
        onToggleShowHidden={() => {}}
        onSelect={() => {}}
        onToggleFavorite={() => {}}
        onViewDeck={() => {}}
        onCopyDeck={() => {}}
        onEditDeck={() => {}}
        onDeleteDeck={() => {}}
        onNewDeck={() => {}}
        onScrollList={() => {}}
        {...props}
      />,
    );

  it('names each filter that is on above the list; without filters the column has no filter controls', () => {
    const html = column({ filter: { show: 'starred', faction: 'nbn' }, onFilter: () => {}, format: 'startup', onFormat: () => {} });
    for (const id of ['active-filter-corp-format', 'active-filter-corp-faction', 'active-filter-corp-show']) expect(has(html, id), id).toBe(true);
    expect(html).toMatch(/data-testid="listed-count-corp">2 decks</);
    expect(has(column({ filter: all }), 'active-filter-corp-show')).toBe(false);
    // Online the game's own format decides
    expect(has(column({ filter: all, format: 'startup' }), 'active-filter-corp-format')).toBe(false);
    expect(has(column(), 'filters-corp')).toBe(false);
  });

  it('Random picks only from what is listed: never a hidden deck, one illegal online, or a starter', () => {
    const [starter, lizard] = [find('syndicate-starter'), find('nrdb-lizard-enforcement')];
    const pool = (...args: Parameters<typeof randomChoices>) => randomDeckPool(randomChoices(...args), 'corp').map(d => d.id);
    expect(pool([starter, lizard], [])).toEqual([lizard.deck.id]);
    expect(pool([starter, lizard], [lizard.deck.id])).toEqual([]);
    expect(pool([starter, lizard], [], new Map([[lizard.deck.id, ['Not legal']]]))).toEqual([]);
    expect(pool([starter], [])).toEqual([]);
  });

  it('hide and Random sit by the chosen deck; each row has view and copy, and edit and delete on your own decks', () => {
    const row = column();
    for (const id of ['row-view', 'row-copy']) expect(has(row, `${id}-nrdb-lizard-enforcement`), id).toBe(true);
    for (const id of ['row-edit', 'row-delete', 'hide']) expect(has(row, `${id}-nrdb-lizard-enforcement`), id).toBe(false);
    for (const id of ['row-edit', 'row-delete']) expect(has(column({ decks: [summarize(tweaked)] }), `${id}-${tweaked.id}`), id).toBe(true);
    expect(has(row, 'favorite-nrdb-lizard-enforcement')).toBe(true);
    const html = render('computer');
    for (const id of ['random-corp-deck', 'view-selected-corp', `copy-${corpStarter.id}`, `hide-${corpStarter.id}`]) expect(has(html, id), id).toBe(true);
  });

  it('filters by faction, starred, own and recent decks, recent ones last played first', () => {
    const corp = beta.filter(s => s.deck.side === 'corp');
    const ids = (filter: SideFilter, lists = { starred: [] as string[], recent: [] as string[] }) => filterDecks(corp, filter, lists).map(s => s.deck.id);
    expect(ids(all)).toHaveLength(corp.length);
    const jinteki = filterDecks(corp, { show: 'all', faction: 'jinteki' }, { starred: [], recent: [] });
    expect(jinteki.length).toBeGreaterThan(0);
    expect(jinteki.every(s => s.faction === 'jinteki')).toBe(true);
    const [a, b] = [corp[1].deck.id, corp[5].deck.id];
    expect(ids({ show: 'recent', faction: null }, { starred: [], recent: [b, 'a-runner-deck', a] })).toEqual([b, a]);
    expect(ids({ show: 'starred', faction: null }, { starred: [a], recent: [] })).toEqual([a]);
    const mine = summarize({ ...corp[0].deck, id: 'custom-x', source: 'custom' });
    expect(filterDecks([...corp, mine], { show: 'mine', faction: null }, { starred: [], recent: [] })).toEqual([mine]);
  });

  it('every faction button matches some beta deck', () => {
    for (const side of ['corp', 'runner'] as const)
      for (const f of FACTIONS[side]) expect(beta.some(s => s.deck.side === side && s.faction === f.id), f.id).toBe(true);
  });
});

describe('Deck picker format badges', () => {
  it('assigns every beta default deck a live Startup, Standard, or Casual label (none blank)', () => {
    const byId = new Map(betaDefaultDecks().map(d => [d.id, summarize(d)]));
    // Starter decks use starter-only identities -> Casual
    expect(byId.get('syndicate-starter')!.displayFormats).toEqual(['casual']);
    expect(byId.get('syndicate-starter')!.casualReason).toMatch(/starter-only identity/);
    expect(byId.get('catalyst-starter')!.displayFormats).toEqual(['casual']);
    // A Standard-banned identity that Startup doesn't hold either -> Casual with ban reason
    expect(byId.get('nrdb-florian-sable')!.displayFormats).toEqual(['casual']);
    expect(byId.get('nrdb-florian-sable')!.casualReason).toMatch(/Sintashta: Symphonic Prodigy is banned in Standard/);
    // Startup-legal deck with a Standard-banned identity -> Startup only
    expect(byId.get('su-reflections-on-the-past')!.displayFormats).toEqual(['startup']);
    // Standard-only deck -> Standard
    expect(byId.get('nrdb-lizard-enforcement')!.displayFormats).toEqual(['standard']);
    // Legal in both Startup and Standard -> both badges (no beta default is any more: a test deck)
    expect(summarize(NRDB_TEST_DECKS.find(d => d.id === 'vp-zwift-deth')!).displayFormats).toEqual(['startup', 'standard']);
    // Every deck gets at least one badge
    for (const s of byId.values()) {
      expect(s.displayFormats.length).toBeGreaterThan(0);
    }
  });

  it('renders Casual badge on starter decks in DeckPicker', () => {
    const html = renderToStaticMarkup(
      <DeckPicker
        initialCorpDeckId="syndicate-starter"
        initialRunnerDeckId="catalyst-starter"
        onStart={() => {}}
        initialMode="computer"
      />,
    );
    expect(html).toContain('data-testid="format-syndicate-starter" data-format="casual">Casual<');
    expect(html).toContain('data-testid="format-catalyst-starter" data-format="casual">Casual<');
  });

  it('renders official NSG faction Corner Crests on non-neutral decks and asymmetric Corp/Runner deck slots', () => {
    const beta = betaDefaultDecks();
    // As the player's own decks, so they are listed on every build: only beta's picker has the test decks (__ALL_DECKS__)
    const own = (id: string, side: SideCode, faction: string): DeckList => ({ ...beta.find(d => d.side === side && summarize(d).faction === faction)!, id, source: 'custom' });
    const hbDeck = own('custom-hb', 'corp', 'haas-bioroid');
    const shaperDeck = own('custom-shaper', 'runner', 'shaper');
    stubStorage({ 'netrunner.customDecks.v1': JSON.stringify([hbDeck, shaperDeck]) });
    const html = renderToStaticMarkup(
      <DeckPicker
        initialCorpDeckId={hbDeck.id}
        initialRunnerDeckId={shaperDeck.id}
        onStart={() => {}}
        initialMode="computer"
      />,
    );
    expect(html).toContain('picker-split-ambient');
    expect(html).toContain('corp-glass-panel');
    expect(html).toContain('picker-runner-slot');
    expect(html).toContain('src="/faction-glyphs/haas-bioroid.png"');
    expect(html).toContain('src="/faction-glyphs/shaper.svg"');
    expect(html).toContain('data-testid="faction-crest-corp"');
    expect(html).toContain('data-testid="faction-crest-runner"');
    // Neutral starter decks omit the faction crest cleanly
    const starterHtml = renderToStaticMarkup(
      <DeckPicker
        initialCorpDeckId={corpStarter.id}
        initialRunnerDeckId={runnerStarter.id}
        onStart={() => {}}
        initialMode="computer"
      />,
    );
    expect(starterHtml).not.toContain('data-testid="faction-crest-corp"');
    expect(starterHtml).not.toContain('data-testid="faction-crest-runner"');
  });
});

