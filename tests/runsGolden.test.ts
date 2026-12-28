/**
 * Stage D item 1 (brief rev 2, 4.6): branch ai-hold-facts adds facts beside the Runner's run prices (breakPlans, the
 * subroutine rules' `blocks`, subroutineFacts) and must change no price. The golden table (scripts/stage-d/golden-prices.ts)
 * hashes subroutineCost, icePrice, iceCreditNeed and bestBreakPlan for every ice of the four sets against every
 * icebreaker on fixed boards; the fixture was written on beta 0920319, before the branch.
 * R-C1 S item 4: a pinned fault commit moves the ice it fixes on purpose (FAULT_CODES, with the fault); every other
 * ice prices as on the fixture (scripts/runner-rework/s/golden-moved.ts lists the moved codes).
 * Untangle U5 V1-5 (arm Ab): installed ice leaves the Runner's central agenda count, so the access an ice guards is worth
 * more and 14 of 58 rows move; re-recorded on the branch (the fault rows kept as they were).
 * R-253 (count first): the break plans' spends read their owners (Hantu's, Lobisomem's and Audrey's counters at
 * counterWorth, Audrey's discards at damageWorth, a bioroid's click at clickRate), and every row hashes every icebreaker's
 * plan, so all 55 rows but the faults' move; re-recorded on the branch (the fault rows kept as they were).
 * Learned round 1 part 7: play reads the Runner's kept round 1 table (params/round-1.json); rows move with its
 * values (pin-gate triage V #73: 50 of 58 rows); re-recorded under the shipped tables (the fault rows kept as they were).
 * Botulus counters priced by the subroutines they break (a Botulus not installed: the dearest subroutine of the best rezzed
 * ice, at most what breaking it costs, where it was a flat 3): the Runner's card worths move, so the damage and break prices
 * that read them move (27 of 58 rows, 1,256 of 2,852 lines; all but 2 lines by under 0.3, those 2 a break-or-let-through flip
 * at the margin with 30032 on 30073 and 35063); re-recorded on the branch (the fault rows kept as they were).
 * Learned round 2: 49 of 58 rows move with the Runner's round 2 table, then 21 with the Corp's (the Corp's credit slide);
 * re-recorded under the shipped tables (the fault rows kept as they were). Zone odds (hiddenPool.ts zoneAgendas): 13 rows
 * move with HQ and R&D read by the count; re-recorded on the branch (the fault rows kept as they were). Re-counted run pace
 * (scripts/odds-recount.ts): 50 of 58 rows move; re-recorded the same way. The played cards weighing in the HQ count
 * (hiddenPool.ts PLAYED_CARDS_WEIGHT): 48 of 58 rows move (the access each ice guards is worth what the zones now read);
 * re-recorded the same way. The damage clock on the Corp's hand chance (damageClock.ts handThreatOdds): 48 of 58
 * rows move; re-recorded the same way. R-476 (HQ and R&D at the pool's odds, hiddenPool.ts zoneAgendaOdds; the zone count
 * and the played-cards weight deleted): 35 of 58 rows move; re-recorded the same way (the fault rows kept as they were).
 * R-385 (evaluate.ts breakerTypesNow): Lobisomem, installed on the table's boards with a power counter, covers barriers, so
 * the worths its rig and grip read move and 12 rows move (all AP or Destroyer ice: the damage and trash prices that read
 * them); re-recorded on the branch (the fault rows kept as they were).
 * runSuccess on the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices; the Runner's run cards read the
 * servers' new odds, so the damage and trash prices that read the rig's worths move): 37 of 58 rows move; re-recorded on the
 * branch (the fault rows kept as they were). F191 (iceValues.ts laterTurns: a Corp-turn board is read on the Runner's next
 * turn): 9 rows move (30073, 34035, 34043, 35041, 35052, 35063, 35064, 35076, 36042); re-recorded the same way.
 * R-390 S12 (subroutineCosts.ts corpGainPrice, corpDrawPrice: the Corp's gains and draws at creditsLessCost and cardRate outside the
 * hold count): 7 rows move (30073, 34060, 34111, 34116, 35052, 36030, 36059); re-recorded the same way.
 * R-401 (iceCosts.ts breakClicksLeft: one click-break test for icePrice and iceCreditNeed): 2 rows move (30039 Brân 1.0, 36028
 * Ansel 2.0): on the table's Corp-turn boards iceCreditNeed gives the bioroid its click break on the Runner's next turn, as
 * icePrice did, where it read the Runner's clicks now; re-recorded the same way.
 * R-401 commit 3 (subroutineCosts.ts payOrTank: the Corp's steal gate, effectValues.ts passOdds and seenWayIn, lets an ice through
 * when the money is short, as runRestWorth does): the Runner's run cards read the servers' new odds, so 5 rows move
 * (30047, 30073, 34043, 35054, 35076); re-recorded the same way.
 * R-390 S7(b) (subroutineCosts.ts trashedCardCost: each card at the more of its install proxy and the coverage the rig loses with it):
 * 6 rows move (30038, 34100, 34101, 36028, 36051, 36058); re-recorded the same way.
 * One-ice breakers (evaluate.ts oneIceBreaker: Slap Vandal covers its rezzed host's subtypes, not every subtype): 12 rows move
 * (30038, 30047, 30073, 34043, 34100, 34101, 34109, 35054, 35076, 36028, 36051, 36058),
 * 98 of 5,336 lines, all with Slap Vandal as the breaker; re-recorded the same way.
 * A breaker in the deck average priced by the rig's coverage (handValues.ts playedWorth on evaluate.ts coverageWorth): the
 * table's Runner deck holds breakers, so the average its damage and draw prices read moves: 35 of 58 rows, 994 of 5,336
 * lines (189 of them with Audrey v2 as the breaker), median 0.05; re-recorded the same way.
 * Audrey v2's counters by the step (counterValues.ts counterSteps: the first 10, later ones 0, was 1.5 each): every row she
 * breaks on moves (38 rows); re-recorded the same way.
 * Breakers that run on hosted counters cover what the counters still open (evaluate.ts counterUse): Hantu's few counters make
 * it cheaper to lose, and the one average its rig joins moves by 0.02 (12 rows, 116 of 5,336 lines with the fault rows', all
 * with Hantu or Umbrella as the breaker); re-recorded the same way.
 * Botulus priced once, by its host's ice (iceValues.ts standingCost, trojanRelief)): the table's Runner deck
 * holds it, so the average card its damage and draw prices read moves: 51 of 58 rows, 1,330 of 5,336 lines (median 0.22, at
 * most 0.88; none with Botulus out of that deck); re-recorded the same way (the fault rows kept as they were).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOLDEN_FILE, goldenHashes } from '../scripts/stage-d/golden-prices';

/** Ice whose golden row a fault commit changes on purpose (code: the fault). */
const FAULT_CODES: Record<string, string> = {
  '34042': 'F4: Attini, "Do 1 net damage unless the Runner pays 2" counted below 2 credits',
  '35053': 'R-10c: Mycoweb alone on the board, its "another rezzed code gate" lends nothing from its host',
  '36041': 'F4: Lionsmane, damage behind "unless pays 3" and "unless jacks out"',
  '34117': 'R-290: Piranhas, "more cards in HQ than in the grip" read after its draw and its net damage (issue #96)',
  '34126': 'PF3 B: Hammer, "only 1 of its printed subroutines broken except with killers" read before the run begins (6.9.3a, 9.8.4a)',
  '34110': 'PF3 A: Cloud Eater, "Give the Runner 2 tags." priced as 2 tags (the tags row read 1)',
  // R-388: the table's Corp holds Orbital Superiority, no longer a tag punisher (its damage is the damage clock's), so
  // every tag-giving ice's tag is cheaper
  '30054': 'R-388: Funhouse, its tag no longer prices Orbital as a punisher',
  '30063': 'R-388: Pharos, its tag no longer prices Orbital as a punisher',
  '34035': 'R-388: Jaguarundi, its tag no longer prices Orbital as a punisher',
  '34053': 'R-388: Starlit Knight, its tag no longer prices Orbital as a punisher',
  '34118': 'R-388: Seraph, its tag no longer prices Orbital as a punisher',
  '35063': 'R-388: Doomscroll, its tag no longer prices Orbital as a punisher',
  '36042': 'R-388: Vicsek, its tag no longer prices Orbital as a punisher',
  // R-388 with R-390's draw rows (subroutineCosts.ts corpDrawRate reads the Corp's deck average card, cardRate): Orbital Superiority's
  // held worth in that average loses its punisher part, so every "draw 1 card" subroutine moves
  '34111': 'R-388: Tributary, its draw reads the deck average without Orbital as a punisher',
  '35052': 'R-388: Empiricist, its draw reads the deck average without Orbital as a punisher',
  '36030': 'R-388: Sleipnir, its draw reads the deck average without Orbital as a punisher',
  '36059': 'R-388: Flywheel, its draw reads the deck average without Orbital as a punisher',
  '35080': 'R-389: Lamplighter, "Give the Runner 1 tag unless they pay 3 credits" on paysOr (the cheaper of 3 credits and the tag)',
  // R-396: an agenda's damage as it is scored counts on the damage clock only when the Corp can score it; on the table's
  // boards nothing is advanced, so the clock is lower and a core-damage subroutine is cheaper
  '30062': "R-128: Ballista, the Corp's choice of a trash or the end is the end with programs installed too (1.14.5)",
  '35074': "R-128: Biawak, the Corp's choice of a trash or the end is the end with programs installed too (1.14.5)",
  '35041': 'R-396: Bumi, its core damage reads a clock without the unscorable agenda threat',
};

describe('run prices: golden table', () => {
  it('every ice prices as on beta 0920319, but for the ice a fault changes', () => {
    const want = JSON.parse(readFileSync(GOLDEN_FILE, 'utf8')) as Record<string, string>;
    const now = goldenHashes();
    expect(Object.keys(now).sort()).toEqual(Object.keys(want).sort());
    const moved = Object.keys(now).filter(k => now[k] !== want[k]);
    expect(moved.filter(k => !FAULT_CODES[k])).toEqual([]);
    // A fault code that no longer moves is a fault that no longer fires on the table: say so here
    expect(Object.keys(FAULT_CODES).filter(k => !moved.includes(k))).toEqual([]);
    // R-390 S12: the draw rows read the Corp's deck average card (cardRate), about 10 ms on each of the table's 1,136 fresh
    // boards (no decision root to share it), so the table takes about 17 s where it took 3 s
  }, 90_000);
});
