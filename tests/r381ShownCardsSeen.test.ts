import { describe, expect, it } from 'vitest';
import '../src/ai';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { bottomedOutOfReach, promptInPlaceIds } from '../src/ai/promptOutcome';
import { honestPromptView } from '../src/ai/runner/prompt';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { runnerUnknownSlots } from '../src/ai/runnerReply';
import { answerPrompt } from '../src/ai/prompts';
import { seenArrivals } from '../src/ai/promptOutcome';
import { isIcebreaker } from '../src/core/engine/ice';
import { GameAction, GameState, cardDef, createCardInstance, executeAction } from '../src/core';
import { giveCard, newGame, passTurn, play, runnerInstall, setIdentity, startRunnerTurn, useAbility } from './helpers';

// R-381: a card a prompt shows by face counts as seen when it reaches the hand, named or not, on the decision's own
// prompt; the stack cards a look at or reveal of the top shows keep their place in the Runner's honest view (the card
// fact promptShows.stackTop); and a swap (a chosen departure for a seen arrival) prices the departure's count on the
// board without the arrival, so one card swapped for the same card nets 0.
const BLUEBERRY = '26012';
const CLASS_ACT = '26018';
const Q_LOOP = '26077';
const SMC = '26090';
const AU_CO = '35046';
const DOCKLANDS = '30013'; // unique: a second copy is dead with one installed
const SURE_GAMBLE = '30030';
const CARMEN = '30015';
const TUNNEL = '33081'; // Tunnel Vision, a program the Q-Loop reveal installs
const NUKA = '33092'; // Dr. Nuka Vrolyck: unique draw engine
const BACKSTITCHING = '33019';
const HERMES = '34014'; // a console: a second copy is dead with one installed
const STEELSKIN = '33004';

const ids = (a: GameAction): string[] => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : []);
const titles = (s: GameState, a: GameAction) => ids(a).map(id => cardDef([...s.runner.stack, ...s.runner.grip, ...s.corp.rd].find(c => c.instanceId === id)!).title);

/** Runner's turn, `codes` put on top of the stack in order, then `setup` (installs) and the card played or used. */
function onTop(codes: string[], setup: (s: GameState) => GameState = s => s): { s: GameState; top: string[] } {
  let s: GameState = structuredClone(newGame(1));
  startRunnerTurn(s);
  s = structuredClone(setup(s));
  const top = codes.map(code => createCardInstance(s, code));
  s.runner.stack = [...top, ...s.runner.stack];
  return { s, top: top.map(c => c.instanceId) };
}

describe('R-381: tutors read the cards they are shown', () => {
  it('Blueberry!™ Diesel: the same pick in both orders of the top 2, never the live card', () => {
    const picks = [[DOCKLANDS, SURE_GAMBLE], [SURE_GAMBLE, DOCKLANDS]].map(order => {
      let { s } = onTop(order, b => runnerInstall(b, DOCKLANDS)[0]);
      s.runner.credits = 5;
      s = play(s, 'runner', giveCard(s, 'runner', BLUEBERRY));
      expect(s.pendingPrompts[0]?.kind).toBe('effect_cards');
      return titles(s, new HeuristicRunnerAI().chooseAction(s));
    });
    expect(picks[0]).toEqual(picks[1]);
    expect(picks[0]).not.toContain('Sure Gamble');
  });

  /** The Class Act installed, `drawn` then `next` on top of the stack, one basic draw: its bottom prompt. */
  function classAct(drawn: string, next: string, noBreakers = false): { s: GameState; drawn: string; next: string } {
    let { s, top } = onTop([drawn, next], b => {
      let t = runnerInstall(b, CLASS_ACT)[0];
      if (noBreakers) t = { ...t, runner: { ...t.runner, stack: t.runner.stack.filter(c => !isIcebreaker(c)) } };
      if (drawn === DOCKLANDS || next === DOCKLANDS) t = runnerInstall(structuredClone(t), DOCKLANDS)[0];
      return t;
    });
    s.runner.clicks = 3;
    s = executeAction(s, { type: 'DRAW_CARD', player: 'runner' });
    expect(s.pendingPrompts[0]?.kind).toBe('effect_cards');
    return { s, drawn: top[0], next: top[1] };
  }

  it('The Class Act: swapping a card for the same card ties; the dead copy goes to the bottom in either place', () => {
    // identical: today's first option (the drawn one) stands only on an exact tie. No breakers in this stack: the deck's
    // average is summed in stack order, and their prices have no exact float, so the two orders would differ in the last bit
    const same = classAct(SURE_GAMBLE, SURE_GAMBLE, true);
    expect(ids(new HeuristicRunnerAI().chooseAction(same.s))).toEqual([same.drawn]);
    const a = classAct(DOCKLANDS, SURE_GAMBLE);
    expect(ids(new HeuristicRunnerAI().chooseAction(a.s))).toEqual([a.drawn]);
    const b = classAct(SURE_GAMBLE, DOCKLANDS);
    expect(ids(new HeuristicRunnerAI().chooseAction(b.s))).toEqual([b.next]);
  });

  /** The Class Act and `installs` installed, `grip` in the grip, `drawn` then `next` on top: its bottom prompt. */
  function classActWith(drawn: string, next: string, installs: string[], grip: string[]): { s: GameState; drawn: string; next: string } {
    let { s, top } = onTop([drawn, next], b => {
      let t = runnerInstall(b, CLASS_ACT)[0];
      for (const code of installs) t = runnerInstall(structuredClone(t), code)[0];
      return t;
    });
    for (const code of grip) giveCard(s, 'runner', code);
    s.runner.clicks = 3;
    s.runner.credits = 10;
    s = executeAction(s, { type: 'DRAW_CARD', player: 'runner' });
    expect(s.pendingPrompts[0]?.kind).toBe('effect_cards');
    return { s, drawn: top[0], next: top[1] };
  }

  it('The Class Act: Dr. Nuka Vrolyck is kept over a duplicate, in either place', () => {
    const a = classActWith(BACKSTITCHING, NUKA, [], [BACKSTITCHING]);
    expect(ids(new HeuristicRunnerAI().chooseAction(a.s))).toEqual([a.drawn]);
    const b = classActWith(NUKA, BACKSTITCHING, [], [BACKSTITCHING]);
    expect(ids(new HeuristicRunnerAI().chooseAction(b.s))).toEqual([b.next]);
  });

  it('The Class Act: a dead second console goes to the bottom, in either place', () => {
    const a = classActWith(HERMES, STEELSKIN, [HERMES], []);
    expect(ids(new HeuristicRunnerAI().chooseAction(a.s))).toEqual([a.drawn]);
    const b = classActWith(STEELSKIN, HERMES, [HERMES], []);
    expect(ids(new HeuristicRunnerAI().chooseAction(b.s))).toEqual([b.next]);
  });

  it('bottomedOutOfReach: The Class Act draw plus bottom takes the bottomed card out; a shuffle after it does not match', () => {
    const { s, drawn } = classActWith(SURE_GAMBLE, CARMEN, [], []);
    const p = s.pendingPrompts[0]!;
    const after = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: [drawn] } });
    expect(after.runner.stack[after.runner.stack.length - 1].instanceId).toBe(drawn);
    const out = bottomedOutOfReach(s, after, 'runner');
    expect(out.runner.stack.map(c => c.instanceId)).toEqual(after.runner.stack.slice(0, -1).map(c => c.instanceId));
    const shuffled = { ...after, runner: { ...after.runner, stack: [...after.runner.stack].reverse() } };
    expect(bottomedOutOfReach(s, shuffled, 'runner')).toBe(shuffled);
    // a shuffle that happens to put the old bottom card on top does not match either
    const oldBottom = s.runner.stack[s.runner.stack.length - 1];
    const lifted = { ...after, runner: { ...after.runner, stack: [oldBottom, ...after.runner.stack.filter(c => c !== oldBottom)] } };
    expect(bottomedOutOfReach(s, lifted, 'runner')).toBe(lifted);
    expect(bottomedOutOfReach(s, after, 'corp')).toBe(after);
    expect(bottomedOutOfReach(s, s, 'runner')).toBe(s);
  });

  it('AU Co.: the same card trashed in any order of the top 3', () => {
    const codes = ['30075', '30068', '30072']; // Hedge Fund, Orbital Superiority, Palisade
    const picks = [0, 1, 2].map(r => {
      const order = [...codes.slice(r), ...codes.slice(0, r)];
      let s: GameState = structuredClone(newGame(1));
      setIdentity(s, 'corp', AU_CO);
      s.corp.identity.tokens.power = 2;
      const top = order.map(code => createCardInstance(s, code));
      s.corp.rd = [...top, ...s.corp.rd];
      startRunnerTurn(s);
      s = passTurn(s);
      for (let n = 0; n < 5 && s.pendingPrompts[0]?.kind !== 'effect_cards'; n++) {
        const p = s.pendingPrompts[0];
        expect(p?.side).toBe('corp');
        s = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p!.id, choice: { kind: 'effect_choice', optionId: 'use' } });
      }
      const pick = createAgent('corp', 'normal').chooseAction(s);
      return ids(pick).map(id => top.find(c => c.instanceId === id)!.cardCode);
    });
    expect(picks[1]).toEqual(picks[0]);
    expect(picks[2]).toEqual(picks[0]);
  });

  it('AU Co.: the 2 cards it adds to HQ are seen on its real prompt, unseen on a simulated step', () => {
    let s: GameState = structuredClone(newGame(1));
    setIdentity(s, 'corp', AU_CO);
    s.corp.identity.tokens.power = 2;
    const top = ['30075', '30068', '30072'].map(code => createCardInstance(s, code));
    s.corp.rd = [...top, ...s.corp.rd];
    startRunnerTurn(s);
    s = passTurn(s);
    for (let n = 0; n < 5 && s.pendingPrompts[0]?.kind !== 'effect_cards'; n++) {
      const p = s.pendingPrompts[0]!;
      s = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'use' } });
    }
    const p = s.pendingPrompts[0]!;
    const trash: GameAction = { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: [top[0].instanceId] } };
    const after = executeAction(s, trash);
    const none = new Set<string>();
    expect(seenArrivals(s, trash, after, 'corp', { real: true, rootRd: none }).sort()).toEqual([top[1].instanceId, top[2].instanceId].sort());
    expect(seenArrivals(s, trash, after, 'corp', { real: false, rootRd: none })).toEqual([]);
  });

  it('Prognostic Q-Loop: the revealed program is installed', () => {
    let { s, top } = onTop([TUNNEL], b => runnerInstall(b, Q_LOOP)[0]);
    s.runner.credits = 10;
    const qLoop = s.runner.rig.hardware.find(c => c.cardCode === Q_LOOP)!;
    s = useAbility(s, 'runner', qLoop.instanceId, 0);
    expect(s.pendingPrompts[0]?.kind).toBe('effect_cards');
    expect(ids(new HeuristicRunnerAI().chooseAction(s))).toEqual([top[0]]);
  });

  /** The honest view of the Runner's prompt on `s` (as runnerAI.ts promptAnswer builds it). */
  const honest = (s: GameState) => honestPromptView(s, { view: runnerDecisionView(s), slots: x => runnerUnknownSlots(x), memory: undefined, answer: x => answerPrompt(x, 'runner', undefined) });

  it('LEAK: a search whose matching card happens to be on top places nothing (identity only)', () => {
    let { s, top } = onTop([CARMEN], b => runnerInstall(b, SMC)[0]);
    s.runner.credits = 10;
    const smc = s.runner.rig.programs.find(c => c.cardCode === SMC)!;
    s = useAbility(s, 'runner', smc.instanceId, 0);
    expect(s.pendingPrompts[0]?.kind).toBe('effect_cards');
    expect(s.runner.stack[0].instanceId).toBe(top[0]);
    expect(promptInPlaceIds(s).size).toBe(0);
    expect(honest(s).view.runner.stack.map(c => c.instanceId)).toEqual(runnerDecisionView(s).runner.stack.map(c => c.instanceId));
  });

  it('LEAK: below the shown top 2 the honest view does not read the real stack', () => {
    const views = [false, true].map(reverse => {
      let { s } = onTop([DOCKLANDS, SURE_GAMBLE], b => runnerInstall(b, DOCKLANDS)[0]);
      if (reverse) s.runner.stack = [...s.runner.stack.slice(0, 2), ...s.runner.stack.slice(2).reverse()];
      s.runner.credits = 5;
      s = play(s, 'runner', giveCard(s, 'runner', BLUEBERRY));
      const inPlace = promptInPlaceIds(s);
      expect(inPlace.size).toBe(2);
      const v = honest(s).view.runner.stack;
      expect(v.slice(0, 2).map(c => c.instanceId)).toEqual(s.runner.stack.slice(0, 2).map(c => c.instanceId));
      return v.slice(2).map(c => c.instanceId);
    });
    expect(views[1]).toEqual(views[0]);
  });
});
