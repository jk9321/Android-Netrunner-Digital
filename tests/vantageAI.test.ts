import { describe, expect, it } from 'vitest';
import { activePrompt, ALL_CARDS, cardDef, createCardInstance, executeAction, GameState, getLegalActions } from '../src/core';
import { accessWorth } from '../src/ai/effectValues';
import { answerPrompt, meliesSide } from '../src/ai/prompts';
import { bestBreakPlan, chainReactionBonus, runBudget, tagCost } from '../src/ai/runs';
import { runRank } from './helpers/pricing';
import { perfectRecallTarget } from '../src/ai/corp/rez';
import { bakerWantsFuel, boardPlansWorth } from '../src/ai/cardPlans';
import { createAgent } from '../src/ai';
import { giveCard, installIceForTest, installProgramForTest, newGame, run, runIntoFirstIce, runnerInstall, setIdentity, startRunnerTurn } from './helpers';

const V = { caveat: '36032', corsair: '36004', methuselah: '36020', baker: '36015', ansel2: '36028', paywall: '36052', grubber: '36050' };
const agendaWorth = (points: number) => ALL_CARDS.find(d => d.type_code === 'agenda' && d.agenda_points === points && d.pack_code === 'sg')!.code;
const AGENDA_2 = agendaWorth(2);
const AGENDA_3 = agendaWorth(3);
const CHAIN_REACTION = '36001';

/** A stealth console holding `credits` hosted credits. */
function methuselah(s: GameState, credits: number): void {
  const c = createCardInstance(s, V.methuselah);
  c.isRezzed = true;
  c.tokens.credit = credits;
  s.runner.rig.hardware.push(c);
}

describe('AI with Vantage Point cards', () => {
  it('Méliès U: varies the secret side by turn, mostly HQ and R&D', () => {
    const s = newGame();
    const picks: Record<string, number> = {};
    for (let t = 1; t <= 120; t++) {
      s.turnNumber = t;
      picks[meliesSide(s)] = (picks[meliesSide(s)] ?? 0) + 1;
    }
    expect(Object.keys(picks).sort()).toEqual(['archives', 'hq', 'rd']);
    expect(picks.archives).toBeLessThan(picks.hq);
    // Same game and turn: same pick
    s.turnNumber = 7;
    expect(meliesSide(s)).toBe(meliesSide(s));
  });

  // Caveat Emptor's mode by the Corp's credits: deleted with its prompt block in untangle U-M commit 1 (D15, quiet in the
  // fire count); scoredAnswer answers, its legal answer pinned in tests/umirrorQuiet.test.ts

  it('Corsair: plans on its -3 strength ability only with stealth credits to pay for it', () => {
    const s = newGame();
    startRunnerTurn(s);
    installProgramForTest(s, V.corsair);
    const id = installIceForTest(s, V.grubber, 'hq'); // barrier, strength 5
    const grubber = s.corp.servers.hq.ice.find(c => c.instanceId === id)!;
    expect(bestBreakPlan(s, grubber, 2)).toBeNull();
    methuselah(s, 2);
    const plan = bestBreakPlan(s, grubber, 2);
    expect(plan?.breaker.cardCode).toBe(V.corsair);
    expect(plan?.boostsNeeded).toBe(2); // 5 strength: two -3s
    expect(plan?.credits).toBe(4); // 2 lowers and 2 breaks
  });

  // Untangle U1c commit 2 (runScore deleted with the fenced path, tracker R-140; this pin now reads the ranking's walk price,
  // tests/helpers/pricing.ts runRank): the walk does not price Baker's redirect ("When you would approach Archives, you may
  // pay 1 credit to instead change the attacked server to HQ or R&D"; walk/tolls.ts says so). Known-failing, tracker R-211
  // (a walk fact at the Archives approach, R-D 2c); the dead `baker` run option went in R-D 3a c1. Fails on its assertion:
  // Archives (empty, no ice) is read as worth nothing beside HQ's run, with Baker and a stealth credit to redirect there
  it.fails('Baker: a run on Archives is worth about the run on HQ, with a stealth credit to redirect (R-211)', () => {
    let s = newGame();
    startRunnerTurn(s);
    s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
    const baker = createCardInstance(s, V.baker);
    baker.isRezzed = true;
    s.runner.rig.programs.push(baker);
    methuselah(s, 1);
    const hq = runRank(s, 'hq');
    expect(hq).toBeGreaterThan(0);
    expect(runRank(s, 'archives')).toBeGreaterThan(hq - 1.5);
  });

  it('Ansel 2.0: spends its 2 clicks on the two worst subroutines together', () => {
    let s = newGame();
    installIceForTest(s, V.ansel2, 'hq');
    s = runIntoFirstIce(s, 'hq');
    s.runner.clicks = 3;
    expect(s.activeRun?.encounter).toBeTruthy();
    const action = createAgent('runner', 'normal').chooseAction(s);
    expect(action.type).toBe('BIOROID_BREAK');
    if (action.type !== 'BIOROID_BREAK') return;
    expect(action.subroutineIndices).toHaveLength(2);
    expect(action.subroutineIndices).toContain(3); // end the run
    expect(getLegalActions(s, 'runner')).toContainEqual(action);
  });

  it('Perfect Recall: reveals the best agenda in HQ on an HQ run', () => {
    let s = newGame();
    s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'agenda');
    const small = createCardInstance(s, AGENDA_2);
    const big = createCardInstance(s, AGENDA_3);
    s.corp.hq.push(small, big);
    s = run(s, 'hq');
    expect(s.activeRun).toBeTruthy();
    expect(perfectRecallTarget(s)).toBe(big.instanceId);
  });

  it('Chain Reaction: a run on a central it still needs earns a share of the play, while the clicks last', () => {
    const s = newGame();
    startRunnerTurn(s);
    installIceForTest(s, V.grubber, 'hq');
    installIceForTest(s, V.paywall, 'rd');
    expect(chainReactionBonus(s, 'archives')).toBe(0); // not in the grip
    giveCard(s, 'runner', CHAIN_REACTION);
    s.runner.clicks = 4;
    const first = chainReactionBonus(s, 'archives');
    expect(first).toBeGreaterThan(0);
    s.runsThisTurn.push({ server: 'archives', successful: true });
    expect(chainReactionBonus(s, 'archives')).toBe(0); // done already
    s.runner.clicks = 3;
    expect(chainReactionBonus(s, 'hq')).toBeCloseTo(first * 1.5); // 2 left to run
    s.runner.clicks = 2;
    expect(chainReactionBonus(s, 'hq')).toBe(0); // no click left to play it after the runs
  });

  // 'Myōshu: saves toward 10 credits' tested the ranking's myoshuSaving (Step 4 Stage C7: deleted with its only reader);
  // the planned turn's worth of the saved credits is tests/cardPlans.test.ts

  it('plans runs with the credits that pay only during runs (Methuselah, Touchstone)', () => {
    const s = newGame();
    startRunnerTurn(s);
    const pool = runBudget(s);
    methuselah(s, 2);
    expect(runBudget(s)).toBe(pool + 2);
  });

  it('Rotary: takes the tag for the extra access when an access is worth more than the tag', () => {
    let s = newGame();
    startRunnerTurn(s);
    setIdentity(s, 'runner', '36009'); // Vic: the first tag a turn is cheap
    [s] = runnerInstall(s, '36014');
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    for (let i = 0; i < 30 && s.activeRun; i++) {
      const p = activePrompt(s);
      if (p?.kind === 'effect_choice' && p.source.cardCode === '36014') {
        const a = answerPrompt(s, 'runner');
        expect(a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId).toBe(accessWorth(s, 'any') > tagCost(s) ? 'tag' : 'no');
        expect(accessWorth(s, 'any')).toBeGreaterThan(tagCost(s));
        return;
      }
      s = executeAction(s, createAgent(p?.side ?? 'runner', 'normal').chooseAction(s));
    }
    throw new Error('no Rotary prompt');
  });

  // R-C2 Part 3 (F3, Jeff 2026-12-01 12:38Z) deleted Methuselah's own feed rule (A15): the deciding Runner's answer chain
  // (its honest view, as it plays) answers. Jeff's Sourdough behaviour holds there: a live Touchstone is not fed, a dead
  // second Methuselah is. The bare chain on the true state (answerPrompt with no agent) would feed the Touchstone in both.
  it('Methuselah: feeds it only a copy of installed hardware, never a card it still wants (Jeff, Sourdough)', () => {
    let s = newGame();
    startRunnerTurn(s);
    [s] = runnerInstall(s, V.methuselah);
    s.runner.grip = [];
    s.runner.credits = 10;
    giveCard(s, 'runner', '36021');
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    let a = createAgent('runner', 'normal').chooseAction(structuredClone(s));
    expect(a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds).toEqual([]);
    s = newGame();
    startRunnerTurn(s);
    [s] = runnerInstall(s, V.methuselah);
    s.runner.grip = [];
    giveCard(s, 'runner', '36021');
    const copy = giveCard(s, 'runner', V.methuselah);
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    a = createAgent('runner', 'normal').chooseAction(structuredClone(s));
    expect(a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds).toEqual([copy]);
  });

  it('Baker: the first stealth credit is worth a Baker run past central ice, the rest run money', () => {
    let s = newGame();
    startRunnerTurn(s);
    methuselah(s, 0);
    expect(boardPlansWorth(s, 'runner')).toBe(0); // no Baker
    [s] = runnerInstall(s, V.baker);
    expect(bakerWantsFuel(s)).toBe(true);
    s.runner.rig.hardware.find(c => c.cardCode === V.methuselah)!.tokens.credit = 1;
    const one = boardPlansWorth(s, 'runner');
    expect(one).toBeGreaterThan(1);
    s.runner.rig.hardware.find(c => c.cardCode === V.methuselah)!.tokens.credit = 3;
    expect(boardPlansWorth(s, 'runner')).toBe(one); // only the first is Baker's
    expect(bakerWantsFuel(s)).toBe(false);
  });
});

