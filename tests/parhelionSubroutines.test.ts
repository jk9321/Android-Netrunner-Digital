import { describe, expect, it } from 'vitest';
import { BLOCK, knownSubroutineCost, subroutineBlocks, subroutineFacts } from '../src/ai/subroutineCosts';
import { turnReach } from '../src/ai/corp/hold';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { clickRate } from '../src/ai/valueModel';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

const BLOOP = '33098'; // Code Gate - Harmonic
const PULSE = '33099'; // Code Gate - Harmonic
const AGENDA = '30044'; // Longevity Serum: a System Gateway agenda in the root, so the remote has something to breach

const PULSE_LOSS = 'The Runner loses 1 [credit] for each rezzed piece of harmonic ice.';
const PULSE_END = 'End the run unless the Runner spends [click].';
const ANVIL_GAIN = 'Gain 1 [credit]. The Runner loses 1 [credit].';
const ANVIL_TRASH = 'The Runner trashes 1 of their installed cards.';

/**
 * ai-set-parhelion: the six Parhelion ice subroutine sentences runs.ts did not read (Pulse, Vampyronassa, Unsmiling
 * Tsarevna, Anvil). Rough prices under the new-set rule; the facts are the printed text's.
 */
describe('Parhelion subroutine facts', () => {
  it('reads each sentence', () => {
    expect(subroutineFacts(PULSE_LOSS)).toEqual({ does: [{ kind: 'runnerLosesCredits', n: 1, per: 'rezzedHarmonic' }] });
    expect(subroutineFacts(PULSE_END)).toEqual({ does: [{ kind: 'endRun' }], unless: { clicks: 1 } });
    expect(subroutineFacts('You may draw 1 or 2 cards.')).toEqual({ does: [{ kind: 'corpSide', text: 'you may draw 1 or 2 cards' }] });
    expect(subroutineFacts('You may draw 2 cards.')).toEqual({ does: [{ kind: 'corpSide', text: 'you may draw 2 cards' }] });
    expect(subroutineFacts(ANVIL_GAIN)).toEqual({ does: [{ kind: 'corpGainsCredits', n: 1 }, { kind: 'runnerLosesCredits', n: 1 }] });
    expect(subroutineFacts(ANVIL_TRASH)).toEqual({ does: [{ kind: 'runnerTrashesInstalled' }] });
  });
});

describe('Parhelion subroutine prices', () => {
  it("Pulse's loss counts each rezzed harmonic ice, its host at least", () => {
    const s = newGame(3);
    s.runner.credits = 10;
    const one = asSide('runner', () => knownSubroutineCost(s, PULSE_LOSS))!;
    // A priced board is frozen (RULE-NO-MUTATE-AFTER-LEGALITY): the ice goes on a copy
    const t = structuredClone(s);
    installIceForTest(t, PULSE, 'remote1', true);
    installIceForTest(t, BLOOP, 'remote2', true);
    installIceForTest(t, BLOOP, 'remote3', false);
    const two = asSide('runner', () => knownSubroutineCost(t, PULSE_LOSS))!;
    expect(one).toBeGreaterThan(0);
    expect(two).toBeGreaterThan(one);
    expect(two).toBe(asSide('runner', () => knownSubroutineCost(t, 'The Runner loses 2 [credit].')));
  });

  it("Pulse's end: a click while the Runner has one on its turn, else the run ends", () => {
    const s = newGame(3);
    startRunnerTurn(s);
    s.runner.clicks = 2;
    expect(asSide('runner', () => knownSubroutineCost(s, PULSE_END))).toBe(clickRate());
    expect(subroutineBlocks(s, PULSE_END)).toBe(false);
    const none = structuredClone(s);
    none.runner.clicks = 0;
    expect(asSide('runner', () => knownSubroutineCost(none, PULSE_END))).toBe(BLOCK);
    expect(subroutineBlocks(none, PULSE_END)).toBe(true);
  });

  it("Anvil's trash is the Runner's cheapest card, nothing with an empty rig", () => {
    const s = newGame(3);
    const empty = structuredClone(s);
    empty.runner.rig = { ...empty.runner.rig, programs: [], hardware: [], resources: [] };
    expect(asSide('runner', () => knownSubroutineCost(empty, ANVIL_TRASH))).toBe(0);
    expect(subroutineBlocks(empty, ANVIL_TRASH)).toBe(false);
  });
});

describe("Pulse's click in the walk", () => {
  // Pulse alone and rezzed on a remote, the Runner with no breakers: its first subroutine takes a credit, its second
  // ends the run unless the Runner spends a click, which it has (its turn's clicks after the run's own)
  it('the Runner spends a click and reaches the breach', () => {
    const s = newGame(3);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.credits = 5;
    installIceForTest(s, PULSE, 'remote1', true);
    installCorpForTest(s, AGENDA, 'remote1');
    startRunnerTurn(s);
    const reach = asSide('corp', () => inDecision(s, 'corp', () => turnReach(s, ['remote1'], [[]])));
    expect(reach.reaches).toBe(true);
  });
});
