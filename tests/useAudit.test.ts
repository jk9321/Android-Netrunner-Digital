import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CARDS, CardDefinition } from '../src/core';
import { isIcebreaker } from '../src/core/engine/ice';
import { CARD_PLANS } from '../src/ai/cardPlans';
import { CARDS } from '../src/ai/cards';
import { STOPPER_POLICY } from '../src/ai/corp/rez';

/**
 * The every-card USE audit (Jeff, 2026-11-05, thread "Find why AI card valuation misses cards").
 * tests/valueAudit.test.ts checks each card has a worth; this checks the cards whose effect
 * happens inside a run are also known to the logic that plays the run. A card missing here
 * gets a worth (so it is installed or held) but no run is ever priced with it: Maintenance
 * Access, S-Dobrado, Window of Opportunity and the bypass programs were all found that way.
 *
 * A new card that fails: teach the run logic (a `run` entry in its src/ai/cards/ file for its
 * rider, or a case in runs.ts / prompts.ts / runnerAI.ts / simpleCorp.ts that names its code),
 * or list it below with the reason it needs nothing. KNOWN_GAPS is the backlog of cards
 * still missing that logic: it may only shrink.
 */

/** Wording that makes a run. */
const MAKES_A_RUN = /\bRun (?:any|HQ|R&D|Archives|a |the )|make a run/i;
/** Wording whose effect happens during a run (bypass, derez, encounters, run-only credits). */
const IN_RUN = /bypass|derez|when you encounter|whenever you encounter|during (?:that|a|the|this) run|hosted credits during|when (?:that|the) run (?:begins|ends)|jack out|approach/i;

/** Cards that need no run logic, each with the reason. */
export const PRICED_ELSEWHERE: Record<string, string> = {
  '35025': 'Illumination: its installs after the run are priced by its card plan (cardPlans.ts)',
  '30050': 'Anoetic Void: the Corp rezzes upgrades in runs by what they do there (simpleCorp.ts chooseRez); its code only appeared in the old rez table, deleted 2026-11-06',
  '35056': 'Mitra Aman: rezzed by its worth once rezzed (corpAI rezScore, rezzedWorth); its code only appeared in the old rez table, deleted 2026-11-06',
  // Untangle U-M commit 1: their prompt blocks in prompts.ts were deleted (quiet in the fire count); the chain's scoredAnswer
  // tries each answer and prices the result
  '34097': "Lightning Laboratory: its run-begins rez prompt is answered by scoredAnswer (each answer simulated and priced)",
  '34098': "Warm Reception: its derez is its own turn-start prompt, answered by scoredAnswer (each answer simulated and priced)",
  // R-C2 Part 3 F3 (Jeff 2026-12-01 12:38Z): Methuselah's feed rule (A15) deleted; the chain prices each answer
  '36020': "Methuselah: its run-begins trash prompt is answered by the chain (each answer simulated and priced; tests/vantageAI.test.ts pins Jeff's Sourdough feed)",
  // Parhelion (rough new-set values, docs/new-card-set.md RULE-SET-STEP-4): what a later count may teach the run logic is
  // in the set's hand-off
  '33083': "Info Bounty: its 2 credits after a breach on the mark are its effect formula's per-turn income; the run choice does not read the mark",
  // Midnight Sun
  '33015': 'Virtuoso: its extra HQ access (or HQ breach) after a successful run on the mark is its effect formula\'s per-turn worth; the run choice does not read the mark',
  '33017': "Cezve: its hosted credits are read by the run credit readers (breakPlans.ts runBudget, walk/runCredits.ts runCreditKind) through the engine's paysDuringRuns and paysDuringCentralRunsOnly",
  '33031': "Élivágar Bifurcation: its derez is as the Corp scores it, not in a run: its prompt is answered by the chain (each answer simulated and priced)",
  // Downfall
  '26003': "Chisel: its strength loss is the engine's ice strength, which the break plans read; its trash of a host met at 0 strength or less is not walked (the hand-off's follow-up)",
  '26013': "Flip Switch: its trace interrupt is answered by the trace answer (promptCards.ts traceAnswer, the engine's reducesTraceBase); its jack out and tag removal are paid abilities the generic chain prices",
  '26017': '"Baklan" Bochkin: its derez of the encountered ice is a paid ability in the encounter, priced only as a rig card (its effect formula); the walk does not read it (the hand-off\'s follow-up)',
  '26040': "Project Yagi-Uda: its swap in a run is the Corp's paid ability, its counters priced by counterWorth; the Runner's walk does not read it (the hand-off's follow-up)",
  '26046': "Letheia Nisei: its psi game at the approach is answered by psiBid (prompts.ts); its move to the outermost position is not walked (the hand-off's follow-up)",
  // Uprising
  '26068': 'Devil Charm: its -6 strength on an encountered ice is its effect formula\'s one use; the break plans do not read it (hand-off follow-up)',
  '26081': "Penumbral Toolkit: its hosted stealth credits are read by the run credit readers (breakPlans.ts runBudget, runStealthCredits) through the engine's paysDuringRuns",
  '26082': 'The Back: its power counter on a hardware use in a run is priced by its counter worth; the run choice does not read it',
  '26127': "Cayambe Grid: its approach payment (2 for each advanced ice) is not an approach toll the run prices read (HoldFacts.approach's one shape is the Manegarm prompt's; hand-off follow-up)",
  '33111': "Nanisivik Grid: its approach prompt (a facedown Archives ice's subroutine) is the Corp's, answered by the chain (each answer simulated and priced); the Runner's run price does not read it",
};

/** Cards that still need run logic (the backlog, 2026-11-05). Remove a card once it has it; never add one. */
const KNOWN_GAPS: Record<string, string> = {
  '36019': 'Beta Build: the program it installs goes back to the stack when the run ends, but the board prices it as kept',
  '30058': 'AMAZE Amusements: tags when an agenda is stolen from its server',
  '35019': 'Maglectric Rapid: derez a Corp card after an HQ run',
  '36021': 'Touchstone: its run ability',
  '36033': 'realloc(): its run timing',
  '36065': 'Shackleton Grid: its effect on runs',
  '34013': 'Capybara: derez a bypassed ice',
  '34017': 'Saci: credits when its host is rezzed or derezzed',
  '34022': 'AirbladeX: its run use',
  '34025': 'Pichação: its run use',
  '34032': 'Stegodon MK IV: its run effect',
  '34079': 'Jeitinho: runs on all three centrals',
  '34083': 'Amelia Earhart: its run effect',
  '34104': 'Brasília Government Grid: its effect on runs',
};

const files = [...readdirSync('src/ai').filter(f => f.endsWith('.ts')), ...readdirSync('src/ai/corp').filter(f => f.endsWith('.ts')).map(f => `corp/${f}`)];
const read = (list: string[]) => list.map(f => readFileSync(`src/ai/${f}`, 'utf8')).join('\n');
/** The decision logic each side's cards can be named in: a Runner card only the Corp AI names (Conduit) is not played by the Runner AI. */
const logic = { runner: read(files.filter(f => f !== 'simpleCorp.ts')), corp: read(files.filter(f => f !== 'runnerAI.ts')) };
/** The card's code is named by its own side's decision logic (not just its own entry in src/ai/cards/). */
// R-A A-move (Jeff 2026-11-24): the Runner's run facts moved from code literals into the card entries, so an entry with
// runFacts, or with a holdFacts field the Runner's readers take, is the run logic knowing the card. B3 commit 1: the
// Runner's per-card prompt answers moved from prompts.ts's code literals into the entries (`promptAnswer`), likewise. R-C1
// W0b (R-10d): an approach toll (holdFacts.approach, Manegarm) is read by the Runner's toll readers through approachTolls.
// Untangle U8: a Corp run stopper's entry (CardAI.stopper) whose cost has a step in corp/rez.ts STOPPER_POLICY (B-1001's
// removeTag has one since cleanup lane 6 brief C item 2, F111: off the backlog)
const readsEntry = (code: string) => {
  const e = CARDS[code];
  if (e?.stopper && STOPPER_POLICY.some(step => step.cost === e.stopper!.cost.kind)) return true;
  const enc = e?.holdFacts?.encounter;
  return !!e?.promptAnswer || !!(e?.runFacts && Object.keys(e.runFacts).length) || !!e?.holdFacts?.breaksHostSubroutine || !!e?.holdFacts?.hostBypass || !!(enc?.toll?.endRun && enc.unless?.tags && enc.threatAtLeast === undefined) || !!e?.holdFacts?.approach?.toll;
};
const named = (def: CardDefinition) => logic[def.side_code as 'corp' | 'runner'].includes(`'${def.code}'`) || readsEntry(def.code);
/** The card says what it adds to the run it starts: its `run` entry in src/ai/cards/ (a plain run says so with `run: () => ({})`). */
const hasRider = (def: CardDefinition) => !!CARDS[def.code]?.run;

function uncovered(def: CardDefinition): string | null {
  const text = def.stripped_text ?? '';
  if (['ice', 'identity'].includes(def.type_code)) return null; // ice: subroutine costs (aiSubroutines test); identities: later
  if (def.side_code === 'runner' && isIcebreaker({ cardCode: def.code } as never)) return null; // breakers: bestBreakPlan
  if (PRICED_ELSEWHERE[def.code]) return null;
  if (def.side_code === 'runner' && MAKES_A_RUN.test(text) && !hasRider(def) && !CARD_PLANS[def.code] && !named(def)) return 'makes a run, priced as a plain run';
  if (IN_RUN.test(text) && !named(def) && !hasRider(def)) return 'acts during runs, no run logic names it';
  return null;
}

describe('every-card use audit (Jeff, 2026-11-05)', () => {
  it('every card that makes a run or acts in one is known to the run logic', () => {
    const missing = ALL_CARDS.filter(def => uncovered(def) && !KNOWN_GAPS[def.code]).map(def => `${def.code} ${def.title}: ${uncovered(def)}`);
    expect(missing).toEqual([]);
  });

  it('the backlog only lists cards still missing run logic (remove fixed ones)', () => {
    const fixed = Object.keys(KNOWN_GAPS).filter(code => {
      const def = ALL_CARDS.find(d => d.code === code);
      return !def || !uncovered(def);
    });
    expect(fixed).toEqual([]);
  });
});
