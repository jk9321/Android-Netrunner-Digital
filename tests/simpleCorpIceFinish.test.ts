import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { iceFinish } from '../src/ai/corp/iceFinish';
import { CARDS } from '../src/ai/cards';
import { readFileSync } from 'node:fs';
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

// The ice counter rule (Jeff: "there is no sense being one credit below the breakpoint and not taking the extra power it
// gets from that"): a plain credit as the Corp's final pick becomes the advance that takes an ice one counter short to
// the bonus it prints (Pharos: +5 strength at 3 hosted advancement counters).
const PHAROS = '30063';
const COLOSSUS = '26124';
const TATU = '34044'; // Tatu-Bola, rez 2, not advanceable
const HEDGE = '30075';
const SPIKE = '34092'; // Pressure Spike, a fracter

/** The Corp in its action phase, an empty HQ, no remotes, 3 clicks and `credits`. */
function board(credits = 6): GameState {
  let s = newGame();
  s.corp.hq = [];
  s.corp.rd = [HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE].map(code => createCardInstance(s, code));
  for (const id of Object.keys(s.corp.servers)) if (s.corp.servers[id].isRemote) delete s.corp.servers[id];
  if (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'START_TURN')!);
  s.corp.clicks = 3;
  s.corp.credits = credits;
  return s;
}
const ice = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.ice).find(c => c.instanceId === id)!;

describe('which ice the rule finishes (iceFinish)', () => {
  it('an ice one counter short of its printed bonus; not at two short, not at the bonus', () => {
    for (const [counters, finished] of [[2, true], [1, false], [3, false]] as const) {
      const s = board();
      const id = installIceForTest(s, PHAROS, 'remote-1', true);
      ice(s, id).advancementCounters = counters;
      expect(iceFinish(s)).toEqual(finished ? expect.objectContaining({ type: 'ADVANCE_CARD', cardInstanceId: id }) : undefined);
    }
  });
  it('an unrezzed one only if it can still be rezzed after paying for the advance', () => {
    const s = board(7);
    const id = installIceForTest(s, PHAROS, 'remote-1', false);
    ice(s, id).advancementCounters = 2;
    expect(iceFinish(s)).toBeUndefined();
    s.corp.credits = 8;
    expect(iceFinish(s)).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: id });
  });
  it('even when the credit would have paid for a rez on the Runner\'s next turn (the bonus stays for the game)', () => {
    const s = board(2);
    const id = installIceForTest(s, PHAROS, 'remote-1', true);
    ice(s, id).advancementCounters = 2;
    installIceForTest(s, TATU, 'hq', false); // rez 2: payable with the credit, not after the advance
    expect(iceFinish(s)).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: id });
  });
  it('each ice reads the threshold its entry prints', () => {
    for (const code of [PHAROS, COLOSSUS, '26123', '35076']) expect(CARDS[code]?.counterBonus, code).toBe(3);
    expect(CARDS[COLOSSUS]?.counterBonus).toBe(CARDS[COLOSSUS]?.subroutinesAtCounters?.atLeast);
  });
  it('of two, the one whose bonus adds more break cost', () => {
    const s = board();
    installProgramForTest(s, SPIKE);
    s.runner.credits = 30;
    const colossus = installIceForTest(s, COLOSSUS, 'hq', true);
    const pharos = installIceForTest(s, PHAROS, 'remote-1', true);
    ice(s, colossus).advancementCounters = 2;
    ice(s, pharos).advancementCounters = 2;
    expect(iceFinish(s)).toMatchObject({ cardInstanceId: pharos });
  });
});

describe('the agent plays it in place of a credit', () => {
  it('a credit becomes the advance; in a playout it stays a credit', () => {
    const s = board();
    const id = installIceForTest(s, PHAROS, 'remote-1', true);
    ice(s, id).advancementCounters = 2;
    expect(new SimpleCorpAI().chooseAction(structuredClone(s))).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: id });
    expect(new SimpleCorpAI({ playout: true } as never).chooseAction(structuredClone(s)).type).not.toBe('ADVANCE_CARD');
  });
  it('never over a firm pick (a win, a line that scores this turn, the run-stopper upgrade)', () => {
    const s = board();
    const id = installIceForTest(s, PHAROS, 'remote-1', true);
    ice(s, id).advancementCounters = 2;
    const credit = getLegalActions(s, 'corp').find(a => a.type === 'GAIN_CREDIT')!;
    for (const firm of [false, true]) {
      const ai = new SimpleCorpAI() as never as { decide: () => unknown; firm: boolean; chooseAction: (s: GameState) => unknown };
      ai.decide = () => {
        ai.firm = firm;
        return credit;
      };
      expect(ai.chooseAction(structuredClone(s))).toMatchObject(firm ? { type: 'GAIN_CREDIT' } : { type: 'ADVANCE_CARD', cardInstanceId: id });
    }
  });
  it('Jeff\'s game #143, move 264: Pharos at 2 of 3 on the last click takes its third counter', () => {
    const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-143.json', 'utf8'));
    let x: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
    for (const m of r.moves.slice(0, 264)) x = executeAction(x, m);
    const pharos = x.corp.servers['remote-1'].ice.find(c => c.cardCode === PHAROS)!;
    expect(pharos.advancementCounters).toBe(2);
    expect(new SimpleCorpAI().chooseAction(x)).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: pharos.instanceId });
  }, 60_000);
});
