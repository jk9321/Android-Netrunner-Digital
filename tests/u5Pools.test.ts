import { describe, expect, it } from 'vitest';
import { cardDef, GameState } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
import { serverValue } from '../src/ai/breachWorth';
import { accessWorth, agendaOdds } from '../src/ai/effectValues';
import { rdAgendaOdds } from '../src/ai/corp/pools';
import { newGame } from './helpers';
import '../src/ai';

// Untangle U5 step 0 pins (brief netrunner-ai/untangle/briefs/u5-shared-pools-count.md rev 0; RULE-PIN-HOLES). Since V1-2
// the first two pass (the marks out of agendaOdds); the Corp twin passes from V1-3. Each was it.fails on beta: the pooled hidden-card odds keep cards the viewer surely knows the place of in "unseen" (tracker R-98,
// R-178). V1 (one pool of unseen cards: the decklist less what is open and what the engine's marks hold certain) turns
// them into plain its. Rules 10.2.2a (hidden cards), 10.2.2b (a card seen in a hidden zone is known while surely there).

const type = (c: { cardCode: string }) => cardDef(c as never).type_code;

/** A fresh game with `n` agendas moved from R&D to HQ (and as many HQ cards back to R&D's bottom). */
function withHqAgendas(seed: number, n: number): { s: GameState; moved: GameState['corp']['hq'] } {
  const s = newGame(seed);
  const moved = s.corp.rd.filter(c => type(c) === 'agenda').slice(0, n);
  const back = s.corp.hq.slice(0, n);
  s.corp.rd = [...s.corp.rd.filter(c => !moved.includes(c)), ...back];
  s.corp.hq = [...s.corp.hq.filter(c => !back.includes(c)), ...moved];
  return { s, moved };
}

describe('U5 pins: cards surely in HQ leave the unseen pool', () => {
  // The audit's probe (tracker R-98, finding 3): a Runner that knows two agendas are in HQ priced an R&D access about 40%
  // too high, as if those two could still be in R&D. Its price must be no higher than the same board with the two agendas
  // gone from the game (the pool without them).
  it('a Runner that knows two agendas are in HQ prices an R&D access no higher than the pool without them', () => {
    const { s: known, moved } = withHqAgendas(3, 2);
    expect(moved.length).toBe(2);
    revealInHand(known, 'corp', moved);
    const without = structuredClone(known);
    without.corp.hq = without.corp.hq.filter(c => !moved.some(m => m.instanceId === c.instanceId));
    without.corp.knownToRunner = (without.corp.knownToRunner ?? []).filter(e => !moved.some(m => m.instanceId === e.id));
    const priced = serverValue(known, 'rd');
    const pool = serverValue(without, 'rd');
    expect(pool).toBeGreaterThan(0);
    expect(priced).toBeLessThanOrEqual(pool + 1e-9);
  });

  // R-178 (I83 red team F9): a card the Runner saw in HQ and that has not moved since is not unseen.
  it('a card surely in HQ is not in agendaOdds\' unseen pool', () => {
    const seen = newGame(5);
    const card = seen.corp.hq.find(c => type(c) !== 'agenda')!;
    const before = agendaOdds(structuredClone(seen)).unseen;
    revealInHand(seen, 'corp', [card]);
    expect(agendaOdds(seen).unseen).toBe(before - 1);
  });
});

describe('U5 V1-2 (rev 1 S1): accessWorth adds the known cards back by zone', () => {
  // The red team's probe (adversarial/2026-12-01-u5v1/probes/p1-accessworth.ts): with the marks out of the pool, an HQ
  // extra access read on the pool's odds alone would be worth less the more agendas the Runner knows are in HQ. By zone,
  // HQ's sure agendas count as agendas (hqAgendaOdds, as serverWorth prices an HQ access).
  it('an HQ extra access is worth no less when the Runner learns two agendas are in HQ', () => {
    const { s, moved } = withHqAgendas(3, 2);
    const blind = accessWorth(structuredClone(s), 'hq');
    revealInHand(s, 'corp', moved);
    expect(accessWorth(s, 'hq')).toBeGreaterThanOrEqual(blind);
    expect(accessWorth(s, 'any')).toBeLessThan(accessWorth(s, 'hq'));
  });
});

describe('U5 pin: the Corp\'s own twin', () => {
  // R-98's Corp side: priced while the Corp decides, the odds that an unseen card is an agenda are the Corp's own R&D
  // odds (it knows its HQ: corp/pools.ts rdAgendaOdds), not the deck-wide pool with its HQ in it.
  // V1-3 (rev 1 S2): the Corp's view is passed as the viewer, not read from the deciding frame
  it('the Corp reads its HQ as known, not as unseen', () => {
    const { s } = withHqAgendas(7, 2);
    const corp = agendaOdds(structuredClone(s), 'corp').odds;
    expect(corp).toBeCloseTo(rdAgendaOdds(s).odds, 9);
  });
});
