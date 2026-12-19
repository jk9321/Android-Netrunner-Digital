/**
 * Ice follows the stake (src/ai/corp/candidates.ts iceMove, centralFall, carried, trashOpen; placement.ts goalStep's credit;
 * fixes/corp-gameplan-1217/ice-follows-stake-plan.md, Jeff 12-18 17:54Z: "light HQ when a remote can take them, heavy HQ
 * when they're all in hand"; 20:46Z/20:53Z: support remotes need about one ice, a high trash cost less). While an agenda
 * waits in HQ, ice on a bare central, on the short scoring remote and on a bare asset remote compete in one rank by what
 * the ice protects, each server giving up a card once: on HQ what the Runner's next-turn breaches take (the hold count,
 * with the Corp's rez money), capped by HQ's agendas; on R&D one breach; on the remote the agenda it will carry where the
 * ice makes it hold. The lethal guard stays first. When the goal waits on rez money, or is met only by this
 * turn's clicks as credits, goalStep takes a credit (Jeff's habit: stop icing, click credits), not over the hand size.
 * Rules (Comprehensive Rules v26.03): 1.7.2a (7 points win), 4.3.6 (hand size), 5.2.6a (credit), 8.5.11a (install cost
 * of ice).
 */
import { describe, expect, it } from 'vitest';
import { GameState, cardDef, executeAction, getLegalActions } from '../src/core';
import { trashCost } from '../src/core/engine/cardEffects';
import { createAgent } from '../src/ai';
import { corpCandidates } from '../src/ai/corp/candidates';
import { gameplanGoal, goalStep } from '../src/ai/corp/placement';
import { inDecision } from '../src/ai/handValues';
import { installForTest, installIceForTest, installProgramForTest, newGame } from './helpers';

const PALISADE = '30072'; // barrier, rez 3
const BALLISTA = '30062'; // sentry
const CLEAVER = '30006'; // fracter: breaks Palisade
const isType = (t: string) => (c: { cardCode: string }) => cardDef(c as never).type_code === t;

/**
 * A starter Corp at its main phase, Runner with Cleaver: `agendas` agendas, two ice and other cards in HQ (5 cards), the
 * rest in R&D. `remoteIce`: rezzed ice on remote-1 (the scoring remote), `hqIce`/`rdIce` rezzed ice on the centrals.
 */
function board(agendas: number, opts: { remoteIce?: string[]; credits?: number; runnerCredits?: number; hqIce?: string[]; rdIce?: string[] } = {}): GameState {
  const s = structuredClone(newGame(1));
  installProgramForTest(s, CLEAVER);
  for (const code of opts.remoteIce ?? []) installIceForTest(s, code, 'remote-1', true);
  for (const code of opts.hqIce ?? []) installIceForTest(s, code, 'hq', true);
  for (const code of opts.rdIce ?? []) installIceForTest(s, code, 'rd', true);
  const all = [...s.corp.hq, ...s.corp.rd];
  const ag = all.filter(isType('agenda')).slice(0, agendas);
  const ice = all.filter(isType('ice')).slice(0, 2);
  const other = all.filter(c => !ag.includes(c) && !ice.includes(c) && !isType('agenda')(c) && !isType('ice')(c)).slice(0, Math.max(0, 5 - agendas - ice.length));
  s.corp.hq = [...ag, ...ice, ...other];
  s.corp.rd = all.filter(c => !s.corp.hq.includes(c));
  s.corp.credits = opts.credits ?? 8;
  s.runner.credits = opts.runnerCredits ?? 6;
  return s;
}

/** The ice installs the gameplan order offers, in its order. */
const iceOffers = (s: GameState) =>
  inDecision(s, 'corp', () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }))
    .filter(c => c.action.type === 'INSTALL_CARD' && s.corp.hq.some(h => h.instanceId === (c.action as { cardInstanceId?: string }).cardInstanceId && isType('ice')(h)))
    .map(c => ({ to: (c.action as { asNewRemote?: boolean }).asNewRemote ? 'new' : (c.action as { targetServerId?: string }).targetServerId, section: c.section, keys: c.keys }));

describe('ice follows the stake: one rank while an agenda waits', () => {
  it('one agenda and a remote the Runner still gets into: its ice counts the share of the hold gap it closes', () => {
    const offers = iceOffers(board(1, { remoteIce: [PALISADE], runnerCredits: 6 }));
    const remote = offers.find(o => o.to === 'remote-1' && o.keys[0] < 0);
    const hold = iceOffers(board(1, { remoteIce: [PALISADE], runnerCredits: 3 })).find(o => o.to === 'remote-1')!;
    expect(remote).toBeDefined();
    expect(remote!.keys[0]).toBeGreaterThan(hold.keys[0]); // less than the whole agenda the holding ice protects
  });

  it('one agenda in HQ and a scoring remote one ice from holding: the remote gets the ice before the bare centrals', () => {
    const offers = iceOffers(board(1, { remoteIce: [PALISADE], runnerCredits: 3 }));
    expect(offers[0].to).toBe('remote-1');
    expect(offers.find(o => o.to === 'hq')?.section).toBe('scoringRemote'); // the bare central competes, not first by section
  });

  it('three agendas in HQ: HQ guards more than the remote would carry, HQ gets the ice', () => {
    const offers = iceOffers(board(3, { remoteIce: [PALISADE] }));
    expect(offers[0].to).toBe('hq');
    expect(offers[0].section).toBe('scoringRemote');
  });

  it('the lethal guard stays first: one HQ run wins the Runner the game, bare HQ ice files in bareCentral', () => {
    const s = board(1, { remoteIce: [PALISADE] });
    // Agendas from R&D to the Runner's score area until an HQ steal wins (rule 1.7.2a)
    const hqPts = cardDef(s.corp.hq.find(isType('agenda'))!).agenda_points ?? 0;
    for (const c of s.corp.rd.filter(isType('agenda'))) {
      if (s.runner.score + hqPts >= 7) break;
      s.corp.rd = s.corp.rd.filter(x => x !== c);
      s.runner.scoreArea.push(c);
      s.runner.score += cardDef(c).agenda_points ?? 0;
    }
    expect(s.runner.score + hqPts).toBeGreaterThanOrEqual(7);
    const offers = iceOffers(s);
    expect(offers[0]).toMatchObject({ to: 'hq', section: 'bareCentral' });
  });

  it('no agenda waiting: the bare centrals stay first (bareCentral)', () => {
    const offers = iceOffers(board(0));
    expect(offers[0].section).toBe('bareCentral');
  });
});

describe('support remotes: about one ice, the trash cost read', () => {
  /** remote-2 with an asset from R&D in its root; HQ and R&D covered by rezzed Ballistas the Runner cannot break. */
  function assetBoard(runnerCredits: number, assetIce: string[] = []) {
    // HQ and R&D behind a Ballista the Runner cannot break: more central ice changes no count, so stays out of the rank
    const s = board(1, { remoteIce: [PALISADE], hqIce: [BALLISTA], rdIce: [BALLISTA], runnerCredits });
    const id = installForTest(s, 'asset', 'remote-2');
    for (const code of assetIce) installIceForTest(s, code, 'remote-2', true);
    const asset = s.corp.servers['remote-2'].root.find(c => c.instanceId === id)!;
    return { s, trash: trashCost(s, asset) ?? 0 };
  }

  it("a bare asset remote's first ice outranks a covered central when it takes away the Runner's paid trash", () => {
    // A poor Runner (its budget: credits and next turn's money) trashes a bare asset, not one behind the ice
    const { s, trash } = assetBoard(0);
    expect(trash).toBeGreaterThan(0);
    const offers = iceOffers(s);
    const asset = offers.findIndex(o => o.to === 'remote-2');
    const hq = offers.findIndex(o => o.to === 'hq');
    expect(offers[asset]).toMatchObject({ section: 'scoringRemote' });
    expect(offers[asset].keys[0]).toBeLessThan(0);
    expect(asset).toBeLessThan(hq);
  });

  it('a Runner rich enough to break the ice and still pay the trash: the first ice protects nothing there, not in the rank', () => {
    const { s } = assetBoard(20);
    const offers = iceOffers(s);
    const asset = offers.findIndex(o => o.to === 'remote-2');
    expect(asset).toBeGreaterThanOrEqual(0);
    expect(offers[asset].section).not.toBe('scoringRemote');
    expect(offers.findIndex(o => o.to === 'remote-1')).toBeLessThan(asset);
  });

  it('a second ice on a one-ice asset remote ranks below the short scoring remote', () => {
    const { s } = assetBoard(0, [PALISADE]);
    const offers = iceOffers(s);
    const asset = offers.findIndex(o => o.to === 'remote-2');
    const scoring = offers.findIndex(o => o.to === 'remote-1');
    expect(offers[asset].section).not.toBe('scoringRemote');
    expect(scoring).toBeLessThan(asset);
  });
});

describe('goalStep: a credit while the goal waits on rez money', () => {
  /** remote-1 behind an unrezzed Ballista the Runner has no answer to; one agenda in HQ; the Corp's credits `credits`. */
  function moneyBoard(credits: number) {
    const s = board(1, { credits, runnerCredits: 3 });
    installIceForTest(s, BALLISTA, 'remote-1', false);
    return s;
  }
  const goalOf = (s: GameState) => inDecision(s, 'corp', () => gameplanGoal(s));
  const stepOf = (s: GameState) => inDecision(s, 'corp', () => goalStep(s, getLegalActions(s, 'corp')));

  it('the remote holds by next turn only with the clicks as credits: the step is a credit', () => {
    const s = moneyBoard(0);
    expect(goalOf(s)).toMatchObject({ kind: 'reach', ice: null, draws: 0 });
    expect(stepOf(s)?.type).toBe('GAIN_CREDIT');
  });

  it('the money it holds already reaches the rez: no step', () => {
    const s = moneyBoard(2);
    expect(goalOf(s)?.kind).toBe('reach');
    expect(stepOf(s)).toBeNull();
  });

  it('met only by 2 clicks as credits: the Corp takes 2 credits, not an HQ ice (5.2.6a)', () => {
    let s = moneyBoard(3); // Ballista's rez needs the 2 clicks the hold read counts as credits
    expect(goalOf(s)?.kind).toBe('met');
    expect(iceOffers(s)[0]?.to).toBe('hq'); // the order's first ice, which the clicks went to before
    expect(createAgent('corp', 'normal').chooseAction(s).type).toBe('GAIN_CREDIT');
    for (let k = 0; k < 2; k++) {
      expect(stepOf(s)?.type).toBe('GAIN_CREDIT');
      s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'GAIN_CREDIT')!);
    }
    expect(goalOf(s)?.kind).toBe('met');
    expect(stepOf(s)).toBeNull(); // the credits alone hold now: the last click is free
  });

  it('over the hand size a credit would cost a card at the discard (4.3.6): no credit step', () => {
    const s = moneyBoard(0);
    while (s.corp.hq.length <= s.corp.handSizeLimit) {
      s.corp.hq.push(s.corp.rd.find(c => !isType('agenda')(c) && !isType('ice')(c))!);
      s.corp.rd = s.corp.rd.filter(c => !s.corp.hq.includes(c));
    }
    expect(stepOf(s)).toBeNull();
  });
});
