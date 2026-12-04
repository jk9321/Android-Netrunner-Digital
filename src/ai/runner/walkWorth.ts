/**
 * R-C1 W1 commit 2: the price on top of the Runner's walk, the worth of an end board (brief rc1-w1-runner-question.md rev
 * 1, "The price on top"; S4, S7, M5). Read in play since W2 through runner/runLine.ts and the readers.
 *
 * The contract (4.2): the worth reads only the question's constants and the end board's fields, so the walk's memo is
 * sound (every path quantity it reads is an end-board field, in the reading's key). Each quantity is priced once, on the
 * end board, by today's owner (`RULE-ONE-OWNER`), never per step:
 *   credits spent    spendCost on the question's board (what they are spent from), the pool spent and the unknown ice's
 *                    guessed credits in one call (S7); a gain at the credit slide. R-146: the hosted and stealth credits
 *                    spent, each card's at its own counterWorth (cardCredits.ts), with the counters
 *   clicks           runClick a click (the run's own when planning, and each click the line spends)
 *   cards lost       damageWorth for the cards damage and a plan's discards take (one call on the total), and
 *                    coreDamageWorth for each core damage (its hand size; SUB_RULES' core rule's form)
 *   tags             tagCost a tag taken
 *   counters         counterWorth a counter spent, by rig card
 *   rig cards        runnerEffect for a card trashed (runBypasses' price of a card used up; trashedCardCost where the
 *                    entry has none), SUB_RULES' "to the grip" price for a card bounced (Lethe: a reinstall, not a loss)
 *   labels           SUB_RULES' price of each effect the walk cannot carry (knownSubroutineCost, 2 when unknown)
 *   Corp credits     V8 (rev 1, red team S3): the Corp's credits the line moves (a rez paid, a gain), on every end, by the
 *                    credit's owner as the Runner prices the Corp's (sideCreditValue's marginal, creditsLessCost; the
 *                    playout's leaf prices the same credits through sideCreditValue: one owner)
 *   the breach       serverValue on the end board (its pool, tags, rig and the Corp's credits; the grip it holds; its purse
 *                    for the access's steal and trash costs, Rev 1 S2: BreachRest.purse), the
 *                    rig's extra accesses less their cost (breachAccesses), the success credits and bonus (RunOptions)
 *   unknown ice      today's policy, unchanged (D4): icePrice's credits and value and unrezzedDamageRisk for each unknown
 *                    unrezzed ice ahead (rezTax's share), the wasted-credit share (outsidePrice); a known one is walked (V8)
 * A flatline is the game lost (flatlineWorth). The no-steal breach (row 19) is worth no breach: listed for the
 * coordinator's ruling (M5), as are the discards' owner and the bounced card's. R-204: a noBreach or no-steal end prices
 * the success riders (6.9.5a); a no-steal end still prices no trap's downside (row 19 / M5, left for R-D).
 */
import { CardInstance, GameState } from '../../core';
import { hiddenFromRunner } from '../../core/engine/helpers';
import { availableCredits } from '../../core/engine/cardEffects';
import { coreDamageWorth, damageWorth, runnerEffect } from '../effectValues';
import { counterWorth, countersWorth } from '../counterValues';
import { cardRate, creditsLessCost, flatlineWorth, memo } from '../valueModel';
import { breachAccesses, creditCost, iceCreditNeed, icePrice, knownSubroutineCost, runBudget, runClick, serverValue, serverValueWin, spendCost, tagCost, trashedCardCost, unrezzedDamageRisk } from '../runs';
import type { BreachPurse, RunOptions } from '../runs';
import { iceSubroutines } from '../../core/engine/ice';
import type { RunnerQuestion } from './walkView';
import { type CardPayer, cardSpendWorth, leftAfter, runPayers, takeRate } from './cardCredits';

/** An end board (4.2's table), the fields the worth reads. */
export interface EndBoard {
  kind: 'breach' | 'out' | 'jack';
  pool: number;
  clicks: number;
  /** Run-only credits left (they go back as the run ends: no worth). */
  fund: number;
  hosted: number;
  stealth: number;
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
  bounced: number[];
  noSteal: boolean;
  /** The effects the walk cannot carry, `${ice}#${sub}|${kind}|${text}`, sorted. */
  labels: string[];
  corp: number;
  /** V8 (rev 1, red team S2): the ice the Corp rezzed on the line (WalkState.up, sorted), rezzed on the boards after it. */
  up: string[];
  /** R-D 2e: the Corp's run stoppers used on the line (WalkState.stop: `${stopper}.${use}` into the target's stoppers). */
  stop?: string[];
  /** R-D 2e: the line ran the server again after a stopper's end (WalkState.reran): two runs, the first ended. */
  reran?: boolean;
  /** R-211 (R-D 2c-2): the server the line's redirect took the run to (WalkState.dest; Traversal.arrive), breached in place of the target. */
  dest?: string;
}

/** The outside price of the unknown ice ahead (D4: today's policy, unchanged), and the pool kept back for it. */
export interface Outside {
  credits: number;
  lost: number;
  waste: number;
}

/**
 * The price of the unrezzed ice ahead (`credits`, `lost`, `waste`; moved here from the deleted runScore, untangle U1c) for
 * the ice the walk passes unread, the unknown ones (V8: one price per ice; a known one is walked, never guessed): each
 * unknown unrezzed ice at rezTax's share, the wasted-credit share of the credits paid outward of an unknown unrezzed ice
 * the Corp can rez. S-Dobrado's run takes an unknown unrezzed outermost ice free (runBypasses' rule).
 */
/** D4's rez policy for unknown unrezzed ice: the Corp rezzes when it can pay the least (outsidePrice; plannedFirstIce). */
export const corpCanRez = (state: GameState, options: RunOptions): boolean => state.corp.credits >= 1 + (options.rezTax ?? 0);

export function outsidePrice(state: GameState, q: RunnerQuestion, options: RunOptions): Outside {
  const out: Outside = { credits: 0, lost: 0, waste: 0 };
  const sv = state.corp.servers[q.server];
  if (!sv) return out;
  const planning = q.entry.kind === 'start';
  const skip = planning && options.bypassFirst && q.unrezzed[0] && q.unrezzed[0] === sv.ice[sv.ice.length - 1] ? q.unrezzed[0] : undefined;
  const share = options.rezTax ? 0.3 : 1;
  for (const ice of q.unrezzed) {
    if (ice === skip) continue;
    const price = icePrice(state, ice);
    out.credits += share * price.credits;
    out.lost += share * (price.value + unrezzedDamageRisk(state, ice));
  }
  // A run event's bonus is the plan's only (R-C1 CP1 fix round, red team R2-4): mid-run runBudget (availableCredits) holds
  // the run's credits already
  const budget = (options.poolLocked ? 0 : runBudget(state)) + (planning ? (options.bonusCredits ?? 0) : 0);
  const canRez = corpCanRez(state, options);
  const from = q.entry.kind === 'start' || q.entry.kind === 'begin' ? sv.ice.length - 1 : q.entry.pos;
  // The waste term: a second named D4 approximation (Rev 1 S4b; D2's allowed list), iceCreditNeed of the rezzed ice
  // outward of an unknown unrezzed one the Corp can rez, per ice and not the walk's line. V8 (rev 1, red team S4, rule
  // (i)): a known unrezzed ice is walked, so it is never a waste trigger and never counts in `paidOutside` (whether it is
  // rezzed is the line's, which a constant of the question cannot read). Named D4 approximation: on a server with a
  // known and an unknown unrezzed ice, the walk spends the Corp's credits on the known one's rez while this guess for the
  // unknown one reads the Corp's credits before the walk (corpCanRez, icePrice, unrezzedDamageRisk), so the Corp's money
  // is counted for both (tests/runnerV8KnownIce.test.ts pins it)
  let paidOutside = 0;
  for (let i = from; i >= 0; i--) {
    const ice = sv.ice[i];
    if (ice.isRezzed) paidOutside += Math.min(iceCreditNeed(state, ice), budget);
    else if (canRez && paidOutside > 0 && hiddenFromRunner(ice)) {
      const spare = budget - paidOutside;
      out.waste += paidOutside * (spare < 2 ? 0.5 : spare < 4 ? 0.25 : 0.1);
    }
  }
  return out;
}

/**
 * W2 bar 6: the asked board as the end board's prices read it once the line is played (one copy per board, on its memo).
 * The draw-back (5.2.7c: a click draws a card) reads the clicks the line leaves, at most one a card the stack holds;
 * a counter kept is priced without this encounter's and run's boosts, which expire with them (3.9.5b and c, 10.3.1b:
 * Botulus's counter had read the breaker as boosted).
 */
function drawBackBoard(state: GameState, clicks: number): GameState {
  const at = Math.max(0, Math.min(clicks, state.runner.stack.length)) + (state.activeRun ? 0 : 1);
  return at === state.runner.clicks ? state : memo(state, `walkDrawBack:${at}`, () => ({ ...state, runner: { ...state.runner, clicks: at } }));
}
/**
 * The walk's damage mark (S4), the one owner of a grip card lost to damage or by chance in the run under way (W2 bar 6):
 * `cards` lost on the line and `lost` before it (prompts.ts walkDamage; still counted in the grip the damage lands on),
 * drawn back with the clicks the line leaves (`clicks`, drawBackBoard).
 */
export function damageMark(state: GameState, cards: number, clicks: number, lost = 0): number {
  const n = cards + lost;
  return n > 0 ? damageWorth(drawBackBoard(state, clicks), n, state.activePlayer === 'runner', state.runner.grip.length + lost) : 0;
}
/** The question's card-credit payers (cardCredits.ts runPayers), once per board. */
const payersOf = (state: GameState): CardPayer[] => memo(state, 'walkRunPayers', () => runPayers(state));

/**
 * R-146: the purse's parts for the card credits an end board left (`e.hosted`, `e.stealth`): the fund with the credits
 * that vanish as the run ends, and each kept credit's worth in the engine's order (runs.ts BreachPurse.keptRates). A part
 * of the end board's sums no payer holds is kept at the default rate (cardCredits.ts cardTakes).
 */
function leftPurse(state: GameState, first: { hosted: number; stealth: number }, e: EndBoard): { fund: number; keptRates: number[] } {
  const left = leftAfter(afterEncounter(state), payersOf(state), first.hosted - e.hosted, first.stealth - e.stealth);
  const kept = e.hosted + e.stealth - Math.min(left.vanishing, e.hosted + e.stealth);
  const rates = left.rates.slice(0, kept);
  while (rates.length < kept) rates.push(takeRate(state, { card: null, kept: true }));
  return { fund: e.fund + (e.hosted + e.stealth - kept), keptRates: rates };
}

/**
 * R-D 2a (brief rd-2a-trash-steal-tax.md rev 1, red team M1): the purse of a live access board, read by the access decision
 * (runs.ts accessAnswer, through runnerPorts) as the walk's end board's purse is built above (endParts, leftPurse): the pool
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
  const payers = payersOf(state);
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
  if (text) return knownSubroutineCost(state, text) ?? 2;
  const [id, sub] = where.split('#');
  const ice = Object.values(state.corp.servers).flatMap(s => s.ice).find(c => c.instanceId === id);
  const sublabel = ice ? iceSubroutines(state, ice)[Number(sub)]?.label : undefined;
  return (sublabel ? knownSubroutineCost(state, sublabel) : undefined) ?? 2;
}

/**
 * An end board's worth by its parts, each priced once by its owner (the table above). R-C1 W2 (Rev 1 S8): the planner's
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
  /** The unknown ice's outside price (lost and the wasted credits' spend). */
  outside: number;
  /**
   * V8 (rev 1, red team S3): the Corp's credits the line moved, as the Runner prices the Corp's credits (creditsLessCost,
   * sideCreditValue's own marginal): a cost when the Corp gains, below 0 when it spends (a rez the fold makes costs the Corp).
   */
  corpMoney: number;
  /**
   * R-D 2e (red team S1): the Corp's cards a run stopper the Corp used cost it (the end's `stop`: LEO's bioroid, Event
   * Horizon, Anoetic Void's HQ cards), at the Runner's worth of each (the use's `loss`, gathered by its owners): a gain.
   */
  corpLoss: number;
  /**
   * R-D Part 5 (R-193; brief rd-part5-payoff.md rev 1): the run card's success credits (successGain) on a successful end,
   * at the credit owner's slide from the end's pool (creditCost: the walk's spend owner, so the line's credit effect is
   * slide(have - spent + gain) - slide(have)), less the counters it takes off its card (successFrom, at counterWorth). Raw:
   * endWorth weights it by 1 - win like the spends; runOutcome and the ranking's row give that back and carry the gain on
   * their board. 0 on an end that is not the card's success (successful, not a rerun).
   */
  payoff: number;
  /**
   * R-D 2b (R-209, rev 1 S4): the breach's chance to win the game (10.3.1c), P(at least one winning steal), in [0, 1]; 0
   * on an end with no breach. The parts above are raw: endWorth weights the line's spends by 1 - win.
   */
  win: number;
  /**
   * R-D 2b (rev 1 S1, ruling): the winning steal is certain once the line gets in (win 1, nothing paid outside the walk),
   * so the planner's playout ends the game there (runner/read.ts runOutcome sets the winner).
   */
  sure: boolean;
}

/**
 * The worth of an end board: the question's constants (`state`, `q`, `options`, the outside price) and its fields only.
 * R-D 2b item 6 (10.3.1c): in the share of the breach that wins the line's spends buy nothing, the game is over, so they
 * are weighted by 1 - win. The outside price stays whole (rev 1 S3): the unknown ice's credits and cards are paid before
 * the breach is known to win, and on a line that never reaches it. A flatline before the access is its own end
 * (flatlineLoss), so the damage here was survived and is weighted with the rest. In beta's order: k 1 is beta bit for bit.
 */
export function endWorth(state: GameState, q: RunnerQuestion, options: RunOptions, outside: Outside, pool0: number, e: EndBoard, lost = 0, breaches?: BreachMemo): number {
  const p = endParts(state, q, options, outside, pool0, e, lost, breaches);
  const k = 1 - p.win;
  return p.breach - k * p.money - k * p.clicks - k * p.damage - k * p.tags - k * p.counters - k * p.lostCards - k * p.labels - p.outside - k * p.corpMoney + k * p.corpLoss + k * p.payoff;
}

/**
 * One question's breach worths (runLine.ts askRun's): the breach part reads only the end board's pool, tags, clicks, rig
 * cards gone, Corp credits, grip and the purse's parts (the fund, hosted and stealth credits apart: F4), with the question's
 * constants, so it is kept by those fields (breachMemoKey), with its chance to win the game (R-D 2b, EndParts.win).
 */
export type BreachMemo = Map<string, { breach: number; win: number }>;

/**
 * The breach memo's key: the end board's fields the breach part reads (CP1 fix round F4, audit AI-V3-MEMO-KEYS-MISS-FUND:
 * the purse's parts apart, since V3's purse prices the fund apart from the hosted and stealth credits, runs.ts purseSpend).
 * R-D Part 5: and `reran`, since the purse holds the card's success credits only on its own run's success (successGain).
 */
export const breachMemoKey = (e: EndBoard): string => `${e.pool}|${e.tags}|${e.clicks}|${e.gone}|${e.corp}|${e.grip}|${e.fund}|${e.hosted}|${e.stealth}|${e.up}|${e.dest ?? ''}${e.reran ? '|r' : ''}`;

/**
 * endWorth's parts (EndParts). `lost`: grip cards the asked board lost by chance before the walk (LineOptions.lost).
 * `breaches`: the question's breach memo (BreachMemo), for a caller that asks many end boards of one question.
 */
export function endParts(state: GameState, q: RunnerQuestion, asked: RunOptions, outside: Outside, pool0: number, e: EndBoard, lost = 0, breaches?: BreachMemo): EndParts {
  // R-D cp fix E (C1-a's list; red team R2): the rerun after a stopper's end is a new run (5.2.7f): its breach has none of
  // the first run's riders (the options' run card facts) and none of the first run itself (activeRun, on its board below)
  const options: RunOptions = e.reran ? { memory: asked.memory, noStoppers: asked.noStoppers } : asked;
  const first = q.first;
  const rig = q.rig;
  let breach = 0;
  let win = 0;
  const breachKey = breaches && breachMemoKey(e);
  const kept = breachKey !== undefined ? breaches!.get(breachKey) : undefined;
  if (kept !== undefined && e.kind === 'breach' && !e.noSteal && !options.noBreach) {
    breach = kept.breach;
    win = kept.win;
  }
  else if (e.kind === 'breach' && !options.noBreach) {
    // R-211 (R-D 2c-2): the server the walk's redirect took the run to (one owner, the walk's node: Traversal.arrive)
    const id = e.dest ?? options.breachAs ?? q.server;
    const gone = new Set(e.gone.map(i => rig[i].instanceId));
    const keep = (list: CardInstance[]) => (gone.size ? list.filter(c => !gone.has(c.instanceId)) : list);
    const r = state.runner;
    // V3 (ruling 2026-11-30 07:28Z): a run card's "if successful" credits are gained as the run becomes successful (rules
    // 6.7.4 and 6.9.5a), before the breach (6.9.5b), so the access's pool holds them; their worth stays the gain below
    const gained = successGain(options, e);
    const pool = e.pool + gained;
    const board: GameState = {
      ...state,
      ...(e.reran ? { activeRun: null } : {}),
      runner: { ...r, credits: pool, tags: e.tags, clicks: e.clicks, rig: { ...r.rig, programs: keep(r.rig.programs), hardware: keep(r.rig.hardware), resources: keep(r.rig.resources) } },
      corp: { ...state.corp, credits: e.corp, ...(e.up.length ? { servers: rezzedOn(state, e.up) } : {}) },
    };
    const extra = e.noSteal ? { accesses: 0, cost: 0 } : breachAccesses(state, id);
    // Rev 1 S2: the access reads the end board's purse (the pool and run-only credits the line left, its clicks), so the
    // line's spend is charged once, here in the worth, not again by accessCredits' per-ice subtraction. V3 (Rev 1 S3): the
    // fund apart, the run-only credits that vanish as the run ends and so cost nothing when they pay (runs.ts purseSpend)
    // R-146 (S5): the card credits the line left, in the engine's order: those that vanish with the run join the fund
    // (free, as V3's purse prices the fund), the rest each at its card's counterWorth (cardCredits.ts)
    const purse = { pool, runOnly: e.fund + e.hosted + e.stealth, clicks: e.clicks, ...leftPurse(state, first, e) };
    // R-D 2a commit 3 (R-204 F4, red team S4): an end that cannot steal or trash still breaches (the run is successful,
    // 6.9.5a-b): what the access does to the Runner (a known trap, a rezzed card's hit, BANGUN), never a gain (min 0), the
    // breach-access cards' counters not spent on it, and no win. Not memoised (breachMemoKey has no noSteal field, red team F2)
    if (e.noSteal) breach = Math.min(0, serverValue(board, id, options.extraAccesses ?? 0, options.memory, { purse, noSteal: true }, e.grip));
    else {
      const priced = serverValueWin(board, id, (options.extraAccesses ?? 0) + extra.accesses, options.memory, { purse }, e.grip);
      breach = priced.value - extra.cost;
      win = priced.win;
    }
    breach += successRiders(state, options);
    if (breachKey !== undefined && !e.noSteal) breaches!.set(breachKey, { breach, win });
  } else if (e.kind === 'breach') {
    // R-204: a run with no breach (noBreach) is still successful (6.9.5a, 6.9.5b): the riders alone
    breach = successRiders(state, options);
  }
  // Credits: the pool (from the walk's start, `pool0`: the pool less what is kept back for the unknown ice) and the unknown
  // ice's guessed credits, in one call. R-146 (S5, ruling 15:10Z): the hosted and stealth credits the line spent are not on
  // the pool's slide: each card's at its own counterWorth, priced with the counters below (cardCredits.ts)
  const spent = pool0 - e.pool + outside.credits;
  const money = spent >= 0 ? spendCost(state, spent) : -creditCost({ ...state, runner: { ...state.runner, credits: state.runner.credits - spent } }, -spent);
  const clicks = runClick(state) * ((q.entry.kind === 'start' ? 1 : 0) + q.clicks - e.clicks);
  const cards = e.damage + e.discard;
  const damage = damageMark(state, cards, e.clicks, lost) + (e.core > 0 ? e.core * coreDamageWorth(state) : 0);
  const tags = e.tags > first.tags ? (e.tags - first.tags) * tagCost(state) : 0;
  let counters = cardSpendWorth(afterEncounter(state), payersOf(state), first.hosted - e.hosted, first.stealth - e.stealth);
  for (let i = 0; i < rig.length; i++) {
    const v = first.virus[i] - e.virus[i];
    const p = first.power[i] - e.power[i];
    if (v > 0) counters += v * counterWorth(afterEncounter(state), rig[i], 'virus');
    if (p > 0) counters += p * counterWorth(afterEncounter(state), rig[i], 'power');
  }
  let lostCards = 0;
  for (const i of e.gone) {
    if (e.bounced.includes(i)) lostCards += 0.5 * trashedCardCost(state) + 1;
    // The card as it leaves, its counters the end board's (AirbladeX "when it is empty, trash it": its spent counters
    // are priced above, so the card's own worth, which is its counters, is not priced again; RULE-ONE-OWNER). R-C2 Part 1d
    // (R-143): its rig worth as the board loses it, the hook plus the counters it holds (countersWorth, as addRigCard sums)
    else lostCards += lostCardPrice(state, rig[i], e.virus[i], e.power[i]);
  }
  let labels = 0;
  for (const l of e.labels) labels += labelPrice(state, l);
  const moved = first.corp - e.corp;
  const corpMoney = moved !== 0 ? -creditsLessCost(state, 'corp', 'runner', moved) : 0;
  const outsideCost = outside.lost + (outside.waste > 0 ? spendCost(state, outside.waste) : 0);
  let corpLoss = 0;
  for (const u of e.stop ?? []) {
    const [si, ui] = u.split('.').map(Number);
    corpLoss += q.target.stoppers![si].uses[ui].loss;
  }
  const sure = win >= 1 && outside.credits === 0 && outside.lost === 0 && outside.waste === 0;
  // R-D Part 5: the success credits at the owner's slide from the end's pool (the question's credits less the line's spend)
  const g = successGain(options, e);
  let payoff = 0;
  if (g > 0) {
    payoff = creditCost({ ...state, runner: { ...state.runner, credits: state.runner.credits - spent + g } }, g);
    const from = options.successFrom ? [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources].find(c => c.instanceId === options.successFrom) : undefined;
    if (from) payoff -= g * counterWorth(state, from, 'credit');
  }
  return { breach, money, clicks, damage, tags, counters, lostCards, labels, outside: outsideCost, corpMoney, corpLoss, payoff, win, sure };
}

/** R-D Part 5 (P3): the run card's own run was successful on this end: a breach end that is not a rerun (5.2.7f: a rerun's success is the rerun's). */
export const cardSucceeded = (e: Pick<EndBoard, 'kind' | 'reran'>): boolean => e.kind === 'breach' && !e.reran;

/**
 * R-D Part 5 (R-193, rev 1 P4): the credits the run card gains on this end, one number for every reader (the access's
 * purse, the payoff, runOutcome's after board, the ranking's row): its successCredits, and its successTake sized at the
 * end's Corp credits (Transfer of Wealth: 2 for each of up to 3 the Corp loses, 6.9.5a); 0 unless the card's run succeeded.
 */
export function successGain(options: RunOptions, e: Pick<EndBoard, 'kind' | 'reran' | 'corp'>): number {
  if (!cardSucceeded(e)) return 0;
  const take = options.successTake;
  return Math.max(0, options.successCredits ?? 0) + (take ? take.per * Math.min(take.upTo, Math.max(0, e.corp)) : 0);
}

/**
 * A run card's success riders (successBonus, the successDraws; the credits are EndParts.payoff), on every successful
 * end (R-204). R-D 3b B2 (tracker R-203): Jailbreak's draw ("If successful, draw 1 card", 6.9.5a) is a rider here, each card
 * at the owner of a drawn card (cardRate, class 'now': drawn mid-turn into the grip), once per question board; it was added
 * by runnerAI.ts scoreMain alone, on a failing line too, and read by no walk reader.
 */
function successRiders(state: GameState, options: RunOptions): number {
  const draws = options.successDraws ?? 0;
  const drawn = draws > 0 ? draws * memo(state, 'successDrawRate', () => cardRate(state, 'runner', 'now')) : 0;
  return (options.successBonus ?? 0) + drawn;
}

/** V8 (rev 1, red team S2): the Corp's servers with the ice of `up` rezzed (the line's rezzes; each one the Runner knows, 1.12.5). */
export function rezzedOn(state: GameState, up: string[]): GameState['corp']['servers'] {
  const ids = new Set(up);
  const servers = { ...state.corp.servers };
  for (const [id, sv] of Object.entries(servers)) if (sv.ice.some(c => ids.has(c.instanceId))) servers[id] = { ...sv, ice: sv.ice.map(c => (ids.has(c.instanceId) ? { ...c, isRezzed: true, runnerKnows: true } : c)) };
  return servers;
}

/**
 * One rig card's loss as the end board prices it (`endParts`' lostCards, its one owner; R-C2 Part 1d, R-143): the card as
 * it leaves, with `virus` and `power` counters, at its rig worth (the `runner` hook plus the counters it holds), or the
 * rig-wide `trashedCardCost` where it has no hook (every icebreaker). F199 option 3c reads it as the take's static price
 * (runLine.ts runnerReading's takePrice).
 */
export function lostCardPrice(state: GameState, card: CardInstance, virus: number, power: number): number {
  const gone = { ...card, tokens: { ...card.tokens, virus, power } };
  const fx = runnerEffect(state, gone.cardCode, gone);
  return fx === undefined ? trashedCardCost(state) : fx + countersWorth(state, gone, 'virus') + countersWorth(state, gone, 'power');
}

/** A flatline (10.4.4): the game lost. */
export const flatlineLoss = (state: GameState): number => -flatlineWorth(state);
