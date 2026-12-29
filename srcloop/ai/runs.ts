import { CardInstance, GameState } from '../core';
import { runDestination } from '../core/engine/priority';
import { RunFlag, runFlagOf } from '../core/engine/flags';
import type { RedirectFacts } from './cards/types';
import { BLOCK, BLOCKED, type IcePrice, payOrTank, spendCost, total } from './subroutineCosts';
import { runBudget } from './breakPlans';
import { approachCost, bioroidClicks, bypassesAhead, icePrice, iceTrashOn } from './iceCosts';
import { TRASHER, unseenRoute } from './unseenIce';
import { breachAccesses, breachedServer } from './accessPrices';
import { breachRest, offeredValueWin } from './breachWorth';
import { damageMark } from './damageClock';

/**
 * What the rest of a run is worth to the Runner once it is under way (runRestWorth: the ice ahead, the breach) and the
 * prices of the run's ice (runPrices), with the run's shared types (RunOptions, RunnerMemory). The run's parts have
 * their own owners, each reading no value from this file: subroutineCosts.ts (a subroutine, a toll), breakPlans.ts (the
 * break solver), iceCosts.ts (an ice and its approach), serverOdds.ts (what a server holds), accessPrices.ts (one
 * access) and breachWorth.ts (one breach). Like them it reads only public information: rezzed ice, rezzed cards and
 * advancement counters; unrezzed ice and unrezzed root cards are guesses.

/** Cards the Runner has already accessed (instance id -> card code), so it doesn't keep checking them. */
export type RunnerMemory = Map<string, string>;

/** A run's worth at most this over the click's price is no gain (rounding in the walk's sums): reader 1's rule (runner/read.ts), and the run an answer begins (promptOutcome.ts scoreOutcome). */
export const NOTHING = 1e-9;

/**
 * A trashed installed card the damage clock reads, and what its trash was priced at: the playout takes the card off the
 * after board and gives the price back, so its leaf reads the clock without it (runner/read.ts runOutcome).
 */
export interface OffClock {
  id: string;
  worth: number;
}

export interface RunOptions {
  /**
   * The question gathers no Corp run stoppers (runner/walkView.ts gatherRun): the Runner's line with the stoppers left
   * out, as the tests compare it.
   */
  noStoppers?: boolean;
  bonusCredits?: number;
  extraAccesses?: number;
  /** Tread Lightly: what each unrezzed ice's rez cost is increased by (the card's entry holds the amount, 30012), so it's less likely to be rezzed. */
  rezTax?: number;
  /** Worth (in credits) the run's card adds if the run is successful, beyond the breach. */
  successBonus?: number;
  /** The on-score damage card (damageClock.ts isOpenScoreHit) the successBonus trashes (Pinhole Threading), and the price of it in the bonus. */
  successOffClock?: OffClock;
  /**
   * The root card the successBonus is the trash of (Pinhole Threading): an end whose purse can't pay it (accessPrices.ts
   * accessTrash) gets neither the bonus nor successOffClock. Left out, the bonus is no trash and every successful end gets it.
   */
  successTrash?: CardInstance;
  /** Cards the run's card draws if the run is successful (Jailbreak): a success rider, priced by walkWorth.ts successRiders at cardRate. */
  successDraws?: number;
  /**
   * Credits the Runner gains if the run is successful (Clean Getaway; Red Team's `take`). The gain is
   * one number, walkWorth.ts successGain (with `successTake`), priced by the walk on the credit owner's slide at the
   * success end's pool (EndParts.payoff) and carried on the success end board by runOutcome and the ranking's row.
   */
  successCredits?: number;
  /**
   * Credits the Runner gains when the run ends, successful or not (Raindrops Cut Stone: "When that run ends ... gain
   * 3"): walkWorth.ts cardGain, on every end of the card's run, after any breach (so not in the access's purse).
   */
  endCredits?: number;
  /** Credits gained per credit the Corp loses on success, up to `upTo`, sized at the end's Corp credits (Transfer of Wealth: 3, 2 each). */
  successTake?: { upTo: number; per: number };
  /** The installed card the success credits leave (Red Team's hosted credits), by instance id. */
  successFrom?: string;
  /** Aircheck: only the run's own credits can be spent, not the pool. */
  poolLocked?: boolean;
  /** Eru, Beatriz: a successful run breaches this server instead (with extraAccesses there). */
  breachAs?: string;
  /** The run card's redirect at the approach (its entry's runFacts.redirect, runEventOptions; the walk's redirect node). */
  redirect?: RedirectFacts;
  /** S-Dobrado: the first ice encountered is bypassed. */
  bypassFirst?: boolean;
  /** Alarm Clock's run under way (bypassesAhead, from the run's effects): the first ice encountered can be bypassed for 2 clicks. Never planned. */
  alarmClock?: boolean;
  /** Shred: the first time the Corp would end the run, it goes on unless the Corp trashes X cards from HQ (X: the server's root); the walk's WalkBoard.firstEnd. */
  firstEndUnless?: 'hqTrashRoot';
  /** Window of Opportunity: a rezzed ice is derezzed as the run begins. */
  derezOne?: boolean;
  /** Privileged Access, Burner: a successful run breaches nothing (its worth is successBonus). */
  noBreach?: boolean;
  memory?: RunnerMemory;
}

/**
 * Each ice's way past on one run, with the tanks together survived (rules 9.8.7b, 10.4.4): icePrice, and while the
 * rezzed ice's tank damage adds up to more than the grip, the tank whose break costs least more per card saved is
 * broken instead (its `noDamage` price). Null when no choice leaves the damage within the grip. First, the ice the
 * Runner's trashers take at the largest saving in price (iceTrashOn), an ice whose own tank is a flatline counted as no
 * way past; not one of `bypassed`, which the run skips.
 */
export function runPrices(state: GameState, ices: CardInstance[], bypassed?: Set<string>): Map<string, IcePrice> | null {
  const prices = new Map(ices.map(ice => [ice.instanceId, icePrice(state, ice)] as const));
  const trashed = iceTrashOn(state, bypassed?.size ? ices.filter(i => !bypassed.has(i.instanceId)) : ices, (ice, trash) => {
    const price = prices.get(ice.instanceId)!;
    return ((price.damage ?? 0) > state.runner.grip.length ? total(price.noDamage ?? BLOCKED) : total(price)) - total(trash);
  });
  for (const [id, trash] of trashed) prices.set(id, { ...trash, trash: true });
  const damageOf = () => ices.reduce((n, ice) => n + (ice.isRezzed ? prices.get(ice.instanceId)!.damage ?? 0 : 0), 0);
  for (let damage = damageOf(); damage > state.runner.grip.length; damage = damageOf()) {
    const options = ices
      .filter(ice => ice.isRezzed && prices.get(ice.instanceId)!.noDamage)
      .map(ice => {
        const p = prices.get(ice.instanceId)!;
        return { ice, alt: p.noDamage!, extra: (total(p.noDamage!) - total(p)) / (p.damage ?? 1) };
      })
      .sort((a, b) => a.extra - b.extra);
    if (options.length === 0) return null;
    prices.set(options[0].ice.instanceId, options[0].alt);
  }
  return prices;
}

/**
 * What the rest of a run in progress is still worth to the Runner: the breach, less what the ice still ahead will cost to get past
 * (none if some of it can't be). A choice made during a run (pay or end the run, gain credits, derez or skip
 * an ice further in) changes this; the board alone never saw it, only that the run was still going.
 */
export function runRestWorth(state: GameState, memory?: RunnerMemory): number {
  const run = state.activeRun;
  if (!run || run.isJackedOut) return 0;
  // Nothing stolen or trashed for the rest of this run (the engine's RunFlag.cannotStealOrTrash: Trebuchet's trace): the
  // breach is worth nothing (row 19's noSteal, the walk's end board)
  if (runFlagOf(run, RunFlag.cannotStealOrTrash) > 0) return 0;
  if (run.breachInstead === 'none') return 0; // 'none': no breach follows, so no server worth
  const server = state.corp.servers[run.server];
  if (!server) return 0;
  const pos = run.icePosition;
  // Ice not yet passed: further in, and the one being approached (an encounter in progress is priced by its own answer).
  // With the Runner's position empty, server.ice[pos] is the ice just outward of it, already passed (rules 6.2.4, 6.2.6b).
  // No position at all: every ice is ahead in the Initiation Phase (6.9.1), none past the innermost or on a server without
  // any, through the approach, the success and the breach (6.9.4, 6.9.5)
  const ahead = server.ice.filter((_, i) => (pos === null ? run.phase === 'initiation' : i < pos || (i === pos && run.phase === 'approach_ice' && !run.positionEmpty)));
  const skip = ahead.some(ice => ice.isRezzed) ? bypassesAhead({ ...state, activeRun: { ...run, encounter: null } }, ahead, !!run.encounter) : new Set<string>();
  let credits = 0;
  let lost = 0;
  let damage = 0;
  // The ice ahead by its own price; the unrezzed ice together below (unseenRoute), a known one too (a named approximation)
  const up = ahead.filter(ice => ice.isRezzed);
  const prices = runPrices(state, up, skip);
  if (!prices) return 0; // a flatline on the way in whatever is broken (10.4.4)
  for (const price of prices.values()) {
    if (total(price) === BLOCK) return 0;
    credits += price.credits;
    lost += price.value;
    damage += price.damage ?? 0;
  }
  // Once the breach has begun, only what is still to come (the cards already accessed, and the one a prompt is about, are
  // priced by their own answers: counted here too they were a double count, the 0.8 in scoreOutcome partly hiding it)
  if (damage > state.runner.grip.length) return 0; // a flatline on the way in (10.4.4)
  // No way in past the bank (1.16.1: a cost that can't be paid in full can't be paid): the rezzed ice ahead, outermost
  // first, is paid from runBudget; an ice whose priced break the money left can't pay is let through instead where its
  // subroutines allow (payOrTank: tankPrice, its damage within the grip), else the run ends short of the breach; then the server's
  // approach toll from what is left (approachCost, the clicks after the bioroids' click breaks). The ice the run bypasses
  // (bypassesAhead, as iceCreditsAhead reads it) takes nothing. So the rest of a run is priced on money the Runner has, and
  // never falls as the bank grows
  const rezzed = up.filter(ice => !skip.has(ice.instanceId));
  let left = runBudget(state);
  for (const ice of [...rezzed].reverse()) {
    const price = prices.get(ice.instanceId)!;
    const way = payOrTank(state, ice, price, left, damage);
    if (!way) return 0;
    left -= way.credits;
    credits += way.credits - price.credits;
    lost += way.value - price.value;
    damage += (way.damage ?? 0) - (price.damage ?? 0);
  }
  if (!approachCost(state, runDestination(run), state.runner.clicks - bioroidClicks(state, rezzed.filter(ice => !prices.get(ice.instanceId)!.trash)), left, true)) return 0;
  // The server the run breaches (breachedServer), not the attacked one; before the breach, with the rig's and cards' extra
  // accesses less what they spend (accessPrices.ts breachAccesses), as the walk's breach end prices them
  const breached = breachedServer(run);
  const rest = breachRest(state);
  const extra = rest?.under ? { accesses: 0, offered: 0, cost: 0 } : breachAccesses(state, breached, { runServer: run.server, before: run.extraAccesses });
  // Over the ways the unrezzed ice can end from what the rezzed ice leaves (unseenIce.ts): the breach of those that get in,
  // at the grip they leave, less what each spends, with the clicks left to draw back, as the walk's end prices them
  const grip = state.runner.grip.length - damage;
  const mark = (cards: number) => damageMark(state, cards, state.runner.clicks);
  let worth = 0;
  for (const o of unseenRoute(state, ahead.filter(ice => !ice.isRezzed), { corp: state.corp.credits, left, grip, spent: [...prices.values()].some(p => p.trash) ? [TRASHER] : [] })) {
    const breach = o.in ? offeredValueWin(state, breached, run.extraAccesses + extra.accesses, extra.offered, memory, rest, grip - o.damage).value - extra.cost : 0;
    worth += o.p * (breach - spendCost(state, credits + o.credits) - o.harm - (o.damage > 0 ? mark(damage + o.damage) - mark(damage) : 0));
  }
  return Math.max(0, worth - lost);
}

