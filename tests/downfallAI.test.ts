import { describe, expect, it } from 'vitest';
import { createCardInstance, findCardAnywhere, GameState, PromptChoice } from '../src/core';
import '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { stealTax, subroutineCost, traceNeed } from '../src/ai/runs';
import { stealDamage } from '../src/ai/effectValues';
import { answer, cont, installCorpForTest, installIceForTest, keepGoing, newGame, run, startRunnerTurn, useAbility } from './helpers';

/**
 * Downfall pinned boards (docs/new-card-set.md RULE-SET-STEP-4): a board per card that gives the AI a choice, in a position
 * where the use is clearly right, asserting the AI takes it; then the shared-fact danger boards (traces, run costs, the SDS
 * steal cost, Sting! steal damage). The prompts are the engine's (tests/downfallCorp.test.ts, tests/downfallRunner.test.ts
 * set them up the same way); the answer is the AI's (prompts.ts answerPrompt).
 */

const D = {
  stargate: '26004', flip: '26013', lucky: '26014', calvin: '26033', nano: '26034', sting: '26041', sds: '26056', trebuchet: '26060',
};
const SG = { offworld: '30067', palisade: '30072', cleaver: '30006', fermenter: '30007', telework: '30027' };
const TREBUCHET_TRACE = 'Trace[6]. If successful, the Runner cannot steal or trash Corp cards for the remainder of this run.';

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
/** The AI's answer to the prompt open now, as the side it is for. */
function aiChoice(s: GameState): PromptChoice | undefined {
  const a = answerPrompt(structuredClone(s), prompt(s).side);
  return a.type === 'RESOLVE_PROMPT' ? a.choice : undefined;
}
const said = (s: GameState) => {
  const c = aiChoice(s);
  return c?.kind === 'effect_choice' ? c.optionId : undefined;
};
const picked = (s: GameState) => {
  const c = aiChoice(s);
  return c?.kind === 'effect_cards' ? c.cardInstanceIds : undefined;
};
/** Puts a card straight into the rig (test setup). */
function rig(s: GameState, code: string, kind: 'resources' | 'hardware' | 'programs'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
/** Puts an agenda straight into a score area (test setup). */
function scored(s: GameState, side: 'corp' | 'runner', code: string): void {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s[side].scoreArea.push(c);
}

/**
 * A Runner turn: Trebuchet rezzed on a remote holding Offworld Office (3 advancements), a Telework Contract for its trash
 * subroutine; the run reaches the trace (trash pick answered).
 */
function trebuchetTrace(runnerCredits: number, corpCredits: number, opts: { agenda?: boolean; flip?: boolean } = {}): { s: GameState; flip?: string } {
  let s = newGame();
  emptyHQ(s);
  startRunnerTurn(s);
  if (opts.agenda !== false) {
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    card(s, agenda).advancementCounters = 3;
  }
  installIceForTest(s, D.trebuchet, 'remote-1');
  const job = rig(s, SG.telework, 'resources');
  const flip = opts.flip ? rig(s, D.flip, 'hardware') : undefined;
  s = cont(cont(run(s, 'remote-1')));
  s = pick(s, [job]);
  s.runner.credits = runnerCredits;
  s.corp.credits = corpCredits;
  return { s, flip };
}

describe('Downfall pinned boards: the Runner takes the use', () => {
  it('Trebuchet trace, an agenda behind it, credits to match: the Runner pays to beat the trace (rule 10.8.6)', () => {
    let { s } = trebuchetTrace(10, 0);
    expect(source(s)?.step).toBe('trace-corp:trace');
    s = choose(s, '0');
    expect(source(s)?.step).toBe('trace-runner:trace');
    expect(said(s)).toBe('6');
  });

  it('Trebuchet trace on an empty remote: nothing to steal or trash, the Runner keeps its credits', () => {
    let { s } = trebuchetTrace(10, 0, { agenda: false });
    s = choose(s, '0');
    expect(source(s)?.step).toBe('trace-runner:trace');
    expect(said(s)).toBe('0');
  });

  it('Flip Switch on the Trebuchet trace with an agenda behind it and too few credits to match: trash it to reduce the base to 0', () => {
    const { s, flip } = trebuchetTrace(2, 0, { flip: true });
    expect(source(s)?.step).toBe('trace-flip:trace');
    expect(said(s)).toBe(flip);
  });

  it('Lucky Charm: Palisade ends an R&D run after a successful HQ run this turn: remove it to keep the run going', () => {
    let s = newGame();
    rig(s, D.lucky, 'hardware');
    installIceForTest(s, SG.palisade, 'rd');
    startRunnerTurn(s);
    s.runsThisTurn = [{ server: 'hq', successful: true }];
    s = cont(cont(run(s, 'rd')));
    expect(source(s)).toMatchObject({ cardCode: D.lucky, step: 'prevent-end-run' });
    expect(said(s)).toBe('yes');
  });

  it('Stargate: an agenda among the top 3 of R&D: trash the agenda', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, D.stargate, 'programs');
    const agenda = createCardInstance(s, SG.offworld);
    s.corp.rd.splice(1, 0, agenda);
    s = cont(useAbility(s, 'runner', id));
    expect(source(s)).toMatchObject({ cardCode: D.stargate, step: 'trash' });
    expect(picked(s)).toEqual([agenda.instanceId]);
  });

  it('SDS Drone Deployment: 3 points for one of two programs: steal it, paying with one of them', () => {
    let s = newGame();
    emptyHQ(s);
    const programs = [rig(s, SG.cleaver, 'programs'), rig(s, SG.fermenter, 'programs')];
    installCorpForTest(s, D.sds, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(prompt(s)).toMatchObject({ kind: 'effect_choice', side: 'runner' });
    expect(said(s)).toBe('steal');
    s = choose(s, 'steal');
    // Which one: the evaluator's pick of the two (stealTax prices the cheaper by printed cost: the hand-off's note)
    expect(programs).toContain(picked(s)?.[0]);
  });
});

describe('Downfall pinned boards: the Corp takes the use', () => {
  it('Trebuchet trace, an agenda behind it: the Corp bids the least the Runner cannot match (rule 10.8.6)', () => {
    const { s } = trebuchetTrace(8, 10);
    expect(source(s)?.step).toBe('trace-corp:trace');
    // 6 + 3 > 0 link + 8 credits
    expect(said(s)).toBe('3');
  });

  it('Calvin B4L3Y trashed by the Runner: draw 2', () => {
    let s = newGame();
    emptyHQ(s);
    installCorpForTest(s, D.calvin, 'remote-1', true);
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = cont(run(s, 'remote-1'));
    s = keepGoing(answer(s, { kind: 'access_trash', trash: true }));
    expect(source(s)).toMatchObject({ cardCode: D.calvin });
    expect(said(s)).toBe('yes');
  });

  it('Nanoetching Matrix trashed by the Runner: gain 2', () => {
    let s = newGame();
    emptyHQ(s);
    installCorpForTest(s, D.nano, 'remote-1', true);
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = cont(run(s, 'remote-1'));
    s = keepGoing(answer(s, { kind: 'access_trash', trash: true }));
    expect(source(s)).toMatchObject({ cardCode: D.nano });
    expect(said(s)).toBe('yes');
  });
});

describe('Downfall danger boards: the shared facts', () => {
  it('the trace subroutine: free when the Corp cannot outbid a Runner who can match, a block when it can', () => {
    const s = newGame();
    s.runner.credits = 3;
    s.corp.credits = 0;
    expect(traceNeed(s, 6)).toBe(6);
    // Too few credits to match: the rest (no stealing or trashing) is the price
    const poor = subroutineCost(s, TREBUCHET_TRACE);
    s.runner.credits = 20;
    const rich = subroutineCost(s, TREBUCHET_TRACE);
    expect(rich).toBeLessThanOrEqual(poor);
  });

  it('Sting! steal damage: 1 net damage plus 1 per Sting! in the Corp score area', () => {
    const s = newGame();
    expect(stealDamage(D.sting, s)).toBe(1);
    scored(s, 'corp', D.sting);
    expect(stealDamage(D.sting, s)).toBe(2);
  });

  it('SDS Drone Deployment steal cost: the cheapest program, none with no program installed', () => {
    const s = newGame();
    startRunnerTurn(s);
    const sds = createCardInstance(s, D.sds);
    expect(stealTax(s, 'remote-1', sds)).toBeNull();
    rig(s, SG.fermenter, 'programs');
    expect(stealTax(s, 'remote-1', sds)).toBeGreaterThan(0);
  });

});
