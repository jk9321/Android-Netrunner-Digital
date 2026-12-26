import { describe, expect, it } from 'vitest';
import { availableCredits, breakerScript, cardDef, createCardInstance, executeAction, getCardScript, GameAction, GameState, scriptedCardCodes } from '../src/core';
import { CARDS } from '../src/ai/cards';
import { EncounterPanel } from '../src/ui/components/EncounterPanel';
import { creditsForBreaker, planBreakerEncounter, serverRunPreview } from '../src/ui/encounterPlan';
import { installIceForTest, installProgramForTest, newGame, runIntoFirstIce } from './helpers';
import { renderAs } from './seatHelpers';

// "Break all" plays a whole sequence of paid abilities, so its plan must fit every limit a later step meets: a cost that
// can't be paid, or a restriction such as "only once per encounter", means the ability can't be used (CR 1.16.1, 1.16.1c).

const PROPELLER = '33027';
const SLAP_VANDAL = '34026';
const PENROSE = '26089';
const CLEAVER = '30006';
const MANTLE = '26088';
const MAYFLY = '30032';
const PALISADE = '30072'; // barrier, strength 2, 1 subroutine
const PHAROS = '30063'; // barrier, strength 5, 3 subroutines
const BRAN = '30039'; // barrier, strength 6, 3 subroutines
const DIVINER = '30046'; // code gate, strength 3
const BUMI = '35041'; // sentry, strength 3, 2 subroutines
const AKHET = '26123'; // at 3 counters: only 1 printed subroutine can be broken
const GOLD_FARMER = '26116'; // barrier: lose 1 credit for each printed subroutine broken

function encounter(iceCode: string, breakerCode: string, setUp: (s: GameState) => void = () => {}): GameState {
  const s = newGame();
  const iceId = installIceForTest(s, iceCode, 'hq');
  const id = installProgramForTest(s, breakerCode);
  const breaker = s.runner.rig.programs.find(c => c.instanceId === id)!;
  if (getCardScript(breakerCode)?.installsOnIce) {
    breaker.hostedOnId = iceId;
    s.corp.servers.hq.ice[0].hostedCardIds = [id];
  }
  s.runner.credits = 20;
  setUp(s);
  return runIntoFirstIce(s, 'hq');
}
const parts = (s: GameState) => ({ ice: s.corp.servers.hq.ice[0], breaker: s.runner.rig.programs[0] });
const planOf = (s: GameState, indices?: number[]) => planBreakerEncounter(s, parts(s).ice, parts(s).breaker, indices)!;
const textOf = (s: GameState) => renderAs(s, 'runner', seat => <EncounterPanel state={seat.state} onAction={() => {}} />).replace(/<[^>]+>/g, '');

describe('Break all: Propeller’s hosted power counters', () => {
  const withCounters = (n: number) => encounter(PHAROS, PROPELLER, s => (s.runner.rig.programs[0].tokens.power = n));

  it('names the counters the boosts spend beside the credits', () => {
    const s = withCounters(4); // strength 5 v Propeller's: each counter gives +2
    const plan = planOf(s);
    expect(plan.boostCounters).toEqual({ type: 'power', count: plan.boostsNeeded });
    expect(plan.totalCredits).toBe(3);
    expect(textOf(s)).toContain(`Boost + Break all (${plan.boostsNeeded} power + 3credit)`);
  });

  it('is not offered with too few counters, and says why', () => {
    const need = planOf(withCounters(4)).boostsNeeded;
    const s = withCounters(need - 1);
    expect(planOf(s).totalCredits).toBe(Infinity);
    expect(planOf(s).canBoostToMatch).toBe(false);
    const text = textOf(s);
    expect(text).not.toContain('Break all (');
    expect(text).not.toContain('Boost to match');
    expect(text).toContain(`(${need - 1} left)`);
  });

  it('the Run button’s summary does not spend the same counters on two pieces of ice', () => {
    const s = newGame();
    installIceForTest(s, PHAROS, 'hq');
    installIceForTest(s, PHAROS, 'hq');
    installProgramForTest(s, PROPELLER);
    s.runner.credits = 20;
    const need = planOf(s).boostsNeeded;
    s.runner.rig.programs[0].tokens.power = need;
    expect(serverRunPreview(s, s.corp.servers.hq, false)).toContain('Not enough hosted counters for all of it');
    s.runner.rig.programs[0].tokens.power = 2 * need;
    expect(serverRunPreview(s, s.corp.servers.hq, false)).toContain('Rezzed total: 6c');
  });
});

describe('Break all: Slap Vandal’s one use an encounter', () => {
  const s = encounter(PHAROS, SLAP_VANDAL);
  // Slap Vandal has no strength ability: the ice is brought down to it
  s.activeRun!.encounter!.iceStrengthModifier = -9;

  it('offers no Break all on ice with 3 subroutines, but breaks the 1 picked', () => {
    expect(planOf(s).breakLimit).toEqual({ count: 1, oncePerEncounter: true });
    const text = textOf(s);
    expect(text).not.toContain('Break all (');
    expect(text).toContain('Select up to 1 sub (one use per encounter)');
    expect(planOf(s, [1]).breakLimit).toBeNull();
    expect(planOf(s, [1]).totalCredits).toBe(1);
  });

  it('after its use, says it is spent', () => {
    const used = executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: parts(s).breaker.instanceId, subroutineIndices: [0] });
    expect(textOf(used)).toContain('Use Slap Vandal only once per encounter');
  });

  it('the AI’s entry and the script agree on every breaker’s uses per encounter', () => {
    for (const code of scriptedCardCodes()) {
      expect(getCardScript(code)?.breaker?.breakUsesPerEncounter, code).toBe(CARDS[code]?.runFacts?.breaker?.breaksPerEncounter);
    }
  });
});

describe('Break all: other limits a later step meets', () => {
  it('the ice’s own break limit (Akhet at 3 counters)', () => {
    const s = encounter(AKHET, CLEAVER, g => (g.corp.servers.hq.ice[0].advancementCounters = 3));
    expect(planOf(s).breakLimit).toEqual({ count: 1, oncePerEncounter: false });
    expect(textOf(s)).toContain('Select up to 1 sub (limit per encounter)');
  });

  it('strength bought only with stealth credits (Penrose)', () => {
    const s = encounter(DIVINER, PENROSE);
    s.activeRun!.encounter!.iceStrengthModifier = 3;
    expect(planOf(s).strGap).toBeGreaterThan(0);
    expect(textOf(s)).toContain('from stealth cards (have 0c)');
  });

  it('credits only programs may use count (Mantle)', () => {
    const s = encounter(PALISADE, CLEAVER, g => {
      installProgramForTest(g, MANTLE);
      g.runner.rig.programs[1].tokens.credit = 1;
      g.runner.credits = 0;
    });
    // The turn's start is skipped by the helper, so the recurring credit is the one placed here
    expect(availableCredits(s, 'runner')).toBe(0);
    expect(creditsForBreaker(s, parts(s).breaker)).toBe(1);
    expect(textOf(s)).toContain('Break subroutine (1credit)');
  });

  it('credits lost between two breaks (Gold Farmer)', () => {
    const at = (credits: number) => encounter(GOLD_FARMER, MAYFLY, g => (g.runner.credits = credits));
    const plan = planOf(at(20));
    expect(plan.lostCredits).toBe(2);
    expect(plan.creditsNeeded).toBe(plan.totalCredits + 1);
    expect(textOf(at(plan.totalCredits))).not.toContain('Break all (');
    expect(textOf(at(plan.creditsNeeded))).toContain('Break all (');
  });
});

describe('Break all: the engine accepts every step of every breaker’s plan', () => {
  const ICE = [PALISADE, PHAROS, BRAN, DIVINER, BUMI, AKHET, GOLD_FARMER, '34126', '26058', '30074'];
  const breakers = scriptedCardCodes().filter(code => getCardScript(code)?.breaker && cardDef(createCardInstance(newGame(), code)).type_code === 'program');

  it.each(breakers.map(code => [cardDef(createCardInstance(newGame(), code)).title, code]))('%s', (_title, code) => {
    for (const iceCode of ICE) {
      for (const tokens of [0, 1, 4]) {
        const start = encounter(iceCode, code, s => {
          s.runner.rig.programs[0].tokens = { power: tokens, virus: tokens };
          s.corp.servers.hq.ice[0].advancementCounters = tokens;
        });
        if (start.pendingPrompts.length > 0 || !start.activeRun?.encounter) continue;
        const plan = planOf(start);
        if (!Number.isFinite(plan.totalCredits)) continue;
        const id = parts(start).breaker.instanceId;
        const steps: GameAction[] = [
          ...Array.from({ length: plan.boostsNeeded }, () => ({ type: 'BOOST_BREAKER' as const, player: 'runner' as const, breakerInstanceId: id })),
          ...plan.breakSteps.map(subroutineIndices => ({ type: 'BREAK_SUBROUTINE' as const, player: 'runner' as const, breakerInstanceId: id, subroutineIndices })),
        ];
        let s = structuredClone(start);
        s.runner.credits = plan.creditsNeeded; // exactly enough
        for (const step of steps) {
          if (s.pendingPrompts.length > 0) break; // the player answers first (Umbrella's draw)
          s = executeAction(s, step);
        }
        if (s.pendingPrompts.length > 0) continue;
        expect(s.activeRun!.encounter!.broken.every(Boolean), `${iceCode} ${tokens}`).toBe(true);
      }
    }
    expect(breakerScript(createCardInstance(newGame(), code))).toBeDefined();
  });
});
