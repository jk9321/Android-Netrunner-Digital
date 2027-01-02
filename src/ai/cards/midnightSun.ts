import { CardInstance, GameState, cardDef } from '../../core';
import { hiddenFromRunner } from '../../core/engine/helpers';
import { isBioroid } from '../../core/engine/ice';
import { installedCorpCards } from '../../core/scripts/cardHelpers';
import { cardRate, perTurn, turnsLeft } from '../valueModel';
import { accessWorth, centralSuccess, hostedCreditsPay, pace, sabotageWorth } from '../effectValues';
import { installedRunnerCards } from '../../core/engine/damage';
import { damageAfterClock, damageEachTurn, damageWorth, handSlotGain, isOpenScoreHit } from '../damageClock';
import { keptCountersWorth } from '../placedCounters';
import { type RunOptions } from '../runs';
import { rootCardAccess, trashNet } from '../accessPrices';
import { tagCost } from '../subroutineCosts';
import { turnStartDamage } from './answers';
import { CardAI, TagUse } from './types';

/**
 * What the AI knows about each Midnight Sun card's worth, one entry per card (see ./types.ts; docs/new-card-set.md
 * RULE-SET-STEP-4). New-set cards get rough values in the shape of the older sets' entries (named guesses, owned by the
 * learned rounds, RULE-NUMBERS-SWITCHES); the card's facts (what it pays, gives, gains) are stated where a reader takes
 * them. Sabotage is rules 10.12, charge 10.10, the mark 10.11.
 */

/** Central servers' share of the Runner's runs (PACE; read at call time: PACE is not loaded yet when this file is). */
const centralShare = (): number => pace().hqShare + pace().rdShare + pace().archivesShare;
/** A charge (10.10.1): one more power counter on a card that holds one, about a counter's use (a rough guess, new-set rule). */
const CHARGE = 1;
/** Share of turns a card keyed to the mark (10.11) pays: the mark is a random central unless one is set (a rough guess). */
const MARK_TURNS = 0.4;
/**
 * Whether a rezzed Bladderwort's damage fires as the Corp's next turn begins: "gain 1 credit. Then, if you have 4 credits or
 * less, do 1 net damage" (5.6.1d). The Corp orders its turn-begin abilities (9.2.8d), so at worst for the Runner it resolves
 * first, on the Corp's credits and its own 1. Its board fact reads this, and its keep for a rezzed copy; a copy in HQ or the
 * pool fires at credits not known yet, so its keep takes the flat share.
 */
const bladderwortFires = (state: GameState): boolean => state.corp.credits + 1 <= 4;

/** Backroom Machinations' tag use: "As an additional cost to play this operation, remove 1 tag. Add this operation
 * to your score area as an agenda worth 1 agenda point." */
const BACKROOM_USE: TagUse = { from: 'hq', needs: 1, spends: () => 1, does: () => ({ corpPoints: 1 }) };
/** Trust Operation's tag use: "Play only if the Runner is tagged. Trash 1 installed resource. Install and rez 1 card
 * from Archives, ignoring all costs." */
const TRUST_OPERATION_USE: TagUse = { from: 'hq', needs: 1, spends: () => 0, does: () => ({ trashRig: 1, install: 1 }) };


/**
 * Pinhole Threading's access: the best root card in a server other than the one run (`serverId`; every server where the
 * caller names none, each read as if run itself), priced by rootCardAccess, and its worth (0 with none to access); ties
 * go to the first card. One owner for the run's price (successBonus) and the access pick (promptAnswer), so the card
 * the run is bought for is the card accessed.
 */
function bestRootElsewhere(state: GameState, serverId?: string): { value: number; card?: CardInstance; server?: string } {
  let best: { value: number; card?: CardInstance; server?: string } = { value: -Infinity };
  for (const [id, server] of Object.entries(state.corp.servers)) {
    if (id === serverId) continue;
    for (const card of server.root) {
      const value = rootCardAccess(state, id, card, serverId ?? id);
      if (value > best.value) best = { value, card, server: id };
    }
  }
  return best.card ? best : { value: 0 };
}
/**
 * The ice a run on `serverId` has passed once it succeeds: before the run, the ice on the server; in it, the engine's own count
 * (ice that left after it was passed stays in it) and the ice still ahead. A run that is moved, or an ice that leaves first, passes fewer.
 */
function icePassedAtSuccess(state: GameState, serverId: string): number {
  const ice = state.corp.servers[serverId]?.ice.length ?? 0;
  const run = state.activeRun;
  if (run?.server !== serverId) return ice;
  // At an ice, that one is still to pass; in the Movement Phase or an emptied position it is behind (rules 6.2.4, 6.9.4)
  const at = run.phase === 'initiation' ? ice : run.icePosition === null ? 0 : run.icePosition + (run.phase === 'movement' || run.positionEmpty ? 0 : 1);
  return run.icePassed + Math.min(ice, at);
}

/** The Twinning's counters a turn: 1 with an installed card to spend credits from ("the first time each turn you spend credits from an installed card"). */
const twinningPlaces = (state: GameState): number => +installedRunnerCards(state).some(c => hostedCreditsPay(state, c));

export const MIDNIGHT_SUN: Record<string, CardAI> = {
  // ---- Runner ----
  // Esâ Afontov: Eco-Insurrectionist (the first core damage each turn: a card and sabotage 2, its prompt the generic chain's)
  '33001': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { draw: 0.5, denial: 1 }, wants: { damage: 1 } } },
  // Chastushka: run HQ; if successful, sabotage 4 instead of breaching
  '33002': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { runs: 1, hq: 1, denial: 2 } },
    run: (state?: GameState): RunOptions => ({ noBreach: true, successBonus: state ? sabotageWorth(state, 4) : 2 }),
  },
  // Running Hot: 3 clicks for 1 credit, a click and a core damage (paid as it is played: the simulated play)
  '33003': { synergy: { gives: { runs: 1 } } },
  // Steelskin Scarring: draw 3; 2 more when trashed from the grip or stack
  '33004': { gainOnly: true, takesFromRd: true, synergy: { gives: { draw: 2 }, wants: { discard: 0.5 } } },
  // Ghosttongue: each event costs 1 less (its core damage is paid as it installs)
  '33005': {
    synergy: { gives: { econ: 1 }, wants: { damage: 0.5 } },
    value: { rig: 1.5 },
    // About one event a turn played for a credit less
    runner: state => perTurn(state, 0.5, 'runner'),
  },
  // Marrow: +1 MU, +3 maximum hand size, sabotage 1 on each Corp score (its core damage is paid as it installs)
  '33006': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { denial: 0.5, draw: 0.5 } },
    value: { rig: 2.5 },
    runner: state => handSlotGain(state, 3) + perTurn(state, 0.5 * pace().agendaEvents * sabotageWorth(state, 1), 'runner'),
  },
  // Begemot (icebreaker): +1 strength for each core damage taken (the engine's strength)
  '33007': { synergy: { gives: { breakers: 1 }, wants: { damage: 0.5 } } },
  // Avgustina Ivanovskaya: sabotage 1 the first time each turn the Runner installs a virus program
  '33008': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { denial: 1 }, wants: { virus: 1 } },
    value: { rig: 1 },
    runner: state => perTurn(state, 0.2 * sabotageWorth(state, 1), 'runner'),
  },
  // Light the Fire!: [click], trash, 1 core damage: run a remote, its root's abilities lost; on success its root is trashed
  '33009': {
    synergy: { gives: { runs: 1, trash: 2 }, wants: { damage: 0.5 } },
    value: { rig: 1 },
    // Its worth is its run: a root card or so trashed after the breach. Its cost (the click, the card, the core damage)
    // is paid before the run begins, so it is on the paid board the run is asked on (runnerAI.ts paidBoard), on every outcome
    runner: () => 0,
    run: (state?: GameState): RunOptions => ({ successBonus: state ? 1.5 * cardRate(state, 'corp', 'now') : 0 }),
  },
  // The Twinning: a power counter the first time each turn it spends credits from an installed card; each counter an extra
  // access on an HQ or R&D breach
  '33010': {
    takesFromRd: true,
    // Up to 2 spent on each HQ or R&D breach, read as at most one such breach a turn
    breachAccess: {
      servers: ['hq', 'rd'],
      counter: 'power',
      most: 2,
      stock: { placed: twinningPlaces, breaches: state => Math.min(1, pace().runs * centralSuccess(state)) },
    },
    synergy: { gives: { rd: 1, hq: 0.5 }, wants: { econ: 0.5 } },
    value: { rig: 1.5 },
    // .4 accesses a turn with such a card out, as made in play; without one it gets no counter
    runner: state => perTurn(state, 0.4 * twinningPlaces(state) * accessWorth(state, 'any'), 'runner'),
    counters: { power: state => accessWorth(state, 'any') }, // One spent: an HQ or R&D access (a held one: counterSteps' stock step)
  },
  // Nyusha "Sable" Sintashta: Symphonic Prodigy (a click the first successful run on the mark each turn)
  '33011': { synergy: { gives: { runs: 1, hq: 0.5, rd: 0.5 }, when: ['successfulRun'] } },
  // Carpe Diem: 4 credits and a run on the mark
  '33012': { mulliganKeep: true, synergy: { gives: { econ: 1.5, runs: 0.5 } } },
  // Pinhole Threading: run any server; on success, 1 card in another server's root accessed instead of a breach (an
  // agenda there can't be stolen or trashed): the Runner picks the best such card (accessPrices.ts rootCardAccess)
  '33013': {
    synergy: { gives: { runs: 1, trash: 0.5 } },
    run: (state?: GameState, serverId?: string): RunOptions => {
      if (!state) return { noBreach: true, successBonus: 1 };
      const { value, card, server } = bestRootElsewhere(state, serverId);
      const trashed = card && value > 0 && isOpenScoreHit(state, card) ? trashNet(state, card, serverId ?? server!, undefined, state.runner.grip.length).lost : undefined;
      // A card the Runner knows is worth its trash here; one it doesn't know has no trash cost to ask the line's end for
      const known = card && value > 0 && !hiddenFromRunner(card) ? { successTrash: card } : {};
      return { noBreach: true, successBonus: value, ...known, ...(trashed !== undefined ? { successOffClock: { id: card!.instanceId, worth: trashed } } : {}) };
    },
    // The access pick: the card the run was priced on (bestRootElsewhere, read on the run's server; the ice is behind the
    // Runner by then, accessPrices.ts accessCredits)
    promptAnswer: ({ state, side, prompt }) => {
      if (side !== 'runner' || prompt.kind !== 'effect_cards' || prompt.source.step !== 'access' || !state.activeRun) return undefined;
      const card = bestRootElsewhere(state, state.activeRun.server).card;
      return card && prompt.candidateIds.includes(card.instanceId) ? { kind: 'effect_cards', cardInstanceIds: [card.instanceId] } : undefined;
    },
  },
  // PAN-Weave: the first successful HQ run each turn takes a credit from the Corp (its meat damage is paid as it installs)
  '33014': {
    mulliganKeep: true,
    synergy: { gives: { econ: 0.5, denial: 0.5 }, wants: { hq: 1 }, when: ['successfulRun'] },
    value: { rig: 1.5 },
    runner: state => perTurn(state, pace().hqShare * 2 * 2, 'runner'),
  },
  // Virtuoso: +1 MU; a successful run on the mark adds an HQ access (or an HQ breach when it ends)
  '33015': {
    synergy: { gives: { hq: 1 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 2 },
    runner: state => perTurn(state, MARK_TURNS * accessWorth(state, 'hq'), 'runner'),
  },
  // Cat's Cradle (icebreaker): code gates cost the Corp 1 more to rez (the engine's rez cost)
  '33016': { synergy: { gives: { breakers: 1, denial: 0.5 } } },
  // Cezve: 2 recurring credits, spent only during runs on central servers (the engine's paysDuringCentralRunsOnly, read by
  // the run budget and the walk's run credits)
  '33017': {
    synergy: { gives: { econ: 1, runs: 0.5 }, wants: { hq: 0.5, rd: 0.5 } },
    value: { rig: 2 },
    runner: state => perTurn(state, 2 * Math.min(1, pace().runs * centralShare()), 'runner'),
    counters: { credit: () => 0.9 }, // Run credits
  },
  // Revolver (icebreaker): a hosted power counter (6 at install) breaks 1 sentry subroutine; 2 credits: +3 strength
  '33018': {
    installLoads: { n: 6, counter: 'power' },
    synergy: { gives: { breakers: 1 } },
    // "Interface -> [trash] or hosted power counter: Break 1 sentry subroutine." (the trash is not planned: its counters only)
    runFacts: { breaker: { breakByCounter: { kind: 'power' } } },
    counters: { power: () => 1 }, // A sentry subroutine broken
  },
  // Backstitching: on a run on the mark, trash it to bypass an encountered ice
  '33019': {
    synergy: { gives: { runs: 1 } },
    runFacts: { bypass: [{ fits: { onMark: true }, cost: { trashed: true } }] },
    value: { rig: 1.5 },
    // One ice bypassed on a run on the mark, once: the outermost rezzed ice of a central at its printed rez cost (public; a
    // named stand-in for what passing it costs, finite where the Runner has no breaker), over the three centrals (the
    // mark is a random central unless identified)
    runner: state => {
      const central = (['hq', 'rd', 'archives'] as const).map(z => state.corp.servers[z]?.ice.filter(i => i.isRezzed).at(-1));
      return central.reduce((n, ice) => n + (ice ? (cardDef(ice).cost ?? 0) : 0), 0) / central.length;
    },
  },
  // No Free Lunch: trash for 3 credits, or to remove a tag
  '33020': {
    mulliganKeep: true,
    synergy: { gives: { econ: 1 } },
    value: { rig: 2.5 },
    runner: state => (state.runner.tags > 0 ? Math.max(3, tagCost(state)) : 3),
  },
  // Captain Padma Isbister: Intrepid Explorer (a charge as the first R&D run each turn begins)
  '33021': { takesFromRd: true, synergy: { gives: { rd: 0.5 }, wants: { rd: 1 } } },
  // Deep Dive: after successful HQ, R&D and Archives runs this turn, access 1 of the top 8 of R&D (a click for another)
  '33022': {
    takesFromRd: true,
    synergy: { gives: { rd: 2 }, wants: { hq: 1, rd: 1, archives: 1 }, when: ['successfulRun'] },
    runFacts: { playsAfterSuccessfulRuns: ['hq', 'rd', 'archives'] },
  },
  // Into the Depths: run any server; on success, one reward for each ice passed, up to 3 (4 credits, a program, a charge), at
  // one average price each though the first taken is the best
  '33023': {
    mulliganKeep: true,
    synergy: { gives: { runs: 1, econ: 1, install: 0.5 } },
    run: (state?: GameState, serverId?: string): RunOptions => ({
      successBonus: (state ? 0.5 * (4 + cardRate(state, 'runner', 'now')) : 2) * (state && serverId ? Math.min(3, icePassedAtSuccess(state, serverId)) : 1),
    }),
  },
  // Rigging Up: install a program or hardware 3 credits cheaper, and charge it
  '33024': { synergy: { gives: { install: 2, econ: 1 } } },
  // Endurance (Standard-banned): +2 MU; 3 counters at install and one on the first successful run each turn; 2 counters
  // break up to 2 subroutines (not a walk break source yet: the hand-off's follow-up)
  '33025': {
    installLoads: { n: 3, counter: 'power' },
    synergy: { gives: { breakers: 0.5 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 2 },
    // Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: () => 1 }, // Half of a 2-subroutine break
  },
  // Hyperbaric (icebreaker): +1 strength a hosted power counter; 2 credits place one
  '33026': {
    installLoads: { n: 1, counter: 'power' },
    synergy: { gives: { breakers: 1 } },
    // "2[credit]: Place 1 power counter on this program." (its strength: a boost that stays)
    runFacts: { breaker: { boostByOwnAbility: { credits: 2, strength: 1 } } },
    counters: { power: () => 2 }, // A strength bought for 2
  },
  // Propeller (icebreaker): a hosted power counter (4 at install) is +2 strength
  '33027': {
    installLoads: { n: 4, counter: 'power' },
    synergy: { gives: { breakers: 1 } },
    runFacts: { breaker: { boostPerCounter: { kind: 'power', strength: 2 } } },
    counters: { power: () => 1 }, // A boost's credits
  },
  // Daeg, First Net-Cat: a charge on each agenda scored or stolen
  '33028': {
    synergy: { gives: { breakers: 0.5 }, when: ['onScore'] },
    value: { rig: 1 },
    runner: state => perTurn(state, pace().agendaEvents * CHARGE, 'runner'),
  },
  // Environmental Testing: a counter on each program or hardware installed; 9 credits at 4
  '33029': {
    mulliganKeep: true,
    synergy: { gives: { econ: 2 }, wants: { install: 1 } },
    value: { rig: 2 },
    // The counters still to come, at the same quarter of the 9 credits, while the game lasts that many turns (turnsLeft).
    // No read of the grip or stack: this formula is also read in the Corp's frames, where those cards are hidden. The
    // counters already placed are priced by countersWorth, so the two add up to 9 at most
    runner: (state, _code, card) => {
      const need = Math.max(0, 4 - (card?.tokens?.power ?? 0));
      return turnsLeft(state) >= need ? (need * 9) / 4 : 0;
    },
    counters: { power: () => 9 / 4 }, // A quarter of the 9 credits
  },
  // Stoneship Chart Room: trash to draw 2, or to charge
  '33030': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 } },
    value: { rig: 1.5, draws: 2 },
    runner: state => 2 * cardRate(state, 'runner', 'later'),
  },

  // ---- Corp ----
  // Élivágar Bifurcation: may derez 1 installed card as it is scored
  '33031': { synergy: { gives: { denial: 0.5 }, when: ['onScore'] } },
  // Midnight-3 Arcology: draw 3 as it is scored, no discard this turn
  '33032': { takesFromRd: true, synergy: { gives: { draw: 1.5 }, when: ['onScore'] } },
  // Refuge Campaign
  '33033': {
    turnIncome: { credits: 2 }, // When your turn begins, gain 2 credits
    synergy: { gives: { econ: 1.5 } },
    value: { keep: 3, econ: 3 },
    corp: (state, _code, { cost, risk }) => {
      const keep = perTurn(state, 2, risk) - cost;
      return { keep, econ: keep };
    },
  },
  // Trieste Model Bioroids: Runner card abilities cannot break the chosen rezzed bioroid ice (the engine's breakBlocker)
  '33034': {
    synergy: { gives: { denial: 1 }, wants: { bioroid: 1 } },
    value: { keep: 1.5 },
    corp: (state, _code, { cost }) => {
      const bioroid = Object.values(state.corp.servers).some(s => s.ice.some(i => i.isRezzed && isBioroid(i)));
      return { keep: Math.max(0.3, (bioroid ? 3 : 0.5) - cost) };
    },
  },
  // Echo: an "End the run." for each hosted power counter (IceScript.ownGains), a counter on each harmonic rez
  '33035': { synergy: { gives: { ice: 1 } } },
  // Hákarl 1.0
  '33036': { damageAtOnce: 1, synergy: { gives: { ice: 1, damage: 1 } }, rezEffect: true },
  // Wave
  '33037': { takesFromRd: true, synergy: { gives: { ice: 1, econ: 0.5 } }, rezEffect: true },
  // Big Deal: 4 advancement counters on one card, which may be scored
  // Big Deal: 4 on 1 card
  '33038': { placesOn: 'any', synergy: { gives: { advance: 3 } }, placesCounters: () => 4 },
  // Blood in the Water: its advancement requirement is the Runner's grip (the engine's advancementRequirement)
  '33039': { synergy: { wants: { damage: 1 } } },
  // Regenesis: a facedown agenda in Archives scored as it is scored, if no Corp card went to Archives this turn
  '33040': { synergy: { wants: { discard: 1 }, when: ['onScore'] }, scoresArchivedAgenda: true },
  // Bladderwort: 1 credit as a turn begins, then 1 net damage at 4 credits or less
  '33041': {
    damageAtOnce: 1,
    turnIncome: { credits: 1 }, // When your turn begins, gain 1 credit
    // "Then, if you have 4 credits or less, do 1 net damage" (5.6.1d)
    boardDamage: state => (bladderwortFires(state) ? [{ damage: 1, clicks: 0 }] : []),
    corpTurnDamage: turnStartDamage(1),
    // Hostile, but nothing happens on access: not a trap (serverOdds.ts isTrap)
    runFacts: { hostileNotTrap: true },
    synergy: { gives: { econ: 0.5, damage: 1 } },
    value: { keep: 2 },
    // The damage at 1 a turn while a rezzed copy fires next turn, else at the flat share 0.3
    corp: (state, _code, { cost, rezzed, risk, clockReads }) => ({ keep: Math.max(0.3, perTurn(state, 1, risk) + (clockReads ? damageAfterClock : damageEachTurn)(state, 1, rezzed && bladderwortFires(state) ? 1 : 0.3, risk) - cost) }),
  },
  // Moon Pool: removed from the game to trash 2 from HQ, shuffle 2 from Archives into R&D, an advancement counter per agenda
  '33042': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    placesOn: 'any',
    // Moon Pool: 1 for each agenda of up to 2 revealed
    placesCounters: () => 2,
    agendaCounters: { trash: 2, steps: { trash: 'hq', reveal: 'reveal', place: 'place' } },
    synergy: { gives: { advance: 0.5, discard: 1 } },
    value: { keep: 1 },
    // Its other effects at the card rate's stand-in; the counters it places at their best place (keptCountersWorth)
    corp: (state, code, { cost }) => ({ keep: Math.max(0.3, cardRate(state, 'corp', 'now') + keptCountersWorth(state, code) - cost) }),
  },
  // Anemone
  '33043': {
    damageAtOnce: 2,
    usableFrom: ['HQ'],
    synergy: { gives: { ice: 1, damage: 1.5 } },
    rezEffect: true,
    // "When you rez this ice during a run against this server, you may trash 1 card from HQ to do 2 net damage."
    holdFacts: { rezDuringRun: { netDamage: 2 } },
  },
  // Bathynomus (+3 strength protecting Archives: the engine's strength)
  '33044': { damageAtOnce: 3, synergy: { gives: { ice: 1, damage: 1.5 } } },
  // Ivik (1 less to rez for each rezzed code gate: the engine's rez cost)
  '33045': { damageAtOnce: 2, synergy: { gives: { ice: 1, damage: 1 } } },
  // Mitosis: 2 cards installed in new remotes, 2 advancement counters each (not scored or rezzed this turn)
  '33046': { usableFrom: ['HQ'], placesOn: 'any', synergy: { gives: { advance: 2, install: 1 } } },
  // Mavirus
  '33047': {
    accessHit: { damage: 1, damageIf: 'rezzed' },
    runTimed: true,
    damageAtOnce: 1,
    takesFromRd: true,
    // On access only: no damage on the Corp's turn
    corpTurnDamage: 0,
    synergy: { gives: { damage: 0.5, denial: 1 } },
    value: { keep: 1, upgrade: [1, 1] },
    // A purge on access or as it is trashed (the Runner's virus counters), 1 net damage on access while rezzed
    corp: (state, _code, { cost }) => {
      const virus = [...state.runner.rig.programs, ...state.runner.rig.resources, ...state.runner.rig.hardware].some(c => /\bvirus\b/i.test(cardDef(c).keywords ?? ''));
      const value = Math.max(0.3, (virus ? 2 : 0.3) + 0.5 * damageWorth(state, 1) - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Pravdivost Consulting: Political Solutions (an advancement counter on the Runner's first successful run each turn)
  '33048': { placesOn: 'advanceable', synergy: { gives: { advance: 1 }, when: ['successfulRun'] }, placesAdvancement: { when: 'firstSuccessfulRun' } },
  // Artificial Cryptocrash: the Runner loses 7 as it is scored
  '33049': { synergy: { gives: { denial: 2 }, when: ['onScore'] } },
  // Chekist Scion: a tag, and one more for each advancement counter, when accessed installed (effectValues accessHit)
  '33050': {
    accessHit: { where: 'installed', tags: 1, perCounter: 'tags' },
    runTimed: true,
    synergy: { gives: { tags: 1.5 } },
    value: { keep: 1.5 },
    corp: (state, _code, { cost }) => ({ keep: Math.max(0.3, 1.5 * Math.min(3, tagCost(state)) - cost) }),
  },
  // Drago Ivanov (Standard-banned): 2 hosted advancement counters give the Runner a tag on the Corp's turn
  '33051': {
    synergy: { gives: { tags: 1 }, wants: { advance: 1 } },
    value: { keep: 1 },
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, 0.3 * Math.min(3, tagCost(state)), risk) - cost) }),
  },
  // Ubiquitous Vig: a credit for each hosted advancement counter as a turn begins
  '33052': {
    synergy: { gives: { econ: 1 }, wants: { advance: 1 } },
    turnIncome: { credits: (_state, card) => card.advancementCounters },
    value: { keep: 2 },
    // About a counter and a half hosted over its life, a credit each a turn
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, 1.5, risk) - cost) }),
    placedCounter: state => perTurn(state, 1, 'corp'), // A credit each turn
  },
  // Mestnichestvo
  '33053': {
    synergy: { gives: { ice: 1, denial: 1.5 }, wants: { advance: 0.5 } },
    // "When the Runner encounters this ice, you may remove 1 hosted advancement counter. If you do, the Runner loses 3."
    holdFacts: { encounter: { loses: 3, whileAdvanced: true } },
  },
  // Vasilisa
  '33054': {
    placesOn: 'advanceable',
    synergy: { gives: { ice: 1, tags: 1, advance: 0.5 } },
    chainUse: true, // "Pay 1?" opens the card to advance: judged after it (promptChain.ts followChain)
    placesAdvancement: { when: 'encounter', credits: 1 }, // "you may pay 1. If you do, place 1 advancement counter"
  },
  // Backroom Machinations: a tag removed for 1 agenda point (its card plan, cardPlans.ts)
  '33055': {
    synergy: { gives: { operations: 0.5 }, wants: { tags: 1 }, when: ['ifTagged'] },
    tagUse: BACKROOM_USE,
    asAgenda: { points: 1 },
  },
  // Vladisibirsk City Grid: 2 hosted advancement counters moved onto another card in its root once a turn
  '33056': {
    placesOn: 'advanceable',
    noEffectInCentral: true,
    // Vladisibirsk City Grid: 2 on another card in its root
    placesCounters: () => 2,
    synergy: { gives: { advance: 1.5 } },
    value: { keep: 1.5, upgrade: [2.5, 0] },
    // The counters it moves, at their best place (keptCountersWorth)
    corp: (state, code, { cost }) => {
      const remote = Math.max(0.3, keptCountersWorth(state, code) - cost);
      return { keep: remote, upgrade: [remote, 0] };
    },
  },
  // Ob Superheavy Logistics: Extract. Export. Excel. (a card found and installed when a rezzed card is trashed)
  '33057': { takesFromRd: true, synergy: { gives: { install: 1 } } },
  // Azef Protocol: another installed card trashed to score it; 2 meat damage as it is scored
  '33058': { damageAtOnce: 2, synergy: { gives: { damage: 1.5 }, when: ['onScore'] } },
  // Svyatogor Excavator: another installed card trashed for 3 credits as a turn begins
  '33059': {
    synergy: { gives: { econ: 1 } },
    turnIncome: { credits: state => (installedCorpCards(state).length > 1 ? 3 : 0), may: true }, // trashes one of its others
    value: { keep: 1.5 },
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, 0.3 * 3, risk) - cost) }),
  },
  // Envelopment: 4 counters at rez, one off each turn, an "End the run." before its others for each (IceScript.ownGains)
  '33060': { synergy: { gives: { ice: 1 } }, rezEffect: true },
  // Maskirovka
  '33061': { synergy: { gives: { ice: 1, econ: 0.5 } } },
  // Stavka
  '33062': { synergy: { gives: { ice: 1, denial: 1 } }, rezEffect: true },
  // Extract (Standard-banned): 6 credits, 3 more for an installed card trashed
  '33063': { printedGain: 6, synergy: { gives: { econ: 2 } } },
  // Mutually Assured Destruction: rezzed cards trashed, a tag each
  '33064': { synergy: { gives: { tags: 2 } } },
  // Trust Operation
  '33065': {
    usableFrom: ['Archives'],
    synergy: { gives: { install: 1 }, wants: { tags: 1, discard: 0.5 }, when: ['ifTagged'] },
    tagUse: TRUST_OPERATION_USE,
  },
};
