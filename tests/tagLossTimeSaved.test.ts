/**
 * ai-tag-loss-time (brief-tag-loss-time.md rev 2, "Pins and proof"): the slow decision found at the V-B B2 review
 * (Quick and Dirty v Bowel Movements, seed 104, the Corp's turn 18: 6 credits, 3 clicks, a rig of 11 cards with 4
 * resources, a Runner stack of 6), pinned as call counts, not wall time. About 68% of its time is the tag clock's
 * pricing of the rig (results.md: F, the flat 3 a tag, takes it from 34 s to 7 s in a container). Arm 0 does not fire
 * here (every board has resources and the Corp's credits), so its counts are the same before and after; the pin is
 * there so a change that multiplies the clock's work shows. Slow (about 35 s): one for the fast checks' slow list.
 *
 * Counted through module mocks, inside the clock (the pricing context's pricingTagLoss):
 *   - tag-clock prices: tagLoss's one trashedCardCost ask each (runs.ts);
 *   - rig values: runnerRigValue's one boardPlansWorth(…, 'runner') call each (cardPlans.ts; nothing else asks it);
 *   - rez budgets asked and hold counts started (iceValues.ts rezBudget, corp/hold.ts serverHold 'runnerTurn').
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameState, SideCode } from '../src/core';
import type { HoldOptions } from '../src/ai/corp/hold';

const probe = { prices: 0, rig: 0, rigIn: 0, rez: 0, hold: 0 };
let inClock = () => false;
vi.mock('../src/ai/cardPlans', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/cardPlans')>();
  return { ...orig, boardPlansWorth: (s: GameState, side: SideCode) => (side === 'runner' && (probe.rig++, inClock() && probe.rigIn++), orig.boardPlansWorth(s, side)) };
});
vi.mock('../src/ai/subroutineCosts', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/subroutineCosts')>();
  return { ...orig, trashedCardCost: (s: GameState) => (inClock() && probe.prices++, orig.trashedCardCost(s)) };
});
vi.mock('../src/ai/iceValues', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/iceValues')>();
  return { ...orig, rezBudget: (s: GameState) => (inClock() && probe.rez++, orig.rezBudget(s)) };
});
vi.mock('../src/ai/corp/hold', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/corp/hold')>();
  return { ...orig, serverHold: (s: GameState, server: string, opts: HoldOptions) => (opts.when === 'runnerTurn' && inClock() && probe.hold++, orig.serverHold(s, server, opts)) };
});
// Untangle U1c commit 2: runs.ts no longer imports evaluate.ts (flatlineOdds, flatlineWorth went with the fenced path), so
// loading src/ai first reached evaluate.ts inside the runs mock's importOriginal, where its `./runs` import is the
// original module and the probe counted 0 (tagLoss ran 13,435 times, as on commit 1). evaluate.ts is loaded first, so its
// import of runs.ts is the mock
await import('../src/ai/evaluate');
const { pricing } = await import('../src/ai/pricing');
const { clearHandCaches } = await import('../src/ai/handValues');
inClock = () => pricing().pricingTagLoss;

const saved = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/tag-loss-time/t18-corp.json', import.meta.url), 'utf8'));

describe('the slow tag-clock decision (seed 104, Corp turn 18) in call counts', () => {
  it('prices, rig values, rez budgets and hold counts inside the clock stay at their measured level', () => {
    clearHandCaches();
    Object.assign(probe, { prices: 0, rig: 0, rigIn: 0, rez: 0, hold: 0 });
    const action = new SimpleCorpAI().chooseAction(saved());
    // Brief O1a (tracker R-14b): DRAW_CARD before it; under this decision the Corp's reply priced the rezzed Malapert Data
    // Vault in remote-1 at serverWorth's 0.5 floor 54 times (the formula below 0.5), so with the floor gone the pick moves
    // F117 departures (the Mercia ruling, 54adee7): the line after the draw plays Sprint (inst-26), whose two cards
    // shuffled back are chosen departures priced by their owner's difference at the board before's limit (HQ 7 of 5:
    // about nothing), where base took the count and the half keep; the draw's line rises from -39.20 to -33.70 against
    // the click for a credit's -37.35, so the pick moves. The counts below are what this pin is for
    // Build 1 support slot (plan.supportSlot): Sprint (inst-26), filed behind the credit click, is played out as a first
    // move and beats the draw whose line played it second; 11,365 prices, 5,596 rig values, 0 inside, 3,548 rez budgets,
    // 11,730 hold counts, all under the caps
    // The re-counted odds (beta c8f8f1f) merged into build 1: the pick is DRAW_CARD again (the counts below are the pin).
    // The Corp gameplan lot (the unknown-ice price, one rez read, the next-turn money reads, runnerTurnHold): the click for
    // a credit (recorded as found; the counts below are the pin)
    // The goal-driven gameplan (corp/placement.ts gameplanGoal): the goal is out of reach and HQ holds 3 agendas, so the
    // contest offers Above the Law (inst-3) into the iced remote-2 as a safe line, and the look-ahead takes it (11,291
    // prices, 5,506 rig values, 0 inside, 4,983 rez budgets, 16,708 hold counts: all under the caps)
    // Public Trail and Measured Response read the Runner's pay-or choice (subroutineCosts.ts paysOrPrice, the paysOr row too): the
    // reply samples move, and the two agenda installs' first samples (-53.7, -53.8) fall below the third best first sample
    // (topBudget's cut), so the pick is among the advance of Pharos (inst-33, at 3 counters), the credit and Sprint: the
    // advance (recorded as found; the counts below are the pin)
    // The Corp's subroutine gains and draws priced by their owners (subroutineCosts.ts corpGainPrice, corpDrawPrice) on top of the
    // pay-or rows: the pick is Above the Law (inst-3) into the iced remote-2 again (recorded as found; 11,887 prices,
    // 5,661 rig values, 0 inside, 4,855 rez budgets, 15,960 hold counts: all under the caps)
    // Retribution and Trust Operation read the Runner's own rig loss (evaluate.ts rigCardLost): the pick stays (12,403
    // prices, 5,661 rig values, 0 inside, 5,371 rez budgets, 17,508 hold counts: all under the caps)
    // Orbital Superiority's damage left the tag clock to the damage clock (evaluate.ts tagPunisher): the click for a credit
    // (recorded as found; 12,141 prices, 5,502 rig values, 0 inside, 5,428 rez budgets, 17,675 hold counts: all under the caps)
    // F302 (a live purge is always in the look-ahead's intake, corp/candidates.ts plannerIntake slot 'purge'): the 1-counter
    // Botulus purge the credit test files behind is played out again and the look-ahead takes it: its line -47.51 against
    // the click for a credit's -63.48 and Sprint's -47.58 (12,554 prices, 5,789 rig values, 0 inside, 5,436 rez budgets,
    // 17,930 hold counts: all under the caps)
    // The old Corp's deletion: the decider is SimpleCorpAI, whose rules and look-ahead play Sprint (inst-27; recorded as
    // found): 12,199 prices, 4,620 rig values, 0 inside, 7,385 rez budgets, 9,026 hold counts. The rez budget cap is re-set
    // at about 10% over (8,100); the others are under their caps
    // The breakers paid once with the ice they open (iceValues.ts paidOnIce, breakerRelief): the click for a credit first, then
    // Sprint (recorded as found): 2,814 prices, 658 rig values, 0 inside, 12,012 rez budgets, 13,864 hold counts. Retribution in
    // HQ is priced on every pair of cards Sprint may put back, and what each breaker's loss gives back in the ice's price is a
    // new board each time: the rez budget cap is re-set at about 10% over (13,200)
    // Nothing saved for a scoring remote no money holds (simpleCorp.ts remoteMoney: remote-2, so the credit floor is lower):
    // Sprint (inst-27) is played first (recorded as found; 11,509 prices, 5,309 rig values, 0 inside, 4,218 rez budgets, 4,270 hold
    // counts: all under the caps)
    expect(action).toEqual({ type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: 'inst-27' });
    // Measured on ai-tag-loss-time (beta 8e28403's clock): 25,222 tag-clock prices, 126,117 rig values inside the clock of
    // 133,173, 56,920 rez budgets asked and 6,242 hold counts started inside it. With ai-tag-loss-bp (a resource priced by
    // its own term plus its share of the plans: no rig value inside the clock): 10,914 prices, 0 inside of 7,044, 4,102
    // and 1,046 (the decision about 6 s, was about 45 s). The caps leave about 10% for valuation changes.
    // Botulus holds 1 counter here: a purge of counters alone takes the order's credit test, so the 1-counter purge no longer
    // takes a look-ahead slot and the intake looks at a second install line instead (GAIN DRAW INSTALL INSTALL, was PURGE
    // GAIN DRAW INSTALL); the pick stays DRAW_CARD. Measured with that and the Botulus counters priced by the subroutines
    // they break: 19,164 prices, 3,555 rig values, 6,031 rez budgets, 17,702 hold counts (beta before: 12,778, 5,093,
    // 5,272, 14,618); caps re-set at about 10% over the prices, the rez budgets and the hold counts
    expect(probe.prices).toBeGreaterThan(0);
    expect(probe.prices).toBeLessThanOrEqual(PIN.prices);
    expect(probe.rigIn).toBeLessThanOrEqual(PIN.rigIn);
    expect(probe.rig).toBeLessThanOrEqual(PIN.rig);
    expect(probe.rez).toBeLessThanOrEqual(PIN.rez);
    expect(probe.hold).toBeLessThanOrEqual(PIN.hold);
  }, 240_000);
});

// F3 (by-position value caches; Corp side ruling 2026-11-26 01:47Z, step 0.4): the deckAverage map no longer serves one
// board's deck average to another, so the clock starts 2,326 hold counts (1,080 before) and asks 2,234 rez budgets (1,187);
// Jeff took the time cost of exact caches (2026-11-26 00:09Z). The hold cap moves by its old headroom (1,150 / 1,080):
// 2,477. The other caps stay
// F114 + F110 (brief tag-clock-input rev 2, ruling 3 point 4): the trash's cost is the credits' owner's price (part C), whose
// need asks the Corp's keep, and the keep's hold count runs inside the clock: 4,790 hold counts started (2,326 on beta
// 609c4c3; N1 keeps the flat cost inside an open hold count, so none nests). The other counts are unchanged (11,127 prices,
// 6,215 rig values, 0 inside, 2,234 rez budgets). The hold cap moves by the same headroom (1,150 / 1,080): 2,477 -> 5,100
// F117 (deck arrivals; time accepted by Jeff 2026-11-27 15:47Z, "Accept, speed pass right after"): with the departures
// the pick moves to DRAW_CARD and the planner plays a Sprint line, and on the merged tree (the tag clock's hold path)
// the clock counts 13,793 prices (11,127 on beta b744f03), 5,448 rez budgets (2,234) and 11,732 hold counts (4,790);
// rig values 6,217 (6,215), 0 inside. The decision's wall time about +25% (10.4-12.1 s to 13.0-14.8 s in a container).
// The three that moved take the hold cap's old headroom (1,150 / 1,080): 14,700, 5,800 and 12,500; rig stays
// An ice in R&D priced where the Corp's order would install it (handValues.ts deckPlayedWorth; time accepted by the Corp
// coordinator 2026-12-07): the 36 placement asks for the deck's ice (corpPorts.iceServers, once per decision root and ice
// card) start 3,240 hold counts, the whole move from 11,478 to 14,718; prices (12,828) and rez budgets (5,302) unchanged
const PIN = { prices: 21_100, rigIn: 0, rig: 7_750, rez: 13_200, hold: 19_500 };
