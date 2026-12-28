import { cardDef, CardInstance, GameState } from '../../core';
import { counters } from '../../core/engine/cardEffects';
import { isIcebreaker } from '../../core/engine/ice';

import { corpKeepValue } from '../cardValues';
import { mean, paidOneATurn, paidOutRate, recurring } from '../counterValues';
import { actingSide } from '../synergy';
import { cardRate, handFilter, pointValue, sideCards, lock, perTurn } from '../valueModel';
import { PRINCIPIA, principiaFuel } from '../cardPlans';
import { accessWorth, anySuccess, counterWorthOf, pace, pettyCashReplay, placedCounterWorth } from '../effectValues';
import { damageWorth, ranSuccessfully, scoreHitAfterClock, threatReach } from '../damageClock';
import type { RunOptions } from '../runs';
import { tagCost } from '../subroutineCosts';
import { CardAI } from './types';
import { P, runnerFrame } from '../pricing';
import { K } from '../params';

/**
 * What the AI knows about each Elevation card's worth, one entry per card
 * (see ./types.ts). Adding a set: a file like this one, joined in ./index.ts.
 */

/** Mahkota Langit Grid: the rez costs still to pay in its server. */
function mahkotaCredit(state: GameState, card: CardInstance): number {
  const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId));
  const unrezzed = server ? [...server.ice, ...server.root].filter(c => !c.isRezzed && c.instanceId !== card.instanceId) : [];
  const owed = unrezzed.reduce((n, c) => n + (cardDef(c).cost ?? 0), 0);
  // No server yet (in hand): the ice and assets the deck puts behind a scoring remote
  return recurring(server ? owed : 2);
}

/** Azimat: the trash costs the Runner pays in a turn, from the Corp's decklist. */
function azimatCredit(state: GameState): number {
  const costs = sideCards(state, 'corp').map(c => cardDef(c).trash_cost).filter((t): t is number => typeof t === 'number');
  return recurring(pace().paidTrashes * mean(costs, 3));
}

/** Side Hustle: one a run until 6, then all taken with a card; each waits for the rest. */
function sideHustleCredit(state: GameState, card: CardInstance): number {
  const turnsToFill = Math.max(0, 6 - counters(card, 'credit')) / pace().runs;
  return P(K.payoutClickWait) ** turnsToFill + cardRate(state, 'runner', 'later') / 6;
}

/** Hantu: +2 strength when a sentry is stronger than it, else spare. */
function hantuVirus(state: GameState, card: CardInstance): number {
  const strength = cardDef(card).strength ?? 0;
  const sentries = Object.values(state.corp.servers).flatMap(s => s.ice).filter(i => i.isRezzed && /sentry/i.test(cardDef(i).keywords ?? ''));
  return sentries.some(i => (cardDef(i).strength ?? 0) > strength) ? 2 * 0.5 : 0.5; // A boost of 2, at about half a credit per point (rig average)
}

/** Phật Gioan Baotixita: a net damage when an agenda is scored or stolen, most turns; the next Corp turn's flatline step is the damage clock's. */
const gioanPower = (state: GameState): number => Math.min(1, 2 * pace().agendaEvents) * scoreHitAfterClock(state, 1);

/** AU Co.: 2 counters look at 3 cards, keep 2: two cards drawn and a filter. */
const auCoPower = (state: GameState): number => (2 * cardRate(state, 'corp', 'later') + handFilter()) / 2;

/** Facedown Archives as the pricing side sees it: the Runner can't see those cards. */
const corpArchivesHidden = (state: GameState): CardInstance[] => (actingSide() === 'runner' ? [] : state.corp.archives.faceDown);

/** Project Ingatan: install the best card in Archives for nothing (a click and its install cost saved). */
function ingatanAgenda(state: GameState): number {
  const archived = [...state.corp.archives.faceUp, ...corpArchivesHidden(state)].filter(c => cardDef(c).type_code !== 'operation' && cardDef(c).type_code !== 'agenda');
  const worth = archived.map(c => (cardDef(c).type_code === 'ice' ? P(K.ice) : corpKeepValue(c.cardCode, state)));
  return P(K.click) * (archived.length ? 1 : 0.5) + (worth.length ? Math.max(...worth) : 0);
}

/**
 * Sericulture Expansion: 2 advancement counters on the installed card they are worth most on (placedCounterWorth; ice by
 * its owner's step; root cards only in the Runner's frames, pricing.ts runnerFrame), 0 with none worth anything. Named residual: a card installed on a later turn is not priced.
 */
function sericultureAgenda(state: GameState): number {
  const cards = Object.values(state.corp.servers).flatMap(s => (runnerFrame() ? s.root : [...s.root, ...s.ice]));
  return Math.max(0, ...cards.map(c => placedCounterWorth(state, c, 2)));
}

/** A Dividends agenda's hosted counters are used one a discard phase (each card's text): each `worth` waits its turn. */
const onePerTurn = (worth: number, card: CardInstance): number => worth * paidOneATurn(counters(card, 'agenda'));

/**
 * Embedded Reporting: 0 until the board can price a known top card of R&D. Its use puts a money
 * operation on top, which the board doesn't hold, so a priced counter is bought and never cashed. The formula for then:
 * the best money operation left in R&D as the next draw, over an average draw.
 */
const embeddedAgenda = (): number => 0;

/** Off the Books: any card from R&D, installed for nothing: a card, a click, and the install it saves. */
function offTheBooksAgenda(state: GameState): number {
  const installs = state.corp.rd.filter(c => ['asset', 'upgrade', 'ice'].includes(cardDef(c).type_code ?? ''));
  return cardRate(state, 'corp', 'later') + P(K.click) + mean(installs.map(c => (cardDef(c).type_code === 'ice' ? 1 : 0)), 0.5);
}

/** Next Big Thing: a click for 4 cards, any shuffled back: new cards in the hand's free space, the rest swapped for its worst cards. */
function nextBigThingAgenda(state: GameState): number {
  const space = Math.min(4, Math.max(0, state.corp.handSizeLimit - state.corp.hq.length));
  const card = cardRate(state, 'corp', 'later');
  return space * card + (4 - space) * 0.5 * card - P(K.click);
}

/** Proprionegation: once, a run on a scoring server sent to Archives: the steal it stops. */
function proprionegationAgenda(state: GameState): number {
  const typical = 2;
  return pace().remoteShare * (pointValue(state.runner.score + typical) - pointValue(state.runner.score)) * 0.5;
}

/**
 * Devadatta Drone: one more card on an R&D breach. A counter pays only on the NEXT R&D breach, so it is worth the access
 * on the turn that breach comes: each turn the Runner breaches R&D with p = PACE runs x R&D share x success, the first
 * breach comes on turn t with p(1-p)^(t-1), paid at perTurn's turn discount (the Runner's payout risk), over the turns
 * left. At most one access by construction (priced as an access next turn, a
 * counter would be worth more than the access it buys at the breach, so the Drone would never be used).
 */
const devadattaPower = (state: GameState): number => {
  const p = pace().runs * pace().rdShare * pace().success;
  return perTurn(state, p * accessWorth(state, 'rd'), 'runner', 0, Infinity, 1, 1 - p);
};

/** Cacophony: 2 counters sabotage 3, the Corp picking its worst cards. */
const cacophonyPower = (state: GameState): number => (3 * 0.5 * cardRate(state, 'corp', 'now')) / 2;

/** Average net credits of a transaction operation in the Corp's deck (Plutus replays them). */
function transactionGain(state: GameState): number {
  const ops = state.corp.archives.faceUp.concat(corpArchivesHidden(state)).filter(c => /transaction/i.test(cardDef(c).keywords ?? ''));
  const gains = ops.map(c => {
    const gain = (cardDef(c).stripped_text ?? '').match(/Gain (\d+) credits/i);
    return gain ? Number(gain[1]) - (cardDef(c).cost ?? 0) : 0;
  });
  return gains.length ? gains.reduce((a, b) => a + b, 0) / gains.length : 0;
}

/** IP Enforcement's agenda: one in the Runner's score area with printed points X, 1 <= X <= n (the engine's ipTargets,
 * core/scripts/elevation/corp/operations.ts), the most points, then the lowest printed requirement. Public: the score area. */
function ipPick(state: GameState, n: number): { points: number; cost: number } | undefined {
  let best: { points: number; cost: number } | undefined;
  for (const a of state.runner.scoreArea) {
    const def = cardDef(a);
    const points = def.agenda_points ?? 0;
    const cost = def.advancement_cost ?? 0;
    if (points < 1 || points > n) continue;
    if (!best || points > best.points || (points === best.points && cost < best.cost)) best = { points, cost };
  }
  return best;
}

export const ELEVATION: Record<string, CardAI> = {
  // Ryō "Phoenix" Ōno
  '35001': { usableFrom: ['HQ'], mulliganKeep: true, synergy: { gives: { denial: 0.5 }, wants: { runs: 1, hq: 0.5 } } },
  // Topan
  '35002': { synergy: { gives: { install: 2 } } },
  // Charm Offensive
  '35003': {
    synergy: { gives: { runs: 1, archives: 1, trash: 0.5 } },
    // A plain Archives run: trashing a rezzed copy of a card accessed there needs a copy to be both rezzed and in Archives (rare)
    run: (): RunOptions => ({}),
  },
  // Scrounge
  '35004': { synergy: { wants: { discard: 1.5 } } },
  // Shred
  '35005': {
    usableFrom: ['HQ'],
    synergy: { gives: { runs: 1, denial: 0.5 } },
    // "The first time the Corp would end that run, prevent the run from ending unless the Corp reveals and trashes X cards
    // from HQ at random": a walk fact (WalkBoard.firstEnd; 6.1.4, an interrupt 9.9.1b)
    run: (): RunOptions => ({ firstEndUnless: 'hqTrashRoot' }),
  },
  // Bling
  '35006': {
    synergy: { gives: { draw: 0.5 }, wants: { install: 2 } },
    value: { rig: 3.5 },
    playsHosted: true, // its hosted cards are played or installed from it
    // +1 MU; a free install now and then lets it host the top card to play
    runner: state => perTurn(state, 0.3, 'runner'),
  },
  // Gourmand
  '35007': {
    takesFromRd: true,
    synergy: { gives: { trash: 1.5, draw: 0.5 } },
    value: { rig: 2.5, draws: 1 }, // Trash and draw, once
    // Once, trash a non-agenda card accessed (about 4 to the Corp) and draw 1
    runner: state => 0.7 * (4 + cardRate(state, 'runner', 'later')),
  },
  // Hantu
  '35008': {
    installLoads: { n: 2, counter: 'virus' },
    synergy: { gives: { breakers: 1, virus: 1 } },
    counters: { virus: () => 1 }, // +2 strength for a boost
    // "Hosted virus counter: +2 strength."
    runFacts: { breaker: { boostPerCounter: { kind: 'virus', strength: 2 } } },
    counterFormulas: { virus: hantuVirus },
  },
  // Rising Tide
  '35009': { synergy: { gives: { breakers: 1 }, wants: { discard: 1 } } },
  // Cacophony
  '35010': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { denial: 1 }, wants: { trash: 2 } },
    value: { rig: 4 },
    // A power counter the first time each turn it steals or trashes a Corp card
    runner: (state, code) => {
      return perTurn(state, pace().stealOrTrash * (anySuccess(state) / pace().success) * counterWorthOf(state, code, 'power'), 'runner', 0, Infinity, 1, lock());
    },
    counters: { power: () => 1.2 }, // 2 counters sabotage 3
    counterFormulas: { power: cacophonyPower },
    // Its first-each-turn count includes steals, which a breach takes before its trashes: a steal earlier in the same
    // breach uses it without the trash price knowing (in no Standard list)
    runFacts: { trashReward: { on: 'corpCard', firstEachTurn: true, counter: 'power' } },
  },
  // Rent Rioters
  '35011': {
    mulliganKeep: true,
    clickMoney: { clicks: 3, credits: 9, once: true }, // [click][click][click], trash: gain 9,
    synergy: { gives: { econ: 1.5 } },
    value: { rig: 3 }, // 9 credits waiting
    // 3 clicks for 9 credits
    runner: () => 9 - 3 * P(K.click),
  },
  // Baz Wong
  '35012': { synergy: { gives: { install: 1.5 } } },
  // MuslihaT
  '35013': {
    synergy: { gives: { draw: 1, breakers: 0.5 }, wants: { runs: 1 } },
    // its prompt names the top card of the stack by text: the Runner knows it and that it is on top
    promptShows: { inPlace: 'cardId' },
  },
  // Clean Getaway
  '35014': {
    mulliganKeep: true,
    synergy: { gives: { runs: 1, econ: 1 } },
    // 6 credits
    run: (): RunOptions => {
      return { successCredits: 6 };
    },
  },
  // Lie Low
  '35015': { takesFromRd: true, synergy: { gives: { draw: 1 } } },
  // Maintenance Access
  '35016': {
    synergy: { gives: { runs: 1, hq: 1 } },
    // Archives' ice, then HQ is approached instead (its tolls, its breach); the extra click it costs is on
    // the paid board (rule 1.16.10)
    runFacts: { redirect: { at: 'archives', to: ['hq'], forced: true } },
  },
  // Transfer of Wealth
  '35017': {
    printedGain: 2,
    mulliganKeep: true,
    synergy: { gives: { runs: 1, hq: 1, econ: 1, denial: 1.5 } },
    // A tag, the Corp loses up to 3 credits, the Runner gains twice that
    run: (state?: GameState): RunOptions => {
      // The Corp's loss counts flat (at the question's credits), the Runner's gain is successTake's, sized at
      // the success end's Corp credits (walkWorth.ts successGain)
      return state ? { successBonus: Math.min(3, state.corp.credits) - tagCost(state), successTake: { upTo: 3, per: 2 } } : { successBonus: 6 };
    },
  },
  // Detente
  '35018': {
    usableFrom: ['HQ'],
    synergy: { wants: { hq: 1.5 }, when: ['successfulRun'] },
    value: { rig: 3.5 },
    // +1 MU; parks an HQ card each HQ run, and can trade 2 back for a random access
    runner: state => perTurn(state, pace().runs * pace().hqShare * 0.5 * accessWorth(state, 'hq'), 'runner'),
  },
  // Maglectric Rapid (748 Mod)
  '35019': {
    synergy: { wants: { hq: 1 }, when: ['successfulRun'] },
    value: { rig: 1.5 }, // One derez
    // Maglectric Rapid: once, derez a Corp card (about its rez cost)
    runner: state => {
      const rezzed = Object.values(state.corp.servers).flatMap(s => s.ice).filter(i => i.isRezzed).map(i => cardDef(i).cost ?? 0);
      return 0.8 * (rezzed.length ? Math.max(...rezzed) : 3);
    },
  },
  // Sang Kancil
  '35020': { synergy: { gives: { breakers: 1 }, wants: { runs: 1 } } },
  // Fransofia Ward
  '35021': {
    synergy: { gives: { denial: 1 } },
    value: { rig: 2 }, // Taxes every rez
    // Each rez costs the Corp a credit more; bypass an ice once the Corp is rich
    runner: state => perTurn(state, pace().rezzes, 'runner') + (state.corp.credits >= 15 ? 3 : 0.5),
    // "Whenever you encounter a piece of ice, if the Corp has 15 credits or more, you may trash this resource to bypass that ice."
    runFacts: { bypass: [{ when: { corpCreditsAtLeast: 15 }, cost: { trashed: true } }] },
  },
  // Open Market
  '35022': {
    installLoads: { n: 6, counter: 'credit' },
    mulliganKeep: true,
    turnIncome: { credits: 1, hosted: true }, // when your turn begins, take 1 of the 6 loaded,
    synergy: { gives: { econ: 1 } },
    profile: { load: 6, pay: 1, every: 'turn', perTurn: 1 }, // Open Market; priced by its payouts (runnerCardValue)
  },
  // Dewi Subrotoputri
  '35023': { takesFromRd: true, mulliganKeep: true, synergy: { wants: { runs: 1.5, breakers: 0.5 }, when: ['successfulRun'] } },
  // Magdalene Keino-Chemutai
  '35024': { synergy: { gives: { install: 1 }, wants: { discard: 2, draw: 1 } } },
  // Illumination
  '35025': { takesFromRd: true, synergy: { gives: { runs: 1, rd: 1, install: 1 } } },
  // Ritual
  '35026': { gainOnly: true, takesFromRd: true, synergy: { gives: { draw: 1 } } },
  // GAMEDRAGON™ Pro
  '35027': {
    synergy: { wants: { breakers: 1 } },
    value: { rig: 2 }, // A breaker boost that lasts the run
    // GAMEDRAGON Pro: +1 strength and boosts last the run, about a credit a run with a host
    runner: state => {
      const hosts = state.runner.rig.programs.some(p => /icebreaker/i.test(cardDef(p).keywords ?? '') && !/\bAI\b/.test(cardDef(p).keywords ?? ''));
      return perTurn(state, pace().runs * (hosts ? 1 : 0.5), 'runner');
    },
  },
  // Madani
  '35028': {
    synergy: { gives: { install: 1 }, wants: { breakers: 0.5 } },
    value: { rig: 2.5 }, // Free program installs (hosted cards count too)
    freeInstallHosted: true,
    playsHosted: true, // its hosted programs are installed from it
    // A hosted program installed each turn without a click
    runner: (state, _code, card) => {
      // Like DZMZ Optimizer: a click for each program still to install (hosted ones too, so hosting doesn't use up
      // This worth; their own saved click is on them, evaluate.ts), over the turns left. It installs on the Runner's
      // Turn and again on the Corp's (rules 9.5.2), so 2 a round; a click to host about every 3 installs.
      const hosted = card?.hostedCards ?? [];
      const programs = [...state.runner.grip, ...state.runner.stack, ...hosted].filter(c => cardDef(c).type_code === 'program').length;
      return P(K.click) * (2 / 3) * 0.6 * perTurn(state, 2, 'runner', 0, Math.ceil(programs / 2));
    },
  },
  // Azimat
  '35029': {
    synergy: { gives: { econ: 0.5 }, wants: { trash: 1 } },
    value: { rig: 2.5 }, // 2 recurring credits for trashing
    // Its 2 credits refill each turn it has a trash cost to pay
    runner: (state, code) => perTurn(state, pace().paidTrashes * 2 * counterWorthOf(state, code, 'credit'), 'runner'),
    counters: { credit: () => 0.8 }, // Recurring, only for trash costs
    counterFormulas: { credit: azimatCredit },
  },
  // Chromatophores
  '35030': {
    synergy: { gives: { breakers: 0.5 } },
    value: { rig: 2 }, // Any breaker can break its host ice
    // The host ice can be broken by any breaker
    runner: (state, _code, card) => {
      const host = card?.hostedOnId ? Object.values(state.corp.servers).flatMap(s => s.ice).find(i => i.instanceId === card.hostedOnId) : undefined;
      return host?.isRezzed ? 1 + 0.3 * Math.min(8, cardDef(host).cost ?? 0) : 1.5;
    },
  },
  // Devadatta Drone
  '35031': {
    installLoads: { n: 2, counter: 'power' },
    takesFromRd: true,
    synergy: { wants: { rd: 1.5 } },
    value: { rig: 2.5 }, // 2 extra R&D accesses
    // All its worth is its 2 power counters
    runner: () => 0,
    counters: { power: () => 1.2 }, // 1 more card accessed on an R&D breach
    counterFormulas: { power: devadattaPower },
    // "Whenever you breach R&D, you may remove 1 hosted power counter to access 1 additional card"
    breachAccess: { servers: ['rd'], counter: 'power' },
  },
  // Principia
  '35032': { synergy: { gives: { breakers: 1 }, wants: { breakers: 1 } } },
  // “Knickknack” O’Brian
  '35033': {
    takesFromRd: true,
    synergy: { gives: { draw: 0.5, econ: 0.5, discard: 0.5 }, wants: { runs: 0.5 } },
    value: { rig: 2, draws: 0.5 }, // Credits and a card for spent installs
    // Now and then, an empty card turned into its install cost and a card
    runner: state => {
      const spent = 0.25 * (2 + cardRate(state, 'runner', 'later') - 1);
      // The Sourdough loop (Jeff's rule): Principia pays its printed 4 but reinstalls for 1 less per other
      // Breaker installed (from the grip, or the heap with Scrounge), so trashing a spare copy is credits and a card most turns
      const principia = [...state.runner.grip, ...state.runner.stack, ...state.runner.heap, ...state.runner.rig.programs].some(c => c.cardCode === PRINCIPIA);
      if (!principia) return perTurn(state, spent, 'runner');
      const breakers = state.runner.rig.programs.filter(c => isIcebreaker(c) && c.cardCode !== PRINCIPIA).length;
      const loop = 4 + cardRate(state, 'runner', 'later') - Math.max(0, 4 - Math.max(1, breakers)) - P(K.click);
      const burn = Math.max(spent, 0.6 * loop);
      // A Principia installed beside it is the next burn, which the board plan pays (cardPlans.ts principiaFuel): the loop here starts the turn after
      const fueled = state.runner.rig.programs.some(c => principiaFuel(state, c) > 0);
      return perTurn(state, burn, 'runner') - (fueled ? perTurn(state, burn, 'runner', 0, 1) : 0);
    },
    // "The first time each turn a run begins, you may trash 1 of your other installed cards. If you do, gain credits
    // equal to its printed install cost and draw 1 card."
    holdFacts: { firstRunTrashForCost: { draw: 1 } },
  },
  // Side Hustle
  '35034': {
    installLoads: { n: 1, counter: 'credit' },
    takesFromRd: true,
    synergy: { gives: { econ: 0.5 }, wants: { runs: 1.5 } },
    value: { rig: 2.5 },
    // A credit for each run until it holds 6, then a card
    runner: (state, code, card) => {
      const left = Math.max(0, 6 - (card ? counters(card, 'credit') : 1));
      return perTurn(state, pace().runs * counterWorthOf(state, code, 'credit'), 'runner', 0, Math.ceil(left / pace().runs)) + 0.85 ** Math.ceil(left / pace().runs) * cardRate(state, 'runner', 'later');
    },
    counters: { credit: () => 0.9 }, // All taken (and a card drawn) once it holds 6
    counterFormulas: { credit: (s, card) => sideHustleCredit(s, card) },
    // "Whenever a run begins, place 1 credit on this resource. When there are 6 or more hosted credits, take all credits
    // from this resource, trash it, and draw 1 card."
    holdFacts: { runBeginCredits: { place: 1, takeAllAt: 6, draw: 1 } },
  },
  // LEO Construction
  '35035': {
    synergy: { wants: { bioroid: 2 } },
    // "Once per turn -> Trash 1 rezzed bioroid card in the root of or protecting the attacked server: End the run."
    stopper: { cost: { kind: 'trashBioroid', n: 1 }, effect: { kind: 'endRun' }, where: 'any' },
  },
  // Poétrï Luxury Brands
  '35036': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { install: 1 }, wants: { advance: 0.5 }, when: ['onScore'] } },
  // Aggressive Trendsetting
  '35037': { synergy: {} },
  // Project Ingatan
  '35038': {
    usableFrom: ['Archives'],
    dividends: 1,
    synergy: { wants: { advance: 1, discard: 0.5 }, when: ['onScore'] },
    // Agenda counters in the score area, by what spending one does
    counters: { agenda: () => 3 }, // Install a card from Archives for free
    counterFormulas: { agenda: (state, card) => onePerTurn(ingatanAgenda(state), card) },
  },
  // Humanoid Resources
  '35039': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { econ: 1, draw: 1, install: 1 } },
    value: { keep: 3, econ: 2, draws: 3 },
    // 3 clicks for 4 credits, 3 cards and 3 free actions (2 installs, 1 operation), if it lives to the turn it is used:
    // the owner's trash risk where it sits (assetRisk: bare or iced), not a guess of its own
    corp: (_state, _code, { cost, card, risk }) => {
      const keep = (1 - risk) * (4 + 3 * card + 3 * P(K.click) - 3 * P(K.click)) - cost;
      return { keep, econ: keep };
    },
  },
  // Otto Campaign
  '35040': {
    turnIncome: { credits: 2, hosted: true }, // When your turn begins, take 2 credits from this asset
    synergy: { gives: { econ: 1.5 } },
    value: { keep: 4, econ: 3.5 },
    profile: { load: 6, pay: 2, every: 'turn', perTurn: 1, clicksAtEnd: 2 }, // Otto Campaign
    counters: { credit: () => paidOutRate() }, // 2 a turn, no click
  },
  // Bumi 1.0
  // "When you rez this ice during a run against this server, you may trash 1 installed trojan program"
  '35041': { damageAtOnce: 1, synergy: { gives: { ice: 1, bioroid: 1, damage: 0.5 } }, rezEffect: true, holdFacts: { rezDuringRun: { corpMayTrashInstalled: 'trojan' } } },
  // Scatter Field
  '35042': { usableFrom: ['HQ'], synergy: { gives: { ice: 1, install: 0.5 } } },
  // Nanomanagement
  '35043': { synergy: { gives: { advance: 1 } }, clicksGiven: 1 },
  // Top-Down Solutions
  '35044': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { draw: 1, install: 1 } }, installsFromHq: 2 },
  // Mercia B4LL4RD
  '35045': {
    usableFrom: ['HQ'],
    movesItself: true, // moves itself to the root of another server
    synergy: { gives: { ice: 1, install: 0.5, bioroid: 1 } },
    value: { keep: 2, upgrade: [1, 1] },
    // One ice a turn installed for no click and 1 credit less
    corp: (state, _code, { cost, risk }) => {
      const value = perTurn(state, pace().iceInHand * (P(K.click) + 1), risk, 3) * 0.5 - cost; // It moves with the ice, so it helps only while ice keeps coming
      return { keep: value, upgrade: [value, value] };
    },
  },
  // AU Co.: The Gold Standard in Clones
  '35046': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { wants: { damage: 2, discard: 1.5 } },
    counters: { power: () => 1.5 }, // AU Co.: 2 counters look at 3, keep 2 of them
    counterFormulas: { power: auCoPower },
  },
  // PT Untaian
  '35047': { placesOn: 'advanceable', synergy: { gives: { advance: 1.5 } } },
  // Proprionegation
  '35048': {
    synergy: { when: ['onScore'] },
    counters: { agenda: () => 3 }, // Sends a run back to Archives once
    counterFormulas: { agenda: proprionegationAgenda },
    // "Hosted agenda counter: The Runner moves to the outermost position of Archives. ... only during a run."
    stopper: { cost: { kind: 'counter', counter: 'agenda', n: 1 }, effect: { kind: 'redirect', to: 'archives' }, where: 'any' },
  },
  // Sericulture Expansion
  '35049': {
    placesOn: 'any',
    dividends: 1,
    synergy: { gives: { advance: 1 }, wants: { advance: 1 }, when: ['onScore'] },
    counters: { agenda: () => 4 }, // 2 advancement counters (2 clicks and 2 credits)
    counterFormulas: { agenda: (state, card) => onePerTurn(sericultureAgenda(state), card) },
  },
  // Byte!
  '35050': {
    accessHit: { where: 'notArchives', pay: 4, tags: 1, damage: 3 },
    runTimed: true,
    damageAtOnce: 3,
    takesFromRd: true,
    // On access only
    corpTurnDamage: 0,
    synergy: { gives: { damage: 1.5, tags: 0.5 } },
    value: { keep: 1.5 }, // A trap, but costs 4 to fire
    // Pay 4 on access for 1 tag and 3 net damage; accessed about half the time
    corp: (state, _code, { tag }) => {
      const fire = tag + damageWorth(state, 3) - 4;
      return { keep: Math.max(0.3, 0.5 * fire) };
    },
  },
  // Phật Gioan Baotixita
  '35051': {
    damageAtOnce: 3,
    synergy: { gives: { damage: 1 }, when: ['onScore'] },
    value: { keep: 2 },
    // A power counter a turn (1 net damage each, priced in counterValues.ts), used up within about 3 turns
    corp: (state, code, { cost, risk }) => ({ keep: perTurn(state, counterWorthOf(state, code, 'power'), risk, 0, 3) - cost }),
    counters: { power: () => 1.5 }, // 1 net damage each, when an agenda is scored or stolen
    counterFormulas: { power: gioanPower },
    // The Runner's steal price (accessPrices.ts stealHit): 1 net plus up to 2 power counters, the turn's first score or steal
    runFacts: { stealToll: { damage: { kind: 'net', n: 1, plusCounters: { kind: 'power', max: 2 } }, firstEachTurn: true, rezzed: true } },
    // "Do 1 net damage plus 1 net damage for each power counter removed this way" (up to 2). The text read 3 whatever the
    // counters: 1 and the copy's own, up to 2; with no copy asked about, the most a copy on the board hosts. Counters are
    // placed only when the discard phase ends, so the Corp's turn cannot raise this before a score
    corpTurnDamage: (state, card) => {
      const copies = card ? [card] : Object.values(state.corp.servers).flatMap(s => s.root.filter(c => c.cardCode === '35051'));
      return 1 + Math.min(2, Math.max(0, ...copies.map(c => counters(c, 'power'))));
    },
  },
  // Empiricist
  '35052': { damageAtOnce: 2, usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { ice: 1, damage: 1, tags: 0.5, draw: 0.5 } } },
  // Mycoweb
  '35053': { usableFrom: ['Archives'], synergy: { gives: { ice: 1 }, wants: { discard: 1 } } },
  // Semak-samun
  '35054': { synergy: { gives: { ice: 1, damage: 1 } } },
  // Peer Review
  '35055': { printedGain: 7, usableFrom: ['HQ'], synergy: { gives: { econ: 1.5 } } },
  // Mitra Aman
  '35056': {
    runTimed: true,
    usableFrom: ['Archives'],
    synergy: { gives: { econ: 0.5, ice: 0.5 } },
    value: { keep: 2, upgrade: [1.5, 1.2] },
    // Once, 3 credits and a swap of the approached ice
    corp: () => {
      const value = 3 + 2;
      return { keep: value, upgrade: [value, value] };
    },
  },
  // Nebula Talent Management
  '35057': { clicksGiven: 1, takesFromRd: true, synergy: { wants: { operations: 2 }, when: ['successfulRun'] } },
  // Synapse Global
  '35058': {
    usableFrom: ['HQ'],
    synergy: { gives: { econ: 0.5 }, wants: { tags: 1.5 }, when: ['ifTagged'] },
    tagUse: {
      // "[click], remove 1 tag: Gain 2 credits." and "The first time each turn a tag is removed, you may reveal and install 1
      // card from HQ, ignoring all costs." (the click's tag as the first removal on the Corp's next turn; HQ's size only)
      from: 'identity',
      needs: 1,
      spends: () => 1,
      does: state => ({ corpCredits: 2, install: state.corp.hq.length > 0 ? 1 : 0 }),
    },
  },
  // Embedded Reporting
  '35059': {
    takesFromRd: true,
    dividends: 2,
    synergy: { wants: { advance: 1.5, operations: 0.5 }, when: ['onScore'] },
    counters: { agenda: () => 1.5 }, // An operation to the top of R&D
    counterFormulas: { agenda: (_state, card) => onePerTurn(embeddedAgenda(), card) },
  },
  // Next Big Thing
  '35060': {
    usableFrom: ['HQ'],
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, when: ['onScore'] },
    counters: { agenda: () => 3 }, // A click for 4 cards and a reshuffle
    counterFormulas: { agenda: nextBigThingAgenda },
  },
  // Idiosyncresis
  '35061': {
    synergy: { gives: { econ: 1, denial: 1.5 }, wants: { advance: 1 } },
    turnIncome: { credits: (_state, card) => 3 * card.advancementCounters, may: true }, // trashing itself
    // Hostile, but it does nothing when accessed or left: not a trap (serverOdds.ts isTrap, read by both sides)
    runFacts: { hostileNotTrap: true },
    value: { keep: 2.5 }, // 3 credits for the Corp and -2 for the Runner per counter
    placedCounter: () => 0.6 * 5, // A placed counter
    // Each advancement is 3 credits to the Corp and 2 off the Runner, for a click and a credit
    corp: (_state, _code, { cost }) => ({ keep: 0.6 * 2 * (3 + 2 - (P(K.click) + 1)) - cost }),
    // Each counter is 3 credits and 2 off the Runner when it fires
    rezzed: (_state, card, rezCost) => card.advancementCounters * 5 - rezCost,
  },
  // Public Access Plaza
  '35062': {
    turnIncome: { credits: 1 }, // When your turn begins, gain 1 credit
    synergy: { gives: { econ: 1 }, when: ['threat'] },
    // Threat 2 -> When the Runner trashes this asset (while it is rezzed), give them 1 tag
    runFacts: { trashToll: { of: 'self', tags: 1, when: { threatAtLeast: 2 }, rezzed: true } },
    value: { keep: 3, econ: 2.5 },
    // 1 credit each turn
    corp: (state, _code, { cost, risk }) => {
      const keep = perTurn(state, 1, risk) - cost;
      return { keep, econ: keep };
    },
  },
  // Doomscroll
  '35063': {
    damageAtOnce: 2,
    synergy: { gives: { ice: 1, tags: 1, damage: 1 }, wants: { tags: 0.5 }, when: ['ifTagged'] },
    // "Do 2 net damage if the Runner has at least 2 tags." (a subroutine, during a run)
    tagUse: { from: 'run', needs: 2, spends: () => 0, does: () => ({ damage: 2 }) },
  },
  // N-Pot
  '35064': { synergy: { gives: { ice: 1, denial: 0.5 }, when: ['threat'] } },
  // Bigger Picture
  '35065': {
    synergy: { gives: { denial: 1.5 }, wants: { tags: 1.5 }, when: ['ifTagged'] },
    tagUse: {
      // "Remove any number of tags. The Runner loses 5 credits for each tag removed this way. Gain credits equal to the
      // number of credits the Runner lost." Tags past ceil(credits / 5) buy nothing (rule 1.10.3b). cardPlans.ts reads it
      from: 'hq',
      needs: 1,
      spends: (state, n) => Math.min(n, Math.ceil(state.runner.credits / 5)),
      does: (state, n) => ({ runnerCredits: Math.min(state.runner.credits, 5 * n), corpCredits: Math.min(state.runner.credits, 5 * n) }),
    },
  },
  // IP Enforcement
  '35066': {
    placesOn: 'advanceable',
    // IP Enforcement: 1 on the agenda it installs while the Runner is tagged
    placesCounters: () => 1,
    synergy: { wants: { tags: 1 }, when: ['ifTagged'] },
    tagUse: {
      // "As an additional cost to play this operation, remove X tags. Install 1 agenda from the Runner's score area with a
      // printed agenda point value equal to X. If the Runner is still tagged, place 1 advancement counter on that agenda."
      // (X is an additional cost, rules 1.16.10 and 1.16.2c)
      from: 'hq',
      needs: 1,
      spends: (state, n) => ipPick(state, n)?.points ?? 0,
      does: (state, n) => {
        const pick = ipPick(state, n);
        return pick ? { runnerPoints: pick.points, corpAgenda: { counters: n > pick.points ? 1 : 0, cost: pick.cost, points: pick.points } } : {};
      },
    },
  },
  // Touch-ups
  // Touch-ups: 2
  '35067': { placesOn: 'advanceable', synergy: { gives: { advance: 2 } }, placesCounters: () => 2 },
  // BANGUN
  // "Whenever the Runner accesses a faceup installed agenda, do 2 meat damage and give the Runner 1 tag." (breachWorth.ts serverWorth)
  '35068': {
    runTimed: true,
    damageAtOnce: 2,
    corpTurnDamage: 0 /* plan.corpTurnDamageOwn: on access to a faceup agenda only */,
    synergy: { gives: { damage: 1, tags: 0.5 } },
    runFacts: { faceupAgendaAccess: { meatDamage: 2, tags: 1 } },
  },
  // The Zwicky Group
  '35069': { takesFromRd: true, synergy: { wants: { operations: 1.5 } } },
  // Greenmail
  // "When you forfeit this agenda, gain 4": a forfeit to pay for a rez (Biawak, Plutus) pays 4 back (rezPayment.ts)
  '35070': { synergy: { gives: { econ: 1 }, when: ['onScore'] }, scoreCredits: 2, forfeitCredits: 4 },
  // Off the Books
  '35071': {
    takesFromRd: true,
    dividends: 1,
    synergy: { gives: { install: 0.5 }, wants: { advance: 1 }, when: ['onScore'] },
    counters: { agenda: () => 3.5 }, // Fetch any card, installed for free
    counterFormulas: { agenda: (state, card) => onePerTurn(offTheBooksAgenda(state), card) },
  },
  // Anthill Excavation Contract
  '35072': {
    takesFromRd: true,
    turnIncome: { credits: 4, hosted: true }, // When your turn begins, take 4 credits from this asset
    synergy: { gives: { econ: 2, draw: 0.5 } },
    value: { keep: 5, econ: 4 },
    profile: { load: 8, pay: 4, every: 'turn', perTurn: 1, drawEach: 1 }, // Anthill Excavation Contract
    counters: { credit: () => paidOutRate() }, // 4 a turn and a card
  },
  // Plutus
  '35073': {
    usableFrom: ['HQ', 'Archives'],
    synergy: { wants: { operations: 1.5, discard: 0.5 } },
    // "As an additional cost to rez this asset, forfeit 1 agenda or reveal and trash 3 cards from HQ"
    rezPayment: { additional: [{ forfeit: 1 }, { hqTrash: 3 }] },
    value: { keep: 1.5 }, // Replays transactions, but costly to rez
    // A transaction replayed each turn from Archives; to rez, trash 3 cards from HQ
    corp: (state, _code, { card, risk }) => {
      const keep = perTurn(state, transactionGain(state), risk) - 3 * card;
      return { keep: Math.max(0.3, keep) };
    },
  },
  // Biawak
  // "You can forfeit 1 agenda as you rez this ice to pay for 10 of its rez cost"
  '35074': { synergy: { gives: { ice: 1 } }, rezPayment: { forfeitPays: 10 } },
  // Kessleroid
  '35075': { synergy: { gives: { ice: 1 } } },
  // Syailendra
  '35076': {
    damageAtOnce: 1,
    placesOn: 'advanceable',
    // "When the Runner encounters this ice, if it has 3 or more hosted advancement counters, you may place 1"; its first subroutine places 1
    placesAdvancement: { when: 'encounter', credits: 0, minHosted: 3, subroutine: true },
    counterBonus: 3,
    synergy: { gives: { ice: 1, advance: 1, denial: 0.5, damage: 0.5 } },
    // At 3, each encounter places a counter (a click and a credit) on a card the Corp can advance
    thresholdWorth: state => perTurn(state, 0.3 * (P(K.click) + 1), 'corp'),
  },
  // Key Performance Indicators
  // Key Performance Indicators: 1 in one of its modes
  '35077': { usableFrom: ['HQ'], takesFromRd: true, placesOn: 'advanceable', synergy: { gives: { advance: 1, econ: 0.5, ice: 0.5 } }, placesCounters: () => 1 },
  // Measured Response
  // Its 4 meat only while it can be played: the threat level 4 or more (the most it can reach, threatReach; 1.17.1a) and a
  // successful run on the Runner's last turn: on its own turn, one it made this turn or the line added (ranSuccessfully);
  // the Runner stops it by paying 8 (unlessPays, damageClock.ts certainHit)
  '35078': {
    damageAtOnce: 4,
    synergy: { gives: { damage: 1.5, denial: 0.5 }, when: ['successfulRun', 'threat'] },
    corpTurnDamage: state => (threatReach(state) >= 4 && ranSuccessfully(state) ? 4 : 0),
    unlessPays: 8,
  },
  // Flyswatter
  // "When you rez this ice during a run against this server, purge virus counters"
  '35079': { synergy: { gives: { ice: 1 } }, rezEffect: true, holdFacts: { rezDuringRun: { purgeVirus: true } } },
  // Lamplighter
  '35080': {
    synergy: { gives: { ice: 1, tags: 1 }, wants: { tags: 0.5 }, when: ['ifTagged', 'onScore'] },
    // "End the run if the Runner is tagged." (a subroutine, during a run)
    tagUse: { from: 'run', needs: 1, spends: () => 0, does: () => ({ endRun: 1 }) },
  },
  // Petty Cash
  // Petty Cash: from Archives, a click plays it again (net 2 credits and the click back), then it is removed from the game
  // Petty Cash: a click when played from Archives (an upper bound: that play costs one)
  '35081': { printedGain: 5, usableFrom: ['Archives'], synergy: { gives: { econ: 1 } }, archived: () => pettyCashReplay(), clicksGiven: 1 },
  // Mahkota Langit Grid
  '35082': {
    synergy: { gives: { econ: 1 } },
    value: { keep: 3, upgrade: [2, 0.5] },
    // 2 credits back each turn it gets to pay for a rez here; assets here cost 2 more to trash
    corp: (state, code, { cost, risk }) => {
      const refills = perTurn(state, 0.4 * 2 * counterWorthOf(state, code, 'credit'), risk) + 0.5;
      return { keep: refills - cost, upgrade: [refills - cost, 0.8 * refills - cost] };
    },
    counters: { credit: () => 0.8 }, // Recurring, only for rezzes in its server
    counterFormulas: { credit: mahkotaCredit },
  },
};
