import { CardInstance, GameState, ServerState, cardDef, getCardDefinition, getCardScript, locateCorpCard } from '../core';
import { runDestination } from '../core/engine/priority';
import { encounteredIce } from '../core/engine/ice';
import { availableCredits, counters, trashCost } from '../core/engine/cardEffects';
import { additionalRunCost, cannotStealOrTrash, cardBreachAccesses, stealCost } from '../core/engine/actions/run';
import { forgetInHand, hiddenFromRunner, iceAtPosition, isAdvanceableCode } from '../core/engine/helpers';
import { firstsThisTurn } from '../core/engine/triggers';
import { onePool, poolAgendas, rootAgendaBelief, zoneAgendaOdds } from './hiddenPool';
import { averagedCardValue, corpCardValue } from './evaluate';
import { AccessZone, accessDamage, accessHit, agendaOdds, stealDamage } from './effectValues';
import { agendaScorable, coreStep, damageWorth, flatlineOdds, isOpenScoreHit, lifeGrip } from './damageClock';
import { heldWorth } from './handValues';
import { cardRate, clickRate, flatlineWorth, memo, pointValue, pointsWin, progress, stealWinWorth, stealWins } from './valueModel';
import { P } from './pricing';
import { CARDS, abilityBreachOf, arrangeInsteadOf, breachAccessOf, stolenPointsOf } from './cards';
import { counterSteps, counterWorth, firstCounterPriced } from './counterValues';
import type { AccessToll } from './cards/types';
import { isCentral, successCredits } from './walk/runCredits';
import { K } from './params';
import { creditCost, gainWorth, meets, rigCardTrashCost, runClick, runFactsOf, tagCost } from './subroutineCosts';
import { effectDrawWorth } from './effectDraw';
import { runBudget } from './breakPlans';
import { approachCost, bioroidClicks, creditNeeds, creditsAhead, iceCreditNeed, icePrice } from './iceCosts';
import { accessTrap, eachRdPlace, fittingTraps, rootTrapShare } from './serverOdds';

/**
 * What accessing one card is worth to the Runner, on the breach's purse: a trap it springs (trapHit), a steal (stealHit,
 * accessSteal, stealSet, the steal tax and tolls), a trash (trashHit, accessTrash, trashClockStep), R&D's known places
 * (bestOfRdWorth), the credits left at the access (accessCredits, BreachPurse) and the server a run breaches
 * (breachedServer, breachAccesses). breachWorth.ts sums these over a breach. It reads no value from runs.ts.
 */

/**
 * What accessing an unknown installed card costs the Runner if it is a trap: the cost of each trap still unseen in the
 * decklist (trapCost: its access damage, tags and credits lost), averaged. With advancement counters on it, only the traps
 * that can be advanced fit. Rules 10.4.4 (more damage than the grip flatlines). A flat 2 + advancements guess would miss
 * Byte!'s 3.
 */
export function trapHit(state: GameState, advancements: number, grip: number, purse?: BreachPurse, placed = 0): number {
  const pool = fittingTraps(state, advancements);
  if (pool.length === 0) return 0;
  return pool.reduce((n, c) => n + trapCost(state, c, advancements + (placed > 0 && isAdvanceableCode(c) ? placed : 0), 'remote', grip, purse), 0) / pool.length;
}
/**
 * The one price of what accessing a card does to the Runner (accessHit: card text, the zone it is accessed in): the
 * damage by damageWorth at the grip at the access, a tag by accessTag on the walk's purse (tagCost without one, as BANGUN's
 * tag), credits lost on the purse's pool (the engine's loseCredits takes them from the pool only) on the credit slide.
 * Damage over the grip flatlines (10.4.4): then the game's end is the whole price. Read by trapHit (an unknown remote root
 * card), centralTraps (HQ and R&D) and serverWorth's rezzed root cards (Angelique Garza Correa).
 */
export function trapCost(state: GameState, code: string, advancements: number, zone: AccessZone, grip: number, purse?: BreachPurse): number {
  const hit = accessHit(state, code, advancements, zone);
  if (hit.damage === 0 && hit.tags === 0 && hit.credits === 0) return 0;
  const damage = hit.damage > 0 ? damageWorth(state, hit.damage, false, grip, true) : 0;
  if (hit.damage > grip) return damage;
  const tags = hit.tags > 0 ? hit.tags * (purse ? accessTag(state, purse, purse.pool) : tagCost(state)) : 0;
  const credits = hit.credits > 0 ? (purse ? creditCost(spentBoard(state, purse), Math.min(hit.credits, purse.pool)) : creditCost(state, Math.min(hit.credits, state.runner.credits))) : 0;
  return damage + tags + credits;
}
/**
 * Run scoring in the model's units: stealing p points is
 * worth what they add to the Runner's score on the point clock, plus a share
 * of what they would have added to the Corp's (an agenda stolen is one the
 * Corp doesn't score). The share is larger in a remote, where the Corp is
 * about to score it. The shares: the entries denyRemote and denyCentral. `taken`: the points the steal adds to the
 * Runner's score now (stolenPointsOf: Project Vacheron's 0), `points` the printed ones the Corp is denied. `saves`
 * (stealSaves): the Corp would win with this agenda on its next turn, so the denied part is at least that win
 * (flatlineWorth, the Corp's game end), and the whole steal at most the Runner's own win.
 */
export function stealWorth(state: GameState, points: number, deny: number, taken = points, saves = false): number {
  if (stealWins(state, taken)) return stealWinWorth(state, 'runner');
  const runnerAt = progress(state, 'runner');
  const corpAt = progress(state, 'corp');
  const runner = pointValue(runnerAt + taken) - pointValue(runnerAt);
  const denied = deny * (pointValue(corpAt + points) - pointValue(corpAt));
  return saves ? Math.min(stealWinWorth(state, 'runner'), runner + Math.max(denied, flatlineWorth(state))) : runner + denied;
}
/**
 * Whether stealing the remote root card `card`, were it the agenda `code`, stops the Corp from winning on its next turn:
 * its points take the Corp to 7 (10.3.1c) and that turn can score it from the counters it holds (agendaScorable). Asked of
 * a known agenda, and of a facedown card with counters of its own. Not read: points a score adds by its own text
 * (Kingmaking), what counterReach leaves out (serverOdds.ts), a second card that wins as well, and that the Corp may
 * already have passed up scoring this one.
 */
export const stealSaves = (state: GameState, card: CardInstance, code = card.cardCode): boolean =>
  pointsWin(state, 'corp', getCardDefinition(code).agenda_points ?? 0) && agendaScorable(state, code, { card });
/** One steal of a set (stealSet): the card, whether it wins, its worth (stealWorth, or the winning one's marginal worth) and its net through the steal's owner (accessSteal). */
export interface StealStep { card: CardInstance; wins: boolean; worth: number; net: number }
/** A steal set's answer: `taken` the points, `purse` and `grip` what its steps leave, `value` the nets' sum. */
export interface StealSet { won: boolean; taken: number; steps: StealStep[]; purse: BreachPurse; grip: number; flatlined: boolean; value: number }
/** Known agendas stealSet searches the orders of (5: 326 ordered picks); over it, the caller's order only. */
const STEAL_SET_SEARCH = 5;
/**
 * The one owner of the steals of one breach as a set,
 * read by Archives (serverWorth) and by the Corp's certainWin. Each step reads the tax on the purse and the grip the steps
 * before it left (1.16.10: the additional costs paid to steal; 10.4.4: "when stolen" damage past the grip flatlines before
 * the next access). The steal that reaches 7 wins (10.3.1c) before its own damage resolves (10.3.1a), at its marginal worth
 * (the game less the set before it); no step after it is taken. `won`: SOME order wins (7.3.2: the Runner picks the order;
 * 1.16.10a: it may decline a payable cost), searched depth-first from the caller's order for up to STEAL_SET_SEARCH
 * cards. With no win, the caller's order: each step taken if forced (1.17.3d) or worth its tax and damage (accessSteal's
 * decline), up to and with a flatline. `from`: points already taken this breach. No purse: the Runner's board (accessCredits).
 */
export function stealSet(state: GameState, serverId: string, cards: CardInstance[], purse0: BreachPurse | undefined, grip0: number, from = 0, tolled0?: ReadonlySet<string>): StealSet {
  const purse: BreachPurse = purse0 ?? accessPurseOf(state, serverId);
  const points = (c: CardInstance) => stolenPointsOf(c.cardCode, serverId);
  // A step's purse after its additional cost and the `unless` toll it pays (stealHit's spend)
  const pay = (at: BreachPurse, c: CardInstance, hit: StealHit): BreachPurse => {
    const cost = stealCost(state, c);
    const { after } = purseSpend(at, cost.credits);
    const paid = { ...after, clicks: after.clicks - cost.clicks };
    return hit.spend ? spendOn(paid, hit.spend) : paid;
  };
  // The fact: an order that wins (the cards taken in it), else null
  const search = (taken: number, at: BreachPurse, grip: number, left: CardInstance[], path: CardInstance[], tolled: ReadonlySet<string> | undefined): CardInstance[] | null => {
    const tried = new Set<string>(); // a card like one tried at this step is the same branch
    for (let i = 0; i < left.length; i++) {
      const c = left[i];
      if (tried.has(c.cardCode)) continue;
      tried.add(c.cardCode);
      if (stealTax(state, serverId, c, at) === null) continue;
      if (stealWins(state, taken + points(c))) return [...path, c];
      const hit = stealHit(state, serverId, c, grip, at, { tolled });
      if (hit.damage > grip) continue;
      const won = search(taken + points(c), pay(at, c, hit), grip - hit.damage, [...left.slice(0, i), ...left.slice(i + 1)], [...path, c], useTolls(tolled, hit));
      if (won) return won;
    }
    return null;
  };
  const winning = cards.length <= STEAL_SET_SEARCH && !stealWins(state, from) ? search(from, purse, grip0, cards, [], tolled0) : null;
  // The price, along the winning order (each step taken) or the caller's
  const steps: StealStep[] = [];
  let at = purse;
  let grip = grip0;
  let taken = from;
  let before = 0;
  let flatlined = false;
  let tolled = tolled0;
  for (const c of winning ?? cards) {
    if (stealWins(state, taken)) break;
    const tax = stealTax(state, serverId, c, at);
    if (tax === null) continue;
    const p = points(c);
    const wins = stealWins(state, taken + p);
    const hit = stealHit(state, serverId, c, grip, at, { tolled });
    const d = wins ? 0 : hit.damage;
    const worth = wins ? stealWinWorth(state, 'runner') - before : stealWorth(state, cardDef(c).agenda_points ?? 1, 0, p);
    const { net } = accessSteal(state, serverId, c, worth, hit, at, wins);
    const cost = stealCost(state, c);
    if (!winning && !wins && net <= 0 && (cost.clicks || cost.credits)) continue; // declined (1.16.10a)
    steps.push({ card: c, wins, worth, net });
    // 10.4.4: a forced steal's damage past the grip flatlines (its net carries it: damageWorth's flatlineWorth); no step after
    if (d > grip) { flatlined = true; break; }
    taken += p;
    before += worth;
    at = pay(at, c, wins ? NO_STEAL_HIT : hit);
    if (!wins) tolled = useTolls(tolled, hit);
    grip -= d;
  }
  return { won: stealWins(state, taken), taken: taken - from, steps, purse: at, grip, flatlined, value: steps.reduce((n, x) => n + x.net, 0) };
}
/**
 * The chance an R&D breach's accesses steal a winning agenda, place by place as rdWorth prices them: 1 less
 * the chance no place does. A known agenda counts only where its additional cost is payable (1.16.10b). `counts`: which
 * known agendas count (bestOfRdWorth counts every agenda, unseenWin then the unseen agenda odds).
 */
export function rdWin(state: GameState, accesses: number, unseenWin: number, from = 0, purse?: BreachPurse, counts = (code: string) => knownWins(state, 'rd', code, purse)): number {
  let miss = 1;
  let win = 0;
  eachRdPlace(
    state,
    from,
    accesses,
    (e, share) => {
      if (getCardDefinition(e.code).type_code === 'agenda' && counts(e.code)) win += share;
    },
    (_, seen) => {
      miss *= 1 - Math.min(1, win + Math.max(0, 1 - seen) * unseenWin);
      win = 0;
    },
  );
  return 1 - miss;
}
/**
 * Worth of one access chosen from the top `seen` cards of R&D, all seen first (Khusyuk sets them aside faceup): an unseen
 * agenda's steal as a central access prices it (unseenSteal) at the chance some place holds an agenda, place by place as
 * rdWin reads them (a marked agenda at its share). The Runner takes the agenda where there is one, so the other cards'
 * traps cost nothing; 0 seen is no access.
 */
export function bestOfRdWorth(state: GameState, seen: number): number {
  if (seen <= 0 || state.corp.rd.length === 0) return 0;
  const any = rdWin(state, seen, zoneAgendaOdds(state).rd, 0, undefined, () => true);
  return any * Math.max(0, unseenSteal(state, 'rd', P(K.denyCentral), undefined, state.runner.grip.length));
}
/** What one use of a card's breach ability on `server` costs (CardAI.abilityBreach): its clicks (runClick) and its counter (counterWorth); undefined when the card has none, or `clicks` or its counters can't pay it. */
export function abilityBreachCost(state: GameState, card: CardInstance, server: string, clicks: number): number | undefined {
  const breach = abilityBreachOf(card.cardCode);
  if (breach?.server !== server || counters(card, breach.counter) < 1) return undefined;
  const need = getCardScript(card.cardCode)?.abilities?.[breach.ability]?.clicks ?? 0;
  return clicks < need ? undefined : need * runClick(state) + counterWorth(state, card, breach.counter);
}
/**
 * The arrange-then-breach line (CardAI.arrangeInstead with the same card's abilityBreach on `server`): on a successful run
 * there the card spends a counter to see and arrange the top `seen` cards of R&D instead of breaching, then its click
 * ability spends another and breaches R&D, accessing the card put on top: the best of those seen (bestOfRdWorth, the
 * owner of "one access chosen from the top X"), less the ability's clicks (runClick) and the two counters (counterWorth).
 * Undefined when no rig card offers it, or the breach after can't be paid (`clicks` left after the run, the counters):
 * then an arrange is worth only itself and the breach is taken. Read by the walk's breach end and the arrange prompt's
 * answer (accessAnswer) alike, so the plan and the answer agree.
 */
export function arrangeLineWorth(state: GameState, server: string, clicks: number): number | undefined {
  if (server !== 'rd') return undefined;
  let best: number | undefined;
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources]) {
    const arrange = arrangeInsteadOf(card.cardCode);
    const breach = abilityBreachOf(card.cardCode);
    if (!arrange || !breach || arrange.server !== server || breach.server !== server) continue;
    const paid = arrange.counter === breach.counter ? counters(card, arrange.counter) >= 2 : counters(card, arrange.counter) >= 1;
    const cost = abilityBreachCost(state, card, server, clicks);
    if (cost === undefined || !paid) continue;
    const worth = bestOfRdWorth(state, arrange.seen) - cost - counterWorth(state, card, arrange.counter);
    best = best === undefined ? worth : Math.max(best, worth);
  }
  return best;
}
/** serverValue in credits. */
/** Stands in for an agenda the Runner can't see: only other cards' additional costs to steal count (Magistrate Revontulet). */
export const UNSEEN_AGENDA = { instanceId: '', cardCode: '' } as CardInstance;
/**
 * The additional costs to steal an agenda on this server (rules 1.16.10a-b;
 * the engine's stealCost: Méliès City Luxury Line's click, only once the
 * Runner knows the card, and Magistrate Revontulet's 3 credits), priced for
 * what the Runner will have left at the access: its clicks after the run's
 * own, and its credits after the rezzed ice. Null: it can't pay them all, so
 * it can't steal.
 */
export function stealTax(state: GameState, serverId: string, agenda: CardInstance = UNSEEN_AGENDA, purse?: BreachPurse, cost = stealCost(state, agenda)): number | null {
  const programs = cost.programs ?? 0;
  if (!cost.clicks && !cost.credits && !programs) return 0;
  const clicks = purse ? purse.clicks : accessClicks(state, serverId);
  if (clicks < cost.clicks || (purse ? purseCredits(state, purse) : accessCredits(state, serverId)).left < cost.credits) return null;
  // SDS Drone Deployment: installed programs trashed to steal (the engine's STEAL_PROGRAMS_STEP: the Runner's choice, so
  // the ones it can best spare), none payable with fewer installed (1.16.1)
  if (programs > state.runner.rig.programs.length) return null;
  // On the walk's purse the fund pays first and costs nothing (purseSpend)
  const paid = purse ? purseSpend(purse, cost.credits) : { slide: cost.credits, cards: 0 };
  return cost.clicks * clickRate() + creditCost(state, paid.slide) + paid.cards + cheapestPrograms(state, programs);
}
/** The `n` installed programs the Runner can best spare, trashed (rigCardTrashCost each; 0 for none). */
function cheapestPrograms(state: GameState, n: number): number {
  if (n <= 0) return 0;
  return state.runner.rig.programs.map(rigCardTrashCost).sort((a, b) => a - b).slice(0, n).reduce((x, y) => x + y, 0);
}
/** The Runner's clicks at the access of a run on this server: now during a run, else after the run's own click and the bioroids' clicks. */
function accessClicks(state: GameState, serverId: string): number {
  // Before the run: its own click, the additional clicks to run the server (6.9.1a: Cold Site Server) and the bioroids'
  const server = state.corp.servers[serverId];
  if (state.activeRun) return state.runner.clicks;
  const trashed = server ? outsideNeeds(state, server).trashed : undefined;
  return state.runner.clicks - 1 - additionalRunCost(state, serverId).clicks - bioroidClicks(state, server?.ice.filter(c => !trashed!.has(c.instanceId)) ?? []);
}
/** Before a run, the credits the server's rezzed ice takes (icePrice's), an ice the Runner's trashers take at the trash's (creditNeeds). */
const outsideNeeds = (state: GameState, server: ServerState) => creditNeeds(state, server.ice.filter(c => c.isRezzed), c => icePrice(state, c).credits);
/**
 * The credits the Runner has left at the access of a run on this
 * server, for a trash of `trash` (else for a steal's additional costs), and the credit pool's part of them. The one owner
 * of "the credits left at the access": stealTax and trashNet read it. A stopgap until the walk's end board prices it.
 *  - The spend. Before the run (or at its initiation): icePrice's credits over the server's rezzed ice, plus the approach
 *    toll (approachCost) at the clicks then. The tank is priced 0 credits there though the encounter may break
 *    (encounterAction breaks every subroutine priced 1 or more; the Tithe board is pinned).
 *    During the run on this server: creditsAhead (the rezzed ice further in, the toll), plus what the ice being
 *    approached or encountered still needs (iceCreditNeed, its broken subroutines left out).
 *  - The purse: runBudget (the credits that pay only during runs count before one: Methuselah, Touchstone, Trick
 *    Shot), plus, for a trash, the credits that pay only a trash (Azimat's paysFor; Bahia Bands' during a run): the
 *    engine's spendCredits pays the ice from the run-only and hosted credits first, then the pool, and the trash from
 *    its own sources first. Plus, after the ice, the credits that pay once the run is successful (walk/runCredits.ts
 *    successCredits: Fencer Fueno before the success; once it is successful, runBudget's availableCredits holds them).
 *    Before a run the bad publicity fund is not counted (runBudget's named approximation).
 */
function accessCredits(state: GameState, serverId: string, trash?: CardInstance): { left: number; pool: number } {
  const server = state.corp.servers[serverId];
  const run = state.activeRun;
  let spend = 0;
  // The run that breaches this server (breachedServer: Maintenance Access's HQ on its
  // Archives run, Eru's R&D), its ice ahead the attacked server's (creditsAhead)
  if (run && breachedServer(run) === serverId && run.phase !== 'initiation') {
    const at = iceAtPosition(state);
    const now = encounteredIce(state);
    const ice = run.encounter ? now : run.phase === 'approach_ice' && at?.isRezzed ? at : undefined;
    spend = creditsAhead(state, ice ? { ice, need: iceCreditNeed(state, ice, run.encounter?.broken) } : undefined);
  } else if (server) {
    const ice = [...outsideNeeds(state, server).needs.values()].reduce((n, c) => n + c, 0);
    // Before the run, its additional credits to run the server too (6.9.1a: Cold Site Server, Reduced Service)
    spend = ice + additionalRunCost(state, serverId).credits + (approachCost(state, serverId, accessClicks(state, serverId), runBudget(state, serverId) - ice)?.credits ?? 0);
  }
  const budget = runBudget(state, serverId);
  const only = trash ? availableCredits(state, 'runner', { kind: 'trash', card: trash }) - availableCredits(state, 'runner') : 0;
  const pool = state.runner.credits - Math.max(0, spend - Math.max(0, budget - state.runner.credits));
  return { left: Math.max(0, budget - spend) + only + successCredits(state, isCentral(serverId)), pool: Math.max(0, pool) };
}
/**
 * What the walk's line leaves the Runner at the access: the pool, the run-only credits that may still
 * pay (the fund, the hosted and stealth credits: they pay any cost during the run, 10.6.3a), and the clicks. stealTax and
 * trashNet stay the access's owners with it as their input, so the line's spend is charged once (in the walk's worth),
 * not again by accessCredits' per-ice subtraction. Absent (every other reader): today's accessCredits, unchanged.
 */
export interface BreachPurse {
  pool: number;
  runOnly: number;
  /**
   * The part of `runOnly` that vanishes as the run ends: the bad publicity fund (rules 10.6.2, 10.6.3b:
   * returned to the bank at step 6.9.6b) and a run event's bonus credits (Overclock); also an event's hosted credits
   * that go back as the run ends (Aircheck, Trick Shot). The rest of `runOnly` (credits a run payer keeps after the run,
   * Methuselah, Touchstone) is priced by keptRates.
   */
  fund: number;
  clicks: number;
  /**
   * The worth of each kept credit of `runOnly` (not the fund's), in the order they pay (cardCredits.ts: the
   * engine's), each its card's counterWorth: one entry per kept credit (runOnly - fund).
   */
  keptRates: number[];
}
/** accessCredits' two numbers from a purse: what can pay at the access (and a trash's own credits), and the pool's part. */
function purseCredits(state: GameState, purse: BreachPurse, trash?: CardInstance): { left: number; pool: number; only: number } {
  const only = trash ? availableCredits(state, 'runner', { kind: 'trash', card: trash }) - availableCredits(state, 'runner') : 0;
  return { left: purse.pool + purse.runOnly + only, pool: purse.pool, only };
}
/**
 * `credits` paid at the access from a purse, in spendCredits' order (cardEffects.ts
 * autoSpendCredits): the credits only this cost can use (`only`: a trash's own hosted credits) first, then the run-only
 * credits that vanish as the run ends (the fund), then the hosted run payers, then the pool. `slide`: the credits priced on
 * the pool's slide (the pool's part and `only`'s), none of the fund's, which would go back to the bank unspent (rules
 * 10.6.2, 10.6.3b). The kept credits are priced as the walk's money part prices them
 * (walkWorth.ts endParts): each at its card's counterWorth (`cards`, from keptRates). `after`: the purse that is left.
 */
function purseSpend(purse: BreachPurse, credits: number, only = 0): { slide: number; cards: number; after: BreachPurse } {
  const fromOnly = Math.min(only, credits);
  const fromFund = Math.min(purse.fund, credits - fromOnly);
  const fromKept = Math.min(purse.runOnly - purse.fund, credits - fromOnly - fromFund);
  const fromPool = credits - fromOnly - fromFund - fromKept;
  const cards = purse.keptRates.slice(0, fromKept).reduce((n, r) => n + r, 0);
  const after: BreachPurse = { pool: purse.pool - fromPool, runOnly: purse.runOnly - fromFund - fromKept, fund: purse.fund - fromFund, clicks: purse.clicks, keptRates: purse.keptRates.slice(fromKept) };
  return { slide: fromOnly + fromPool, cards, after };
}
/**
 * A tag the Runner takes at the access the purse is for (Public Access Plaza's trash, BANGUN), priced
 * by tagCost with `credits` and the purse's clicks. The purse's clicks are already net of the run's own click on a planning
 * ask (walkView: a run still to start), and tagCost takes that click off a board with no run under way, so it is put back
 * there: the tag is priced with the clicks the Runner has at the access, as the access decision itself prices it.
 */
export function accessTag(state: GameState, purse: BreachPurse, credits: number): number {
  const clicks = state.activeRun ? purse.clicks : purse.clicks + 1;
  return memo(state, `accessTag:${purse.pool}:${purse.runOnly}:${purse.fund}:${purse.clicks}:${credits}`, () => tagCost({ ...state, runner: { ...state.runner, credits, clicks } }));
}
/**
 * What a steal does to the Runner: `price`, in the model's units; `damage`, the damage it takes (the flatline test
 * and the grip a steal set's next step holds); `spend`, the clicks and credits an `unless` toll is paid with (spent from
 * the purse with the steal); `used`, the first-each-turn tolls it uses (a breach's `tolled`).
 */
export interface StealHit { price: number; damage: number; spend?: { clicks: number; credits: number }; used?: string[] }
const NO_STEAL_HIT: StealHit = { price: 0, damage: 0 };
/** Where a steal is priced: the breach's used tolls; `prior`, the accesses of this breach before this one, each counted as a steal that paid an `unless` toll where it could (the cautious side); `card`, the unseen remote root card accessed (stealSaves). */
export interface StealAt { tolled?: ReadonlySet<string>; prior?: number; card?: CardInstance }
/** The steal tolls a steal to come fires (tollCards less the first-each-turn ones already used). */
export const freshStealTolls = (state: GameState, tolled?: ReadonlySet<string>): TollCard[] => tollCards(state, 'stealToll').filter(t => tollFresh(state, t, tolled));
/** Red team F3: the breach's used first-each-turn tolls after a steal (Phật fires on the turn's first steal only). */
export const useTolls = (tolled: ReadonlySet<string> | undefined, hit: StealHit): ReadonlySet<string> | undefined => (hit.used?.length ? new Set([...(tolled ?? []), ...hit.used]) : tolled);
/** A purse for a no-purse steal read that spends a toll: the access's clicks and credits (stealTax's no-purse read). */
const accessPurseOf = (state: GameState, serverId: string): BreachPurse => ({ pool: accessCredits(state, serverId).left, runOnly: 0, fund: 0, clicks: accessClicks(state, serverId), keptRates: [] });
export const spendOn = (purse: BreachPurse, spend: { clicks: number; credits: number }): BreachPurse => {
  const { after } = purseSpend(purse, spend.credits);
  return { ...after, clicks: after.clicks - spend.clicks };
};
/** The board once an installed root card has been stolen (memo: every steal price of the board asks for it); `state` for any other card. */
function withoutRootCard(state: GameState, serverId: string, card: CardInstance): GameState {
  const server = state.corp.servers[serverId];
  if (!card.instanceId || !server?.root.some(c => c.instanceId === card.instanceId)) return state;
  return memo(state, `withoutRootCard:${card.instanceId}`, () => ({
    ...state,
    corp: { ...state.corp, servers: { ...state.corp.servers, [serverId]: { ...server, root: server.root.filter(c => c.instanceId !== card.instanceId) } } },
  }));
}
/**
 * The one owner of what stealing `agenda` does to the Runner (registry "What a steal does to the Runner"): the
 * agenda's own damage (stealDamage: Fujii Asset Retrieval's "When this agenda is scored or stolen, do 2 net damage") plus
 * the active steal tolls (cards/types.ts AccessToll: Thule Subsea's 1 core damage unless the Runner spends [click] and
 * 2[credit], rules 1.16.11b; Phật Gioan Baotixita's 1 net plus up to 2 counters, the first steal each turn), at the grip
 * it holds then. An accessed agenda must be stolen (1.17.3d), and damage more than the grip flatlines (10.4.4): priced by
 * hurtPrice (damageWorth, no draw-back: no click comes between the ice and the access; coreStep). An `unless`
 * toll is paid or taken, whichever is cheaper; paid only where its cost and the steal's own can all be paid (1.16.1;
 * stealTax on the purse, or the access's clicks and credits with none). A steal that wins takes none of it
 * (accessSteal's `wins`: 10.3.1a, c). `cost`: the steal's own additional cost (stealCost; the stand-in's for an unseen one).
 * The damage is read on the board without the stolen root card (withoutRootCard): the Corp can't score it any more, so
 * its score is no part of the danger at the smaller grip. A card the Runner has not seen comes as a stand-in
 * (unseenSteal) and stays on the board: taking it off would tell the hidden pool which card it is (10.2.2a).
 */
export function stealHit(state: GameState, serverId: string, agenda: CardInstance, grip: number, purse?: BreachPurse, at: StealAt = {}, cost0?: ReturnType<typeof stealCost>): StealHit {
  const own = agenda.cardCode ? stealDamage(agenda.cardCode, state) : 0;
  const tolls = freshStealTolls(state, at.tolled);
  if (!tolls.length) return own > 0 ? { price: damageWorth(withoutRootCard(state, serverId, agenda), own, false, grip, true), damage: own } : NO_STEAL_HIT;
  fire('toll');
  const cost = cost0 ?? stealCost(state, agenda);
  const gone = withoutRootCard(state, serverId, agenda);
  let n = own;
  let core = 0;
  let tags = 0;
  const used: string[] = [];
  const unless: { d: number; core: boolean; spend: { clicks: number; credits: number } }[] = [];
  for (const t of tolls) {
    const d = tollDamage(t);
    if (t.toll.firstEachTurn) used.push(t.code);
    if (t.toll.unless) {
      unless.push({ d, core: t.toll.damage?.kind === 'core', spend: t.toll.unless });
      continue;
    }
    n += d;
    if (t.toll.damage?.kind === 'core') core += d;
    tags += t.toll.tags ?? 0;
  }
  // Red team F2: the earlier accesses of this breach, each a steal that paid where it could, else took the damage
  let g = grip;
  let p = purse;
  for (let j = 0; j < (at.prior ?? 0) && unless.length; j++) {
    for (const u of unless) {
      const q = p ?? accessPurseOf(state, serverId);
      if (stealTax(state, serverId, UNSEEN_AGENDA, q, { ...cost, clicks: u.spend.clicks, credits: u.spend.credits, gripToBottom: 0 }) !== null) p = spendOn(q, u.spend);
      else g -= u.d;
    }
  }
  const ownTax = stealTax(state, serverId, agenda, p, cost) ?? 0;
  let best: StealHit | undefined;
  // Each `unless` toll paid or taken (one in the card pool, Thule: an identity)
  for (let mask = 0; mask < 1 << unless.length; mask++) {
    let dn = n;
    let dc = core;
    const spend = { clicks: 0, credits: 0 };
    unless.forEach((u, i) => {
      if (mask & (1 << i)) {
        spend.clicks += u.spend.clicks;
        spend.credits += u.spend.credits;
      } else {
        dn += u.d;
        if (u.core) dc += u.d;
      }
    });
    let pay = 0;
    if (mask) {
      const tax = stealTax(state, serverId, agenda, p, { ...cost, clicks: cost.clicks + spend.clicks, credits: cost.credits + spend.credits });
      if (tax === null) continue;
      pay = tax - ownTax;
    }
    const price = pay + hurtPrice(gone, dn, dc, tags, g, () => tagCost(state));
    if (!best || price < best.price) best = { price, damage: dn, ...(mask ? { spend } : {}), used };
  }
  return best!;
}
/**
 * An unseen agenda's steal hit, averaged over the agendas still in the Runner's hidden-card pool (unseenAgendas: a scored
 * or known agenda is not in its average), each through stealHit; a steal that wins takes none (10.3.1a, c). Price only.
 */
function unseenStealHit(state: GameState, serverId: string, grip: number, purse: BreachPurse | undefined, at: StealAt): StealHit {
  const { codes, each } = unseenAgendas(state);
  if (codes.length === 0) return NO_STEAL_HIT;
  const cost = freshStealTolls(state, at.tolled).length ? stealCost(state, UNSEEN_AGENDA) : undefined;
  const price = codes.reduce((n, c, i) => n + (stealWins(state, each[i]) ? 0 : stealHit(state, serverId, { instanceId: '', cardCode: c } as CardInstance, grip, purse, at, cost).price), 0) / codes.length;
  return { price, damage: 0 };
}
/** A known agenda (by code) in a central whose steal wins and whose additional cost the breach can pay (1.16.10b). */
export const knownWins = (state: GameState, serverId: string, code: string, purse?: BreachPurse): boolean =>
  stealWins(state, stolenPointsOf(code, serverId)) && stealTax(state, serverId, { instanceId: '', cardCode: code } as CardInstance, purse) !== null;
/**
 * The agendas still in the Runner's hidden-card pool (hiddenPool.ts; the decklist less
 * what is public and what the engine's marks hold certain): their mean points (the decklist's mean, agendaOdds' `points`,
 * with none left), each one's code and points. The Runner view's central reads (serverWorth's unseen central and
 * Archives card, unseenStealHit) price an unseen agenda by these, so a scored or known agenda is not in its average.
 */
export function unseenAgendas(state: GameState): { points: number; codes: string[]; each: number[] } {
  return memo(state, 'unseenAgendas', () => {
    const codes = poolAgendas(onePool(state, 'runner'));
    const points = codes.length ? codes.reduce((n, c) => n + (getCardDefinition(c).agenda_points ?? 0), 0) / codes.length : agendaOdds(state).points;
    return { points, codes, each: codes.map(c => getCardDefinition(c).agenda_points ?? 0) };
  });
}
/**
 * The share of the Corp's gain a steal on `serverId` also denies (stealWorth's `deny`): none from Archives (an agenda
 * there is out of the Corp's reach already), the remote share for a remote, the central share for HQ and R&D.
 */
export function serverDeny(state: GameState, serverId: string): number {
  if (serverId === 'archives') return 0;
  return state.corp.servers[serverId]?.isRemote ? P(K.denyRemote) : P(K.denyCentral);
}
/** An unseen agenda's steal worth: by the pool's whole-point agendas where one of them wins (1.17.1, 10.3.1c), else at their mean points. */
export function unseenStealWorth(state: GameState, deny: number, points = unseenAgendas(state).points): number {
  const { each } = unseenAgendas(state);
  if (!each.some(p => stealWins(state, p))) return stealWorth(state, points, deny);
  return each.reduce((n, p) => n + stealWorth(state, p, deny), 0) / each.length;
}
/**
 * The one owner of a steal at an access, read by
 * the walk (serverWorth, rdWorth, hqAgendaWorth) and by the access decision (the steal-cost prompt). `worth` is the
 * steal's worth, an input (stealWorth, or a set's marginal worth); `hit` its damage. With no additional cost the steal is
 * forced (rule 1.17.3d): worth less the hit, below 0 if the damage costs more. With one (stealCost: clicks or credits;
 * Daniela's grip cost is not read) the Runner pays all of it at once or none (1.16.10b) and may decline it
 * (1.16.10a): none where it can't be paid (stealTax null) or where the steal is not worth its cost and its damage
 * (declining saves both). `after`: the purse the steal leaves (spent only when the steal is taken). `wins` (the caller's
 * stealWins on the agenda's points): the steal ends the game, so no damage and its payable cost at no price.
 */
export function accessSteal(state: GameState, serverId: string, agenda: CardInstance, worth: number, hit: StealHit, purse?: BreachPurse, wins = false, cost: ReturnType<typeof stealCost> = stealCost(state, agenda)): { net: number; after?: BreachPurse } {
  // A steal that wins ends the game at the checkpoint (10.3.1c) before its 'when stolen' damage and tolls
  // resolve (10.3.1a), and its additional cost, payable, buys the game: priced 0 (an unpayable one stays unpayable)
  if (wins) fire('winSteal'); // the lockstep's `winSteal` tag: a winning steal through the owner
  const damage = wins ? 0 : hit.price;
  // An `unless` toll paid (Thule's click and 2 credits) leaves the purse with the steal
  const tolled = (p: BreachPurse | undefined) => (p && hit.spend && !wins ? spendOn(p, hit.spend) : p);
  if (!cost.clicks && !cost.credits && !cost.programs) return { net: worth - damage, after: tolled(purse) };
  fire('tax');
  const tax = stealTax(state, serverId, agenda, purse, cost);
  const net = tax === null ? 0 : worth - (wins ? 0 : tax) - damage;
  if (net <= 0) return { net: 0, after: purse };
  if (!purse) return { net };
  const { after } = purseSpend(purse, cost.credits);
  return { net, after: tolled({ ...after, clicks: after.clicks - cost.clicks }) };
}
/** Can the Runner pay every additional cost to steal `agenda` here (rules 1.16.10b)? From a plain state with no purse. */
export const canPaySteal = (state: GameState, serverId: string, agenda: CardInstance = UNSEEN_AGENDA, purse?: BreachPurse): boolean => stealTax(state, serverId, agenda, purse) !== null;
/**
 * An unseen agenda's steal. The cost, the decline and the damage are each agenda's own, averaged
 * over the agendas still in the Runner's hidden-card pool (unseenAgendas' codes): Méliès City Luxury Line's click counts for
 * Méliès's share. The worth: the pool's mean points for every agenda (today's price), or each agenda's own points where one
 * of them wins (unseenStealWorth: 1.17.1, 10.3.1c) or, on a root card with counters (`at.card`), saves the game
 * (stealSaves), each winning share through accessSteal's `wins`. Where no agenda there wins, saves or adds a cost of its own, every agenda
 * pays the same (the stand-in's: Magistrate Revontulet's), so it is the stand-in's steal at the pool's mean damage
 * (stealHit).
 */
export function unseenSteal(state: GameState, serverId: string, deny: number, purse: BreachPurse | undefined, grip: number, at: StealAt = {}): number {
  const { codes, each, points: mean } = unseenAgendas(state);
  const { card } = at;
  const saves = card?.advancementCounters ? codes.map(c => stealSaves(state, card, c)) : [];
  const byPoints = saves.includes(true) || each.some(p => stealWins(state, p));
  const own = codes.map(c => ({ instanceId: '', cardCode: c }) as CardInstance);
  if (!codes.length || (!byPoints && !memo(state, 'ownStealCost', () => own.some(c => ownStealCost(state, c))))) {
    return accessSteal(state, serverId, UNSEEN_AGENDA, unseenStealWorth(state, deny, mean), unseenStealHit(state, serverId, grip, purse, at), purse, !codes.length && stealWins(state, mean)).net;
  }
  // The board's part once (every card's but the agenda's own, stealCost's sum), each agenda's own part added
  const board = stealCost(state, UNSEEN_AGENDA);
  const costOf = (c: CardInstance) => {
    const mine = getCardScript(c.cardCode)?.stealCost?.(state, c, c);
    return { clicks: board.clicks + (mine?.clicks ?? 0), credits: board.credits + (mine?.credits ?? 0), gripToBottom: board.gripToBottom + (mine?.gripToBottom ?? 0), programs: (board.programs ?? 0) + (mine?.programs ?? 0) };
  };
  const flat = stealWorth(state, mean, deny);
  return own.reduce((n, c, i) => n + accessSteal(state, serverId, c, byPoints ? stealWorth(state, each[i], deny, each[i], saves[i]) : flat, stealHit(state, serverId, c, grip, purse, at, costOf(c)), purse, byPoints && stealWins(state, each[i]), costOf(c)).net, 0) / own.length;
}
/**
 * The agenda adds an additional cost to steal itself (Méliès City Luxury Line's click), beyond the board's (the stand-in's):
 * its own script's part of the engine's stealCost (which sums every card's), read without the board's scan.
 */
function ownStealCost(state: GameState, agenda: CardInstance): boolean {
  const own = getCardScript(agenda.cardCode)?.stealCost?.(state, agenda, agenda);
  return !!(own?.clicks || own?.credits || own?.programs);
}
/**
 * The active Corp cards with a steal or trash toll (cards/types.ts AccessToll): the identity, and the
 * installed cards (rezzed where the fact says) while the board meets `when`; memoised per board. The trashed card's own
 * `self` toll is read by trashHit from the card itself.
 */
type TollCard = { code: string; card: CardInstance; toll: AccessToll };
export function tollCards(state: GameState, kind: 'stealToll' | 'trashToll'): TollCard[] {
  return memo(state, `tollCards:${kind}`, () => {
    const out: TollCard[] = [];
    const add = (card: CardInstance) => {
      const toll = runFactsOf(card.cardCode)?.[kind];
      if (!toll || (kind === 'trashToll' && (toll as { of?: string }).of !== 'anyInstalled')) return;
      if ((toll.rezzed && !card.isRezzed) || !meets(state, toll.when)) return;
      out.push({ code: card.cardCode, card, toll });
    };
    add(state.corp.identity);
    for (const server of Object.values(state.corp.servers)) for (const card of [...server.root, ...server.ice]) add(card);
    return out;
  });
}
/** A first-each-turn toll still to fire at a steal or trash to come: the engine has not counted its condition this turn and this breach has not used it. */
const tollFresh = (state: GameState, t: TollCard, tolled?: ReadonlySet<string>): boolean =>
  !t.toll.firstEachTurn || (firstsThisTurn(state, t.code) === 0 && !tolled?.has(t.code));
/** A toll's damage: its `n` plus the hosted counters the Corp may add (Phật: up to 2 power counters). */
export const tollDamage = (t: { card: CardInstance; toll: AccessToll }): number =>
  (t.toll.damage?.n ?? 0) + (t.toll.damage?.plusCounters ? Math.min(t.toll.damage.plusCounters.max, counters(t.card, t.toll.damage.plusCounters.kind)) : 0);
/**
 * What `n` damage (`core` of it core damage) and `tags` tags cost the Runner at `grip`: damageWorth (a flatline past the
 * grip, rule 10.4.4), the core damage's hand size at the grip it leaves (coreStep), each tag at `tag`.
 */
export function hurtPrice(state: GameState, n: number, core: number, tags: number, grip: number, tag: () => number): number {
  return (n > 0 ? damageWorth(state, n, false, grip, true) : 0) + (core > 0 ? coreStep(state, core, grip - n) : 0) + (tags > 0 ? tags * tag() : 0);
}
/** What a trash does to the Runner: its price and the first-each-turn tolls it uses (a breach's `tolled`). */
export interface TrashHit { price: number; used: string[] }
/**
 * The one owner of what trashing `card` does to the Runner (registry "What a trash does to the Runner"): the
 * card's own `self` toll (Public Access Plaza's tag while rezzed at threat 2) and, for an installed card, every active
 * `anyInstalled` toll (Hostile Architecture's 2 meat, each rezzed copy; the first trash each turn only: 9.3.2b, the
 * engine's count), priced by hurtPrice at `grip` (rules 10.4.4, 1.7.2b), the tags at `tag` (the caller's: accessTag on a
 * purse, tagCost after the trash's credits without). Read by accessTrash and trashNetNoPurse.
 */
function trashHit(state: GameState, card: CardInstance, grip: number, tag: () => number, tolled?: ReadonlySet<string>): TrashHit {
  let n = 0;
  let core = 0;
  let tags = 0;
  const used: string[] = [];
  const own = runFactsOf(card.cardCode)?.trashToll;
  if (own?.of === 'self' && !(own.rezzed && !card.isRezzed) && meets(state, own.when)) tags += own.tags ?? 0;
  const installed = Object.values(state.corp.servers).some(s => s.root.some(c => c.instanceId === card.instanceId) || s.ice.some(c => c.instanceId === card.instanceId));
  if (installed) {
    for (const t of tollCards(state, 'trashToll')) {
      if (!tollFresh(state, t, tolled)) continue;
      const d = tollDamage(t);
      if (t.toll.damage?.kind === 'core') core += d;
      n += d;
      tags += t.toll.tags ?? 0;
      if (t.toll.firstEachTurn) used.push(t.code);
    }
  }
  if (!n && !tags) return { price: 0, used };
  fire('toll');
  return { price: hurtPrice(state, n, core, tags, grip, tag), used };
}
/** What a trash gives the Runner (trashGain): its worth, the credits it adds to the purse, the codes whose first-each-turn reward or first counter it uses. */
export interface TrashGain { worth: number; credits: number; used: string[] }
/**
 * The one owner of what trashing an accessed Corp card gives the Runner: each trashReward fact (cards/types.ts) on its
 * identity and its installed rig cards. A first-each-turn reward is live while the engine's own count of the
 * card's condition is 0 (triggers.ts firstsThisTurn: Loup counts access trashes only, the others any trash) and no earlier
 * trash of this breach used it (`tolled`, the codes a breach's tolls and rewards used). Every reader prices a trash of a
 * card being accessed, so both kinds (`on`) apply. Credits at gainWorth on the board after the trash is paid (`creditsAfter`),
 * the cards drawn at effectDrawWorth (`grip` at the access, `clicks` left), a counter at the step from the ones its card holds (counterSteps, V9).
 * Approximations: a reward this trash uses is not kept for a better trash later the same turn outside this breach; Loup
 * draws before a trash toll's damage (the engine fires trashed_on_access first), which trashHit prices at the grip before
 * the draw (errs safe).
 */
function trashGain(state: GameState, creditsAfter: number, grip: number, clicks: number, tolled?: ReadonlySet<string>): TrashGain {
  const r = state.runner;
  let worth = 0;
  let credits = 0;
  let draws = 0;
  const used: string[] = [];
  for (const card of [r.identity, ...r.rig.programs, ...r.rig.hardware, ...r.rig.resources]) {
    const reward = runFactsOf(card.cardCode)?.trashReward;
    if (!reward) continue;
    if (reward.firstEachTurn) {
      if (firstsThisTurn(state, card.cardCode) > 0 || tolled?.has(card.cardCode)) continue;
      used.push(card.cardCode);
    }
    credits += reward.credits ?? 0;
    draws += reward.draws ?? 0;
    if (reward.counter) {
      // The breach's later trashes start from the counter this one places (`tolled`), so the first counter is paid once
      worth += counterSteps(state, card, reward.counter, counters(card, reward.counter) + (tolled?.has(card.cardCode) ? 1 : 0), 1);
      if (firstCounterPriced(card.cardCode, reward.counter)) used.push(card.cardCode);
    }
  }
  // On the board the trash leaves (a copy board: kept per board and credit count, as accessTag's)
  if (credits) worth += memo(state, `trashGainCredits:${creditsAfter}:${credits}`, () => gainWorth({ ...state, runner: { ...r, credits: creditsAfter } }, credits));
  if (draws) worth += effectDrawWorth(state, draws, grip, clicks);
  return { worth, credits, used };
}
/**
 * A trash of this accessed root card: its worth as left (corpCardValue's `left`) less the engine's
 * trash cost on the Runner's slide, less what the trash does to the Runner (trashHit: a tag priced by tagCost after the
 * trash is paid, a toll's damage at `grip`); never below 0, and 0 where the engine offers no trash (offerMidAccess: the
 * cost, the credits that can pay it, cannotStealOrTrash, the grip cost): a trash is the Runner's choice (rules 1.19.2, 7.1.5).
 */
export function trashNet(state: GameState, card: CardInstance, serverId: string, at: BreachPurse | undefined, grip: number, tolled?: ReadonlySet<string>): { net: number; used: string[]; lost?: number } {
  if (!at) return trashNetNoPurse(state, card, serverId, grip, tolled);
  const t = accessTrash(state, card, at, grip, tolled);
  return t ? { net: t.net, used: t.used, lost: t.lost } : { net: 0, used: [] };
}
/**
 * trashNet without a purse (runRestWorth and accessCredits: no purse). `used`: the first-each-turn tolls and rewards the
 * trash uses, which a root's later trashes must not use again (serverWorth threads them).
 */
function trashNetNoPurse(state: GameState, card: CardInstance, serverId: string, grip: number, tolled?: ReadonlySet<string>): { net: number; used: string[]; lost?: number } {
  const cost = trashCost(state, card);
  if (cost == null || cannotStealOrTrash(state, card)) return { net: 0, used: [] };
  // The credits left at the access, after the run's ice (accessCredits), not the purse before the run
  const { left: purse, pool } = accessCredits(state, serverId, card);
  if (purse < cost || state.runner.grip.length < (getCardScript(card.cardCode)?.trashGripCost ?? 0)) return { net: 0, used: [] };
  fire('trash');
  // Inside a draw's average the trashed card at its listed keep (averagedCardValue: the board price would loop there)
  // The pool pays what the other credits that can pay a trash do not (spendCredits pays those first); the ice took its part first
  const paid = pool - Math.max(0, cost - Math.max(0, purse - pool));
  // The reward on the pool the trash leaves, as accessTrash prices it on the purse's pool
  const gain = trashGain(state, paid, grip, state.runner.clicks, tolled);
  const lost = averagedCardValue(card, state, 'runner', true) + (isOpenScoreHit(state, card) ? trashClockStep(state, card, grip) : 0);
  const net = lost - creditCost(state, cost) + gain.worth;
  const left = paid + gain.credits;
  const tag = () => memo(state, `tagAfterTrash:${left}`, () => tagCost({ ...state, runner: { ...state.runner, credits: left } }));
  const hit = trashHit(state, card, grip, tag, tolled);
  return { net: Math.max(0, net - hit.price), used: [...hit.used, ...gain.used], lost };
}
/**
 * The Corp's loss when the Runner trashes this accessed card, read
 * from the owner of the zone the card is in (where it is, not the run's server: an Archives run can breach R&D). Installed:
 * its installed worth as left (V11, corpCardValue). In HQ: a hand card (V3's card input heldWorth, this card only: the rest
 * of the hand is a guess and the hand's limit and core terms belong to a side's own hand). In R&D: it would be drawn and
 * held, and the Corp draws the next card in its place on a later turn (V3 less V4, cardRate; under plan.oracle.rd, a
 * measurement switch, the Corp's reply reads R&D's top card, the accessed card itself, so it prices about 0). The deciding
 * Runner reads both on its dealt view (runner/prompt.ts honestPromptView). Rule 7.1.5b: no card in Archives can be trashed.
 */
function trashedWorth(state: GameState, card: CardInstance): number {
  const zone = locateCorpCard(state, card.instanceId)?.zone;
  if (zone !== state.corp.hq && zone !== state.corp.rd) return corpCardValue(card, state, 'runner', true);
  fire('zone');
  const held = heldWorth(state, card, 'corp');
  return zone === state.corp.hq ? held : Math.max(0, held - cardRate(state, 'corp', 'later'));
}
/**
 * The damage clock's step (registry V18: flatlineOdds x flatlineWorth) of trashing `card`: the clock as it stands less the
 * clock with the card gone from its zone and from the Runner's knowledge of it (the engine's forgetInHand), read as
 * creditClock reads it (corpTurn off, lifeGrip without draws at `grip`). Two kinds of card move it: an operation in HQ
 * whose entry states its own-turn damage (Measured Response, Complete Image), as certainHit counts it from HQ, since a
 * hand card's worth (heldWorth) does not price the hit; and an open installed card that hits as the Corp scores
 * (isOpenScoreHit: Phật Gioan Baotixita, Djupstad Grid), whose counter price leaves the next turn's step to the clock. Any
 * other installed card's worth is its entry's (corpCardValue; Reaper Function, Clearinghouse price their damage with
 * damageWorth), so it takes no step here; an R&D card is no certain hit. The walk's end board keeps an accessed HQ card
 * (runner/read.ts runOutcome), so the playout's leaf does not read the drop a second time; an on-score card leaves that
 * board and its price is given back there (EndParts.offClock).
 */
export function trashClockStep(state: GameState, card: CardInstance, grip = state.runner.grip.length): number {
  const others = (list: CardInstance[]) => list.filter(c => c.instanceId !== card.instanceId);
  const held = cardDef(card).type_code === 'operation' && CARDS[card.cardCode]?.corpTurnDamage !== undefined && others(state.corp.hq).length < state.corp.hq.length;
  if (!held && !isOpenScoreHit(state, card)) return 0;
  const servers = held ? state.corp.servers : Object.fromEntries(Object.entries(state.corp.servers).map(([id, sv]) => [id, { ...sv, root: others(sv.root) }]));
  const gone: GameState = { ...state, corp: { ...state.corp, servers, hq: others(state.corp.hq) } };
  forgetInHand(gone, 'corp', [card]);
  const odds = (b: GameState) => flatlineOdds(b, lifeGrip(b, grip, false), false);
  return flatlineWorth(state) * Math.max(0, odds(state) - odds(gone));
}
/**
 * trashNet on the walk's purse: the net, never below 0, and the purse the trash leaves; undefined where the engine offers
 * no trash or the purse can't pay it. Only the part of the cost that is not the fund's is priced on the slide (purseSpend).
 * The tag after the trash is priced at the access's clicks (accessTag). The one owner of a trash at an access, read by the
 * walk (purseTrashes) and by the access decision (accessAnswer); the card's worth by its zone (trashedWorth).
 */
export function accessTrash(state: GameState, card: CardInstance, at: BreachPurse, grip = state.runner.grip.length, tolled?: ReadonlySet<string>): { net: number; after: BreachPurse; used: string[]; lost: number } | undefined {
  const cost = trashCost(state, card);
  if (cost == null || cannotStealOrTrash(state, card)) return undefined;
  const { left: purse, only } = purseCredits(state, at, card);
  if (purse < cost || state.runner.grip.length < (getCardScript(card.cardCode)?.trashGripCost ?? 0)) return undefined;
  fire('trash');
  const { slide, cards, after: paid } = purseSpend(at, cost, only);
  // A reward's credits join the purse the trash leaves, for the breach's later costs
  const gain = trashGain(state, paid.pool, grip, at.clicks, tolled);
  const after = gain.credits ? { ...paid, pool: paid.pool + gain.credits } : paid;
  const lost = trashedWorth(state, card) + trashClockStep(state, card, grip);
  const net = lost - creditCost(state, slide) - cards + gain.worth;
  const hit = trashHit(state, card, grip, () => accessTag(state, at, after.pool), tolled);
  return { net: Math.max(0, net - hit.price), after, used: gain.used.length ? [...hit.used, ...gain.used] : hit.used, lost };
}
/** The walk's end board after the access spent part of its purse: the pool's credits are the board's. */
export const spentBoard = (state: GameState, purse: BreachPurse): GameState => (purse.pool === state.runner.credits ? state : { ...state, runner: { ...state.runner, credits: purse.pool } });
/**
 * What accessing one root card of `serverId` is worth to the Runner outside a breach of that server, where an agenda can be
 * neither stolen nor trashed (Pinhole Threading: "access 1 card in the root of another server"). serverWorth's root-card
 * reads, priced per card with no purse: a seen trap or a rezzed card at what it does (trapCost); a seen non-agenda at its
 * trash net (trashNet) on the credits left after the ice of `runServer`, the server actually run; an unseen card at its
 * shares (the belief, rootAgendaBelief; rootTrapShare): an agenda adds nothing, a trap costs trapHit, the rest is an asset to trash.
 */
export function rootCardAccess(state: GameState, serverId: string, card: CardInstance, runServer: string, grip = state.runner.grip.length): number {
  const server = state.corp.servers[serverId];
  if (!server || (cardDef(card).type_code === 'agenda' && (card.faceUp || card.isRezzed || !hiddenFromRunner(card)))) return 0;
  if (card.isRezzed) {
    const hit = trapCost(state, card.cardCode, card.advancementCounters, 'rezzed', grip);
    return accessDamage(state, card.cardCode, card.advancementCounters, 'rezzed') > grip ? -hit : trashNet(state, card, runServer, undefined, grip).net - hit;
  }
  if (!hiddenFromRunner(card)) {
    return accessTrap(card.cardCode) ? -trapCost(state, card.cardCode, card.advancementCounters, 'remote', grip) : trashNet(state, card, runServer, undefined, grip).net;
  }
  // Where the agendas are (the belief): an agenda here is neither stolen nor trashed, so its chance only thins the trash
  const agenda = rootAgendaBelief(state, onePool(state, 'runner'), card);
  const trapShare = rootTrapShare(state, card, agenda);
  return 1 - agenda - trapShare - trapShare * trapHit(state, card.advancementCounters, grip);
}
/** The lockstep scripts' tags (scripts/runner-rework/rd2a/lockstep.ts): what fired in one decision; counted only while a script turns it on. `instead`, an access answer on a run that breaches another server; `zone`, an accessed HQ or R&D card's trash priced by its zone (trashedWorth). */
export const accessFires = { on: false, trash: 0, tax: 0, noSteal: 0, answer: 0, winSteal: 0, instead: 0, zone: 0, stopper: 0, failed: 0, rerun: 0, tao: 0, toll: 0, walkCoarse: 0, walkJack: 0 };
export const fire = (k: 'trash' | 'tax' | 'noSteal' | 'answer' | 'winSteal' | 'instead' | 'zone' | 'stopper' | 'failed' | 'rerun' | 'tao' | 'toll' | 'walkCoarse' | 'walkJack') => void (accessFires.on && accessFires[k]++);
/**
 * The run-stopper branches, for the lockstep: `stopper`, a Runner question gathered with a Corp run stopper
 * (runner/walkView.ts); `failed`, a server priced after a failed run there this turn (priceServer);
 * `rerun`, a line that ran the server again after a stopper's end (the walk's rerun, traversal.ts `ended`; runner/runLine.ts);
 * `tao`, Tāo Salonga's swap read (cards/systemGateway.ts taoSwap: the swap reads the walk's worth);
 * `walkCoarse`, a Runner question over its memo budget answered with no rerun after a stop, `walkJack` by the
 * jack-out line after that (walk/traversal.ts WALK_BUDGET).
 */
export const runFire = (k: 'stopper' | 'failed' | 'rerun' | 'tao' | 'walkCoarse' | 'walkJack') => fire(k);
/**
 * The server a run breaches, as the walk reads it (inRun.ts inRunOptions' breachAs): Eru's and
 * Beatriz's run on Archives or HQ breaches R&D instead (`breachInstead`; 'none', no breach, never reaches an access).
 * else the server the run will approach (the engine's runDestination: HQ while
 * Maintenance Access's redirect is still ahead; the attacked server once it is made, rules 6.9.4d-g). The in-run owner;
 * the planned one is the walk's (Traversal.arrive, EndBoard.dest), and they agree once the redirect is made.
 */
export const breachedServer = (run: NonNullable<GameState['activeRun']>): string => (run.breachInstead && run.breachInstead !== 'none' ? run.breachInstead : runDestination(run));
/** A breach's frame for breachAccesses: the server the run attacks (default the breached one), the run's own extra accesses, and whether the breach is on the Runner's next turn. */
export interface BreachFrame {
  /** The server the run attacks (Eru's Archives run breaching R&D); default the breached server. */
  runServer?: string;
  /** The run's own extra accesses (run.extraAccesses, RunOptions.extraAccesses), for the cards that read the count so far. */
  before?: number;
  /** The breach is on the Runner's next turn (the Corp's readers): this turn's flags are not read (Docklands Pass is back, Climactic Showdown's bonus gone). */
  nextTurn?: boolean;
}
/**
 * The accesses the Runner's rig and cards add when it breaches `serverId`, and what they spend (rules 7.3.5b: an ability
 * that lets the Runner access additional cards raises the breach's access limit; R&D is accessed from the top down, 7.4.7):
 * one per counter spent (up to the entry's `most`, else 1) on each card whose breachAccess names that server, the counter
 * priced at its worth; then the engine's own count of the cards' accesses (cardBreachAccesses: Docklands Pass, Manuel Lattes
 * de Moura, Eru Ayase-Pessoa, Climactic Showdown's bonus), at no cost; `offered`, the accesses cards offer as a "may"
 * ("Pretty" Mary), apart (breachWorth.ts offeredValueWin takes them where they are worth it). Not for a breach under way:
 * the engine has counted them into its zoneLeft (breachRest's `under`).
 */
export function breachAccesses(state: GameState, serverId: string, frame: BreachFrame = {}): { accesses: number; offered: number; cost: number } {
  let accesses = 0;
  let cost = 0;
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources]) {
    const use = breachAccessOf(card.cardCode);
    const n = use && use.servers.includes(serverId) ? Math.min(use.most ?? 1, counters(card, use.counter)) : 0;
    if (!use || n <= 0) continue;
    accesses += n;
    cost += counterSteps(state, card, use.counter, counters(card, use.counter) - n, n);
  }
  const board = frame.nextTurn ? { ...state, turnFlags: {} } : state;
  const cards = cardBreachAccesses(board, serverId, frame.runServer ?? serverId, (frame.before ?? 0) + accesses);
  return { accesses: accesses + cards.forced, offered: cards.offered, cost };
}
/** The extra accesses a breach of `serverId` can make, the offered ones taken (breachAccesses): the Corp's read of what a breach may take. */
export const breachAccessesTaken = (state: GameState, serverId: string, frame: BreachFrame = {}): number => {
  const b = breachAccesses(state, serverId, frame);
  return b.accesses + b.offered;
};
