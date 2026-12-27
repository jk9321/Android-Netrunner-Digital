import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { damageClock } from '../src/ai/evaluate';
import { anyAgendaScorable, certainHit, coreLosesGame, flatlineOdds, lifeGrip } from '../src/ai/damageClock';
import { scoreOdds } from '../src/ai/scoreChance';
import { corpKeepValue } from '../src/ai/cardValues';
import { flatlineWorth } from '../src/ai/valueModel';
import { asSide, withPricing } from '../src/ai/pricing';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, maxHandSize } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { createCardInstance } from '../src/core';

/**
 * Issue #120 move 233 (Jeff's Corp, Poétrï v the Runner AI's Dewi and the Drones): 5 core damage, maximum hand size 0,
 * Djupstad Grid rezzed in remote-1 ("Whenever you score an agenda from the root of this server, do 1 core damage"), the
 * Corp able to score. The Corp's next score takes the hand size to -1, a flatline at the Runner's discard step (rule
 * 1.7.2b). An installed card whose core damage comes as the Corp scores (synergy 'onScore', CardAI corpTurnCore) and
 * takes the hand size below 0 is a certain hit on a Corp turn that can score (damageClock.ts certainUsesOf), a sure
 * flatline (coreLosesGame, coreStep's test). Short of the game it stays on the hand's odds, as before ("can score" is
 * not "will score": R-D 12-21, option C).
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
      expect(damageClock(b, 'runner')).toBeCloseTo(flatlineWorth(b), 9);
      expect(damageClock(b, 'runner')).toBeGreaterThan(10);
    });
  }, 60_000);

  it('a core hit that leaves the hand size at 0 or more is not the game: not a certain hit (it lands at the chance the Corp scores)', () => {
    read(() => {
      const b = runnerBoard(233, s => {
        s.runner.coreDamage = 3;
      });
      expect(b.runner.handSizeLimit).toBe(2);
      expect(coreLosesGame(b, 1)).toBe(false);
      expect(certainHit(b, b.runner.credits)).toEqual({ hit: 0, left: 0, core: 0 });
      // The hand's odds of a damage card are 0 on this board, so an empty grip dies exactly when the Corp scores from Djupstad's server
      const grid = Object.values(b.corp.servers).find(sv => sv.root.some(c => c.cardCode === '33102' && c.isRezzed))!;
      const odds = scoreOdds(b, 0, { serverId: grid.id });
      expect(odds).toBeGreaterThan(0);
      expect(odds).toBeLessThan(1);
      expect(flatlineOdds(b, 0, true)).toBeCloseTo(odds, 9);
      expect(flatlineOdds(b, 1, true)).toBe(0);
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

  it('Djupstad fires only on a score from its own server: an agenda scorable only in another remote is not certain', () => {
    read(() => {
      const atM233 = runnerBoard(233);
      expect(anyAgendaScorable(atM233, 'remote-1')).toBe(true);
      const b = runnerBoard(233, s => {
        // Djupstad's root holds a rezzed Nico Campaign (an asset: no agenda goes in beside it, rule 8.2.x) and nothing
        // facedown; a facedown card with 4 counters in another remote could be an agenda the Corp scores there
        const asset = createCardInstance(s, '30037');
        asset.isRezzed = true;
        s.corp.servers['remote-1'].root.push(asset);
        const far = createCardInstance(s, '35070');
        far.advancementCounters = 4;
        s.corp.servers['remote-9'] = { id: 'remote-9', name: 'remote-9', isRemote: true, ice: [], root: [far] };
      });
      expect(anyAgendaScorable(b)).toBe(true);
      expect(anyAgendaScorable(b, 'remote-1')).toBe(false);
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

  it('an on-score hit that is not core damage stays on the hand\'s odds: a rezzed Phật Gioan Baotixita is not certain', () => {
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
      expect(certainHit(s, 0)).toEqual({ hit: 0, left: 0, core: 0 });
    });
  });

  it.each([['remote-1', true], ['hq', false]])('a rezzed Djupstad in %s: a score from its server is possible: %s (agendas go in remote roots only, 3.2.1)', (server, can) => {
    read(() => {
      const b = runnerBoard(233, s => {
        const from = Object.values(s.corp.servers).find(sv => sv.root.some(c => c.cardCode === '33102' && c.isRezzed))!;
        if (server === from.id) return;
        const [grid] = from.root.splice(from.root.findIndex(c => c.cardCode === '33102'), 1);
        s.corp.servers[server].root = [grid];
      });
      expect(b.corp.servers[server].root.some(c => c.cardCode === '33102' && c.isRezzed)).toBe(true);
      expect(anyAgendaScorable(b)).toBe(true);
      expect(anyAgendaScorable(b, server)).toBe(can);
      expect(scoreOdds(b, 0, { serverId: server }) > 0).toBe(can);
      expect(certainHit(b, b.runner.credits).hit > 0).toBe(can);
      expect(flatlineOdds(b, 5, true) > 0.5).toBe(can);
    });
  }, 60_000);

  /**
   * move 233 with only agendas of requirement 4 left, a facedown card on `counters` beside Djupstad Grid, and one card of
   * R&D a Seamless Launch (30040, 1 credit: 2 counters on a card not installed this turn), at 4 credits next turn.
   */
  const besideGrid = (counters: number) =>
    runnerBoard(233, s => {
      const root = Object.values(s.corp.servers).find(sv => sv.root.some(c => c.cardCode === '33102'))!.root;
      // Élivágar Bifurcation (2) and Ontological Dependence (0 at this core damage) out: Let Them Dream (4) is what is left
      for (const c of [...s.corp.hq, ...s.corp.rd]) if (['33031', '33096'].includes(c.cardCode)) c.cardCode = '36066';
      const down = s.corp.rd.findIndex(c => c.cardCode === '30037');
      const [card] = s.corp.rd.splice(down < 0 ? 0 : down, 1);
      root.push({ ...card, cardCode: '36066', isRezzed: false, faceUp: false, advancementCounters: counters });
      s.corp.rd[0].cardCode = '30040';
    });
  const gridOf = (b: GameState) => Object.values(b.corp.servers).find(sv => sv.root.some(c => c.cardCode === '33102'))!.id;

  it('a score only a possible Seamless Launch finishes is no certain hit, and flatlineOdds still carries it at its chance', () => {
    read(() => {
      const b = besideGrid(0);
      expect(anyAgendaScorable(b, gridOf(b))).toBe(true);
      expect(anyAgendaScorable(b, gridOf(b), true)).toBe(false);
      expect(certainHit(b, b.runner.credits)).toEqual({ hit: 0, left: 0, core: 0 });
      const odds = scoreOdds(b, lifeGrip(b), { serverId: gridOf(b) });
      expect(odds).toBeGreaterThan(0);
      expect(odds).toBeLessThan(1);
      for (const grip of [0, lifeGrip(b)]) expect(flatlineOdds(b, grip, true), `grip ${grip}`).toBeGreaterThanOrEqual(odds - 1e-9);
      expect(flatlineOdds(b, 0, true)).toBeLessThan(1);
    });
  }, 60_000);

  it('a score plain advances finish stays certain', () => {
    read(() => {
      const b = besideGrid(1);
      expect(anyAgendaScorable(b, gridOf(b), true)).toBe(true);
      expect(certainHit(b, b.runner.credits)).toEqual({ hit: 1, left: 0, core: 1 });
      expect(flatlineOdds(b, lifeGrip(b), true)).toBe(1);
    });
  }, 60_000);
});
