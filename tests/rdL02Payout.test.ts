// L-02 item 35 (brief netrunner-ai/runner-rework/briefs/rd-l02-35-payout.md rev 0 with the coordinator's rulings): a profiled
// Runner rig card (Telework Contract 30027, Open Market 35022) is priced by its owner, runnerCardValue, by what it will still
// pay out (value model step 4: payoutWorth on the Runner's money slide), where addRigCard and the grip's price each had a
// copy. Play identical: today's expression is written out here, and the owner's number equals it bit for bit.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { counters } from '../src/core/engine/cardEffects';
import { deckGameSetup } from '../src/data/decks';
import { payoutWait, payoutWorth, profileOf, turnsLeft } from '../src/ai/cardProfiles';
import { RATES, cardRate, payoutSlide } from '../src/ai/valueModel';
import { runnerCardValue } from '../src/ai/cardValues';
import { runnerRigValue } from '../src/ai/evaluate';
import { playedWorth } from '../src/ai/handValues';
import { inDecision } from './helpers/pricing';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';

/** Today's (cbf99e00) price of a profiled Runner card with `n` hosted credits: addRigCard's and the grip's copy. */
const before = (s: GameState, code: string, n: number) => {
  const p = profileOf(code)!;
  return payoutWorth(p, turnsLeft(s), n, payoutWait(s, p, 'runner'), cardRate(s, 'runner', 'later')) * payoutSlide(s, 'runner', n);
};

/** A person's board: the recorded moves replayed to move `j`. */
function board(file: string, j: number): GameState {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/${file}.json`, 'utf8'));
  let s: GameState = r.startsAt === 'state' ? structuredClone(r.state) : createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
  for (let k = 0; k < j; k++) s = executeAction(s, r.moves[k]);
  return s;
}

const BOARDS: [string, number, string][] = [
  ['report-44', 85, 'Open Market'], // 1 hosted, 20 credits: the brief's largest gap to the flat
  ['report-44', 87, 'Telework Contract'], // 9 hosted, 18 credits
  ['report-35', 61, 'Open Market'], // 4 hosted, 5 credits
  ['report-27', 198, 'Telework Contract'], // 6 hosted, 3 credits
];

describe('L-02 item 35: a profiled Runner rig card through its owner', () => {
  it.each(BOARDS)('P1: %s j%i, %s: the board term is today\'s payout bit for bit', (file, j, title) => {
    const s = board(file, j);
    const card = s.runner.rig.resources.find(c => cardDef(c).title === title)!;
    expect(card).toBeDefined();
    const n = counters(card, 'credit');
    const now = inDecision(s, 'runner', () => RATES.rigCardScale * runnerCardValue(card.cardCode, s, card, n));
    const then = inDecision(s, 'runner', () => before(s, card.cardCode, n));
    expect(now).toBe(then);
    // The rig's sum: the card adds today's payout, its hosted credits not counted again as counters. Exact equality of the
    // whole rig across the change is the lockstep's value sweep (red team L1: parent and tip trees, ===); here the card is
    // taken out of the middle of the sum, so the two orders of addition can differ in the last bit
    const without = { ...s, runner: { ...s.runner, rig: { ...s.runner.rig, resources: s.runner.rig.resources.filter(c => c !== card) } } };
    expect(inDecision(s, 'runner', () => runnerRigValue(s) - runnerRigValue(without))).toBeCloseTo(then, 9);
    // Red team L5: no default for the hosted credits (a default would price a half-spent card at its load or a grip card at 0)
    expect(() => inDecision(s, 'runner', () => runnerCardValue(card.cardCode, s, card))).toThrow(/without its hosted credits/);
  }, 60_000);

  it.each([['Telework Contract', '30027'], ['Open Market', '35022']])('P2: %s in the grip: its price is today\'s payout at its load, less cost and click', (_, code) => {
    const s = board('report-44', 85);
    const card: CardInstance = createCardInstance(s, code);
    s.runner.grip.push(card);
    const cost = cardDef(card).cost ?? 0;
    const now = inDecision(s, 'runner', () => playedWorth(s, card));
    const then = inDecision(s, 'runner', () => before(s, code, profileOf(code)!.load) - cost - P(K.click));
    expect(now).toBe(then);
  }, 60_000);

  it('P4: a resource with no profile still reads its formula or flat plus its counters (the owner\'s other path)', () => {
    const s = board('report-44', 85);
    const card = createCardInstance(s, '30013');
    expect(profileOf('30013')).toBeUndefined();
    expect(inDecision(s, 'runner', () => runnerCardValue('30013', s, card, 99))).toBe(inDecision(s, 'runner', () => runnerCardValue('30013', s, card)));
  });
});
