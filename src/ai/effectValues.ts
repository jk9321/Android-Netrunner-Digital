import { CardInstance, GameState, ServerState, SideCode, advancementRequirement, cardDef, getCardDefinition, getCardScript } from '../core';
import { certainHandCards, hiddenFromRunner, isAdvanceable, openInstalled } from '../core/engine/helpers';
import { threatLevel } from '../core/engine/cardEffects';
import { ranSuccessfullyLastTurn } from '../core/scripts/cardHelpers';
import { advancesFrom, corpNextTurn, knownIncome, nextClicks, nextTurnClicks, runnerEarnings, runnerMoney } from './nextTurnMoney';
import { iceSubtypes, installedIcebreakers, isIcebreaker } from '../core/engine/ice';
import { runnerInstallCost } from '../core/engine/actions/install';
import type { IceSubtype } from '../core/scripts/types';
import { assetRisk, inIcedServer, turnsLeft } from './cardProfiles';

import { COUNTER_WORTH, defaultWorth } from './counterValues';
import { CARDS, advancePayloadOf, corpFormula, countersOneUsePlaces, movesItselfOf, runnerFormula, turnStartPlacesOf, type RootSlot } from './cards';
import { centralAccess, runRate } from './accessRisk';
import { actingSide } from './synergy';
import { cardSynergy } from './synergyTags';
import { cardRate, creditsLessCost, flatlineWorth, logValue, memo, pointGain, sideCards, stateEntries, clearStateEntries, progress, stolenAgendaCost } from './valueModel';
import { clickPrice, hqAgendaInstallWorth } from './handValues';
import { agendaWorth, breakerTypesNow, tagsWorth } from './evaluate';
import { BLOCK, advanceReach, asRezzed, corpRezzes, eachRdPlace, hqAgendaOdds, iceCost, isTrap, payOrTank, remoteAgendaOdds, runPrices, serverDeny, serverValue, spendCost, unknownIcePrice, unseenStealWorth } from './runs';
import { centralBase, centralOdds, centralShare, foundAtMost, hqKnown, noneFound, onePool, poolAgendaMean, poolAgendas, runnerHidden, zoneAgendaOdds } from './hiddenPool';
import { frameKeys, modelling, plan, pricing, runnerFrame, withPricing } from './pricing';
import { iceCounterStep, laterTurns, rezBudget } from './iceValues';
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
 * not guesses (Jeff's rule): runs, shares, success, breaches, trashes and program installs from scripts/odds-recount.ts;
 * agenda events, rezzes, ice in hand and draws from older counts (scripts/pace.ts, the behaviour logs).
 * Re-measure after every Corp or Runner AI change.
 */
export const PACE = {
  /**
   * Runs a turn and the share of them on HQ, R&D, Archives and a remote: 14,527 runs in 10,957 Runner turns of 900
   * Standard-pool self-play games (scripts/odds-recount.ts;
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
  /** Times the Runner clicks to draw on a turn it draws at all. */
  drawTurns: 0.7,
};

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
  for (let t = 1; t < Math.max(2, turnsLeft(state)); t++) runsLeft += PACE.runs * PACE.rdShare * runSuccess(state, 'rd') * P(K.lockdown) ** (t - 1);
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
/** The risk each turn of losing a card that pays each turn (perTurn's `owner`: a number is a Corp card's ctx.risk). */
const payoutRisk = (owner: 'corp' | 'runner' | number): number =>
  // A Runner card at the untagged rate, tagged or not (F108): what a tag puts at risk is the tag clock's (tagsWorth)
  typeof owner === 'number' ? owner : owner === 'corp' ? P(K.payoutCorpBare) : P(K.payoutRunnerUntagged);

/** Worth of `x` each turn for the turns left, less the risk of losing the card each turn (a number: a Corp card's ctx.risk). */
export function perTurn(state: GameState, x: number, owner: 'corp' | 'runner' | number, minTurns = 0, maxTurns = Infinity, wait = 1, lock = 1): number {
  const risk = payoutRisk(owner);
  const turns = Math.min(maxTurns, Math.max(minTurns, turnsLeft(state)));
  let value = 0;
  for (let t = 1; t <= turns; t++) value += x * (wait * (1 - risk)) ** t * lock ** (t - 1);
  return logValue('effectOverTurns', 'perTurn', state, value, x, owner, minTurns, maxTurns, wait, lock, risk);
}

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
 * Measured pass rates per ice approach (900 Standard-pool self-play games, scripts/odds-recount.ts;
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
  state = laterTurns(state); // A standing input, read on the Runner's next turn (one rezBudget per board)
  const server = state.corp.servers[serverId];
  // Pricing the ice can come back here (a subroutine that trashes a card prices the rig): the guess, inside
  if (!server || pricingIce()) return PACE.success;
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
 * compares with credits) and whose tank is no way past either (runs.ts payOrTank, the Runner's own rule), stops it at blockedPass; the rest pass at the measured rates (a way past that pays no credits, a
 * tank, at tankedPass). The run is made only while the way in (the credits spent and the harm let through) costs less than
 * the steal is worth to it (unseenStealWorth at the server's own deny share `deny`, runs.ts serverDeny; the comparison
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
  // The spend is priced on the board holding the income it is paid from (as runs.ts gainWorth), so the steal odds never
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
 * Runner's answer coming for a remote's ice the rig has no way past); Jeff asked for it as a reusable piece for the
 * level-up search too. It lives beside its reader (a module of its own joined the import cycle). Its pins are
 * tests/breakerOdds.test.ts and tests/answerComing.test.ts.
 *
 * The model (`rig`: the rig alone covers the line):
 *  - A subtype an installed icebreaker breaks now (evaluate.ts breakerTypesNow: its script's `breaks`, a second subtype
 *    while it holds, a counter break while usable; 'any' breaks all) is covered: a line the rig covers
 *    gives 1. What the rig pays to break, and its strength, are the hold walk's (corp/hold.ts), not this.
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
  const rig = installedIcebreakers(state).map(c => breakerTypesNow(state, c));
  const any = rig.includes('any');
  const covered = new Set(rig.flatMap(t => (t && t !== 'any' ? t : [])));
  const open = new Set<IceSubtype>(any ? [] : ice.flatMap(c => iceSubtypes(c, state)).filter(t => !covered.has(t)));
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
 * runPrices (its own way past, the tanks together within the grip), an unknown unrezzed ice at its own price for one
 * (runs.ts unknownIcePrice, the walk's outside price: the credit guess and the run's damage risk); null where it sees no
 * way past or can neither pay nor tank the known part from `credits` (runs.ts payOrTank).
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
    const priced = i.isRezzed ? prices.get(i.instanceId) : unknownIcePrice(state, i);
    if (!priced || priced.credits >= BLOCK || priced.value >= BLOCK) return null;
    const price = i.isRezzed ? payOrTank(state, i, priced, left, damage) : priced;
    if (!price) return null;
    if (i.isRezzed) {
      left -= price.credits;
      damage += (price.damage ?? 0) - (priced.damage ?? 0);
    }
    spent += price.credits;
    lost += price.value;
  }
  return { spent, lost };
}

/**
 * The breach as the Runner prices it (runs.ts serverValue, the Runner's own owner, its table: pricing.ts modelling): the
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
  state = laterTurns(state); // The Runner's next turn, the clicks it will have (not this turn's)
  const server = state.corp.servers[serverId];
  if (!server || pricingIce()) return run * PACE.success;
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
export const centralSuccess = (state: GameState): number => PACE.hqShare * runSuccess(state, 'hq') + PACE.rdShare * runSuccess(state, 'rd');

/** Average success of a run anywhere (remotes at their typical share). */
export function anySuccess(state: GameState): number {
  const remotes = Object.values(state.corp.servers).filter(s => s.isRemote);
  const remote = remotes.length ? Math.max(...remotes.map(s => runSuccess(state, s.id))) : runSuccess(state, 'hq');
  return centralSuccess(state) + PACE.remoteShare * remote;
}

/** The lock-down per turn. */
export const lock = (): number => P(K.lockdown);

/**
 * An unseen Corp card's agenda odds, as `viewer` sees it (the viewer is passed, never read from the
 * pricing frame), over that viewer's one hidden-card pool (hiddenPool.ts centralOdds): the Runner's is HQ, R&D,
 * facedown Archives and the facedown root cards, less what the engine's marks hold certain (R-98, R-178; rules 10.2.2b,
 * 1.12.3), so installed ice and open root cards are out of the count; the Corp's is its R&D. `unseen`: the count the odds divide by, which the trap share of a central access
 * divides by too (runs.ts centralTraps, R-181). Points are the decklist's (deckAgendas). Only
 * the Corp's own card formulas pass 'corp' (tests/hiddenPool.test.ts pins the list); its models of the Runner pass 'runner'.
 */
export function agendaOdds(state: GameState, viewer: SideCode = 'runner'): { odds: number; points: number; unseen: number } {
  return memo(state, `agendaOdds:${viewer}`, () => {
    // V1-3 (arm Ac, R-98's Corp side): the Corp knows its HQ, its installed cards and Archives, so an unseen card of its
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
 * What a card does to the Runner when accessed with `advancements` counters on it in `zone` (R-181), from its entry's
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
 * subroutine the Runner can break counts as broken. Read by runs.ts priceServer for trapHit and trapCost.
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
  return at * pointGain(progress(state, 'runner'), points);
}

/**
 * One random R&D access's agenda odds: the mean over R&D's places as rdWorth and rdWin read them (runs.ts eachRdPlace over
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

/**
 * `n` damage a card does each turn for the turns left, landing with `share` a turn (a chance or a share of the turns), on a
 * card at perTurn's risk (`owner`). A damage that would flatline the Runner (damageWorth at flatlineWorth) ends the game
 * once: the chance it lands on one of those turns, at perTurn's weights, times flatlineWorth, never summed turn by turn.
 * Any other damage is perTurn of its damageWorth.
 */
export function damageEachTurn(state: GameState, n: number, share: number, owner: 'corp' | 'runner' | number): number {
  const hit = damageWorth(state, n);
  const end = flatlineWorth(state);
  if (hit < end) return perTurn(state, share * hit, owner);
  const risk = payoutRisk(owner);
  let miss = 1;
  for (let t = 1; t <= turnsLeft(state); t++) miss *= 1 - Math.min(1, Math.max(0, share * (1 - risk) ** t));
  return logValue('effectOverTurns', 'damageEachTurn', state, end * (1 - miss), n, share, owner, risk);
}

/**
 * damageEachTurn for an installed card the damage clock reads (CorpEffectContext.clockReads): only what the clock does not
 * price. The clock prices the next Corp turn's flatline step of the card's hits (certainHit); it never prices the cards a
 * hit takes or the turns after the next. So this is the cards each hit takes (n x cardRate, damageWorth's card part) over
 * the turns it lands, and the flatline steps from the second turn on (perTurn's weights), all only if the Runner lives
 * through the next Corp turn (survivesClock). A hit that would flatline the Runner takes no cards: the game once, on a
 * turn after the next. `once`: a card trashed to fire (Reaper Function, Clearinghouse) fires on one turn, so only that
 * hit's cards.
 */
export function damageAfterClock(state: GameState, n: number, share: number, owner: 'corp' | 'runner' | number, once = false): number {
  const hit = damageWorth(state, n);
  const end = flatlineWorth(state);
  const risk = payoutRisk(owner);
  const land = (t: number) => Math.min(1, Math.max(0, share * (1 - risk) ** t));
  let worth: number;
  if (hit >= end) {
    let miss = 1;
    for (let t = 2; t <= turnsLeft(state); t++) miss *= 1 - land(t);
    worth = once ? 0 : end * (1 - miss);
  } else {
    const cards = Math.min(hit, n * cardRate(state, 'runner', 'now'));
    const step = share * (hit - cards);
    worth = once ? share * cards : perTurn(state, share * cards, owner) + Math.max(0, perTurn(state, step, owner) - step * (1 - risk));
  }
  return logValue('effectOverTurns', 'damageAfterClock', state, survivesClock(state) * worth, n, share, owner, once);
}

/** The cards `n` damage takes (damageWorth's card part), if the Runner lives through the next Corp turn: a hosted damage counter's worth beside the clock. */
export const damageCardsAfterClock = (state: GameState, n: number): number => survivesClock(state) * Math.min(damageWorth(state, n), n * cardRate(state, 'runner', 'now'));

/** The chance the Runner lives through the Corp's next turn, as the damage clock reads it (evaluate.ts damageClock's odds). */
const survivesClock = (state: GameState): number => memo(state, 'survivesClock', () => 1 - flatlineOdds(state, lifeGrip(state), true));

/**
 * Worth of n net or meat damage to the Runner: the cards lost, or the game if it flatlines. `drawBack`: damage the Runner
 * chooses to take in its own run (runs.ts subroutineCost, read by the Runner on its own turn, during the run or choosing
 * it), which leaves it the clicks after the run to draw cards back (drawBackClicks); every other reader (the Corp's
 * board, a known trap, the clock at a leaf) leaves it off. `certain`: the clock reads the Corp's certain hits next turn
 * (certainHit), for damage taken now on the Runner's turn (the run prices in runs.ts and the walk). A card's worth over
 * turns leaves it off: its own hit is already among the certain hits (Prāna's counters), so reading them again
 * would price one more counter as the game. Owner of damage, both views (registry, valuation table).
 */
export function damageWorth(state: GameState, n: number, drawBack = false, grip = state.runner.grip.length, certain = false): number {
  // `grip`: the cards the Runner will hold when the damage lands (a steal at the end of a run, after the ice's damage).
  // With no click left the cards over the hand size are discarded at the end of the turn (rule 1.7.2b). Damage that lands
  // later (the Corp's turn: a leaf's clock) meets only the hand size, so it can flatline from there. Damage that lands this
  // turn (in a run, or a run being chosen: drawBack) with no click left after it takes those cards first, for nothing; only
  // the `lost` cards past them count
  const later = state.activePlayer === 'runner' && !drawBack && !state.activeRun && state.runner.clicks === 0;
  const thisTurn = state.activePlayer === 'runner' && (drawBack || !!state.activeRun) && drawBackClicks(state, drawBack) === 0;
  const held = later || thisTurn ? Math.min(state.runner.handSizeLimit ?? 5, grip) : grip;
  if (n > (thisTurn ? grip : held)) return logValue('damage', 'damageWorth', state, flatlineWorth(state), n, drawBack, grip, certain);
  const lost = thisTurn ? Math.max(0, n - (grip - held)) : n;
  const card = cardRate(state, 'runner', 'now');
  // The damage clock: the cards, and the step closer to a flatline the smaller grip leaves
  // Cards over the hand limit are discarded before the Corp's turn: they are no life against its damage
  const life = (g: number) => flatlineOdds(state, lifeGrip(state, g, false), false, { certain });
  const now = life(held);
  // Draw-back (Runner audit RUNNER-DAMAGE-NO-DRAWBACK): damage taken in the Runner's own run leaves it the clicks after the
  // run to draw cards back before the Corp's turn (rule 5.2.7c: a click draws a card). Drawing k of the n back costs k
  // clicks (P(K.click) each) and gives the k cards back; the clock is read at the grip it then holds. It draws back as many as
  // is cheapest, so a full grip does not make damage free (the clicks are paid)
  const back = drawBack ? drawBackClicks(state, true) : 0;
  let best = Infinity;
  for (let k = 0; k <= Math.min(lost, back); k++) best = Math.min(best, (lost - k) * card + k * P(K.click) + flatlineWorth(state) * (life(held - lost + k) - now));
  return logValue('damage', 'damageWorth', state, best, n, drawBack, grip, certain);
}

/**
 * The grip that will stand against the Corp's damage on its turn: at most the hand size limit (the rest is discarded
 * first). On the Runner's own turn, outside a run,
 * each click left can draw a card back, so a card played now isn't a card less against the next Corp turn yet.
 * Not for damage taken in a run: that is damageWorth's draw-back, which pays for the clicks (drawBackClicks is the one
 * count of them; free draws there would make every click spent cost life).
 */
export function lifeGrip(state: GameState, grip = state.runner.grip.length, drawBack = true): number {
  const limit = state.runner.handSizeLimit ?? 5;
  const back = drawBack && !state.activeRun ? drawBackClicks(state) : 0;
  return Math.min(limit, grip + back);
}

/**
 * The clicks the Runner has left on its own turn to draw cards back before the Corp's turn (rule 5.2.7c: a click draws
 * a card), the one count both draw-backs read (RM-DRAWBACK-TWO): lifeGrip's free draws outside a run, and damageWorth's
 * paid ones (P(K.click) each) for damage taken in a run. `runClick`: a run not yet started still takes its own click.
 */
export function drawBackClicks(state: GameState, runClick = false): number {
  if (state.activePlayer !== 'runner') return 0;
  return Math.max(0, state.runner.clicks - (runClick && !state.activeRun ? 1 : 0));
}

/** Damage a Corp card can deal in one go (its entry's damageAtOnce fact). */
function cardDamage(code: string): number {
  return CARDS[code]?.damageAtOnce ?? 0;
}

/**
 * damageThreat's values by position (F3, netrunner-ai/cache-keys/count-note.md; valueModel stateEntries): the map hangs on
 * the GameState object, the inner key is what is not in the state (skipIce, own). Before, a string key of counts left
 * which cards were out of the pool to chance, and 10.4% of checked hits were another board's value (the count's A).
 */
const threats = new WeakMap<GameState, Map<string, DamageThreat>>();
/** damageThreat's on-hit audit (test-only): with `on`, every value served from the map is worked out again and compared. */
export const threatsAudit = { on: false, checked: 0, mismatches: 0, errors: [] as number[], burstErrors: 0 };
/** Empties damageThreat's map (test-only: scripts/cache-bisect.ts): a WeakMap can't be cleared, so a new generation (valueModel clearStateEntries). */
export const clearDamageThreats = (): void => {
  clearStateEntries(threats);
  clearStateEntries(handThreats);
};

/** One hit of the damage clock: its damage, and what the Runner can pay to stop it (CardAI unlessPays), if anything. */
export interface Hit {
  damage: number;
  pays?: number;
}

/** damageThreat's result: the biggest hit, the share of damage cards, and the two biggest live hits (a second copy or the next card). */
export interface DamageThreat {
  burst: number;
  share: number;
  top: Hit[];
  /** The parts a read with more tags held starts from (taggedThreat): the live cards, the two biggest hits and the hit count of the cards with no tag use, and the cards with one. */
  live: number;
  untagged: { top: LiveHit[]; hits: number };
  tagUses: { code: string; at: number }[];
}

/** A live card's hit and its place among the live cards (a tie keeps the scan's order). */
type LiveHit = Hit & { at: number };

/**
 * The Corp's damage threat (the damage clock, Jeff's rule): the biggest
 * hit one of its cards can still deal, and the share of its cards that deal
 * damage, from the decklist less what is scored or trashed faceup; and the two biggest live hits with their pay-offs
 * (the clock's two-card term, flatlineOdds). Owner of the Corp's damage threat (registry V20). `tags`: the count held for
 * the damage read (ClockAt.tags; only threatDamage's damage reads it), kept apart in the board's map.
 */
export function damageThreat(state: GameState, corpTurn = false, tags?: number): DamageThreat {
  if (tags !== undefined && tags !== state.runner.tags) return taggedThreat(state, corpTurn, tags);
  const key = `${corpTurn}:${corpTurn}`;
  const entries = stateEntries(threats, state);
  const cached = entries.get(key);
  if (cached && !threatsAudit.on) return cached;
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const live = sideCards(state, 'corp').filter(c => !gone.has(c.instanceId));
  const tagUses = live.flatMap((c, at) => (CARDS[c.cardCode]?.tagUse ? [{ code: c.cardCode, at }] : []));
  const untagged = live.flatMap((c, at) => (CARDS[c.cardCode]?.tagUse ? [] : [hitOf(state, c.cardCode, corpTurn, at)])).filter(h => h.damage > 0);
  const threat = threatOf(live.length, { top: topTwo(untagged), hits: untagged.length }, tagUses, tagUses.map(u => hitOf(state, u.code, corpTurn, u.at)));
  if (cached) {
    // The audit (test-only, tests/handCacheAudit.test.ts): a value served from the map, worked out again on the asking board
    threatsAudit.checked++;
    if (cached.burst !== threat.burst || cached.share !== threat.share) {
      threatsAudit.mismatches++;
      threatsAudit.errors.push(Math.abs(cached.share - threat.share));
      if (cached.burst !== threat.burst) threatsAudit.burstErrors++;
    }
    return cached;
  }
  entries.set(key, threat);
  return threat;
}

/** A live card's hit (threatDamage with `held` tags, its entry's pay-off) at its place `at`. */
const hitOf = (state: GameState, code: string, corpTurn: boolean, at: number, held?: number): LiveHit => ({
  damage: threatDamage(state, code, corpTurn, held),
  pays: CARDS[code]?.unlessPays,
  at,
});

/** The two biggest hits, a tie in the live cards' order. */
const topTwo = (hits: readonly LiveHit[]): LiveHit[] => [...hits].sort((a, b) => b.damage - a.damage || a.at - b.at).slice(0, 2);

/** A threat from the cards with no tag use (their two biggest hits and their count) and the tag-use cards' hits. */
function threatOf(live: number, untagged: { top: LiveHit[]; hits: number }, tagUses: { code: string; at: number }[], tagHits: readonly LiveHit[]): DamageThreat {
  const landed = tagHits.filter(h => h.damage > 0);
  const top = topTwo([...untagged.top, ...landed]).map(({ damage, pays }) => ({ damage, pays }));
  return { burst: top[0]?.damage ?? 0, share: live ? (untagged.hits + landed.length) / live : 0, top, live, untagged, tagUses };
}

/**
 * Whether `tags` tags held move the Corp's-turn damage clock on this board (ClockAt.tags): some live tag-use card's hit
 * changes (threatDamage's damage read; damageThreat and the hand chance read only those, taggedThreat), or the certain
 * uses do. False: the clock reads the same with the tags held, so its step is 0 without the read.
 */
export function tagsMoveClock(state: GameState, tags: number): boolean {
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const codes = new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId) && CARDS[c.cardCode]?.tagUse).map(c => c.cardCode));
  if ([...codes].some(code => threatDamage(state, code, true, tags) !== threatDamage(state, code, true))) return true;
  const key = (uses: CertainUse[]) => uses.map(u => `${u.damage}:${u.clicks}:${u.credits}:${u.pays}`).join();
  return key(certainUsesOf(state, tags)) !== key(certainUsesOf(state));
}

/**
 * damageThreat with `tags` tags held (ClockAt.tags): the board's own read (cached), with the cards whose entry states a
 * tag use read again with the tags held. Only those cards' damage reads tags (threatDamage's damage read), so the rest of
 * the board's hits stand; the pair and the share are worked out again over both.
 */
function taggedThreat(state: GameState, corpTurn: boolean, tags: number): DamageThreat {
  const entries = stateEntries(threats, state);
  const key = `${corpTurn}:t${tags}`;
  const cached = entries.get(key);
  if (cached) return cached;
  const base = damageThreat(state, corpTurn);
  const threat = threatOf(base.live, base.untagged, base.tagUses, base.tagUses.map(u => hitOf(state, u.code, corpTurn, u.at, tags)));
  entries.set(key, threat);
  return threat;
}

/**
 * The damage clock's card test (the one owner of which Corp cards are its threats: damageThreat and the hand chance read
 * it): the damage `code` can deal. On the Corp's turn (`corpTurn`) ice deals none (it hits only in the Runner's own
 * runs, rule 6.9, which damageWorth prices when they happen, else the Runner holds Sure Gamble against a damage threat
 * the ice cannot deal on the Corp's turn), and only the damage the Corp deals itself counts (ownTurnDamage); otherwise
 * the card's text (cardDamage). 0: not a threat. `tags`: the count held for the damage read (ClockAt.tags).
 */
export function threatDamage(state: GameState, code: string, corpTurn: boolean, tags?: number): number {
  if (!corpTurn) return cardDamage(code);
  const type = getCardDefinition(code).type_code;
  if (type === 'ice') return 0;
  // An agenda deals its damage as it is scored (Orbital Superiority, Sting!): a threat only on a Corp turn that can score it.
  // A card whose damage comes when an agenda is scored (Djupstad Grid, Phật Gioan Baotixita: CardAI synergy 'onScore')
  // likewise, on a turn that can score any of the Corp's agendas. The gate reads the synergy tag: a tagged card whose damage
  // fires at another time reads where its damage entry fires instead
  if (type === 'agenda' ? !agendaScorable(state, code) : onScoreCard(code) && !anyAgendaScorable(state)) return 0;
  // With `tags` held (ClockAt.tags) only the damage reads them; whether an agenda can be scored is the board's
  return ownTurnDamage(taggedRead(state, tags), code);
}

const onScoreCard = (code: string): boolean => !!cardSynergy(getCardDefinition(code)).when?.includes('onScore');

/**
 * Whether the Corp's turn the clock reads can score any agenda still in its decklist (agendaScorable on each): the gate of
 * a card that deals damage as an agenda is scored. Which server the agenda is scored from is not read (a Djupstad Grid's
 * root may be hidden from the Runner), so it errs toward a threat.
 */
export function anyAgendaScorable(state: GameState): boolean {
  return memo(state, 'anyAgendaScorable', () => {
    const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
    const codes = new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId) && cardDef(c).type_code === 'agenda').map(c => c.cardCode));
    return [...codes].some(code => agendaScorable(state, code));
  });
}

/**
 * Whether an agenda of `code` could be scored on the Corp's turn the clock reads (rule 7.1: advanced to its requirement,
 * then scored as a free action): on its next turn (nextTurnMoney.ts corpNextTurn), or on the Corp's own turn the clicks
 * and credits it has left. From HQ or R&D it is installed first (a click, a new remote costs none) and advanced from 0
 * (advancesFrom); installed, the counters on a remote root card it could be (one the Runner can't see, or one known to
 * be it) count, and a counter-placing operation in the unseen pool may finish it (runs.ts advanceReach). By printed
 * requirement and public counters only, so both views read the same and nothing hidden is used (RULE-HIDDEN-INFO): an
 * advanced facedown card counts as a possible copy, which errs toward a threat.
 */
export function agendaScorable(state: GameState, code: string): boolean {
  return memo(state, `agendaScorable:${code}`, () => {
    const need = getCardDefinition(code).advancement_cost ?? Infinity;
    const turns = [corpNextTurn(state), ...(state.activePlayer === 'corp' ? [{ clicks: state.corp.clicks, credits: state.corp.credits }] : [])];
    if (turns.some(t => advancesFrom(t.clicks - 1, t.credits) >= need)) return true;
    const counters = Object.values(state.corp.servers)
      .filter(sv => sv.isRemote)
      .flatMap(sv => sv.root)
      .filter(c => hiddenFromRunner(c) || c.cardCode === code)
      .map(c => c.advancementCounters ?? 0);
    if (!counters.length) return false;
    const most = Math.max(...counters);
    const pool = onePool(state, 'runner');
    return turns.some(t => most + advanceReach(state, pool, t) >= need);
  });
}

/** handThreatCounts' values by position (as damageThreat's map: the inner key is corpTurn). */
const handThreats = new WeakMap<GameState, Map<string, { one: number; two: number }>>();

/**
 * The chance the Corp's hand on its next turn holds at least one of the clock's threats (threatDamage), as the Runner
 * sees it (rules 10.2.2a, b; 1.12.3): HQ's cards the Runner does not surely know (hqKnown's unseen), and on the Runner's
 * turn the Corp's mandatory draw, the top card of R&D (rules 5.3.2, 5.6.1; on the Corp's turn it is drawn already).
 * The unseen cards are drawn without replacement (noneFound) from the central cards the Runner cannot place (onePool,
 * centralBase), whose share of threats is centralShare's. The drawn card is R&D's top place read against the Runner's
 * marks (eachRdPlace): a known threat on top is a sure one, a known other card none, an unknown top one more pool card.
 * Named approximations: only the mandatory draw is counted (a click draw or a draw operation errs low); an HQ card seen
 * but no longer sure is a pool card; the pool counts the facedown remote root cards among the cards it draws from
 * (centralBase's convention).
 */
export function handThreatOdds(state: GameState, corpTurn = false, tags?: number): number {
  return handThreatCounts(state, corpTurn, tags).one;
}

/**
 * handThreatOdds' counts: the chance the Corp's next-turn hand holds at least one (`one`) and at least two (`two`) of the
 * clock's threats, on the same pool, draws and R&D top as handThreatOdds says (foundAtMost over the unseen cards; a known
 * threat on top is one sure threat, so the hand holds two when the unseen cards hold one more).
 */
export function handThreatCounts(state: GameState, corpTurn = false, tags?: number): { one: number; two: number } {
  const entries = stateEntries(handThreats, state);
  const key = tags === undefined || tags === state.runner.tags ? String(corpTurn) : `${corpTurn}:t${tags}`;
  const cached = entries.get(key);
  if (cached !== undefined) return cached;
  const isThreat = (code: string) => threatDamage(state, code, corpTurn, tags) > 0;
  const pool = onePool(state, 'runner');
  const { unseen } = centralBase(pool);
  const threats = centralShare(pool, isThreat) * unseen;
  // The chance `cards` drawn from the unseen cards hold at most `j` threats
  const most = (cards: number, j: number) => (unseen > 0 ? foundAtMost(unseen, threats, Math.min(cards, unseen), j) : 1);
  const n = hqKnown(state).unseen;
  let none = most(n, 0);
  let atMostOne = most(n, 1);
  if (state.activePlayer === 'runner' && state.corp.rd.length > 0) {
    let marked = 0;
    let seen = 0;
    eachRdPlace(state, 0, 1, (e, share) => (marked += isThreat(e.code) ? share : 0), (_, s) => (seen = Math.min(1, s)));
    const other = Math.max(0, seen - marked);
    none = other * most(n, 0) + (1 - seen) * most(n + 1, 0);
    atMostOne = marked * most(n, 0) + other * most(n, 1) + (1 - seen) * most(n + 1, 1);
  }
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const counts = { one: clamp(1 - none), two: clamp(1 - atMostOne) };
  entries.set(key, counts);
  return counts;
}

/**
 * "The Runner made a successful run (on `server`, if given) during their last turn" as the Corp's next turn will read
 * it: on the Runner's turn, a successful run made this turn (runsThisTurn, which the hand-over makes runnerLastTurnRuns),
 * else the last turn's. The one read of that gate for the AI (Measured Response, Complete Image, Daily Quest's income).
 */
export const ranSuccessfully = (state: GameState, server?: string): boolean => {
  if (server === undefined) return state.activePlayer === 'runner' ? state.runsThisTurn.some(r => r.successful) : ranSuccessfullyLastTurn(state);
  return (state.activePlayer === 'runner' ? state.runsThisTurn : state.runnerLastTurnRuns).some(r => r.successful && r.server === server);
};

/**
 * The damage a card can deal on the Corp's
 * own turn, from its card entry (CardAI corpTurnDamage: 0 for damage on access, rules 7.1.3 and 7.2.1, or during the
 * Runner's runs; Orbital Superiority's 4 meat only while the Runner is tagged), else from its text.
 */
export function ownTurnDamage(state: GameState, code: string): number {
  const own = CARDS[code]?.corpTurnDamage;
  if (own === undefined) return cardDamage(code);
  return typeof own === 'function' ? own(state) : own;
}

/**
 * Chance the Corp flatlines a Runner holding `grip` cards before it can
 * draw back up: near 1 once the grip is below the Corp's biggest hit,
 * falling off over a card or two above it, and only as likely as the Corp
 * is to hold a damage card on its next turn (handThreatOdds) and land it (rule 10.4.4: flatlined on damage beyond the grip).
 * On the Corp's turn (`corpTurn`, the board clock) two drawn hits count together as likely as the hand holds two threats
 * (handThreatCounts' `two`: two Measured Responses kill a grip of 5 that one does not); in both frames a hit the Runner
 * can pay off (unlessPays) lands only when its credits can't
 * (payOff).
 */
/* Share of damage threats the Corp gets to land: the entry flatlineLands. */

export function flatlineOdds(state: GameState, grip: number, corpTurn = false, at: ClockAt = {}): number { // Owner, with flatlineWorth, of the Runner's standing flatline exposure (registry V18)
  // The Corp's certain hits on its next turn (certainHit: public board cards and the HQ cards the Runner surely knows,
  // less what the Runner can pay off) come off the grip first; the deck's chance of a drawn hit is read on what is left.
  // `grip` can be below 0 (lifeGrip less damage to come)
  const credits = at.credits ?? state.runner.credits + drawBackClicks(state);
  const certain = at.certain === false ? { hit: 0, left: credits } : certainHit(state, credits, at.tags);
  const hit = certain.hit;
  if (hit > 0 && hit > grip) return 1;
  const { top } = damageThreat(state, corpTurn, at.tags);
  if (top.length === 0) return 0;
  // The drawn hits: the biggest alone, and the two biggest together (a second copy or the next card), each after the
  // Runner pays off what it can from the credits the certain hits left (payOff, the same rule as theirs)
  const one = payOff(top.slice(0, 1), certain.left).hit;
  const two = payOff(paidFirst(top), certain.left).hit;
  const lands = (burst: number) => (burst > 0 ? 1 / (1 + Math.exp((grip - hit + 0.5 - burst) / P(K.flatlineSpread))) : 0);
  // The Corp has to hold the threats (handThreatOdds: one; handThreatCounts: two) and land them (the entry flatlineLands: the clicks, the
  // credits, its choice). Two in one hand only in the Corp's-turn frame: off it the threats are every card's printed
  // damage (threatDamage), traps and ice among them, which the Corp's next-turn hand does not play
  const both = corpTurn ? handThreatCounts(state, corpTurn, at.tags).two : 0;
  return P(K.flatlineLands) * (handThreatOdds(state, corpTurn, at.tags) * lands(one) + both * Math.max(0, lands(two) - lands(one)));
}

/**
 * The Runner pays off the hits it can (unlessPays, a nested cost: 1.16.11b) in the order given, each from what the earlier
 * pay-offs left; the rest is the hit. The one pay-off rule of the damage clock: the certain hits (certainHit) and the
 * drawn ones (flatlineOdds) read it.
 */
export function payOff(hits: readonly Hit[], credits: number): { hit: number; left: number } {
  let left = credits;
  let hit = 0;
  for (const u of hits) {
    if (u.pays !== undefined && left >= u.pays) left -= u.pays;
    else hit += u.damage;
  }
  return { hit, left };
}

/** Hits in pay-off order: the biggest payable first (the Runner stops the most it can), the rest after. */
const paidFirst = <T extends Hit>(hits: readonly T[]): T[] => [...hits].sort((a, b) => (b.pays !== undefined ? b.damage : -1) - (a.pays !== undefined ? a.damage : -1));

/**
 * What a flatlineOdds read takes besides the grip. `credits`: the Runner's credits for the pay-offs (default: its credits
 * and the clicks it has left to take credits with, drawBackClicks; the same clicks also count as draws in lifeGrip, a
 * named approximation). `certain: false`: the deck's chance alone (coreDamageWorth's rest-of-game slot).
 */
export interface ClockAt {
  credits?: number;
  certain?: boolean;
  /**
   * The Runner's tags as the Corp's own-turn damage reads them (evaluate.ts tagDamage: the clock with a given tag held).
   * Only the threats' damage reads them (threatDamage, boardDamage); the pool, HQ and the money read the board as it is.
   */
  tags?: number;
}

/** The board as a damage read sees it with `tags` tags held (ClockAt.tags); the board itself when not given. */
const taggedRead = (state: GameState, tags?: number): GameState =>
  tags === undefined || tags === state.runner.tags ? state : { ...state, runner: { ...state.runner, tags } };

/** One use of a certain hit on the Corp's next turn: its damage, the clicks and credits it takes, the Runner's pay-off. */
interface CertainUse extends Hit {
  clicks: number;
  credits: number;
}

/**
 * The certain uses on a board, by position (valueModel stateEntries, as damageThreat's map): they read only the state,
 * so only the pay-off against the Runner's credits is worked out per call.
 */
const certainUses = new WeakMap<GameState, Map<string, CertainUse[]>>();

/**
 * The Corp's damage on its next turn that needs no draw, as the Runner sees it (rules 1.7.2b, 10.4.4):
 * - installed cards whose entry has boardDamage, rezzed or known to the Runner with the rez cost payable (5.6.1b: the
 *   Corp rezzes non-ice before its "turn begins" abilities, 5.6.1d);
 * - while the Corp's next turn is the one that follows (the Runner's turn), the HQ cards the Runner surely knows are
 *   there (certainHandCards, the marks: rules 10.2.2b, 1.12.3) that are operations whose entry's own-turn damage
 *   (corpTurnDamage) is live.
 * Turn-begin uses come first (no click); click uses after, most damage a click first, within the Corp's next-turn clicks
 * and its credits with the most turn-begin income it can take (nextClicks, knownIncome 'most': a payment the Corp may
 * decline counts, 9.2.8e, since any cost it asks is worth a kill; spare clicks take a credit each, 5.2.6a). So "certain"
 * is "the Corp can surely do it if it chooses". Then the
 * Runner pays off the biggest payable hits it can (unlessPays, a nested cost: 1.16.11b), each from what the earlier
 * pay-offs left; the rest is the hit, and `left` the credits the pay-offs leave (payOff). Named approximations: the
 * paid credits are not charged here; the known copy stays
 * in damageThreat's share; an operation's printed cost is its credits.
 */
export function certainHit(state: GameState, credits: number, tags?: number): { hit: number; left: number } {
  return payOff(certainUsesOf(state, tags), credits);
}

/** Whether a certain use on the board can be paid off (unlessPays): only then do the Runner's credits move the clock. */
export const payableHit = (state: GameState): boolean => certainUsesOf(state).some(u => u.pays !== undefined);

function certainUsesOf(state: GameState, tags?: number): CertainUse[] {
  const entries = stateEntries(certainUses, state);
  const key = tags === undefined || tags === state.runner.tags ? '' : `t${tags}`;
  const cached = entries.get(key);
  if (cached) return cached;
  const read = taggedRead(state, tags);
  const free: CertainUse[] = [];
  const clicked: CertainUse[] = [];
  for (const sv of Object.values(state.corp.servers)) {
    for (const c of sv.root) {
      const uses = CARDS[c.cardCode]?.boardDamage;
      if (!uses || !openInstalled(c)) continue;
      const rez = c.isRezzed ? 0 : (getCardDefinition(c.cardCode).cost ?? 0);
      for (const u of uses(read, c)) if (u.damage > 0) (u.clicks === 0 ? free : clicked).push({ damage: u.damage, clicks: u.clicks, credits: rez });
    }
  }
  if (state.activePlayer === 'runner') {
    // Only an operation whose entry states its own-turn damage: a text read (cardDamage) counts ice subroutines and
    // access damage, and an installable card's damage is its board entry's once installed
    for (const c of certainHandCards(state, 'corp')) {
      const def = getCardDefinition(c.cardCode);
      if (def.type_code !== 'operation' || CARDS[c.cardCode]?.corpTurnDamage === undefined) continue;
      const damage = ownTurnDamage(read, c.cardCode);
      if (damage > 0) clicked.push({ damage, clicks: 1, credits: def.cost ?? 0, pays: CARDS[c.cardCode]?.unlessPays });
    }
  }
  let clicks = nextClicks(state);
  let money = state.corp.credits + knownIncome(state, 'most');
  const picked: CertainUse[] = [];
  for (const u of free) {
    if (u.credits > money) continue;
    money -= u.credits;
    picked.push(u);
  }
  clicked.sort((a, b) => b.damage / Math.max(1, b.clicks) - a.damage / Math.max(1, a.clicks));
  for (const u of clicked) {
    if (u.clicks > clicks || u.credits > money + (clicks - u.clicks)) continue;
    const short = Math.max(0, u.credits - money);
    clicks -= u.clicks + short;
    money += short - u.credits;
    picked.push(u);
  }
  // The Runner pays off the biggest payable hits first
  const ordered = paidFirst(picked);
  entries.set(key, ordered);
  return ordered;
}

/**
 * The most the threat level (1.17.1a) can be when the Corp's next turn plays a threat card, from public cards and the
 * Corp's decklist (RULE-HIDDEN-INFO): the threat now; the Corp scoring first (free in its paid-ability windows, 5.6.1b,
 * 5.6.2a) an installed card it can advance to an agenda's requirement with all but one of its next-turn clicks, worth
 * the most such an agenda is; and, on the Runner's turn, its own steal this turn of the deck's biggest agenda still live.
 * An upper bound on purpose (the steal and the score are not on the boards the Runner prices: the walk's, runOutcome's).
 */
export function threatReach(state: GameState): number {
  const now = threatLevel(state);
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const agendas = sideCards(state, 'corp').filter(c => !gone.has(c.instanceId) && cardDef(c).type_code === 'agenda').map(c => cardDef(c));
  if (agendas.length === 0) return now;
  let reach = now;
  const advance = Math.max(0, nextClicks(state) - 1);
  for (const sv of Object.values(state.corp.servers)) {
    if (!sv.isRemote) continue;
    for (const c of sv.root) {
      const known = openInstalled(c) ? cardDef(c) : undefined;
      if (known && known.type_code !== 'agenda') continue;
      const can = (c.advancementCounters ?? 0) + advance;
      const points = Math.max(0, ...agendas.filter(a => (a.advancement_cost ?? 0) <= can).map(a => a.agenda_points ?? 0));
      reach = Math.max(reach, state.corp.score + points);
    }
  }
  if (state.activePlayer === 'runner') reach = Math.max(reach, state.runner.score + Math.max(0, ...agendas.map(a => a.agenda_points ?? 0)));
  return reach;
}

/* Share of turns a hand slot lost to core damage holds a card the Runner would have kept (a named guess): the entry coreSlotUse. */

/** Worth of a hand slot already lost to core damage (the damage clock already reads the lower limit). Owner of registry V19. */
export function coreSlotWorth(state: GameState): number {
  return P(K.coreSlotUse) * cardRate(state, 'runner', 'now');
}

/**
 * Worth of one more core damage beyond the card it discards (rule 5.5.3b:
 * core damage also lowers the Runner's hand size for the rest of the game):
 * the slot, and the damage clock at a full hand with the limit one lower.
 */
export function coreDamageWorth(state: GameState): number {
  const limit = state.runner.handSizeLimit ?? 5;
  // The deck's clock alone: a rest-of-game slot, not next turn's certain hit
  const clock = Math.max(0, flatlineOdds(state, limit - 1, true, { certain: false }) - flatlineOdds(state, limit, true, { certain: false }));
  return coreSlotWorth(state) + flatlineWorth(state) * clock;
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
 * server with ice in front of it (assetRisk's iced rate); false for a card not installed or in a bare server.
 */
export function corpEffect(state: GameState, code: string, rezzed = false, iced = false, slot?: RootSlot, clockReads = false): CorpEffect | undefined {
  // A rezzed card's rez cost is paid already (else rezzedWorth takes it off twice)
  const cost = rezzed ? 0 : getCardDefinition(code).cost ?? 0;
  const risk = getCardDefinition(code).type_code === 'asset' ? assetRisk(state, iced) : P(K.payoutCorpBare);
  const agenda = pointGain(progress(state, 'corp'), agendaOdds(state, 'corp').points);
  const card = cardRate(state, 'corp', 'now');
  // A tag on the Runner (ai-value-time step 2): 4 of the formulas read it, so it is worked out on the first read, at the
  // formula's entry (the readers destructure it there: same order, same pricing context) and kept for a second read
  let tag: number | undefined;
  const fx = corpFormula(state, code, { cost, agenda, card, risk, slot, clockReads, get tag() { return (tag ??= tagsWorth(state, 'corp', 1)); } });
  logValue('cardBeforeInstall', 'corpEffect', state, fx?.keep ?? NaN, code, rezzed, iced);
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
 * which is worth what it is where it will go, its keep. Undefined too with plan.rezPlacement.upgradeWorth off.
 */
export function rootSlot(state: GameState, card: CardInstance): RootSlot | undefined {
  if (!plan().rezPlacement.upgradeWorth) return undefined;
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
  if (serverId === 'hq') return PACE.hqShare;
  if (serverId === 'rd') return PACE.rdShare;
  const servers = Object.values(state.corp.servers);
  const server = servers.find(s => s.id === serverId);
  if (!server) return 0;
  const guarded = server.root.some(c => c.instanceId !== self);
  if (serverId === 'archives') return state.corp.archives.faceUp.length + state.corp.archives.faceDown.length > 0 || guarded ? PACE.archivesShare : 0;
  if (!guarded) return 0;
  return PACE.remoteShare / servers.filter(s => s.isRemote && s.root.length > 0).length;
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

/** Worth of one counter of a type on a card, priced against the board (counterValues.ts), for a card not installed yet; an unlisted counter reads the owner's default (V-B B6). */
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
 * turn-start placer's counters to come (plan.rezPlacement.rootReads).
 */
export function rezzedWorth(state: GameState, card: CardInstance, rezCost: number): number {
  const own = CARDS[card.cardCode]?.rezzed;
  const placer = !own && plan().rezPlacement.rootReads && turnStartPlacesOf(card.cardCode);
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
 * during a run is not offered for it (decideRez reads runTimed).
 */
export function firesOnIceApproach(card: CardInstance): boolean {
  return cardDef(card).type_code !== 'ice' && !!getCardScript(card.cardCode)?.triggers?.approach_ice;
}

/**
 * A trap the Runner has accessed (spec-jeff-games-48-50.md Part D; card.runnerKnows): the Runner saw it (7.1.2) and
 * learned it through a rule (10.2.2b), and the Corp saw that access too, so it knows the Runner knows. Advancing it no
 * longer reads as an agenda, and the Runner has no reason to access it again. Read by placedCounterWorth and corpAI's
 * install scoring (trap roots).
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
    // The owner's step on the board's own term (corpBoardValue's arguments): the steal by its server is in agendaWorth (V-B B6)
    const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId))?.id;
    const worth = (n: number) => agendaWorth(state, n, advancementRequirement(state, card), def.agenda_points ?? 1, server);
    return logValue('agenda', 'placedCounterWorth', state, worth(card.advancementCounters + count) - worth(card.advancementCounters), card);
  }
  let total = 0;
  for (let k = 0; k < count; k++) total += placedOneWorth(state, k ? { ...card, advancementCounters: card.advancementCounters + k } : card);
  return total;
}

/**
 * `n` advancement counters placed by an effect, at their best place as `viewer` sees it: on an installed root card (the
 * placed-counter owner, placedCounterWorth; a card hidden from the Runner by its odds of being an agenda, corpBoardValue's
 * facedown step), or on an agenda from HQ installed this turn (handValues.ts hqAgendaInstallWorth with the counters less
 * without them: the install is the hand's either way): the Corp's view by the agendas in HQ, the Runner's by the chance HQ holds one
 * (hiddenPool.ts hqKnown, zoneAgendaOdds). The Runner prices an unseen agenda's step over its pool's agendas, each at its own
 * advancement cost and points (runnerAgendaMix), not at their mean: the step is not linear in the cost. Installed ice is not read (a stated approximation: no tag use's
 * counters go there today). Each counter is not capped at the advance it saves (turnStartPlacerWorth's cap): those arrive
 * one a turn on a card the Corp would advance anyway, while counters placed at once are tempo, the agenda scored turns
 * sooner (agendaWorth's turns and steal exposure). The one price of counters an effect places (a card's placesCounters fact).
 */
export function countersPlacedWorth(state: GameState, n: number, viewer: SideCode): number {
  let best = 0;
  const overMix = (step: (cost: number, points: number) => number) => runnerAgendaMix(state).reduce((sum, a) => sum + a.share * step(a.cost, a.points), 0);
  for (const server of Object.values(state.corp.servers))
    for (const card of server.root) {
      if (viewer === 'runner' && hiddenFromRunner(card)) {
        const c = card.advancementCounters;
        const step = overMix((cost, points) => agendaWorth(state, c + n, cost, points, server.id) - agendaWorth(state, c, cost, points, server.id));
        best = Math.max(best, remoteAgendaOdds(state, server, card) * step);
      } else best = Math.max(best, placedCounterWorth(state, card, n));
    }
  const fromHq = (requirement: number, points: number) => hqAgendaInstallWorth(state, requirement, points, n) - hqAgendaInstallWorth(state, requirement, points);
  if (viewer === 'corp') {
    for (const card of state.corp.hq) if (cardDef(card).type_code === 'agenda') best = Math.max(best, fromHq(advancementRequirement(state, card), cardDef(card).agenda_points ?? 1));
  } else if (state.corp.hq.length > 0) {
    const k = hqKnown(state);
    const holds = k.agendas > 0 ? 1 : 1 - (1 - zoneAgendaOdds(state).hq) ** k.unseen;
    if (holds > 0) best = Math.max(best, holds * overMix(fromHq));
  }
  return best;
}

/**
 * The counters one use of `code` places (its placesCounters fact: Moon Pool, Vladisibirsk City Grid, Hype Machine, The
 * Holo Man) at countersPlacedWorth, as the card's keep reads it, in the frame's view (pricing.ts runnerFrame): asked once per decision on its root board
 * (the anchor inDecision made) and read on every board the decision prices, as handValues.ts iceServers is. A keep is
 * read on every leaf, and the counters' best place reads the Corp's agendas and remotes, which one turn barely moves
 * (a stated approximation: a leaf that installs or scores an agenda reads the root's place). Outside a decision, the
 * asking board's own. Priced as a draw's average is: the cards it weighs at their listed keeps.
 */
export function keptCountersWorth(state: GameState, code: string): number {
  const root = pricing().anchor?.root ?? state;
  const n = countersOneUsePlaces(code, root);
  const viewer: SideCode = runnerFrame() ? 'runner' : 'corp';
  // Inside, the board's cards are at their listed keeps (pricing `averaging`, evaluate.ts averagedCardValue): the best
  // place weighs the assets an agenda's install would trash (handValues.ts hqAgendaInstallWorth), and their worth can read
  // this keep again
  return memo(root, `keptCounters:${n}:${frameKeys().context}`, () => withPricing({ averaging: true }, () => countersPlacedWorth(root, n, viewer)));
}

/**
 * The agendas of the Runner's hidden-card pool (hiddenPool.ts poolAgendas), by distinct advancement cost and points, each
 * with its share of them; with none left, the pool's mean agenda (hiddenPool.ts poolAgendaMean, which reads no keep) at share 1. Kept
 * per board.
 */
function runnerAgendaMix(state: GameState): { cost: number; points: number; share: number }[] {
  return memo(state, 'runnerAgendaMix', () => {
    const pool = onePool(state, 'runner');
    const codes = poolAgendas(pool);
    if (codes.length === 0) {
      const mean = poolAgendaMean(pool);
      return [{ cost: mean.agendaCost, points: mean.agendaPoints, share: 1 }];
    }
    const groups = new Map<string, { cost: number; points: number; share: number }>();
    for (const code of codes) {
      const def = getCardDefinition(code);
      const cost = def.advancement_cost ?? 3;
      const points = def.agenda_points ?? 2;
      const g = groups.get(`${cost}:${points}`) ?? { cost, points, share: 0 };
      g.share += 1 / codes.length;
      groups.set(`${cost}:${points}`, g);
    }
    return [...groups.values()];
  });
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

