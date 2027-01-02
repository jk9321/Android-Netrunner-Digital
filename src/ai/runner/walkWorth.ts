/**
 * The price on top of the Runner's walk, the worth of an end board. Read in play through runner/runLine.ts and the readers.
 *
 * The contract: the worth reads only the question's constants and the end board's fields, so the walk's memo is
 * sound (every path quantity it reads is an end-board field, in the reading's key). Each quantity is priced once, on the
 * end board, by today's owner (`RULE-ONE-OWNER`), never per step:
 *   credits spent    spendCost on the question's board (what they are spent from), the pool spent and the unknown ice's
 *                    guessed credits in one call; a gain at the credit slide. The hosted and stealth credits
 *                    spent, each card's at its own counterWorth (cardCredits.ts), with the counters
 *   clicks           runClick a click (the run's own when planning, and each click the line spends)
 *   cards lost       damageWorth for the cards damage and a plan's discards take (one call on the total; the
 *                    discards' owner, which the plans' value reads too), and
 *                    coreStep for the core damage (its hand size at the end's grip and clicks; SUB_RULES' core rule's form)
 *   tags             tagCost a tag taken
 *   counters         the counters spent (counterValues.ts counterSteps), by rig card
 *   rig cards        runnerEffect for a card trashed (runBypasses' price of a card used up; trashedCardCost where the
 *                    entry has none), bouncedCardPrice for a card bounced (Lethe: a reinstall, not a loss; SUB_ROWS' toGrip)
 *   labels           SUB_RULES' price of each effect the walk cannot carry (knownSubroutineCost, 2 when unknown)
 *   Corp credits     the Corp's credits the line moves (a rez paid, a gain), on every end, by the
 *                    credit's owner as the Runner prices the Corp's (sideCreditValue's marginal, creditsLessCost; the
 *                    playout's leaf prices the same credits through sideCreditValue: one owner)
 *   the breach       serverValue on the end board (its pool, tags, rig and the Corp's credits; the grip it holds; its purse
 *                    for the access's steal and trash costs: BreachRest.purse), the
 *                    rig's extra accesses less their cost (breachAccesses), the success credits and bonus (RunOptions)
 *   unknown ice      icePrice's credits (unknownIcePrice: for each unknown unrezzed ice ahead, their damage risk
 *                    together on top of the line's own damage; rezTax's share), the wasted-credit share (outsidePrice); a known one is walked
 * A flatline is the game lost (flatlineWorth). The no-steal breach (row 19) is worth no breach; the discards' owner is
 * damage and the bounced card's bouncedCardPrice (the rig-wide card). A
 * noBreach or no-steal end prices the success riders (6.9.5a); a no-steal end still prices no trap's downside (row 19,
 * a known gap).
 */
import { CardInstance, GameState } from '../../core';
import { hiddenFromRunner } from '../../core/engine/helpers';
import { availableCredits, counters } from '../../core/engine/cardEffects';
import { runnerEffect } from '../effectValues';
import { coreStep, damageMark, drawBackBoard, flatlineOdds, lifeGrip } from '../damageClock';
import { counterSteps, counterWorth, countersWorth, firstCounterPriced } from '../counterValues';
import { RATES, cardRate, creditsLessCost, flatlineWorth, memo, stealWinWorth } from '../valueModel';
import { runnerCardValue } from '../cardValues';
import { profileOf } from '../cardProfiles';
import { offeredValueWin, serverValue } from '../breachWorth';
import { accessTrash, arrangeLineWorth, breachAccesses } from '../accessPrices';
import { corpRezzes, creditNeeds, overUnseen, unknownIcePrice, unrezzedRouteRisk } from '../iceCosts';
import { runBudget } from '../breakPlans';
import { heldRelief } from '../iceValues';
import { searchedPays } from '../keptInstall';
import { asRezzed, bouncedCardPrice, creditCost, knownSubroutineCost, runClick, spendCost, tagCost, trashedCardCost } from '../subroutineCosts';
import type { OffClock, RunOptions } from '../runs';
import type { BreachPurse } from '../accessPrices';
import { iceSubroutines } from '../../core/engine/ice';
import type { RunnerQuestion } from './walkView';
import { type CardPayer, cardSpendWorth, leftAfter, runPayers, takeRate } from './cardCredits';
import { P } from '../pricing';
import { K } from '../params';

/** An end board (4.2's table), the fields the worth reads. */
export interface EndBoard {
  kind: 'breach' | 'out' | 'jack';
  pool: number;
  clicks: number;
  /** Run-only credits left (they go back as the run ends: no worth). */
  fund: number;
  hosted: number;
  stealth: number;
  /** Credits left on the cards that pay only programs' costs (no access money; their spend is priced in counters). */
  programs: number;
  grip: number;
  /** Cards damage took (net, meat and core), and of them the core damage. */
  damage: number;
  core: number;
  /** A plan's grip discards (Audrey v2). */
  discard: number;
  tags: number;
  virus: number[];
  power: number[];
  gone: number[];
  /** The ice a program of the grip was installed at (WalkState.gripAt). */
  gripAt?: string;
  bounced: number[];
  noSteal: boolean;
  /** The effects the walk cannot carry, `${ice}#${sub}|${kind}|${text}`, sorted. */
  labels: string[];
  corp: number;
  /** The ice the Corp rezzed on the line (WalkState.up, sorted), rezzed on the boards after it. */
  up: string[];
  /** The Corp's run stoppers used on the line (WalkState.stop: `${stopper}.${use}` into the target's stoppers). */
  stop?: string[];
  /** The Corp's cards its encounter choices lost on the line (WalkState.lost). */
  lost?: string[];
  /** How many times the line ran the server again after a stopper's end (WalkState.reran): every run but the last ended. */
  reran?: number;
  /** The server the line's redirect took the run to (WalkState.dest; Traversal.arrive), breached in place of the target. */
  dest?: string;
  /** The Runner jacked out before it met any of the unknown ice (outerIce). */
  short?: true;
}

/** The outside price of the unknown ice ahead (D4: today's policy, unchanged), and the pool kept back for it. */
export interface Outside {
  credits: number;
  lost: number;
  waste: number;
  /** The ice whose damage risk the end's price adds (endParts), at `share`. */
  unknown: CardInstance[];
  share: number;
}

/**
 * The price of the unrezzed ice ahead (`credits`, `lost`, `waste`) for the ice the walk passes unread, the unknown ones
 * (one price per ice; a known one is walked, never guessed): each
 * unknown unrezzed ice at rezTax's share, the wasted-credit share of the credits paid outward of an unknown unrezzed ice
 * the Corp can rez. S-Dobrado's run takes an unknown unrezzed outermost ice free (runBypasses' rule).
 */
/** D4's rez policy for unknown unrezzed ice: the Corp rezzes when it can pay the least (outsidePrice; plannedFirstIce). */
export const corpCanRez = (state: GameState, options: RunOptions): boolean => corpRezzes(state, 1 + (options.rezTax ?? 0));

export function outsidePrice(state: GameState, q: RunnerQuestion, options: RunOptions): Outside {
  const out: Outside = { credits: 0, lost: 0, waste: 0, unknown: [], share: 1 };
  const sv = state.corp.servers[q.server];
  if (!sv) return out;
  const planning = q.entry.kind === 'start';
  const skip = planning && options.bypassFirst && q.unrezzed[0] && q.unrezzed[0] === sv.ice[sv.ice.length - 1] ? q.unrezzed[0] : undefined;
  const share = options.rezTax ? P(K.rezTaxShare) : 1;
  const from = q.entry.kind === 'start' || q.entry.kind === 'begin' ? sv.ice.length - 1 : q.entry.pos;
  // The unknown ice together, their damage risk apart: it depends on the line's own damage and the clicks it leaves (endParts)
  const unknown = q.unrezzed.filter(ice => ice !== skip);
  const price = unknownIcePrice(state, unknown);
  out.credits += share * price.credits;
  out.lost += share * price.value;
  out.unknown = unknown;
  out.share = share;
  // A run event's bonus is the plan's only: mid-run runBudget (availableCredits) holds
  // the run's credits already
  const budget = (options.poolLocked ? 0 : runBudget(state)) + (planning ? (options.bonusCredits ?? 0) : 0);
  const canRez = corpCanRez(state, options);
  // The waste term: a named approximation, creditNeeds of the rezzed ice
  // outward of an unknown unrezzed one the Corp can rez, per ice and not the walk's line. A known
  // unrezzed ice is walked, so it is never a waste trigger and never counts in `paidOutside` (whether it is
  // rezzed is the line's, which a constant of the question cannot read). Named approximation: on a server with a
  // known and an unknown unrezzed ice, the walk spends the Corp's credits on the known one's rez while this guess for the
  // unknown one reads the Corp's credits before the walk (corpCanRez, icePrice, unrezzedRouteRisk), so the Corp's money
  // is counted for both (tests/runnerV8KnownIce.test.ts pins it)
  let paidOutside = 0;
  const rezzed = sv.ice.filter((c, i) => c.isRezzed && i <= from);
  const { needs } = creditNeeds(state, rezzed, undefined, state.activeRun?.encounter ? sv.ice[from] : null);
  for (let i = from; i >= 0; i--) {
    const ice = sv.ice[i];
    if (ice.isRezzed) paidOutside += Math.min(needs.get(ice.instanceId)!, budget);
    else if (canRez && paidOutside > 0 && hiddenFromRunner(ice)) {
      const spare = budget - paidOutside;
      out.waste += paidOutside * (spare < 2 ? P(K.outsideWasteBroke) : spare < 4 ? P(K.outsideWasteShort) : P(K.outsideWasteRich));
    }
  }
  return out;
}

/** The ice outward of all the unknown ice: a jack-out after one of them has met none of it (EndBoard.short). */
export function outerIce(state: GameState, q: RunnerQuestion, outside: Outside): Set<string> {
  const ice = state.corp.servers[q.server]?.ice ?? [];
  const first = Math.max(...outside.unknown.map(u => ice.findIndex(c => c.instanceId === u.instanceId)));
  return new Set(ice.slice(first + 1).map(c => c.instanceId));
}

/**
 * The clock's step (registry V18, flatlineOdds) from a line that lands opening the Corp's "successful run during their
 * last turn" cards (ranSuccessfully: Measured Response, Complete Image) for its next turn, at the line's start grip
 * and credits: the landed end board less the same board shut. 0 when a run already landed this turn or the line
 * doesn't land. The line's spend and damage are read on the landed board (drawBackBoard), so the three steps add up.
 */
export function openedStep(state: GameState, clicks: number, landed?: string): number {
  if (landed === undefined || state.runsThisTurn.some(r => r.successful)) return 0;
  const odds = (b: GameState) => flatlineOdds(b, lifeGrip(b, b.runner.grip.length, false), false);
  return flatlineWorth(state) * Math.max(0, odds(drawBackBoard(state, clicks, landed)) - odds(drawBackBoard(state, clicks)));
}
/**
 * What a line costs the Runner in cards and tags, the one owner of the sum: the cards damage and a plan's discards took,
 * the "successful run" cards a landing opens (openedStep), the core damage's step, and the tags over the line's start
 * (`tags`). `landed`: the server its successful run names. Read by endParts and the steal search (runner/read.ts stealEnd).
 */
export function lineHarm(state: GameState, tags: number, e: EndBoard, landed?: string, lost = 0): { damage: number; tags: number } {
  const taken = e.damage + e.discard;
  return {
    // Kept on the board by every other input (most end boards of a question share them)
    damage: memo(state, `walkDamage:${taken}|${e.core}|${e.clicks}|${e.grip}|${lost}|${landed ?? ''}`, () =>
      damageMark(state, taken, e.clicks, lost, landed) + openedStep(state, e.clicks, landed) + (e.core > 0 ? coreStep(drawBackBoard(state, e.clicks, landed), e.core, e.grip) : 0)
    ),
    tags: e.tags > tags ? (e.tags - tags) * tagCost(state) : 0,
  };
}
/** The question's card-credit payers (cardCredits.ts runPayers), once per board. */
const payersOf = (state: GameState): CardPayer[] => memo(state, 'walkRunPayers', () => runPayers(state));

/**
 * The purse's parts for the card credits an end board left (`e.hosted`, `e.stealth`, and the after-success
 * credits `success`, payers of kind `success` the line did not trash, `gone`): the fund with the credits
 * that vanish as the run ends, and each kept credit's worth in the engine's order (accessPrices.ts BreachPurse.keptRates). A part
 * of the end board's sums no payer holds is kept at the default rate (cardCredits.ts cardTakes).
 */
function leftPurse(state: GameState, first: { hosted: number; stealth: number }, e: EndBoard, gone: ReadonlySet<string>): { fund: number; keptRates: number[]; success: number } {
  const payers = payersOf(state).filter(p => p.kind !== 'success' || !gone.has(p.card.instanceId));
  const success = payers.reduce((n, p) => n + (p.kind === 'success' ? p.n : 0), 0);
  const left = leftAfter(afterEncounter(state), payers, first.hosted - e.hosted, first.stealth - e.stealth);
  const cards = e.hosted + e.stealth + success;
  const kept = cards - Math.min(left.vanishing, cards);
  const rates = left.rates.slice(0, kept);
  while (rates.length < kept) rates.push(takeRate(state, { card: null, kept: true }));
  return { fund: e.fund + (cards - kept), keptRates: rates, success };
}

/**
 * The purse an end board leaves for the access (endParts, runner/read.ts stealEnd): its pool (`pool`, with the credits its
 * success gained), the run-only credits, its clicks, and the card credits' parts (leftPurse).
 */
export function endPurse(state: GameState, first: { hosted: number; stealth: number }, e: EndBoard, gone: ReadonlySet<string>, pool = e.pool): BreachPurse {
  const { success, ...left } = leftPurse(state, first, e, gone);
  return { pool, runOnly: e.fund + e.hosted + e.stealth + success, clicks: e.clicks, ...left };
}

/**
 * The purse of a live access board, read by the access decision
 * (breachWorth.ts accessAnswer, through runnerPorts) as the walk's end board's purse is built above (endParts, leftPurse): the pool
 * the engine lets pay (none while Aircheck locks it: availableCredits less the rest), the run-only credits that may still pay
 * (the bonus credits and the bad publicity fund, rules 10.6.2; the hosts' and the run payers' credits, cardCredits.ts
 * runPayers: the engine's creditSources), the part that vanishes as the run ends (the fund, an event's hosted credits),
 * each kept credit's worth in the engine's order (leftAfter), and the clicks. An access with no run (accessOnly, Detente):
 * the pool alone, as the engine pays there (no run payer).
 */
export function accessPurse(state: GameState): BreachPurse {
  const run = state.activeRun;
  const total = availableCredits(state, 'runner');
  if (!run || run.accessOnly) return { pool: total, runOnly: 0, fund: 0, clicks: state.runner.clicks, keptRates: [] };
  // The program-only payers' credits pay no access cost (rules 1.10.4b), and the engine's total holds none of them;
  // the after-success payers are listed only before the success (walk/runCredits.ts successPayers), when the engine's
  // total holds none of them either
  const payers = payersOf(state).filter(p => p.kind !== 'programs' && p.kind !== 'success');
  const hosted = payers.reduce((n, p) => n + p.n, 0);
  const fund = run.bonusCredits + (run.badPublicityCredits ?? 0);
  const left = leftAfter(state, payers, 0, 0);
  return { pool: total - fund - hosted, runOnly: fund + hosted, fund: fund + left.vanishing, clicks: state.runner.clicks, keptRates: left.rates };
}

function afterEncounter(state: GameState): GameState {
  const run = state.activeRun;
  if (!run || (!Object.keys(run.encounter?.boosts ?? {}).length && !Object.keys(run.runBoosts ?? {}).length)) return state;
  return memo(state, 'walkAfterEncounter', () => ({ ...state, activeRun: { ...run, runBoosts: {}, ...(run.encounter ? { encounter: { ...run.encounter, boosts: {} } } : {}) } }));
}

/** The price of a label (an effect the walk cannot carry), by SUB_RULES: the effect's text, or its subroutine's. */
export function labelPrice(state: GameState, label: string): number {
  const [where, , text] = label.split('|');
  if (text) return knownSubroutineCost(state, text) ?? P(K.subUnknown);
  const [id, sub] = where.split('#');
  const ice = Object.values(state.corp.servers).flatMap(s => s.ice).find(c => c.instanceId === id);
  const sublabel = ice ? iceSubroutines(state, ice)[Number(sub)]?.label : undefined;
  return (sublabel ? knownSubroutineCost(state, sublabel) : undefined) ?? P(K.subUnknown);
}

/**
 * An end board's worth by its parts, each priced once by its owner (the table above). The planner's
 * playout reads the parts, so a quantity the rest of the turn's board carries (credits, cards, tags, counters, rig cards)
 * is priced by the playout's leaf and not again here (runner/read.ts runOutcome).
 */
export interface EndParts {
  breach: number;
  money: number;
  clicks: number;
  damage: number;
  tags: number;
  counters: number;
  lostCards: number;
  labels: number;
  /** The unknown ice's outside price (lost, the damage risk and the wasted credits' spend). */
  outside: number;
  /**
   * The Corp's credits the line moved, as the Runner prices the Corp's credits (creditsLessCost,
   * sideCreditValue's own marginal): a cost when the Corp gains, below 0 when it spends (a rez the fold makes costs the Corp).
   */
  corpMoney: number;
  /**
   * The Corp's cards a run stopper the Corp used cost it (the end's `stop`: LEO's bioroid, Event
   * Horizon, Anoetic Void's HQ cards), at the Runner's worth of each (the use's `loss`, gathered by its owners): a gain.
   */
  corpLoss: number;
  /**
   * The run card's success credits (successGain) on a successful end,
   * at the credit owner's slide from the end's pool (creditCost: the walk's spend owner, so the line's credit effect is
   * slide(have - spent + gain) - slide(have)), less the counters it takes off its card (successFrom, at counterWorth). Raw:
   * endWorth weights it by 1 - win like the spends; runOutcome and the ranking's row give that back and carry the gain on
   * their board. 0 on an end that is not the card's success (successful, not a rerun). With its endCredits on
   * every end (cardGain).
   */
  payoff: number;
  /**
   * The breach's chance to win the game (10.3.1c), P(at least one winning steal), in [0, 1]; 0
   * on an end with no breach. The parts above are raw: endWorth weights the line's spends by 1 - win.
   */
  win: number;
  /**
   * The winning steal is certain once the line gets in (win 1, nothing paid outside the walk),
   * so the planner's playout ends the game there (runner/read.ts runOutcome sets the winner).
   */
  sure: boolean;
  /** The known root cards the breach trashes on the line's purse (breachWorth.ts purseTrashes): the counters they place go on the after board (read.ts). */
  trashes: number;
  /** Of those and the run card's own, the ones the damage clock reads (OffClock): off the after board, their price given back (read.ts). */
  offClock?: OffClock[];
  /** The part of the grip's installed program's worth this end is not given: it stopped short of the server (GripUse.ifIn); in lostCards already. */
  ifIn?: number;
}

/**
 * The worth of an end board: the question's constants (`state`, `q`, `options`, the outside price) and its fields only.
 * In the share of the breach that wins (10.3.1c) the line's spends buy nothing, the game is over, so they
 * are weighted by 1 - win. The outside price stays whole: the unknown ice's credits and cards are paid before
 * the breach is known to win, and on a line that never reaches it. A flatline before the access is its own end
 * (flatlineLoss), so the damage here was survived and is weighted with the rest.
 */
export function endWorth(state: GameState, q: RunnerQuestion, options: RunOptions, outside: Outside, pool0: number, e: EndBoard, lost = 0, breaches?: BreachMemo): number {
  const p = endParts(state, q, options, outside, pool0, e, lost, breaches);
  const k = 1 - p.win;
  // The Corp's lost cards never more than the game itself: the price of ice counts what it protects over the turns to
  // come, so at match point a trashed ice would outbid the winning steal behind it. The part itself stays raw: the
  // readers that put it on their own board give it back whole (runner/read.ts runOutcome)
  const corpLoss = p.corpLoss > 0 ? Math.min(p.corpLoss, stealWinWorth(state, 'runner')) : p.corpLoss;
  return p.breach - k * p.money - k * p.clicks - k * p.damage - k * p.tags - k * p.counters - k * p.lostCards - k * p.labels - p.outside - k * p.corpMoney + k * corpLoss + k * p.payoff;
}

/**
 * The run's start-of-run surcharge on its spend, the one owner of the learnable K.runSpend (w): (w - 1) x the
 * Runner's own spend on the line, weighted like endWorth's spends by 1 - win, plus the outside price once. The Runner's
 * own spend: the credits it pays (money while the line spends, not a net gain), the clicks, the cards damage takes, the
 * tags, the counters, the rig cards lost, the labels; never the Corp's credits or the gains. Read where a run is started,
 * on top of the walk's worth: the ranking's row (runner/read.ts runRow) and the planner's playout (runOutcome). The walk
 * itself (its line choice, the in-run readers, prompts' runRest) prices at w = 1. At w = 1 it is 0,
 * returned before any product (a part may be infinite), so play at 1 is today's bit for bit.
 */
export function runSpendSurcharge(p: EndParts): number {
  const w = P(K.runSpend);
  if (w === 1) return 0;
  const own = Math.max(0, p.money) + p.clicks + p.damage + p.tags + p.counters + p.lostCards + p.labels;
  return (w - 1) * ((1 - p.win) * own + p.outside);
}

/**
 * One question's breach worths (runLine.ts askRun's): the breach part reads only the end board's pool, tags, clicks, rig
 * cards gone, Corp credits, grip and the purse's parts (the fund, hosted and stealth credits apart), with the question's
 * constants, so it is kept by those fields (breachMemoKey), with its chance to win the game (EndParts.win).
 */
export type BreachMemo = Map<string, { breach: number; win: number; trashes: number; offClock?: OffClock[] }>;

/**
 * The breach memo's key: the end board's fields the breach part reads (audit AI-V3-MEMO-KEYS-MISS-FUND: the
 * purse's parts apart, since the purse prices the fund apart from the hosted and stealth credits, accessPrices.ts purseSpend).
 * And `reran`, since the purse holds the card's success credits only on its own run's success (successGain). With a rig card
 * whose first counter has its own price (steppedCards), its counters too: a trash is priced from the ones the line leaves.
 */
export const breachMemoKey = (e: EndBoard, stepped: readonly number[] = []): string => `${e.pool}|${e.tags}|${e.clicks}|${e.gone}|${e.corp}|${e.grip}|${e.fund}|${e.hosted}|${e.stealth}|${e.programs}|${e.up}|${e.dest ?? ''}${e.reran ? '|r' : ''}${stepped.length ? `|c${stepped.map(i => `${e.virus[i]}.${e.power[i]}`)}` : ''}`;

const steppedByRig = new WeakMap<readonly CardInstance[], number[]>();
/** The places in the question's rig of the cards whose first counter has its own price (counterValues.ts firstCounterPriced). */
export function steppedCards(rig: readonly CardInstance[]): number[] {
  let at = steppedByRig.get(rig);
  if (!at) steppedByRig.set(rig, (at = rig.flatMap((c, i) => (firstCounterPriced(c.cardCode) ? [i] : []))));
  return at;
}

/** The breach's part of an end board (EndParts): its worth, its chance to win and what its sure trashes leave. */
type Breached = Pick<EndParts, 'breach' | 'win' | 'trashes' | 'offClock'>;
/**
 * The breach part of an end, averaged over the damage the unknown ice may do on the way (overUnseen, at rezTax's share as
 * its price is): each at the grip that damage leaves, before any draw (the draws come after the run). Damage over the grip
 * ends the game on the way (10.4.4), which its price holds, so there is no breach there. The trashes are the full grip's
 * (they are paid from the purse, which the damage doesn't move).
 */
function breachPart(state: GameState, q: RunnerQuestion, options: RunOptions, outside: Outside, e: EndBoard, breaches?: BreachMemo): Breached {
  if (e.kind !== 'breach') return { breach: 0, win: 0, trashes: 0 };
  const full = breachAt(state, q, options, e, breaches);
  if (outside.unknown.length === 0) return full;
  const at = new Map<number, Breached>([[0, full]]);
  const met = (t: number): Breached | undefined => {
    if (t > e.grip) return undefined;
    if (!at.has(t)) at.set(t, breachAt(state, q, options, { ...e, grip: e.grip - t }, breaches));
    return at.get(t);
  };
  const mixed = (part: 'breach' | 'win'): number => {
    const mean = overUnseen(state, outside.unknown, t => met(t)?.[part] ?? 0);
    return outside.share === 1 ? mean : outside.share * mean + (1 - outside.share) * full[part];
  };
  return { ...full, breach: mixed('breach'), win: mixed('win') };
}
/** The breach part of one end board, at the grip it holds (kept in the question's memo by breachMemoKey). */
function breachAt(state: GameState, q: RunnerQuestion, options: RunOptions, e: EndBoard, breaches?: BreachMemo): Breached {
  const first = q.first;
  const rig = q.rig;
  let breach = 0;
  let win = 0;
  let trashes = 0;
  let offClock: OffClock[] | undefined;
  const stepped = steppedCards(rig);
  const breachKey = breaches && breachMemoKey(e, stepped);
  const kept = breachKey !== undefined ? breaches!.get(breachKey) : undefined;
  if (kept !== undefined && e.kind === 'breach' && !e.noSteal && !options.noBreach) {
    breach = kept.breach;
    win = kept.win;
    trashes = kept.trashes;
    offClock = kept.offClock;
  }
  else if (e.kind === 'breach' && !options.noBreach) {
    // The server the walk's redirect took the run to (one owner, the walk's node: Traversal.arrive)
    const id = e.dest ?? options.breachAs ?? q.server;
    const gone = new Set(e.gone.map(i => rig[i].instanceId));
    // A card whose first counter has its own price holds the counters the line left it, so a trash is priced from them
    const held = (c: CardInstance): CardInstance => {
      const i = stepped.find(j => rig[j].instanceId === c.instanceId);
      return i === undefined ? c : { ...c, tokens: { ...c.tokens, virus: e.virus[i], power: e.power[i] } };
    };
    const keep = (list: CardInstance[]) => {
      const left = gone.size ? list.filter(c => !gone.has(c.instanceId)) : list;
      return stepped.length ? left.map(held) : left;
    };
    const r = state.runner;
    // A run card's "if successful" credits are gained as the run becomes successful (rules
    // 6.7.4 and 6.9.5a), before the breach (6.9.5b), so the access's pool holds them; their worth stays the gain below
    const gained = successGain(options, e);
    const pool = e.pool + gained;
    const board: GameState = {
      ...state,
      ...(e.reran ? { activeRun: null } : {}),
      runner: { ...r, credits: pool, tags: e.tags, clicks: e.clicks, rig: { ...r.rig, programs: keep(r.rig.programs), hardware: keep(r.rig.hardware), resources: keep(r.rig.resources) } },
      corp: { ...state.corp, credits: e.corp, ...(e.up.length ? { servers: rezzedOn(state, e.up) } : {}) },
    };
    // The rig's and cards' extra accesses on the end board, as every other price here reads it: a rig card the line lost
    // (gone) adds none, the line's tags are the ones a tagged access reads; for a run on the attacked server
    const extra = e.noSteal ? { accesses: 0, offered: 0, cost: 0 } : breachAccesses(board, id, { runServer: q.server, before: options.extraAccesses ?? 0 });
    // The access reads the end board's purse (the pool and run-only credits the line left, its clicks), so the
    // line's spend is charged once, here in the worth, not again by accessCredits' per-ice subtraction. The
    // fund apart, the run-only credits that vanish as the run ends and so cost nothing when they pay (accessPrices.ts purseSpend)
    // The card credits the line left, in the engine's order: those that vanish with the run join the fund
    // (free, as the purse prices the fund), the rest each at its card's counterWorth (cardCredits.ts)
    // The credits that pay once the run is successful (Fencer Fueno; rules 1.10.4c, 6.9.5a-b) join the purse here,
    // at the breach, and nowhere in the walk: no ice is met after the success
    const purse = endPurse(state, first, e, gone, pool);
    // An end that cannot steal or trash still breaches (the run is successful,
    // 6.9.5a-b): what the access does to the Runner (a known trap, a rezzed card's hit, BANGUN), never a gain (min 0), the
    // breach-access cards' counters not spent on it, and no win. Not memoised (breachMemoKey has no noSteal field)
    if (e.noSteal) breach = Math.min(0, serverValue(board, id, options.extraAccesses ?? 0, options.memory, { purse, noSteal: true }, e.grip));
    else {
      const priced = offeredValueWin(board, id, (options.extraAccesses ?? 0) + extra.accesses, extra.offered, options.memory, { purse }, e.grip);
      breach = priced.value - extra.cost;
      win = priced.win;
      trashes = priced.trashes;
      offClock = priced.offClock;
      // A rig card's arrange instead of the breach, then its click breach of the card put on top (accessPrices.ts arrangeLineWorth),
      // where it beats the breach: the same comparison the arrange prompt's answer makes (breachWorth.ts accessAnswer)
      const arranged = arrangeLineWorth(board, id, e.clicks);
      if (arranged !== undefined && arranged > breach) {
        breach = arranged;
        win = 0;
        trashes = 0;
        offClock = undefined;
      }
    }
    breach += successRiders(state, options);
    if (breachKey !== undefined && !e.noSteal) breaches!.set(breachKey, { breach, win, trashes, offClock });
  } else if (e.kind === 'breach') {
    // A run with no breach (noBreach) is still successful (6.9.5a, 6.9.5b): the riders alone
    // The bonus of a trash only where the line leaves the credits to pay it
    const unpaid = options.successTrash && !accessTrash(state, options.successTrash, endPurse(state, first, e, new Set(e.gone.map(i => rig[i].instanceId)), e.pool + successGain(options, e)), e.grip);
    breach = successRiders(state, unpaid ? { ...options, successBonus: 0 } : options);
    if (options.successOffClock && !unpaid) offClock = [options.successOffClock];
  }
  return { breach, win, trashes, offClock };
}
/**
 * endWorth's parts (EndParts). `lost`: grip cards the asked board lost by chance before the walk (LineOptions.lost).
 * `breaches`: the question's breach memo (BreachMemo), for a caller that asks many end boards of one question.
 */
export function endParts(state: GameState, q: RunnerQuestion, asked: RunOptions, outside: Outside, pool0: number, e: EndBoard, lost = 0, breaches?: BreachMemo): EndParts {
  // The rerun after a stopper's end is a new run (5.2.7f): its breach has none of
  // the first run's riders (the options' run card facts) and none of the first run itself (activeRun, on its board below)
  const options: RunOptions = e.reran ? { memory: asked.memory, noStoppers: asked.noStoppers } : asked;
  const first = q.first;
  const rig = q.rig;
  const { breach, win, trashes, offClock } = breachPart(state, q, options, outside, e, breaches);
  // Credits: the pool (from the walk's start, `pool0`: the pool less what is kept back for the unknown ice) and the unknown
  // ice's guessed credits, in one call. The hosted and stealth credits the line spent are not on
  // the pool's slide: each card's at its own counterWorth, priced with the counters below (cardCredits.ts)
  // A line that lands made a successful run (6.9.5a): the server its record names, as the end board's (read.ts)
  const landed = e.kind === 'breach' ? e.dest ?? q.server : undefined;
  const spent = pool0 - e.pool + outside.credits;
  // The spend at the end's grip and clicks left (drawBackBoard, as damageMark reads them): the clock's credit step
  // The parts below that many end boards share are kept on the board by every other input they read (memo)
  const money = memo(state, `walkMoney:${spent}|${e.clicks}|${e.grip}|${landed ?? ''}`, () =>
    spent >= 0 ? spendCost(drawBackBoard(state, e.clicks, landed), spent, e.grip) : -creditCost({ ...state, runner: { ...state.runner, credits: state.runner.credits - spent } }, -spent)
  );
  const clicks = memo(state, 'walkClick', () => runClick(state)) * ((q.entry.kind === 'start' ? 1 : 0) + q.clicks - e.clicks);
  const { damage, tags } = lineHarm(state, first.tags, e, landed, lost);
  const [hosted, stealth, programs] = [first.hosted - e.hosted, first.stealth - e.stealth, first.programs - e.programs];
  let counters = memo(state, `walkCardSpend:${hosted}|${stealth}|${programs}`, () => cardSpendWorth(afterEncounter(state), payersOf(state), hosted, stealth, programs));
  for (let i = 0; i < rig.length; i++) {
    const v = first.virus[i] - e.virus[i];
    const p = first.power[i] - e.power[i];
    // A trojan's counters that break its host are priced by the ice, not by their count: what the host's price gets back
    if (v > 0) counters += counterSteps(afterEncounter(state), rig[i], 'virus', e.virus[i], v) + heldRelief(state, rig[i], first.virus[i]) - heldRelief(state, rig[i], e.virus[i]);
    if (p > 0) counters += counterSteps(afterEncounter(state), rig[i], 'power', e.power[i], p);
  }
  let lostCards = 0;
  const placed = e.gripAt === undefined ? undefined : q.board.fromGrip?.[e.gripAt];
  const inWorth = new Set(placed?.trash === undefined ? [] : [placed.trash, ...(q.board.rigHosts?.[placed.trash] ?? [])]);
  for (const i of e.gone) {
    // The program trashed for the install, and what it hosted, are in the install's worth
    if (inWorth.has(i)) continue;
    if (e.bounced.includes(i)) lostCards += bouncedCardPrice(state);
    // The card as it leaves, its counters the end board's (AirbladeX "when it is empty, trash it": its spent counters
    // are priced above, so the card's own worth, which is its counters, is not priced again; RULE-ONE-OWNER). Its
    // rig worth as the board loses it, the hook plus the counters it holds (countersWorth, as addRigCard sums)
    else lostCards += memo(state, `walkLostCard:${rig[i].instanceId}|${e.virus[i]}|${e.power[i]}`, () => lostCardPrice(state, rig[i], e.virus[i], e.power[i]));
  }
  const ifIn = placed?.ifIn && !searchedPays(e) ? placed.ifIn : 0;
  if (placed) lostCards -= placed.worth - ifIn;
  let labels = 0;
  for (const l of e.labels) labels += labelPrice(state, l);
  const moved = first.corp - e.corp;
  const corpMoney = moved !== 0 ? memo(state, `walkCorpMoney:${moved}`, () => -creditsLessCost(state, 'corp', 'runner', moved)) : 0;
  // The unknown ice's damage on top of the line's own, both drawn back once with the clicks the line leaves. On every end,
  // also one that stops short of that ice (a named approximation: the end board doesn't say how far the line got). Only the
  // chance that the first of it kills is left off a jack-out before it (`short`): going on commits the Runner to that ice
  // alone, as it may jack out again behind it (6.1.5a, 6.9.4c), so that chance is what the jack-out saves
  const taken = e.damage + e.discard;
  const mark = (t: number) => damageMark(state, taken + t, e.clicks, lost, landed);
  const risk = outside.unknown.length === 0 ? 0 : outside.share * memo(state, `walkUnseen:${outside.unknown.length}|${taken}|${e.clicks}|${lost}|${landed ?? ''}`, () => unrezzedRouteRisk(state, outside.unknown, mark));
  const saved = !e.short ? 0 : outside.share * memo(state, `walkNextKill:${taken}|${e.clicks}|${lost}`, () => unrezzedRouteRisk(state, outside.unknown.slice(0, 1), t => (taken + t > state.runner.grip.length ? mark(t) : mark(0))));
  const outsideCost = outside.lost + risk - saved + (outside.waste > 0 ? spendCost(state, outside.waste) : 0);
  let corpLoss = 0;
  for (const u of e.stop ?? []) {
    const [si, ui] = u.split('.').map(Number);
    corpLoss += q.target.stoppers![si].uses[ui].loss;
  }
  // ZATO's trashed ice and Anvil's other card, at the reader's price (SearchIce.trashLoss, anvilLoss)
  for (const l of e.lost ?? []) {
    const ice = q.target.ice.find(i => l.startsWith(`${i.id}:`));
    corpLoss += (l.endsWith(':z') ? ice?.trashLoss : ice?.anvilLoss) ?? 0;
  }
  const sure = win >= 1 && outside.credits === 0 && outside.lost === 0 && risk === 0 && outside.waste === 0;
  // The card's credits at the owner's slide from the end's pool (the question's credits less the line's spend)
  const g = cardGain(options, e);
  let payoff = 0;
  if (g > 0) {
    payoff = creditCost({ ...state, runner: { ...state.runner, credits: state.runner.credits - spent + g } }, g);
    const from = options.successFrom ? [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources].find(c => c.instanceId === options.successFrom) : undefined;
    if (from) payoff -= g * counterWorth(state, from, 'credit');
  }
  return { breach, money, clicks, damage, tags, counters, lostCards, labels, outside: outsideCost, corpMoney, corpLoss, payoff, win, sure, trashes, ...(offClock ? { offClock } : {}), ...(ifIn ? { ifIn } : {}) };
}

/** The run card's own run was successful on this end: a breach end that is not a rerun (5.2.7f: a rerun's success is the rerun's). */
export const cardSucceeded = (e: Pick<EndBoard, 'kind' | 'reran'>): boolean => e.kind === 'breach' && !e.reran;

/**
 * The credits the run card gains on this end, one number for every reader (the access's
 * purse, the payoff, runOutcome's after board, the ranking's row): its successCredits, and its successTake sized at the
 * end's Corp credits (Transfer of Wealth: 2 for each of up to 3 the Corp loses, 6.9.5a); 0 unless the card's run succeeded.
 */
export function successGain(options: RunOptions, e: Pick<EndBoard, 'kind' | 'reran' | 'corp'>): number {
  if (!cardSucceeded(e)) return 0;
  const take = options.successTake;
  return Math.max(0, options.successCredits ?? 0) + (take ? take.per * Math.min(take.upTo, Math.max(0, e.corp)) : 0);
}

/**
 * The credits the run card gains on this end, for the payoff, runOutcome's after board and the ranking's row:
 * successGain, and its endCredits on every end of its run, successful or not (Raindrops Cut Stone; the run ends, 6.9.6),
 * gained after any breach, so the access's purse holds only successGain.
 */
export const cardGain = (options: RunOptions, e: Pick<EndBoard, 'kind' | 'reran' | 'corp'>): number => successGain(options, e) + Math.max(0, options.endCredits ?? 0);

/**
 * A run card's success riders (successBonus, the successDraws; the credits are EndParts.payoff), on every successful
 * end. Jailbreak's draw ("If successful, draw 1 card", 6.9.5a) is a rider here, each card
 * at the owner of a drawn card (cardRate, class 'now': drawn mid-turn into the grip), once per question board.
 */
function successRiders(state: GameState, options: RunOptions): number {
  const draws = options.successDraws ?? 0;
  const drawn = draws > 0 ? draws * memo(state, 'successDrawRate', () => cardRate(state, 'runner', 'now')) : 0;
  return (options.successBonus ?? 0) + drawn;
}

/** The Corp's servers with the ice of `up` rezzed (the line's rezzes; each one the Runner knows, 1.12.5). */
export function rezzedOn(state: GameState, up: string[]): GameState['corp']['servers'] {
  const ids = new Set(up);
  const servers = { ...state.corp.servers };
  for (const [id, sv] of Object.entries(servers)) if (sv.ice.some(c => ids.has(c.instanceId))) servers[id] = { ...sv, ice: sv.ice.map(c => (ids.has(c.instanceId) ? { ...asRezzed(state, c), runnerKnows: true } : c)) };
  return servers;
}

/**
 * One rig card's loss as the end board prices it (`endParts`' lostCards, its one owner): the card as
 * it leaves, with `virus` and `power` counters, at its rig worth plus the counters it holds. Its rig worth is the
 * `runner` hook; with no hook, a card with a payout profile (Telework Contract, Open Market) is addRigCard's term
 * (evaluate.ts runnerRigValue: `RATES.rigCardScale * runnerCardValue` at its hosted credits, which count there and not
 * again as a counter); any other card with no hook (every icebreaker) is the rig-wide `trashedCardCost`
 * (not yet a known breaker lost at its coverage delta). A trojan its rezzed host's price carries (Botulus) adds what that
 * price gets back (iceValues.ts heldRelief). runLine.ts runnerReading's takePrice reads it as the take's
 * static price.
 */
export function lostCardPrice(state: GameState, card: CardInstance, virus: number, power: number): number {
  const gone = { ...card, tokens: { ...card.tokens, virus, power } };
  const fx = runnerEffect(state, gone.cardCode, gone);
  const worth = fx ?? (profileOf(gone.cardCode) ? RATES.rigCardScale * runnerCardValue(gone.cardCode, state, gone, counters(gone, 'credit')) : trashedCardCost(state));
  return worth + countersWorth(state, gone, 'virus') + countersWorth(state, gone, 'power') + heldRelief(state, card, virus);
}

/** A flatline (10.4.4): the game lost. */
export const flatlineLoss = (state: GameState): number => -flatlineWorth(state);
