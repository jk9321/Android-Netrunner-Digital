/**
 * A card's tag clear in the basic clear's place (R-440). Where the Runner picks the basic action "[click], 2[credit]: Remove
 * 1 tag" (rules 5.2.7g), a card ability that clears the tag on a better board is played instead (runner/core.ts decide,
 * runnerAI.ts clearInstead): Vic ("Once per turn -> [click], 1[credit]: Draw 1 card and remove 1 tag") is a credit cheaper
 * and a card better. Only that place: a clear the Runner would not otherwise make is scored as any move (its board, the
 * free-action cut), so it displaces nothing else, and REMOVE_TAG keeps its flat (the L-48 debt plan.runnerDebts.tag).
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import '../src/ai';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { STEAL } from '../src/ai/runner/stealLine';
import { RUNNER_TERMS } from '../src/ai/runner/terms';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, isLegalAction } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { inDecision } from '../src/ai/handValues';
import { newGame, startRunnerTurn } from './helpers';

const NO_FREE_LUNCH = '33020';
type Recorded = { seed: number; corp: string; runner: string; moves: GameAction[] };
const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;

/** The recorded board after its moves (the first `upTo`), and a Runner agent that watched every board on the way (its memory). */
function recorded(name: string, upTo?: number): { s: GameState; ai: HeuristicRunnerAI } {
  const g = JSON.parse(readFileSync(new URL(`./fixtures/r440/${name}.json`, import.meta.url), 'utf8')) as Recorded;
  const ai = createAgent('runner') as HeuristicRunnerAI;
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of g.moves.slice(0, upTo)) {
    ai.observe(s);
    s = executeAction(s, m);
  }
  ai.observe(s);
  return { s, ai };
}
const title = (s: GameState, a: GameAction) => ('cardInstanceId' in a && a.cardInstanceId ? cardDef(findCardAnywhere(s, a.cardInstanceId)!).title : '');
const flatOf = (s: GameState) => (s.runner.rig.resources.length > 0 ? RUNNER_TERMS.tagRemovalResource : RUNNER_TERMS.tagRemovalNoResource);

const isVic = (s: GameState, a: GameAction) => a.type === 'USE_ABILITY' && title(s, a).startsWith('Virtual Intelligence');

const { deals } = STEAL;
afterEach(() => { STEAL.deals = deals; });

describe('R-440: a card clear goes in the basic clear\'s place, and nowhere else', () => {
  // Deck-pass positions vic-clears-tag-1 (700394 #19: T1, 3 clicks, 11 credits, 1 tag) and -2 (700289 #188: T10, 4 clicks,
  // 7 credits, 1 tag): the ranking's pick is REMOVE_TAG; Vic's clear is played in its place
  // On 700394 Clean Getaway goes first and the clear after it, in the same turn
  for (const [name, first] of [['vic-700394', false], ['vic-700289', true]] as const) {
    it(`${name}: REMOVE_TAG stays the flat; the agent clears with Vic, never the basic action, and its turn goes on legally`, () => {
      // The pick is the ranking's: a steal line (runner/stealLine.ts) would run remote-1 first on vic-700289
      STEAL.deals = 0;
      const { s, ai } = recorded(name);
      expect(s.runner.tags).toBeGreaterThan(0);
      const ranked = ai.rankMainActions(structuredClone(s));
      expect(ranked.find(r => r.action.type === 'REMOVE_TAG')!.score).toBe(flatOf(s));
      let at = structuredClone(s);
      const pick = ai.chooseAction(at);
      expect(isVic(at, pick)).toBe(first);
      const clears: boolean[] = [];
      // The rest of the turn (the turn planner's kept line no longer meets its position after the swap): every pick legal
      const turn = at.turnNumber;
      for (let k = 0, a = pick; k < 40 && at.turnNumber === turn && !at.winner && a.type !== 'END_TURN'; k++) {
        expect(isLegalAction(at, a), JSON.stringify(a)).toBe(true);
        if (a.type === 'REMOVE_TAG' || isVic(at, a)) clears.push(isVic(at, a));
        at = executeAction(at, a);
        if (at.turnNumber !== turn || at.winner || getLegalActions(at, 'runner').length === 0) break;
        a = ai.chooseAction(structuredClone(at));
      }
      expect(clears).toEqual([true]);
      expect(at.runner.tags).toBe(s.runner.tags - 1);
    });
  }

  // (Ribbon Factory 700378 #158 stood here: with the breakers paid once with the ice they open, iceValues.ts paidOnIce, the
  // Runner clears with Vic there and runs R&D by Bahia Bands after it)
  it('Vic 700289 #35 (T3, 2 clicks, 11 credits, 1 tag): no basic clear picked, so Vic\'s clear displaces no run', () => {
    const { s, ai } = recorded('vic-700289', 35);
    expect(s.runner.tags).toBe(1);
    expect(getLegalActions(s, 'runner').some(a => isVic(s, a))).toBe(true);
    expect(ai.chooseAction(structuredClone(s)).type).toBe('INITIATE_RUN');
  });

  it('No Free Lunch\'s clear (no click) keeps the free-action cut in the ranking, and REMOVE_TAG its flat', () => {
    const s = newGame(3);
    startRunnerTurn(s);
    const nfl = createCardInstance(s, NO_FREE_LUNCH);
    s.runner.rig.resources.push(nfl);
    s.runner.tags = 1;
    s.runner.credits = 5;
    const ai = createAgent('runner') as HeuristicRunnerAI;
    ai.observe(s);
    const ranked = ai.rankMainActions(structuredClone(s));
    expect(ranked.find(r => r.action.type === 'REMOVE_TAG')!.score).toBe(RUNNER_TERMS.tagRemovalResource);
    const clear = ranked.find(r => r.action.type === 'USE_ABILITY' && r.action.cardInstanceId === nfl.instanceId && executeAction(structuredClone(s), r.action).runner.tags === 0)!;
    // Scored as any free move: its board's difference, cut where that does not improve the board (no flat of its own)
    expect(clear.score).toBe(-Infinity);
  });

  /** A starter game on the Runner's turn, 1 tag, No Free Lunch installed ("[trash]: Gain 3[credit]" / "[trash]: Remove 1 tag"). */
  const nflBoard = (credits: number) => {
    const s = newGame(3);
    startRunnerTurn(s);
    s.id = `r440-nfl-${credits}`;
    const nfl = createCardInstance(s, NO_FREE_LUNCH);
    s.runner.rig.resources.push(nfl);
    s.runner.tags = 1;
    s.runner.credits = credits;
    const ai = createAgent('runner') as HeuristicRunnerAI;
    ai.observe(s);
    const clear = (): GameAction | undefined => inDecision(s, 'runner', () => ai['clearInstead'](s, getLegalActions(s, 'runner')));
    return { s, nfl, clear };
  };

  it('a dearer card clear leaves the basic in place: at 30 credits trashing No Free Lunch is worth more than 2 credits', () => {
    expect(nflBoard(30).clear()).toBeUndefined();
  });

  it('only an ability that clears a tag goes in the basic\'s place: at 2 credits No Free Lunch\'s 3 credits is the better board, its clear is played', () => {
    const { nfl, clear } = nflBoard(2);
    expect(clear()).toEqual({ type: 'USE_ABILITY', player: 'runner', cardInstanceId: nfl.instanceId, abilityIndex: 1 });
  });
});

