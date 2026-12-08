// Trickster Taka: "You can spend hosted credits to use programs during runs." Rules 1.10.4b: such credits are spent as
// if in the pool for the specified actions or abilities; 1.10.4d and 9.1.6: paying an optional cost of a program's
// ability is using that program. So Taka pays every program cost during a run, not only break and boost abilities
// (abilityPurpose in engine/cardEffects.ts).
import { describe, expect, it } from 'vitest';
import { createCardInstance, findCardAnywhere, GameState } from '../src/core';
import { getCardScript } from '../src/core/scripts';
import { counters } from '../src/core/engine/cardEffects';
import { answer, cont, installCorpForTest, installIceForTest, keepGoing, newGame, run, useAbility } from './helpers';

const TAKA = '26009';
const AFTERIMAGE = '26079';
const PHYSARUM = '34082';
const BAKER = '36015';
const LAMPADES = '36005';
const TITHE = '30073'; // sentry, 2 subroutines
const REGOLITH = '30071'; // asset, printed rez cost 2

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const source = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return p && 'source' in p ? p.source : undefined;
};
function rig(s: GameState, code: string, kind: 'programs' | 'resources', setup?: (c: ReturnType<typeof createCardInstance>) => void): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  setup?.(c);
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
/** A board with Trickster Taka holding `credits` and an empty credit pool. */
function takaBoard(credits: number): [GameState, string] {
  const s = newGame();
  const taka = rig(s, TAKA, 'resources', c => (c.tokens.credit = credits));
  return [s, taka];
}

describe("Trickster Taka's credits pay any program's costs during a run (1.10.4b, 1.10.4d, 9.1.6)", () => {
  it('Afterimage: the stealth bypass is offered and paid from Taka alone', () => {
    let [s, taka] = takaBoard(2);
    installIceForTest(s, TITHE, 'hq');
    rig(s, AFTERIMAGE, 'programs');
    s = cont(run(s, 'hq'));
    s.runner.credits = 0;
    expect(source(s)).toMatchObject({ cardCode: AFTERIMAGE, step: 'bypass' });
    s = choose(s, 'yes');
    expect(counters(card(s, taka), 'credit')).toBe(0);
    expect(s.activeRun?.encounter).toBeFalsy();
  });

  it('Physarum Entangler: the bypass (1 per subroutine) is offered and paid from Taka with an empty pool', () => {
    let [s, taka] = takaBoard(2);
    const ice = installIceForTest(s, TITHE, 'hq');
    rig(s, PHYSARUM, 'programs', c => (c.hostedOnId = ice));
    s = run(s, 'hq');
    s.runner.credits = 0;
    s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: PHYSARUM, step: 'bypass' });
    s = choose(s, 'yes');
    expect(counters(card(s, taka), 'credit')).toBe(0);
    expect(s.activeRun?.encounter).toBeFalsy();
  });

  it("Baker: the redirect to HQ is offered and paid from Taka's credit", () => {
    let [s, taka] = takaBoard(1);
    const baker = rig(s, BAKER, 'programs');
    s.activePlayer = 'runner';
    s.runner.clicks = 4;
    s.runner.credits = 0;
    s = useAbility(s, 'runner', baker);
    for (let i = 0; i < 6 && !source(s); i++) s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: BAKER, step: 'redirect' });
    s = choose(s, 'hq');
    expect(counters(card(s, taka), 'credit')).toBe(0);
    expect(s.runsThisTurn.at(-1)?.server).toBe('hq');
  });

  it("Lampades: trashing an accessed card for its printed cost can be paid from Taka", () => {
    let [s, taka] = takaBoard(2);
    installCorpForTest(s, REGOLITH, 'remote-1');
    const lampades = rig(s, LAMPADES, 'programs', c => (c.tokens.power = 3));
    s = run(s, 'remote-1');
    s.runner.credits = 0;
    const ability = getCardScript(LAMPADES)!.accessAbility!;
    const accessed = s.corp.servers['remote-1'].root[0];
    const ctx = { state: s, card: card(s, lampades), side: 'runner' as const };
    expect(ability.canUse!(ctx as never, accessed)).toBe(true);
    ability.use(ctx as never, accessed);
    expect(counters(card(s, taka), 'credit')).toBe(0);
  });

  it('outside a run Taka pays nothing: no Lampades trash with an empty pool', () => {
    const [s] = takaBoard(2);
    const lampades = rig(s, LAMPADES, 'programs', c => (c.tokens.power = 3));
    installCorpForTest(s, REGOLITH, 'remote-1');
    s.runner.credits = 0;
    const accessed = s.corp.servers['remote-1'].root[0];
    expect(getCardScript(LAMPADES)!.accessAbility!.canUse!({ state: s, card: card(s, lampades), side: 'runner' } as never, accessed)).toBe(false);
  });
});
