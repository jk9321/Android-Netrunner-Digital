import { cardDef, type CardInstance, type GameState } from '../../core';
import { certainHandCards } from '../../core/engine/helpers';
import { cardRate } from '../valueModel';
import { actingSide } from '../synergy';
import { accessWorth, perTurn, turnsToUpkeep } from '../effectValues';
import { coreStep, damageCardsAfterClock, damageWorth } from '../damageClock';
import type { RunOptions, RunnerMemory } from '../runs';
import { runnerPorts } from '../runnerPorts';
import { CardAI } from './types';

/**
 * What the AI knows about each Uprising card's worth, one entry per card (see ./types.ts; docs/new-card-set.md
 * RULE-SET-STEP-4). New-set cards get rough values in the shape of the older sets' entries (named guesses, owned by the
 * learned rounds, RULE-NUMBERS-SWITCHES); the card's facts (what it pays, gives, gains) are stated where a reader takes
 * them. Lockdowns are rules 3.5.1c; psi games 10.1.4 (as the Runner's run model meets them, a coin it may lose).
 */

/** A companion's turn: 1 credit placed as the turn begins, spent on one kind of play (a rough guess, new-set rule). */
const COMPANION_SPEND = 0.8;
/** Share of the Runner's turns a once-a-turn rider keyed to a kind of play pays (a rough guess, new-set rule). */
const SOME_TURNS = 0.4;
/** Credits' worth of an ice encountered once more (Ganked!: a rough guess, new-set rule). */
const REENCOUNTER = 2;

/**
 * A companion other than Keiko installed or in the grip (Keiko's credit), the grip as the deciding side knows it: the Corp reads only
 * the grip cards it surely knows (certainHandCards; rules 10.2.2a).
 */
function otherCompanion(state: GameState): boolean {
  const companion = (c: CardInstance) => c.cardCode !== '26070' && /\bcompanion\b/i.test(cardDef(c).keywords ?? '');
  const { programs, hardware, resources } = state.runner.rig;
  if ([...programs, ...hardware, ...resources].some(companion)) return true;
  const grip = actingSide() === 'corp' ? certainHandCards(state, 'runner') : state.runner.grip;
  return grip.some(companion);
}

export const UPRISING: Record<string, CardAI> = {
  // ---- Runner ----
  // Hoshiko Shiro: Untold Protagonist (2 credits and a flip on a turn with an access; flipped, a card and a credit less a turn)
  '26066': { takesFromRd: true, mulliganKeep: true, synergy: { gives: { econ: 0.5, draw: 0.5 }, wants: { runs: 1 } } },
  // Moshing: 3 grip cards trashed for 3 credits and 3 cards
  '26067': { printedGain: 3, takesFromRd: true, mulliganKeep: true, synergy: { gives: { econ: 1, draw: 1, discard: 1 } } },
  // Devil Charm: removed from the game as an ice is encountered: -6 strength for the run (not a break plan's lowering: the
  // hand-off's follow-up)
  '26068': {
    synergy: { gives: { breakers: 0.5 } },
    value: { rig: 1 },
    // One use: about two boosts saved
    runner: () => 2,
  },
  // Gachapon: trashed to install a program or virtual resource from the top 6 of the stack, 2 less
  '26069': {
    synergy: { gives: { install: 1 } },
    value: { rig: 1 },
    runner: state => cardRate(state, 'runner', 'now') + 1,
  },
  // Keiko: +2 MU; a credit the first time each turn another companion is installed or spends its credits (a companion's
  // turn, COMPANION_SPEND, while one is installed or held)
  '26070': {
    mulliganKeep: true,
    synergy: { gives: { econ: 0.5 } },
    value: { rig: 2.5 },
    runner: state => (otherCompanion(state) ? perTurn(state, COMPANION_SPEND, 'runner') : 0),
  },
  // Odore (icebreaker): 2 credits break any number of sentry subroutines; 0 credits break 1 with 3 virtual resources
  // installed (the script's altBreak, read by the break plans)
  '26071': { synergy: { gives: { breakers: 1 } } },
  // Mystic Maemi: a credit on itself as the turn begins and on each steal, spent on events; 3 hosted cost a card or itself
  '26072': {
    synergy: { gives: { econ: 1 } },
    value: { rig: 1.5 },
    runner: (state, _code, card) => perTurn(state, COMPANION_SPEND, 'runner', 0, turnsToUpkeep(card)),
    counters: { credit: () => COMPANION_SPEND }, // An event's credit
  },
  // Paladin Poemu: a credit on itself as the turn begins and on each steal, spent on installs; 3 hosted trash an installed card
  '26073': {
    synergy: { gives: { econ: 1, install: 0.5 } },
    value: { rig: 1.5 },
    runner: (state, _code, card) => perTurn(state, COMPANION_SPEND, 'runner', 0, turnsToUpkeep(card)),
    counters: { credit: () => COMPANION_SPEND }, // An install's credit
  },
  // Bravado: run a server protected by ice; when that run ends, 6 credits plus 1 for each ice passed
  '26074': {
    mulliganKeep: true,
    synergy: { gives: { runs: 1, econ: 2 } },
    // Successful or not (RunOptions.endCredits); the ice passed taken as one
    run: (): RunOptions => ({ endCredits: 7 }),
  },
  // Boomerang: "[trash]: Break up to 2 subroutines", only during encounters with the ice chosen as it was installed
  // (the walk's break source and the ice's credit need). The ice it chooses is read from the walk (boomerangIce); its
  // board worth is a flat 2 while it has an ice to break at, 0 once that ice is gone (the engine clears the choice)
  '26075': {
    synergy: { gives: { breakers: 0.5 } },
    runFacts: { cardBreaks: { per: 2, pay: 'trash', chosenIce: true } },
    promptAnswer: ({ state, side, prompt, memory }) => {
      if (side !== 'runner' || prompt.kind !== 'effect_cards') return undefined;
      // "If [the run] was successful, you may shuffle 1 copy of Boomerang from your heap into your stack": a free card back
      if (prompt.source.step === 'again') return { kind: 'effect_cards', cardInstanceIds: prompt.candidateIds.slice(0, 1) };
      const ice = prompt.source.step === 'target' ? boomerangIce(state, prompt.source.instanceId, prompt.candidateIds, memory) : undefined;
      return ice ? { kind: 'effect_cards', cardInstanceIds: [ice] } : undefined;
    },
    value: { rig: 1 },
    runner: (_state, _code, card) => (card && !card.chosenCardId ? 0 : 2),
  },
  // Mu Safecracker: an HQ access for 1, an R&D access for 2, paid only with stealth credits
  '26076': {
    takesFromRd: true,
    synergy: { gives: { hq: 0.5, rd: 0.5 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 1.5 },
    runner: state => perTurn(state, 0.3 * accessWorth(state, 'any'), 'runner'),
  },
  // Prognostic Q-Loop: looks at the top 2 as the first run begins; 1 credit, once a turn: install the top card if it fits
  '26077': {
    synergy: { gives: { install: 0.5, draw: 0.5 } },
    // its install prompt shows the revealed top card of the stack
    promptShows: { stackTop: true },
    value: { rig: 1 },
    runner: state => perTurn(state, 0.3 * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Swift: +1 MU; a click the first time each turn a run event is played
  '26078': {
    synergy: { gives: { runs: 1 } },
    value: { rig: 2 },
    runner: state => perTurn(state, SOME_TURNS * 2, 'runner'),
  },
  // Afterimage (icebreaker): its strength bought only with stealth credits (the script's boostStealthOnly, read by the
  // break plans); its sentry bypass for 2 stealth credits is not planned (the hand-off's follow-up)
  '26079': { synergy: { gives: { breakers: 1 } } },
  // Makler (icebreaker): a credit the first time each turn it fully breaks an ice
  '26080': { mulliganKeep: true, synergy: { gives: { breakers: 1, econ: 0.3 } } },
  // Penumbral Toolkit: 4 stealth credits spent during runs (2 less to install after an HQ run)
  '26081': {
    installLoads: { n: 4, counter: 'credit' },
    mulliganKeep: true,
    synergy: { gives: { econ: 1, runs: 0.5 }, when: ['successfulRun'] },
    value: { rig: 2 },
    // Its credits are priced by countersWorth on the board and loadedWorth in the grip (R-143), so not here
    runner: () => 0,
    counters: { credit: () => 0.9 }, // Run credits
  },
  // The Back: a power counter the first time each turn hardware is used in a run; removed to shuffle trash-ability cards back
  '26082': {
    synergy: { gives: { draw: 0.5 } },
    value: { rig: 0.5 },
    runner: () => 0.5,
    counters: { power: state => 2 * cardRate(state, 'runner', 'later') }, // Two heap cards back
  },
  // Harmony AR Therapy: up to 5 heap cards shuffled back into the stack
  '26083': { synergy: { gives: { draw: 1 }, wants: { discard: 1 } } },
  // Aniccam: +1 MU; a card the first time each turn an event is trashed
  '26084': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { discard: 0.5 } },
    value: { rig: 2 },
    runner: state => perTurn(state, SOME_TURNS * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Simulchip: trashed (and an installed program) to install a program from the heap, 3 less
  '26085': {
    synergy: { gives: { install: 1 }, wants: { discard: 0.5 } },
    value: { rig: 1 },
    runner: () => 2,
  },
  // Cordyceps: 2 virus counters; once a turn after a successful central run, one swaps 2 ice
  '26086': {
    installLoads: { n: 2, counter: 'virus' },
    synergy: { gives: { virus: 1, denial: 0.5 }, when: ['successfulRun'] },
    value: { rig: 1 },
    runner: () => 0,
    counters: { virus: () => 1 }, // An ice moved off a central
  },
  // Euler (icebreaker): 0 credits break 1 code gate subroutine the turn it is installed (the script's altBreak)
  '26087': { synergy: { gives: { breakers: 1 } } },
  // Mantle: 1 recurring stealth credit for hardware and programs
  '26088': {
    synergy: { gives: { econ: 1 } },
    value: { rig: 1.5 },
    runner: state => perTurn(state, 0.9, 'runner'),
    programRunCredits: true, // R-284: its recurring credit pays programs' (and hardware's) costs, no run cost besides
  },
  // Penrose (icebreaker): code gates; barriers too the turn it is installed (the script's alsoBreaks); strength bought only
  // with stealth credits (boostStealthOnly)
  '26089': { synergy: { gives: { breakers: 1 } } },
  // Self-modifying Code: 2 credits and trashed to find and install a program
  '26090': {
    synergy: { gives: { install: 1 } },
    value: { rig: 1 },
    runner: state => cardRate(state, 'runner', 'now'),
  },
  // Cybertrooper Talut: +1 link (the engine's link, read by traces); +2 strength for the turn on each non-AI breaker installed
  '26091': {
    synergy: { gives: { breakers: 0.5 } },
    value: { rig: 1.5 },
    runner: () => 1.5,
  },
  // Paule's Café: hosts programs and hardware from the grip; 1 credit installs one, less for each unique connection
  '26092': {
    synergy: { gives: { install: 0.5 } },
    value: { rig: 1 },
    runner: () => 1,
    playsHosted: true, // its hosted cards are installed from it
  },
  // Buffer Drive: the first trash from the grip or stack each turn may go to the stack's bottom; removed for a heap card back
  '26093': {
    synergy: { gives: { draw: 0.5 }, wants: { damage: 0.5 } },
    value: { rig: 1.5 },
    runner: state => perTurn(state, 0.3 * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // Daily Casts: 8 credits loaded, 2 taken as each turn begins
  '26094': {
    installLoads: { n: 8, counter: 'credit' },
    mulliganKeep: true,
    turnIncome: { credits: 2, hosted: true }, // When your turn begins, take 2 credits from this resource
    synergy: { gives: { econ: 1.5 } },
    profile: { load: 8, pay: 2, every: 'turn', perTurn: 1 }, // Daily Casts; priced by its payouts (runnerCardValue)
  },
  // DreamNet: a card on the first successful run each turn, and a credit with 2 link or a digital identity
  '26095': {
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { draw: 1, econ: 0.3 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 2 },
    runner: state => perTurn(state, 0.6 * cardRate(state, 'runner', 'later'), 'runner'),
  },

  // ---- Corp ----
  // Megaprix Qualifier: an agenda counter as it is scored with another copy in a score area, worth 1 more point with it
  // (scoredPoints, read by the Corp's win counts)
  '26096': {
    synergy: { gives: { advance: 0.5 }, when: ['onScore'] },
    scoredPoints: (state, card) => 1 + ([...state.corp.scoreArea, ...state.runner.scoreArea].some(c => c.cardCode === '26096' && c.instanceId !== card.instanceId) ? 1 : 0),
  },
  // Project Vacheron: stolen from anywhere but Archives, worth 0 points until its 4 counters are gone (stolenPoints)
  '26097': { synergy: { gives: { denial: 1 } }, stolenPoints: 0 },
  // Bass CH1R180G4: [click] and trashed for 2 clicks
  '26098': {
    synergy: { gives: { bioroid: 0.5 } },
    clicksGiven: 1,
    value: { keep: 1 },
    corp: (_state, _code, { cost }) => ({ keep: Math.max(0.3, 1.5 - cost) }),
  },
  // Cerebral Overwriter: advanceable; on access, 3 credits for X core damage (X: its advancement counters)
  '26099': {
    accessHit: { where: 'installed', pay: 3, perCounter: 'coreX' },
    runTimed: true,
    synergy: { gives: { damage: 1.5, advance: 0.5 } },
    value: { keep: 1.5 },
    corp: (state, _code, { cost }) => ({ keep: Math.max(0.3, 0.5 * (damageWorth(state, 1) + coreStep(state, 1, state.runner.grip.length - 1)) - cost) }),
    placedCounter: state => damageWorth(state, 1) + coreStep(state, 1, state.runner.grip.length - 1), // A core damage on access
  },
  // Vaporframe Fabricator: once a turn, a click installs a card from HQ for free; one more as the Runner trashes it
  '26100': {
    usableFrom: ['HQ'],
    synergy: { gives: { install: 1.5 } },
    value: { keep: 2 },
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, 1, risk) - cost) }),
  },
  // Drafter
  '26101': { usableFrom: ['Archives'], synergy: { gives: { ice: 1, install: 0.5 } } },
  // Týr (bioroid: the Runner's click break, rules 9.3.6; each one gives the Corp a click next turn)
  '26102': { printedGain: 3, damageAtOnce: 2, synergy: { gives: { ice: 1, damage: 1.5, bioroid: 1 } } },
  // NEXT Activation Command: lockdown; each ice +2 strength (the engine's strength), only icebreakers break (breakRoom)
  '26103': { synergy: { gives: { ice: 1, denial: 1 } } },
  // Scapenet: after a successful run last turn, Trace[7] to remove a chip or virtual card from the game
  '26104': { synergy: { gives: { denial: 1 }, when: ['successfulRun'] } },
  // Tranquility Home Grid: 2 credits or a card the first time each turn a card is installed in its root
  '26105': {
    takesFromRd: true,
    synergy: { gives: { econ: 1, draw: 0.5 } },
    value: { keep: 2, upgrade: [2, 0] },
    corp: (state, _code, { cost, risk }) => {
      const remote = Math.max(0.3, perTurn(state, 0.5 * 2, risk) - cost);
      return { keep: remote, upgrade: [remote, 0] };
    },
  },
  // Flower Sermon: 5 agenda counters as it is scored; one a turn: R&D's top revealed, 2 drawn, 1 back on top
  '26106': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { draw: 1.5 }, when: ['onScore'] },
    counters: { agenda: state => cardRate(state, 'corp', 'later') }, // A card sculpted
  },
  // Prāna Condenser: prevents 1 of the Corp's own net damage for a power counter and 3 credits; [click][click] and trashed
  // for 1 net damage a counter
  '26107': {
    damageAtOnce: 1,
    synergy: { gives: { econ: 1, damage: 0.5 }, wants: { damage: 1 } },
    value: { keep: 1.5 },
    corp: (_state, _code, { cost }) => ({ keep: Math.max(0.3, 2 - cost) }),
    // A net damage on its trash; where the damage clock reads it (boardDamage below reads the counters), its card only
    counters: { power: (state, _card, clockReads) => (clockReads ? damageCardsAfterClock(state, 1) : damageWorth(state, 1)) },
    // "[click][click], [trash]: Do 1 net damage for each hosted power counter": the most hosted on one installed copy
    corpTurnDamage: state => Math.max(0, ...Object.values(state.corp.servers).flatMap(s => s.root).filter(c => c.cardCode === '26107').map(c => c.tokens.power ?? 0)),
    boardDamage: (_state, card) => [{ damage: card.tokens.power ?? 0, clicks: 2 }],
  },
  // Engram Flush
  '26108': { synergy: { gives: { ice: 1, denial: 1 } } },
  // Konjin: a psi game as it is encountered; on differing bids, another rezzed ice of the Corp's choice is encountered
  // (its subroutines are priced by plannedSubroutines: the Corp's pick)
  '26109': { synergy: { gives: { ice: 1 } } },
  // Hyoubu Precog Manifold: lockdown; a psi game on each successful run on the chosen server, ending the run on differing bids
  '26110': { synergy: { gives: { denial: 1 }, when: ['successfulRun'] } },
  // Kakurenbo: HQ trashed into Archives, one card installed from there with 2 advancement counters
  // Kakurenbo: 2 on the card it installs from Archives
  '26111': { usableFrom: ['HQ', 'Archives'], placesOn: 'any', synergy: { gives: { advance: 2, discard: 1 } }, placesCounters: () => 2 },
  // La Costa Grid: an advancement counter on a card in its root as each Corp turn begins
  '26112': {
    placesOn: 'any',
    synergy: { gives: { advance: 1.5 } },
    // "When your turn begins, place 1 advancement counter on a card in the root of this server"
    placesAdvancement: { when: 'turnStart' },
    value: { keep: 2, upgrade: [2.5, 0] },
    corp: (_state, _code, { cost }) => {
      const remote = Math.max(0.3, 2.5 - cost);
      return { keep: remote, upgrade: [remote, 0] };
    },
  },
  // GameNET: Where Dreams are Real (a credit when a Corp card makes the Runner spend or lose credits in a run)
  '26113': { synergy: { gives: { econ: 1 }, wants: { denial: 1 } } },
  // Bellona: 5 credits to steal (the engine's stealCost), 5 credits as it is scored
  '26114': { synergy: { gives: { econ: 1.5, denial: 1 }, when: ['onScore'] }, scoreCredits: 5 },
  // F2P: 2 credits break a subroutine, only while untagged (the ice's own break, IceScript.ownBreakBlocked)
  '26115': { synergy: { gives: { ice: 1, tags: 1 } } },
  // Gold Farmer: the Runner loses a credit for each printed subroutine it breaks (holdFacts.breakLoses)
  '26116': {
    synergy: { gives: { ice: 1, denial: 1 } },
    // "Whenever the Runner breaks a printed subroutine on this ice, they lose 1 [credit]."
    holdFacts: { breakLoses: 1 },
  },
  // Digital Rights Management: an agenda from R&D to HQ, a card installed; no score this turn
  '26117': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { install: 1, advance: 0.5 }, when: ['successfulRun'] } },
  // SYNC Rerouting: lockdown; a tag on each run begun unless the Runner pays 4
  '26118': { synergy: { gives: { tags: 1, denial: 1 } } },
  // Ganked!: on access, trashed to make the Runner encounter a rezzed ice protecting its server
  '26119': {
    runTimed: true,
    takesFromRd: true,
    synergy: { gives: { denial: 1 } },
    value: { keep: 1, upgrade: [1, 1.5] },
    // An ice's subroutines met once more, on the access it springs on
    corp: (_state, _code, { cost }) => {
      const value = Math.max(0.3, REENCOUNTER - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Earth Station: SEA Headquarters (1 credit to run HQ; flipped, 6 to run a remote: the engine's additional run cost)
  '26120': { synergy: { gives: { denial: 1 }, when: ['successfulRun'] } },
  // Transport Monopoly: 2 agenda counters as it is scored; one, during a run: the run cannot be declared successful
  '26121': {
    synergy: { gives: { denial: 1 }, when: ['onScore'] },
    stopper: { cost: { kind: 'counter', counter: 'agenda', n: 1 }, effect: { kind: 'endRun' }, where: 'any' },
  },
  // Wall to Wall: as the Corp's turn begins, a card, a credit or an advancement counter on ice (all 3 with no other rezzed asset)
  '26122': {
    takesFromRd: true,
    placesOn: 'ice',
    synergy: { gives: { econ: 0.5, draw: 0.5, advance: 0.5 } },
    turnIncome: { credits: 1, may: true }, // one of its modes, the Corp's pick
    value: { keep: 2 },
    corp: (state, _code, { cost, risk }) => ({ keep: Math.max(0.3, perTurn(state, 1.5, risk) - cost) }),
  },
  // Akhet (advanceable; at 3 counters +3 strength and 1 printed subroutine broken an encounter: the engine's restriction)
  '26123': { placesOn: 'any', placesAdvancement: { when: 'subroutine' }, synergy: { gives: { ice: 1, econ: 0.5 }, wants: { advance: 1 } } },
  // Colossus (advanceable; +1 strength a counter: the engine's strength). At 3 or more hosted advancement counters its
  // subroutines give 2 tags and trash a program and a resource
  '26124': {
    synergy: { gives: { ice: 1, tags: 1 }, wants: { advance: 1 } },
    subroutinesAtCounters: { atLeast: 3, labels: ['Give the Runner 2 tags.', 'Trash 1 installed program. Trash 1 installed resource.'] },
  },
  // Winchester (traces; on HQ a third: Trace[3] end the run)
  '26125': { synergy: { gives: { ice: 1, denial: 1 } } },
  // Argus Crackdown: lockdown; 2 meat damage on each successful run on a server protected by ice
  '26126': {
    damageAtOnce: 2,
    synergy: { gives: { damage: 1.5 }, when: ['successfulRun'] },
    // On the Runner's successful runs only: none on the Corp's turn
    corpTurnDamage: 0,
    successRunDamage: { n: 2, type: 'meat' },
  },
  // Cayambe Grid: an advancement counter on its server's ice as each Corp turn begins; the approach ends the run unless the
  // Runner pays 2 for each advanced ice there
  '26127': {
    runTimed: true,
    placesOn: 'ice',
    synergy: { gives: { advance: 1, denial: 1 } },
    value: { keep: 2, upgrade: [2.5, 2] },
    corp: (_state, _code, { cost }) => {
      const value = Math.max(0.3, 3 - cost);
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Cyberdex Sandbox: 4 credits the first time each turn the Corp purges; may purge as it is scored
  '26128': { synergy: { gives: { econ: 1 }, when: ['onScore'] } },
  // False Lead: forfeited, the Runner loses 2 clicks (if it has 2)
  '26129': { synergy: { gives: { denial: 1 } } },
  // NAPD Cordon: lockdown; 4 credits plus 2 an advancement counter to steal (the engine's stealCost)
  '26130': { synergy: { gives: { denial: 1.5 } } },
};

/**
 * Boomerang's ice ("choose 1 installed piece of ice"): of the ice the Runner has seen (rezzed, or named in its memory;
 * rule 10.2.2a: unseen ice is not aimed at in this version), the one whose choice leaves the best run on its own server,
 * by the walk (runnerPorts.runWorth on the board with the choice made). Boomerang breaks only at the chosen ice, so the
 * runs on every other server are the same whichever ice is chosen, and the best run on the board is the best of these.
 * None seen: undefined, the prompt's default answer.
 */
function boomerangIce(state: GameState, boomerang: string, candidates: string[], memory: RunnerMemory | undefined): string | undefined {
  let best: { id?: string; worth: number } = { worth: -Infinity };
  for (const server of Object.values(state.corp.servers)) {
    for (const c of server.ice) {
      if (!candidates.includes(c.instanceId) || !(c.isRezzed || memory?.has(c.instanceId))) continue;
      const hardware = state.runner.rig.hardware.map(h => (h.instanceId === boomerang ? { ...h, chosenCardId: c.instanceId } : h));
      const board: GameState = { ...state, pendingPrompts: [], runner: { ...state.runner, rig: { ...state.runner.rig, hardware } } };
      const worth = runnerPorts.runWorth(board, server.id, { memory });
      if (worth > best.worth) best = { id: c.instanceId, worth };
    }
  }
  return best.id;
}
