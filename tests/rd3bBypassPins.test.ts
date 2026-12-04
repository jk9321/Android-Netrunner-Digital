import { describe, expect, it, vi } from 'vitest';
import { GameAction, GameState, activePrompt, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { counters } from '../src/core/engine/cardEffects';
import '../src/ai';
import { runnerDecide, type RunnerContext } from '../src/ai/runner/core';
import type { LineHolder } from '../src/ai/runner/inRun';
import type { LineStep } from '../src/ai/walk/traversal';
import { giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

/**
 * R-D 3b B1 (tracker R-208 b; brief runner-rework/briefs/rd-2f-which-credits.md, 3b rev 1; red team
 * adversarial/2026-12-02-rd-3b/findings.md). The translator answers a Runner prompt in a run by the line's step for it:
 * - a bypass step is matched only by its own card's answer (rule 6.5.8a: "the Runner may bypass" is each card's own
 *   ability; the prompt's card is the step's rig card, never an option index), its mode by what the answer does;
 * - a bypass offer the line does not take, at an ice the line passes another way (another card's bypass, a break), is
 *   declined, the step kept on the held line for the way it names (was prompts.ts's second price);
 * - `paid` is "this answer pays credits": a payment wholly from credits that go as the run ends (a run event's, 10.6.3b;
 *   spent first, 1.10.3c) is read from the engine's record of the payment, not the boards.
 *
 * Each pin plays the engine's boards through runner/core.ts runnerDecide with the line held (the walk refuses here, so the
 * held line is the one read: runner/inRun.ts walkPromptStep); a prompt answered by the second price fails the pin.
 */

// The walk refuses at every ask in these pins: reader 3 reads the line held for the run (holder.last), as it does after a
// refusal in play. The line is the pin's, so the translator is what is pinned, not the walk's choice of line.
vi.mock('../src/ai/runner/runLine', async orig => {
  const m = await orig<typeof import('../src/ai/runner/runLine')>();
  return { ...m, runLine: () => ({ worth: 0, reaches: false, first: null, line: [], end: null, rig: [], plans: {}, refused: 'past' }) };
});

const C = { WHITESPACE: '30074', MALANDRAGEM: '34081', PHYSARUM: '34082', OVERCLOCK: '30029', MANEGARM: '30042' };
const T = 60_000;

const rigIds = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(c => c.instanceId);
const runKey = (s: GameState) => `${s.turnNumber}|${s.runsThisTurn.length}|${s.activeRun?.server}`;

function ctx(holder: LineHolder): RunnerContext {
  const none = () => {
    throw new Error('not asked in these pins');
  };
  return {
    view: 'given', memory: new Map(), walkLine: holder, remember: () => undefined, noteCounted: false, note: () => undefined,
    prompt: () => {
      throw new Error("the second price answered: the line's step did not");
    },
    counted: none, rank: none, offTurnRank: none,
  };
}

/** Whitespace (code gate, strength 0, two subroutines) rezzed on HQ, Malandragem with 2 power counters, Physarum hosted on it. */
function board(opts: { malandragem?: boolean; physarum?: number; threat?: number } = {}) {
  const s = newGame(5);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  const ice = installIceForTest(s, C.WHITESPACE, 'hq', true);
  const ids: Record<string, string> = { ice };
  if (opts.malandragem ?? true) {
    ids.malandragem = installProgramForTest(s, C.MALANDRAGEM);
    findCardAnywhere(s, ids.malandragem)!.tokens = { power: 2 };
  }
  for (let i = 0; i < (opts.physarum ?? 0); i++) {
    const c = createCardInstance(s, C.PHYSARUM);
    c.isRezzed = true;
    c.hostedOnId = ice;
    s.runner.rig.programs.push(c);
    ids[`physarum${i}`] = c.instanceId;
  }
  if (opts.threat) s.runner.score = opts.threat;
  s.runner.credits = 5;
  startRunnerTurn(s);
  let r = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
  r = executeAction(r, { type: 'CONTINUE_RUN', player: 'runner' });
  return { s: r, ids };
}

/**
 * The Runner's prompts, each answered by runnerDecide on the held line, until `ice`'s encounter is over (a card's offer
 * still open after the ice is passed has no step: the second price's, not pinned here); the options taken, in order.
 */
function play(s0: GameState, line: LineStep[], ice?: string) {
  const holder: LineHolder = { last: { key: runKey(s0), at: { line, rig: rigIds(s0), plans: {} } } };
  let s = s0;
  const took: string[] = [];
  for (let n = 0; n < 6; n++) {
    const p = activePrompt(s);
    if (!p || p.side !== 'runner' || !('source' in p) || (ice && s.activeRun?.encounter?.iceId !== ice)) break;
    const a: GameAction = runnerDecide(s, ctx(holder));
    expect(a.type).toBe('RESOLVE_PROMPT');
    if (a.type === 'RESOLVE_PROMPT' && 'optionId' in a.choice) took.push(`${findCardAnywhere(s, p.source.instanceId!)?.cardCode}:${a.choice.optionId}`);
    s = executeAction(s, a);
  }
  return { s, took, held: holder.last!.at.line };
}

const passed = (s: GameState, ice: string) => !!s.activeRun && s.activeRun.encounter?.iceId !== ice;
const power = (s: GameState, id: string) => counters(findCardAnywhere(s, id)!, 'power');

describe('R-D 3b B1: a bypass step is its own card\'s answer (6.5.8a; tracker R-208 b)', () => {
  it("the line bypasses with Physarum: Malandragem's offer is declined (its step kept), then Physarum's taken", { timeout: T }, () => {
    const { s, ids } = board({ physarum: 1 });
    const rig = rigIds(s);
    const step: LineStep = { kind: 'bypass', ice: ids.ice, card: rig.indexOf(ids.physarum0), mode: 0 };
    const out = play(s, [step], ids.ice);
    expect(out.took).toContain(`${C.MALANDRAGEM}:no`);
    expect(out.took).toContain(`${C.PHYSARUM}:yes`);
    expect(power(out.s, ids.malandragem)).toBe(2);
    expect(out.s.runner.credits).toBe(3); // 1 credit for each of Whitespace's 2 subroutines
    expect(passed(out.s, ids.ice)).toBe(true);
    expect(out.held).toEqual([]); // played once taken
  });

  it('the line bypasses with Malandragem: Physarum\'s offer is declined, Malandragem\'s counter taken', { timeout: T }, () => {
    const { s, ids } = board({ physarum: 1 });
    const step: LineStep = { kind: 'bypass', ice: ids.ice, card: rigIds(s).indexOf(ids.malandragem), mode: 0 };
    const out = play(s, [step], ids.ice);
    // X-05: the two bypass offers trigger together (rules 9.2.8d); the order question is answered with option 0
    // (Malandragem, engine order), then Malandragem's counter is taken and Physarum is never asked
    expect(out.took).toEqual([`${C.MALANDRAGEM}:${ids.malandragem}`, `${C.MALANDRAGEM}:counter`]);
    expect(power(out.s, ids.malandragem)).toBe(1);
    expect(out.s.runner.credits).toBe(5);
    expect(passed(out.s, ids.ice)).toBe(true);
  });

  it('a bypass offer at an ice the line breaks is declined, the break step kept', { timeout: T }, () => {
    const { s, ids } = board();
    const brk: LineStep = { kind: 'break', ice: ids.ice, broken: [0, 1], botulus: 0, clicks: 0, self: 0 } as unknown as LineStep;
    const out = play(s, [brk], ids.ice);
    expect(out.took).toEqual([`${C.MALANDRAGEM}:no`]);
    expect(power(out.s, ids.malandragem)).toBe(2);
    expect(out.s.activeRun?.encounter?.iceId).toBe(ids.ice);
    expect(out.held).toEqual([brk]);
  });

  it("Malandragem's two modes (threat 4): the line's mode is taken, by what it does", { timeout: T }, () => {
    for (const [mode, option, left] of [[0, 'counter', 1], [1, 'remove', null]] as const) {
      const { s, ids } = board({ threat: 4 });
      const opts = (activePrompt(s) as { options?: { id: string }[] }).options?.map(o => o.id);
      expect(opts).toEqual(['counter', 'remove', 'no']);
      const out = play(s, [{ kind: 'bypass', ice: ids.ice, card: rigIds(s).indexOf(ids.malandragem), mode }], ids.ice);
      expect(out.took).toEqual([`${C.MALANDRAGEM}:${option}`]);
      expect(passed(out.s, ids.ice)).toBe(true);
      if (left === null) expect(rigIds(out.s)).not.toContain(ids.malandragem);
      else expect(power(out.s, ids.malandragem)).toBe(left);
    }
  });

  it('two Physarum on one host: the named copy is the one paid, the other declined', { timeout: T }, () => {
    for (const k of [0, 1]) {
      const { s, ids } = board({ malandragem: false, physarum: 2 });
      const named = ids[`physarum${k}`];
      const out = play(s, [{ kind: 'bypass', ice: ids.ice, card: rigIds(s).indexOf(named), mode: 0 }], ids.ice);
      // The engine asks the copies in rig order: the first declined when the second is the line's
      expect(out.took).toEqual(k === 0 ? [`${C.PHYSARUM}:yes`] : [`${C.PHYSARUM}:no`, `${C.PHYSARUM}:yes`]);
      expect(passed(out.s, ids.ice)).toBe(true);
      expect(out.s.runner.credits).toBe(3);
    }
  });
});

describe("R-D 3b B1: `paid` is the answer's payment, the run's credits too (10.6.3b, 1.10.3c)", () => {
  // Manegarm Skunkworks (30042): "Whenever the Runner approaches this server, end the run unless they either spend
  // [click][click] or pay 5[credit]." Overclock (30029): "Place 5[credit] on this event, then run any server. You can
  // spend hosted credits during that run." The 5 come from Overclock (1.10.3c: the run's own credits first), the pool
  // untouched; the run then breaches an empty root and ends, and Overclock's credits go (10.6.3b).
  it("Manegarm's pay 5 from Overclock's credits plays the line's credits toll step", { timeout: T }, () => {
    let s = newGame(5);
    s.corp.hq = [];
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    installCorpForTest(s, C.MANEGARM, 'remote1', true);
    const oc = giveCard(s, 'runner', C.OVERCLOCK);
    startRunnerTurn(s);
    s.runner.credits = 3;
    s.runner.clicks = 2; // after Overclock, one click: the "spend [click][click]" answer is not offered
    s = executeAction(s, getLegalActions(s, 'runner').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && a.cardInstanceId === oc)!);
    const target = getLegalActions(s, 'runner').find(a => a.type === 'RESOLVE_PROMPT' && JSON.stringify(a).includes('remote1'));
    if (target) s = executeAction(s, target);
    for (let n = 0; n < 6 && !activePrompt(s); n++) s = executeAction(s, getLegalActions(s, 'runner').find(a => a.type === 'CONTINUE_RUN') ?? getLegalActions(s, 'corp').find(a => a.type === 'PASS' || a.type === 'CONTINUE_RUN')!);
    const p = activePrompt(s);
    expect(p && 'source' in p && p.source.cardCode).toBe(C.MANEGARM);
    const step: LineStep = { kind: 'toll', ice: 'remote1^0', answer: 'credits' } as LineStep;
    const out = play(s, [step]);
    expect(out.took).toEqual([`${C.MANEGARM}:pay`]);
    expect(out.s.runner.credits).toBe(s.runner.credits); // the pool untouched: Overclock's 5 paid
    expect(out.held).toEqual([]);
  });
});
