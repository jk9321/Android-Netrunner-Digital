/**
 * What a program gives only on the turn it was installed is no part of a standing price of ice, which later runs meet
 * (src/ai/iceValues.ts laterTurns). Card texts: Euler, "Interface -> 0[credit]: Break 1 code gate subroutine. Use this
 * ability only if this program was installed this turn."; Penrose, "1[credit]: Break 1 barrier subroutine", the same limit.
 * Comprehensive Rules v26.03: 5.7 (the Runner's turn). The run of this turn still breaks for 0.
 */
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameState, activePrompt, executeAction, getLegalActions } from '../src/core';
import { turnKey } from '../src/core/engine/helpers';
import { createCardInstance } from '../src/core/engine/gameState';
import { bestBreakPlan } from '../src/ai/breakPlans';
import { breakerTypesNow, coverageWorth } from '../src/ai/evaluate';
import { runSuccess, stealOdds } from '../src/ai/effectValues';
import { inDecision } from '../src/ai/handValues';
import { iceWorth, laterTurns } from '../src/ai/iceValues';
import { GameRunner } from '../src/ai/playout';
import { agentDecision, plan, pricing, withPricing } from '../src/ai/pricing';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, passTurn, startRunnerTurn } from './helpers';

const EULER = '26087', PENROSE = '26089', LOBISOMEM = '34090', SIMULCHIP = '26085';
const FLYSWATTER = '35079'; // code gate, strength 0, 1 subroutine
const PALISADE = '30072'; // barrier
const KESSLEROID = '35075'; // barrier, strength 1, 2 subroutines
const AGENDA = '30044';
const EARLIER = '0-runner';

/** The Runner's turn, `program` down as its only one, and `ice` rezzed before an agenda; no turn flag, no run, all its clicks. */
function board(program: string, ice = FLYSWATTER): { s: GameState; program: () => GameState['runner']['rig']['programs'][number]; ice: string } {
  const s = structuredClone(newGame(3));
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.credits = 6;
  const id = installIceForTest(s, ice, 'remote1');
  installCorpForTest(s, AGENDA, 'remote1');
  const p = installProgramForTest(s, program);
  const card = () => s.runner.rig.programs.find(c => c.instanceId === p)!;
  card().installedTurn = turnKey(s);
  return { s, program: card, ice: id };
}
/** The same board with every program installed on an earlier turn. */
function aged(s: GameState): GameState {
  const o = structuredClone(s);
  for (const c of o.runner.rig.programs) c.installedTurn = EARLIER;
  return o;
}
const iceOf = (s: GameState, id: string) => s.corp.servers.remote1.ice.find(i => i.instanceId === id)!;
const price = (s: GameState, id: string, side: 'corp' | 'runner') => inDecision(s, side, () => iceWorth(s, iceOf(s, id), side));

describe('laterTurns: a program installed this turn is one installed earlier', () => {
  it.each(['corp', 'runner'] as const)('a fresh Euler: the code gate costs the %s\'s board what it costs with Euler installed last turn', side => {
    for (const clicks of [4, 1, 0]) {
      const { s, ice } = board(EULER);
      s.runner.clicks = clicks;
      expect(price(s, ice, side), `${clicks} clicks`).toBe(price(aged(s), ice, side));
    }
  });

  it('so do the odds that a run gets in and steals', () => {
    const { s } = board(EULER);
    s.runner.credits = 0; // short of what three of them cost a rig that pays
    for (let i = 0; i < 2; i++) installIceForTest(s, FLYSWATTER, 'remote1');
    const odds = (x: GameState) => inDecision(x, 'corp', () => [stealOdds(x, 'remote1'), runSuccess(x, 'remote1')]);
    expect(odds(s)).toEqual(odds(aged(s)));
  });

  it('this turn\'s run still breaks for 0; a later turn\'s pays 2', () => {
    const { s, ice } = board(EULER);
    expect(bestBreakPlan(s, iceOf(s, ice), 1)?.credits).toBe(0);
    expect(bestBreakPlan(laterTurns(s), iceOf(s, ice), 1)?.credits).toBe(2);
  });

  it('the Runner\'s boards with a run still ahead this turn keep the free break, its leaf does not; no price is served across them', () => {
    const { s, ice } = board(EULER);
    const now = () => iceWorth(s, iceOf(s, ice), 'runner');
    const leaf = () => withPricing({ leaves: [...pricing().leaves, { side: 'runner', plan: plan() }] }, now);
    agentDecision('runner', () =>
      inDecision(s, 'runner', () => {
        const later = leaf();
        expect([now(), leaf(), now(), leaf()]).toEqual([later - 2, later, later - 2, later]);
        expect(later).toBe(price(aged(s), ice, 'runner'));
      }));
  });

  it('one choice reads its boards one way: the board after the last click keeps what the board before it had', () => {
    const { s, ice } = board(EULER);
    s.runner.clicks = 2;
    const spent = structuredClone(s);
    spent.runner.clicks = 0; // the run and the click its line takes (runnerAI.ts onBoard)
    const ask = (x: GameState) => iceWorth(x, iceOf(x, ice), 'runner');
    for (const frozen of [false, true]) {
      agentDecision('runner', () => withPricing({ frozen }, () => inDecision(s, 'runner', () => expect(ask(spent), `frozen ${frozen}`).toBe(ask(s)))));
    }
  });

  it('with no click left and no run under way, the Runner\'s boards read the later turn too; so do the Corp\'s', () => {
    for (const [side, clicks] of [['corp', 4], ['runner', 0]] as const) {
      const { s, ice } = board(EULER);
      s.runner.clicks = clicks;
      const ask = (x: GameState) => agentDecision(side, () => price(x, ice, side));
      expect(ask(s), side).toBe(ask(aged(s)));
    }
  });

  it('the price is the same before and after the turn is handed over', () => {
    const { s, ice } = board(EULER);
    s.runner.clicks = 0;
    const after = passTurn(structuredClone(s));
    expect(after.activePlayer).toBe('corp');
    expect(price(s, ice, 'runner')).toBeCloseTo(price(after, ice, 'runner'), 10);
  });

  it('Penrose breaks no barrier on a later turn', () => {
    const { s, ice } = board(PENROSE, KESSLEROID);
    expect(price(s, ice, 'corp')).toBe(price(aged(s), ice, 'corp'));
  });

  it('the program stays installed: a Lobisomem with no counter left gets none back, and its cover stands', () => {
    const { s, program } = board(LOBISOMEM, PALISADE);
    const later = laterTurns(s), lob = later.runner.rig.programs[0];
    expect(lob.installedTurn).toBeDefined();
    expect(lob.installedTurn).not.toBe(turnKey(later));
    expect(breakerTypesNow(later, lob)).toEqual(['code gate']);
    expect(coverageWorth(later, later.runner.rig.programs)).toBe(coverageWorth(s, s.runner.rig.programs));
    expect(program().installedTurn).toBe(turnKey(s)); // the real board is left as it was
  });

  /** Euler down since an earlier turn, and Simulchip ("trash 1 installed program. [trash]: Install 1 program from your heap, paying 3 less"). */
  function reload() {
    const { s, ice } = board(EULER);
    s.runner.rig.programs[0].installedTurn = EARLIER;
    s.runner.rig.hardware = [{ ...createCardInstance(s, SIMULCHIP), installedTurn: EARLIER }];
    return { s, ice };
  }
  const agents = () => ({ corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });

  it('Euler brought back by Simulchip before a run keeps the free break for this turn\'s runs, and not in the leaf', () => {
    const { s, ice } = reload();
    const old = agentDecision('runner', () => price(s, ice, 'runner'));
    let x: GameState = s;
    const use = getLegalActions(x, 'runner').find(a => a.type === 'USE_ABILITY')!;
    x = executeAction(x, use);
    while (activePrompt(x)) x = executeAction(x, getLegalActions(x, 'runner').find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.length === 1)!);
    expect(x.runner.rig.programs.map(c => [c.cardCode, c.installedTurn])).toEqual([[EULER, turnKey(x)]]);
    expect(x.runner.rig.hardware).toEqual([]);
    expect(bestBreakPlan(x, iceOf(x, ice), 1)?.credits).toBe(0);
    const asked = (y: GameState) => agentDecision('runner', () => inDecision(y, 'runner', () => [iceWorth(y, iceOf(y, ice), 'runner'), withPricing({ leaves: [{ side: 'runner', plan: plan() }] }, () => iceWorth(y, iceOf(y, ice), 'runner'))]));
    expect(asked(x)).toEqual([asked(x)[1] - 2, asked(aged(x))[1]]);
    expect(asked(aged(x))[0]).toBe(asked(aged(x))[1]);
    expect(old).toBeGreaterThan(asked(x)[0]);
  });

  it('during a run the Runner itself brings Euler back in front of ice it can\'t pay for, breaks for 0 and steals', () => {
    const { s } = reload();
    s.runner.credits = 0;
    s.runner.clicks = 1;
    s.stops = { corp: 'ai', runner: 'ai' };
    const g = new GameRunner(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' }), agents());
    while (!g.state.winner && g.state.activeRun) if (!g.step()) break;
    const log = g.state.log.map(l => l.message).join('\n');
    expect(log).toMatch(/install Euler \(Simulchip\)/);
    expect(log).toMatch(/paid 0 \[credit\] to break 1 subroutine\(s\) on Flyswatter with Euler/);
    expect(g.state.runner.scoreArea?.length ?? g.state.runner.score).toBeGreaterThan(0);
  });

  it('a board with no fresh program on a later turn\'s footing is itself', () => {
    const { s } = board(EULER);
    const old = aged(s);
    old.turnFlags = {};
    old.runsThisTurn = [];
    expect(laterTurns(old)).toBe(old);
  });
});
