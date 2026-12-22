import { type CardInstance, cardDef, type GameState } from '../../core';
import { counters } from '../../core/engine/cardEffects';
import { installedRunnerCards } from '../../core/engine/damage';
import { serverOf } from '../../core/scripts/cardHelpers';
import { clickRate, cardRate } from '../valueModel';
import { accessWorth, PACE, perTurn, rootRunShare } from '../effectValues';
import { coreSlotWorth, damageAfterClock, damageCardsAfterClock, damageEachTurn, damageWorth, ranSuccessfully } from '../damageClock';
import { bestOfRdWorth } from '../accessPrices';
import { tagCost } from '../subroutineCosts';
import { type RunOptions } from '../runs';
import { CardAI } from './types';

/**
 * What the AI knows about each Downfall card's worth, one entry per card (see ./types.ts; docs/new-card-set.md
 * RULE-SET-STEP-4). New-set cards get rough values in the shape of the older sets' entries (named guesses, owned by the
 * learned rounds, RULE-NUMBERS-SWITCHES); the card's facts (what it pays, gives, gains) are stated where a reader takes
 * them. A basic action click gains 1 credit or draws 1 card (rules 5.2.7a, 5.2.7b, 5.2.10a, 5.2.10b): a click ability
 * is priced by what it gives beyond that.
 */

/** Copies of Sting! (26041) in a score area: its X is 1 plus the copies in the other player's. */
const stings = (area: { cardCode: string }[]): number => area.filter(c => c.cardCode === '26041').length;
/** Share of the Runner's runs that meet a given piece of ice (a rough guess, new-set rule). */
const ICE_MET = 0.3;
/** Share of turns an install or once-a-turn trigger comes up (a rough guess, new-set rule). */
const SOME_TURNS = 0.5;

/** Hosted credits at which Fencer Fueno and Trickster Taka ask for their upkeep as the Runner's turn ends (their text). */
const UPKEEP_AT = 3;
/** Turns such a card pays its credit before the upkeep starts: from there on each turn's credit costs the upkeep. */
const turnsToUpkeep = (card?: CardInstance): number => Math.max(0, UPKEEP_AT - (card ? counters(card, 'credit') : 0));

/** Khusyuk's X (its text): the installed Runner cards sharing a printed install cost above 0, up to 6; the cost with most. */
function khusyukCost(state: GameState): { cost: number; x: number } {
  const counts = new Map<number, number>();
  for (const c of installedRunnerCards(state)) {
    const cost = cardDef(c).cost ?? 0;
    if (cost > 0) counts.set(cost, (counts.get(cost) ?? 0) + 1);
  }
  let best = { cost: 1, x: 0 };
  for (const [cost, n] of counts) if (Math.min(6, n) > best.x) best = { cost, x: Math.min(6, n) };
  return best;
}
export const DOWNFALL: Record<string, CardAI> = {
  // ---- Runner ----
  // Isolation: an installed resource trashed for 7 credits (the simulated play)
  '26001': { printedGain: 7, mulliganKeep: true, synergy: { gives: { econ: 2 } } },
  // Demolisher: +1 MU; each Corp trash cost 1 lower (the engine's trashCost); 1 credit on the first trash each turn
  '26002': {
    mulliganKeep: true,
    synergy: { gives: { trash: 1, econ: 0.5 } },
    value: { rig: 2 },
    runner: state => perTurn(state, PACE.paidTrashes * 2, 'runner'),
    runFacts: { trashReward: { on: 'corpCard', firstEachTurn: true, credits: 1 } },
  },
  // Chisel: host ice -1 strength a hosted virus counter (the engine's strength), trashed at 0 or less as it is met
  '26003': {
    synergy: { gives: { virus: 1, trash: 1 } },
    value: { rig: 1.5 },
    runner: state => perTurn(state, PACE.runs * ICE_MET, 'runner'),
    counters: { virus: () => 1 }, // A strength the breakers need not buy
  },
  // Stargate: once a turn, [click]: run R&D; on success, 1 of the top 3 trashed instead of a breach
  '26004': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, rd: 1, denial: 1 }, when: ['successfulRun'] },
    value: { rig: 2 },
    runner: state => perTurn(state, PACE.rdShare * accessWorth(state, 'rd'), 'runner'),
    run: (state?: GameState): RunOptions => ({ noBreach: true, successBonus: state ? accessWorth(state, 'rd') : 1 }),
  },
  // Utae (icebreaker): its breaks are the engine's (a 1-credit break and an X-credit break once a run)
  '26005': { synergy: { gives: { breakers: 1 } } },
  // Climactic Showdown: removed as a turn begins; the Corp trashes an ice from the chosen server or the first HQ or R&D
  // breach this turn accesses 2 more (the Corp picks the lesser for the Runner)
  '26006': {
    takesFromRd: true,
    synergy: { gives: { hq: 1, rd: 1, denial: 0.5 } },
    value: { rig: 1.5 },
    runner: state => 2 * accessWorth(state, 'any') * PACE.success,
  },
  // Fencer Fueno: a credit as a turn begins and on each steal, spent after a successful run (the engine's
  // paysAfterSuccessOnly); 3 or more at turn end cost 1 or the card
  '26007': {
    synergy: { gives: { econ: 1, trash: 0.5 }, when: ['successfulRun'] },
    value: { rig: 1.5 },
    runner: (state, _code, card) => perTurn(state, PACE.runs * PACE.success, 'runner', 0, turnsToUpkeep(card)),
    counters: { credit: () => 0.9 }, // Run credits
  },
  // The Nihilist: 2 virus counters on the first virus install each turn; 2 counters spent as a turn begins draw 2 unless
  // the Corp trashes its top card of R&D
  '26008': {
    takesFromRd: true,
    synergy: { gives: { draw: 1, denial: 0.5 }, wants: { virus: 1.5 } },
    value: { rig: 1.5 },
    runner: state => perTurn(state, SOME_TURNS * cardRate(state, 'runner', 'later'), 'runner'),
    counters: { virus: state => cardRate(state, 'runner', 'later') }, // Half of 2 cards drawn
  },
  // Trickster Taka: a credit as a turn begins and on each steal, spent on programs during runs (the engine's paysFor,
  // purpose 'program'); 3 or more at turn end cost a tag or the card
  '26009': {
    synergy: { gives: { econ: 1, breakers: 0.5 } },
    value: { rig: 1.5 },
    runner: (state, _code, card) => perTurn(state, 1, 'runner', 0, turnsToUpkeep(card)),
    counters: { credit: () => 0.9 }, // Run credits for breakers
    programRunCredits: true,
  },
  // Az McCaffrey: Mechanical Prodigy (the first job, connection or hardware install each turn 1 cheaper)
  '26010': { synergy: { gives: { install: 1, econ: 0.5 } } },
  // Always Have a Backup Plan: run any server, and again if it fails (the second run is not priced: a plain run)
  '26011': { synergy: { gives: { runs: 1.5 } }, run: (): RunOptions => ({}) },
  // Blueberry!™ Diesel: draw 2, a look at the top 2 (its prompt shows the top 2 of the stack)
  '26012': { takesFromRd: true, synergy: { gives: { draw: 2 } }, promptShows: { stackTop: true } },
  // Flip Switch: trash to jack out, to remove a tag, or to set a trace's base strength to 0 (the trace answer, prompts.ts)
  '26013': {
    synergy: { gives: { denial: 0.5 } },
    value: { rig: 1 },
    runner: state => (state.runner.tags > 0 ? tagCost(state) : clickRate()),
  },
  // Lucky Charm: removed from the game to prevent a Corp card ending the run, after a successful HQ run this turn (the
  // engine's preventsEndRun, read by the walk's WalkBoard.firstEnd)
  '26014': {
    synergy: { gives: { runs: 0.5 }, wants: { hq: 1 }, when: ['successfulRun'] },
    value: { rig: 1 },
    runner: () => PACE.hqShare * PACE.success * clickRate(),
  },
  // Masterwork (v37): +1 MU; a draw on the first hardware install each turn; a hardware install as a run begins, 1 more
  '26015': {
    takesFromRd: true,
    synergy: { gives: { draw: 0.5, install: 1 } },
    value: { rig: 2 },
    runner: state => perTurn(state, SOME_TURNS * PACE.drawTurns * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Bukhgalter (icebreaker): 2 credits the first time each turn it fully breaks an ice
  '26016': { mulliganKeep: true, synergy: { gives: { breakers: 1, econ: 0.5 } } },
  // "Baklan" Bochkin: a power counter on the first encounter each run; trashed with X counters to derez the encountered ice
  // of strength X or less, for a tag (not walked: the hand-off's follow-up)
  '26017': {
    synergy: { gives: { denial: 1 }, wants: { runs: 1 } },
    value: { rig: 1 },
    runner: state => perTurn(state, SOME_TURNS * PACE.runs, 'runner') - tagCost(state) / Math.max(1, PACE.runs * 4),
    counters: { power: () => 0.5 }, // A strength of the ice it can derez
  },
  // The Class Act: draw 4 at the end of the discard phase of the turn it is installed; a look at more cards on each
  // turn's first draw
  '26018': {
    takesFromRd: true,
    synergy: { gives: { draw: 2 } },
    // its prompt shows the cards drawn and the next card of the stack (the top)
    promptShows: { stackTop: true },
    value: { rig: 2, draws: 4 },
    runner: state => 4 * cardRate(state, 'runner', 'later') + perTurn(state, SOME_TURNS * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Lat: Ethical Freelancer (a draw at the end of the discard phase when the grip matches HQ)
  '26019': { takesFromRd: true, synergy: { gives: { draw: 0.5 } } },
  // In the Groove: a card or a credit for each install this turn
  '26020': { takesFromRd: true, mulliganKeep: true, synergy: { gives: { draw: 1, econ: 0.5 }, wants: { install: 1 } } },
  // Khusyuk: run R&D; on success, instead of a breach, the top X cards of R&D set aside faceup and 1 of them accessed, X
  // the installed cards with the install cost the Runner names (above 0, up to 6). The Runner names the cost that sets
  // most aside (khusyukCost); the success is the best of those X cards (bestOfRdWorth)
  '26021': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, rd: 1.5 } },
    run: (state?: GameState): RunOptions => ({ noBreach: true, successBonus: state ? bestOfRdWorth(state, khusyukCost(state).x) : 1 }),
    promptAnswer: ({ state, side, prompt }) =>
      side === 'runner' && prompt.kind === 'effect_choice' && prompt.source.step === 'cost' && prompt.options.some(o => o.id === String(khusyukCost(state).cost))
        ? { kind: 'effect_choice', optionId: String(khusyukCost(state).cost) }
        : undefined,
  },
  // Spec Work: an installed program trashed for 4 credits and 2 cards
  '26022': { printedGain: 4, takesFromRd: true, mulliganKeep: true, synergy: { gives: { econ: 1.5, draw: 1 } } },
  // Supercorridor: +2 MU, +1 maximum hand size, 2 credits at turn end on equal credits
  '26023': {
    mulliganKeep: true,
    synergy: { gives: { econ: 0.5 } },
    value: { rig: 2.5 },
    runner: state => coreSlotWorth(state) + perTurn(state, 0.1 * 2, 'runner'),
  },
  // Gauss (icebreaker): +3 strength the turn it is installed (the engine's turnStrengthKey)
  '26024': { synergy: { gives: { breakers: 1 } } },
  // Pelangi: 2 virus counters; once a turn a counter gives the encountered ice a subtype (not walked: the hand-off's
  // follow-up)
  '26025': {
    installLoads: { n: 2, counter: 'virus' },
    synergy: { gives: { breakers: 0.5 }, wants: { virus: 0.5 } },
    value: { rig: 1 },
    runner: state => perTurn(state, 0.5, 'runner', 0, 2),
    counters: { virus: () => 1 }, // A break by a breaker of another type
  },
  // Rezeki: a credit as a turn begins
  '26026': {
    mulliganKeep: true,
    turnIncome: { credits: 1 }, // When your turn begins, gain 1 credit
    synergy: { gives: { econ: 1 } },
    value: { rig: 1.5 },
    runner: state => perTurn(state, 1, 'runner'),
  },
  // The Artist: once a turn, [click]: 2 credits; once a turn, [click]: an install from the grip 1 cheaper
  '26027': {
    mulliganKeep: true,
    clickMoney: { clicks: 1, credits: 2, once: true }, // Once per turn, [click]: gain 2
    synergy: { gives: { econ: 1, install: 0.5 } },
    value: { rig: 2 },
    runner: state => perTurn(state, 1 + SOME_TURNS, 'runner'),
  },
  // Direct Access: run any server with both identities blank; shuffled back into the stack after
  '26028': { synergy: { gives: { runs: 1 } }, run: (): RunOptions => ({}) },
  // Rejig: an installed program or hardware back to the grip for a cheaper install
  '26029': { synergy: { gives: { install: 1 } } },
  // Whistleblower: on a successful run, trashed to name an agenda; the next copy accessed this run is stolen, no costs
  '26030': {
    synergy: { gives: { hq: 0.5, rd: 0.5 }, when: ['successfulRun'] },
    value: { rig: 1 },
    runner: state => perTurn(state, 0.1 * accessWorth(state, 'any'), 'runner', 0, 3),
  },

  // ---- Corp ----
  // MirrorMorph: Endless Iteration (a credit or a fourth action after three different ones)
  '26031': { synergy: { gives: { econ: 0.5 } } },
  // Architect Deployment Test: one of the top 5 of R&D installed and rezzed free as it is scored
  '26032': { takesFromRd: true, synergy: { gives: { install: 1, ice: 0.5 }, when: ['onScore'] } },
  // Calvin B4L3Y: once a turn, [click]: draw 2; may draw 2 when the Runner trashes it
  '26033': {
    takesFromRd: true,
    synergy: { gives: { draw: 1.5 } },
    value: { keep: 2, draws: 2 },
    corp: (state, _code, { cost, risk, card }) => ({ keep: Math.max(0.3, perTurn(state, card, risk) + 2 * card * risk - cost) }),
  },
  // Nanoetching Matrix: once a turn, [click]: 2 credits; may gain 2 when the Runner trashes it
  '26034': {
    synergy: { gives: { econ: 1.5 } },
    value: { keep: 2, econ: 2 },
    corp: (state, _code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, 1, risk) + 2 * risk - cost);
      return { keep, econ: keep };
    },
  },
  // Hagen (-1 strength for each installed icebreaker: the engine's strength)
  '26035': { synergy: { gives: { ice: 1 } } },
  // Fully Operational: 2 credits or 2 cards, again for each iced remote with a root card
  '26036': { printedGain: 2, takesFromRd: true, synergy: { gives: { econ: 1.5, draw: 1 } }, countsIcedRoots: true },
  // Red Level Clearance: 2 of draw 2, gain 2, an install, gain a click
  // Red Level Clearance: a click in one of its modes (an upper bound)
  '26037': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { econ: 1, draw: 1, install: 0.5 } }, clicksGiven: 1 },
  // Cold Site Server: [click]: a power counter; each is an additional [click] and 1 credit to run this server (the engine's
  // runCost, read by the walk); all removed as the Corp's turn begins
  '26038': {
    synergy: { gives: { denial: 1 } },
    value: { keep: 1.5, upgrade: [1.5, 1] },
    corp: (_state, _code, { cost, slot }) => {
      // A counter makes each run on its server cost a click and a credit more until the Corp's next turn: on the runs its
      // server draws (slot.share), else a remote's and the mean of HQ's and R&D's
      const tax = PACE.runs * (clickRate() + 1);
      const remote = Math.max(0.3, (slot?.share ?? PACE.remoteShare) * tax - clickRate() - cost);
      const central = Math.max(0.3, (slot?.share ?? (PACE.hqShare + PACE.rdShare) * 0.5) * tax - clickRate() - cost);
      return { keep: remote, upgrade: [remote, central] };
    },
    // A click and a credit on each Runner run here before the Corp's next turn: the runs that server draws (the measured
    // shares; a remote's split over the remotes with a card to protect), none with nothing else in its root
    counters: { power: (state, card) => PACE.runs * rootRunShare(state, card) * (clickRate() + 1) },
  },
  // Hyoubu Institute: Absolute Clarity (a credit on the first reveal each turn; [click]: reveal a grip or stack card)
  '26039': { synergy: { gives: { econ: 0.5 } } },
  // Project Yagi-Uda: an agenda counter for each advancement past 3; a counter swaps an HQ card with one in the attacked
  // server during a run (a Corp paid ability, played by the generic chain)
  '26040': {
    usableFrom: ['HQ'],
    synergy: { wants: { advance: 1 }, when: ['onScore'] },
    counters: { agenda: () => clickRate() }, // A swap in a run: about a click of the Runner's lost (a rough guess)
  },
  // Sting!: X net damage as it is scored or stolen, X = 1 + the copies in the other player's score area
  '26041': {
    synergy: { gives: { damage: 1 }, when: ['onScore'] },
    corpTurnDamage: state => 1 + stings(state.runner.scoreArea),
    stealDamage: state => 1 + stings(state.corp.scoreArea),
  },
  // Public Health Portal: the top card of R&D revealed and 2 credits as a turn begins
  '26042': {
    takesFromRd: true,
    turnIncome: { credits: 2 }, // When your turn begins, gain 2 credits
    synergy: { gives: { econ: 1.5 } },
    value: { keep: 2.5, econ: 2.5 },
    corp: (state, _code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, 2, risk) - cost);
      return { keep, econ: keep };
    },
  },
  // Storgotic Resonator: a power counter on the first trash of a card of the Runner's faction each turn; [click] and a
  // counter: 1 net damage
  '26043': {
    damageAtOnce: 1,
    synergy: { gives: { damage: 1 } },
    value: { keep: 1.5 },
    corp: (state, _code, { cost, risk, clockReads }) => ({ keep: Math.max(0.3, (clockReads ? damageAfterClock : damageEachTurn)(state, 1, SOME_TURNS, risk) - perTurn(state, SOME_TURNS * clickRate(), risk) - cost) }),
    // A net damage; where the damage clock reads it (boardDamage below reads the counters), its card only
    counters: { power: (state, _card, clockReads) => (clockReads ? damageCardsAfterClock(state, 1) : damageWorth(state, 1)) },
    // "[click], hosted power counter: Do 1 net damage": a click a counter
    boardDamage: (_state, card) => Array.from({ length: card.tokens.power ?? 0 }, () => ({ damage: 1, clicks: 1 })),
  },
  // Saisentan: 1 more net damage for each trashed card of the type the Corp chooses (runFacts.damageByGripType)
  '26044': { damageAtOnce: 1, synergy: { gives: { ice: 1, damage: 1.5 } }, runFacts: { damageByGripType: true } },
  // Complete Image: a card named and 1 net damage, repeated while the named card is hit (after a successful run)
  '26045': {
    damageAtOnce: 1,
    synergy: { gives: { damage: 1.5 }, when: ['successfulRun'] },
    // Its own-turn hit: the 1 net damage sure to land, playable only with the Runner on 3+ points after a successful run
    corpTurnDamage: state => (state.runner.score >= 3 && ranSuccessfully(state) ? 1 : 0),
  },
  // Letheia Nisei: a psi game as the Runner first approaches its server each run; bids that differ may trash it to send the
  // Runner back to the outermost position (not walked: the hand-off's follow-up)
  '26046': {
    synergy: { gives: { denial: 1 } },
    value: { keep: 1.5, upgrade: [2, 1.5] },
    corp: (_state, _code, { cost }) => {
      // About half the runs here meet the server's ice again, once
      const once = 0.5 * PACE.runs * clickRate();
      const value = Math.max(0.3, once - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Remastered Edition: an agenda counter as it is scored, spent for an advancement counter
  '26047': {
    placesOn: 'any',
    // Remastered Edition: 1 a hosted agenda counter
    placesCounters: () => 1,
    synergy: { gives: { advance: 1 }, when: ['onScore'] },
    counters: { agenda: () => clickRate() + 1 }, // An advancement counter: the click and the credit it saves
  },
  // Daily Quest: 3 credits as a turn begins unless the Runner ran it successfully last turn; the Runner gains 2 on each
  // successful run on it
  '26048': {
    synergy: { gives: { econ: 1.5 }, when: ['successfulRun'] },
    // On the Corp's turn the Runner's coming turn can still deny it: not sure, but the Runner's to give (its most). On the
    // Runner's turn its successful runs so far decide it.
    turnIncome: { credits: (state, card, most) => (state.activePlayer === 'corp' ? (most ? 3 : 0) : ranSuccessfully(state, serverOf(state, card)?.id ?? '') ? 0 : 3) },
    value: { keep: 2.5, econ: 2.5 },
    corp: (state, _code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, 3 * (1 - PACE.remoteShare * PACE.runs * PACE.success), risk) - cost);
      return { keep, econ: keep };
    },
  },
  // Tiered Subscription: a credit the first time each turn a run begins
  '26049': {
    synergy: { gives: { econ: 1 } },
    value: { keep: 1.5, econ: 1.5 },
    corp: (state, _code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, Math.min(1, PACE.runs), risk) - cost);
      return { keep, econ: keep };
    },
  },
  // Congratulations! (a credit to the Corp as the Runner passes it)
  '26050': { synergy: { gives: { ice: 1, econ: 1 } } },
  // Loot Box
  '26051': { synergy: { gives: { ice: 1, econ: 0.5 } } },
  // Focus Group: advancement counters paid for, by the grip's cards of a type (after a successful run)
  // Focus Group: X, at most the revealed cards of one type, so at most the grip
  '26052': { placesOn: 'any', synergy: { gives: { advance: 1 }, when: ['successfulRun'] }, placesCounters: state => state.runner.grip.length },
  // Game Over: the Runner's installed non-icebreakers of a type trashed, 3 credits each to keep one (after a steal)
  '26053': { synergy: { gives: { denial: 2 } } },
  // Increased Drop Rates: revealed in R&D; a bad publicity removed on access unless the Runner takes a tag
  '26054': {
    runTimed: true,
    takesFromRd: true,
    synergy: { gives: { tags: 0.5 } },
    value: { keep: 1, upgrade: [1, 1] },
    corp: (state, _code, { cost }) => {
      const value = Math.max(0.3, (state.corp.badPublicity > 0 ? 1 : 0.5) * Math.min(1, tagCost(state)) - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Divested Trust: forfeited on a steal of another agenda for 5 credits and that agenda back to HQ
  '26055': { runTimed: true, synergy: { gives: { econ: 1, denial: 1 } } },
  // SDS Drone Deployment: an installed program trashed to steal it (the engine's stealCost programs, read by accessPrices.ts
  // stealTax); a program trashed as it is scored
  '26056': { synergy: { gives: { denial: 1.5 }, when: ['onScore'] } },
  // Roughneck Repair Squad: [click][click][click]: 6 credits, a bad publicity removed
  '26057': {
    synergy: { gives: { econ: 1.5 } },
    value: { keep: 2, econ: 2 },
    corp: (state, _code, { cost, risk }) => {
      // 6 credits for the 3 a turn of basic clicks pays, on the turns it is used
      const keep = Math.max(0.3, perTurn(state, SOME_TURNS * 3, risk) - cost);
      return { keep, econ: keep };
    },
  },
  // Afshar (on HQ only 1 of its printed subroutines may be broken each encounter: the engine's breakRestriction, read by
  // the break plans)
  '26058': { synergy: { gives: { ice: 1, denial: 1 } } },
  // Sandstone (a virus counter on each encounter, -1 strength each: the engine's strength)
  '26059': { synergy: { gives: { ice: 1 } } },
  // Trebuchet: a bad publicity as it is rezzed; its Trace[6] stops steals and trashes for the run (the trace answers,
  // prompts.ts; the walk's trace price, walk/traversal.ts)
  '26060': { synergy: { gives: { ice: 1, denial: 1 } }, rezEffect: true },
  // Secure and Protect: an ice found and installed on a central, 3 cheaper
  '26061': { takesFromRd: true, synergy: { gives: { ice: 1.5, econ: 0.5 } } },
  // Reduced Service: up to 4 power counters bought as it is rezzed; each is 2 credits more to run this server (the
  // engine's runCost, read by the walk); one removed on each successful central run
  '26062': {
    synergy: { gives: { denial: 1.5 }, when: ['successfulRun'] },
    value: { keep: 1.5, upgrade: [2, 1] },
    corp: (_state, _code, { cost }) => {
      // Its counters are priced by countersWorth on the board, so only what holding it gives before they are bought
      const remote = Math.max(0.3, 1 - cost);
      return { keep: remote, upgrade: [remote, remote] };
    },
    counters: { power: () => 2 * PACE.runs * PACE.remoteShare }, // 2 credits on each run here
  },
  // Vulnerability Audit: not scored the turn it is installed (the engine's cannotScoreTurn, read by winNow.ts)
  '26063': { synergy: { gives: {} }, noScoreInstallTurn: true },
  // CSR Campaign: may draw 1 as a turn begins
  '26064': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 } },
    value: { keep: 2, draws: 1 },
    corp: (state, _code, { cost, risk, card }) => ({ keep: Math.max(0.3, perTurn(state, card, risk) - cost) }),
  },
  // Rime (rezzed like a non-ice card during runs here: the engine's rezzesLikeNonIce; +1 strength to the server's ice)
  '26065': { synergy: { gives: { ice: 1, denial: 0.5 } } },
};

