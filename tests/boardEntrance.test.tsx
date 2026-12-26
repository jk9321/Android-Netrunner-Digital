import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BoardEntranceOverlay,
  collectGameStartArtUrls,
  shouldPlayBoardEntrance,
} from '../src/ui/components/BoardEntranceOverlay';
import { DEFAULT_CORP_DECK, DEFAULT_RUNNER_DECK, getDeck } from '../src/data/decks';
import { FLIP_CARDS, getCardImageUrl } from '../src/data/cards';
import { newGame, newGameAtSetup } from './helpers';

describe('shouldPlayBoardEntrance', () => {
  it('returns true on a fresh newGameAtSetup() (turn 1 mulligan), and false on resumed, post-mulligan, finished, or reduced-motion games', () => {
    const fresh = newGameAtSetup();
    expect(shouldPlayBoardEntrance(fresh, false, false)).toBe(true);
    expect(shouldPlayBoardEntrance(fresh, true, false)).toBe(false);
    expect(shouldPlayBoardEntrance(fresh, false, true)).toBe(false);
    expect(shouldPlayBoardEntrance(newGame(), false, false)).toBe(false);
    expect(shouldPlayBoardEntrance({ ...fresh, turnNumber: 2 }, false, false)).toBe(false);
    expect(shouldPlayBoardEntrance({ ...fresh, winner: 'corp' }, false, false)).toBe(false);
  });
});

describe('BoardEntranceOverlay (Aperture Split & Deal)', () => {
  it('places Corp blue curtain on top and Runner red/pink curtain on bottom for Runner POV (corpOnBottom=false)', () => {
    const state = newGame();
    const html = renderToStaticMarkup(
      <BoardEntranceOverlay
        corpIdentity={state.corp.identity}
        runnerIdentity={state.runner.identity}
        corpDeckName="Syndicate Starter"
        runnerDeckName="Catalyst Starter"
        corpOnBottom={false}
        preloadUrls={[]}
        onDone={() => {}}
      />,
    );

    expect(html).toContain('data-testid="board-entrance-overlay"');
    expect(html).toContain('pointer-events-none');
    expect(html).toContain('data-testid="entrance-curtain-top" data-side="corp"');
    expect(html).toContain('data-testid="entrance-curtain-bottom" data-side="runner"');
    expect(html).toContain('Syndicate Starter');
    expect(html).toContain('Catalyst Starter');
  });

  it('flips curtains so Runner red/pink is on top and Corp blue is on bottom for Corp POV (corpOnBottom=true)', () => {
    const state = newGame();
    const html = renderToStaticMarkup(
      <BoardEntranceOverlay
        corpIdentity={state.corp.identity}
        runnerIdentity={state.runner.identity}
        corpOnBottom
        preloadUrls={[]}
        onDone={() => {}}
      />,
    );

    expect(html).toContain('data-testid="entrance-curtain-top" data-side="runner"');
    expect(html).toContain('data-testid="entrance-curtain-bottom" data-side="corp"');
  });
});

describe('collectGameStartArtUrls', () => {
  it('deduplicates card URLs, includes card backs and both identities, and skips opponent deck when omitted (online)', () => {
    const state = newGame();
    const corpDeck = getDeck(DEFAULT_CORP_DECK);
    const runnerDeck = getDeck(DEFAULT_RUNNER_DECK);

    const both = collectGameStartArtUrls(state.corp.identity, state.runner.identity, [corpDeck, runnerDeck]);
    const runnerOnly = collectGameStartArtUrls(state.corp.identity, state.runner.identity, [runnerDeck]);

    expect(both).toContain('/card-backs/corp.svg');
    expect(both).toContain('/card-backs/runner.svg');
    expect(both).toContain(getCardImageUrl(state.corp.identity.cardCode));
    expect(both).toContain(getCardImageUrl(state.runner.identity.cardCode));
    // Every URL is unique
    expect(new Set(both).size).toBe(both.length);
    // Online single-deck preload warms far fewer URLs than both local decks
    expect(runnerOnly.length).toBeGreaterThan(8);
    expect(both.length).toBeGreaterThan(runnerOnly.length + 5);
  });

  it('includes flip-side back URLs when a double-faced identity is used', () => {
    const state = newGame();
    const flipCode = Object.keys(FLIP_CARDS)[0];
    expect(flipCode).toBeTruthy();

    const urls = collectGameStartArtUrls(
      { ...state.corp.identity, cardCode: flipCode },
      state.runner.identity,
      [],
    );
    expect(urls).toContain(getCardImageUrl(flipCode));
    expect(urls).toContain(getCardImageUrl(`${flipCode}-0`));
  });
});
