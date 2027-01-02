import { counters } from '../core/engine/cardEffects';
import { CardInstance, GameState, ServerState, SideCode, advancementRequirement, cardDef, getCardDefinition, getCardScript } from '../core';
import { certainHandCards, hiddenFromRunner, isAdvanceable, openInstalled } from '../core/engine/helpers';
import { nextTurnClicks, runnerEarnings, runnerMoney } from './nextTurnMoney';
import { iceSubtypes, installedIcebreakers, isIcebreaker } from '../core/engine/ice';
import { runnerInstallCost } from '../core/engine/actions/install';
import type { IceSubtype } from '../core/scripts/types';
import { assetRisk, inIcedServer } from './cardProfiles';

import { COUNTER_WORTH, defaultWorth } from './counterValues';
import { CARDS, advancePayloadOf, corpFormula, movesItselfOf, runnerFormula, turnStartPlacesOf, type RootSlot } from './cards';
import { centralAccess, runRate } from './accessRisk';
import { actingSide } from './synergy';
import { cardRate, creditsLessCost, logValue, memo, pointGain, sideCards, progress, stolenAgendaCost, turnsLeft } from './valueModel';
import { clickPrice } from './handValues';
import { agendaWorth, breakerTypesNow, oneIceBreaker, tagsWorth } from './evaluate';
import { BLOCK, asRezzed, payOrTank, spendCost } from './subroutineCosts';
import { corpRezzes, iceCost, unknownRoutePrice } from './iceCosts';
import { eachRdPlace, hqAgendaOdds, isTrap } from './serverOdds';
import { runPrices } from './runs';
import { serverDeny, unseenStealWorth } from './accessPrices';
import { serverValue } from './breachWorth';
import { centralOdds, noneFound, onePool, runnerHidden, zoneAgendaOdds } from './hiddenPool';
import { modelling, plan, pricing, runnerFrame, withPricing } from './pricing';
import { heldStocked, iceCounterStep, laterTurns, rezBudget } from './iceValues';
import { P } from './pricing';
import { K } from './params';

/**
 * Assets, upgrades and Runner rig cards (Jeff's rule), their worth worked out in the
 * model's units (credits) from what each card does: credits, cards and
 * clicks it gains or saves, tags and damage it deals, accesses it adds,
 * spread over the turns left. Guesses about how often something happens
 * (runs on HQ a turn, agendas scored or stolen a turn) are named constants
 * from self-play logs. tests/effectValues.test.ts works each card through.
 * Each card's formula is its `corp` or `runner` entry in its
 * set's file in src/ai/cards/; the shared pieces stay here.
 */

/**
 * How often things happen, per Runner turn, in self-play. Measured averages,
 * not guesses (Jeff's rule): runs, shares, success, breaches, trashes and program installs from scripts/odds-recount.ts on tag archive/ai-odds-recount;
 * agenda events, rezzes, ice in hand and draws from older counts (scripts/pace.ts, the behaviour logs).
 * Two rows, read through pace() by the side that decides:
 *  - RUNNER_PACE, the Runner's: what this Runner does in self-play. It prices its own cards by its own habits.
 *  - PACE, the Corp's (and the read outside a decision): it guards against people too, who run HQ more than this Runner
 *    does, most of all an HQ with no ice. One average can't say that, so the Runner's row is not the Corp's: read by the
 *    Corp, it takes ice off HQ.
 * Re-measure RUNNER_PACE after every big Runner change.
 */
export const PACE = {
  /**
   * Runs a turn and the share of them on HQ, R&D, Archives and a remote: 14,527 runs in 10,957 Runner turns of 900
   * Standard-pool self-play games (scripts/odds-recount.ts on tag archive/ai-odds-recount;
   * /mnt/project-files/netrunner-ai/ideas/odds-recount/report.md). A Conduit run counts at rdShare (Conduit's own share
   * was too rare to count, and was never above rdShare).
   */
  runs: 1.33,
  hqShare: 0.37,
  rdShare: 0.17,
  archivesShare: 0.05,
  remoteShare: 0.41,
  /** Share of runs that succeed (same count, 84.4%). */
  success: 0.84,
  /**
   * Runner turns that breach Archives while it holds facedown cards (8.4% of 6,561 such turns, same count): above the
   * average Archives run rate, as the Runner goes where cards are. An agenda discarded to Archives is priced on this, not
   * the average Archives run (evaluate.ts archivedAgendaLoss).
   */
  facedownBreach: 0.08,
  /** Turns the Runner steals or trashes a Corp card (35.6%), and pays to trash one (21.9%): same count. */
  stealOrTrash: 0.36,
  paidTrashes: 0.22,
  /** Agendas scored or stolen a Runner turn, both sides together (beta 34391e2, as runs). */
  agendaEvents: 0.31,
  /** Ice rezzed a turn. */
  rezzes: 0.39,
  /** Turns the Runner installs a program (24.1%, same count), and has ice in hand (Corp; older count). */
  programInstalls: 0.24,
  iceInHand: 0.6,
  /** Turns the Runner clicks to draw, and its draws by click a turn. */
  drawTurns: 0.7,
  draws: 0.7,
};
type Pace = Readonly<typeof PACE>;

/**
 * The Runner's row: 924 Standard-pool self-play games, 11,046 Runner turns, every open Runner list (scripts/odds-recount.ts;
 * /mnt/project-files/netrunner-ai/runner-rework/r-d/r505/result.md). A draw is by click: on 61% of turns, 0.84 a turn.
 */
export const RUNNER_PACE: { -readonly [K in keyof Pace]: number } = {
  runs: 1.23,
  hqShare: 0.24,
  rdShare: 0.26,
  archivesShare: 0.08,
  remoteShare: 0.41,
  success: 0.86,
  facedownBreach: 0.155,
  stealOrTrash: 0.34,
  paidTrashes: 0.21,
  agendaEvents: 0.41,
  rezzes: 0.35,
  programInstalls: 0.24,
  iceInHand: 0.6,
  drawTurns: 0.61,
  draws: 0.84,
};

/** The measured rates as the deciding side reads them. */
export const pace = (): Pace => (runnerFrame() ? RUNNER_PACE : PACE);

/**
 * How often the Runner breaches Archives on a turn that starts with `cards` facedown cards there. The Runner's row by the
 * pile (same count: 9% of turns with 1 card, 45% with 7 or more; RUNNER_PACE.facedownBreach is the average); the Corp's flat.
 */
export function facedownBreach(cards: number): number {
  if (!runnerFrame()) return PACE.facedownBreach;
  if (cards >= 7) return 0.45;
  if (cards >= 5) return 0.33;
  return [0.09, 0.09, 0.12, 0.17, 0.25][cards];
}

/**
 * Virus counters sit until the Runner cashes them and a purge wipes them
 * all: banked like a clicked payout (P(K.payoutClickWait)) and 10% a turn
 * at risk of a purge (else Fermenter is overvalued).
 */
/** The virus wait: the clicked payout's wait times the entry virusWait (0.9, the purge risk a turn). */
export const virusWait = (): number => P(K.payoutClickWait) * P(K.virusWait);

/**
 * Conduit (Jeff's rule): each counter is one more card accessed on
 * every Conduit run still to come, so a counter is worth an access times
 * the successful Conduit runs left.
 */
export function conduitCounterWorth(state: GameState): number {
  let runsLeft = 0;
  for (let t = 1; t < Math.max(2, turnsLeft(state)); t++) runsLeft += pace().runs * pace().rdShare * runSuccess(state, 'rd') * P(K.lockdown) ** (t - 1);
  return accessWorth(state, 'rd') * Math.min(4, runsLeft) * virusWait();
}

/* A memory unit, room for one more program: the entry mu. */

/** Base memory before any console or chip (rules 1.20.2: 4 MU unless the identity says otherwise). */
const BASE_MU = 4;

/**
 * Worth of one memory unit a card adds (runnerEffect reads it per MU a card gives): the entry mu, and as much again while
 * the programs installed and in the grip need more than the base 4 MU, so a
 * console is worth installing when it lets the programs in. Counted against
 * the base, not the current total, so the worth doesn't drop once installed.
 */
export function muWorth(state: GameState): number {
  // Hidden information (rules 10.2.2a): deciding for the Corp, only the grip programs it surely knows are there count, by
  // code and count (certainHandCards, as oracle.ts corpSeenGrip reads it with the oracles off; read here
  // directly so effectValues gains no AI import edge)
  const seen = actingSide() === 'corp' ? new Set(certainHandCards(state, 'runner').map(c => c.instanceId)) : undefined;
  const grip = state.runner.grip
    .filter(c => cardDef(c).type_code === 'program' && (!seen || seen.has(c.instanceId)))
    .reduce((n, c) => n + (cardDef(c).memory_cost ?? 0), 0);
  return state.runner.memoryUnitsUsed + grip > BASE_MU ? 2 * P(K.mu) : P(K.mu);
}

/** An optional ability's worth to its controller: never below not using it (paid abilities are always optional, rule 9.5.3; a "may" conditional ability, 9.6.9). */
export const optionalTerm = (x: number): number => Math.max(0, x);
/** Hosted credits at which Fencer Fueno, Trickster Taka, Mystic Maemi and Paladin Poemu ask for their upkeep as the Runner's turn ends (their text). */
const UPKEEP_AT = 3;
/**
 * Turns a companion (Fencer Fueno, Trickster Taka, Mystic Maemi) pays its credit before the upkeep starts: from there on each
 * turn's credit costs the upkeep (no card: a copy not installed yet, empty).
 */
export const turnsToUpkeep = (card?: CardInstance): number => Math.max(0, UPKEEP_AT - (card ? counters(card, 'credit') : 0));
/** A companion's turn: 1 credit placed as the turn begins, spent on one kind of play (a rough guess, new-set rule). */
export const COMPANION_SPEND = 0.8;
/**
 * Turns until the upkeep first comes due on a companion spent as it pays (Paladin Poemu, whose credits install cards): what a turn leaves
 * unspent piles up to UPKEEP_AT, 15 turns from empty (counted in play: a first upkeep in 1 of 17 turn ends). Its income ends
 * there: from then on the upkeep is due nearly every turn and costs more than the turn's credit, so the way out is the card itself.
 */
export const turnsToDue = (card?: CardInstance): number => turnsToUpkeep(card) / (1 - COMPANION_SPEND);

/*
 * Run openness (Jeff's rule): cards that pay off on
 * successful runs (Leech, Conduit, Pennyshaver, Docklands Pass, Red Team,
 * Cacophony) are worth what the servers they need allow. A run succeeds as
 * often as the rig can pay its way through the ice there now, and the Corp
 * ices its servers as the game goes on, so later turns are less open:
 * strong early or with cheap breakers, fading as servers lock down.
 */

/*
 * Shares of run outcomes (guesses), entries: lockdown, the share of a server's openness left each turn as the Corp adds
 * ice (about one ice in ten turns per server); blockedPass, a rezzed ice the rig can't afford to get past (the run mostly
 * ends there); tankedPass, rezzed ice the Runner walks through, taking its subroutines (it has none that end the run, or
 * it breaks those). Rezzed ice the rig pays to break passes at the measured ICE_PASS.passed below.
 */
/**
 * Measured pass rates per ice approach (900 Standard-pool self-play games, scripts/odds-recount.ts on tag archive/ai-odds-recount;
 * /mnt/project-files/netrunner-ai/ideas/odds-recount/report.md): `passed` for rezzed ice the Runner can pay for (96.7% of
 * 3,350) and for unrezzed ice when the Corp is broke, under unknownIceRichAt credits (93.2% of 1,252: it rezzed 8.9%);
 * `unrezzedRich` for unrezzed ice when the Corp has the credits (65.3% of 4,424: it rezzed 58.5%, which then held 59%).
 * The first two are pooled into one `passed` (3.5 points apart): the keep tests measured the pooled price, and splitting
 * them is a price change of its own.
 */
export const ICE_PASS = { passed: 0.95, unrezzedRich: 0.65 };

/** Ice is being priced against the rig (pricing context): run odds are the flat guesses inside. */
export const pricingIce = (): boolean => pricing().pricingIce;

/** Chance a run on `serverId` succeeds now, from its ice against the rig and the Runner's credits. */
export function runSuccess(state: GameState, serverId: string): number {
  state = laterTurns(heldStocked(state)); // A standing input, read on the Runner's next turn (one rezBudget per board)
  const server = state.corp.servers[serverId];
  // Pricing the ice can come back here (a subroutine that trashes a card prices the rig): the guess, inside
  if (!server || pricingIce()) return pace().success;
  return memo(state, 'runSuccess:' + serverId, () => {
    // The rez budget outside the guard: the same memo entry the leaf's ice pricing already filled
    const ice = ownIce(state, server);
    return withPricing({ pricingIce: true }, () => passOdds(state, ice, serverDeny(state, serverId)));
  });
}

/**
 * plan.ownIceKnown (Corp only): the Corp prices its
 * OWN unrezzed ice as it knows it, not by the Runner-side pass rates (UNREZZED_PASS: what a Runner meets
 * when it can't see the ice). Ice its rez budget covers now (iceValues rezBudget: one pool, best stop first) is priced as
 * the real ice against the rig, since the Corp can rez it as it is approached (rules 3.4.3a, 6.9.2b); ice the budget
 * doesn't cover stays unrezzed and is passed (6.9.2c).
 */
function ownIce(state: GameState, server: GameState['corp']['servers'][string]): CardInstance[] {
  if (!plan().ownIceKnown || !server.ice.some(ice => !ice.isRezzed)) return server.ice;
  const budget = rezBudget(state);
  return server.ice.flatMap(ice => {
    if (ice.isRezzed) return [ice];
    const share = budget.get(ice.instanceId);
    return share !== undefined && share >= P(K.rezNowShare) ? [asRezzed(state, ice)] : [];
  });
}

/** iceCost behind the re-entry guard. */
export function priceIce(state: GameState, ice: CardInstance): number {
  return withPricing({ pricingIce: true }, () => iceCost(state, ice));
}

/**
 * The odds the Runner gets through `ices` into the server on its next turn, by the Runner's own way past (runs.ts runPrices:
 * icePrice per rezzed ice, the cheaper of break and tank, with the tanks together kept within the grip; RULE-ONE-OWNER). A
 * rezzed ice with no way past, or whose credits it can't pay from what is left (icePrice's `credits`, the only part a budget
 * compares with credits) and whose tank is no way past either (subroutineCosts.ts payOrTank, the Runner's own rule), stops it at blockedPass; the rest pass at the measured rates (a way past that pays no credits, a
 * tank, at tankedPass). The run is made only while the way in (the credits spent and the harm let through) costs less than
 * the steal is worth to it (unseenStealWorth at the server's own deny share `deny`, accessPrices.ts serverDeny; the comparison
 * runRestWorth makes), the agenda read at the frame's agendaOdds points; else the server stops it at blockedPass. A tank damage more than the grip whatever is broken is no way past (10.4.4). Unrezzed ice
 * passes at the measured unknown-ice rates.
 * `view` (stealOdds): whether the Runner chooses to run is its own call on what it can see, so the gate reads the Runner's
 * view, the way through at the pass rate stays the truth: the ice as the Runner sees it (rezzed ice by runPrices, unrezzed
 * ice at its own unknown-ice icePrice) against the steal worth at its own chance the root holds an agenda (`worth`).
 * Where its only stops are rezzed ice the rig has no way past, the Runner's answer coming weighs them (answerComing).
 */
function passOdds(state: GameState, ices: CardInstance[], deny: number, income = 0, view?: { ice: CardInstance[]; worth: number }): number {
  let credits = state.runner.credits + income;
  const prices = runPrices(state, ices.filter(ice => ice.isRezzed));
  let pass = 1;
  let stopped = !prices;
  let spent = 0;
  let lost = 0;
  // The run's tank damage as priced (runPrices keeps it within the grip); a tank when the money is short adds its own
  let damage = prices ? [...prices.values()].reduce((n, p) => n + (p.damage ?? 0), 0) : 0;
  // The stealOdds path (`view`): rezzed ice the rig has no way past, and whether any stop is the money's instead
  const noWay: CardInstance[] = [];
  let broke = !prices;
  let answered = 1;
  for (const ice of [...ices].reverse()) {
    if (!ice.isRezzed) {
      const rate = corpRezzes(state) ? ICE_PASS.unrezzedRich : ICE_PASS.passed;
      pass *= rate;
      answered *= rate;
      continue;
    }
    const priced = prices?.get(ice.instanceId);
    const way = !priced || priced.credits >= BLOCK || priced.value >= BLOCK ? null : payOrTank(state, ice, priced, credits, damage);
    if (!way) {
      pass *= P(K.blockedPass);
      stopped = true;
      if (!priced || priced.credits >= BLOCK || priced.value >= BLOCK) {
        noWay.push(ice);
        answered *= ICE_PASS.passed;
      } else broke = true;
      continue;
    }
    const price = way;
    damage += (way.damage ?? 0) - (priced!.damage ?? 0);
    credits -= price.credits;
    spent += price.credits;
    lost += price.value;
    const rate = price.credits === 0 && price.value > 0 ? P(K.tankedPass) : ICE_PASS.passed;
    pass *= rate;
    answered *= rate;
  }
  if (stopped) return view && !broke && noWay.length ? answerComing(state, pass, answered, noWay) : pass;
  const way = view ? seenWayIn(state, view.ice, state.runner.credits + income) : { spent, lost };
  const worth = view ? view.worth : unseenStealWorth(state, deny, agendaOdds(state).points);
  // The spend is priced on the board holding the income it is paid from (as subroutineCosts.ts gainWorth), so the steal odds never
  // fall as the Runner's money rises
  const purse = income ? { ...state, runner: { ...state.runner, credits: state.runner.credits + income } } : state;
  if (!way || ((way.spent > 0 || way.lost > 0) && spendCost(purse, way.spent) + way.lost >= worth)) pass *= P(K.blockedPass);
  return pass;
}

/**
 * The Runner's answer coming (stealOdds only): where the only stops are rezzed ice the rig has no way past, the chance
 * the Runner has or finds by its run an icebreaker for every subtype the rig lacks there, and can pay to install it
 * (breakerOdds: its deck list less what is public, the grip and the draws its clicks leave; rule 10.2.2a, no hidden card
 * read). With it those ice pass at the passed rate (`answered`); without it they stop the run as before (`stopped`: the
 * pass with them at blockedPass). The break's own price with the new breaker is not counted (the rig's prices know no grip card).
 * Ice whose subtypes the rig covers but whose break it can't make is no answer's: breakerOdds reads the rig as covering.
 */
function answerComing(state: GameState, stopped: number, answered: number, noWay: CardInstance[]): number {
  const found = breakerOdds(state, noWay);
  if (found.rig || found.chance <= 0) return stopped;
  return (1 - found.chance) * stopped + found.chance * answered;
}

/**
 * The Runner's breaker odds: the chance that on its next turn it has icebreakers that break every subtype of an ice line,
 * from its rig, else from its deck list less what is public (RULE-HIDDEN-INFO: the Corp may know the list, not the grip).
 * A pure find chance, no Corp policy. Its reader in play is the Corp's steal odds (effectValues.ts answerComing: the
 * Runner's answer coming for a remote's ice the rig has no way past); it is a reusable piece for the
 * level-up search too. It lives beside its reader (a module of its own joined the import cycle). Its pins are
 * tests/breakerOdds.test.ts and tests/answerComing.test.ts.
 *
 * The model (`rig`: the rig alone covers the line):
 *  - A subtype an installed icebreaker breaks now (evaluate.ts breakerTypesNow: its script's `breaks`, a second subtype
 *    while it holds, a counter break while usable; 'any' breaks all) is covered: a line the rig covers
 *    gives 1. What the rig pays to break, and its strength, are the hold walk's (corp/hold.ts), not this.
 *  - A one-ice breaker (evaluate.ts oneIceBreaker) covers its host in the line and no other ice.
 *  - A list card covers each subtype it breaks (breakerTypesNow) if the Runner can pay its install (runnerInstallCost, rules 8.5) from its credits
 *    and its next turn's start money (runnerEarnings with no click spent); one it cannot pay covers nothing.
 *  - A grip card the Corp has seen is found. The rest (the grip's unseen cards and the stack, as the Corp's guesses deal
 *    them: runnerHidden) are found if dealt within the grip or the draws its clicks leave: a click to install each open
 *    subtype's breaker and one to run (5.2.7c, 5.2.7d, 5.2.7f), so the draws are the clicks less 1 less the open
 *    subtypes.
 *  - The chance every open subtype has a found card that covers it, exact for one deal of the pool (inclusion-exclusion
 *    over the subtypes left uncovered).
 */
export function breakerOdds(state: GameState, ice: CardInstance[]): { chance: number; rig: boolean } {
  const installed = installedIcebreakers(state);
  const hosts = new Set(installed.filter(oneIceBreaker).map(c => c.hostedOnId));
  const rig = installed.filter(c => !oneIceBreaker(c)).map(c => breakerTypesNow(state, c));
  const any = rig.includes('any');
  const covered = new Set(rig.flatMap(t => (t && t !== 'any' ? t : [])));
  const open = new Set<IceSubtype>(any ? [] : ice.filter(c => !hosts.has(c.instanceId)).flatMap(c => iceSubtypes(c, state)).filter(t => !covered.has(t)));
  return open.size ? { chance: listChance(state, open), rig: false } : { chance: 1, rig: true };
}

/** breakerOdds' list part: the chance found list cards cover every subtype in `open`. */
function listChance(state: GameState, open: Set<IceSubtype>): number {
  const budget = state.runner.credits + runnerEarnings(state)[0];
  // The open subtypes a card covers: none if it is no icebreaker or the Runner cannot pay to install it
  const covers = (card: CardInstance): IceSubtype[] => {
    const breaks = isIcebreaker(card) ? breakerTypesNow(state, card) : null;
    if (!breaks || runnerInstallCost(state, card) > budget) return [];
    return breaks === 'any' ? [...open] : breaks.filter(t => open.has(t));
  };
  const { seen, unseen, grip } = runnerHidden(state);
  for (const card of seen) for (const t of covers(card)) open.delete(t);
  if (!open.size) return 1;
  const depth = grip + Math.max(0, nextTurnClicks(state, 'runner') - 1 - open.size);
  const n = unseen.length;
  const cover = unseen.map(covers);
  const subtypes = [...open];
  let chance = 0;
  // Inclusion-exclusion: each set S of open subtypes adds (-1)^|S| times the chance no card covering any of S is found
  for (let mask = 0; mask < 1 << subtypes.length; mask++) {
    const missing = subtypes.filter((_, i) => mask & (1 << i));
    const marked = cover.filter(c => c.some(t => missing.includes(t))).length;
    chance += (missing.length % 2 ? -1 : 1) * noneFound(n, marked, Math.min(depth, n));
  }
  return Math.min(1, Math.max(0, chance));
}

/**
 * The way into a server as the Runner sees its ice (passOdds' run gate): the ice it knows (rezzed, or unrezzed and seen) by
 * runPrices (its own way past, the tanks together within the grip), the unknown unrezzed ice at the walk's outside price
 * (iceCosts.ts unknownRoutePrice: icePrice's credit guess each, and their damage risk together on the grip the tanks
 * leave); null where it sees no
 * way past or can neither pay nor tank the known part from `credits` (subroutineCosts.ts payOrTank).
 */
function seenWayIn(state: GameState, ice: CardInstance[], credits: number): { spent: number; lost: number } | null {
  const seen = ice.map(i => (i.isRezzed || hiddenFromRunner(i) ? i : asRezzed(state, i)));
  const prices = runPrices(state, seen.filter(i => i.isRezzed));
  if (!prices) return null;
  let spent = 0;
  let left = credits;
  let lost = 0;
  let damage = [...prices.values()].reduce((n, p) => n + (p.damage ?? 0), 0);
  // Outermost first: the known ice is paid from `credits`, or let through where the money is short (payOrTank)
  for (const i of [...seen].reverse()) {
    if (!i.isRezzed) continue;
    const priced = prices.get(i.instanceId);
    if (!priced || priced.credits >= BLOCK || priced.value >= BLOCK) return null;
    const price = payOrTank(state, i, priced, left, damage);
    if (!price) return null;
    left -= price.credits;
    damage += (price.damage ?? 0) - (priced.damage ?? 0);
    spent += price.credits;
    lost += price.value;
  }
  // The unknown ice at the walk's outside price, their damage risk on the grip the known ice's tanks leave
  const unknown = unknownRoutePrice(state, seen.filter(i => !i.isRezzed), damage);
  return { spent: spent + unknown.credits, lost: lost + unknown.value };
}

/**
 * The breach as the Runner prices it (breachWorth.ts serverValue, the Runner's own owner, its table: pricing.ts modelling): the
 * gate's worth, so the Corp's guess whether the Runner runs is the Runner's own read (runRestWorth's: the breach less the
 * way in). An empty root reads as the Corp's next install there (installedBoard).
 */
function runnerBreachWorth(state: GameState, server: ServerState): number {
  return modelling('runner', () => serverValue(server.root.length ? state : installedBoard(state, server), server.id));
}

/** The board with the Corp's next install in an empty root: an HQ card (an agenda where HQ holds one), facedown and unadvanced. */
function installedBoard(state: GameState, server: ServerState): GameState {
  const card = state.corp.hq.find(c => cardDef(c).type_code === 'agenda') ?? state.corp.hq[0];
  if (!card) return state;
  const root = [{ ...card, isRezzed: false, faceUp: false, runnerKnows: false, advancementCounters: 0 }];
  return { ...state, corp: { ...state.corp, hq: state.corp.hq.filter(c => c !== card), servers: { ...state.corp.servers, [server.id]: { ...server, root } } } };
}

/**
 * Chance the Runner steals an agenda installed in `serverId` on its next
 * turn (Jeff's rule). Measured with scripts/steal-odds.ts:
 * the share of agenda turns behind ice the Runner can afford that end in a
 * steal (the entry stealRun), against the credits it holds and what it raises first (`income`; by default its next
 * turn's earning but the run's click, nextTurnMoney.ts runnerMoney; 12,100 agenda turns measured). Open remotes are a sure
 * steal (86% measured).
 */
export function stealOdds(state: GameState, serverId: string, run = runRate(serverId), income?: number): number {
  state = laterTurns(heldStocked(state)); // The Runner's next turn, the clicks it will have (not this turn's)
  const server = state.corp.servers[serverId];
  if (!server || pricingIce()) return run * pace().success;
  const coming = income ?? memo(state, 'runnerMoney', () => runnerMoney(state));
  return memo(state, `stealOdds:${serverId}:${run}:${coming}`, () => {
    const ice = ownIce(state, server);
    return withPricing({ pricingIce: true }, () => {
      // Jeff's rule: nothing stops the Runner checking an open remote, so an agenda there is as good as stolen
      if (server.isRemote && server.ice.length === 0) return 1;
      const deny = serverDeny(state, serverId);
      const view = server.isRemote ? { ice: server.ice, worth: runnerBreachWorth(state, server) } : undefined;
      return run * passOdds(state, ice, deny, coming, view);
    });
  });
}

/** Successful runs a turn on the centrals, by the share of runs each gets. */
export const centralSuccess = (state: GameState): number => pace().hqShare * runSuccess(state, 'hq') + pace().rdShare * runSuccess(state, 'rd');

/** Average success of a run anywhere (remotes at their typical share). */
export function anySuccess(state: GameState): number {
  const remotes = Object.values(state.corp.servers).filter(s => s.isRemote);
  const remote = remotes.length ? Math.max(...remotes.map(s => runSuccess(state, s.id))) : runSuccess(state, 'hq');
  return centralSuccess(state) + pace().remoteShare * remote;
}

/**
 * An unseen Corp card's agenda odds, as `viewer` sees it (the viewer is passed, never read from the
 * pricing frame), over that viewer's one hidden-card pool (hiddenPool.ts centralOdds): the Runner's is HQ, R&D,
 * facedown Archives and the facedown root cards, less what the engine's marks hold certain (rules 10.2.2b,
 * 1.12.3), so installed ice and open root cards are out of the count; the Corp's is its R&D. `unseen`: the count the odds divide by, which the trap share of a central access
 * divides by too (breachWorth.ts centralTraps). Points are the decklist's (deckAgendas). Only
 * the Corp's own card formulas pass 'corp' (tests/hiddenPool.test.ts pins the list); its models of the Runner pass 'runner'.
 */
export function agendaOdds(state: GameState, viewer: SideCode = 'runner'): { odds: number; points: number; unseen: number } {
  return memo(state, `agendaOdds:${viewer}`, () => {
    // V1-3 (the Corp side): the Corp knows its HQ, its installed cards and Archives, so an unseen card of its
    // own is one of R&D (corpRd's odds over R&D, never its order, 10.2.2a)
    return { ...deckAgendas(state), ...centralOdds(onePool(state, viewer)) };
  });
}

/** Net or meat damage an agenda does to the Runner when stolen ("When this agenda is scored or stolen, do 2 net damage": Fujii Asset Retrieval). */
export function stealDamage(code: string, state: GameState): number {
  return CARDS[code]?.stealDamage?.(state) ?? 0;
}

/** Where a card is accessed (rules 7.3.4, 7.4): `remote` an unrezzed root card, `rezzed` a rezzed one, or the zone. */
export type AccessZone = 'remote' | 'rezzed' | 'hq' | 'rd' | 'archives';

/** What a card's access ability does to the Runner (accessHit): net or meat damage, tags given, credits lost. */
export type AccessHit = { damage: number; tags: number; credits: number };

const NO_HIT: AccessHit = { damage: 0, tags: 0, credits: 0 };

/**
 * What a card does to the Runner when accessed with `advancements` counters on it in `zone`, from its entry's
 * accessHit fact (cards/types.ts: its access sentence, not the first "do N damage" in the text: Angelique's Threat ability
 * does 1 meat, her access 2). Where it springs is the sentence's own (Urtica "while it is installed", Angelique "while it
 * is rezzed", Byte! and Behold! "anywhere except in Archives"). Byte!: a tag and 3 net if the Corp pays 4; Behold!: 2 tags
 * if the Corp pays 4; Urtica Cipher: 2 net plus 1 per advancement counter while installed; Esca: 1 credit lost, and 1 net
 * if the Runner is tagged; Angelique: 2 meat while rezzed if the Corp pays 2; Chekist Scion: a tag plus 1 per advancement
 * counter while installed; Mavirus: 1 net while rezzed; Cerebral Overwriter: X core damage, X its counters, if the Corp
 * pays 3. Nothing where the card keeps it from springing in `zone`, or when the Corp can't pay. Credits lost come from
 * the credit pool (the engine's loseCredits). Read on the board the access happens on (the Corp's credits, the Runner's
 * tags).
 */
export function accessHit(state: GameState, code: string, advancements: number, zone: AccessZone = 'remote'): AccessHit {
  const fact = CARDS[code]?.accessHit;
  if (!fact) return NO_HIT;
  if (fact.where === 'notArchives' && zone === 'archives') return NO_HIT;
  if (fact.where === 'installed' && zone !== 'remote' && zone !== 'rezzed') return NO_HIT;
  if (fact.where === 'rezzed' && zone !== 'rezzed') return NO_HIT;
  if (fact.pay !== undefined && state.corp.credits < fact.pay) return NO_HIT;
  const off = (fact.damageIf === 'tagged' && state.runner.tags === 0) || (fact.damageIf === 'rezzed' && zone !== 'rezzed');
  const damage = (fact.damage && !off ? fact.damage + (fact.perCounter === 'damage' ? advancements : 0) : 0) + (fact.perCounter === 'coreX' ? advancements : 0);
  const tags = (fact.tags ?? 0) + (fact.perCounter === 'tags' ? advancements : 0);
  return { damage, tags, credits: fact.credits ?? 0 };
}

/**
 * Advancement counters the Corp may still place on an installed card it can advance before the Runner accesses `serverId`
 * (CardAI placesAdvancement): the Corp identity's counter on the turn's first successful run (none once a run this turn
 * has succeeded, the current one included: its counter is on the board already), and for each rezzed ice still ahead on
 * the server, one on encounter while the Corp can pay and the ice hosts its `minHosted` counters (Vasilisa, Syailendra),
 * and one from a placing subroutine the Runner cannot break (`breaks`: the asker's break check; Syailendra, Akhet). A
 * placer whose counters land only on ice (placesOn 'ice') places none on the accessed card. The Corp is taken to place
 * them all on the accessed card (the Runner's worst case, as the flatline guard needs). Named approximations: ice the
 * Corp could still rez in the run is not counted; the Corp's credits are read once, not per encounter's other costs; a
 * subroutine the Runner can break counts as broken. Read by breachWorth.ts priceServer for trapHit and trapCost.
 */
export function placedBeforeAccess(state: GameState, serverId: string, breaks: (ice: CardInstance) => boolean): number {
  const identity = CARDS[state.corp.identity.cardCode]?.placesAdvancement;
  let placed = identity?.when === 'firstSuccessfulRun' && !state.runsThisTurn.some(r => r.successful) ? 1 : 0;
  const ice = state.corp.servers[serverId]?.ice ?? [];
  const run = state.activeRun && state.activeRun.server === serverId ? state.activeRun : undefined;
  const ahead = run ? ice.slice(0, Math.max(0, ice.length - run.icePassed)) : ice;
  let credits = state.corp.credits;
  for (const card of ahead) {
    const entry = card.isRezzed ? CARDS[card.cardCode] : undefined;
    const fact = entry?.placesOn === 'ice' ? undefined : entry?.placesAdvancement;
    if (fact?.when === 'encounter' && credits >= fact.credits && card.advancementCounters >= (fact.minHosted ?? 0)) {
      credits -= fact.credits;
      placed++;
    }
    if ((fact?.when === 'subroutine' || (fact?.when === 'encounter' && fact.subroutine)) && !breaks(card)) placed++;
  }
  return placed;
}

/** Net or meat damage a card does when accessed in `zone` (accessHit's damage; 0 for Clearinghouse, Behold!). */
export function accessDamage(state: GameState, code: string, advancements: number, zone: AccessZone = 'remote'): number {
  return accessHit(state, code, advancements, zone).damage;
}

/** A typical agenda's points (the decklist's mean; decklist, so no hidden card is read). */
function deckAgendas(state: GameState): { points: number } {
  const agendas = sideCards(state, 'corp').filter(c => cardDef(c).type_code === 'agenda');
  const points = agendas.length ? agendas.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0) / agendas.length : 2;
  return { points };
}

/**
 * Worth to the Runner of one more random access in `zone`, as `viewer` sees it: the agenda odds
 * with the cards the Runner surely knows there added back, as serverWorth prices them: HQ through hqAgendaOdds' sure cards,
 * R&D through its marks place by place as rdWorth reads them (rdAgendaOddsKnown; rules 10.2.2b, 1.12.3), 'any' (a card of HQ or R&D, or a central
 * not yet chosen) on the pool's odds alone. The Corp's view of HQ and of R&D is its own knowledge (accessRisk.ts
 * centralAccess: HQ as it holds it, R&D's agendas over its cards); its 'any' reads its R&D pool's odds.
 */
export function accessWorth(state: GameState, zone: 'hq' | 'rd' | 'any', viewer: SideCode = 'runner'): number {
  if (viewer === 'corp' && zone !== 'any') {
    const { hqNow, density } = centralAccess(state, 'runner');
    return zone === 'hq' ? hqNow : density;
  }
  const { odds, points } = agendaOdds(state, viewer);
  const at = zone === 'any' ? odds : zone === 'hq' ? hqAgendaOdds(state, zoneAgendaOdds(state).hq) : rdAgendaOddsKnown(state, zoneAgendaOdds(state).rd);
  const gain = pointGain(progress(state, 'runner'), points);
  // What the steal denies the Corp is the Runner's price alone, at a central's share: every server a card names here is one
  return at * (viewer === 'runner' ? gain + serverDeny(state, 'hq') * pointGain(progress(state, 'corp'), points) : gain);
}

/**
 * One random R&D access's agenda odds: the mean over R&D's places as rdWorth and rdWin read them (serverOdds.ts eachRdPlace over
 * rdOddsMarks: a mark at its share of each place it may be in, so a card seen before a shuffle counts at 1 / n0 a place),
 * the rest of each place at `odds` (an unseen R&D card's, zoneAgendaOdds). Named approximation, as rdWorth's: a marked
 * card's code is still in the pool, so it dilutes `odds` too.
 */
function rdAgendaOddsKnown(state: GameState, odds: number): number {
  const size = state.corp.rd.length;
  if (size === 0) return odds;
  let sum = 0;
  eachRdPlace(
    state,
    0,
    size,
    (e, share) => {
      if (getCardDefinition(e.code).type_code === 'agenda') sum += share;
    },
    (_, seen) => {
      sum += Math.max(0, 1 - seen) * odds;
    },
  );
  return sum / size;
}

/** Share of a card's rate one card the Corp trashes to sabotage is worth (it trashes its least useful: a rough guess, new-set rule). */
const SABOTAGE_SHARE = 0.6;
/** Sabotage n (rules 10.12): the Corp trashes n cards of its choice from HQ and/or the top of R&D. Read by Time Bomb and the Midnight Sun saboteurs. */
export function sabotageWorth(state: GameState, n: number): number {
  return n * SABOTAGE_SHARE * cardRate(state, 'corp', 'now');
}

export interface CorpEffect {
  /** Worth to the Corp once installed (and the Runner's gain from trashing it). */
  keep: number;
  /** Worth of installing it in its own remote for money or cards (econ assets only). */
  econ?: number;
  /** Upgrades: [in a scoring remote, on HQ or R&D]. */
  upgrade?: [number, number];
}

/**
 * Corp assets and upgrades, in credits: each card's formula is its `corp` entry in src/ai/cards/. `iced`: an asset in a
 * server with ice in front of it (assetRisk's iced rate); false for a card not installed or in a bare server. `left`: the
 * Runner's trash-or-leave price of an installed asset, with no risk of a later trash: that trash is the choice being priced.
 */
export function corpEffect(state: GameState, code: string, rezzed = false, iced = false, slot?: RootSlot, clockReads = false, left = false): CorpEffect | undefined {
  // A rezzed card's rez cost is paid already (else rezzedWorth takes it off twice)
  const cost = rezzed ? 0 : getCardDefinition(code).cost ?? 0;
  const risk = getCardDefinition(code).type_code !== 'asset' ? P(K.payoutCorpBare) : left ? 0 : assetRisk(state, iced);
  const agenda = pointGain(progress(state, 'corp'), agendaOdds(state, 'corp').points);
  const card = cardRate(state, 'corp', 'now');
  // A tag on the Runner: 4 of the formulas read it, so it is worked out on the first read, at the
  // formula's entry (the readers destructure it there: same order, same pricing context) and kept for a second read
  let tag: number | undefined;
  const fx = corpFormula(state, code, { cost, rezzed, agenda, card, risk, slot, clockReads, get tag() { return (tag ??= tagsWorth(state, 'corp', 1)); } });
  logValue('cardBeforeInstall', 'corpEffect', state, fx?.keep ?? NaN, code, rezzed, iced, left);
  return fx;
}

/**
 * A formula's worth at a place (`central`: in the root of HQ, R&D or Archives; false: a remote; undefined: not
 * installed): an upgrade is worth its value for that kind of server (CorpEffect.upgrade), anything else and a card not
 * installed its keep.
 */
export const effectAt = (fx: CorpEffect | undefined, central: boolean | undefined): number | undefined => (fx?.upgrade && central !== undefined ? fx.upgrade[central ? 1 : 0] : fx?.keep);

/**
 * The slot effectAt prices an installed root card at (rule 4.6.2: its server is open information): its server, a central
 * (HQ, R&D, Archives) or a remote, the share of the Runner's runs made there (runShare) and one access there as the Corp
 * knows it (slotAccess, worked out on first read). Undefined when not in a root, or for an upgrade that moves itself to
 * another server's root (CardAI movesItself: The Holo Man, Mercia B4LL4RD, Vovô Ozetti, Adrian Seis, Isaac Liberdade),
 * which is worth what it is where it will go, its keep.
 */
export function rootSlot(state: GameState, card: CardInstance): RootSlot | undefined {
  if (movesItselfOf(card.cardCode)) return undefined;
  const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId));
  if (!server) return undefined;
  let access: number | undefined;
  return { server: server.id, central: !server.isRemote, share: runShare(state, server.id, card.instanceId), get access() { return (access ??= slotAccess(state, server, card.instanceId)); } };
}

/**
 * The share of the Runner's runs made on a server (PACE's measured shares), as the Corp prices what a card there does on
 * runs: HQ and R&D their shares; Archives its share while it holds a card or its root holds a card other than `self`, else
 * 0; a remote 0 with nothing in its root but `self` (nothing there to run for), else the remotes' share split over the
 * remotes with a root card. Owner of a server's run share (registry); read by rootSlot and the card entries that price
 * runs on a server they don't sit in (Stowaway's host ice).
 */
export function runShare(state: GameState, serverId: string, self?: string): number {
  if (serverId === 'hq') return pace().hqShare;
  if (serverId === 'rd') return pace().rdShare;
  const servers = Object.values(state.corp.servers);
  const server = servers.find(s => s.id === serverId);
  if (!server) return 0;
  const guarded = server.root.some(c => c.instanceId !== self);
  if (serverId === 'archives') return state.corp.archives.faceUp.length + state.corp.archives.faceDown.length > 0 || guarded ? pace().archivesShare : 0;
  if (!guarded) return 0;
  return pace().remoteShare / servers.filter(s => s.isRemote && s.root.length > 0).length;
}

/** runShare of the server whose root holds `card` (itself not counted as something to run for); 0 out of a root. */
export function rootRunShare(state: GameState, card: CardInstance): number {
  const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId));
  return server ? runShare(state, server.id, card.instanceId) : 0;
}

/**
 * What one access to a server takes from the Corp, in the Runner's points, as the Corp knows it: R&D, and HQ at R&D's
 * density, through accessWorth's Corp view (centralAccess), Archives and a remote root by the agendas there (every card
 * accessed, rules 7.4.1d-e), less `self`. Agendas only: an asset's trash is the Runner's choice and is priced by the
 * asset's own risk. HQ at R&D's density: a slot is priced over the turns its card stands, and HQ refills from R&D (the
 * mandatory draw, CR 5.6.1e) while the Corp plays its cards out, so today's mix is not the mix those turns see. HQ as it
 * is on the Runner's next turn is the HQ exposure's (iceValues.ts hqRunStake), not a slot's: today's mix would make
 * every card played out of HQ raise each HQ protector's worth and every draw lower it.
 */
function slotAccess(state: GameState, server: ServerState, self: string): number {
  if (server.id === 'rd' || server.id === 'hq') return accessWorth(state, 'rd', 'corp');
  const cards = server.id === 'archives' ? [...state.corp.archives.faceDown, ...state.corp.archives.faceUp] : server.root.filter(c => c.instanceId !== self);
  return cards.reduce((n, c) => n + (cardDef(c).type_code === 'agenda' ? stolenAgendaCost(state, cardDef(c).agenda_points ?? 1, 'runner') : 0), 0);
}

/**
 * What the Runner's next turn is likely to take from a server, as the Corp knows it, `self` not counted: its share of the
 * runs (runShare) times one access there, HQ as it is now (centralAccess hqNow), the rest slotAccess.
 */
export const nextTurnDraw = (state: GameState, server: ServerState, self: string): number =>
  runShare(state, server.id, self) * (server.id === 'hq' ? centralAccess(state, 'runner').hqNow : slotAccess(state, server, self));

/**
 * Runner rig cards that aren't icebreakers, in credits, installed: each card's `runner` entry in src/ai/cards/, plus the
 * memory the card gives (the engine's own count, the script's modifiers.memory that memoryLimit adds) at muWorth each. The
 * one owner of a card's "+N MU": the entries price only the rest (tests/r395MuOwner.test.ts).
 */
export function runnerEffect(state: GameState, code: string, card?: CardInstance): number | undefined {
  const fx = runnerFormula(state, code, card);
  const memory = getCardScript(code)?.modifiers?.memory ?? 0;
  return memory > 0 ? (fx ?? 0) + memory * muWorth(state) : fx;
}

/** Share of a side's decklist matching a keyword (null: any), and a card type. */
export function deckShare(state: GameState, side: 'corp' | 'runner', keywords: RegExp | null, type?: string): number {
  const cards = sideCards(state, side);
  const hits = cards.filter(c => (!type || cardDef(c).type_code === type) && (!keywords || keywords.test(cardDef(c).keywords ?? ''))).length;
  return cards.length ? hits / cards.length : 0;
}

/** Copies in a side's decklist matching a test. */
export const deckCount = (state: GameState, side: 'corp' | 'runner', test: (c: CardInstance) => boolean): number => sideCards(state, side).filter(test).length;

/** A card that searches as it is installed (CardAI `installSearch`: Muse). */
export const searcher = (c: CardInstance): boolean => !!CARDS[c.cardCode]?.installSearch;
const searchDecks = new Map<string, boolean>();
/**
 * Whether the deciding Runner's deck is built around search cards (Jeff's plan for The Emerald Tablet and Umbrella
 * Supremacy; never the Runner a Corp decision imagines): 3 or more that search as they are installed, and 2 or more that
 * fetch a program later (RunFacts.keptInstall from the stack or the heap: Self-modifying Code, Simulchip). There Muse is
 * kept for a program a run uses:
 *  - it waits for a use, by click, at its own search and at the discard to hand size (searchUse.ts);
 *  - its memory is charged in full while it hosts one (its entry, cards/liberation.ts);
 *  - it is installed at an ice met in a run (keptInstall.ts gripUse, runner/runInstall.ts).
 * With fewer of either a deck plays Muse like every other card: too few to keep one, or nothing else to find a program with.
 */
export function searchDeck(state: GameState): boolean {
  if (pricing().rootSide !== 'runner') return false;
  // The game id carries its seed, so the list is counted once per game
  const key = `${state.id}:${state.runner.identity.cardCode}`;
  let is = searchDecks.get(key);
  if (is === undefined) {
    const fetches = (c: CardInstance) => ['stack', 'heap'].includes(CARDS[c.cardCode]?.runFacts?.keptInstall?.from ?? '');
    // A card removed from the game was in the list too: a game counted again from the middle (a page refreshed) gets the same answer
    const count = (test: (c: CardInstance) => boolean) => deckCount(state, 'runner', test) + state.removedFromGame.filter(test).length;
    searchDecks.set(key, (is = count(searcher) >= 3 && count(fetches) >= 2));
  }
  return is;
}

/** Worth of one counter of a type on a card, priced against the board (counterValues.ts), for a card not installed yet; an unlisted counter reads the owner's default. */
export function counterWorthOf(state: GameState, code: string, type: 'credit' | 'virus' | 'power'): number {
  const probe = { cardCode: code, instanceId: 'probe', tokens: {} } as unknown as CardInstance;
  return logValue('counter', 'counterWorthOf', state, COUNTER_WORTH[code]?.[type]?.(state, probe) ?? defaultWorth(probe, type), code, type);
}


/** Whether the effect formulas price cards: always. */
export const effectsOn = (): boolean => true;

/**
 * Worths the Corp's rez and advancement choices read (Jeff's rule). Each returns credits.
 */

/**
 * Worth of a Corp root card once rezzed, less its rez cost (rez decisions on the Corp's own turn): its formula's worth at
 * its slot (rootSlot), an asset at the bare trash risk (the iced one in the Runner's frame, pricing.ts runnerFrame), or a
 * turn-start placer's counters to come (turnStartPlacerWorth).
 */
export function rezzedWorth(state: GameState, card: CardInstance, rezCost: number): number {
  const own = CARDS[card.cardCode]?.rezzed;
  const placer = !own && turnStartPlacesOf(card.cardCode);
  const slot = own || placer ? undefined : rootSlot(state, card);
  const fx = own || placer ? undefined : corpEffect(state, card.cardCode, true, runnerFrame() && inIcedServer(state, card), slot);
  const worth = placer ? turnStartPlacerWorth(state, card) : effectAt(fx, slot?.central);
  return logValue('cardBeforeInstall', 'rezzedWorth', state, own ? own(state, card, rezCost) : worth !== undefined ? worth - rezCost : -1, card, rezCost);
}

/**
 * A root card that places an advancement counter on a card in its root as each Corp turn begins (CardAI placesAdvancement
 * turnStart: La Costa Grid; rule 5.6.1), once rezzed: the counters it would place on the best card in its root now, one a
 * turn, each priced by the placed-counter owner (placedCounterWorth) but never above the advance it saves (a click at
 * clickPrice and a credit at creditsLessCost, the Corp's own owners), and kept a turn more at the server's trash risk
 * (assetRisk), up to what that card still needs (an agenda: its requirement less its counters; another card: one) and
 * the turns left. Nothing in its root that a counter helps: 0, so
 * the rez waits for an agenda. Later agendas in the same server are not counted. Read by rezzedWorth (the rez gate) and,
 * in the Corp's view, by evaluate.ts corpCardWorth (so an agenda installed with it is worth its counters to come).
 */
export function turnStartPlacerWorth(state: GameState, card: CardInstance): number {
  const server = Object.values(state.corp.servers).find(v => v.root.some(c => c.instanceId === card.instanceId));
  if (!server) return 0;
  const kept = 1 - assetRisk(state, server.ice.length > 0);
  const turns = Math.floor(turnsLeft(state));
  let best = 0;
  for (const target of server.root) {
    if (target.instanceId === card.instanceId) continue;
    const left = cardDef(target).type_code === 'agenda' ? advancementRequirement(state, target) - target.advancementCounters : 1;
    let worth = 0;
    const advance = clickPrice(state, 'corp', 'corp') + creditsLessCost(state, 'corp', 'corp', 1);
    for (let k = 0; k < Math.min(left, turns); k++) worth += Math.min(advance, placedCounterWorth(state, { ...target, advancementCounters: target.advancementCounters + k })) * kept ** (k + 1);
    best = Math.max(best, worth);
  }
  return best;
}

/**
 * Cards that do their work during a run (Manegarm, Anoetic Void, AMAZE): the Corp can rez them in a paid ability
 * window of the run itself (rules 3.3.2, 3.6.3; paid ability windows of the run, 6.9.2–6.9.4), so rezzing them sooner
 * only spends the money and shows them to the Runner. The computer Corp is asked for root cards at the server (6.9.4e
 * past the last ice, before 6.9.4g's approach), which is in time for those; not for a card that fires on an ice approach
 * (firesOnIceApproach), which is not held back for a run.
 */
export function runTimed(card: CardInstance): boolean {
  if (firesOnIceApproach(card)) return false;
  return !!CARDS[card.cardCode]?.runTimed;
}

/**
 * A root card that fires as the Runner approaches a piece of ice protecting its server (Mitra Aman: its script's
 * approach_ice trigger). That condition is met at 6.9.2a, before the approached ice's own window (6.9.2b), so a rez at
 * the server comes after every ice approach of the run: it is rezzed on the Corp's own turn (rezAllowed), and a rez
 * during a run is not offered for it (runTimed).
 */
export function firesOnIceApproach(card: CardInstance): boolean {
  return cardDef(card).type_code !== 'ice' && !!getCardScript(card.cardCode)?.triggers?.approach_ice;
}

/**
 * A trap the Runner has accessed (card.runnerKnows): the Runner saw it (7.1.2) and
 * learned it through a rule (10.2.2b), and the Corp saw that access too, so it knows the Runner knows. Advancing it no
 * longer reads as an agenda, and the Runner has no reason to access it again. Read by placedCounterWorth.
 */
export const knownTrap = (card: CardInstance): boolean => !!card.runnerKnows && isTrap(card.cardCode);

/**
 * Worth of `count` advancement counters placed by an effect (Sericulture, Syailendra) on this card: an agenda's
 * worth(n + count) - worth(n); installed ice its owner's step (iceValues.ts iceCounterStep; in the Runner's frames, as any
 * other card: pricing.ts runnerFrame); any other card's one-counter worth taken a counter at a time (0 on a card the Runner
 * sees that cannot be advanced).
 */
export function placedCounterWorth(state: GameState, card: CardInstance, count = 1): number {
  const def = cardDef(card);
  if (def.type_code === 'ice' && !runnerFrame()) return logValue('ice', 'placedCounterWorth', state, iceCounterStep(state, card, count), card, count);
  if (def.type_code === 'agenda') {
    // The owner's step on the board's own term (corpBoardValue's arguments): the steal by its server is in agendaWorth
    const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId))?.id;
    const worth = (n: number) => agendaWorth(state, n, advancementRequirement(state, card), def.agenda_points ?? 1, server);
    return logValue('agenda', 'placedCounterWorth', state, worth(card.advancementCounters + count) - worth(card.advancementCounters), card);
  }
  let total = 0;
  for (let k = 0; k < count; k++) total += placedOneWorth(state, k ? { ...card, advancementCounters: card.advancementCounters + k } : card);
  return total;
}

/** placedCounterWorth's one counter on a card that is not an agenda. */
function placedOneWorth(state: GameState, card: CardInstance): number {
  const def = cardDef(card);
  // Traps: an advanced card reads as an agenda and draws a run (about a third of the time, a click and 2 credits wasted)
  // A known trap (knownTrap: 7.1.2, 10.2.2b) draws no run: no bluff, and nothing from being accessed again (Urtica's
  // damage). A trap whose counters are its turn-start effect (advancePayload: Clearinghouse) keeps that effect.
  const known = knownTrap(card);
  const bluff = /ambush|hostile/i.test(def.keywords ?? '') && !known ? P(K.bluffShare) * (P(K.click) + 2) : 0;
  if (known && !advancePayloadOf(card.cardCode)) return 0;
  const own = CARDS[card.cardCode]?.placedCounter;
  if (own) return own(state, card, bluff);
  // A card the Runner can see (openInstalled) that cannot be advanced (rule 1.18.3) reads as no agenda: its counters bluff
  // nothing. Ice is V25's (iceCounterStep); this path is its switch-off arm, left as it was
  return def.type_code !== 'ice' && openInstalled(card) && !isAdvanceable(card) ? 0 : P(K.bluffFloor);
}

/** Petty Cash comes back from Archives for its 5 credits and the click back: worth its net 2 credits again, a turn later. */
export const pettyCashReplay = (): number => 2 * P(K.payoutWait);

/**
 * Whether costs can be paid with the credits on an installed Runner card: by its script's own flags, now or once they refill, or
 * in the run its entry says they fund (`run`'s bonusCredits, 0 once they are spent: Debbie "Downtown" Moreira). Credits that
 * are only taken (Daily Casts) pay nothing.
 */
export const hostedCreditsPay = (state: GameState, card: CardInstance): boolean => {
  const script = getCardScript(card.cardCode);
  return !!(script?.paysFor || script?.paysDuringRuns || CARDS[card.cardCode]?.run?.(state)?.bonusCredits);
};
