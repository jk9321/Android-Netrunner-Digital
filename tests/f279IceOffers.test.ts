import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { builtBoard } from '../src/ai/boards';
import { RankedCandidate, asRanked, corpCandidates, plannerIntake } from '../src/ai/corp/candidates';
import { iceCount, iceRedirect, place, scoringShort } from '../src/ai/corp/placement';
import { inDecision } from '../src/ai/handValues';
import { plan } from '../src/ai/pricing';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { corpDecisionView } from '../src/ai/turnPlanner';

/**
 * Jeff's playtest #107 (netrunner-ai/playtests/report-107-review.md finding 1; tracker F279): the Corp stacked 5 ice on
 * its scoring remote while HQ and R&D kept 1 each, and the Runner won off R&D. The ice redirect (corp/placement.ts
 * iceRedirect) sent every remote ice to the scoring remote while it did not hold, and under plan.corpDebts.placementRules
 * that destination was the card's only candidate. plan.iceOffers retires the redirect: an ice install is offered at HQ,
 * R&D and the scoring remote, and the planner's intake keeps the scoring remote's ice (its 'remote' slot); the
 * look-ahead weighs them. Rules: ice costs 1 credit per ice already protecting the server (8.5.11a).
 * Move numbers index the fixture's moves (the board before that move).
 */
interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-107.json', import.meta.url), 'utf8'));

function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean };
const iceIn = (s: GameState, title: string): CardInstance => s.corp.hq.find(c => cardDef(c).title === title)!;
const newRemote = (s: GameState, card: CardInstance) =>
  getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && (a as Install).cardInstanceId === card.instanceId && (a as Install).asNewRemote) as Install;
const at = (card: CardInstance, server: string) => ({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, targetServerId: server }) as unknown as Install;
const inCorp = <T>(s: GameState, f: (v: GameState) => T): T => {
  const v = corpDecisionView(s);
  return inDecision(v, 'corp', () => f(v));
};
const off = <T>(fn: () => T): T => {
  const was = tuning.plan;
  try {
    applyPlanOff('iceOffers');
    return fn();
  } finally {
    tuning.plan = was;
  }
};
/** The servers the order offers an install of `card` at. */
const offered = (s: GameState, card: CardInstance) =>
  inCorp(s, v => corpCandidates(v, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })
    .filter(c => c.action.type === 'INSTALL_CARD' && (c.action as Install).cardInstanceId === card.instanceId)
    .map(c => (c.action as Install).targetServerId ?? 'new'));

describe('F279 (#107): ice is offered at HQ, R&D and the scoring remote (plan.iceOffers)', () => {
  it('the switch is on and the placement debt still is (plan.corpDebts.placementRules)', () => {
    expect(plan().iceOffers).toBe(true);
    expect(plan().corpDebts.placementRules).toBe(true);
  });

  it('T8 #123: Tatu-Bola is offered at HQ (it changes the count there, Fujii in HQ) and at remote-1; off: remote-1 alone', () => {
    const s = replayTo(123);
    const tatu = iceIn(s, 'Tatu-Bola');
    expect(s.corp.hq.some(c => cardDef(c).title === 'Fujii Asset Retrieval')).toBe(true);
    inCorp(s, v => {
      expect(scoringShort(v)?.id).toBe('remote-1');
      expect(iceCount(v, at(tatu, 'remote-1'), tatu, builtBoard(v, at(tatu, 'remote-1')))?.improves).toBe(false);
      expect(iceCount(v, at(tatu, 'hq'), tatu, builtBoard(v, at(tatu, 'hq')))?.staked).toBe(true);
      // The redirect is not asked: a new remote's install goes where the other rules put it
      expect(place(v, tatu, { from: newRemote(v, tatu), held: null })[0].reason).not.toBe('iceRedirect');
    });
    expect(offered(s, tatu)).toEqual(expect.arrayContaining(['hq', 'rd', 'remote-1']));
    expect(off(() => offered(s, tatu))).toEqual(['remote-1']);
    expect(off(() => inCorp(s, v => iceRedirect(v, newRemote(v, tatu))))).toMatchObject({ targetServerId: 'remote-1' });
  });

  it("T8 #123: the planner's intake takes ice at HQ and at remote-1; with a short K the 'remote' slot keeps remote-1's", () => {
    const s = replayTo(123);
    const list = inCorp(s, v => asRanked(v, corpCandidates(v, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })));
    const server = (c: { action: GameAction }) => (c.action.type === 'INSTALL_CARD' ? (c.action as Install).targetServerId : undefined);
    const four = plannerIntake(list, 4).picked;
    expect(four.map(server)).toEqual(expect.arrayContaining(['hq', 'remote-1']));
    const two = plannerIntake(list, 2);
    expect(two.picked.slice(0, 2).map(server)).toEqual(['hq', 'hq']);
    const remote = two.picked.find(c => server(c) === 'remote-1') as RankedCandidate;
    expect(remote.scoringIce).toBe(true);
    expect(two.slots.get(remote)).toBe('remote');
  });

  it('T5 #52: Boto, which makes remote-1 hold, is the first ice in the order (line 2), with HQ and R&D offered behind it', () => {
    const s = replayTo(52);
    const boto = iceIn(s, 'Boto');
    const order = inCorp(s, v => corpCandidates(v, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }))
      .filter(c => c.card === boto.instanceId);
    expect(order[0]).toMatchObject({ line: 2, scoringIce: true, action: { targetServerId: 'remote-1' } });
    expect(order.map(c => (c.action as Install).targetServerId)).toEqual(expect.arrayContaining(['hq', 'rd']));
  });

  it('T2 #12: the Normal Corp still builds its first scoring remote (Send a Message on remote-1)', () => {
    const pick = createAgent('corp', 'normal').chooseAction(structuredClone(replayTo(12))) as Install;
    expect(pick).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: 'inst-21', targetServerId: 'remote-1' });
  }, 240_000);
});
