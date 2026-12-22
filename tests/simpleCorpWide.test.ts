import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { SIMPLE, SimpleCorpAI, creditFloor, deckCountsIcedRoots } from '../src/ai/simpleCorp';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

// Jeff 12-21 (issue #121, High Speed Rail): the wide lean (SIMPLE.assetWide) is a deck plan, so one copy of a card that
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

// The wide bundle's rows (SIMPLE.assetWide, a deck whose starting list counts iced roots): one board each.
const SEND = '30069'; // Send a Message: agenda, 5 to advance
const DRAFTER = '26101'; // ice, rez 3
const WAGE = '34033'; // Wage Workers: asset

describe('the wide bundle rows (SIMPLE.assetWide)', () => {
  let was = false;
  beforeEach(() => {
    was = SIMPLE.assetWide;
    SIMPLE.assetWide = true;
  });
  afterEach(() => {
    SIMPLE.assetWide = was;
  });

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

  it("HQ's first ice stands over the look-ahead while an agenda waits in HQ (O1, H2)", () => {
    const s = wide([SEND, DRAFTER, WAGE]);
    const a = new SimpleCorpAI().chooseAction(structuredClone(s));
    expect(a).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'hq' });
  });

  it("HQ's first ice stands where the look-ahead alone starts a remote instead (recorded High Speed Rail turn 1)", () => {
    // Deal 701951 (High Speed Rail v Pop Sound), turn 1: two agendas and Tree Line in HQ, HQ bare. Without the rule the
    // look-ahead installs Spin Doctor in a new remote (checked 12-22 on this tree); the game was lost through HQ.
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/wide/hsr-701951-t1.json', import.meta.url), 'utf8'));
    const a = new SimpleCorpAI().chooseAction(structuredClone(s));
    expect(a).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'hq' });
    expect(title(s, a)).toBe('Tree Line');
  });

  it('Flood the Market waits while it cannot score, and is played the turn it does', () => {
    const s = wide([FLOOD, SEND], 10);
    fullRemote(s, 'remote-1');
    const held = rules(s);
    expect(title(s, held)).not.toBe('Flood the Market');
    // Four more full remotes, the agenda installed behind ice: Flood places 5 counters and the agenda scores
    const t = wide([FLOOD], 10);
    for (const id of ['remote-1', 'remote-2', 'remote-3', 'remote-4']) fullRemote(t, id);
    fullRemote(t, 'remote-5', SEND);
    const now = rules(t);
    expect(now.type).toBe('PLAY_OPERATION_OR_EVENT');
    expect(title(t, now)).toBe('Flood the Market');
  });

  it('Fully Operational is held at 0 full remotes and offered from 1 (A8)', () => {
    const none = wide([FULLY], 5);
    expect(title(none, rules(none))).not.toBe('Fully Operational');
    const one = wide([FULLY], 5);
    fullRemote(one, 'remote-1', WAGE, true);
    expect(title(one, rules(one))).toBe('Fully Operational');
  });

  it('pair: an asset goes into an empty iced remote, not a new one (A1, S5)', () => {
    const s = wide([WAGE], 5);
    installIceForTest(s, DRAFTER, 'remote-1', false);
    expect(rules(s)).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'remote-1' });
  });

  describe('the floor (wideFloorOf): the most of three reads', () => {
    it("the rez of the unrezzed ice guarding an installed agenda", () => {
      const s = wide([], 10);
      installIceForTest(s, DRAFTER, 'remote-1', false);
      installCorpForTest(s, SEND, 'remote-1');
      expect(creditFloor(s)).toBe(3);
    });
    it("the play cost of the cheapest Fully Operational in HQ, else nothing", () => {
      expect(creditFloor(wide([FULLY], 10))).toBe(1);
      expect(creditFloor(wide([HEDGE], 10))).toBe(0);
    });
    it("Flood's play cost plus the advancements short, when Flood scores next turn", () => {
      const s = wide([FLOOD], 10);
      for (const id of ['remote-1', 'remote-2', 'remote-3']) fullRemote(s, id);
      installIceForTest(s, DRAFTER, 'remote-4', true);
      installCorpForTest(s, SEND, 'remote-4');
      // 4 full remotes, the agenda's included: 1 short, which the third click advances -> 3 + 1
      expect(creditFloor(s)).toBe(4);
      // one full remote fewer: 2 short, Flood can't score next turn -> no bank
      delete s.corp.servers['remote-3'];
      expect(creditFloor(s)).toBe(0);
    });
    it('with the agenda still in HQ, Flood banks only when nothing is short (its install takes the third click)', () => {
      const s = wide([FLOOD, SEND], 10);
      for (const id of ['remote-1', 'remote-2', 'remote-3', 'remote-4', 'remote-5']) fullRemote(s, id);
      expect(creditFloor(s)).toBe(3);
      delete s.corp.servers['remote-5'];
      expect(creditFloor(s)).toBe(0);
    });
  });
});
