/**
 * The tag clock's price of tags past the first (evaluate.ts tagClock reads it; tagLoss keeps the flat per-punisher
 * price): a Corp-turn punisher whose use grows with the tags (tagScaleWorth, each use's effects by their owners,
 * tagUseWorth), the tags' cost on later turns' runs into ice whose damage grows with them (tagRunWorth), and the damage a resolved subroutine does at a tag count (resolvedSubDamage, Unleash's use).
 */
import { CardInstance, GameState, SideCode } from '../core';
import { agendaWorth } from './evaluate';
import { PACE, coreSlotWorth, damageWorth } from './effectValues';
import { countersPlacedWorth } from './placedCounters';
import { plannedSubroutines, subroutineDamage, subroutineFacts, trashedCardCost, unseenIcePool } from './runs';
import { cardRate, creditsLessCost, logValue, memo, pointGain, progress, sideCards } from './valueModel';
import { withPricing } from './pricing';
import { centralShare, onePool } from './hiddenPool';
import { corpDrawPool } from './oracle';
import { CARDS } from './cards';
import type { TagUseEffect } from './cards/types';

/**
 * The most damage one subroutine of the Corp's installed ice does when it resolves with the Runner on `tags` tags (an
 * effect that resolves one subroutine of an installed ice: Unleash). Each subroutine by its facts (subroutineDamage:
 * Vicsek's X is the tags; "unless the Runner pays" against the Runner's credits now). A rezzed ice by its own
 * subroutines; an unrezzed one by the unseen ice it may be (unseenIcePool), each code's best subroutine averaged over the
 * pool (public facts only, both views: RULE-HIDDEN-INFO). The best ice is taken.
 */
export function resolvedSubDamage(state: GameState, tags: number): number {
  return memo(state, `resolvedSubDamage:${tags}`, () => {
    const credits = state.runner.credits;
    const best = (ice: CardInstance) => Math.max(0, ...plannedSubroutines(state, ice).map(sub => subroutineDamage(subroutineFacts(sub.label), tags, credits)));
    const ice = Object.values(state.corp.servers).flatMap(sv => sv.ice);
    let most = Math.max(0, ...ice.filter(c => c.isRezzed).map(best));
    const unknown = ice.find(c => !c.isRezzed);
    if (unknown) {
      const pool = unseenIcePool(state);
      const byCode = new Map<string, number>();
      const each = pool.map(c => {
        const known = byCode.get(c.cardCode);
        if (known !== undefined) return known;
        // its own id, as unrezzedDamageRisk's: the subroutine caches are keyed by instance
        const d = best({ ...unknown, instanceId: `${unknown.instanceId}~${c.cardCode}`, cardCode: c.cardCode, isRezzed: true });
        byCode.set(c.cardCode, d);
        return d;
      });
      if (each.length) most = Math.max(most, each.reduce((n, d) => n + d, 0) / each.length);
    }
    return most;
  });
}

/**
 * What `tags` held add over the fewest a use needs to a Corp-turn punisher's use on the Corp's next turn, as `viewer`
 * sees it: the uses played from HQ whose effect grows with the tags (scalingUses: IP Enforcement's X, Unleash's
 * subroutine at tags - 1), each at tagUseWorth(tags) less tagUseWorth at its floor (tagFloor). A use whose effect is
 * flat once its need is met (Shipment from Vladisibirsk at 2) adds nothing: its threshold is tagLoss's flat price. The
 * Corp's view: the best such card in HQ. The Runner's: the chance HQ holds one (its one hidden-card pool, as tagLoss's
 * punisher) times the pool's mean step. Inside the tag clock's frame (a use's price reads the rig and the credits). A use met in a run is the run model's, not this term's.
 */
export function tagScaleWorth(state: GameState, viewer: SideCode, tags: number): number {
  const codes = scalingUses(state, tags);
  if (codes.length === 0) return 0;
  return withPricing({ pricingTagLoss: true }, () => {
    const step = (code: string) => Math.max(0, tagUseWorth(state, code, tags, viewer) - tagUseWorth(state, code, tagFloor(code), viewer));
    const corp = state.corp;
    if (viewer === 'corp') return Math.max(0, ...corp.hq.filter(c => codes.includes(c.cardCode)).map(c => step(c.cardCode)));
    if (corp.hq.length === 0) return 0;
    const pool = onePool(state, 'runner');
    let share = 0;
    let worth = 0;
    for (const code of codes) {
      const sh = centralShare(pool, c => c === code);
      share += sh;
      worth += sh * step(code);
    }
    return share > 0 ? (1 - (1 - Math.min(1, share)) ** corp.hq.length) * (worth / share) : 0;
  });
}

/**
 * What `tags` held add over the fewest a use needs to the Runner's runs on its later turns, against ice whose
 * subroutine damage grows with the tags (a tag use met in a run: Vicsek's X, which its use caps at the grip + 1; a flat
 * damage once the need is met, Doomscroll at 2, adds nothing): for each such code, the chance a run meets it x PACE's
 * runs a turn x the damage its use does at `tags` less at its floor (tagFloor), by damageWorth at the grip (a lethal
 * step is the game). The chance a run meets it: the installed ice that is, or may be, that code over the installed ice
 * (the Corp's view its own ice; the Runner's a rezzed copy, and an unrezzed ice by the unseen ice pool's share,
 * unseenIcePool; a stated approximation: one ice of the server met a run). The run being made is the run model's
 * (tankDamage reads the tags held); this is the holding cost of the tags on later turns. Inside the tag clock's frame.
 */
export function tagRunWorth(state: GameState, viewer: SideCode, tags: number): number {
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const hitAt = (code: string, n: number): number => CARDS[code]!.tagUse!.does(state, n).damage ?? 0;
  const codes = [...new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId)).map(c => c.cardCode))].filter(code => {
    const use = CARDS[code]?.tagUse;
    return use !== undefined && use.clock !== false && use.from === 'run' && tags >= use.needs && hitAt(code, tags) !== hitAt(code, tagFloor(code));
  });
  if (codes.length === 0) return 0;
  const ice = Object.values(state.corp.servers).flatMap(sv => sv.ice);
  if (ice.length === 0) return 0;
  return withPricing({ pricingTagLoss: true }, () => {
    const pool = viewer === 'runner' && ice.some(c => !c.isRezzed) ? unseenIcePool(state) : [];
    let worth = 0;
    for (const code of codes) {
      const copies = ice.filter(c => (viewer === 'corp' || c.isRezzed) && c.cardCode === code).length;
      const maybe = pool.length ? (ice.filter(c => !c.isRezzed).length * pool.filter(c => c.cardCode === code).length) / pool.length : 0;
      const meet = Math.min(1, (copies + maybe) / ice.length);
      const step = damageWorth(state, hitAt(code, tags)) - damageWorth(state, hitAt(code, tagFloor(code)));
      worth += meet * PACE.runs * Math.max(0, step);
    }
    return worth;
  });
}

/** The fewest tags a growth step of `code`'s tag use is read from: the tags it needs, at least one (the clock's first tag is tagLoss's). */
function tagFloor(code: string): number {
  return Math.max(1, CARDS[code]?.tagUse?.needs ?? 1);
}

/** The live Corp cards' codes (decklist less what is gone, as tagDamagePossible) with a clock-counted use from HQ, met at `tags`, whose effect grows with them. */
function scalingUses(state: GameState, tags: number): string[] {
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const codes = new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId)).map(c => c.cardCode));
  return [...codes].filter(code => {
    const use = CARDS[code]?.tagUse;
    if (use === undefined || use.clock === false || use.from !== 'hq') return false;
    return tags >= use.needs && JSON.stringify(use.does(state, tags)) !== JSON.stringify(use.does(state, tagFloor(code)));
  });
}

/**
 * One use of `code`'s tag use with the Runner on `tags` tags, as `viewer` prices it: its effects (TagUse.does) each by
 * its owner (tagEffectWorth), less its best use with no tag (TagUse.without); 0 below the tags it needs. Read by the tag
 * clock's growth step (tagScaleWorth) and the punishers' part (punisherWorth). Kept per board, code, count and view, and
 * per `grip` when one is given: the hand its damage meets (damageWorth's grip), as a number, not a board.
 */
export function tagUseWorth(state: GameState, code: string, tags: number, viewer: SideCode, grip?: number): number {
  const use = CARDS[code]?.tagUse;
  if (use === undefined || tags < use.needs) return 0;
  return memo(state, `tagUseWorth:${code}:${tags}:${viewer}${grip === undefined ? '' : `:g${grip}`}`, () => {
    const worth = (e: TagUseEffect) => tagEffectWorth(state, code, e, viewer, grip);
    const without = use.without ? [use.without(state)].flat().map(worth) : [];
    return logValue('tag', 'tagUseWorth', state, worth(use.does(state, tags)) - Math.max(0, ...without), code, tags, viewer);
  });
}

/**
 * A tag use's effects (TagUseEffect), each by its owner, as `viewer` prices them (tagUseWorth). Damage by damageWorth,
 * except on a card whose own-turn damage the damage clock carries (corpTurnDamage: one owner, priced there). Priced 0 here,
 * as their owners carry them: a free rez (freeRez.ts), an install from HQ (a stated gap), a run's end (the run model).
 */
function tagEffectWorth(state: GameState, code: string, e: TagUseEffect, viewer: SideCode, grip = state.runner.grip.length): number {
  const own = CARDS[code]?.corpTurnDamage;
  const onClock = own !== undefined && own !== 0;
  let worth = 0;
  if (e.trashRig) worth += e.trashRig * trashedCardCost(state);
  if (!onClock && e.damage) worth += damageWorth(state, e.damage, false, grip);
  if (!onClock && e.coreDamage) worth += damageWorth(state, e.coreDamage, false, grip) + e.coreDamage * coreSlotWorth(state);
  // Credits on their owners' slides; the Corp's deck card now; points on the point clock
  if (e.corpCredits) worth -= creditsLessCost(state, 'corp', viewer, -e.corpCredits);
  if (e.runnerCredits) worth += creditsLessCost(state, 'runner', viewer, e.runnerCredits);
  if (e.corpCards) worth += e.corpCards * cardRate(state, 'corp', 'now');
  if (e.corpPoints) worth += pointGain(progress(state, 'corp'), e.corpPoints);
  if (e.runnerPoints) worth += pointGain(Math.max(0, progress(state, 'runner') - e.runnerPoints), e.runnerPoints);
  // IP Enforcement's agenda by an installed agenda's owner; counters placed at their best place
  if (e.corpAgenda) worth += agendaWorth(state, e.corpAgenda.counters, e.corpAgenda.cost, e.corpAgenda.points);
  if (e.advance) worth += countersPlacedWorth(state, e.advance, viewer);
  return worth;
}

/**
 * plan.tagUseWorth (Jeff 12-20, Behold!): what the Corp's tag punishers (`punishes`, tagPunisher's view) take from a
 * tagged Runner on the Corp's next turn, as `viewer` sees it, read by tagLoss in place of one trashed rig card each. Each
 * is priced by its own tag use at its floor (tagFloor: the tags it needs, at least one); what a use gains from more tags
 * is tagScaleWorth's alone (one owner for the growth, else it is counted twice). The Corp's view: the best
 * one in HQ, else the chance its next draw (the mandatory draw, rule 5.6.1) is one, by R&D's contents (corpDrawPool,
 * never the order, rule 10.2.2a), times that card's worth. The Runner's view: the chance HQ holds one (its one hidden
 * pool, as the flat read) times the pool's average punisher worth. `grip`: the hand a use's damage meets, when the board
 * priced is not the line's own (the tag clock's root read).
 */
export function punisherWorth(state: GameState, viewer: SideCode, punishes: (c: CardInstance) => boolean, grip?: number): number {
  const worthOf = (code: string) => Math.max(0, tagUseWorth(state, code, tagFloor(code), viewer, grip));
  const asCard = (code: string) => ({ instanceId: '', cardCode: code }) as CardInstance;
  if (viewer === 'corp') {
    const inHq = state.corp.hq.filter(punishes);
    if (inHq.length) return Math.max(...inHq.map(c => worthOf(c.cardCode)));
    const deck = corpDrawPool(state);
    return deck.length ? deck.filter(punishes).reduce((n, c) => n + worthOf(c.cardCode), 0) / deck.length : 0;
  }
  const pool = onePool(state, 'runner');
  const codes = [...new Set(pool.codes)].filter(code => punishes(asCard(code)));
  if (!codes.length) return 0;
  const share = centralShare(pool, code => punishes(asCard(code)));
  const held = 1 - (1 - share) ** state.corp.hq.length;
  const hits = pool.codes.filter(code => codes.includes(code));
  return (held * hits.reduce((n, code) => n + worthOf(code), 0)) / hits.length;
}
