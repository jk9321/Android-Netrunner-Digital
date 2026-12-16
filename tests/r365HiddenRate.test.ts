import { describe, expect, it } from 'vitest';
import '../src/ai';
import { type GameAction, type GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { evaluate, hiddenCardOdds } from '../src/ai/evaluate';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { inDecision } from './helpers/pricing';

/**
 * The Runner's price of the Corp's cards reads a guess of the Corp's hidden cards, never where they really are (rule
 * 10.2.2a: HQ, R&D and facedown installed cards are hidden from the Runner). The Corp card rate (handValues.ts
 * drawWorth over the Corp's draw pool) feeds every Corp formula's card input, the Runner's hiddenCardOdds.other
 * included; the deciding Runner reads it on its dealt view (turnPlanner.ts runnerDecisionView, runnerReply.ts
 * dealRunnerUnknowns), so two boards that differ only by which unseen card sits where read the same.
 * Boards: Syndicate starter v Catalyst starter, seed 7, the Corp's first turn, remote 1 one facedown root card; board B
 * swaps its code with R&D's bottom card (Offworld Office 30067 and Regolith Mining License 30071), the unseen multiset
 * unchanged (the permuteUnseen swap, tests/helpers/runnerHidden.ts).
 */
function boards(): [GameState, GameState] {
  let s = createInitialGameState(deckGameSetup(7, 'syndicate-starter', 'catalyst-starter'));
  for (let i = 0; i < 20; i++) {
    const p = [...getLegalActions(s, 'corp'), ...getLegalActions(s, 'runner')].find(a => a.type === 'RESOLVE_PROMPT');
    if (!p) break;
    s = executeAction(s, p);
  }
  s = structuredClone(s);
  const take = (code: string) => {
    const i = s.corp.rd.findIndex(c => c.cardCode === code);
    if (i >= 0) return s.corp.rd.splice(i, 1)[0];
    return s.corp.hq.splice(s.corp.hq.findIndex(c => c.cardCode === code), 1)[0];
  };
  const office = take('30067');
  const regolith = take('30071');
  s.corp.hq.push(office);
  s.corp.rd.push(regolith);
  const install = getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === office.instanceId && (a as GameAction & { asNewRemote?: boolean }).asNewRemote)!;
  const a = executeAction(s, install);
  const b = structuredClone(a);
  const root = Object.values(b.corp.servers).find(v => v.isRemote && v.root.length)!.root[0];
  const bottom = b.corp.rd[b.corp.rd.length - 1];
  [root.cardCode, bottom.cardCode] = [bottom.cardCode, root.cardCode];
  return [a, b];
}

const read = (s: GameState) => {
  const view = runnerDecisionView(s);
  return inDecision(view, 'runner', () => ({ other: hiddenCardOdds(view, 'runner').other, evaluate: evaluate(view, 'runner') }));
};

describe('R-365: the Runner prices the Corp\'s cards on its dealt view', () => {
  it('the two boards are a swap of one facedown root card with an R&D card', () => {
    const [a, b] = boards();
    const rootOf = (s: GameState) => cardDef(Object.values(s.corp.servers).find(v => v.isRemote && v.root.length)!.root[0]).title;
    expect([rootOf(a), rootOf(b)]).toEqual(['Offworld Office', 'Regolith Mining License']);
    expect(a.corp.rd.map(c => c.cardCode).sort()).not.toEqual(b.corp.rd.map(c => c.cardCode).sort());
  }, 120_000);

  it('a facedown root card swapped with an R&D card leaves the Runner\'s evaluate and hiddenCardOdds.other unchanged', () => {
    const [a, b] = boards();
    expect(read(b)).toEqual(read(a));
  }, 120_000);
});
