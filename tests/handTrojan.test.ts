import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { iceWorth } from '../src/ai/iceValues';
import { handTrojans } from '../src/ai/keptInstall';
import { asSide } from '../src/ai/pricing';
import { GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, hasKeyword } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * A trojan in the grip while Umbrella ("This breaker can only interact with ice hosting a trojan") is installed opens one
 * rezzed ice in the standing price (keptInstall.ts openedIce). The board: a person's game #147 at Muse's search on turn 6.
 */
const UMBRELLA = '34027';
function atSearch(): GameState {
  const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-147.json', 'utf8'));
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
  for (const m of r.moves.slice(0, 78)) s = executeAction(s, m);
  return s;
}
/** The board after the search takes the program titled `name`. */
function taking(s: GameState, name: string): GameState {
  const a = getLegalActions(s, 'runner').find(x => x.type === 'RESOLVE_PROMPT' && x.choice.kind === 'effect_cards' && x.choice.cardInstanceIds.some(id => cardDef(findCardAnywhere(s, id)!).title === name));
  return executeAction(s, a!);
}
const asked = <T>(s: GameState, side: 'runner' | 'corp', fn: () => T): T => asSide(side, () => inDecision(s, side, fn));
const rezzed = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed));
const noTrojans = (s: GameState): GameState => ({ ...s, runner: { ...s.runner, grip: s.runner.grip.filter(c => !hasKeyword(c, 'trojan')) } });

describe('a trojan in the grip with Umbrella installed', () => {
  it('makes the search worth more for Umbrella than for one more trojan', () => {
    const s = atSearch();
    const umbrella = taking(s, 'Umbrella');
    const slap = taking(s, 'Slap Vandal');
    expect(asked(s, 'runner', () => evaluate(umbrella, 'runner'))).toBeGreaterThan(asked(s, 'runner', () => evaluate(slap, 'runner')));
  });

  it('lowers one rezzed ice at most for each trojan, and none without Umbrella', () => {
    const s = structuredClone(taking(atSearch(), 'Umbrella'));
    const lowered = (b: GameState) => {
      const bare = noTrojans(b);
      return asked(b, 'runner', () => rezzed(b).filter(i => iceWorth(bare, i, 'runner') - iceWorth(b, i, 'runner') > 0.5).length);
    };
    const held = asked(s, 'runner', () => handTrojans(s).length);
    expect(held).toBeGreaterThan(0);
    expect(lowered(s)).toBeGreaterThan(0);
    expect(lowered(s)).toBeLessThanOrEqual(held);
    const without = structuredClone(s);
    without.runner.rig.programs = without.runner.rig.programs.filter(c => c.cardCode !== UMBRELLA);
    expect(asked(without, 'runner', () => handTrojans(without))).toEqual([]);
  });

  it("is not read in the Corp's decision: the grip is hidden from it", () => {
    const s = taking(atSearch(), 'Umbrella');
    expect(asked(s, 'corp', () => handTrojans(s))).toEqual([]);
  });
});
