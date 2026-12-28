/**
 * R-C1 S (brief runner-rework/briefs/rc1-s-subroutine-text.md rev 1): the Runner's subroutine price reads the facts.
 *  - Item 1: the price is a table keyed by the facts (src/ai/subroutineCosts.ts SUB_ROWS). Every label of the step 0 set
 *    (scripts/runner-rework/s/labels.ts: printed, granted and anyIce subroutines, the nested-cost substrings and '')
 *    fits exactly one row, the row that names it; a new card's label fails here instead of landing on a row written for
 *    another.
 *  - Bar 3: subroutineFacts of every label of the set is the base's (fixture written on beta 324b969, W0b's merge).
 *  - Step 0's grid: the three price readers (subroutineCost, knownSubroutineCost, subroutineBlocks) on every grid cell
 *    hash per label to the base's, except the labels a pinned fault commit changes (listed below with its commit).
 *    Regenerate the fixtures on the base only: npx vite-node scripts/runner-rework/s/fixtures.ts -- write
 *    The damage clock on the Corp's hand chance moved 19 of 104 labels' hashes (all damage, plus "Resolve 1 subroutine on a
 *    rezzed sentry" and "Reveal the grip"); re-written that way, the fault labels kept as they were.
 *    runSuccess's pass odds on the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices) moved the same 19;
 *    re-written the same way.
 *    F191 (iceValues.ts laterTurns: a Corp-turn board read on the Runner's next turn, damage drawn back and tags cleared
 *    as on its own turn) moved the same 19 again; re-written the same way.
 *    R-390 S12 (subroutineCosts.ts corpGainPrice, corpDrawPrice: the Corp's gains and draws at creditsLessCost and cardRate outside the
 *    hold count) moved the 15 gain and draw labels; re-written the same way.
 *    R-390 S7a (runs.ts trashType: the card lost over the cards the effect can hit, trashHits) moved Hammer's two labels
 *    ("resource or piece of hardware", "program that is not a decoder, fracter, or killer"); re-written the same way.
 *    R-390 S7(b) (subroutineCosts.ts trashedCardCost: each card at the more of its install proxy and the coverage the rig loses with
 *    it, evaluate.ts coverageLost) moved the 14 trash and tag labels (the tag clock's punisher reads it); re-written the same way.
 *    Botulus priced once, by its host's ice (iceValues.ts standingCost, trojanRelief); the grid's grips hold it) moved the
 *    damage labels, 15 besides the fault ones (none with Botulus out of the grid's deck); re-written the same way.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inDecision } from '../src/ai/handValues';
import { BLOCK, subroutineBlocks, subroutineCost, subroutineFacts, subroutineRow, subroutineRowsFor } from '../src/ai/subroutineCosts';
import { labelSet } from '../scripts/runner-rework/s/labels';
import { FACTS_FILE, GRID_FILE, gridHashes } from '../scripts/runner-rework/s/fixtures';
import { installProgramForTest, newGame, startRunnerTurn } from './helpers';

const labels = labelSet();

/** Labels whose grid a fault commit changes on purpose (label: the fault). */
// Untangle U5 V1-5 (arm Ab): installed ice leaves the Runner's central agenda count, so 17 of 81 grid cells move (the
// access a subroutine costs is worth more); re-recorded on the branch, the fault label kept as it was. Learned round 1
// part 7: 17 labels move with the Runner's shipped round 1 table (pin-gate triage V #75); re-recorded under the shipped
// tables, the fault label kept as it was. F245 (#99): six damage labels move by a few hundredths on the grid's cells with a
// Botulus in the grip (a lost card's worth: its counter is now the subroutine it breaks, at most 3); re-recorded on the
// branch, the fault label kept as it was. Learned round 2: 25 labels move with the Runner's round 2 table, then 30 with
// the Corp's (the Corp's credit slide); re-recorded
// under the shipped tables, the fault label kept as it was (hashed with this file's tests alone: a golden-price pass
// earlier in the same worker moves the grid's cached values). Zone odds (hiddenPool.ts zoneAgendas): 19 labels move with
// HQ and R&D read by the count; re-recorded the same way. Re-counted run pace (scripts/odds-recount.ts):
// 24 labels move; re-recorded the same way. The played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT):
// 19 labels move; re-recorded the same way. R-397 (the clock pays drawn hits off from the credits the certain ones
// leave, payOff): 22 labels move (damage, tag and draw labels); re-recorded the same way. R-476 (HQ and R&D at the pool's
// odds, hiddenPool.ts zoneAgendaOdds): 15 of 104 labels move; re-recorded the same way. The Runner's own run averages
// (effectValues.ts RUNNER_PACE): 15 labels move (damage, tag and draw labels); re-recorded the same way
const FAULT_LABELS: Record<string, string> = {
  'Resolve 1 subroutine on another rezzed code gate.': 'R-10c: Mycoweb no longer lends itself its install and rez subroutines (its L1 cells, one Mycoweb: 1.5 -> 0)',
  'Give the Runner 2 tags.': 'PF3 (R-277): the tags row prices the tags the label gives (2), not one tag',
  // R-388: the grid's Corp holds Orbital Superiority, no longer a tag punisher (its damage is the damage clock's)
  'Give the Runner 1 tag unless they pay 4 credits.': 'R-388: Orbital no longer a tag punisher',
  'Give the Runner 1 tag.': 'R-388: Orbital no longer a tag punisher',
  "Do X net damage and give the Runner X tags (X = the Runner's tags).": 'R-388: Orbital no longer a tag punisher',
  'Give the Runner 1 tag. Trash this ice.': 'R-388: Orbital no longer a tag punisher',
  'Give the Runner 1 tag (2 tags with 3 or more hosted advancement counters).': 'R-388: Orbital no longer a tag punisher',
  // (Funhouse's 4 credits does not move on the grid: there the tag is never dearer than 4 credits)
  'Give the Runner 1 tag unless they pay 3 credits.': "R-389: paysOr's rule (the cheaper of 3 credits and the tag; the tag below 3 credits), not always the 3 credits",
  // R-396: an agenda's damage as it is scored counts on the damage clock only when the Corp can score it (the grid's
  // boards advance nothing), so core damage, priced off the clock, is cheaper
  'Trash 1 installed program or end the run.': 'R-128: the Corp chooses (1.14.5), so it is the end with programs installed too',
  'Trash 1 installed resource or end the run.': 'R-128: the Corp chooses (1.14.5), so it is the end with programs installed too',
  'Do 1 core damage.': 'R-396: core damage reads a clock without the unscorable agenda threat',
  'If the Runner is tagged, do 1 core damage.': 'R-396: core damage reads a clock without the unscorable agenda threat',
  'Do 2 core damage.': 'R-396: core damage reads a clock without the unscorable agenda threat',
};

describe('the subroutine price is a table keyed by the facts (S item 1)', () => {
  it('every label of the step 0 set fits exactly one row, the row that names it', () => {
    const misses: string[] = [];
    for (const { label } of labels) {
      const rows = subroutineRowsFor(label);
      const fitting = rows.filter(r => r.fits).map(r => r.id);
      const named = rows.filter(r => r.for.includes(label)).map(r => r.id);
      const selected = rows.filter(r => r.selected).map(r => r.id);
      if (label === '') {
        // The Botulus entry's missing index: no row, priced 2 (knownSubroutineCost undefined)
        if (fitting.length || named.length || subroutineRow(label)) misses.push(`'' fits [${fitting}], named by [${named}]`);
        continue;
      }
      if (fitting.length !== 1 || named.length !== 1 || fitting[0] !== named[0] || selected[0] !== named[0]) misses.push(`${JSON.stringify(label)}: fits [${fitting}], named by [${named}], selected [${selected}]`);
    }
    expect(misses).toEqual([]);
  });

  it('every label a row names is in the set (no stale names)', () => {
    const set = new Set(labels.map(l => l.label));
    const stale = subroutineRowsFor('').flatMap(r => r.for.filter(l => !set.has(l)).map(l => `${r.id}: ${l}`));
    expect(stale).toEqual([]);
  });

  it('a nested cost carries the row of what it nests ("X unless the Runner pays N", "X unless the Runner jacks out")', () => {
    expect(subroutineRowsFor('Do 2 net damage unless the Runner pays 3 [credit].').find(r => r.selected)?.id).toBe('paysOr');
    expect(subroutineRow('Do 2 net damage unless the Runner pays 3 [credit].')?.inner?.facts).toEqual({ does: [{ kind: 'damage', type: 'net', n: 2 }] });
    expect(subroutineRow('End the run unless the Runner pays 1 [credit].')?.inner?.row).toBe(subroutineRow('End the run.')?.row);
    expect(subroutineRow('Do 2 net damage unless the Runner jacks out.')?.inner?.row).toBe(subroutineRow('Do 2 net damage.')?.row);
  });
});

describe("the facts and the prices are the base's (S bar 3, step 0's grid)", () => {
  it('subroutineFacts of every label of the set equals the base', () => {
    const base = JSON.parse(readFileSync(FACTS_FILE, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(base).sort()).toEqual(labels.map(l => l.label).sort());
    for (const { label } of labels) expect({ label, facts: subroutineFacts(label) }).toEqual({ label, facts: base[label] });
  });

  it("the three price readers on every grid cell hash to the base's, but for the labels a fault changes", () => {
    const base = JSON.parse(readFileSync(GRID_FILE, 'utf8')) as Record<string, string>;
    const now = gridHashes();
    const moved = Object.keys(now).filter(l => now[l] !== base[l]);
    expect(moved.filter(l => !FAULT_LABELS[l])).toEqual([]);
    // A fault label that no longer moves is a fault that no longer fires on the grid: say so here
    expect(Object.keys(FAULT_LABELS).filter(l => !moved.includes(l))).toEqual([]);
  }, 30_000); // hashes every grid cell three ways: about 3 s locally, past 5 s on loaded CI runners
});

// Ballista and Biawak. The Corp makes the choices of its ice's subroutines (1.14.5), so it can end the run whatever is installed.
describe('"Trash 1 installed ... or end the run" stands at the end of the run', () => {
  it('with no program, with one, and with a program and no resource', () => {
    for (const programs of [[], ['30006'], ['30006', '30008']]) {
      const s = newGame(7);
      startRunnerTurn(s);
      programs.forEach(code => installProgramForTest(s, code));
      expect(s.runner.rig.resources).toEqual([]);
      for (const label of ['Trash 1 installed program or end the run.', 'Trash 1 installed resource or end the run.']) {
        expect(inDecision(s, 'runner', () => subroutineCost(s, label)), `${programs.length} programs`).toBe(BLOCK);
        expect(inDecision(s, 'runner', () => subroutineBlocks(s, label))).toBe(true);
      }
    }
  });
});
