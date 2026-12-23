import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { SimpleCorpAI, deckCountsIcedRoots } from '../src/ai/simpleCorp';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

// Jeff 12-21 (issue #121, High Speed Rail): the wide deck trait (wideDeck) is a deck plan, so one copy of a card that
// counts iced remotes with a root card (Flood the Market, Fully Operational) must not sway it; the starting decklist
// decides, so copies already played (Archives) still count. At least SIMPLE.wideCopies (3: two odd 1-ofs must not sway it either).
const FLOOD = '36053'; // Flood the Market
const FULLY = '26036'; // Fully Operational
const HEDGE = '30075';

function deck(hq: string[], rd: string[], archives: string[] = []) {
  const s = newGame();
  s.corp.hq = hq.map(code => createCardInstance(s, code));
  s.corp.rd = rd.map(code => createCardInstance(s, code));
  s.corp.archives.faceUp = archives.map(code => createCardInstance(s, code));
  return s;
}

describe('the wide lean counts copies in the starting decklist (deckCountsIcedRoots)', () => {
  it('a 1-of does not sway it', () => {
    expect(deckCountsIcedRoots(deck([HEDGE], [FLOOD, HEDGE, HEDGE]))).toBe(false);
  });
  it('two 1-ofs do not; three copies do, combined across the cards', () => {
    expect(deckCountsIcedRoots(deck([FLOOD], [FULLY, HEDGE]))).toBe(false);
    expect(deckCountsIcedRoots(deck([FLOOD], [FULLY, FULLY, HEDGE]))).toBe(true);
    expect(deckCountsIcedRoots(deck([], [FULLY, FULLY, FULLY]))).toBe(true);
  });
  it('copies already played (Archives) still count: the plan does not flip off mid-game', () => {
    expect(deckCountsIcedRoots(deck([HEDGE], [FULLY], [FLOOD, FULLY]))).toBe(true);
  });
  it('a copy removed from the game or scored by the Runner still counts: the starting decklist, every zone', () => {
    const s = deck([HEDGE], [FULLY, FULLY]);
    s.removedFromGame = [createCardInstance(s, FLOOD)];
    expect(deckCountsIcedRoots(s)).toBe(true);
    s.removedFromGame = [];
    expect(deckCountsIcedRoots(s)).toBe(false);
  });
});

// A wide deck's rows (wideDeck: its starting list counts iced roots, F372): one board each.
const DRAFTER = '26101'; // ice, rez 3
const WAGE = '34033'; // Wage Workers: asset

describe('a wide deck plays WIDE_STEPS', () => {
  /** A wide deck (three Fully Operational in R&D) at the start of its action phase with 3 clicks and `credits`. */
  function wide(hq: string[], credits = 10): GameState {
    let s = deck(hq, [FULLY, FULLY, FULLY, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
    for (const id of Object.keys(s.corp.servers)) if (s.corp.servers[id].isRemote) delete s.corp.servers[id];
    if (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'START_TURN')!);
    s.corp.credits = credits;
    s.corp.clicks = 3;
    return s;
  }
  const title = (s: GameState, a: GameAction) => ('cardInstanceId' in a && a.cardInstanceId ? cardDef(findCardAnywhere(s, a.cardInstanceId)!).title : '');
  const rules = (s: GameState) => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
  /** Puts a root card behind one unrezzed ice in a remote: a full remote. */
  function fullRemote(s: GameState, id: string, root = WAGE, rezzed = false): void {
    installIceForTest(s, DRAFTER, id, false);
    installCorpForTest(s, root, id, rezzed);
  }

  it('Fully Operational is offered once a remote is full (flop, A8)', () => {
    const one = wide([FULLY], 5);
    fullRemote(one, 'remote-1', WAGE, true);
    expect(title(one, rules(one))).toBe('Fully Operational');
  });

  it('pair: an asset goes into an empty iced remote, not a new one (A1, S5)', () => {
    const s = wide([WAGE], 5);
    installIceForTest(s, DRAFTER, 'remote-1', false);
    expect(rules(s)).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'remote-1' });
  });

  it("wide: a bare remote holding an asset gets its first ice with no money to spare (that install costs 0, rule 1.16.6b)", () => {
    const s = wide([DRAFTER], 0);
    installIceForTest(s, DRAFTER, 'hq', false);
    installIceForTest(s, DRAFTER, 'rd', false);
    installCorpForTest(s, WAGE, 'remote-1', true);
    expect(rules(s)).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'remote-1' });
  });

  it('a deck without the trait keeps beta\'s order: the same board, one copy of Fully Operational, no ice to the bare remote', () => {
    let s = deck([DRAFTER], [FULLY, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
    for (const id of Object.keys(s.corp.servers)) if (s.corp.servers[id].isRemote) delete s.corp.servers[id];
    if (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'START_TURN')!);
    s.corp.credits = 0;
    s.corp.clicks = 3;
    installIceForTest(s, DRAFTER, 'hq', false);
    installIceForTest(s, DRAFTER, 'rd', false);
    installCorpForTest(s, WAGE, 'remote-1', true);
    expect(deckCountsIcedRoots(s)).toBe(false);
    expect(rules(s)).not.toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'remote-1' });
  });
});
