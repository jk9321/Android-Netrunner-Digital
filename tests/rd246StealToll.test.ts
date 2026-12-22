/**
 * R-246/R-247 (brief netrunner-ai/runner-rework/briefs/rd-246-steal-toll.md rev 1; red team
 * adversarial/2026-12-04-parhelion-ai findings 1-2 and adversarial/2026-12-04-rd-246-steal-toll findings 1-3): damage
 * another Corp card adds to a steal or a trash, read by the steal's owner (accessPrices.ts stealHit) and the trash's owner
 * (trashHit), and the Thule prompt answered on the whole pending hit (accessAnswer, tollPays).
 * Rules (Comprehensive Rules v26.03): 10.4.4 (damage past the grip flatlines), 1.17.3d (an accessed agenda must be
 * stolen), 10.3.1a and c (a winning steal ends the game before "when stolen" abilities), 1.16.11b ("unless" costs),
 * 1.16.1 (a cost not payable in full cannot be paid), 9.2.8d (the Corp orders its own pending abilities), 1.19.2 and
 * 7.1.5 (a trash is optional), 9.3.2b ("the first time each turn" counts in play or not).
 */
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameAction, GameState, actingSide, activePrompt, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { TOLL_OPTIONS, serverValue } from '../src/ai/breachWorth';
import { accessSteal, accessTrash, stealHit, type BreachPurse } from '../src/ai/accessPrices';
import { ABILITY_ORDER_STEP } from '../src/core/engine/triggers';
import { installCorpForTest, newGame, setIdentity, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const THULE = '33095'; // Thule Subsea: 1 core damage on a steal unless the Runner spends a click and 2 credits
const PHAT = '35051'; // Phật Gioan Baotixita: the turn's first score or steal, 1 net plus up to 2 power counters
const HA = '33122'; // Hostile Architecture: the first trash of an installed Corp card each turn, 2 meat
const AGENDA = '30044'; // Longevity Serum, 2 points, no steal damage
const REGOLITH = '30071'; // Regolith Mining License: a trash worth its 3 credits with credits on it

/** A Runner turn with no rig and `grip` cards, an empty stack (no draws), HQ moved into R&D. */
function board(grip: number, clicks: number, credits: number): GameState {
  const s = newGame(3);
  s.stops = { corp: 'ai', runner: 'ai' };
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.stack.push(...s.runner.grip.splice(grip));
  s.runner.stack = [];
  s.corp.rd.push(...s.corp.hq.splice(0));
  startRunnerTurn(s);
  s.runner.clicks = clicks;
  s.runner.credits = credits;
  return s;
}
const phat = (s: GameState, counters: number, server = 'remote2') => {
  const id = installCorpForTest(s, PHAT, server, true);
  findCardAnywhere(s, id)!.tokens = { power: counters };
  return id;
};
/** The rest of the Runner's turn played by both normal agents. */
function playTurn(s0: GameState, first?: GameAction): GameState {
  const corp = createAgent('corp');
  const runner = createAgent('runner');
  let s = first ? executeAction(s0, first) : s0;
  for (let i = 0; i < 80 && !s.winner && s.turnNumber === s0.turnNumber && s.activePlayer === 'runner'; i++) {
    const p = activePrompt(s);
    const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
    s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)));
  }
  return s;
}
/** Runs `server` by hand (every window passed, every prompt's first answer) to the first prompt `stop` accepts. */
function runTo(s0: GameState, server: string, stop: (s: GameState) => boolean): GameState {
  let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
  for (let i = 0; i < 60 && s.activeRun && !stop(s); i++) {
    const legal = getLegalActions(s, actingSide(s)!);
    s = executeAction(s, activePrompt(s) ? legal.find(x => x.type === 'RESOLVE_PROMPT')! : legal.find(x => (x.type === 'PASS' && !(x as { restOfRun?: boolean }).restOfRun) || x.type === 'CONTINUE_RUN')!);
  }
  return s;
}
const thulePrompt = (s: GameState) => {
  const p = activePrompt(s);
  // X-05: not the Corp's order question (Thule + Phật both ask on the steal, rules 9.2.8d); runTo answers it with option 0
  return p?.kind === 'effect_choice' && p.source.cardCode === THULE && p.source.step !== ABILITY_ORDER_STEP;
};
const answer = (s: GameState) => (createAgent('runner', 'normal').chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>).choice;
const value = (s: GameState, server: string, extra = 0) => inDecision(s, 'runner', () => serverValue(s, server, extra));

describe('R-246: Thule Subsea (parhelion red team #1)', () => {
  it('the engine asks the toll with the ids the answer reads (TOLL_OPTIONS)', () => {
    const s = board(3, 3, 8);
    setIdentity(s, 'corp', THULE);
    installCorpForTest(s, AGENDA, 'remote1');
    const at = runTo(s, 'remote1', thulePrompt);
    const p = activePrompt(at);
    expect(p?.kind === 'effect_choice' && p.options.map(o => o.id).sort()).toEqual([...TOLL_OPTIONS].sort());
  });

  it('empty grip: with 1 click, or 2 clicks and 1 credit, the Runner AI is not flatlined by a steal', () => {
    for (const [clicks, credits] of [[1, 8], [2, 1]] as const) {
      const s = board(0, clicks, credits);
      setIdentity(s, 'corp', THULE);
      installCorpForTest(s, AGENDA, 'remote1');
      const end = playTurn(s);
      expect(end.winner, `${clicks} clicks, ${credits} credits`).not.toBe('corp');
    }
  });

  it("empty grip: a remote agenda reads the flatline when the toll can't be paid, and the toll's price when it can", () => {
    const at = (credits: number, thule: boolean) => {
      const s = board(0, 2, credits);
      if (thule) setIdentity(s, 'corp', THULE);
      installCorpForTest(s, AGENDA, 'remote1');
      return value(s, 'remote1');
    };
    expect(at(1, true)).toBeLessThan(-20); // 1 credit: the core damage at grip 0
    expect(at(8, true)).toBeLessThan(at(8, false)); // the click and 2 credits paid
    expect(at(8, true)).toBeGreaterThan(-20);
  });

  it('red team F2: on R&D the second access reads the toll after the first one spent the last click', () => {
    // 2 clicks: the run's click, then the first steal pays with the last; a second steal takes the core damage at grip 0
    const s = board(0, 2, 8);
    setIdentity(s, 'corp', THULE);
    const one = value(s, 'rd', 0);
    const two = value(s, 'rd', 1);
    expect(two).toBeLessThan(one);
    expect(two).toBeLessThan(-5);
  });

  it('a steal that wins takes no toll (10.3.1a, c)', () => {
    const s = board(0, 1, 0);
    setIdentity(s, 'corp', THULE);
    const id = installCorpForTest(s, AGENDA, 'remote1');
    const agenda = findCardAnywhere(s, id)!;
    const hit = inDecision(s, 'runner', () => stealHit(s, 'remote1', agenda, 0));
    expect(hit.price).toBeGreaterThan(20); // grip 0, no click: the flatline
    expect(inDecision(s, 'runner', () => accessSteal(s, 'remote1', agenda, 7, hit, undefined, true)).net).toBe(7);
  });

  it('the pay answer spends its click and 2 credits from the purse with the steal', () => {
    const s = board(3, 2, 8);
    setIdentity(s, 'corp', THULE);
    const id = installCorpForTest(s, AGENDA, 'remote1');
    const agenda = findCardAnywhere(s, id)!;
    const purse: BreachPurse = { pool: 8, runOnly: 0, fund: 0, clicks: 1, keptRates: [] };
    const hit = inDecision(s, 'runner', () => stealHit(s, 'remote1', agenda, 0, purse));
    expect(hit.spend).toEqual({ clicks: 1, credits: 2 });
    expect(hit.damage).toBe(0);
    expect(inDecision(s, 'runner', () => accessSteal(s, 'remote1', agenda, 5, hit, purse)).after).toMatchObject({ pool: 6, clicks: 0 });
  });
});

describe('R-246: Phật Gioan Baotixita, and Thule with it (red team F1)', () => {
  it('2 counters, grip 2: the Runner AI does not steal into 3 net damage', () => {
    const s = board(2, 1, 8);
    installCorpForTest(s, AGENDA, 'remote1');
    phat(s, 2);
    // Learned round 1 part 7 (pin-gate triage V #5): -18.0 under the Runner's shipped point steps (x0.667; below -20 at
    // round 0); the decision (no steal) is unchanged
    expect(value(s, 'remote1')).toBeLessThan(-15);
    expect(playTurn(s).winner).not.toBe('corp');
  });

  it("once the turn's first score or steal has happened, Phật adds nothing", () => {
    const s = board(2, 1, 8);
    installCorpForTest(s, AGENDA, 'remote1');
    phat(s, 2);
    s.turnFlags[`first:${PHAT}`] = 1;
    expect(value(s, 'remote1')).toBeGreaterThan(5); // the steal, no damage (grip 2 would not survive 3 net)
  });

  // Grip 3: taking is lethal (1 core and 3 net), paying survives (3 net). Grip 2: both lethal against the Corp's most (3 net), and
  // paying leaves the least damage (the Corp's own answer then has to remove both counters)
  it("the Thule prompt prices Phật's damage still to come: pay at grip 3 and grip 2 (lethal if taken)", () => {
    for (const grip of [3, 2]) {
      const s = board(grip, 3, 8);
      setIdentity(s, 'corp', THULE);
      installCorpForTest(s, AGENDA, 'remote1');
      phat(s, 2);
      const at = runTo(s, 'remote1', thulePrompt);
      expect(thulePrompt(at), `grip ${grip}`).toBe(true);
      expect(answer(at), `grip ${grip}`).toEqual({ kind: 'effect_choice', optionId: 'pay' });
    }
  });

  it('the Thule prompt on a non-lethal board is answered by the owner (pay or no), not the generic chain', () => {
    const s = board(5, 4, 8);
    setIdentity(s, 'corp', THULE);
    installCorpForTest(s, AGENDA, 'remote1');
    const at = runTo(s, 'remote1', thulePrompt);
    const choice = answer(at) as { kind: string; optionId: string };
    expect(choice.kind).toBe('effect_choice');
    expect(TOLL_OPTIONS).toContain(choice.optionId);
  });
});

describe('R-247: Hostile Architecture (parhelion red team #2)', () => {
  /** A rezzed Regolith with 15 credits in remote1, `copies` rezzed Hostile Architectures in remote2. */
  function trashBoard(grip: number, copies: number): { s: GameState; regolith: string; ha: string[] } {
    const s = board(grip, 3, 8);
    const regolith = installCorpForTest(s, REGOLITH, 'remote1', true);
    findCardAnywhere(s, regolith)!.tokens = { credit: 15 };
    const ha = Array.from({ length: copies }, () => installCorpForTest(s, HA, 'remote2', true));
    return { s, regolith, ha };
  }
  const net = (s: GameState, id: string, grip: number) => {
    const purse: BreachPurse = { pool: s.runner.credits, runOnly: 0, fund: 0, clicks: s.runner.clicks, keptRates: [] };
    return inDecision(s, 'runner', () => accessTrash(s, findCardAnywhere(s, id)!, purse, grip)?.net ?? 0);
  };

  it('grip 1: no trash of another card or of itself is worth its 2 meat damage', () => {
    const { s, regolith, ha } = trashBoard(1, 1);
    expect(net(s, regolith, 1)).toBe(0);
    expect(net(s, ha[0], 1)).toBe(0);
  });

  it('the Runner AI accessing at grip 1 does not trash into the flatline', () => {
    const { s, regolith } = trashBoard(1, 1);
    const at = runTo(s, 'remote1', x => activePrompt(x)?.kind === 'access_trash');
    expect(activePrompt(at)).toMatchObject({ kind: 'access_trash', cardInstanceId: regolith });
    expect(answer(at)).toEqual({ kind: 'access_trash', trash: false });
  });

  it('its count already 1 this turn: no toll; two rezzed copies: 4 meat', () => {
    const plain = trashBoard(3, 0);
    const one = trashBoard(3, 1);
    const two = trashBoard(3, 2);
    const used = trashBoard(3, 1);
    used.s.turnFlags[`first:${HA}`] = 1;
    expect(net(one.s, one.regolith, 3)).toBeLessThan(net(plain.s, plain.regolith, 3));
    expect(net(two.s, two.regolith, 3)).toBe(0); // 4 meat at grip 3
    expect(net(used.s, used.regolith, 3)).toBeCloseTo(net(plain.s, plain.regolith, 3), 6);
  });

  it('an unrezzed copy is inactive', () => {
    const plain = trashBoard(1, 0);
    const { s, regolith, ha } = trashBoard(1, 1);
    findCardAnywhere(s, ha[0])!.isRezzed = false;
    expect(net(s, regolith, 1)).toBeCloseTo(net(plain.s, plain.regolith, 1), 6);
  });
});
