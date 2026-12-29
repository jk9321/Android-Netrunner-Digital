import { cardDef, getCardScript } from '../../core';
import { stealthCredits, turnFlag } from '../../core/engine/cardEffects';
import { cardRate, lock, perTurn } from '../valueModel';
import { abilityUsedKey } from '../../core/engine/actions/ability';
import { accessWorth, centralSuccess, counterWorthOf, deckCount, deckShare, pace, priceIce, pricingIce, runShare, runSuccess } from '../effectValues';
import { damageEachTurn, damageWorth, slotsWonBack } from '../damageClock';
import { keptCountersWorth } from '../placedCounters';
import type { RunOptions } from '../runs';
import { extraAccessWorth } from '../breachWorth';
import { tagCost } from '../subroutineCosts';
import { resolvedSubDamage } from '../tagUse';
import { cardTag, onBoard } from '../evaluate';
import { badPublicityWorth } from '../prompts';
import type { GameState } from '../../core';
import { CardAI, TagUse } from './types';
import { P } from '../pricing';
import { K } from '../params';

/** Virtual Intelligence, P.I.: "Once per turn → [click], 1[credit]: Draw 1 card and remove 1 tag." */
const VIC = '36009';
const HACKERSPACE = '36006';
/** The hand slots an installed Hackerspace gives now (the engine's own count: 2 with a companion and a connection hosted). */
const hackerspaceSlots = (state: GameState): number => {
  const slots = getCardScript(HACKERSPACE)?.modifiers?.handSize;
  const self = state.runner.rig.resources.find(c => c.cardCode === HACKERSPACE);
  return self && typeof slots === 'function' ? slots(state, self) : 0;
};
/** Read-Write Share's limit of hosted cards. */
const READ_WRITE_HOSTS = 4;

/**
 * What the AI knows about each Vantage Point card's worth, one entry per card
 * (see ./types.ts). Adding a set: a file like this one, joined in ./index.ts.
 */

/** Unleash's tag use: the free rez, and the subroutine it may resolve at the tags left once its cost removed one. */
const UNLEASH_USE: TagUse = { from: 'hq', needs: 1, spends: () => 1, does: (state, n) => ({ freeRez: 1, damage: resolvedSubDamage(state, Math.max(0, n - 1)) }) };

export const VANTAGE_POINT: Record<string, CardAI> = {
  // Chain Reaction
  // Chain Reaction: needs a successful Archives run. "Play only if you made a successful run on HQ, R&D, and Archives this turn."
  '36001': {
    takesFromRd: true,
    synergy: { gives: { trash: 2 }, wants: { runs: 2, hq: 1, rd: 1, archives: 1 }, when: ['successfulRun'] },
    runFacts: { playsAfterSuccessfulRuns: ['hq', 'rd', 'archives'] },
  },
  // Take a Dive
  '36002': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, hq: 0.5, rd: 0.5 } },
    // A bad publicity on success, if a subroutine resolved (about half the time)
    run: (state?: GameState): RunOptions => {
      return { successBonus: 0.5 * (state ? badPublicityWorth(state) : 2) };
    },
  },
  // The Tungsten Tailor
  '36003': {
    onIce: true,
    mulliganKeep: true,
    synergy: { gives: { econ: 0.5 }, wants: { breakers: 1 } },
    value: { rig: 2 },
    // -1 strength on every ice, about half a credit of boosting saved a run
    runner: state => perTurn(state, pace().runs * 0.5, 'runner'),
  },
  // Corsair
  // "1 credit: The barrier you are encountering gets -3 strength ... Spend credits only from stealth cards to use this ability."
  '36004': { synergy: { gives: { breakers: 1 } }, runFacts: { breaker: { lowerPerStealthCredit: { strength: 3 } } } },
  // Lampades
  '36005': {
    installLoads: { n: 3, counter: 'power' },
    synergy: { gives: { trash: 1.5 }, wants: { runs: 1 } },
    value: { rig: 1.5 }, // Three paid trashes, with stealth credits
    // 3 counters, each a paid trash of an accessed card (stealth credits only). Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: state => (stealthCredits(state) > 0 ? 2 : 0.5) }, // A paid trash of an accessed card, with stealth credits only
  },
  // Hackerspace
  '36006': {
    synergy: { gives: { install: 1 } },
    value: { rig: 1.5 },
    // Companions and connections a credit cheaper, +2 hand size with one of each hosted (the slots that win back core damage
    // only while both are: the engine's own test)
    runner: state => {
      const hosts = deckCount(state, 'runner', c => cardDef(c).type_code === 'resource' && !!cardDef(c).uniqueness && /companion|connection/i.test(cardDef(c).keywords ?? ''));
      return Math.min(3, hosts) * 0.8 + (hosts >= 2 ? 0.6 * cardRate(state, 'runner', 'now') : 0) + slotsWonBack(state, hackerspaceSlots(state));
    },
  },
  // Nurse Hạnh
  '36007': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { archives: 1.5 } },
    value: { rig: 1 },
    // 2 cards when an Archives breach turns 2 or more cards faceup
    runner: state => {
      const facedown = state.corp.archives.faceDown.length >= 2 ? 1 : 0.4;
      return perTurn(state, pace().runs * pace().archivesShare * runSuccess(state, 'archives') * facedown * 2 * cardRate(state, 'runner', 'later'), 'runner');
    },
  },
  // Stick and Poke
  '36008': {
    damageAtOnce: 1,
    takesFromRd: true,
    synergy: { gives: { draw: 1 } },
    value: { rig: 0.5 },
    // A card drawn for a net damage on the first encounter each turn: a filter at best
    runner: state => perTurn(state, 0.1, 'runner'),
  },
  // Vic
  '36009': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { tags: 0.5 } },
    // Tags on Vic (Jeff's rule): her ability clears a tag for a click and a credit less the card it
    // draws (P(K.drawnCard): the loop guard). The first tag costs that while she can use it this turn (the
    // Runner's turn, ability unused, a click and a credit left), else it sits through a Corp turn first; the second waits
    // a turn for her (two if the first waits too) or is cleared the usual way; the rest cost as usual.
    tagClear: (state, tags, turnLoss) => {
      const clear = P(K.click) + 2;
      const vic = Math.max(0.5, P(K.click) + 1 - P(K.drawnCard));
      const runner = state.runner;
      const ability = abilityUsedKey(runner.identity.instanceId, 0);
      const now = state.activePlayer === 'runner' && turnFlag(state, ability) === 0 && runner.clicks >= 1 && runner.credits >= 1;
      const later = Math.min(clear, vic + turnLoss);
      const second = now ? later : Math.min(clear, vic + 2 * turnLoss);
      return (now ? vic : later) + (tags >= 2 ? second : 0) + Math.max(0, tags - 2) * clear;
    },
  },
  // Kompromat
  '36010': {
    synergy: { gives: { runs: 1 } },
    // A bad publicity (or a derezzed ice) on success
    run: (state?: GameState): RunOptions => {
      return { successBonus: state ? badPublicityWorth(state) : 2 };
    },
  },
  // Sell Out
  '36011': { printedGain: 4, takesFromRd: true, mulliganKeep: true, synergy: { gives: { econ: 1.5, draw: 1 } } },
  // Tailgate
  '36012': {
    synergy: { gives: { runs: 1, hq: 2 } },
    // 2 more HQ accesses
    run: (): RunOptions => {
      return { extraAccesses: 2 };
    },
  },
  // Borrowed Goods
  '36013': {
    synergy: { wants: { tags: 0.5 } },
    value: { rig: 1 }, // +1 MU for a tag
    // The tag it costs when untagged (its +1 MU is runnerEffect's): on the board that tag is already taken (0); in the hand or deck, the flat rate
    runner: (state, code, card) => -(state.runner.tags > 0 || onBoard(state, code, card) ? 0 : cardTag(state, code, false, card)),
  },
  // Rotary
  '36014': {
    takesFromRd: true,
    // The board score doesn't see the extra access the tag buys, so weigh it here: take the tag when one more access is
    // worth more than what the tag costs (cheap for Vic). The access priced as the
    // access price prices it (extraAccessWorth, traps in), on the board after the tag (Esca's "if tagged"); a run is under
    // way, so tagCost takes no click off
    promptAnswer: ({ state, side, prompt, memory }) => {
      if (side !== 'runner' || prompt.kind !== 'effect_choice' || prompt.source.step !== 'breach') return undefined;
      const server = state.activeRun?.server ?? 'hq';
      const tagged = { ...state, runner: { ...state.runner, tags: state.runner.tags + 1 } };
      return { kind: 'effect_choice', optionId: extraAccessWorth(tagged, server, memory) > tagCost(state) ? 'tag' : 'no' };
    },
    synergy: { gives: { hq: 1, rd: 1 }, wants: { runs: 1 }, when: ['ifTagged'] },
    value: { rig: 2.5 },
    // +1 MU; a tag for one more access on HQ and R&D breaches, now and then (most breaches for Vic, who clears a tag a turn cheaply)
    runner: state => {
      const takes = state.runner.identity.cardCode === VIC ? 0.8 : 0.3;
      return perTurn(state, pace().runs * centralSuccess(state) * takes * accessWorth(state, 'any'), 'runner');
    },
  },
  // Baker
  '36015': {
    takesFromRd: true,
    synergy: { gives: { runs: 1.5, hq: 1, rd: 1, archives: 0.5 } },
    value: { rig: 2 },
    // Once a turn, an HQ or R&D breach past Archives' ice instead of theirs, for a stealth credit
    runner: state => {
      const stealth = deckCount(state, 'runner', c => /stealth/i.test(cardDef(c).keywords ?? '')) > 0;
      // Pricing the ice can price the rig (a subroutine that trashes a card), which comes back here: count each rezzed ice as 2 then
      const ice = (id: string) => (state.corp.servers[id]?.ice ?? []).reduce((n, c) => n + (!c.isRezzed ? 1 : pricingIce() ? 2 : Math.min(4, priceIce(state, c))), 0);
      const saved = Math.max(0, Math.min(4, Math.max(ice('hq'), ice('rd'))) - ice('archives'));
      return perTurn(state, (stealth ? 0.5 : 0.1) * (saved + accessWorth(state, 'any')), 'runner');
    },
    // Its ability's run: at the Archives approach, HQ or R&D instead for 1 stealth credit, the Runner's choice
    // (the walk's redirect node). A basic Archives run is not Baker's and is not redirected (the engine's bakerRedirect flag)
    runFacts: { redirect: { at: 'archives', to: ['hq', 'rd'], forced: false, stealth: 1 } },
  },
  // Underdome Irregulars
  '36016': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 } },
    value: { rig: 1.5, draws: 1 },
    // 2 cards each turn the Corp rezzes ice, trashed the first turn it doesn't
    runner: state => {
      const p = pace().rezzes;
      return (2 * cardRate(state, 'runner', 'later') * p) / (1 - p);
    },
  },
  // Hiram
  '36017': { takesFromRd: true, synergy: { gives: { rd: 0.5 }, wants: { install: 1 } } },
  // Aircheck
  '36018': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, hq: 0.5, rd: 0.5, econ: 0.5 } },
    // 4 credits of its own, the pool locked
    run: (): RunOptions => {
      return { bonusCredits: 4, poolLocked: true };
    },
  },
  // Beta Build
  '36019': { synergy: { gives: { runs: 1, install: 1.5 } } },
  // Methuselah
  '36020': {
    synergy: { gives: { econ: 1.5 }, wants: { runs: 1 } },
    value: { rig: 2.5 },
    // +1 MU; a dead hardware in the grip (a copy of one installed, or one it can't afford) turns into 2 run credits now and then
    runner: (state, code) => {
      const hardware = [...state.runner.grip, ...state.runner.stack].filter(c => cardDef(c).type_code === 'hardware');
      const titles = new Set(hardware.map(c => cardDef(c).title));
      const spare = (hardware.length - titles.size) / Math.max(1, state.runner.grip.length + state.runner.stack.length);
      return perTurn(state, Math.min(1, 3 * spare) * 2 * counterWorthOf(state, code, 'credit'), 'runner');
    },
    counters: { credit: () => 0.9 }, // Run credits only (Baker's fuel: cardPlans.ts)
  },
  // Touchstone
  '36021': {
    synergy: { gives: { econ: 1 }, wants: { runs: 0.5 } },
    value: { rig: 1.5 },
    // A run credit the first time each turn it plays an event
    runner: (state, code) => perTurn(state, Math.min(1, 3 * deckShare(state, 'runner', null, 'event')) * counterWorthOf(state, code, 'credit'), 'runner'),
    counters: { credit: () => 0.9 }, // Run credits only (Baker's fuel: cardPlans.ts)
  },
  // Read-Write Share
  '36022': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 } },
    value: { rig: 1, draws: 1 },
    // A card parked for a fresh draw each turn, one a host left of its limit (hosted: addRigCard)
    runner: (state, _code, card) => perTurn(state, 0.3 * cardRate(state, 'runner', 'later'), 'runner', 0, READ_WRITE_HOSTS - (card?.hostedCards?.length ?? 0)),
    // "Limit 4 hosted cards"; its ability trashes it to shuffle the hosted cards into the stack
    shuffleWhenFull: { hosts: READ_WRITE_HOSTS },
  },
  // Sipa
  '36023': {
    synergy: { wants: { runs: 1, breakers: 1 } },
    value: { rig: 1 },
    // A swap of fully broken outer ice, now and then
    runner: state => perTurn(state, 0.2, 'runner'),
  },
  // Stowaway
  '36024': {
    mulliganKeep: true,
    synergy: { gives: { econ: 1 }, wants: { runs: 1.5 }, when: ['successfulRun'] },
    value: { rig: 1.5 },
    // 2 credits on each successful run on its host's server
    runner: (state, _code, card) => {
      const server = card?.hostedOnId ? Object.values(state.corp.servers).find(s => s.ice.some(i => i.instanceId === card.hostedOnId)) : undefined;
      const share = !server ? 0.25 : runShare(state, server.id);
      return perTurn(state, pace().runs * share * runSuccess(state, server?.id ?? 'hq') * 2, 'runner', 0, Infinity, 1, lock());
    },
  },
  // Word on the Street
  '36025': {
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { econ: 1, draw: 0.5 }, when: ['notInstalledThisTurn'] },
    value: { rig: 2 },
    // A tax on fast advances, then 4 credits and a card when the Corp scores a card it installed earlier
    runner: state => 0.6 * (4 + cardRate(state, 'runner', 'later')) + 0.5,
  },
  // Méliès City Luxury Line
  // Méliès City Luxury Line: a click when scored, for a second score
  '36026': { synergy: { when: ['onScore'] }, clicksGiven: 1 },
  // Synchrocyclotron
  '36027': {
    synergy: { wants: { operations: 1.5 } },
    value: { keep: 1.5 }, // A click back on the first double each turn
    // A click back on the first double each turn, as often as the deck holds doubles
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, Math.min(1, 4 * deckShare(state, 'corp', /double/i)) * P(K.click), risk) - cost) }),
  },
  // Ansel 2.0
  '36028': { usableFrom: ['HQ'], synergy: { gives: { ice: 1, bioroid: 1.5, install: 0.5 } } },
  // Reverb
  '36029': { synergy: { gives: { ice: 1.5 } } },
  // Sleipnir
  '36030': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { ice: 1, bioroid: 0.5, draw: 0.5 } } },
  // Vertigo: "When the Runner passes this ice, if they have no [click] remaining, they cannot steal or trash Corp cards for
  // the remainder of this run" (the walk's pass fact)
  '36031': { synergy: { gives: { ice: 1, bioroid: 0.5 } }, holdFacts: { pass: { if: { clicksAtMost: 0 }, does: [{ kind: 'cannotStealOrTrash' }] } } },
  // Caveat Emptor
  '36032': { synergy: { gives: { econ: 2 } } },
  // realloc()
  '36033': { synergy: { gives: { econ: 1.5 }, wants: { ice: 1 } } },
  // Retirement Plan
  '36034': { usableFrom: ['Archives'], synergy: { gives: { install: 1, ice: 0.5 }, wants: { discard: 1 } } },
  // Perfect Recall
  '36035': {
    synergy: { gives: { denial: 0.5 }, when: ['onScore'] },
    value: { keep: 2, upgrade: [2, 1] }, // Power counters that protect a card for a run
    // A counter when rezzed and on each score here; each keeps the Runner off one card for a run
    corp: (state, code, { cost, risk }) => {
      const counter = counterWorthOf(state, code, 'power');
      const remote = counter + perTurn(state, 0.5 * pace().agendaEvents * counter, risk) - cost;
      return { keep: remote, upgrade: [remote, counter - cost] };
    },
    counters: { power: () => 1.5 }, // Keeps the Runner off copies of one card for a run
    // "Hosted power counter: Reveal 1 card in HQ. The Runner cannot steal or trash copies of that card for the remainder of this run."
    stopper: { cost: { kind: 'counter', counter: 'power', n: 1 }, effect: { kind: 'protectedTitles' }, where: 'any' },
  },
  // Méliès U
  '36036': { usableFrom: ['Archives'], takesFromRd: true, synergy: { gives: { econ: 1, draw: 0.5 }, wants: { discard: 0.5 }, when: ['successfulRun'] } },
  // Lotus Haze
  '36037': {
    synergy: { when: ['onScore'] },
    counters: { agenda: () => 1 }, // Moves a rezzed upgrade to another server
  },
  // Esca
  '36038': {
    accessHit: { credits: 1, damage: 1, damageIf: 'tagged' },
    runTimed: true,
    damageAtOnce: 1,
    takesFromRd: true,
    // On access only
    corpTurnDamage: 0,
    synergy: { gives: { denial: 0.5, damage: 0.5 }, when: ['ifTagged'] },
    // "When the Runner accesses this asset, they lose 1 credit. If they are tagged, do 1 net damage." (on access)
    tagUse: { from: 'access', needs: 1, spends: () => 0, does: () => ({ damage: 1 }) },
    value: { keep: 1 }, // A credit and a net damage on a tagged Runner, on access
    // On access (about half the time), 1 credit off the Runner and 1 net damage if tagged
    corp: state => ({ keep: 0.5 * (1 + (state.runner.tags > 0 ? damageWorth(state, 1) : 0.2 * damageWorth(state, 1))) }),
  },
  // ezaM
  '36039': { takesFromRd: true, synergy: { gives: { ice: 1 } } },
  // Knowledge Seeker
  '36040': { takesFromRd: true, synergy: { gives: { ice: 1 } } },
  // Lionsmane
  '36041': { damageAtOnce: 2, synergy: { gives: { ice: 1, damage: 2 } } },
  // Vicsek
  '36042': {
    synergy: { gives: { ice: 1, damage: 1, tags: 1 }, wants: { tags: 1 }, when: ['ifTagged'] },
    // "Do X net damage and give the Runner X tags. X is equal to the number of tags the Runner has." (a subroutine,
    // during a run; damage past the grip and 1 more flatlines alike, rule 10.4.4, so it is finite at n = Infinity)
    tagUse: { from: 'run', needs: 1, spends: () => 0, does: (state, n) => ({ damage: Math.min(n, state.runner.grip.length + 1) }) },
  },
  // Cultivate
  '36043': { takesFromRd: true, synergy: { gives: { draw: 1, discard: 0.5 } } },
  // Unleash
  '36044': {
    synergy: { wants: { tags: 1.5, ice: 1 }, when: ['ifTagged'] },
    // "As an additional cost to play this operation, remove 1 tag. Rez 1 installed piece of ice, ignoring all costs.
    // You may resolve 1 subroutine on that ice." (freeRez.ts pendingFreeRezzes reads the rez.) The subroutine resolves
    // with the tag already removed: the best installed ice's damage at n - 1 tags (tagUse.ts resolvedSubDamage, Vicsek's X),
    // on the damage clock as its own-turn damage (corpTurnDamage), so a lethal X is priced as the game there
    corpTurnDamage: state => (state.runner.tags >= UNLEASH_USE.needs ? (UNLEASH_USE.does(state, state.runner.tags).damage ?? 0) : 0),
    tagUse: UNLEASH_USE,
  },
  // The Red Room
  '36045': {
    synergy: { when: ['onScore'] },
    value: { keep: 2, upgrade: [0, 2] }, // Central only, ends runs elsewhere after agendas
    // Central only; a counter on the first agenda each turn, each ending a run elsewhere
    corp: (state, code, { cost, risk }) => {
      const value = perTurn(state, pace().agendaEvents * counterWorthOf(state, code, 'power'), risk);
      return { keep: value - cost, upgrade: [-cost, value - cost] };
    },
    counters: { power: () => 2 }, // Ends a run on another server
    // "Hosted power counter: End the run. Use this ability only during a run against another server."
    stopper: { cost: { kind: 'counter', counter: 'power', n: 1 }, effect: { kind: 'endRun' }, where: 'anotherServer' },
  },
  // Editorial Division
  '36046': { takesFromRd: true, synergy: { gives: { draw: 0.5 } } },
  // Witch Hunt
  '36047': { synergy: { gives: { tags: 2 }, when: ['onScore'] } },
  // Magistrate Revontulet
  '36048': {
    synergy: { gives: { denial: 1.5 }, when: ['onScore'] },
    value: { keep: 3 }, // 3 more to steal, and 3 off the Runner on each score
    // 3 credits more for each steal, 3 off the Runner on each score
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, pace().agendaEvents * 3, risk) - cost) }),
  },
  // Nihilo Agent
  '36049': {
    synergy: { gives: { tags: 1.5 } },
    value: { keep: 2 }, // A tag each turn for 3 turns
    // A tag at the end of each Corp turn for 3 turns, and a bad publicity the Runner spends meanwhile
    corp: (state, _code, { cost, tag, risk }) => ({ keep: Math.max(0.3, perTurn(state, tag - pace().runs * 0.5, risk, 0, 3) - cost) }),
  },
  // Grubber
  '36050': { synergy: { gives: { ice: 1, denial: 1 } }, rezEffect: true },
  // Lethe
  '36051': { usableFrom: ['Archives'], takesFromRd: true, synergy: { gives: { ice: 1, tags: 1, discard: 0.5 } } },
  // Paywall
  // "When the Runner encounters this ice, they lose 1 [credit]" (6.9.3a)
  // holdFacts Corp-only (the walk): the Runner's price reads no encounter toll but Funhouse's
  '36052': { synergy: { gives: { ice: 1, denial: 1 } }, holdFacts: { encounter: { loses: 1 } } },
  // Flood the Market
  // "Place 1 advancement counter on that card for each remote server that has a card in its root and is protected by ice."
  '36053': {
    placesOn: 'advanceable',
    countsIcedRoots: true,
    synergy: { gives: { advance: 2 } },
    placesCounters: state => Object.values(state.corp.servers).filter(s => s.isRemote && s.root.length > 0 && s.ice.length > 0).length,
  },
  // Scapegoat
  '36054': { synergy: {} },
  // Hype Machine
  '36055': {
    placesOn: 'advanceable',
    noEffectInCentral: true,
    // Hype Machine: trash, 1 in its root
    placesCounters: () => 1,
    synergy: { gives: { advance: 1 }, when: ['onScore'] },
    value: { keep: 1.5, upgrade: [1.5, 0] }, // A free advancement counter after an agenda
    // Free to rez after an agenda; trash for an advancement counter in this root, at its best place (keptCountersWorth)
    corp: (state, code) => {
      const counter = keptCountersWorth(state, code);
      return { keep: 0.6 * counter, upgrade: [0.8 * counter, 0] };
    },
  },
  // Sacrifice Zone Expansion
  '36056': { damageAtOnce: 1, corpTurnDamage: 0 /* plan.corpTurnDamageOwn: on the Runner's successful runs only */, synergy: { gives: { econ: 1, damage: 0.5 }, wants: { advance: 1 }, when: ['successfulRun'] } },
  // Luana Campos
  '36057': {
    takesFromRd: true,
    synergy: { gives: { econ: 1.5, draw: 1 } },
    turnIncome: { credits: state => ((state.corp.badPublicity ?? 0) > 0 ? 3 : 0), may: true }, // for a bad publicity hosted
    value: { keep: 3, econ: 2 }, // 3 credits and a card for each bad publicity it hosts
    // Each bad publicity hosted is 3 credits and a card, taken back if it is trashed
    corp: (state, _code, { cost, card, risk }) => {
      const hosts = Math.max(state.corp.badPublicity ?? 0, deckShare(state, 'corp', /liability/i) > 0.1 ? 2 : 0.5);
      const keep = perTurn(state, 3 + card, risk, 0, Math.max(1, hosts)) - cost;
      return { keep, econ: keep };
    },
  },
  // Event Horizon
  '36058': {
    synergy: { gives: { ice: 1 } },
    // "[trash]: End the run. Use this ability only during a run against this server."
    stopper: { cost: { kind: 'trashSelf' }, effect: { kind: 'endRun' }, where: 'thisServer' },
  },
  // Flywheel
  '36059': { takesFromRd: true, synergy: { gives: { ice: 1, econ: 1, draw: 1 } } },
  // Tocsin
  '36060': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { ice: 1.5, denial: 0.5 } } },
  // Myōshu
  '36061': { synergy: { when: ['notInstalledThisTurn'] }, asAgenda: { points: 2 } },
  // Reanimation Protocol
  '36062': { usableFrom: ['Archives'], synergy: { gives: { ice: 1.5 }, wants: { discard: 1 } } },
  // Vulture Fund
  '36063': { printedGain: 14, synergy: { gives: { econ: 2 } } },
  // Flagship
  '36064': {
    takesFromRd: true,
    synergy: { gives: { denial: 0.5 } },
    value: { keep: 2, upgrade: [0, 2] }, // HQ or R&D only, 1 access and no successful runs there
    // On HQ or R&D, one access a run and no successful-run payoffs
    // Installed: the runs its server draws and an access there (slot); else the mean of HQ's and R&D's
    corp: (state, _code, { cost, slot, risk }) => {
      const central = perTurn(state, pace().runs * (slot?.share ?? (pace().hqShare + pace().rdShare) * 0.5) * ((slot?.access ?? accessWorth(state, 'any', 'corp')) + 0.5), risk) - cost;
      return { keep: Math.max(0.3, central), upgrade: [0, Math.max(0.3, central)] };
    },
  },
  // Shackleton Grid
  '36065': {
    damageAtOnce: 4,
    // During a run against its server only
    corpTurnDamage: 0,
    synergy: { gives: { damage: 1.5 } },
    value: { keep: 1.5, upgrade: [1.5, 1] }, // 4 meat damage when the Runner spends hosted credits
    // 4 meat damage when the Runner spends credits from outside its pool here
    corp: (state, _code, { cost, slot, risk }) => {
      const hosted = state.runner.rig.hardware.concat(state.runner.rig.programs, state.runner.rig.resources).some(c => (c.tokens.credit ?? 0) > 0 || !!getCardScript(c.cardCode)?.paysDuringRuns);
      const at = (share: number) => damageEachTurn(state, 4, pace().runs * share * (hosted ? 0.3 : 0.05), risk);
      // Installed: the runs its server draws (slot.share); else a remote's, and 0.6 of it on a central
      const value = at(slot?.share ?? pace().remoteShare);
      return { keep: value - cost, upgrade: [value - cost, (slot ? value : 0.6 * value) - cost] };
    },
  },
  // Let Them Dream
  '36066': { takesFromRd: true, synergy: { gives: { draw: 0.5 }, when: ['onScore'] } },
};
