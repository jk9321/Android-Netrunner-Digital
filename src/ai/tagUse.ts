/**
 * The tag clock's price of tags past the first (evaluate.ts tagClock reads it; tagLoss keeps the flat per-punisher
 * price): a Corp-turn punisher whose use grows with the tags or needs more than one (tagScaleWorth, each use's effects
 * by their owners, tagUseWorth), the tags' cost on later turns' runs into ice whose damage grows with them
 * (tagRunWorth), and the damage a resolved subroutine does at a tag count (resolvedSubDamage, Unleash's use).
 */
import { CardInstance, GameState, SideCode } from '../core';
import { agendaWorth } from './evaluate';
import { PACE, coreSlotWorth, damageWorth } from './effectValues';
import { countersPlacedWorth } from './placedCounters';
import { plannedSubroutines, subroutineDamage, subroutineFacts, trashedCardCost, unseenIcePool } from './runs';
import { cardRate, creditsLessCost, logValue, memo, pointGain, progress, sideCards } from './valueModel';
import { withPricing } from './pricing';
import { centralShare, onePool } from './hiddenPool';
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
 * What `tags` held add over one tag to a Corp-turn punisher's use on the Corp's next turn, as `viewer` sees it: the uses
 * played from HQ whose effect grows with the tags or that need more than one (scalingUses: Shipment from Vladisibirsk at
 * 2), each at tagUseWorth(tags) less tagUseWorth(1). The Corp's view: the best such card in HQ. The Runner's: the chance
 * HQ holds one (its one hidden-card pool, as tagLoss's punisher) times the pool's mean step. Inside the tag clock's frame
 * (a use's price reads the rig and the credits). A use met in a run is the run model's, not this term's.
 */
export function tagScaleWorth(state: GameState, viewer: SideCode, tags: number): number {
  const codes = scalingUses(state, tags);
  if (codes.length === 0) return 0;
  return withPricing({ pricingTagLoss: true }, () => {
    const step = (code: string) => Math.max(0, tagUseWorth(state, code, tags, viewer) - tagUseWorth(state, code, 1, viewer));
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
 * What `tags` held add over one tag to the Runner's runs on its later turns, against ice whose subroutine damage grows with
 * the tags (a tag use met in a run: Vicsek's X, which its use caps at the grip + 1): for each such code, the chance a
 * run meets it x PACE's runs a turn x the damage its use does at `tags` less at one tag, by damageWorth at the grip (a
 * lethal step is the game). The chance a run meets it: the installed ice that is, or may be, that code over the installed
 * ice (the Corp's view its own ice; the Runner's a rezzed copy, and an unrezzed ice by the unseen ice pool's share,
 * unseenIcePool; a stated approximation: one ice of the server met a run). The run being made is the run model's
 * (tankDamage reads the tags held); this is the holding cost of the tags on later turns. Inside the tag clock's frame.
 */
export function tagRunWorth(state: GameState, viewer: SideCode, tags: number): number {
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const hitAt = (code: string, n: number): number => {
    const use = CARDS[code]!.tagUse!;
    return n < use.needs ? 0 : (use.does(state, n).damage ?? 0);
  };
  const codes = [...new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId)).map(c => c.cardCode))].filter(code => {
    const use = CARDS[code]?.tagUse;
    return use !== undefined && use.clock !== false && use.from === 'run' && hitAt(code, tags) !== hitAt(code, 1);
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
      const step = damageWorth(state, hitAt(code, tags)) - damageWorth(state, hitAt(code, 1));
      worth += meet * PACE.runs * Math.max(0, step);
    }
    return worth;
  });
}

/** The live Corp cards' codes (decklist less what is gone, as tagDamagePossible) with a clock-counted use from HQ that grows with `tags` or needs more than one. */
function scalingUses(state: GameState, tags: number): string[] {
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const codes = new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId)).map(c => c.cardCode));
  return [...codes].filter(code => {
    const use = CARDS[code]?.tagUse;
    if (use === undefined || use.clock === false || use.from !== 'hq') return false;
    return use.needs > 1 || JSON.stringify(use.does(state, tags)) !== JSON.stringify(use.does(state, 1));
  });
}

/**
 * One use of `code`'s tag use with the Runner on `tags` tags, as `viewer` prices it: its effects (TagUse.does) each by
 * its owner (tagEffectWorth), less its best use with no tag (TagUse.without); 0 below the tags it needs. Read by the tag
 * clock's scaling step (tagScaleWorth). Kept per board, code, count and view.
 */
export function tagUseWorth(state: GameState, code: string, tags: number, viewer: SideCode): number {
  const use = CARDS[code]?.tagUse;
  if (use === undefined || tags < use.needs) return 0;
  return memo(state, `tagUseWorth:${code}:${tags}:${viewer}`, () => {
    const worth = (e: TagUseEffect) => tagEffectWorth(state, code, e, viewer);
    const without = use.without ? [use.without(state)].flat().map(worth) : [];
    return logValue('tag', 'tagUseWorth', state, worth(use.does(state, tags)) - Math.max(0, ...without), code, tags, viewer);
  });
}

/**
 * A tag use's effects (TagUseEffect), each by its owner, as `viewer` prices them (tagUseWorth). Damage by damageWorth,
 * except on a card whose own-turn damage the damage clock carries (corpTurnDamage: one owner, priced there). Priced 0 here,
 * as their owners carry them: a free rez (freeRez.ts), an install from HQ (a stated gap), a run's end (the run model).
 */
function tagEffectWorth(state: GameState, code: string, e: TagUseEffect, viewer: SideCode): number {
  const own = CARDS[code]?.corpTurnDamage;
  const onClock = own !== undefined && own !== 0;
  let worth = 0;
  if (e.trashRig) worth += e.trashRig * trashedCardCost(state);
  if (!onClock && e.damage) worth += damageWorth(state, e.damage);
  if (!onClock && e.coreDamage) worth += damageWorth(state, e.coreDamage) + e.coreDamage * coreSlotWorth(state);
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
