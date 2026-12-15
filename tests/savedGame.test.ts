import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialGameState, newViewIds } from '../src/core';
import { playAIGame } from '../src/ai';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS as DECKS } from '../scripts/nsg-sample-decks';
import { startingGame } from '../src/ui/gameStart';
import { holdRecordOf } from '../src/core/engine/holdRecord';
import { playout } from './helpers';
import { GameConfig, SAVE_VERSION, clearSavedGame, loadSavedGame, saveGame } from '../src/ui/savedGame';

function fakeStorage() {
  const store: Record<string, string> = {};
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
  });
  return store;
}

afterEach(() => vi.unstubAllGlobals());

const corpDeck = DECKS.find(d => d.side === 'corp')!;
const runnerDeck = DECKS.find(d => d.side === 'runner')!;
const config: GameConfig = { seed: 4242, corpDeck, runnerDeck, ai: 'corp', difficulty: 'normal' };
const table = {
  runSerial: 3,
  passedRezWindows: ['a'],
  hotseatSide: 'runner' as const,
  accessed: { corp: [{}], runner: [{ code: '30001' }], both: [{ code: '30001' }] },
  ids: { corp: newViewIds(), runner: newViewIds() },
};

describe('saved game', () => {
  it('resumes a game mid-play exactly where it was', () => {
    fakeStorage();
    const start = createInitialGameState(deckGameSetup(config.seed, corpDeck, runnerDeck));
    // 60 steps (80 before Step 4 Stage C7): under the order the game from this seed ends by step 80 (the Runner wins on
    // turn 5), so the save is taken earlier, still mid-game
    const mid = playAIGame(start, 60).state;
    expect(mid.winner).toBeFalsy();
    expect(saveGame({ config, state: mid, table })).toBe(true);

    const loaded = loadSavedGame()!;
    expect(loaded.config).toEqual(config);
    expect(loaded.table).toEqual(table);
    expect(loaded.state).toEqual(JSON.parse(JSON.stringify(mid)));

    // The reloaded game plays on identically to the one that never left memory. 60 steps on (150 before untangle U-M):
    // under U-M's Corp this seed no longer ends on turn 6 (beta 502c98d: the Runner won 7-1), so 150 steps ran to turn 14
    // on each copy (35 s alone, past 60 s under load); 60 steps still cover two more turns of both sides
    // F279 (plan.iceOffers): this seed's game no longer ends on turn 5 (the Corp ices its remote and the game runs past
    // turn 9), so 60 steps of real decisions ran 79 s alone; 30 steps still cover a turn of each side
    const a = playAIGame(mid, 30).state;
    const b = playAIGame(loaded.state, 30).state;
    // Compared by content, not by the JSON text: a card object can carry a key set to undefined (JSON drops it), so the
    // copy that never left memory can list a later-set key in another order (untangle U5 V1-5's game, step 56: an Archives
    // card's faceUp before installedTurn in memory, after it on the reloaded copy); the two games are the same
    expect(JSON.parse(JSON.stringify(b))).toEqual(JSON.parse(JSON.stringify(a)));
  }, 60_000); // the whole-turn planner plays out each turn

  it('keeps the Corp hold record, and a save from before it loads with an empty one', () => {
    fakeStorage();
    let mid = playout(3, 150);
    for (let seed = 4; (mid.winner || !mid.corp.holdRecord?.samples.length) && seed < 60; seed++) mid = playout(seed, 150);
    expect(mid.winner).toBeFalsy();
    expect(mid.corp.holdRecord?.turns.length).toBeGreaterThan(0);
    expect(saveGame({ config, state: mid, table })).toBe(true);
    expect(loadSavedGame()!.state.corp.holdRecord).toEqual(JSON.parse(JSON.stringify(mid.corp.holdRecord)));
    const old = JSON.parse(JSON.stringify(mid)) as typeof mid;
    delete old.corp.holdRecord;
    expect(saveGame({ config, state: old, table })).toBe(true);
    expect(holdRecordOf(loadSavedGame()!.state)).toEqual({ turns: [], samples: [], origins: [] });
  });

  it('drops finished games, corrupt data and cleared saves', () => {
    const store = fakeStorage();
    const start = createInitialGameState(deckGameSetup(config.seed, corpDeck, runnerDeck));
    saveGame({ config, state: { ...start, winner: 'corp' }, table });
    expect(loadSavedGame()).toBeNull();
    store['netrunner.savedGame.v1'] = '{not json';
    expect(loadSavedGame()).toBeNull();
    saveGame({ config, state: start, table });
    expect(loadSavedGame()).not.toBeNull();
    clearSavedGame();
    expect(loadSavedGame()).toBeNull();
  });

  it('drops saves written with another save version', () => {
    const store = fakeStorage();
    const start = createInitialGameState(deckGameSetup(config.seed, corpDeck, runnerDeck));
    saveGame({ config, state: start, table });
    const raw = JSON.parse(store['netrunner.savedGame.v1']);
    expect(raw.version).toBe(SAVE_VERSION);
    store['netrunner.savedGame.v1'] = JSON.stringify({ ...raw, version: SAVE_VERSION + 1 });
    expect(loadSavedGame()).toBeNull();
  });

  it('resumes a game saved on Hard as Normal (Hard is switched off)', () => {
    fakeStorage();
    const start = createInitialGameState(deckGameSetup(config.seed, corpDeck, runnerDeck));
    saveGame({ config: { ...config, difficulty: 'hard' }, state: start, table });
    expect(loadSavedGame()!.config.difficulty).toBe('normal');
  });

  it('opens a ?difficulty=hard link as Normal', () => {
    fakeStorage();
    const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
    w.location = { search: `?seed=4242&corp=${corpDeck.id}&runner=${runnerDeck.id}&ai=corp&difficulty=hard` };
    expect(startingGame().config!.difficulty).toBe('normal');
  });

  it('works without storage', () => {
    vi.stubGlobal('window', {});
    expect(saveGame({ config, state: {} as never, table })).toBe(false);
    expect(loadSavedGame()).toBeNull();
    expect(() => clearSavedGame()).not.toThrow();
  });
});
