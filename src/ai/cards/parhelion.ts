import { GameState } from '../../core';
import { counters } from '../../core/engine/cardEffects';
import { turnKey } from '../../core/engine/helpers';
import { tsakhiaChosenKey, tsakhiaPending } from '../../core/engine/flags';
import { runnerPorts } from '../runnerPorts';
import { cardRate, flatlineWorth, lock, perTurn } from '../valueModel';
import { accessWorth, counterWorthOf, pace, runSuccess, sabotageWorth } from '../effectValues';
import { handSlotGain, coreStep, damageAfterClock, damageWorth, handSlotTurn, survivesClock } from '../damageClock';
import type { RunOptions } from '../runs';
import { turnStartDamage } from './answers';
import { CardAI, TagUse } from './types';
import { P } from '../pricing';
import { K } from '../params';

/**
 * What the AI knows about each Parhelion card's worth, one entry per card (see ./types.ts; docs/new-card-set.md
 * RULE-SET-STEP-4). New-set cards get rough values (Jeff: a rough approximation unless a count shows it matters), so
 * most numbers here are named guesses in the shape of the older sets' entries. What the run model does not read yet
 * (Tsakhia's subroutine swap, Poison Vial's and Matryoshka's breaks, Anvil's and Pulse's riders, Nanisivik Grid's
 * approach) is listed in the hand-off as follow-ups.
 */

/** One core damage to the Runner: the card it discards and the hand slot it takes for the rest of the game (rule 5.5.3b). */
const coreHit = (state: GameState): number => damageWorth(state, 1) + coreStep(state, 1, state.runner.grip.length - 1);

/** Superdeep Borehole's hosted counter (the engine's token name) and the counters its rez loads. */
const BOREHOLE_BP = 'bad-publicity';
const BOREHOLE_LOAD = 6;
/**
 * Share of a Borehole's game end kept for each Corp turn still to come before it empties: the Runner gets a turn to
 * trash it before each (a rough guess, new-set rule). With 1 counter left the next Corp turn empties it: the whole game end.
 */
const BOREHOLE_TURN_KEPT = 0.75;
/** Superdeep Borehole's worth with `left` counters: the game end, less a share for each turn the Runner has to trash it. */
const boreholeWorth = (state: GameState, left: number): number => flatlineWorth(state) * BOREHOLE_TURN_KEPT ** Math.max(0, left - 1);


/** Hypoxia's tag use: "Play only if the Runner is tagged. Do 1 core damage. The Runner gets -1 allotted click for
 * their next turn." (the click is no kind yet). */
const HYPOXIA_USE: TagUse = { from: 'hq', needs: 1, spends: () => 0, does: () => ({ coreDamage: 1 }) };
/** Shipment from Vladisibirsk's tag use: "Play only if the Runner has at least 2 tags. Place a total of 4
 * advancement counters on installed cards you can advance." */
const SHIPMENT_USE: TagUse = { from: 'hq', needs: 2, spends: () => 0, does: () => ({ advance: 4 }) };
/** End of the Line's tag use: "As an additional cost to play this operation, remove 1 tag. Do 4 meat damage." */
const END_OF_THE_LINE_USE: TagUse = { from: 'hq', needs: 1, spends: () => 1, does: () => ({ damage: 4 }) };

/**
 * Tsakhia "Bankhar" Gantulga's server as its turn begins. The swap (the walk's first encounter there resolves as
 * "Do 1 net damage", WalkBoard.swapFirst) changes only a run on its own server, so the turn's best run is read once
 * (runnerPorts.bestServer) and each option's flagged run on its server against it; the option that beats it most, or
 * "Don't choose" (`no`) when none does.
 */
function tsakhiaPick(state: GameState, instanceId: string, options: string[]): string {
  const board: GameState = { ...state, activeRun: null, pendingPrompts: [] };
  let pick = 'no';
  let top = Math.max(0, runnerPorts.bestServer(board, Object.keys(state.corp.servers), () => ({})).worth);
  for (const id of options) {
    if (!state.corp.servers[id]) continue;
    const v = runnerPorts.runWorth({ ...board, turnFlags: { ...board.turnFlags, [tsakhiaChosenKey(instanceId) + id]: 1 } }, id, {});
    if (v > top) [pick, top] = [id, v];
  }
  return pick;
}

export const PARHELION: Record<string, CardAI> = {
  // Finality
  '33066': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, rd: 2 } },
    // 3 more R&D cards. Its additional cost, a core damage, is paid as it is played (before the run begins), so it is on
    // the paid board the run is asked on (runnerAI.ts paidBoard), on every outcome, and never a success term
    run: (): RunOptions => ({ extraAccesses: 3 }),
  },
  // Katorga Breakout
  '33067': {
    synergy: { gives: { runs: 1 }, wants: { discard: 0.5 } },
    // A card back from the heap
    run: (state?: GameState): RunOptions => ({ successBonus: state && state.runner.heap.length > 0 ? 1.5 * cardRate(state, 'runner', 'now') : 0 }),
  },
  // Raindrops Cut Stone
  '33068': {
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { runs: 1, econ: 1, draw: 0.5 } },
    counters: { power: state => cardRate(state, 'runner', 'now') }, // A card drawn when the run ends
    // 3 credits when the run ends, successful or not (and a card for each subroutine that resolved: its counters)
    run: (): RunOptions => ({ endCredits: 3 }),
  },
  // Time Bomb
  '33069': {
    installLoads: { n: 1, counter: 'power' },
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { denial: 1 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 2 },
    // Sabotage 3 as the Runner's 3rd turn after its install begins (1 counter at install, 1 more at each turn's start
    // until 3; the Corp trashes 3 cards of its choice: its least useful)
    runner: state => sabotageWorth(state, 3),
    counters: { power: () => 0.5 }, // A turn closer to the sabotage
  },
  // Abaasy (icebreaker)
  '33070': { takesFromRd: true, synergy: { gives: { breakers: 1, draw: 0.5 } } },
  // Hush
  '33071': {
    onIce: true,
    synergy: { gives: { breakers: 0.5, denial: 0.5 } },
    value: { rig: 1.5 },
    // Its host loses all but its printed subroutines (Starlit Knight's gain, a rez or encounter rider)
    runner: () => 1.5,
  },
  // Nga
  '33072': {
    installLoads: { n: 3, counter: 'power' },
    usableFrom: ['HQ'],
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { denial: 1 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 1.5 },
    // Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: state => 0.7 * cardRate(state, 'corp', 'now') }, // Sabotage 1 on a successful run
  },
  // Num (icebreaker)
  '33073': { synergy: { gives: { breakers: 1 } } },
  // Tsakhia "Bankhar" Gantulga
  '33074': {
    damageAtOnce: 1,
    synergy: { gives: { runs: 1, damage: 0.5 } },
    value: { rig: 2 },
    // The first encounter each turn on the chosen server resolves "Do 1 net damage" for each subroutine: a breaker's cost
    // saved on about half the turns (the card's worth; the walk reads the swap on the server chosen, holdFacts)
    runner: state => perTurn(state, 0.5 * 2, 'runner'),
    // The chosen server whose first encounter this turn has not come (the engine's turn flags)
    holdFacts: { firstEncounterSwap: (state, card) => tsakhiaPending(state, card.instanceId) },
    // The server whose swap makes the turn's best run worth most, tried through the walk
    promptAnswer: ({ state, side, prompt }) =>
      side === 'runner' && prompt.kind === 'effect_choice' && prompt.source.step === 'server'
        ? { kind: 'effect_choice', optionId: tsakhiaPick(state, prompt.source.instanceId, prompt.options.map(o => o.id)) }
        : undefined,
  },
  // Concerto
  '33075': {
    synergy: { gives: { runs: 1, econ: 1, draw: 0.5 } },
    counters: { credit: () => 0.9 }, // Run credits
    // Credits for the run equal to the top card's cost, and that card drawn
    run: (): RunOptions => ({ bonusCredits: 2, successBonus: 0.5 }),
  },
  // Reprise
  '33076': {
    synergy: { gives: { runs: 0.5, denial: 1 } },
    // A plain run: the installed Corp card sent back to HQ is the simulated play's
    run: (): RunOptions => ({}),
  },
  // Poison Vial
  '33077': {
    installLoads: { n: 3, counter: 'power' },
    mulliganKeep: true,
    synergy: { gives: { breakers: 0.5 } },
    // "Hosted power counter: Break up to 2 subroutines. Use this ability only if you have already broken a subroutine
    // during this encounter." (the walk's break source)
    runFacts: { cardBreaks: { per: 2, pay: 'counter', afterFirst: true } },
    value: { rig: 1.5 },
    // Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: () => 1.5 }, // 2 more subroutines broken after a first
  },
  // WAKE Implant v2A-JRJ
  '33078': {
    takesFromRd: true,
    // Up to 3 counters a breach of R&D, an access each (its prompt stays with the generic scorer)
    // A counter on each successful HQ run; up to 3 spent on each R&D breach
    breachAccess: {
      servers: ['rd'],
      counter: 'power',
      most: 3,
      stock: { placed: state => pace().runs * pace().hqShare * runSuccess(state, 'hq'), breaches: state => pace().runs * pace().rdShare * runSuccess(state, 'rd') },
    },
    synergy: { gives: { rd: 1.5 }, wants: { hq: 1 }, when: ['successfulRun'] },
    value: { rig: 1.5 },
    // A counter on each successful HQ run, each an R&D card
    runner: (state, code) => perTurn(state, pace().runs * pace().hqShare * runSuccess(state, 'hq') * counterWorthOf(state, code, 'power'), 'runner'),
    counters: { power: state => accessWorth(state, 'rd') }, // One spent: an R&D access (a held one: counterSteps' stock step)
  },
  // Zenit Chip JZ-2MJ
  '33079': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { hq: 0.5, rd: 0.5 }, when: ['successfulRun'] },
    value: { rig: 1.5, draws: 0.5 },
    // A card the first time each turn a central run succeeds
    runner: state => perTurn(state, 0.4 * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Tremolo (icebreaker)
  '33080': { synergy: { gives: { breakers: 1 } } },
  // Tunnel Vision (icebreaker)
  '33081': { synergy: { gives: { breakers: 1 } } },
  // Asmund Pudlat
  '33082': {
    synergy: { gives: { draw: 1, install: 0.5 }, wants: { virus: 1 } },
    value: { rig: 2, draws: 1 },
    // Two virus or weapon cards found, one a turn to the grip
    runner: state => 2 * cardRate(state, 'runner', 'later'),
  },
  // Info Bounty
  '33083': {
    mulliganKeep: true,
    synergy: { gives: { econ: 1 }, wants: { runs: 1 } },
    value: { rig: 1.5 },
    // 2 credits on turns a run on the mark breaches
    runner: state => perTurn(state, 0.4 * 2, 'runner'),
  },
  // Spark of Inspiration
  '33084': { synergy: { gives: { install: 2, breakers: 0.5 } } },
  // Hippocampic Mechanocytes
  '33085': {
    installLoads: { n: 2, counter: 'power' },
    synergy: { gives: { draw: 0.5 } },
    value: { rig: 1 },
    // Its counters are the hand size (+1 each), priced on the board; the meat damage is paid as it installs
    runner: () => 0,
    // A hand slot each, priced together (the first ones win back core damage) and shared evenly, so all of them add up to
    // the card's worth; the 2 it installs with while it holds none. One counter more or less reads the mean (approximation)
    counters: { power: (state, card) => { const n = counters(card, 'power') || 2; return handSlotGain(state, n) / n; } },
  },
  // Basilar Synthgland 2KVJ
  '33086': {
    synergy: { gives: { runs: 1, econ: 0.5 } },
    value: { rig: 3 },
    // A click more each turn (the 2 core damage is paid as it installs)
    runner: state => perTurn(state, P(K.click), 'runner'),
  },
  // Flux Capacitor
  '33087': {
    synergy: { gives: { econ: 0.5 }, wants: { breakers: 0.5 } },
    value: { rig: 1 },
    // A charge on runs past its host
    runner: state => perTurn(state, pace().runs * 0.3, 'runner'),
  },
  // Nanuq (icebreaker): removed from the game when an agenda is scored or stolen
  '33088': { synergy: { gives: { breakers: 1 }, when: ['onScore'] } },
  // Orca (icebreaker)
  '33089': { synergy: { gives: { breakers: 1.5 } } },
  // K2CP Turbine
  '33090': {
    onIce: true,
    synergy: { gives: { breakers: 0.5 }, wants: { breakers: 1 } },
    value: { rig: 2 },
    // +2 strength on each non-AI icebreaker: boosting saved on runs
    runner: state => perTurn(state, pace().runs * 0.5 * 1.5, 'runner', 0, Infinity, 1, lock()),
  },
  // World Tree
  '33091': {
    synergy: { gives: { install: 1.5 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 2 },
    // Now and then, a card traded for one of its type, 3 credits cheaper
    runner: state => perTurn(state, 0.3 * 2, 'runner'),
  },
  // Dr. Nuka Vrolyck
  '33092': {
    installLoads: { n: 2, counter: 'power' },
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { draw: 2 } },
    value: { rig: 1.5, draws: 3 },
    // Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: state => 3 * cardRate(state, 'runner', 'later') - P(K.click) }, // 3 cards for a click
  },
  // Nova Initiumia: Catalyst & Impetus (identity: a deck-building rule only)
  '33093': { synergy: {} },
  // Matryoshka (icebreaker): its "X credits, turn 1 hosted copy facedown: break X" is no break plan yet (breakPlans.ts
  // breakPlans skips a breaker with breakMax 0), so the AI prices it as a boost only
  '33094': {
    synergy: { gives: { breakers: 1 } },
    // "Interface -> X credits, turn 1 hosted copy of Matryoshka facedown: Break X subroutines" (its second ability)
    runFacts: { breaker: { breakByHostedCopy: { creditsPerSubroutine: 1, abilityIndex: 1 } } },
    // Its hosted copies are later breaks, worth what they were in the grip; with none it breaks nothing
    hostsCopies: true,
  },

  // Thule Subsea: Safety Below. "Whenever the Runner steals an agenda, do 1 core damage unless they spend [click] and
  // 2[credit]" (the Runner's steal price, accessPrices.ts stealHit; its prompt, accessAnswer's tollPays)
  '33095': { runTimed: true, damageAtOnce: 1, synergy: { gives: { damage: 1 } }, runFacts: { stealToll: { damage: { kind: 'core', n: 1 }, unless: { clicks: 1, credits: 2 } } } },
  // Ontological Dependence
  '33096': { synergy: { wants: { damage: 1 } } },
  // Nightmare Archive
  '33097': {
    runTimed: true,
    damageAtOnce: 1,
    takesFromRd: true,
    // On access only: no damage on the Corp's turn
    corpTurnDamage: 0,
    synergy: { gives: { damage: 1 } },
    value: { keep: 1 },
    // A trap: a core damage or -1 point for the Runner, its choice
    corp: (state, _code, { agenda }) => ({ keep: Math.max(0.3, 0.5 * Math.min(coreHit(state), 0.5 * agenda)) }),
  },
  // Bloop
  // "As an additional cost to rez this ice, derez another piece of harmonic ice" (the engine's rezBlocker: iceCosts.ts rezzableAside)
  '33098': { damageAtOnce: 1, synergy: { gives: { ice: 1, damage: 1 } }, rezPayment: { additional: [{ derezHarmonic: 1 }] } },
  // Pulse
  '33099': { synergy: { gives: { ice: 1, denial: 1 } }, rezEffect: true },
  // Distributed Tracing
  '33100': { synergy: { gives: { tags: 1.5 } } },
  // Hypoxia
  '33101': {
    damageAtOnce: 1,
    synergy: { gives: { damage: 1 }, wants: { tags: 1 }, when: ['ifTagged'] },
    corpTurnDamage: state => (state.runner.tags >= HYPOXIA_USE.needs ? 1 : 0),
    corpTurnCore: true,
    tagUse: HYPOXIA_USE,
  },
  // Djupstad Grid
  '33102': {
    damageAtOnce: 1,
    // On the Corp's turn as it scores here: once a turn (a second score from one root in a turn is not counted)
    corpTurnDamage: 1,
    corpTurnCore: true,
    onScoreOwnServer: true,
    noEffectInCentral: true,
    synergy: { gives: { damage: 1 }, when: ['onScore'] },
    value: { keep: 1.5, upgrade: [2, 0] },
    // A core damage on each agenda scored from its root (a remote's one or two). Open on a board whose damage clock reads
    // its next hit (clockReads: damageClock certainUsesOf), only if the Runner lives through that turn (survivesClock)
    corp: (state, _code, { cost, clockReads }) => {
      const remote = Math.max(0.3, 1.5 * (clockReads ? survivesClock(state) : 1) * coreHit(state) - cost);
      return { keep: remote, upgrade: [remote, 0] };
    },
  },
  // Mr. Hendrik
  '33103': {
    runTimed: true,
    damageAtOnce: 1,
    // On access only: no damage on the Corp's turn
    corpTurnDamage: 0,
    synergy: { gives: { damage: 1 } },
    value: { keep: 1, upgrade: [1, 1] },
    // A trap: 2 credits for a core damage (or the Runner's clicks left)
    corp: state => {
      const value = Math.max(0.3, 0.5 * (Math.min(coreHit(state), 2 * P(K.click)) - 2));
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Issuaq Adaptics: Sustaining Diversity
  '33104': {
    synergy: { wants: { advance: 0.5 }, when: ['onScore'] },
    // Progress (valueModel.ts) prices the counters as the points they are; 0 here so they are not priced twice (and
    // not at the identity power fallback either)
    counters: { power: () => 0 },
    // Rules 1.17.2, 1.18.2: a score of an agenda not installed or advanced this turn earns a counter. The engine's
    // advanced-this-turn mark is its turn flag `issuaq-advanced:<id>` (core/scripts/parhelion/corp/identities.ts);
    // tests/f201f202Pins.test.ts checks this fact against the engine's counter
    scoreProgress: (state, agenda) => (agenda.installedTurn === turnKey(state) || state.turnFlags[`issuaq-advanced:${agenda.instanceId}`] ? 0 : 1),
  },
  // Hybrid Release
  '33105': { usableFrom: ['Archives'], synergy: { gives: { install: 1 }, wants: { discard: 1 }, when: ['onScore'] } },
  // Dr. Vientiane Keeling
  '33106': {
    synergy: { gives: { damage: 1 } },
    value: { keep: 2 },
    // A counter now and each turn, each a Runner hand slot for as long as the asset stays (twice a slot a turn: the
    // counters add up)
    corp: (state, code, { cost, risk }) => {
      const slot = counterWorthOf(state, code, 'power');
      return { keep: Math.max(0.3, slot + perTurn(state, 2 * slot, risk) - cost) };
    },
    counters: { power: state => handSlotTurn(state) }, // -1 maximum hand size, a slot a turn while the asset stays
  },
  // Reaper Function
  '33107': {
    damageAtOnce: 2,
    synergy: { gives: { damage: 1.5 } },
    // "When your turn begins, you may trash this asset to do 2 net damage" (5.6.1d)
    boardDamage: () => [{ damage: 2, clicks: 0 }],
    corpTurnDamage: turnStartDamage(2),
    value: { keep: 1.5 },
    // 2 net damage as a turn begins, the asset trashed
    corp: (state, _code, { cost, risk, clockReads }) => ({ keep: Math.max(0.3, (clockReads ? damageAfterClock(state, 2, 0.8, risk, true) : 0.8 * damageWorth(state, 2)) - cost) }),
  },
  // Hafrún
  '33108': { usableFrom: ['HQ'], synergy: { gives: { ice: 1, denial: 0.5 } }, rezEffect: true },
  // Vampyronassa
  '33109': { damageAtOnce: 2, takesFromRd: true, synergy: { gives: { ice: 1, damage: 1, econ: 0.5, draw: 0.5, denial: 0.5 } } },
  // Simulation Reset
  '33110': { usableFrom: ['HQ', 'Archives'], takesFromRd: true, synergy: { gives: { draw: 1 }, wants: { discard: 1 } } },
  // Nanisivik Grid
  '33111': {
    runTimed: true,
    synergy: { wants: { ice: 1, discard: 0.5 } },
    value: { keep: 1.5, upgrade: [1.5, 1.5] },
    // The approach's subroutine from a facedown ice in Archives, each walk reader's own view (WalkBoard.archivesSub)
    holdFacts: { approachArchivesSub: true },
    // A subroutine from a facedown ice in Archives on approaches here, while Archives holds facedown cards (their count
    // is public; which are ice is not read, RULE-HIDDEN-INFO)
    corp: (state, _code, { cost, risk }) => {
      const stock = state.corp.archives.faceDown.length > 0 ? 1 : 0.3;
      const value = Math.max(0.3, perTurn(state, pace().runs * 0.5 * 1.5 * stock, risk, 0, 4) - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Freedom of Information
  '33112': {
    synergy: { wants: { tags: 1 } },
    // -1 advancement requirement per Runner tag, up to its printed 4 (the requirement itself
    // is read through advancementRequirement); clock: false, so the tag clock does not price it as a punisher
    tagUse: { from: 'onScore', needs: 0, spends: () => 0, does: (_state, n) => ({ advance: Math.min(n, 4) }), clock: false },
  },
  // Post-Truth Dividend
  '33113': { takesFromRd: true, synergy: { gives: { draw: 0.5 }, when: ['onScore'] } },
  // Gaslight
  '33114': {
    takesFromRd: true,
    synergy: { gives: { draw: 0.5 }, wants: { operations: 1 } },
    value: { keep: 1.5, draws: 1 },
    chainUse: true, // "Trash this asset?" opens the search: judged after it (promptChain.ts followChain)
    // An operation found as a turn begins, the asset trashed
    corp: (_state, _code, { cost, card }) => ({ keep: Math.max(0.3, card + 0.5 - cost) }),
  },
  // Vera Ivanovna Shuyskaya
  '33115': {
    synergy: { gives: { denial: 1 }, when: ['onScore'] },
    value: { keep: 2 },
    // The Runner's best grip card trashed on each agenda scored or stolen (a chosen card: about two at the card rate)
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, pace().agendaEvents * 2 * cardRate(state, 'runner', 'now'), risk) - cost) }),
  },
  // Klevetnik
  '33116': { synergy: { gives: { ice: 1, denial: 0.5 } }, rezEffect: true },
  // Unsmiling Tsarevna
  '33117': { damageAtOnce: 2, takesFromRd: true, synergy: { gives: { ice: 1, tags: 1, damage: 1, draw: 0.5 } }, rezEffect: true },
  // Nonequivalent Exchange
  '33118': { printedGain: 5, synergy: { gives: { econ: 2 } } },
  // Shipment from Vladisibirsk
  '33119': {
    placesOn: 'advanceable',
    // Shipment from Vladisibirsk: a total of 4
    placesCounters: () => 4,
    synergy: { gives: { advance: 2 }, wants: { tags: 1 }, when: ['ifTagged'] },
    tagUse: SHIPMENT_USE,
  },
  // Regulatory Capture
  '33120': { synergy: {} },
  // Kimberlite Field
  '33121': { synergy: { gives: { denial: 1 }, when: ['onScore'] } },
  // Hostile Architecture
  '33122': {
    damageAtOnce: 2,
    // When the Runner trashes the Corp's cards: its turn, not the Corp's
    corpTurnDamage: 0,
    // The Runner's trash price (accessPrices.ts trashHit): 2 meat the first time each turn it trashes an installed Corp card
    runFacts: { trashToll: { of: 'anyInstalled', damage: { kind: 'meat', n: 2 }, firstEachTurn: true, rezzed: true } },
    synergy: { gives: { damage: 1.5 } },
    value: { keep: 2 },
    // 2 meat damage the first time each turn the Runner trashes a Corp card, itself included: a tax on trashing
    corp: (state, _code, { cost }) => ({ keep: Math.max(0.3, 0.6 * damageWorth(state, 2) + 1 - cost) }),
  },
  // Superdeep Borehole: "When you rez this asset, load 6 bad publicity counters onto it. When it is empty, you win the
  // game. When your turn begins, take 1 bad publicity from this asset." Priced as the game end (flatlineWorth, the
  // registry's owner) by the counters left: rezzed, from its own counters (`spent`, read by
  // the Runner's trash price through corpCardValue); unrezzed and at the rez, at the 6 it loads
  '33123': {
    synergy: {},
    value: { keep: 4 },
    corp: (state, _code, { cost }) => ({ keep: Math.max(0.3, boreholeWorth(state, BOREHOLE_LOAD) - cost) }),
    rezzed: (state, _card, rezCost) => boreholeWorth(state, BOREHOLE_LOAD) - rezCost,
    spent: (state, _viewer, card) => boreholeWorth(state, card.tokens[BOREHOLE_BP] ?? BOREHOLE_LOAD),
  },
  // Anvil
  '33124': {
    synergy: { gives: { ice: 1, econ: 0.5, denial: 1 } },
    // As the Runner encounters it, another installed card trashed for its printed subroutines unbreakable
    holdFacts: { encounterChoice: { unbreakable: true } },
  },
  // End of the Line
  '33125': {
    damageAtOnce: 4,
    synergy: { gives: { damage: 2 }, wants: { tags: 1 }, when: ['ifTagged'] },
    corpTurnDamage: state => (state.runner.tags >= END_OF_THE_LINE_USE.needs ? 4 : 0),
    tagUse: END_OF_THE_LINE_USE,
  },
  // Yakov Erikovich Avdakov
  '33126': {
    synergy: { gives: { econ: 1 } },
    value: { keep: 1.5, upgrade: [1.5, 1.5] },
    // 2 credits each time a card here is trashed (the Runner's trashes, the Corp's ice and asset trashes)
    corp: (state, _code, { cost, risk }) => {
      const value = Math.max(0.3, perTurn(state, pace().paidTrashes * 0.5 * 2, risk) + 2 - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // ZATO City Grid
  '33127': {
    synergy: { gives: { ice: 0.5, denial: 0.5 } },
    value: { keep: 1.5, upgrade: [2, 0] },
    // Each ice protecting its server gains "trash this ice to resolve 1 subroutine of your choice" at encounter
    holdFacts: { serverIceEncounter: { resolve: true } },
    // Remote only: each ice here may be trashed to resolve a chosen subroutine
    corp: (_state, _code, { cost }) => {
      const remote = Math.max(0.3, 4 - cost);
      return { keep: remote, upgrade: [remote, 0] };
    },
  },
  // Ampère: Cybernetics For Anyone (identity: a deck-building rule only)
  '33128': { synergy: {} },
};
