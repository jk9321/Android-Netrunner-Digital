/**
 * R-288 (brief netrunner-ai/runner-rework/briefs/rd-pf1-run-money.md; step 0 r-d/pf1/step0-trace.md and its ruling;
 * red team adversarial/2026-12-14-rd-pf1): credits a card lets the Runner spend only once a run is successful, for the
 * rest of that run (Fencer Fueno: the script's paysAfterSuccessOnly). Rules 1.10.4c (spent for any purpose while the
 * period is active) and 6.9.5a-b (the run is declared successful, then the breach): they never pay the ice (6.9.2 to
 * 6.9.4) and always pay the access's costs (7.1.5 trash, a steal's additional cost). The plan's breach purse, the in-run
 * walk and the no-purse access money count them as the engine pays them.
 */
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { accessPurse } from '../src/ai/runner/walkWorth';
import { rootCardAccess } from '../src/ai/accessPrices';
import { physarumCost } from '../src/ai/iceCosts';
import { runBudget } from '../src/ai/breakPlans';
import { runLine } from '../src/ai/runner/runLine';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { type CardInstance, type GameAction, type GameState, activePrompt, createCardInstance, executeAction } from '../src/core';
import { addCounters, availableCredits, counters } from '../src/core/engine/cardEffects';
import { installCorpForTest, installIceForTest, newGame, runnerInstall, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const FUENO = '26007', CLEARINGHOUSE = '30061', PALISADE = '30072', CLEAVER = '30006', BOREHOLE = '33123', SOROCABAN = '34101', PHYSARUM = '34082', TITHE = '30073';

/**
 * The Runner's turn with `clicks` left: Fencer Fueno installed by the install action with `fueno` credits on it, `pool`
 * credits, an empty grip and HQ, and the rest of the rig empty. remote-1 holds `root` rezzed, behind `ice` (rezzed).
 */
function board(o: { pool: number; fueno?: number; clicks?: number; root?: string; ice?: string; breaker?: string }): GameState {
  let s = newGame();
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.grip.splice(0);
  s.corp.hq.splice(0);
  if (o.fueno !== undefined) {
    const [next, id] = runnerInstall(s, FUENO);
    s = next;
    const card = s.runner.rig.resources.find(c => c.instanceId === id)!;
    addCounters(card, 'credit', o.fueno - counters(card, 'credit'));
  }
  if (o.breaker) s = runnerInstall(s, o.breaker)[0];
  if (o.ice) installIceForTest(s, o.ice, 'remote-1', true);
  installCorpForTest(s, o.root ?? CLEARINGHOUSE, 'remote-1', true);
  s.runner.credits = o.pool;
  s.runner.clicks = o.clicks ?? 1;
  s.corp.credits = 5;
  return s;
}
const fuenoOf = (s: GameState): CardInstance | undefined => s.runner.rig.resources.find(c => c.cardCode === FUENO);
const root = (s: GameState, code: string): CardInstance | undefined => s.corp.servers['remote-1']?.root.find(c => c.cardCode === code);
const ask = (s: GameState) => inDecision(s, 'runner', () => runLine(runnerDecisionView(s), 'remote-1', {}));

/** The rest of the Runner's turn through both agents: the actions the Runner took and the board at its end. */
function playTurn(s0: GameState): { acts: GameAction[]; end: GameState } {
  let s = structuredClone(s0);
  const runner = createAgent('runner'), corp = createAgent('corp');
  const acts: GameAction[] = [];
  const turn = s.turnNumber;
  for (let i = 0; i < 80 && !s.winner && s.turnNumber === turn && s.activePlayer === 'runner'; i++) {
    const p = activePrompt(s);
    const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
    const act = (side === 'corp' ? corp : runner).chooseAction(structuredClone(s));
    if (side === 'runner') acts.push(act);
    s = executeAction(s, act);
  }
  return { acts, end: s };
}
const ranRemote = (acts: GameAction[]) => acts.some(a => a.type === 'INITIATE_RUN' && a.targetServerId === 'remote-1');

describe('R-288: Fencer Fueno\'s after-success credits pay the access, never the ice', () => {
  it('A: 1 credit, Fueno 2, 1 click, a rezzed Clearinghouse (trash 3) unprotected: the Runner runs and trashes it', () => {
    const s = board({ pool: 1, fueno: 2 });
    expect(ask(s).parts!.breach).toBeGreaterThan(0);
    const { acts, end } = playTurn(s);
    expect(ranRemote(acts)).toBe(true);
    expect(root(end, CLEARINGHOUSE)).toBeUndefined();
  });

  it('B: Palisade (3 to get through with Cleaver), 3 credits, Fueno 3, 1 click: the pool pays the ice, Fueno the trash', () => {
    const s = board({ pool: 3, fueno: 3, ice: PALISADE, breaker: CLEAVER });
    const a = ask(s);
    expect(a.reaches).toBe(true);
    expect(a.end!.pool).toBe(0);
    const { acts, end } = playTurn(s);
    expect(ranRemote(acts)).toBe(true);
    expect(root(end, CLEARINGHOUSE)).toBeUndefined();
  });

  it('B in the run: met at Palisade with 3 credits and Fueno 3, the Runner breaks it and trashes Clearinghouse', () => {
    let s = board({ pool: 3, fueno: 3, ice: PALISADE, breaker: CLEAVER });
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-1' });
    const runner = createAgent('runner'), corp = createAgent('corp');
    for (let i = 0; i < 60 && s.activeRun; i++) {
      const p = activePrompt(s);
      const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
      s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)));
    }
    expect(root(s, CLEARINGHOUSE)).toBeUndefined();
  });

  it('Fueno cannot pay the ice: 1 credit and Fueno 5 behind Palisade, the line does not get in and the Runner does not run', () => {
    const s = board({ pool: 1, fueno: 5, ice: PALISADE, breaker: CLEAVER });
    expect(ask(s).reaches).toBe(false);
    expect(ranRemote(playTurn(s).acts)).toBe(false);
  });

  it('runBudget is ice money: it holds no after-success credits before a run, so a Physarum bypass is not paid from Fueno', () => {
    const s = board({ pool: 1, fueno: 3, ice: TITHE });
    const tithe = s.corp.servers['remote-1'].ice[0];
    const [withPhysarum] = runnerInstall(s, PHYSARUM, tithe.instanceId);
    withPhysarum.runner.credits = 1;
    inDecision(withPhysarum, 'runner', () => {
      expect(runBudget(withPhysarum, 'remote-1')).toBe(1);
      // Tithe has 2 subroutines: 2 credits to bypass, 1 in the pool, Fueno's 3 do not pay it (6.9.3, before success)
      expect(physarumCost(withPhysarum, tithe)).toBeUndefined();
    });
  });

  it('Fueno trashed on the line (Sorocaban Blade, no killer): the breach purse holds none of its credits', () => {
    const s = board({ pool: 1, fueno: 2, ice: SOROCABAN });
    const a = ask(s);
    if (a.end?.kind === 'breach') expect(a.parts!.breach).toBeLessThanOrEqual(0);
    expect(root(playTurn(s).end, CLEARINGHOUSE)).toBeDefined();
  });

  it('a breach under way: the no-purse access money and the access purse agree, Fueno counted once (Superdeep Borehole, trash 6)', () => {
    for (const [pool, payable] of [[2, false], [4, true]] as const) {
      const turn = newGame().turnNumber;
      let s = board({ pool, fueno: 2, root: BOREHOLE });
      // A second root card, so the breach stops at the Runner's pick of which to access first
      installCorpForTest(s, CLEARINGHOUSE, 'remote-1', true);
      s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-1' });
      for (let i = 0; i < 20 && !(s.activeRun?.isSuccessful && activePrompt(s)?.side === 'runner'); i++) {
        const p = activePrompt(s);
        const side = p ? p.side : (s.priority?.holder ?? s.activePlayer);
        s = executeAction(s, createAgent(side).chooseAction(structuredClone(s)));
      }
      expect(s.activeRun?.isSuccessful).toBe(true);
      expect(s.turnNumber).toBe(turn);
      const borehole = root(s, BOREHOLE)!;
      inDecision(s, 'runner', () => {
        const purse = accessPurse(s);
        expect(purse.pool + purse.runOnly).toBe(pool + 2);
        expect(availableCredits(s, 'runner')).toBe(pool + 2);
        expect(rootCardAccess(s, 'remote-1', borehole, 'remote-1') > 0).toBe(payable);
      });
    }
  });
});

it('board helper: Fueno is a real install with its credits', () => {
  const s = board({ pool: 1, fueno: 2 });
  expect(counters(fuenoOf(s)!, 'credit')).toBe(2);
  expect(s.runner.clicks).toBe(1);
  expect(createCardInstance).toBeDefined();
});
