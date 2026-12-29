/**
 * F230: an unrezzed ice is read with every counter it places on itself as it is rezzed (IceScript.countersOnRez), its
 * kind included: Envelopment's 4 power counters and Echo's 1 are each an "[subroutine] End the run." (rules 8.1.2e, 9.8.3).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { findCardAnywhere, getCardScript, type GameState } from '../src/core';
import { counters } from '../src/core/engine/cardEffects';
import { iceSubroutines } from '../src/core/engine/ice';
import '../src/ai';
import { rezzedOn } from '../src/ai/runner/walkWorth';
import { iceCost } from '../src/ai/iceCosts';
import { unknownRoutePrice } from '../src/ai/unseenIce';
import { turnReach } from '../src/ai/corp/hold';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { locked } from '../src/ai/simpleCorp';
import { asRezzed, plannedSubroutines } from '../src/ai/subroutineCosts';
import { installCorpForTest, installIceForTest, newGame, rezForTest, run, startRunnerTurn } from './helpers';

const ENVELOPMENT = '33060';
const ECHO = '33035';
const AGENDA = '30044';
const ETR = 'End the run.';

const cardOf = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const labels = (s: GameState, id: string) => plannedSubroutines(s, asRezzed(s, cardOf(s, id))).map(x => x.label);

/** An agenda in remote1 behind this ice, unrezzed, on the Corp's turn; the Runner has no rig. */
function remote(code: string): { s: GameState; id: string } {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  const id = installIceForTest(s, code, 'remote1', false);
  installCorpForTest(s, AGENDA, 'remote1');
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.corp.clicks = 3;
  s.corp.credits = 10;
  return { s, id };
}

/** The same question with this ice's rez counters left out of its script. */
function without<T>(code: string, f: () => T): T {
  const spy = vi.spyOn(getCardScript(code)!.ice!, 'countersOnRez').mockReturnValue({ kind: 'power', count: 0 });
  try {
    return f();
  } finally {
    spy.mockRestore();
  }
}

describe('F230: the counters an ice places on itself as it is rezzed', () => {
  it.each([
    [ENVELOPMENT, 4, [ETR, ETR, ETR, ETR, 'Trash this ice.']],
    [ECHO, 1, [ETR]],
  ])('%s: the read matches the engine played forward', (code, count, subs) => {
    const { s, id } = remote(code);
    const read = asRezzed(s, cardOf(s, id));
    startRunnerTurn(s);
    const t = rezForTest(run(structuredClone(s), 'remote1'), id);
    expect(counters(cardOf(t, id), 'power')).toBe(count);
    expect(iceSubroutines(t, cardOf(t, id)).map(x => x.label)).toEqual(subs);
    expect(counters(read, 'power')).toBe(count);
    expect(read.advancementCounters).toBe(0);
    expect(labels(s, id)).toEqual(subs);
    expect(counters(cardOf(s, id), 'power')).toBe(0); // the board is not written
  });

  it('counters it already hosts stay; a rezzed one is itself; an asked advancement count is not a power count', () => {
    const { s, id } = remote(ENVELOPMENT);
    cardOf(s, id).tokens.power = 2;
    expect(counters(asRezzed(s, cardOf(s, id)), 'power')).toBe(6);
    const asked = asRezzed(s, cardOf(s, id), 3);
    expect([asked.advancementCounters, counters(asked, 'power')]).toEqual([3, 6]);
    cardOf(s, id).isRezzed = true;
    expect(asRezzed(s, cardOf(s, id))).toBe(cardOf(s, id));
    expect(counters(asRezzed(s, cardOf(s, id), 3), 'power')).toBe(2);
  });

  it.each([ENVELOPMENT, ECHO])('%s: a Runner with no breaker does not reach the agenda behind it once it is rezzed', code => {
    const { s, id } = remote(code);
    const reach = () => {
      const at = structuredClone(s); // answers are cached per state
      return asSide('corp', () => inDecision(at, 'corp', () => turnReach(at, ['remote1'], [[id]]).reaches));
    };
    expect(reach()).toBe(false);
    expect(without(code, reach)).toBe(true);
  });

  it('I Ship It 700267, move 190: the remote behind an unrezzed Envelopment holds, so the agenda in HQ may be installed', () => {
    const s = JSON.parse(readFileSync('tests/fixtures/f230/ob-700267-m190.json', 'utf8')) as GameState;
    const holds = () => {
      const at = structuredClone(s); // answers are cached per state
      return asSide('corp', () => inDecision(at, 'corp', () => locked(at, at.corp.servers['remote-1'])));
    };
    expect(holds()).toBe(true);
    expect(without(ENVELOPMENT, holds)).toBe(false);
  });

  it('the Runner prices an unseen Envelopment as unseen ice, the chance to get past it with the counters it is rezzed with, and reads one it has seen with its counters', () => {
    const { s, id } = remote(ENVELOPMENT);
    startRunnerTurn(s);
    const price = () => {
      const at = structuredClone(s); // answers are cached per state
      return asSide('runner', () => ({ cost: iceCost(at, cardOf(at, id)), chance: unknownRoutePrice(at, [cardOf(at, id)], at.runner.credits).chance }));
    };
    const bare = without(ENVELOPMENT, price);
    expect(price().cost).toEqual(bare.cost);
    // "When you rez this ice, place 4 power counters on it": each is an "End the run." it has when it is met, and without them it only trashes itself
    expect(price().chance).toBeLessThan(bare.chance);
    cardOf(s, id).runnerKnows = true;
    expect(counters(rezzedOn(s, [id]).remote1.ice[0], 'power')).toBe(4);
  });
});
