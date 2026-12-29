import { cardDef, type CardInstance, type GameState, getCardDefinition, getCardScript } from '../core';
import { findInstalledCorpCard, hiddenFromRunner } from '../core/engine/helpers';
import { damageWorth } from './damageClock';
import { runCardLoss } from './evaluate';
import { onePool, poolIce } from './hiddenPool';
import { icePrice, iceTrashOn, resolvingBoard, rigBypasses, usedUpPrice } from './iceCosts';
import { heldWorth } from './handValues';
import { changesIce, gripInstaller, handUse, keptCards, keptUses } from './keptInstall';
import { asRezzed, BLOCK, iceFacts, type IcePrice, ownRun, plannedSubroutines, runFactsOf, stopDamage, tankPrice } from './subroutineCosts';
import { memo } from './valueModel';

/**
 * What the ice the Runner can't see does to one run: the chance of getting past it, and what that takes in credits,
 * counters and cards (docs/ai-priced-quantities.md, "Cost to get past one ice"). One loop (unseenRoute) over the ice the
 * Corp's decklist still has unseen (unseenIcePool), each priced by its owner (iceCosts.ts icePrice, iceTrashOn and rigBypasses,
 * subroutineCosts.ts tankPrice, keptInstall.ts). Read by every price of a run: the walk's end (runner/walkWorth.ts
 * endParts), the rest of a run under way (runs.ts runRestWorth) and the Corp's guess whether the Runner goes in
 * (effectValues.ts seenWayIn, through unknownRoutePrice). What an unseen ice is worth standing on the board is another
 * question (iceCosts.ts standingUnseenPrice).
 *
 * Named approximations:
 *  - ice is drawn with replacement, its rez cost is the printed one, and what another card adds to the strength of ice by
 *    its server is left out;
 *  - the unseen ice counts as met after all known ice on the line (the purse is one total, so whether the run gets in is
 *    right; known ice behind an unseen one that stops it is still charged);
 *  - a price doesn't say which clicks or counters it took, so two unseen ice may count the same one, and the ways are read
 *    from the rig as the asked board has it (a bypass card is used once a route);
 *  - a program of the grip installed at the ice costs its worth in the hand; what it is worth on the table after the run
 *    isn't counted (the walk of a known ice asks the whole board for that, keptInstall.ts gripUse);
 *  - the likeliest way past is taken whatever it costs, and one that lets some subroutines happen to save credits is known
 *    only as icePrice and tankPrice know it (Sleipnir, Ansel 2.0, Pharos: the walk finds more);
 *  - another program's counters that lower the ice's strength (Leech) aren't spent on it;
 *  - a bypass aimed at a chosen ice (Boomerang) is not matched to one that is still unseen;
 *  - a cost for the run's success (runner/walkWorth.ts openedStep) is charged as if the run gets in;
 *  - what a stop does besides damage (a trashed program, a tag) isn't charged, nor what a rez does besides damage;
 *  - what the Corp pays to rez isn't a gain: the Runner's next board charges it for the ice turned up about as much.
 */

/**
 * The ice cards of the Corp's decklist the Runner has not seen: HQ, R&D, facedown Archives and the installed ice it
 * doesn't know (no hand or order read; rule 10.2.2a). The pool an unknown facedown ice is drawn from, read by
 * unseenRoute and by a trojan's facedown host (counterValues.ts trojanHostWorth).
 */
export function unseenIcePool(state: GameState): CardInstance[] {
  return poolIce(onePool(state, 'runner'));
}

/** One way past an ice: its credits, what else it costs without the price of its damage (`harm`), the cards its damage takes, what the Corp loses by it (`gain`: the ice an ice trasher trashes), the whole price less that, and what it uses up that opens one ice only. */
interface Way {
  credits: number;
  harm: number;
  damage: number;
  gain: number;
  price: number;
  use?: string;
}
/** One card of the pool as the unseen ice: its share of the pool, its rez cost, and what meeting it rezzed is like (asked only where the Corp can pay for it). */
interface Row {
  share: number;
  rez: number;
  met: () => Met;
}
/** An ice met rezzed: the ways past it, cheapest first, the damage its rez does and the damage it does to a Runner it stops. */
interface Met {
  rezDamage: number;
  stop: number;
  ways: Way[];
}
/** The uses that open one ice only and are no card's own id: an ice trasher (any of them), a program of the grip. */
export const TRASHER = 'trasher';
export const FROM_GRIP = 'grip';

const wayOf = (p: IcePrice | undefined, use?: string, gain = 0): Way[] =>
  !p || p.credits >= BLOCK || p.value >= BLOCK ? [] : [{ credits: p.credits, harm: p.value - (p.damageValue ?? 0), damage: p.damage ?? 0, gain, price: p.credits + p.value - gain, ...(use ? { use } : {}) }];

/**
 * The board with `ice` turned up as `as` in its place, the trojans on it hosted there. The copy of `as` that lay hidden
 * elsewhere becomes the card `ice` was, so what is still unseen is the pool less `as`, whatever the real card is.
 */
function turnedUp(state: GameState, ice: CardInstance, as: CardInstance): GameState {
  const { corp } = state;
  const { rig } = state.runner;
  const hidden = [corp.hq, corp.rd, corp.archives.faceDown, ...Object.values(corp.servers).map(v => v.ice)];
  const from = ice.cardCode === as.cardCode ? undefined : hidden.flatMap(zone => zone.filter(c => c.cardCode === as.cardCode && hiddenFromRunner(c) && c.instanceId !== ice.instanceId))[0]?.instanceId;
  const swap = (cards: CardInstance[]) => (from !== undefined && cards.some(c => c.instanceId === from) ? cards.map(c => (c.instanceId === from ? { ...c, cardCode: ice.cardCode } : c)) : cards);
  return {
    ...state,
    corp: {
      ...corp,
      hq: swap(corp.hq),
      rd: swap(corp.rd),
      archives: { ...corp.archives, faceDown: swap(corp.archives.faceDown) },
      servers: Object.fromEntries(Object.entries(corp.servers).map(([id, sv]) => [id, { ...sv, ice: swap(sv.ice).map(i => (i.instanceId === ice.instanceId ? as : i)) }])),
    },
    runner: { ...state.runner, rig: { ...rig, programs: rig.programs.map(p => (p.hostedOnId === ice.instanceId ? { ...p, hostedOnId: as.instanceId } : p)) } },
  };
}

/**
 * The pool as this unseen ice, one row for each different card, by card code (the list's own order would tell the
 * installed ice from the rest). A card of the pool has its own id: the subroutine and strength caches are keyed by
 * instance. Its ways are the rig's, and the Runner's own answers: a trojan on the ice, an ice trasher, a bypass card
 * (6.5.8a), a kept search card, a program of the grip. The board turned up with the card is asked only where the answer
 * depends on where the ice stands (standsApart, readsPlace), and for what the Corp loses with an ice trashed (runCardLoss:
 * what it protects); else one answer serves every unseen ice of the state.
 */
function rowsOf(state: GameState, ice: CardInstance): Row[] {
  return memo(state, `unseenRows:${ice.instanceId}`, () => {
    const pool = unseenIcePool(state);
    const copies = new Map<string, number>();
    for (const c of pool) copies.set(c.cardCode, (copies.get(c.cardCode) ?? 0) + 1);
    const apart = standsApart(state, ice);
    const trasher = trashers(state).length > 0;
    const alike = `${ice.advancementCounters}|${JSON.stringify(ice.tokens)}`;
    const met = (code: string): Met => {
      const own = { ...ice, instanceId: `${ice.instanceId}~${code}`, cardCode: code };
      const placed = apart || readsPlace(state, ice, own);
      return memo(state, `unseenMet:${code}|${placed || trasher ? ice.instanceId : alike}`, () => metAs(state, ice, asRezzed(state, own), placed));
    };
    return [...copies].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([code, n]): Row => {
      let once: Met | undefined;
      return { share: n / pool.length, rez: getCardDefinition(code).cost ?? 0, met: () => (once ??= met(code)) };
    });
  });
}
/** The unseen `ice` met as the rezzed card `as` of the pool; `placed`: what passes it depends on where it stands. */
function metAs(state: GameState, ice: CardInstance, as: CardInstance, placed: boolean): Met {
  const code = as.cardCode;
  const board = placed ? turnedUp(state, ice, as) : state;
  const price = icePrice(board, as);
  const ways = [...wayOf(price), ...wayOf(price.noDamage)];
  // Letting it through instead of paying (a price of no credits, or none at all, is that already)
  if (price.credits > 0 && price.credits < BLOCK) ways.push(...wayOf(tankPrice(resolvingBoard(board, code), as)));
  const trash = trashers(state).length > 0 ? iceTrashOn(board, [as], () => 1).get(as.instanceId) : undefined;
  if (trash) ways.push(...wayOf(trash, TRASHER, runCardLoss(placed ? board : turnedUp(state, ice, as), as)));
  if (bypassers(state).length > 0) for (const b of rigBypasses(board, [as])) ways.push(...wayOf({ credits: 0, value: b.price }, b.id));
  for (const card of keptCards(state)) for (const u of keptUses(board, as, card)) ways.push(...wayOf({ credits: u.credits, value: u.price - u.credits + usedUpPrice(state, card) }, card.instanceId));
  for (const card of gripPrograms(state)) {
    const u = changesIce(board, as, card) ? handUse(board, as, card) : undefined;
    // One that costs no less than a way already here, on top of its worth in the hand, is never taken
    if (u && !ways.some(w => w.use === undefined && w.credits <= u.credits && w.damage === 0 && w.price <= u.price)) ways.push(...wayOf({ credits: u.credits, value: u.price - u.credits + memo(state, `unseenHeld:${card.instanceId}`, () => heldWorth(state, card, 'runner')) }, FROM_GRIP));
  }
  const subs = plannedSubroutines(board, as).map((sub, i) => ({ label: sub.label, i }));
  return {
    // Anemone: the Corp trashes a card from HQ for the damage, so only while HQ holds one
    rezDamage: state.corp.hq.length > 0 ? (iceFacts(board, as)?.rezDuringRun?.netDamage ?? 0) : 0,
    stop: stopDamage(resolvingBoard(board, code), subs),
    ways: ways.sort((a, b) => a.price - b.price),
  };
}
/** The programs of the grip, one of each name, that an installed card can put on an ice met in a run; none without one. */
const gripPrograms = (state: GameState): CardInstance[] =>
  memo(state, 'unseenGrip', () => (gripInstaller(state) ? [...new Map(state.runner.grip.filter(c => cardDef(c).type_code === 'program').map(c => [c.cardCode, c])).values()] : []));
/** Whether the card's own text reads the server it protects (Palisade, Scatter Field: strength; Winchester: a subroutine), so its place changes what it is. */
function readsPlace(state: GameState, ice: CardInstance, as: CardInstance): boolean {
  const script = getCardScript(as.cardCode)?.ice;
  if (!script?.strengthModifier && !script?.ownGains) return false;
  const board = turnedUp(state, ice, as);
  return script.strengthModifier?.(state, as) !== script.strengthModifier?.(board, as) || script.ownGains?.(state, as)?.count !== script.ownGains?.(board, as)?.count;
}
/** Whether what passes this ice depends on its place: a program hosted on an ice of its server (a trojan on it, or one no install there may trash), or a card that bypasses ice of the mark. */
function standsApart(state: GameState, ice: CardInstance): boolean {
  return memo(state, `unseenApart:${ice.instanceId}`, () => {
    const { programs } = state.runner.rig;
    const hosted = programs.some(p => p.hostedOnId !== undefined) ? new Set(findInstalledCorpCard(state, ice.instanceId)?.server.ice.map(i => i.instanceId)) : undefined;
    return (!!hosted && programs.some(p => hosted.has(p.hostedOnId ?? ''))) || bypassers(state).some(c => runFactsOf(c.cardCode)?.bypass?.some(m => m.fits?.onMark));
  });
}
const trashers = (state: GameState): CardInstance[] => state.runner.rig.resources.filter(c => runFactsOf(c.cardCode)?.trashIce);
const bypassers = (state: GameState): CardInstance[] => [...state.runner.rig.programs, ...state.runner.rig.resources].filter(c => runFactsOf(c.cardCode)?.bypass);

/** One end of the unseen ice on a route: its chance, whether the Runner is past all of it, the credits it spent, what else the ways past cost (no price of damage in it), what the Corp lost (the ice trashed), the cards the damage took, and whether they were more than the grip (10.4.4). */
export interface RouteOutcome {
  p: number;
  in: boolean;
  credits: number;
  harm: number;
  gain: number;
  damage: number;
  dead: boolean;
}
/** What a line brings to the unseen ice: the Corp's credits, the credits the Runner can still pay ice with, its grip, the run's extra rez cost (Tread Lightly), and what the line used up already (rig cards by id, TRASHER, FROM_GRIP). */
export interface RouteStart {
  corp: number;
  left: number;
  grip: number;
  tax?: number;
  spent?: readonly string[];
}
interface Route {
  chance: number;
  outcomes: RouteOutcome[];
}
const PAST: Route = { chance: 1, outcomes: [{ p: 1, in: true, credits: 0, harm: 0, gain: 0, damage: 0, dead: false }] };
/** A run that ends here, nothing more paid. */
const OUT: RouteOutcome = { p: 1, in: false, credits: 0, harm: 0, gain: 0, damage: 0, dead: false };
/** Chances summed in another order differ in their last digits: closer than this is a tie. */
const TIE = 1e-9;

/**
 * The unseen ice of one route, outermost first, from what the line brings to it: every way it can end, with its chance.
 * Each ice is one card of the pool (rowsOf). The Corp rezzes it as it is approached (6.9.2c) if it can pay, or lets it
 * pass to keep the credits for the ice further in, whichever leaves the Runner the lower chance to get in; on a tie it
 * rezzes. Its rez damage lands before the encounter. The Runner takes the way past it can pay (1.16.1) and survive
 * (10.4.4) that leaves the best chance behind it, and of equal ones the cheapest. So more credits never lower the
 * Runner's chance, and more for the Corp never raise it. With no way past, or none that leaves a chance to get in, the run
 * ends there: the Runner keeps what stopDamage lets land. More than its grip is a flatline, unless it can pay its way past
 * and jack out (6.9.4c).
 * Outcomes alike in all but `harm` and `gain` are one, at their means (a worth adds both up).
 */
export function unseenRoute(state: GameState, ices: readonly CardInstance[], at: RouteStart): RouteOutcome[] {
  if (!ices.length) return PAST.outcomes;
  const tax = at.tax ?? 0;
  const rows = ices.map(ice => rowsOf(state, ice));
  if (!rows[0].length) return PAST.outcomes;
  const known = memo(state, `unseenRoute:${ices.map(i => i.instanceId)}|${tax}`, () => new Map<string, Route>());
  const go = (i: number, corp: number, left: number, grip: number, used: readonly string[]): Route => {
    if (i === rows.length) return PAST;
    const key = `${i}|${corp}|${left}|${grip}|${used}`;
    const had = known.get(key);
    if (had) return had;
    const ends = new Map<string, RouteOutcome>();
    const add = (share: number, after: readonly RouteOutcome[], way?: Way, damage = 0): void => {
      for (const o of after) {
        const end = { p: share * o.p, in: o.in, credits: (way?.credits ?? 0) + o.credits, harm: (way?.harm ?? 0) + o.harm, gain: (way?.gain ?? 0) + o.gain, damage: damage + (way?.damage ?? 0) + o.damage, dead: o.dead };
        const like = `${end.in}|${end.credits}|${end.damage}|${end.dead}`;
        const same = ends.get(like);
        if (!same) ends.set(like, end);
        else {
          const p = same.p + end.p;
          same.harm = (same.harm * same.p + end.harm * end.p) / p;
          same.gain = (same.gain * same.p + end.gain * end.p) / p;
          same.p = p;
        }
      }
    };
    const passed = go(i + 1, corp, left, grip, used);
    for (const row of rows[i]) {
      const cost = row.rez + tax;
      if (cost > corp) {
        add(row.share, passed.outcomes);
        continue;
      }
      const { rezDamage, stop, ways } = row.met();
      const hand = grip - rezDamage;
      let best: { way: Way; then: Route } | undefined;
      for (const way of ways) {
        if (way.credits > left || way.damage > hand || (way.use !== undefined && used.includes(way.use))) continue;
        const then = go(i + 1, corp - cost, left - way.credits, hand - way.damage, way.use === undefined ? used : [...used, way.use].sort());
        if (!best || then.chance > best.then.chance + TIE) best = { way, then };
      }
      const chance = best?.then.chance ?? 0;
      if (passed.chance < chance - TIE) add(row.share, passed.outcomes);
      else if (best && chance > 0) add(row.share, best.then.outcomes, best.way, rezDamage);
      else if (stop <= hand) add(row.share, [{ ...OUT, damage: rezDamage + stop }]);
      else if (best) add(row.share, [OUT], best.way, rezDamage);
      else add(row.share, [{ ...OUT, damage: grip + 1, dead: true }]);
    }
    const outcomes = [...ends.values()];
    const route = { outcomes, chance: outcomes.reduce((n, o) => n + (o.in ? o.p : 0), 0) };
    known.set(key, route);
    return route;
  };
  return go(0, at.corp, at.left, at.grip, usedOf(state, at.spent ?? [])).outcomes;
}
/** What a line used up, as the ways' `use` names it: only what could have opened an ice here. */
function usedOf(state: GameState, spent: readonly string[]): string[] {
  if (!spent.length) return [];
  const ours = new Set([...keptCards(state), ...bypassers(state)].map(c => c.instanceId)).add(FROM_GRIP);
  const trashed = spent.includes(TRASHER) || trashers(state).some(c => spent.includes(c.instanceId));
  return [...spent.filter(id => ours.has(id)), ...(trashed ? [TRASHER] : [])].sort();
}

/**
 * The unseen ice on one route for a reader with no line: the chance of getting past it, and the mean credits and value it
 * takes, with `taken` cards lost to the known ice (the damage priced together, with the draws the known ice's reads:
 * ownRun). Read by the Corp's stealOdds gate (effectValues.ts seenWayIn, the Runner's view).
 */
export function unknownRoutePrice(state: GameState, ices: CardInstance[], left: number, taken = 0): IcePrice & { chance: number } {
  const cost = (t: number) => (taken + t > 0 ? damageWorth(state, taken + t, ownRun(state), undefined, true) : 0);
  const out = { credits: 0, value: 0, chance: 0 };
  for (const o of unseenRoute(state, ices, { corp: state.corp.credits, left, grip: state.runner.grip.length - taken })) {
    if (o.in) out.chance += o.p;
    out.credits += o.p * o.credits;
    out.value += o.p * (o.harm + (o.damage ? cost(o.damage) - cost(0) : 0));
  }
  return out;
}
