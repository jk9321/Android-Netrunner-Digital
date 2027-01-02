import { cardDef, GameState, getCardScript, PromptChoice } from '../../core';
import { counters, threatLevel } from '../../core/engine/cardEffects';
import { openerWorth, paidOutRate, paidOneATurn } from '../counterValues';
import { cardRate, RATES, lock, perTurn } from '../valueModel';
import { accessWorth, centralSuccess, counterWorthOf, deckCount, deckShare, muWorth, optionalTerm, pace, runSuccess, searchDeck } from '../effectValues';
import { threatReach, damageWorth } from '../damageClock';
import { keptCountersWorth } from '../placedCounters';
import type { RunOptions } from '../runs';
import { extraAccessWorth, rdPlacedAnswer } from '../breachWorth';
import { breachedServer } from '../accessPrices';
import { tagCost } from '../subroutineCosts';
import { CardAI, PromptAsk, TagUse } from './types';
import { cardTag } from '../evaluate';
import { P } from '../pricing';
import { K } from '../params';

/**
 * What the AI knows about each Liberation card's worth, one entry per card
 * (see ./types.ts). Adding a set: a file like this one, joined in ./index.ts.
 */

/** Share of the Runner's deck (stack and grip) that are cards of this type or with these subtypes. */
const runnerShare = (state: GameState, keywords: RegExp | null, type?: string): number => deckShare(state, 'runner', keywords, type);

/** The Runner's tags, now or soon: a tag-me deck plans around being tagged. */
const tagged = (state: GameState): number => (state.runner.tags > 0 ? 1 : 0.3);

/** Threat level: the higher score of the two sides (rules 1.16.4). */
const threat = (state: GameState): number => Math.max(state.corp.score, state.runner.score);

/** A run on all three centrals in one turn: rare (Wizard's Chest, Jeitinho). */
const allCentrals = (state: GameState): number => Math.min(0.25, 0.4 * runSuccess(state, 'hq') * runSuccess(state, 'rd') * runSuccess(state, 'archives'));

/** Mindscaping's tag use: "Resolve 1 of the following: Gain 4 credits and draw 2 cards. Add 1 card from HQ to the
 * top of R&D. / Do X net damage. X is equal to the number of tags the Runner has, up to 3." Untagged: 2 drawn, 1 back,
 * net 1 card. Today's tag clock does not count it (clock: false, the translation). */
const MINDSCAPING_USE: TagUse = {
  from: 'hq',
  needs: 1,
  spends: () => 0,
  does: (_state, n) => ({ damage: Math.min(3, n) }),
  without: () => ({ corpCredits: 4, corpCards: 1 }),
  clock: false,
};

/**
 * A free "you may access 1 additional card" prompt (Mercury, "Pretty" Mary; rules 7.3.5b): yes when one more access of
 * the server (`server`: the one breached, or the card's own) is worth something, priced as the access price prices it
 * (extraAccessWorth: the breach's limit + 1 less the limit, traps in). `step`: the card's prompt step.
 */
function freeExtraAccess({ state, side, prompt, memory }: PromptAsk, step: string, server: (state: GameState) => string | undefined): PromptChoice | undefined {
  const at = side === 'runner' && prompt.kind === 'effect_choice' && prompt.source.step === step ? server(state) : undefined;
  return at ? { kind: 'effect_choice', optionId: extraAccessWorth(state, at, memory) > 0 ? 'yes' : 'no' } : undefined;
}

export const LIBERATION: Record<string, CardAI> = {
  // Strike Fund
  '34001': {
    gainOnly: true,
    printedGain: 4,
    mulliganKeep: true,
    synergy: { gives: { econ: 1.5, discard: 0.5 } },
    // Its "may gain 2 as it is trashed" is the prompt chain's (count 2: 2 fires, the chain agreed both)
  },
  // The Price
  '34002': { synergy: { gives: { discard: 1.5, install: 1 } } },
  // Solidarity Badge
  '34003': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { trash: 1.5, tags: 0.5 } },
    value: { rig: 1.5, draws: 0.5 },
    // A counter on turns it trashes a Corp card, each a card or a tag gone
    runner: (state, code) => perTurn(state, pace().paidTrashes * counterWorthOf(state, code, 'power'), 'runner'),
    counters: { power: (state, card) => optionalTerm(state.runner.tags > 0 ? Math.max(cardRate(state, 'runner', 'later'), cardTag(state, card.cardCode, true, card) * 0.5) : cardRate(state, 'runner', 'later')) }, // A card or a tag removed
    runFacts: { trashReward: { on: 'corpCard', firstEachTurn: true, counter: 'power' } },
  },
  // Audrey v2 (icebreaker)
  '34004': {
    synergy: { gives: { breakers: 1.5, virus: 1 }, wants: { trash: 1.5, discard: 0.5 } },
    // "Hosted virus counter: Break up to 2 subroutines. Trash 1 card from your grip: +3 strength."
    // "Whenever you trash a card you are accessing, place 1 virus counter on this program."
    runFacts: { breaker: { breakByCounter: { kind: 'virus' }, boostPerGripCard: { strength: 3 } }, trashReward: { on: 'access', counter: 'virus' } },
    // Measured by games played on with the counter kept and with it taken off (160 boards, two Standard decks, 8 credits a
    // point): on an empty Audrey +1.10 points (2 SE 0.24), alike with and without an ice only she breaks and for a card
    // trashed from HQ, R&D or a server; on one that holds a counter -0.32 (2 SE 0.46)
    counters: { virus: () => 0 },
    firstCounter: { virus: 10 },
  },
  // Banner
  // "2 credits: Subroutines on the barrier you are encountering cannot end the run for the remainder of this encounter."
  // The Runner prices it only on a barrier whose every subroutine is "End the run" (breakPlans.ts breakPlans)
  '34005': { synergy: { gives: { breakers: 1 } }, runFacts: { breaker: { noEndRun: { credits: 2, fits: { subtype: 'barrier', allSubsEndTheRun: true } } } } },
  // Monkeywrench
  '34006': {
    onIce: true,
    synergy: { gives: { breakers: 0.5 }, wants: { breakers: 1 } },
    value: { rig: 1.5 },
    // -2 strength on its host and -1 on the rest of the server's ice: boosting saved on runs there
    runner: state => perTurn(state, pace().runs * 0.4 * 1.5, 'runner', 0, Infinity, 1, lock()),
  },
  // Eru Ayase-Pessoa
  '34007': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, rd: 1.5, archives: 0.5 }, wants: { tags: 0.5 }, when: ['threat'] },
    value: { rig: 2 },
    runFacts: { attacks: 'archives' },
    // Once a turn, a tag for an R&D breach past Archives' ice (and 1 more card at threat 3)
    runner: (state, code, card) => {
      const extra = threat(state) >= 3 ? accessWorth(state, 'rd') : 0;
      return perTurn(state, optionalTerm(0.4 * runSuccess(state, 'archives') * (accessWorth(state, 'rd') + extra - 0.5 * cardTag(state, code, false, card))), 'runner');
    },
    // Archives breaches R&D instead; its 1 more card at threat 3 is the engine's (its breachAccesses modifier, read through
    // accessPrices.ts breachAccesses on a run on Archives); the tag it costs is on the paid board (rule 1.16.9)
    run: (): RunOptions => ({ breachAs: 'rd' }),
  },
  // Hannah "Wheels" Pilintra
  '34008': {
    synergy: { gives: { runs: 1 }, wants: { tags: 0.5 } },
    value: { rig: 1.5 },
    // A free click-run on a remote once a turn (a tag if it fails), or 2 clicks and a tag gone when trashed (untagged, a later
    // tag gone: priced as one taken on this board, not as removing none)
    runner: (state, code, card) => Math.max(2 * P(K.click) + 0.5 * cardTag(state, code, state.runner.tags > 0, card) * tagged(state), perTurn(state, optionalTerm(0.3 * (P(K.click) - (1 - pace().success) * cardTag(state, code, false, card) * 0.5)), 'runner')),
    // Hannah: the click comes back, on the paid board; the failure tag is unpriced
    run: (): RunOptions => {
      return {};
    },
  },
  // Lago Paranoá Shelter
  '34009': {
    takesFromRd: true,
    synergy: { gives: { draw: 1, discard: 0.5 } },
    value: { rig: 1, draws: 1 },
    // A card off the top of the stack for a fresh draw when the Corp installs in a root
    runner: state => perTurn(state, 0.6 * 0.5 * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Mercury: Chrome Libertador
  // The free extra access of the breached central, as "Pretty" Mary's (freeExtraAccess)
  '34010': { takesFromRd: true, promptAnswer: ask => freeExtraAccess(ask, 'access', state => (state.activeRun ? breachedServer(state.activeRun) : undefined)), synergy: { gives: { hq: 1, rd: 1 }, wants: { runs: 1 } } },
  // Chrysopoeian Skimming
  '34011': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { draw: 0.5, rd: 0.5 } } },
  // S-Dobrado
  '34012': {
    synergy: { gives: { runs: 1.5, hq: 1, rd: 1 }, when: ['threat'] },
    // The first ice encountered is bypassed (rules 6.5.8a), a second for a click at threat 4
    run: (): RunOptions => ({ bypassFirst: true }),
    runFacts: { firstIce: { option: 'bypassFirst', clicks: 0, next: { when: { threatAtLeast: 4 }, clicks: 1 } } },
  },
  // Capybara
  '34013': {
    synergy: { gives: { denial: 1 } },
    value: { rig: 1.5 },
    // Once, a bypassed ice derezzed: the Corp pays its rez cost again
    runner: state => (deckCount(state, 'runner', c => /bypass/i.test(cardDef(c).stripped_text ?? '')) > 1 ? 3 : 1),
  },
  // Hermes
  '34014': {
    synergy: { gives: { denial: 1 }, when: ['onScore'] },
    value: { rig: 2 },
    // +1 MU; an unrezzed card bounced to HQ on each agenda scored or stolen
    runner: state => perTurn(state, pace().agendaEvents * 2, 'runner'),
  },
  // Curupira (icebreaker)
  '34015': {
    synergy: { gives: { breakers: 1 } },
    counters: { power: () => 1 }, // 3 bypass a barrier
    // "Whenever you encounter a barrier, you may spend 3 hosted power counters to bypass it."
    // "Whenever this program fully breaks a piece of ice, place 1 power counter on this program."
    runFacts: { bypass: [{ fits: { subtype: 'barrier' }, cost: { counter: { kind: 'power', n: 3 } } }], fullBreakGains: {} },
  },
  // Laser Pointer
  '34016': {
    synergy: { gives: { runs: 0.5 } },
    value: { rig: 1 },
    // Once, a bypass of an AP, destroyer or observer ice
    runner: () => 2,
    // "Whenever you encounter a piece of AP, destroyer, or observer ice, you may trash this program to bypass that ice."
    runFacts: { bypass: [{ fits: { keywordAny: ['ap', 'destroyer', 'observer'] }, cost: { trashed: true } }] },
  },
  // Saci
  '34017': {
    mulliganKeep: true,
    synergy: { gives: { econ: 1 } },
    value: { rig: 1.5 },
    // 3 credits each time its host is rezzed or derezzed (the Corp avoids it: about once)
    runner: () => 2,
    holdFacts: { hostRezPays: 3 },
  },
  // Shibboleth
  '34018': { synergy: { gives: { breakers: 1 }, when: ['threat'] } },
  // Debbie "Downtown" Moreira
  '34019': {
    installLoads: { n: 2, counter: 'credit' },
    synergy: { gives: { econ: 1, runs: 1 }, wants: { runs: 1 }, when: ['threat'] },
    value: { rig: 1.5 },
    // A credit on each run event (2 at threat 4), spent on click-runs
    runner: (state, code) => {
      const events = Math.min(1, 3 * runnerShare(state, /\brun\b/i, 'event'));
      return (threat(state) >= 4 ? 2 * counterWorthOf(state, code, 'credit') : 0) + perTurn(state, events * counterWorthOf(state, code, 'credit'), 'runner');
    },
    counters: { credit: () => paidOutRate() }, // Run credits, with a click-run
    // Its click-run can spend its hosted credits
    run: (state?: GameState): RunOptions => ({ bonusCredits: state?.runner.rig.resources.find(c => c.cardCode === '34019')?.tokens.credit ?? 0 }),
  },
  // Arissana Rocha Nahu: Street Artist
  '34020': { synergy: { gives: { install: 1.5, breakers: 0.5 } }, runFacts: { installsInRun: true, keptInstall: { from: 'grip', credits: 0, less: 0 } } },
  // Joy Ride
  '34021': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, rd: 1, draw: 2 } },
    // 5 cards
    run: (state?: GameState): RunOptions => {
      return { successBonus: state ? Math.min(5, Math.max(1, state.runner.handSizeLimit - state.runner.grip.length + 1)) * cardRate(state, 'runner', 'now') : 4 };
    },
  },
  // AirbladeX (JSRF Ed.)
  '34022': {
    installLoads: { n: 3, counter: 'power' },
    mulliganKeep: true,
    synergy: {},
    value: { rig: 1 },
    // Its counters prevent net damage or an end-the-run during runs. Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: state => Math.max(0.5, Math.min(2, damageWorth(state, 1))) }, // A net damage prevented (or a run kept going)
  },
  // LilyPAD
  '34023': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { install: 1 } },
    value: { rig: 2.5, draws: 1 },
    // +2 MU; a card the first time each turn it installs a program
    runFacts: { firstInstallDraws: 1 },
    runner: state => perTurn(state, pace().programInstalls * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Living Mural
  '34024': { synergy: { gives: { breakers: 1 }, when: ['threat'] } },
  // Pichação
  '34025': {
    synergy: { gives: { runs: 1 } },
    value: { rig: 1 },
    // A click back the first time each turn it passes its host
    runner: state => perTurn(state, 0.4 * P(K.click), 'runner', 0, Infinity, 1, lock()),
  },
  // Slap Vandal
  // "Break 1 subroutine on host ice. Use this ability only once per encounter."
  '34026': { synergy: { gives: { breakers: 1 } }, runFacts: { breaker: { breaksPerEncounter: 1 } } },
  // Umbrella
  '34027': { takesFromRd: true, synergy: { gives: { breakers: 1, draw: 0.5 } }, runFacts: { breaker: { worksOnIceHosting: 'trojan' } } },
  // Beatriz Friere Gonzalez
  '34028': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, rd: 1.5 } },
    value: { rig: 1.5 },
    runFacts: { attacks: 'hq' },
    // A click more for an R&D breach of 2 cards past HQ's ice, now and then
    runner: state => perTurn(state, 0.3 * runSuccess(state, 'hq') * (2 * accessWorth(state, 'rd') - P(K.click)), 'runner'),
    // HQ breaches R&D with 1 more card; the extra click is on the paid board (rule 1.16.9)
    run: (): RunOptions => {
      return { breachAs: 'rd', extraAccesses: 1 };
    },
  },
  // Urban Art Vernissage
  '34029': {
    synergy: { gives: { econ: 1, install: 0.5 } },
    value: { rig: 1 },
    // 2 install credits for each trojan picked back up
    runner: (state, code) => perTurn(state, Math.min(1, 4 * runnerShare(state, /trojan/i)) * 0.5 * 2 * counterWorthOf(state, code, 'credit'), 'runner'),
    counters: { credit: () => paidOutRate() }, // Install credits
  },
  // Bahia Bands (event)
  '34030': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, draw: 1, econ: 1, install: 0.5 } },
    counters: { credit: () => 0.9 }, // Trash-cost credits
    // Two of 2 cards, a cheaper install, a tag gone, 4 credits
    run: (): RunOptions => {
      return { successBonus: 4 };
    },
  },
  // Salvo Testing
  '34031': { damageAtOnce: 1, synergy: { gives: { damage: 1 }, when: ['onScore'] } },
  // Stegodon MK IV
  '34032': { synergy: { gives: { denial: 0.5, econ: 0.5 } } },
  // Wage Workers
  '34033': {
    // Wage Workers: a click after the third of one action (an upper bound)
    clicksGiven: 1,
    synergy: { gives: { econ: 0.5, bioroid: 0.5 } },
    value: { keep: 1.5, econ: 1 },
    // A click back on turns it takes one action 3 times
    corp: (state, _code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, 0.5 * P(K.click), risk) - cost);
      return { keep, econ: keep };
    },
  },
  // Ablative Barrier
  '34034': { usableFrom: ['HQ'], synergy: { gives: { ice: 1, install: 0.5 }, when: ['threat'] }, rezEffect: true },
  // Jaguarundi
  '34035': {
    damageAtOnce: 1,
    synergy: { gives: { ice: 1, tags: 1, damage: 1 }, wants: { tags: 0.5 }, when: ['ifTagged', 'threat'] },
    // "If the Runner is tagged, do 1 core damage." (a subroutine, during a run)
    tagUse: { from: 'run', needs: 1, spends: () => 0, does: () => ({ coreDamage: 1 }) },
    // "Threat 4 -> When the Runner encounters this ice, give them 1 tag unless they spend [click]"
    // Corp-only (the walk): the Runner's price reads no encounter toll but Funhouse's
    holdFacts: { encounter: { threatAtLeast: 4, toll: { tags: 1 }, unless: { clicks: 1 } } },
  },
  // M.I.C.
  '34036': { synergy: { gives: { ice: 1, denial: 1 } } },
  // Greasing the Palm
  '34037': {
    printedGain: 5,
    usableFrom: ['HQ'],
    placesOn: 'any',
    // Greasing the Palm: 1 on the card it installs, for a tag
    placesCounters: () => 1,
    synergy: { gives: { econ: 1.5, install: 0.5, advance: 0.5 }, wants: { tags: 0.5 } },
    tagUse: {
      // "Gain 5 credits. You may install 1 card from HQ. You may remove 1 tag to place 1 advancement counter on that card."
      // (another card in HQ to install; the install is in both modes and cancels). Today's tag clock does not count it
      from: 'hq',
      needs: 1,
      spends: () => 1,
      does: state => ({ corpCredits: 5, advance: state.corp.hq.length > 1 ? 1 : 0 }),
      without: () => ({ corpCredits: 5 }),
      clock: false,
    },
  },
  // Vovô Ozetti
  '34038': {
    onIce: true,
    movesItself: true, // moves itself to the root of another server
    synergy: { gives: { econ: 1 }, wants: { ice: 1 }, when: ['threat'] },
    value: { keep: 2, upgrade: [2, 2] },
    // 2 credits off each ice rezzed here (and root cards at threat 4)
    corp: (state, _code, { cost, risk }) => {
      const value = Math.max(0.3, perTurn(state, pace().rezzes * 0.4 * 2, risk, 0, 4) + (threat(state) >= 4 ? 1 : 0) - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // A Teia: IP Recovery
  '34039': { usableFrom: ['HQ'], synergy: { gives: { install: 2 } } },
  // Fujii Asset Retrieval
  '34040': { stealDamage: () => 2, damageAtOnce: 2, synergy: { gives: { damage: 1.5 }, when: ['onScore'] } },
  // Front Company
  '34041': {
    damageAtOnce: 2,
    // When a run on Archives begins only
    corpTurnDamage: 0,
    synergy: { gives: { damage: 1 } },
    value: { keep: 1.5 },
    // No first run on a remote each turn; 2 net damage on an Archives run past no ice
    corp: (state, _code, { cost, risk }) => {
      const archivesBare = (state.corp.servers.archives?.ice.length ?? 0) === 0 ? 0.3 * damageWorth(state, 2) : 0;
      return { keep: Math.max(0.3, perTurn(state, 0.5 + archivesBare, risk, 0, 4) - cost) };
    },
  },
  // Attini
  '34042': { damageAtOnce: 1, synergy: { gives: { ice: 1, damage: 1 }, when: ['threat'] }, holdFacts: { resolvingNoSpend: { threatAtLeast: 3 } } },
  // Phoneutria
  '34043': { damageAtOnce: 1, synergy: { gives: { ice: 1, damage: 1, tags: 0.5 } } },
  // Tatu-Bola
  '34044': { usableFrom: ['HQ'], synergy: { gives: { ice: 1, econ: 0.5 } } },
  // Mindscaping
  '34045': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { econ: 1, draw: 1, damage: 0.5 }, wants: { tags: 0.5 } },
    // "Do X net damage. X is equal to the number of tags the Runner has, up to 3." The text's X read as 0;
    // Read from its tag use
    corpTurnDamage: state => (state.runner.tags >= MINDSCAPING_USE.needs ? (MINDSCAPING_USE.does(state, state.runner.tags).damage ?? 0) : 0),
    tagUse: MINDSCAPING_USE,
  },
  // Adrian Seis
  '34046': {
    movesItself: true, // moves itself to the root of another server
    synergy: { gives: { denial: 1 }, when: ['successfulRun'] },
    value: { keep: 2, upgrade: [2.5, 2] },
    // A psi game on each successful run here: half the time the Runner only gets this card
    corp: (state, _code, { cost, agenda, risk }) => {
      const remote = Math.max(0.3, 0.5 * 0.5 * agenda - cost);
      const central = Math.max(0.3, perTurn(state, pace().runs * 0.25 * 0.5 * accessWorth(state, 'any', 'corp'), risk) - cost);
      return { keep: Math.max(remote, central), upgrade: [remote, central] };
    },
  },
  // Daniela Jorge Inácio
  '34047': {
    synergy: { gives: { denial: 1 } },
    value: { keep: 2, upgrade: [2, 1.5] },
    // Steals here cost 2 cards from the grip, and so does trashing it
    corp: (state, _code, { cost, agenda }) => {
      const tax = 2 * cardRate(state, 'runner', 'now') * 0.6;
      return { keep: Math.max(0.3, tax - cost + 0.1 * agenda), upgrade: [Math.max(0.3, tax + 0.1 * agenda - cost), Math.max(0.3, tax * 0.7 - cost)] };
    },
  },
  // Epiphany Analytica: Nations Undivided (identity)
  '34048': {
    takesFromRd: true,
    synergy: { gives: { install: 1, draw: 0.5 } },
    counters: { power: state => 0.5 * cardRate(state, 'corp', 'later') + 0.5 }, // A click for a look at 3 and a free install
  },
  // Oracle Thinktank
  '34049': {
    takesFromRd: true,
    synergy: { gives: { tags: 1 }, wants: { tags: 0.5 } },
    tagUse: {
      // "[click], remove 1 tag: Shuffle this agenda into R&D. The Corp can use this ability only if this agenda is in the
      // Runner's score area." (its points leave the Runner's score area). Today's tag clock does not count it
      from: 'runnerScoreArea',
      needs: 1,
      spends: () => 1,
      does: () => ({ runnerPoints: 1 }),
      clock: false,
    },
  },
  // Balanced Coverage
  '34050': {
    takesFromRd: true,
    synergy: { gives: { econ: 1 } },
    value: { keep: 2, econ: 1.5 },
    // 2 credits on turns it names the top card's type (about half)
    corp: (state, _code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, 0.5 * 2, risk) - cost);
      return { keep, econ: keep };
    },
  },
  // Behold!
  '34051': {
    accessHit: { where: 'notArchives', pay: 4, tags: 2 },
    runTimed: true,
    takesFromRd: true,
    synergy: { gives: { tags: 1.5 } },
    value: { keep: 2 },
    // A trap: 4 credits for 2 tags on access (R&D accesses reveal it)
    corp: (_state, _code, { tag }) => ({ keep: Math.max(0.3, 0.5 * (2 * tag - 4)) }),
  },
  // Federal Fundraising
  '34052': {
    bareBonus: true,
    takesFromRd: true,
    synergy: { gives: { draw: 0.5 } },
    value: { keep: 1.5, draws: 0.5 },
    // The top 3 of R&D arranged each turn, and a card if unprotected
    corp: (state, code, { card, risk }) => {
      const bare = Object.values(state.corp.servers).some(s => s.root.some(c => c.cardCode === code) && s.ice.length === 0) ? 0.5 : 0.2;
      return { keep: perTurn(state, 0.4 + bare * card, risk) };
    },
  },
  // Starlit Knight
  // Threat 4 (rules 9.3.6f, 1.17.1a) -> when the Runner encounters it, it gains X "End the run." subroutines for the
  // rest of the run, after its other subroutines (rules 9.8.3e), X = the Runner's tags at that moment.
  '34053': {
    synergy: { gives: { ice: 1, tags: 1 }, wants: { tags: 1 }, when: ['threat'] },
    gainsOnEncounter: (state, ice) => {
      const tags = state.runner.tags;
      if (threatLevel(state) < 4 || tags === 0) return [];
      // Already gained this run (the encounter has started, or it was met earlier): iceSubroutines lists them
      if (state.activeRun?.iceGains?.[ice.instanceId]?.some(g => g.cardCode === '34053')) return [];
      const etr = getCardScript('34053')?.grantedSubroutines?.[0];
      return etr ? Array.from({ length: tags }, () => etr) : [];
    },
  },
  // Virtual Service Agent
  '34054': { runTimed: true, synergy: { gives: { ice: 1, tags: 1, denial: 0.5 } } },
  // Oppo Research
  '34055': { synergy: { gives: { tags: 2 }, when: ['threat'] } },
  // Your Digital Life
  '34056': { synergy: { gives: { econ: 1.5 } } },
  // Slash and Burn Agriculture
  // Slash and Burn Agriculture: 2, from HQ
  '34057': { usableFrom: ['HQ'], placesOn: 'advanceable', synergy: { gives: { advance: 1.5 } }, placesCounters: () => 2 },
  // Cybersand Harvester
  '34058': {
    synergy: { gives: { econ: 1.5 }, wants: { ice: 1 } },
    value: { keep: 2, econ: 1.5 },
    // 2 install credits each time it rezzes ice
    corp: (state, code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, pace().rezzes * 2 * counterWorthOf(state, code, 'credit'), risk) - cost);
      return { keep, econ: keep };
    },
    counters: { credit: () => paidOutRate() }, // Install credits, or all taken when trashed
  },
  // Tree Line
  '34059': { usableFrom: ['HQ'], placesOn: 'ice', synergy: { gives: { ice: 1, advance: 1.5 } } },
  // Valentão
  // "As an additional cost to rez this ice, take 1 bad publicity or remove 1 tag."
  '34060': { synergy: { gives: { ice: 1, econ: 0.5, denial: 1 } }, holdFacts: { rezBadPublicityOrTag: true } },
  // Armed Asset Protection
  '34061': { printedGain: 3, synergy: { gives: { econ: 1.5 }, wants: { discard: 0.5 } } },
  // Pivot
  '34062': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { draw: 0.5, operations: 0.5 }, when: ['threat'] } },
  // Angelique Garza Correa
  '34063': {
    accessHit: { where: 'rezzed', pay: 2, damage: 2 },
    runTimed: true,
    damageAtOnce: 2,
    usableFrom: ['HQ'],
    // Its HQ ability (1 meat, "Threat 3": active at threat level 3 or more, 1.17.1a, the most it can reach: threatReach)
    // is the Corp's; the 2 is on access
    corpTurnDamage: state => (threatReach(state) >= 3 ? 1 : 0),
    synergy: { gives: { damage: 1 }, when: ['threat'] },
    value: { keep: 1, upgrade: [1, 1] },
    // A trap: pay 2 on access for meat damage. Her worth is that threat on a later access, read at the grip the Runner
    // comes back with (its hand size: it draws first); the damage of an access under way, a flatline included, is the
    // access's own price (accessPrices.ts trapCost, effectValues.ts accessHit). At a hand size of 1 the flatline threat is real
    corp: state => {
      const value = Math.max(0.3, 0.5 * (damageWorth(state, 2, false, state.runner.handSizeLimit ?? 5) - 2));
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Tucana
  '34064': {
    takesFromRd: true,
    synergy: { gives: { ice: 1 }, when: ['onScore'] },
    value: { keep: 1.5, upgrade: [2, 0] },
    // Remote only: an ice found and rezzed cheaply when an agenda leaves its root
    corp: (_state, _code, { cost }) => {
      const value = Math.max(0.3, 3 - cost);
      return { keep: value, upgrade: [value, 0] };
    },
  },
  // B-1001
  '34065': {
    synergy: { wants: { tags: 1.5 } },
    value: { keep: 1.5 },
    // A tag spent to end a run elsewhere; the tag itself is the clock's (no second read). 2 and 0.5 are
    // placeholders; the stop's own price, max(0, R - the clock's price of the tag removed), is not built
    corp: (state, _code, { cost }) => ({ keep: Math.max(0.3, (state.runner.tags > 0 ? 2 : 0.5) - cost) }),
    // "Remove 1 tag: End the run. Use this ability only during a run against another server." Read by
    // corp/rez.ts STOPPER_POLICY (only on a run that would take an agenda) and by the Runner's walk (walk/stoppers.ts)
    stopper: { cost: { kind: 'removeTag', n: 1 }, effect: { kind: 'endRun' }, where: 'anotherServer' },
  },
  // Sebastião Souza Pessoa: Activist Organizer
  '34066': { usableFrom: ['HQ'], synergy: { gives: { install: 1 }, wants: { tags: 1 } } },
  // Eye for an Eye
  '34067': {
    synergy: { gives: { runs: 1, hq: 1.5, trash: 1, tags: 0.5 } },
    // A tag, 1 more HQ card
    run: (state?: GameState): RunOptions => {
      return { extraAccesses: 1, successBonus: state ? -tagCost(state) : -3 };
    },
  },
  // Privileged Access
  '34068': {
    synergy: { gives: { runs: 0.5, install: 1, tags: 0.5 }, wants: { discard: 1 }, when: ['threat'] },
    // No breach, a tag and a cheap resource from the heap
    run: (state?: GameState): RunOptions => {
      return { noBreach: true, successBonus: state ? (state.runner.heap.some(c => cardDef(c).type_code === 'resource') ? 3 : 0) - tagCost(state) : 0 };
    },
  },
  // Amanuensis
  '34069': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { tags: 1.5 } },
    value: { rig: 1.5, draws: 1 },
    // +1 MU; 2 cards when it removes a tag, after a turn ended tagged
    runner: (state, code) => perTurn(state, 0.4 * tagged(state) * counterWorthOf(state, code, 'power'), 'runner'),
    counters: { power: state => 2 * cardRate(state, 'runner', 'later') }, // 2 cards when a tag is removed
  },
  // The Wizard's Chest
  '34070': {
    takesFromRd: true,
    synergy: { gives: { install: 1 }, wants: { runs: 1.5, hq: 1, rd: 1, archives: 1 }, when: ['successfulRun'] },
    value: { rig: 0.5 },
    // Once, after all three centrals in a turn: a free install of a set-aside card
    runner: state => 4 * Math.min(1, 3 * allCentrals(state)),
  },
  // Boi-tatá
  '34071': { synergy: { gives: { breakers: 1 } } },
  // Heliamphora
  '34072': {
    usableFrom: ['HQ'],
    synergy: { gives: { virus: 1 }, wants: { archives: 1.5 } },
    value: { rig: 1 },
    // Archives cards hosted, so the Corp can't get them back
    runner: state => perTurn(state, pace().runs * pace().archivesShare * runSuccess(state, 'archives') * 0.5, 'runner'),
  },
  // Arruaceiras Crew
  '34073': {
    runFacts: { trashIce: { credits: 2, atStrength: 0 }, lowerForTrash: { strength: 2, pay: 'tag' } },
    synergy: { gives: { trash: 1 }, wants: { tags: 0.5 } },
    value: { rig: 2 },
    // A tag for -2 strength once a turn; later, a weak ice trashed outright (tagged, the tag's term is 0: not read)
    runner: (state, code, card) => perTurn(state, optionalTerm(0.3 * (2 - (tagged(state) === 1 ? 0 : 0.3 * cardTag(state, code, false, card) * (1 - tagged(state))))), 'runner') + 1.5,
  },
  // Friend of a Friend
  '34074': {
    mulliganKeep: true,
    // The hold count's click money (runnerEarnings): "[click], [trash]: Gain 9 credits and take 1 tag. Use this ability
    // only if you are not tagged." (an action, 5.2.1; its restriction gates the cost, 1.16.1c). While the Runner is
    // tagged the card pays 5, so this overstates by 4 then (and two copies read 18 for 2 clicks where they pay 14: the
    // first use tags the Runner). That errs toward "does not hold", which can cost the Corp: an unholdable staked server
    // adds nothing to the rez money kept, the scoring remote loses its reservation and agenda commits wait. Rests on how
    // rarely the card is installed while the Runner is tagged (foaf-fix count note). `once` has no reader.
    clickMoney: { clicks: 1, credits: 9, once: true },
    synergy: { gives: { econ: 2 } },
    value: { rig: 2 },
    // A click for 5 credits and a tag gone, or 9 credits for a tag
    runner: (state, code, card) => (state.runner.tags > 0 ? 5 + cardTag(state, code, true, card) - P(K.click) : optionalTerm(9 - cardTag(state, code, false, card) * 0.7 - P(K.click))),
  },
  // Manuel Lattes de Moura
  '34075': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { hq: 1, rd: 1 }, wants: { tags: 1.5 }, when: ['threat'] },
    value: { rig: 2 },
    // One more card on each HQ or R&D breach while tagged
    accessTurn: { hq: state => pace().runs * pace().hqShare * runSuccess(state, 'hq') * tagged(state) * accessWorth(state, 'any') },
    runner: state => perTurn(state, pace().runs * centralSuccess(state) * tagged(state) * accessWorth(state, 'any'), 'runner', 0, Infinity, 1, lock()),
  },
  // Meeting of Minds
  '34076': {
    mulliganKeep: true,
    synergy: { gives: { econ: 1, draw: 0.5 } },
    // Which cards it reveals (a credit each) is the prompt chain's
  },
  // Window of Opportunity
  '34077': {
    synergy: { gives: { runs: 1, install: 0.5 } },
    // A rezzed ice derezzed as the run begins, and a free-click install
    run: (): RunOptions => ({ derezOne: true, successBonus: 0 }),
    // Its install from the grip (a program or hardware) is answered before the server
    runAfterOwnPrompts: true,
  },
  // Alarm Clock
  '34078': {
    // Its "run HQ?" as the turn begins is the chain's, each answer priced with the run it begins
    // (promptOutcome.ts scoreOutcome, the walk's rest of the run from the run as it begins, its bypass the run's own)
    synergy: { gives: { runs: 1, hq: 1 } },
    value: { rig: 1.5 },
    // A free HQ run each turn, with a bypass for 2 clicks
    runner: state => perTurn(state, 0.5 * runSuccess(state, 'hq') * accessWorth(state, 'hq'), 'runner', 0, Infinity, 1, lock()),
    // "The first time you encounter a piece of ice during that run, you may spend [click][click] to bypass it."
    runFacts: { firstIce: { option: 'alarmClock', clicks: 2 } },
    // "When your turn begins, you may run HQ" (5.7.1d): the run the Corp's next-turn walk offers first
    holdFacts: { turnStartRun: { server: 'hq' } },
  },
  // Jeitinho
  '34079': {
    takesFromRd: true,
    synergy: { wants: { runs: 1.5, hq: 1, rd: 1, archives: 1 }, when: ['successfulRun', 'threat'] },
    value: { rig: 0.5 },
    // Three of these scored win the game: rare
    runner: state => 2 * allCentrals(state),
  },
  // Cupellation
  '34080': {
    synergy: { gives: { trash: 1 }, wants: { hq: 1 } },
    value: { rig: 1.5 },
    // An accessed card hosted for a credit, trashed later from HQ breaches
    runner: state => perTurn(state, pace().runs * pace().hqShare * runSuccess(state, 'hq') * 0.5, 'runner'),
  },
  // Malandragem
  '34081': {
    installLoads: { n: 2, counter: 'power' },
    mulliganKeep: true,
    synergy: { gives: { runs: 1 }, when: ['threat'] },
    value: { rig: 2 },
    // Two bypasses of small ice (or one removal at threat 4). Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: () => 2 }, // A bypass of an ice of strength 3 or less
    // "Once per turn -> ... if its strength is 3 or less, you may remove 1 hosted power counter to bypass it. Threat 4 -> ...
    // you may remove this program from the game to bypass it." The second only when the first does not apply (runBypasses)
    runFacts: {
      bypass: [
        { fits: { strengthAtMost: 3 }, cost: { counter: { kind: 'power', n: 1 }, once: { per: 'turn', flag: 'once:<instance>:0' } } },
        { when: { threatAtLeast: 4 }, cost: { removed: true } },
      ],
    },
  },
  // Physarum Entangler
  '34082': {
    synergy: { gives: { runs: 1 }, wants: { econ: 0.5 } },
    value: { rig: 1.5 },
    // Its host bypassed for a credit a subroutine (not barriers): its price has that once rezzed (iceValues.ts). In the grip
    // a flat rate a turn
    runner: (state, _code, card) => (card?.hostedOnId ? openerWorth(state, card) : perTurn(state, pace().runs * 0.3 * 1.5, 'runner', 0, 4)),
    // "Whenever you encounter host ice, if it is not a barrier, you may pay 1 credit for each subroutine it has. If you do,
    // bypass that ice. When the Corp purges virus counters, trash this program." (6.5.8a)
    // hostBypass is read by both sides: the walk, and the Runner's physarumCost (iceCosts.ts); trashedOnPurge Corp-only
    holdFacts: { hostBypass: { creditsPerSubroutine: 1, unlessSubtype: 'barrier' }, trashedOnPurge: true },
  },
  // Amelia Earhart
  '34083': {
    takesFromRd: true,
    synergy: { wants: { hq: 1, rd: 1 } },
    value: { rig: 1 },
    // After three big central runs the Corp loses 10 credits: the counters still to come, at half (the ones it holds are
    // countersWorth's on the board)
    runner: (state, code, card) => Math.max(0, 3 - (card?.tokens.power ?? 0)) * counterWorthOf(state, code, 'power') * 0.5,
    counters: { power: () => 0.8 }, // A third of a disruption
  },
  // Juli Moreira Lee
  '34084': {
    installLoads: { n: 4, counter: 'power' },
    mulliganKeep: true,
    synergy: { gives: { econ: 0.5 } },
    value: { rig: 1.5 },
    // A click back on 4 turns it uses a resource. Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: () => P(K.click) }, // A click back
  },
  // Burner
  '34085': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, hq: 1, denial: 0.5 } },
    // No breach, 2 HQ cards sent back to R&D
    run: (state?: GameState): RunOptions => {
      return { noBreach: true, successBonus: state && state.corp.hq.length > 0 ? 3 : 0 };
    },
    // Its question names the revealed card by text ("add <title> to the top or bottom of R&D?")
    promptShows: { inPlace: 'cardId' },
    promptAnswer: ask => rdPlacedAnswer(ask),
  },
  // Spree (event)
  '34086': {
    synergy: { gives: { runs: 1 }, wants: { breakers: 0.5 } },
    counters: { power: () => 0.8 }, // Moves a trojan to the attacked server
    // A plain run: moving a trojan to the attacked server is priced by its power counters
    run: (): RunOptions => ({}),
  },
  // Trick Shot (event)
  '34087': {
    takesFromRd: true,
    synergy: { gives: { runs: 1.5, rd: 1.5, econ: 0.5 } },
    counters: { credit: () => 0.9 }, // Run credits
    // 4 credits for the run, 1 more R&D card, 2 credits after
    run: (): RunOptions => {
      return { bonusCredits: 4, extraAccesses: 1, successBonus: 1.5 };
    },
  },
  // Cataloguer
  '34088': {
    installLoads: { n: 2, counter: 'power' },
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { rd: 1 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 1 },
    // Twice, an R&D run arranges the top 4 instead of breaching. Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here
    runner: () => 0,
    counters: { power: () => 1.2 }, // The top 4 of R&D arranged
    // "[click], hosted power counter: Breach R&D" (after a successful R&D run this turn), and the arrange it follows
    abilityBreach: { server: 'rd', ability: 0, counter: 'power' },
    arrangeInstead: { server: 'rd', seen: 4, counter: 'power' },
    // The 4 cards looked at, the ones already placed too (8.3.3)
    promptShows: { inPlace: 'ids' },
    promptAnswer: ask => rdPlacedAnswer(ask), // The order of the 4; its "arrange instead?" is the access answer's
  },
  // Coalescence
  '34089': {
    installLoads: { n: 2, counter: 'power' },
    mulliganKeep: true,
    synergy: { gives: { econ: 1 } },
    value: { rig: 1.5 },
    // 2 counters of 2 credits each, for a memory unit. Its counters are priced by countersWorth on the board and loadedWorth in the grip, so not here: the memory unit is left
    runner: state => -0.3 * muWorth(state),
    counters: { power: () => 2 * paidOutRate() }, // 2 credits, no click
    // "Hosted power counter: Gain 2 credits. Use this ability only during your turn."
    holdFacts: { counterCredits: { counter: 'power', credits: 2 } },
  },
  // Lobisomem (icebreaker)
  '34090': {
    installLoads: { n: 1, counter: 'power' },
    synergy: { gives: { breakers: 1 } },
    // "X credits, hosted power counter: Break X barrier subroutines."
    // "... whenever it fully breaks a code gate, place 1 power counter on this program."
    runFacts: { breaker: { breakByCounter: { kind: 'power', fits: { subtype: 'barrier' }, creditsPerSubroutine: 1 } }, fullBreakGains: { fits: { subtype: 'code gate' } } },
    counters: { power: () => 1.5 }, // Breaks barrier subroutines
  },
  // Muse
  '34091': {
    installSearch: true,
    synergy: { gives: { install: 1.5, breakers: 0.5 } },
    value: { rig: 1 },
    // The program it fetched is priced on its own; this is a memory unit. In a deck built around search cards it is taken in
    // full while it hosts a program, with nothing added for the search: what it brings is its use (searchUse.ts)
    runner: (state, _code, card) => (searchDeck(state) ? (card?.hostedCardIds.length ? -1 : -0.3) * muWorth(state) : -0.3 * muWorth(state) + 1),
  },
  // Pressure Spike
  // "Threat 4 -> 2 credits: +9 strength. Use this ability only once per run." (the flag is the script's spikeKey)
  '34092': {
    synergy: { gives: { breakers: 1 }, when: ['threat'] },
    runFacts: { breaker: { boostOnce: { strength: 9, credits: 2, when: { threatAtLeast: 4 }, once: { per: 'run', flag: 'pressure-spike:<instance>' } } } },
  },
  // "Pretty" Mary da Silva
  '34093': {
    takesFromRd: true,
    // The extra R&D card, taken when the next R&D position is worth something (as Rotary's): freeExtraAccess
    promptAnswer: ask => freeExtraAccess(ask, 'extra', () => 'rd'),
    synergy: { gives: { rd: 1 }, wants: { rd: 1 } },
    value: { rig: 2 },
    // One more R&D card when it breaches for 2 or more
    runner: state => perTurn(state, pace().runs * pace().rdShare * runSuccess(state, 'rd') * 0.4 * accessWorth(state, 'rd'), 'runner', 0, Infinity, 1, lock()),
  },
  // Ashen Epilogue
  '34094': { takesFromRd: true, synergy: { gives: { draw: 1.5 } } },
  // Valentina Ferreira Carvalho
  '34095': {
    mulliganKeep: true,
    synergy: { gives: { econ: 0.5 }, wants: { tags: 1 }, when: ['threat'] },
    value: { rig: 1 },
    // A credit when it removes tags; at threat 3, a tag or 2 credits on install
    runner: state => perTurn(state, 0.3 * tagged(state), 'runner') + (threat(state) >= 3 ? 2 : 0),
  },
  // Thunderbolt Armaments: Peace Through Power
  '34096': {
    synergy: { gives: { damage: 0.5 }, wants: { ice: 1 } },
    // "Whenever you rez a piece of AP or destroyer ice during a run, that ice gets +1 strength and gains '[subroutine] End
    // the run unless the Runner trashes 1 of their installed cards.' after its other subroutines" (9.8.3e)
    holdFacts: { rezDuringRun: { anyIce: { subtypes: ['ap', 'destroyer'], gains: 'End the run unless the Runner trashes 1 of their installed cards.' } } },
  },
  // Lightning Laboratory (agenda)
  '34097': {
    synergy: { gives: { econ: 0.5 }, when: ['onScore'] },
    counters: { agenda: () => 3 }, // Two ice rezzed free for a turn
    // "When this turn ends, derez 2 pieces of ice protecting that server" (the engine's turn flag names the server)
    holdFacts: { turnEndDerez: { count: 2, flag: 'lightning' } },
  },
  // Warm Reception
  '34098': {
    bareBonus: true,
    usableFrom: ['HQ'],
    synergy: { gives: { install: 1 } },
    value: { keep: 2 },
    // A free install each turn
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, 0.6 * P(K.click), risk) - cost) }),
  },
  // Working Prototype
  '34099': {
    synergy: { gives: { econ: 1.5 } },
    value: { keep: 2, econ: 1.5 },
    // A counter on each rez, 3 credits a counter for a click
    corp: (state, code, { cost, risk }) => {
      const keep = Math.max(0.3, 1 * counterWorthOf(state, code, 'power') + perTurn(state, pace().rezzes * counterWorthOf(state, code, 'power'), risk) - cost);
      return { keep, econ: keep };
    },
    counters: { power: () => 3 - P(K.click) }, // 3 credits for a click
  },
  // Lycian Multi-Munition
  // Its subtypes come from the Corp's choice when it rezzes it (rules 2.16.5: abilities can add subtypes); it derezzes itself when a turn ends
  '34100': {
    synergy: { gives: { ice: 1 } },
    rezEffect: true,
    // "When you rez this ice, choose 1 or more subtypes among barrier, code gate, and sentry. This ice gains the chosen
    // subtypes while it remains rezzed. When a turn ends, derez this ice." (the engine's LYCIAN_CHOICES)
    holdFacts: {
      turnEndDerezSelf: true,
      rezChoosesSubtypes: [['barrier'], ['code gate'], ['sentry'], ['barrier', 'code gate'], ['barrier', 'sentry'], ['code gate', 'sentry'], ['barrier', 'code gate', 'sentry']],
    },
  },
  // Sorocaban Blade
  '34101': { synergy: { gives: { ice: 1 } } },
  // Active Policing
  '34102': { usableFrom: ['HQ'], synergy: { gives: { install: 0.5, denial: 1 }, when: ['threat'] } },
  // Corporate Hospitality
  '34103': { printedGain: 6, usableFrom: ['Archives'], takesFromRd: true, synergy: { gives: { econ: 1.5, draw: 1 }, wants: { discard: 0.5 } } },
  // Brasília Government Grid
  '34104': {
    synergy: { wants: { ice: 1 } },
    value: { keep: 1.5, upgrade: [1.5, 1.5] },
    // +3 strength on an ice rezzed during a run here, for a derez elsewhere
    corp: (state, _code, { risk }) => {
      const value = perTurn(state, pace().rezzes * 0.3 * 1.5, risk);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // See How They Run
  '34105': { damageAtOnce: 1, synergy: { gives: { tags: 1, damage: 1 }, when: ['onScore'] } },
  // Sisyphus Protocol
  '34106': { usableFrom: ['HQ'], synergy: { wants: { ice: 1 } } },
  // Charlotte Caçador
  '34107': {
    takesFromRd: true,
    synergy: { gives: { econ: 1.5, draw: 0.5 }, wants: { advance: 1 } },
    turnIncome: { credits: (_state, card) => (card.advancementCounters > 0 ? 4 : 0), may: true }, // for a hosted counter
    value: { keep: 2, econ: 1.5, draws: 1 },
    // Each advancement counter is 4 credits and a card at the start of a turn
    corp: (_state, _code, { cost, card }) => {
      const keep = Math.max(0.3, 0.6 * (4 + card - P(K.click) - 1) - cost);
      return { keep, econ: keep };
    },
  },
  // Cohort Guidance Program
  '34108': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    placesOn: 'any',
    chainUse: true, // its mode opens its own next question (the HQ card, the Archives card): judged after it (promptChain.ts followChain)
    synergy: { gives: { econ: 0.5, draw: 0.5, advance: 0.5 }, wants: { discard: 0.5 } },
    turnIncome: { credits: state => (state.corp.hq.length > 0 ? 2 : 0), may: true }, // its first mode, for a card from HQ
    value: { keep: 2, econ: 1.5, draws: 0.5 },
    // A card swapped for 2 credits and a fresh draw each turn
    corp: (state, _code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, 0.7 * 2, risk) - cost);
      return { keep, econ: keep };
    },
  },
  // Boto
  '34109': { damageAtOnce: 2, usableFrom: ['HQ'], synergy: { gives: { ice: 1, damage: 1 }, when: ['threat'] } },
  // Cloud Eater
  '34110': { damageAtOnce: 3, synergy: { gives: { ice: 1, tags: 1, damage: 1 } } },
  // Tributary
  '34111': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { ice: 1.5, draw: 0.5 } } },
  // Bring Them Home
  '34112': { synergy: { gives: { denial: 1 }, when: ['threat'] } },
  // Kingmaking
  '34113': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { draw: 1 }, when: ['onScore'] }, scoresHqAgenda: 1 },
  // Stoke the Embers
  '34114': { placesOn: 'any', synergy: { gives: { econ: 1, advance: 1 }, when: ['onScore'] }, scoreCredits: 3 },
  // Janaína "JK" Dumont Kindelán
  '34115': {
    usableFrom: ['HQ'],
    synergy: { gives: { econ: 1.5, install: 0.5 } },
    value: { keep: 3, econ: 2.5 },
    // 3 credits a turn, taken with a click and a free install
    corp: (state, code, { cost, risk }) => {
      const keep = Math.max(0.3, perTurn(state, 3 * counterWorthOf(state, code, 'credit'), risk, 0, 3) - cost);
      return { keep, econ: keep };
    },
    counters: { credit: (_state, card) => paidOneATurn(counters(card, 'credit')) }, // Taken all at once
  },
  // Capacitor
  '34116': {
    synergy: { gives: { ice: 1, econ: 0.5 }, wants: { tags: 1 }, when: ['ifTagged'] },
    // "While the Runner is tagged, this ice gets +2 strength. Gain 1 credit for each tag the Runner has." (during a run;
    // the strength is no kind; the credits at most 10 tags, so the effect is finite at n = Infinity)
    tagUse: { from: 'run', needs: 1, spends: () => 0, does: (_state, n) => ({ corpCredits: Math.min(10, n) }) },
  },
  // Piranhas
  // "As an additional cost to rez this ice, take 1 bad publicity or remove 1 tag."
  '34117': { damageAtOnce: 1, takesFromRd: true, synergy: { gives: { ice: 1, damage: 0.5, draw: 0.5 }, wants: { tags: 0.5 } }, holdFacts: { rezBadPublicityOrTag: true } },
  // Seraph
  '34118': {
    damageAtOnce: 2,
    synergy: { gives: { ice: 1, damage: 1, tags: 1, denial: 1 } },
    // "When the Runner encounters this ice, they lose 3 [credit] unless they suffer 2 net damage or take 1 tag" (the Runner's choice)
    // Corp-only (the walk): the Runner's price reads no encounter toll but Funhouse's
    holdFacts: { encounter: { toll: { loses: 3 }, unless: { netDamage: 2, tags: 1 } } },
  },
  // Sudden Commandment
  // Sudden Commandment: a click for 3 credits at threat 3 (an upper bound)
  '34119': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { draw: 1, operations: 1 }, when: ['threat'] }, clicksGiven: 1 },
  // The Holo Man
  '34120': {
    usableFrom: ['HQ'],
    placesOn: 'any',
    movesItself: true, // moves itself to the root of another server
    // The Holo Man: 2, or 3 with no install from HQ this turn
    placesCounters: () => 3,
    synergy: { gives: { advance: 1.5 } },
    value: { keep: 2, upgrade: [3, 1] },
    // Advancement counters for a click and 4 credits, at their best place (keptCountersWorth); moves each turn
    corp: (state, code, { cost }) => {
      const remote = Math.max(0.3, keptCountersWorth(state, code) - 4 + 2 - cost);
      return { keep: remote, upgrade: [remote, 0.5] };
    },
  },
  // Nuvem SA: Law of the Land
  '34121': { takesFromRd: true, synergy: { gives: { econ: 1 }, wants: { operations: 1 } } },
  // Eminent Domain
  '34122': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { install: 1 }, when: ['onScore'] } },
  // The Basalt Spire (agenda)
  '34123': {
    usableFrom: ['Archives'],
    takesFromRd: true,
    synergy: { wants: { discard: 1 }, when: ['onScore'] },
    counters: { agenda: state => 0.6 * cardRate(state, 'corp', 'later') + 0.5 }, // A card back from Archives
  },
  // Hearts and Minds
  '34124': {
    bareBonus: true,
    placesOn: 'advanceable',
    synergy: { gives: { advance: 1 } },
    value: { keep: 1.5 },
    // Advancement counters moved each turn, one more if unprotected
    corp: (state, code, { cost, risk }) => {
      const bare = Object.values(state.corp.servers).some(s => s.root.some(c => c.cardCode === code) && s.ice.length === 0) ? 0.5 : 0.1;
      return { keep: Math.max(0.3, perTurn(state, 0.3 + bare * RATES.advancement, risk) - cost) };
    },
  },
  // Descent
  '34125': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { ice: 1, draw: 0.5 } } },
  // Hammer
  '34126': { synergy: { gives: { ice: 1, tags: 0.5 } } },
  // Logjam
  '34127': { placesOn: 'ice', synergy: { gives: { ice: 1, econ: 0.5 }, wants: { advance: 1, discard: 0.5 } }, rezEffect: true },
  // Business As Usual
  // Business As Usual: 1 on each of up to 2
  '34128': { placesOn: 'advanceable', synergy: { gives: { advance: 1 }, when: ['threat'] }, placesCounters: () => 2 },
  // Isaac Liberdade
  '34129': {
    onIce: true,
    placesOn: 'ice',
    movesItself: true, // moves itself to the root of another server
    synergy: { gives: { ice: 0.5 }, wants: { advance: 1 } },
    value: { keep: 1.5, upgrade: [1.5, 1.5] },
    // +2 strength on advanced ice here
    corp: (state, _code, { cost }) => {
      const advanced = Math.min(1, 4 * deckShare(state, 'corp', /advance/i));
      const value = Math.max(0.3, 1 + 2 * advanced - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // The Powers That Be
  '34130': {
    usableFrom: ['HQ'],
    synergy: { gives: { install: 1 }, when: ['onScore'] },
    value: { keep: 2 },
    // A free install on each agenda scored
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, 0.17 * (P(K.click) + 2), risk) - cost) }),
  },
};
