import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { damageClock } from '../src/ai/evaluate';
import { anyAgendaScorable, certainHit, coreLosesGame, flatlineOdds, lifeGrip } from '../src/ai/effectValues';
import { corpKeepValue } from '../src/ai/cardValues';
import { flatlineWorth } from '../src/ai/valueModel';
import { asSide, withPricing } from '../src/ai/pricing';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, maxHandSize } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

/**
 * Issue #120 move 233 (Jeff's Corp, Poétrï v the Runner AI's Dewi and the Drones): 5 core damage, maximum hand size 0,
 * Djupstad Grid rezzed in remote-1 ("Whenever you score an agenda from the root of this server, do 1 core damage"), the
 * Corp able to score. The Corp's next score takes the hand size to -1, a flatline at the Runner's discard step (rule
 * 1.7.2b). An installed card whose damage comes as the Corp scores (synergy 'onScore') is a certain hit on a Corp turn
 * that can score (effectValues.ts certainUsesOf), gated by its trigger and not by the hand's odds; a certain core hit that
 * takes the hand size below 0 is a sure flatline (coreLosesGame, coreStep's test).
 */
const boardAt = (move: number): GameState => {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-120.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (const m of (report.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  return s;
};

/** The Runner's view of the board at `move`, its prompt answered (the -1 point: the hand size stays 0). */
const runnerBoard = (move: number, edit: (s: GameState) => void = () => {}): GameState => {
  const s = structuredClone(boardAt(move));
  s.pendingPrompts = [];
  edit(s);
  const b = structuredClone(runnerDecisionView(s));
  b.runner.handSizeLimit = maxHandSize(b, 'runner');
  return b;
};

const read = <T>(f: () => T): T => asSide('runner', () => withPricing({}, f));

describe("R-413: an installed card's damage on the Corp's score is a certain hit (#120, Djupstad Grid)", () => {
  it('move 233, hand size 0: Djupstad\'s core hit is certain, so the clock reads the lost game', () => {
    read(() => {
      const b = runnerBoard(233);
      expect(b.runner.handSizeLimit).toBe(0);
      expect(anyAgendaScorable(b)).toBe(true);
      expect(certainHit(b, b.runner.credits)).toEqual({ hit: 1, left: 0, core: 1 });
      expect(coreLosesGame(b, 1)).toBe(true);
      expect(flatlineOdds(b, lifeGrip(b), true)).toBe(1);
      expect(damageClock(b)).toBeCloseTo(flatlineWorth(b), 9);
      expect(damageClock(b)).toBeGreaterThan(10);
    });
  }, 60_000);

  it('a core hit that leaves the hand size at 0 or more is not the game: only its card comes off the grip', () => {
    read(() => {
      const b = runnerBoard(233, s => {
        s.runner.coreDamage = 3;
      });
      expect(b.runner.handSizeLimit).toBe(2);
      expect(certainHit(b, b.runner.credits).core).toBe(1);
      expect(coreLosesGame(b, 1)).toBe(false);
      // The grip of 2 outlasts the 1 card; the hand's odds of a damage card are 0 on this board
      expect(flatlineOdds(b, 2, true)).toBe(0);
      expect(flatlineOdds(b, 0, true)).toBe(1);
    });
  }, 60_000);

  it('no agenda the Corp can score: Djupstad does no damage, nothing is certain', () => {
    read(() => {
      const b = runnerBoard(233, s => {
        // Every agenda of the Corp's decklist gone (faceup in Archives): nothing left to score
        const agendas = [...s.corp.hq, ...s.corp.rd].filter(c => cardDef(c).type_code === 'agenda');
        s.corp.hq = s.corp.hq.filter(c => !agendas.includes(c));
        s.corp.rd = s.corp.rd.filter(c => !agendas.includes(c));
        s.corp.archives.faceUp.push(...agendas);
        for (const sv of Object.values(s.corp.servers)) sv.root = sv.root.filter(c => cardDef(c).type_code !== 'agenda');
      });
      expect(anyAgendaScorable(b)).toBe(false);
      expect(certainHit(b, b.runner.credits)).toEqual({ hit: 0, left: 0, core: 0 });
    });
  }, 60_000);

  it("Djupstad's keep on a board whose clock reads its hit is what is left after the clock (one price of the lost game)", () => {
    read(() => {
      const b = runnerBoard(233);
      // The clock reads the next score as the game: the open card's keep adds nothing on top (its floor)
      expect(corpKeepValue('33102', b, true, undefined, true)).toBeCloseTo(0.3, 9);
      // The Runner's trash price (`left`: the clock no longer reads the card) keeps the whole hit
      expect(corpKeepValue('33102', b, true, undefined, false)).toBeGreaterThan(10);
    });
  }, 60_000);

  it('the class, not one card: a rezzed Phật Gioan Baotixita with 1 power counter is a certain 2 net damage (no core)', () => {
    read(() => {
      const s = newGame(3);
      const id = installCorpForTest(s, '35051', 'remote9', true);
      const card = s.corp.servers.remote9.root.find(c => c.instanceId === id)!;
      card.tokens = { ...(card.tokens ?? {}), power: 1 };
      // A facedown remote card with 5 advancement counters: a possible agenda the Corp can score (agendaScorable)
      const remote = installCorpForTest(s, '35070', 'remote8', false);
      s.corp.servers.remote8.root.find(c => c.instanceId === remote)!.advancementCounters = 5;
      startRunnerTurn(s);
      s.runner.clicks = 0;
      s.runner.credits = 0;
      s.corp.credits = 20;
      expect(anyAgendaScorable(s)).toBe(true);
      expect(certainHit(s, 0)).toEqual({ hit: 2, left: 0, core: 0 });
      expect(flatlineOdds(s, 1, true)).toBe(1);
    });
  });
});
