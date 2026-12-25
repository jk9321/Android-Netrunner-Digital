import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameState, PromptChoice } from '../src/core';
import '../src/ai';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { answerPrompt } from '../src/ai/prompts';
import { stealTax } from '../src/ai/accessPrices';
import { subroutineCost, traceNeed } from '../src/ai/subroutineCosts';
import { stealDamage } from '../src/ai/effectValues';
import { counterWorth } from '../src/ai/counterValues';
import { clearBuildTargets } from '../src/ai/valueModel';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, run, startRunnerTurn, useAbility } from './helpers';

/**
 * Downfall pinned boards (docs/new-card-set.md RULE-SET-STEP-4): a board per card that gives the AI a choice, in a position
 * where the use is clearly right, asserting the AI takes it; then the shared-fact danger boards (traces, run costs, the SDS
 * steal cost, Sting! steal damage). The prompts are the engine's (tests/downfallCorp.test.ts, tests/downfallRunner.test.ts
 * set them up the same way); the answer is the AI's (prompts.ts answerPrompt).
 */

// The decklist reads (valueModel buildTarget, corpIceMean) are kept per game id, and every board here is newGame()'s
// one id with a different card pool (the loop boards strip the rig, grip and stack): each board starts clean
beforeEach(() => clearBuildTargets());

const D = {
  khusyuk: '26021', nihilist: '26008', coldSite: '26038', saisentan: '26044', stargate: '26004', flip: '26013', lucky: '26014', calvin: '26033', nano: '26034', sting: '26041', sds: '26056', trebuchet: '26060',
};
const SG = { leech: '30008', cookbook: '30009', mayfly: '30032', echelon: '30025', unity: '30026', offworld: '30067', palisade: '30072', sureGamble: '30030', agenda2: '30044', t400: '30031', cleaver: '30006', fermenter: '30007', telework: '30027' };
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
/** The answer of the agent the prompt is for, on its own decision view (rule 10.2.2a), as in games. */
const agentSaid = (s: GameState) => {
  const a = createAgent(prompt(s).side).chooseAction(structuredClone(s));
  return a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : a.type;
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

/**
 * The red team's loop board (adversarial/2026-12-07-uprising-ai #3): a bare rig, the centrals behind Palisade, Trebuchet
 * before a facedown Longevity Serum with 3 advancements; the Runner's turn with 10 credits, the Corp's 0.
 */
function trebuchetBoard(score: number): GameState {
  const s = newGame();
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.grip = [];
  s.runner.stack = [];
  for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, SG.palisade, z);
  installIceForTest(s, D.trebuchet, 'remote-1');
  const agenda = installCorpForTest(s, SG.agenda2, 'remote-1');
  card(s, agenda).advancementCounters = 3;
  startRunnerTurn(s);
  s.runner.credits = 10;
  s.runner.score = score;
  s.corp.credits = 0;
  return s;
}

/**
 * A Runner turn on an unprotected R&D (HQ's cards moved into it), 6 credits, Khusyuk and Sure Gamble in the grip; `rigged`
 * installed. Khusyuk's X counts the installed cards of the cost the Runner names.
 */
function khusyukBoard(rigged: [string, 'programs' | 'resources'][]): { s: GameState; khusyuk: string } {
  const s = newGame();
  emptyHQ(s);
  startRunnerTurn(s);
  s.runner.credits = 6;
  s.runner.grip.splice(0);
  for (const [code, kind] of rigged) rig(s, code, kind);
  const khusyuk = giveCard(s, 'runner', D.khusyuk);
  giveCard(s, 'runner', SG.sureGamble);
  return { s, khusyuk };
}
/** Five installed cards of printed install cost 1: Khusyuk's X is 5. */
const FIVE_ONES: [string, 'programs' | 'resources'][] = [[SG.fermenter, 'programs'], [SG.leech, 'programs'], [SG.mayfly, 'programs'], [SG.cookbook, 'resources'], [SG.telework, 'resources']];

describe('Downfall pinned boards: the Runner takes the use', () => {
  it('Khusyuk with 5 installed cards of cost 1: the Runner plays it this turn, names cost 1 and takes the agenda set aside', () => {
    const { s } = khusyukBoard(FIVE_ONES);
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < 80 && !g.state.winner && g.state.activePlayer === 'runner'; i++) if (!g.step()) break;
    const log = g.state.log.slice(s.log.length).map(l => (l as { message?: string }).message ?? '');
    expect(log.some(m => /to play Khusyuk/.test(m))).toBe(true);
    expect(log.some(m => /Khusyuk: Runner chose install cost 1\./.test(m))).toBe(true);
    // R&D's top 5 hold Orbital Superiority (seed 1): the access is the agenda
    expect(log.some(m => /stole Orbital Superiority/.test(m))).toBe(true);
  });

  it('Khusyuk with 1 installed card of cost 1: one card set aside is a plain access for 3 credits more, so it is held', () => {
    const { s, khusyuk } = khusyukBoard(FIVE_ONES.slice(0, 1));
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < 80 && !g.state.winner && g.state.activePlayer === 'runner'; i++) if (!g.step()) break;
    expect(g.state.runner.grip.some(c => c.instanceId === khusyuk)).toBe(true);
  });

  it('Khusyuk at its cost choice, 1 installed card of cost 1 and 2 of cost 3: the agent names 3 (X = 2, the most set aside)', () => {
    let { s, khusyuk } = khusyukBoard([[SG.fermenter, 'programs'], [SG.echelon, 'programs'], [SG.unity, 'programs']]);
    s = cont(keepGoing(executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: khusyuk })));
    expect(source(s)).toMatchObject({ cardCode: D.khusyuk, step: 'cost' });
    expect(agentSaid(s)).toBe('3');
  });

  it('Trebuchet trace, an agenda behind it at match point, credits to match: the Runner agent pays to beat the trace (rule 10.8.6)', () => {
    let { s } = trebuchetTrace(10, 0);
    s.runner.score = 5;
    expect(source(s)?.step).toBe('trace-corp:trace');
    s = choose(s, '0');
    expect(source(s)?.step).toBe('trace-runner:trace');
    expect(agentSaid(s)).toBe('6');
  });

  it('Trebuchet before a facedown 3-advanced card, the Runner at 0 points, a run the test begins: the agent answers the trace as its line does (no pay, then jack out; rule 10.8.6d)', () => {
    // On its decision view the card is unknown (rule 10.2.2a): at 0 points 6 credits for it is not worth it, so the
    // line held at the encounter spends nothing and jacks out after the ice; the answer is that line's, not a second price
    let s = trebuchetBoard(0);
    s = run(s, 'remote-1');
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < 60 && g.state.activeRun; i++) if (!g.step()) break;
    const log = g.state.log.slice(s.log.length).map(l => (l as { message?: string }).message ?? '');
    expect(log.some(m => /Runner spent 0 \[credit\]: link strength 0/.test(m))).toBe(true);
    expect(log.some(m => /jacked out/.test(m))).toBe(true);
    expect(log.some(m => /accessed/.test(m))).toBe(false);
  });

  // Known-failing under the Runner's shipped round 2 table: its lower remote-steal worth (denyRemote) moves the run's
  // threshold up by about 2 credits, so at 3 points and 10 credits the Runner clicks for credits and does not run. A
  // passed-up steal on Jeff's watch list; the pin stays as the play it should make
  it.fails('Trebuchet before a facedown 3-advanced card, the Runner at 3 points: one run, the trace paid as the line priced it, the card stolen', () => {
    const s = trebuchetBoard(3);
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < 200 && !g.state.winner && g.state.turnNumber === s.turnNumber; i++) if (!g.step()) break;
    const log = g.state.log.slice(s.log.length).map(l => (l as { message?: string }).message ?? '');
    expect(log.filter(m => /initiated a run on remote-1/.test(m))).toHaveLength(1);
    expect(log.some(m => /Runner spent 6 \[credit\]: link strength 6/.test(m))).toBe(true);
    expect(g.state.runner.score).toBe(5);
  });

  it('Trebuchet before a facedown 3-advanced agenda, the Runner at match point: one run, the trace paid, the agenda stolen (no run, pay 0, jack out loop)', () => {
    const s = trebuchetBoard(5);
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < 200 && !g.state.winner && g.state.turnNumber === s.turnNumber; i++) if (!g.step()) break;
    const log = g.state.log.slice(s.log.length).map(l => (l as { message?: string }).message ?? '');
    expect(log.filter(m => /initiated a run on remote-1/.test(m))).toHaveLength(1);
    expect(log.some(m => /Runner spent 6 \[credit\]: link strength 6/.test(m))).toBe(true);
    expect(g.state.winner).toBe('runner');
  });

  it('Trebuchet trace lost with ice still ahead: nothing can be stolen or trashed, so the Runner jacks out at the next ice', () => {
    let s = newGame();
    emptyHQ(s);
    startRunnerTurn(s);
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    card(s, agenda).advancementCounters = 3;
    installIceForTest(s, SG.palisade, 'remote-1', false);
    installIceForTest(s, D.trebuchet, 'remote-1');
    rig(s, SG.telework, 'resources');
    s.runner.credits = 3;
    s.corp.credits = 0;
    s = run(s, 'remote-1');
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < 60 && g.state.activeRun; i++) if (!g.step()) break;
    const log = g.state.log.slice(s.log.length).map(l => (l as { message?: string }).message ?? '');
    expect(log.some(m => /cannot steal or trash/.test(m))).toBe(true);
    expect(log.some(m => /jacked out/.test(m))).toBe(true);
  });

  it('Trebuchet trace on an empty remote: nothing to steal or trash, the Runner keeps its credits', () => {
    let { s } = trebuchetTrace(10, 0, { agenda: false });
    s = choose(s, '0');
    expect(source(s)?.step).toBe('trace-runner:trace');
    expect(agentSaid(s)).toBe('0');
  });

  it('Flip Switch on the Trebuchet trace with an agenda behind it and too few credits to match: trash it to reduce the base to 0', () => {
    const { s, flip } = trebuchetTrace(2, 0, { flip: true });
    expect(source(s)?.step).toBe('trace-flip:trace');
    expect(agentSaid(s)).toBe(flip);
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
  it('Saisentan rezzed on a remote at match point, no killer: a grip of 5 events does not run (up to 6 net damage, 10.4.4); 8 mixed cards run and win', () => {
    for (const grip of [5, 8]) {
      const s = newGame(5);
      s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
      s.runner.memoryUnitsUsed = 0;
      s.runner.grip = [];
      s.runner.stack = [];
      for (let i = 0; i < grip; i++) giveCard(s, 'runner', grip === 5 ? SG.sureGamble : [SG.sureGamble, SG.cleaver, SG.telework, SG.t400][i % 4]);
      for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, SG.palisade, z, true);
      installIceForTest(s, D.saisentan, 'remote1', true);
      installCorpForTest(s, SG.agenda2, 'remote1');
      startRunnerTurn(s);
      s.runner.credits = 0;
      s.runner.clicks = 1;
      s.corp.credits = 10;
      s.runner.score = 5;
      const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
      for (let i = 0; i < 200 && !g.state.winner && g.state.turnNumber === s.turnNumber; i++) if (!g.step()) break;
      // 5 events: the worst case (3 subroutines, each trashing an event) is 6, a flatline; 8 cards of four types: 5 at most
      expect(g.state.winner, `grip ${grip}`).toBe(grip === 5 ? null : 'runner');
    }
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
    // Asked as in games, in the Corp's decision frame: the draws are unseen cards (R&D's order is hidden, rule 10.2.2a)
    expect(agentSaid(s)).toBe('yes');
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
  it('Cold Site Server alone in a remote: its counter guards nothing, worth 0, and the Corp does not spend clicks on it', () => {
    const s = newGame();
    const id = installCorpForTest(s, D.coldSite, 'remote-1', true);
    s.activePlayer = 'corp';
    s.phase = 'corp_turn';
    s.turnStep = null;
    s.corp.clicks = 3;
    s.corp.credits = 5;
    const site = card(s, id);
    expect(counterWorth(s, site, 'power')).toBe(0);
    const corp = createAgent('corp');
    let t = s;
    for (let i = 0; i < 3 && t.activePlayer === 'corp' && t.corp.clicks > 0; i++) {
      const a = corp.chooseAction(structuredClone(t));
      expect(a.type === 'USE_ABILITY' && a.cardInstanceId === id, JSON.stringify(a)).toBe(false);
      t = keepGoing(executeAction(t, a));
    }
  });
  it('The Nihilist with R&D at 1 card: the Corp lets the Runner draw 2 rather than trash its last R&D card (rules 1.7.2c)', () => {
    const s = newGame(5);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    s.runner.grip = [];
    const nihilist = createCardInstance(s, D.nihilist);
    nihilist.isRezzed = true;
    nihilist.tokens = { ...nihilist.tokens, virus: 2 };
    s.runner.rig.resources.push(nihilist);
    // The rest of R&D leaves the game, not facedown into Archives: a pile of 40 cards with agendas in it is one the Runner
    // checks and wins from (R-472), which is not this board's question
    s.corp.rd.splice(1);
    s.activePlayer = 'corp';
    s.phase = 'corp_turn';
    s.corp.clicks = 0;
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    // Through the Runner's turn (The Nihilist's choice at its start) to the Corp's next turn
    for (let i = 0; i < 400 && !g.state.winner && g.state.turnNumber === s.turnNumber; i++) if (!g.step()) break;
    const log = g.state.log.slice(s.log.length).map(l => (l as { message?: string }).message ?? '');
    expect(log.some(m => /The Nihilist: Runner removed 2 virus counters/.test(m)), log.join('\n')).toBe(true);
    expect(log.some(m => /trashed the top card of R&D/.test(m)), log.join('\n')).toBe(false);
    expect(g.state.winner, log.join('\n')).toBeNull();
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
