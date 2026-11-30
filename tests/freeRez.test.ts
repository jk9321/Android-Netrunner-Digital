import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, cardDef, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { answerPrompt, freeRezSaving, simulate } from '../src/ai/prompts';
import { iceWorth } from '../src/ai/iceValues';
import { pendingFreeRezzes } from '../src/ai/freeRez';
import { RATES } from '../src/ai/valueModel';
import { giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, scoreForTest } from './helpers';

const PALISADE = '30072'; // barrier, rez 3
const WHITESPACE = '30074'; // code gate
const PHAROS = '30063'; // barrier, rez 7
const SEND_A_MESSAGE = '30069'; // 5/3: when scored or stolen, rez 1 installed ice ignoring all costs
const UNLEASH = '36044';
const UNITY = '30026'; // decoder only: barriers stop this Runner

/** Mid-game: HQ and R&D behind rezzed Palisades, a Runner with a decoder, an empty HQ. */
function board(): GameState {
  const s = newGame(3);
  s.corp.hq = [];
  installIceForTest(s, PALISADE, 'rd', true);
  installIceForTest(s, PALISADE, 'hq', true);
  installProgramForTest(s, UNITY);
  s.runner.credits = 6;
  s.turnNumber = 7;
  return s;
}

/** Send a Message in a remote behind a rezzed Whitespace, `counters` advanced. */
function withSendAMessage(s: GameState, counters: number): string {
  installIceForTest(s, WHITESPACE, 'remote1', true);
  const id = installCorpForTest(s, SEND_A_MESSAGE, 'remote1');
  s.corp.servers.remote1.root[0].advancementCounters = counters;
  return id;
}

// Send a Message: "When this agenda is scored or stolen, you may rez 1 installed piece of ice, ignoring all costs."
// Ignoring all costs makes the rez cost 0 (rules 1.16.5c); the Runner must steal an agenda it accesses (rules 7.1.6, 7.2.3).
describe('Corp AI cheats out expensive ice with a free rez (plan.freeRez)', () => {
  it('counts an installed Send a Message, and Unleash only while the Runner has a tag to remove', () => {
    const s = board();
    expect(pendingFreeRezzes(s)).toBe(0);
    withSendAMessage(s, 0);
    expect(pendingFreeRezzes(s)).toBe(1);
    giveCard(s, 'corp', UNLEASH);
    expect(pendingFreeRezzes(s)).toBe(1);
    s.runner.tags = 1;
    expect(pendingFreeRezzes(s)).toBe(2);
  });

  it('values an unaffordable Pharos as ice it will have while Send a Message is installed', () => {
    let s = board();
    s.corp.credits = 2;
    const id = installIceForTest(s, PHAROS, 'rd', false);
    const pharos = () => s.corp.servers.rd.ice.find(c => c.instanceId === id)!;
    expect(iceWorth(s, pharos(), 'corp')).toBe(RATES.ice);
    s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
    withSendAMessage(s, 0);
    expect(iceWorth(s, pharos(), 'corp')).toBeGreaterThan(RATES.ice + 2);
  });

  it('installs Pharos it cannot pay for while Send a Message waits on the board (ice pacing)', () => {
    const s = board();
    s.corp.credits = 4;
    installIceForTest(s, PALISADE, 'remote1', true);
    withSendAMessage(s, 2);
    giveCard(s, 'corp', PHAROS);
    const installsPharos = () =>
      new HeuristicCorpAI().rankMainActions(s).some(r => r.action.type === 'INSTALL_CARD' && cardDef(s.corp.hq.find(c => c.instanceId === (r.action as { cardInstanceId: string }).cardInstanceId)!).title === 'Pharos' && r.score > -Infinity);
    // (the rule-tier ranking)
    expect(installsPharos()).toBe(true);
  });

  // 'with Send a Message one advance from scored and 4 credits, installs Pharos first and rezzes it for free' is pinned
  // known-failing in tests/stageDPins.test.ts (Stage C, ruling 16:10Z): the same board and the same assertions

  it('the free rez goes to the ice that saves the most, when the Corp could pay for either', () => {
    const s = board();
    s.runner.rig.programs = []; // no breakers: every barrier is a full stop, so only the rez cost tells them apart
    s.runner.memoryUnitsUsed = 0;
    s.corp.credits = 10;
    installIceForTest(s, PALISADE, 'remote2', false);
    installIceForTest(s, PHAROS, 'remote3', false);
    withSendAMessage(s, 5);
    let after = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: s.corp.servers.remote1.root[0].instanceId });
    const prompt = activePrompt(after);
    expect(prompt?.kind === 'effect_cards' ? prompt.source.cardCode : undefined).toBe(SEND_A_MESSAGE);
    after = executeAction(after, answerPrompt(after, 'corp', undefined, true));
    expect(after.corp.servers.remote3.ice[0].isRezzed).toBe(true);
    expect(after.corp.servers.remote2.ice[0].isRezzed).toBe(false);
    expect(after.corp.credits).toBe(10);
  });
});

// F148 (issue #81). Rules 1.16.5c: "If a player is directed to ignore "all costs", all elements of the relevant cost are
// removed, including additional costs, so that the total cost becomes 0." Send a Message and Unleash rez ice ignoring
// all costs, so the Corp's credits don't limit which ice it can pick: the free rez saves the ice's rez cost whatever the
// Corp could pay now (freeRezSaving). Before the fix the Corp declined Send a Message's rez of Pharos (rez 7) below 7
// credits: freeRezSaving gave such ice nothing, and the board alone priced the rez 0.92 below no rez at 0 and 2 credits
// (the Corp's board +1.42 for Pharos, the Runner's rig term +2.34 for a barrier it now sees: iceTypeOdds counts rezzed ice).
describe('F148: the free rez is taken whatever the Corp can pay (issue #81)', () => {
  /** The issue's snapshot (main a5d5962, seed 618844438, turn 9): Send a Message put back and scored again at `credits`. */
  function issue81(credits: number): { state: GameState; pharos: string } {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/bug-report-81-sam.json', import.meta.url), 'utf8'));
    s.corp.scoreArea = s.corp.scoreArea.filter(c => c.cardCode !== SEND_A_MESSAGE);
    s.corp.score -= 3;
    s.corp.credits = credits;
    const pharos = s.corp.servers.hq.ice.find(c => c.cardCode === PHAROS && !c.isRezzed)!.instanceId;
    return { state: scoreForTest(s, SEND_A_MESSAGE), pharos };
  }
  const named = (a: GameAction): string[] => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : []);

  it.each([0, 2, 6, 7])("rezzes Pharos, the only unrezzed ice, at %i credits (the issue's snapshot)", credits => {
    const { state, pharos } = issue81(credits);
    const prompt = activePrompt(state);
    expect(prompt?.kind === 'effect_cards' ? prompt.source.cardCode : undefined).toBe(SEND_A_MESSAGE);
    const action = createAgent('corp', 'normal').chooseAction(state);
    expect(named(action)).toEqual([pharos]);
    const after = executeAction(state, action);
    expect(after.corp.servers.hq.ice.find(c => c.instanceId === pharos)?.isRezzed).toBe(true);
    expect(after.corp.credits).toBe(credits);
  });

  it('counts the rez cost an unaffordable ice saves, less its move on the board', () => {
    const { state, pharos } = issue81(2);
    const prompt = activePrompt(state)!;
    const rez = simulate(state, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: prompt.id, choice: { kind: 'effect_cards', cardInstanceIds: [pharos] } } as GameAction)!;
    const none = simulate(state, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: prompt.id, choice: { kind: 'effect_cards', cardInstanceIds: [] } } as GameAction)!;
    const ice = (s: GameState) => s.corp.servers.hq.ice.find(c => c.instanceId === pharos)!;
    expect(freeRezSaving(state, rez)).toBeCloseTo(7 - (iceWorth(rez, ice(rez), 'corp') - iceWorth(state, ice(state), 'corp')), 9);
    expect(freeRezSaving(state, none)).toBe(0);
  });

  // Before F148 both of these rezzed Palisade: it alone was counted a saving (3 less its move), Pharos none
  it('Send a Message: rezzes Pharos (rez 7) over Palisade (rez 3) at 4 credits, where only Palisade could be paid for', () => {
    const s = board();
    s.runner.rig.programs = []; // no breakers: both barriers are full stops
    s.runner.memoryUnitsUsed = 0;
    s.corp.credits = 4;
    installIceForTest(s, PALISADE, 'remote2', false);
    installIceForTest(s, PHAROS, 'remote3', false);
    withSendAMessage(s, 5);
    let after = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: s.corp.servers.remote1.root[0].instanceId });
    after = executeAction(after, answerPrompt(after, 'corp', undefined, true));
    expect(after.corp.servers.remote3.ice[0].isRezzed).toBe(true);
    expect(after.corp.servers.remote2.ice[0].isRezzed).toBe(false);
    expect(after.corp.credits).toBe(4);
  });

  it('Unleash: rezzes Pharos (rez 7) over Palisade (rez 3) at 4 credits, where only Palisade could be paid for', () => {
    const s = board();
    s.runner.rig.programs = [];
    s.runner.memoryUnitsUsed = 0;
    s.runner.tags = 1;
    s.corp.credits = 4;
    installIceForTest(s, PALISADE, 'remote2', false);
    installIceForTest(s, PHAROS, 'remote3', false);
    const unleash = giveCard(s, 'corp', UNLEASH);
    let after = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: unleash });
    expect(activePrompt(after)?.kind).toBe('effect_cards');
    after = executeAction(after, answerPrompt(after, 'corp', undefined, true));
    expect(after.corp.servers.remote3.ice[0].isRezzed).toBe(true);
    expect(after.corp.servers.remote2.ice[0].isRezzed).toBe(false);
    expect(after.corp.credits).toBe(4);
    expect(after.runner.tags).toBe(0);
  });

  it('with no unrezzed ice, scoring Send a Message rezzes nothing and the answer saves nothing', () => {
    const s = board();
    s.corp.credits = 2;
    withSendAMessage(s, 5);
    const before = structuredClone(s);
    const after = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: s.corp.servers.remote1.root[0].instanceId });
    const prompt = activePrompt(after);
    const answered = prompt ? executeAction(after, answerPrompt(after, 'corp', undefined, true)) : after;
    for (const server of Object.values(answered.corp.servers)) for (const ice of server.ice) expect(ice.isRezzed).toBe(true);
    expect(freeRezSaving(after, answered)).toBe(0);
    expect(answered.corp.credits).toBe(before.corp.credits);
  });
});
