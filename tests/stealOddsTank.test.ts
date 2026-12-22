/**
 * The Corp's steal odds read the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices; ruling
 * netrunner-ai/fixes/corp-gameplan-1217/ruling-steal-odds.md). Boards: g3 deals replayed by the Normal Corp, each just
 * after an agenda went into a remote behind ice the Runner walks through by letting subroutines resolve (rule 9.8.7b:
 * they resolve one at a time; 10.4.4: a tank is no way past only when its damage is more than the grip). Before, the
 * Corp priced each at under 5% (canTank: the harm against a share of the agenda's points) and the Runner stole three of
 * them within a turn (trace-rd-remote-steals.md). The Runner's own test: it pays the credits part of the way past from
 * its credits and runs while the credits and the harm cost less than the steal is worth to it (runRestWorth).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameAction, type GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import '../src/ai';
import { stealOdds } from '../src/ai/effectValues';
import { inDecision } from '../src/ai/handValues';

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/steal-odds/${name}.json`, import.meta.url), 'utf8'));
const odds = (s: GameState, server: string) => inDecision(s, 'corp', () => stealOdds(s, server));

describe('steal odds: ice the Runner walks through is no wall', () => {
  // Stolen in play, so open is right. The gate prices the unknown Doomscroll as the Runner's walk does (runs.ts
  // unknownRoutePrice: 1.5 credits and 11.1 damage risk at the 1-card grip it starts its next turn with), so it reads closed:
  // the Runner draws, then runs, within that turn, and the gate prices no draw in that turn. Its next-turn money is in
  // (stealOdds reads nextTurnMoney.ts runnerMoney) and leaves this at 0.038: the grip it would draw first is still unpriced
  it.fails('seed 2071 T3: Sericulture Expansion behind an unrezzed Doomscroll the Corp can rez (2 credits, 1-card grip: its tag and no net damage at 1 tag)', () => {
    expect(odds(board('doomscroll'), 'remote-1')).toBeGreaterThan(0.2);
  });

  it('seed 2921 T9: Send a Message behind Syailendra, Flyswatter, Syailendra (Runner 7 credits)', () => {
    expect(odds(board('syailendra'), 'remote-3')).toBeGreaterThan(0.2);
  });

  it('seed 2072 T11: Proprionegation behind Flyswatter and Semak-samun (Runner 12 credits; stolen the next turn)', () => {
    expect(odds(board('semak'), 'remote-1')).toBeGreaterThan(0.2);
  });

  // The board is the Corp's turn: before F191 the tag was priced on it (the Runner at 0 clicks, so the tag stuck through the
  // Corp's next turn: 17.6 a tag, Funhouse 35), a wall the Runner took that turn. On the Runner's next turn (iceValues.ts
  // laterTurns) a tag is 3.25 and Funhouse 6.5
  // The Runner's money before the run is its credits and its next turn's earning but the run's click (runnerMoney)
  it("seed 2072 T11 with the Runner at 0 credits: its next turn's clicks pay the way in (no income read: closed)", () => {
    const s = board('semak');
    s.runner.credits = 0;
    expect(inDecision(s, 'corp', () => stealOdds(s, 'remote-1', undefined, 0))).toBeLessThan(0.1);
    expect(odds(s, 'remote-1')).toBeGreaterThan(0.2);
  });

  it('seed 1423 T3: Orbital Superiority behind an unrezzed Funhouse (Runner 6 credits; stolen that turn)', () => {
    expect(odds(board('funhouse'), 'remote-1')).toBeGreaterThan(0.2);
  });

  // The run gate is the Runner's call on what it can see (passOdds `view`; R-D's ruling in
  // netrunner-ai/fixes/corp-gameplan-1217/rd-coread-steal-odds.md): the ice as the Runner sees it and the steal at its own
  // chance the facedown card is an agenda (serverOdds.ts remoteAgendaOdds, 0.27 here), while the pass rate keeps the true ice.
  // report-107 move 12 (tests/f279IceOffers T2 #12): Send a Message goes on remote-1 behind Attini (three "1 net damage
  // unless the Runner pays 2", no end-the-run), Runner 1 credit and a 3-card grip, Corp 9 credits
  const attini = (rezzed: boolean): GameState => {
    const r = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-107.json', import.meta.url), 'utf8'));
    let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    for (let i = 0; i < 12; i++) s = executeAction(s, r.moves[i]);
    s = structuredClone(executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-21', targetServerId: 'remote-1' } as GameAction));
    if (rezzed) for (const ice of s.corp.servers['remote-1'].ice) Object.assign(ice, { isRezzed: true, runnerKnows: true });
    return s;
  };

  // The Runner declined remote-1 the next turn with Attini unrezzed and rezzed alike (attini-runner-turn twins)
  it('report-107 T2: unrezzed Attini is an unknown ice the Runner prices at 1.5 credits and 11.8 damage risk (unknownRoutePrice) against a 1-credit pool and a 27% agenda chance: the gate is closed', () => {
    expect(odds(attini(false), 'remote-1')).toBeLessThan(0.1);
  });

  it('report-107 T2: rezzed, Attini empties the 3-card grip (cost 20.8) for a 27% agenda chance (8.9): the gate is closed', () => {
    expect(odds(attini(true), 'remote-1')).toBeLessThan(0.1);
  });

  // With Attini rezzed nothing but the gate reads the root (unrezzed, the Corp's own rez budget does: it would not rez
  // Attini for an asset, the true pass rate, which the Corp knows)
  it('the gate reads no hidden card: Send a Message swapped for an asset (Nico Campaign) behind rezzed Attini, the odds unchanged', () => {
    const s = attini(true);
    const swapped = structuredClone(s);
    swapped.corp.servers['remote-1'].root[0].cardCode = '30037';
    expect(odds(swapped, 'remote-1')).toBe(odds(s, 'remote-1'));
  });
});
