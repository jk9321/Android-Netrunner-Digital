import { CardInstance, GameState, SideCode, cardDef, getCardScript, hasKeyword } from '../core';
import type { IceSubtype } from '../core/scripts/types';
import { breakerScript, iceSubtypes, isIcebreaker } from '../core/engine/ice';
import { advancementRequirement, counters, installedIce, rezCost } from '../core/engine/cardEffects';
import { findInstalledCorpCard, hiddenFromRunner, openInstalled } from '../core/engine/helpers';
import { cardSynergy } from './synergyTags';
import { RootPlace, corpKeepValue, runnerCardValue } from './cardValues';
import { countersWorth, firstCounterPriced } from './counterValues';
import { boardPlansWorth, hasBoardPlan } from './cardPlans';
import { breakerRelief, breakerTypeWorth, heldRelief, hqRunStake, iceTypeCounts, iceTypeOdds, iceWorth, paidOnIce } from './iceValues';
import { inIcedServer, payoutWait, payoutWorth, profileOf } from './cardProfiles';
import { resourceTrashHqCost } from '../core/engine/actions/basic';
import { withHostedInstalled } from '../core/engine/actions/install';
import { clickPrice, handByCard, heldWorth, ownHandValue, playedWorth, unseenInHand } from './handValues';
import { RATES, cardRate, corpDecksOut, runnerFlatlinesAtDiscard, stolenAgendaCost, corpPointScale, flatlineWorth, guardLoop, handFilter, logValue, memo, pointValue, progress, reachCard, setRunnerAgendaBelief, sideCards, sideCreditValue, creditsLessCost, valueLoops, turnsLeft, perTurn } from './valueModel';
import { pace, rootSlot, runSuccess, turnStartPlacerWorth } from './effectValues';
import { coreSlotWorth, flatlineOdds, lifeGrip, ownHandRead, tagsMoveClock } from './damageClock';
import { breachAccessesTaken } from './accessPrices';
import { corpRezzes, rezzableAside } from './iceCosts';
import { unseenIcePool } from './unseenIce';
import { remoteAgendaOdds } from './serverOdds';
import { plannedSubroutines, trashedCardCost } from './subroutineCosts';
import { P, plan, pricing, runnerFrame, withPricing } from './pricing';
import { centralShare, onePool, rootAgendaBelief, rootCardOdds } from './hiddenPool';
import { corpDrawPool, oracleSteal } from './oracle';
import { breachChance, fixedAgendas, runRate } from './accessRisk';
import { advanceClicks, allottedClicks, corpTurnIncome } from './nextTurnMoney';
import { CARDS, turnStartPlacesOf } from './cards';
import type { CardAI, TagUse } from './cards/types';
import { K } from './params';
import { punisherWorth, tagRunWorth, tagScaleWorth } from './tagUse';
import { evalCalls } from './workMeter';


/**
 * Board evaluation shared by both AIs, in "credit" units: a credit is worth
 * 1, a click about 1, a card in hand about 1.5 while the hand is small.
 * Scores compare positions one action apart, so only differences matter.
 *
 * The deck-aware AI's terms (tag threat, ice-type coverage) are in every
 * evaluation.
 */

/**
 * Value of a hand of `size` cards: the first few matter most, cards over
 * the limit next to nothing (they will be discarded; the first one over lets
 * the worst card go). A card up to the limit is worth what a credit is to a short side.
 */
export function handValue(size: number, limit: number, viewer: SideCode): number {
  const card = P(K.drawnCard);
  const core = P(K.handCore);
  let value = 0;
  for (let i = 0; i < size; i++) value += i < RATES.handCoreCards ? core : i < limit ? card : i === limit ? handFilter() : 0;
  return logValue('hand', 'handValue', undefined, value, size, limit, viewer);
}


const isEcon = (card: CardInstance) => (cardSynergy(cardDef(card)).gives?.econ ?? 0) >= 0.5;

/**
 * Extra worth of drawing a card (Jeff's rule): for each problem the hand
 * can't answer but the deck still can (no money, no ice for the Corp, no
 * breaker for an ice type the Runner faces), the chance the next card is an
 * answer, more while the opponent is close to winning or about to score.
 * Each side only looks at its own deck's contents, never its order. Owner of digging for an answer (registry V17).
 * The Corp's half is read by the Spin Doctor rez-timing rule (corp/rez.ts). The Runner's half is a debt
 * (plan.runnerDebts.dig, read in runnerAI.ts scoreMain's draw): it covers for the grip's draw value below the
 * hand size, which nothing else prices; its deletion lost people's draws.
 */
export function digValue(state: GameState, side: SideCode): number {
  const odds = (deck: CardInstance[], answers: (c: CardInstance) => boolean) => (deck.length > 0 ? deck.filter(answers).length / deck.length : 0);
  let value = 0;
  if (side === 'corp') {
    const corp = state.corp;
    const runnerAt = progress(state, 'runner');
    const pressure = runnerAt >= 5 ? 1 : runnerAt >= 3 ? P(K.digPressureMid) : 0;
    // Ice that can stop a Runner: rezzed, or one the Corp can rez on this board money aside (iceCosts.ts rezzableAside)
    const iced = (id: string) => !!corp.servers[id]?.ice.some(c => c.isRezzed || rezzableAside(state, c));
    // Ice too dear to rez soon (its cost past the credits and a turn's clicks) is no answer either
    const usableIce = (c: CardInstance) => cardDef(c).type_code === 'ice' && corpRezzes(state, cardDef(c).cost ?? 0, corpTurnIncome(state));
    const needIce = !corp.hq.some(usableIce) && (!iced('rd') || !iced('hq') || corp.hq.some(c => cardDef(c).type_code === 'agenda'));
    const needMoney = corp.credits < 5 && !corp.hq.some(isEcon);
    // plan.oracle.rd: the next card itself
    const deck = corpDrawPool(state);
    if (needIce) value += Math.min(P(K.digIceCap), P(K.digIceSlope) * odds(deck, c => cardDef(c).type_code === 'ice') * (1 + pressure));
    if (needMoney) value += Math.min(P(K.digMoneyCap), P(K.digMoneySlope) * odds(deck, isEcon) * (1 + pressure));
    return value;
  }
  const runner = state.runner;
  const remotes = Object.values(state.corp.servers).filter(s => s.isRemote);
  const scoring = remotes.some(s => s.root.some(c => !c.isRezzed && c.advancementCounters > 0));
  const corpAt = progress(state, 'corp');
  const pressure = (corpAt >= 5 ? 1 : corpAt >= 3 ? 0.5 : 0) + (scoring ? 0.5 : 0);
  // Ice types the Corp has shown that nothing installed or in the grip breaks, by the subtypes the ice has by itself (as iceToOpen)
  const covered = rigCoverage(state, [...runner.rig.programs, ...runner.grip], runner.grip);
  if (covered.anyBreakers === 0) {
    const faced = new Set(Object.values(state.corp.servers).flatMap(s => s.ice.filter(i => i.isRezzed).flatMap(i => iceSubtypes(i))));
    for (const type of ICE_TYPES) {
      if (!faced.has(type) || covered.covered.has(type) || (covered.shares.get(type) ?? 0) >= 1) continue;
      value += Math.min(1.2, 3 * odds(runner.stack, c => { const b = breakerTypesNow(state, c); return b === 'any' || !!b?.includes(type); }) * (1 + pressure));
    }
  }
  if (runner.credits < 4 && !runner.grip.some(isEcon)) value += Math.min(1.2, 3 * odds(runner.stack, isEcon) * (1 + pressure));
  return Math.min(2.5, value);
}


/**
 * A breaker that breaks by spending a hosted copy of itself (CardAI.hostsCopies: Matryoshka) covers ice only while it hosts
 * one or another copy is in `grip` to host (a click; the stress-deck smoke: with hosted copies only, it was never installed).
 */
const covers = (card: CardInstance, grip: CardInstance[]): boolean =>
  !CARDS[card.cardCode]?.hostsCopies || [...(card.hostedCards ?? []), ...grip].some(h => h.cardCode === card.cardCode && h.instanceId !== card.instanceId);

/**
 * Every ice subtype an icebreaker can break now ('any' for an AI breaker; null for no icebreaker): its script's `breaks`,
 * the script's second subtype while it holds (`alsoBreaks`: Penrose's barriers, only the turn it was installed), and the
 * subtype its entry's counter break fits (runFacts.breaker.breakByCounter: Lobisomem's "X credits, hosted power counter:
 * Break X barrier subroutines") while that break is usable: a counter hosted, or the card not yet installed (it places
 * its counter on install, so a grip or stack copy, and the rig the install pricing imagines with it, can use it).
 * A breaker that breaks on its host ice only (oneIceBreaker: Slap Vandal) covers the subtypes that one ice has now
 * (oneIceHost), none with no such ice; how much of a subtype that is, is oneIceShares'. A breaker that works only on ice
 * hosting another program (worksOnIceHosting: Umbrella) covers nothing with no such program at hand (helperAtHand).
 * The owner of "which types this breaker covers" for the rig, the hand and the stack; a run's break plans (breakPlans.ts) check
 * each ice on its own.
 */
export function breakerTypesNow(state: GameState, card: CardInstance): IceSubtype[] | 'any' | null {
  const script = breakerScript(card);
  if (!script) return null;
  if (oneIceBreaker(card)) {
    const host = oneIceHost(state, card);
    return host ? iceSubtypes(host, state) : [];
  }
  if (worksOnIceHosting(card) && !helperAtHand(state, card)) return [];
  if (script.breaks === 'any') return 'any';
  const types = new Set<IceSubtype>([script.breaks]);
  const also = script.alsoBreaks?.(state, card);
  if (also) types.add(also);
  const byCounter = CARDS[card.cardCode]?.runFacts?.breaker?.breakByCounter;
  const fit = byCounter?.fits?.subtype;
  if (byCounter && fit && (!isInPlay(state, card) || counters(card, byCounter.kind) > 0)) types.add(fit);
  return [...types];
}

/** Is this program installed now? One that has been in play keeps its old installedTurn in the heap, the grip and the stack, and comes back with a new load. */
const isInPlay = (state: GameState, card: CardInstance): boolean => card.installedTurn !== undefined && state.runner.rig.programs.some(p => p.instanceId === card.instanceId);

/** A breaker that works on its host ice only, once an encounter (Slap Vandal; the entry's breaksPerEncounter). */
export const oneIceBreaker = (card: CardInstance): boolean => CARDS[card.cardCode]?.runFacts?.breaker?.breaksPerEncounter !== undefined;

/** The keyword of the program an ice must host for this breaker to work on it (Umbrella: trojan); undefined for every other breaker. */
const worksOnIceHosting = (card: CardInstance): string | undefined => CARDS[card.cardCode]?.runFacts?.breaker?.worksOnIceHosting;
/** Has the Runner a program such a breaker can use at hand: on a piece of ice or in the grip? One in the stack alone is none yet. */
const helperAtHand = (state: GameState, card: CardInstance): boolean => {
  const keyword = worksOnIceHosting(card)!;
  return state.runner.rig.programs.some(p => p.hostedOnId && hasKeyword(p, keyword)) || state.runner.grip.some(c => hasKeyword(c, keyword));
};

/**
 * The ice of each subtype the Runner has to open in the turns left: the rezzed ice of it, and the ice still to be rezzed
 * (PACE.rezzes a turn, iceTypeOdds). Rezzed ice counts for the subtypes it has by itself (iceSubtypes with no state): one
 * that a hosted Chromatophores makes all three is still one ice to open, not one of each.
 */
export function iceToOpen(state: GameState): Record<string, number> {
  return memo(state, 'iceToOpen', () => {
    const odds = iceTypeOdds(state);
    const up = installedIce(state).filter(i => i.isRezzed).map(i => iceSubtypes(i));
    return Object.fromEntries(ICE_TYPES.map(t => [t, up.filter(ts => ts.includes(t)).length + pace().rezzes * turnsLeft(state) * odds[t]]));
  });
}

/**
 * The hosted counters without which an icebreaker opens (next to) nothing, by kind: a break that spends one (Revolver), or
 * the only way to raise its strength (Propeller, Hantu). Undefined for a breaker that also works on credits, and for one
 * whose first counter has its own price (Audrey v2: counterValues.ts firstCounter).
 */
export function runsOnCounters(card: CardInstance): 'virus' | 'power' | undefined {
  const facts = CARDS[card.cardCode]?.runFacts?.breaker;
  const script = breakerScript(card);
  if (!facts || !script || script.breaks === 'any' || firstCounterPriced(card.cardCode)) return undefined;
  if (facts.breakByCounter && !facts.breakByCounter.creditsPerSubroutine) return facts.breakByCounter.kind;
  if (facts.boostPerCounter && (script.boostCost === Infinity || script.boostCounter)) return facts.boostPerCounter.kind;
  return undefined;
}

/**
 * The ice of its own subtype such a breaker still opens on its counters (a copy not installed yet: the counters it is
 * installed with), each at what such ice needs on average: the rezzed ice and the Corp's ice the Runner hasn't seen
 * (unseenIcePool, the same on every deal of the same knowledge). An empty copy opens none, unless it can trash itself for
 * a last break: a charge needs a counter already there (rules 10.10.1).
 */
export const openingsLeft = (state: GameState, card: CardInstance): number => counterUse(state, card).openings;
/** openingsLeft, and the counters past those the ice to open (iceToOpen) needs: the cover pays for the others (addRigCard). */
function counterUse(state: GameState, card: CardInstance): { openings: number; spare: number } {
  const load = CARDS[card.cardCode]?.installLoads;
  const kind = runsOnCounters(card)!;
  const held = counters(card, kind) || (!isInPlay(state, card) && load?.counter === kind ? load.n : 0);
  return memo(state, `counterUse:${card.cardCode}:${held}`, () => {
    const script = breakerScript(card)!;
    const each = countersAnIce(state, card);
    // Revolver's "[trash] or hosted power counter": trashing itself is one use more
    const uses = held + (script.breakOrTrashSelf ? 1 : 0);
    return { openings: each > 0 ? uses / each : Infinity, spare: Math.min(held, Math.max(0, uses - each * iceToOpen(state)[script.breaks as IceSubtype])) };
  });
}
/** The counters such a breaker spends on an ice of its subtype, on average (openingsLeft); 0 with no such ice. */
function countersAnIce(state: GameState, card: CardInstance): number {
  return memo(state, `countersAnIce:${card.cardCode}`, () => {
    const facts = CARDS[card.cardCode]!.runFacts!.breaker!;
    const script = breakerScript(card)!;
    const base = cardDef(card).strength ?? 0;
    const need = (ice: CardInstance) => (facts.boostPerCounter ? Math.max(0, Math.ceil(((cardDef(ice).strength ?? 0) - base) / facts.boostPerCounter.strength)) : Math.ceil(plannedSubroutines(state, ice).length / script.breakMax));
    const met = (ice: CardInstance) => (iceSubtypes(ice).includes(script.breaks as IceSubtype) ? need(ice) : undefined);
    // The copies of one unseen ice need the same
    const unseen = new Map<string, number | undefined>();
    let sum = 0;
    let n = 0;
    const count = (x: number | undefined) => {
      if (x === undefined) return;
      sum += x;
      n++;
    };
    for (const ice of installedIce(state)) if (ice.isRezzed) count(met(ice));
    for (const ice of unseenIcePool(state)) {
      if (!unseen.has(ice.cardCode)) unseen.set(ice.cardCode, met({ ...ice, isRezzed: true }));
      count(unseen.get(ice.cardCode));
    }
    return n ? sum / n : 0;
  });
}

/**
 * The share of the ice of each subtype that a breaker working only on ice hosting another program (Umbrella) covers, by
 * the programs it can use:
 *  - the rezzed ice that hosts one and has the breaker's own subtype now, given ones too, counts for the subtypes that ice has
 *    by itself (as iceToOpen counts it);
 *  - each such program in the grip opens one ice more, each in the stack the chance it is drawn in the turns left
 *    (PACE.draws a turn);
 *  - the ice to open is the rezzed ice of the subtype and the ice still to be rezzed (PACE.rezzes a turn, iceTypeOdds).
 * A program that gives its host subtypes (Chromatophores) opens the other subtypes too: it is counted for those no other
 * breaker covers (`covered`), by how much of each there is to open, and for the breaker's own only with none of them left.
 * Nothing with none at hand (helperAtHand). So the pair is not paid twice: installing the program moves this share by the ice it goes on, and only where the
 * programs are short; what the opened ice then costs is iceWorth's.
 */
function hostedShares(state: GameState, card: CardInstance, covered: ReadonlySet<string>): Map<string, number> {
  const own = breakerScript(card)!.breaks;
  const { rig, grip, stack } = state.runner;
  const keyword = worksOnIceHosting(card)!;
  const helps = (c: CardInstance) => hasKeyword(c, keyword);
  const opensAll = (c: CardInstance) => helps(c) && !!getCardScript(c.cardCode)?.grantsIceSubtypes?.length;
  const turns = turnsLeft(state);
  const drawn = stack.length ? Math.min(1, (pace().draws * turns) / stack.length) : 0;
  const spare = (is: (c: CardInstance) => boolean) => grip.filter(is).length + drawn * stack.filter(is).length;
  const hosts = new Set(rig.programs.filter(p => p.hostedOnId && helps(p)).map(p => p.hostedOnId));
  const up = installedIce(state).filter(i => i.isRezzed).map(i => ({ types: iceSubtypes(i), now: iceSubtypes(i, state), hosts: hosts.has(i.instanceId) }));
  const works = up.filter(i => i.hosts && (own === 'any' || i.now.includes(own)));
  // The ice of each subtype still to open
  const toOpen = iceToOpen(state);
  const open = new Map(ICE_TYPES.map(t => [t, toOpen[t] - works.filter(i => i.types.includes(t)).length]));
  const others = ICE_TYPES.filter(t => t !== own && !covered.has(t));
  const total = others.reduce((n, t) => n + open.get(t)!, 0);
  const all = spare(helps);
  const wide = total > 0 ? Math.min(total, spare(opensAll)) : 0;
  const shares = new Map<string, number>();
  for (const t of ICE_TYPES) {
    const on = works.filter(i => i.types.includes(t)).length;
    const more = t === own ? all - wide : others.includes(t) && total > 0 ? (wide * open.get(t)!) / total : 0;
    if (on + more > 0) shares.set(t, Math.min(1, (on + more) / (on + open.get(t)!)));
  }
  return shares;
}
/** hostedShares, once per board and set of types already covered. */
const hostedSharesOnce = (state: GameState, card: CardInstance, covered: ReadonlySet<string>): ReadonlyMap<string, number> =>
  helperAtHand(state, card) ? memo(state, `hostedShares:${card.cardCode}:${ICE_TYPES.filter(t => covered.has(t))}`, () => hostedShares(state, card, covered)) : new Map();

/**
 * The rezzed ice a one-ice breaker works on: its host once installed. Else, of the rezzed ice that hosts none yet (it is
 * installed on a piece of ice), the first with a subtype of its own no other installed breaker covers for good (an AI or one-use
 * breaker does not), or the first with none such. None on facedown ice: which subtypes it will have there is not known.
 */
export function oneIceHost(state: GameState, card: CardInstance): CardInstance | undefined {
  const up = installedIce(state).filter(i => i.isRezzed);
  if (card.hostedOnId) return up.find(i => i.instanceId === card.hostedOnId);
  const programs = state.runner.rig.programs;
  const taken = new Set(programs.filter(p => p.hostedOnId && oneIceBreaker(p)).map(p => p.hostedOnId));
  const free = up.filter(i => !taken.has(i.instanceId));
  const lasting = programs.filter(p => !oneIceBreaker(p) && !isOneUse(p)).map(p => breakerTypesNow(state, p));
  const covered = new Set(lasting.flatMap(t => (t && t !== 'any' ? t : [])));
  return free.find(i => iceSubtypes(i).some(t => !covered.has(t))) ?? free[0];
}

/**
 * The share of the ice of each subtype the Runner should expect to meet (iceTypeCounts) that the one-ice breakers among
 * `cards` work on, by the subtypes that ice has by itself (as iceToOpen counts it); empty with none. More of the subtype can
 * come while the decklist holds any, so another breaker of it still adds the rest.
 */
export function oneIceShares(state: GameState, cards: CardInstance[]): Map<string, number> {
  const shares = new Map<string, number>();
  const tied = cards.filter(oneIceBreaker);
  if (!tied.length) return shares;
  const hosts = new Set(tied.map(c => oneIceHost(state, c)));
  const expected = iceTypeCounts(state);
  for (const t of ICE_TYPES) {
    const on = [...hosts].filter(i => i && iceSubtypes(i).includes(t)).length;
    // A subtype chosen as the host was rezzed (Lycian Multi-Munition) is not in the count of printed ones: at most all of it
    if (on > 0) shares.set(t, Math.min(1, on / expected[t]));
  }
  return shares;
}

/**
 * Icebreaker coverage: each ice subtype the rig can break is worth a lot (breakerTypesNow: every subtype a card breaks now).
 * `covered` the subtypes broken wherever they stand; `shares` the part of each subtype the one-ice breakers cover (oneIceShares)
 * or a breaker that needs another program on the ice does (hostedShares), or the breakers that run on counters do (runsOnCounters:
 * the ice their counters still open, copies added up, over the ice there is to open; `covered` once that is all of it), the largest,
 * never in `covered`, so the Runner keeps looking for a breaker of the subtype.
 */
export function rigCoverage(state: GameState, cards: CardInstance[], grip: CardInstance[] = []): { covered: Set<string>; anyBreakers: number; shares: Map<string, number> } {
  const covered = new Set<string>();
  let anyBreakers = 0;
  const shares = oneIceShares(state, cards);
  const limited = new Map<string, number>();
  for (const card of cards) {
    if (oneIceBreaker(card) || worksOnIceHosting(card)) continue;
    const types = breakerTypesNow(state, card);
    if (!types || !covers(card, grip)) continue;
    if (types === 'any') anyBreakers++;
    else if (runsOnCounters(card)) limited.set(types[0], (limited.get(types[0]) ?? 0) + openingsLeft(state, card));
    else for (const t of types) covered.add(t);
  }
  if (limited.size) {
    const toOpen = iceToOpen(state);
    for (const [t, n] of limited) {
      if (n >= toOpen[t]) covered.add(t);
      else if (n > 0) shares.set(t, Math.max(n / toOpen[t], shares.get(t) ?? 0));
    }
  }
  // One such breaker is enough: a second copy opens the same ice
  const hosted = cards.find(worksOnIceHosting);
  if (hosted) for (const [t, n] of hostedSharesOnce(state, hosted, covered)) shares.set(t, Math.max(n, shares.get(t) ?? 0));
  return { covered, anyBreakers, shares };
}

const ICE_TYPES = ['barrier', 'code gate', 'sentry'] as const;

/** A breaker trashed when its run ends (Mayfly): it saves one stop, not the three a lasting breaker is counted for. */
export const isOneUse = (card: CardInstance): boolean => !!CARDS[card.cardCode]?.oneUse;

/** The part of each ice type's worth that `programs` cover: all of it for a type broken wherever it stands, else an AI breaker's discount or a one-ice breaker's share, the larger. */
function coverShares(state: GameState, programs: CardInstance[]): (type: string) => number {
  // The installed rig's own is kept a board: coverageWorth and rezzedCover both read it
  if (programs === state.runner.rig.programs) return memo(state, 'coverShares', () => sharesOf(state, programs));
  return sharesOf(state, programs);
}
function sharesOf(state: GameState, programs: CardInstance[]): (type: string) => number {
  const { covered, anyBreakers, shares } = rigCoverage(state, programs, state.runner.grip);
  const aiShare = anyBreakers === 0 ? 0 : Math.max(...programs.filter(p => breakerScript(p)?.breaks === 'any' && !oneIceBreaker(p) && covers(p, state.runner.grip)).map(p => (isOneUse(p) ? P(K.aiBreakerShare) / P(K.oneUseDivisor) : P(K.aiBreakerShare))));
  return t => (covered.has(t) ? 1 : Math.max(aiShare, shares.get(t) ?? 0));
}

/** The rig's breaker coverage (runnerRigValue's first term): each ice type by the stops it saves, as far as the rig covers it (coverShares). */
export function coverageWorth(state: GameState, programs: CardInstance[]): number {
  const share = coverShares(state, programs);
  const odds = iceTypeOdds(state);
  return ICE_TYPES.reduce((n, t) => n + share(t) * breakerTypeWorth(state, t, odds), 0);
}

/**
 * The part of coverageWorth that is for ice rezzed already, which the ice's own price pays too (iceValues.ts paidOnIce): of each
 * type's cover the rezzed share of the ice of it to open (iceToOpen), the rest being for ice still to come; a one-ice breaker's
 * cover (Slap Vandal) is all for its rezzed host.
 */
export function rezzedCover(state: GameState, programs: CardInstance[]): number {
  const up = installedIce(state).filter(i => i.isRezzed).map(i => iceSubtypes(i));
  if (!up.length) return 0;
  const share = coverShares(state, programs);
  const hosts = oneIceShares(state, programs);
  const toOpen = iceToOpen(state);
  const odds = iceTypeOdds(state);
  return ICE_TYPES.reduce((n, t) => {
    const s = share(t);
    if (s === 0) return n;
    const rezzed = toOpen[t] > 0 ? (s * up.filter(ts => ts.includes(t)).length) / toOpen[t] : 0;
    return n + Math.max(rezzed, Math.min(s, hosts.get(t) ?? 0)) * breakerTypeWorth(state, t, odds);
  }, 0);
}

/**
 * The coverage the rig loses with `card` and the cards hosted on it, which are trashed with it (rules 1.13.13: a breaker on
 * Muse) (coverageWorth with and without them, `coverage` = with): 0 where they hold no breaker or another still covers its
 * ice types. What the ice's price gets back past it is breakerRelief's (iceValues.ts), which rigCardLost adds; the subroutines'
 * trashed-card price (subroutineCosts.ts trashedCardCost) reads the coverage alone, being inside that price.
 */
export function coverageLost(state: GameState, card: CardInstance, coverage = coverageWorth(state, state.runner.rig.programs)): number {
  const programs = state.runner.rig.programs;
  const gone = withHostedInstalled(state, [card]);
  return programs.some(x => gone.includes(x)) ? coverage - coverageWorth(state, programs.filter(x => !gone.includes(x))) : 0;
}

/** What the Runner's rig is worth on `viewer`'s board (addRigCard: the one term that differs). */
export function runnerRigValue(state: GameState, viewer: SideCode = 'runner'): number {
  const rig = state.runner.rig;
  const cards = [...rig.programs, ...rig.hardware, ...rig.resources];
  let value = coverageWorth(state, rig.programs);
  for (const card of cards) value = addRigCard(state, card, value, viewer);
  // Combos in play (Knickknack burning Principia, Baker on stealth credits)
  return value + boardPlansWorth(state, 'runner');
}

/**
 * What trashing the best of `cards` (installed Runner cards) costs the Runner: runnerRigValue's terms that move when the
 * card goes (the coverage without it and the installed cards hosted on it, their own terms, the board plans without them) and
 * what the ice's price gets back with a trojan, a breaker or a card acting on ice (iceValues.ts heldRelief, breakerRelief), the most of them; 0 with none. The other cards' own terms are read as staying (each is priced on the board, not on its neighbours). The Corp's
 * card plans read it for a rig card they trash (cardPlans.ts Retribution, Trust Operation), the owner the tag clock's
 * resource trash reads too (addRigCard, inside runnerRigValue).
 */
export function rigCardLost(state: GameState, cards: readonly CardInstance[]): number {
  if (cards.length === 0) return 0;
  return memo(state, `rigCardLost:${cards.map(c => c.instanceId).join(',')}`, () => {
    const rig = state.runner.rig;
    const coverage = coverageWorth(state, rig.programs);
    const plans = hasBoardPlan(state, 'runner') ? boardPlansWorth(state, 'runner') : undefined;
    const lost = (c: CardInstance) => {
      const gone = withHostedInstalled(state, [c]);
      const stays = (x: CardInstance) => !gone.includes(x);
      const without: GameState = { ...state, runner: { ...state.runner, rig: { ...rig, programs: rig.programs.filter(stays), hardware: rig.hardware.filter(stays), resources: rig.resources.filter(stays) } } };
      return coverageLost(state, c, coverage) + gone.reduce((n, x) => addRigCard(state, x, n) + heldRelief(state, x, counters(x, 'virus')) + breakerRelief(state, x), 0) + (plans === undefined ? 0 : plans - boardPlansWorth(without, 'runner'));
    };
    return Math.max(0, ...cards.map(lost));
  });
}


/**
 * One rig card's term in runnerRigValue, added to `value` (the running total) and returned: the loop's own body, so the
 * rig's sum keeps its order bit for bit. From 0 it is the card's own term, which the tag clock reads (tagLoss).
 * On the Corp's board (`viewer`) the counters of a breaker whose first counter has its own price (Audrey v2) are not a term:
 * its ice carries them, a stop while the breaker is empty (iceValues.ts iceWorthOf).
 */
function addRigCard(state: GameState, card: CardInstance, value: number, viewer: SideCode = 'runner'): number {
  // A breaker is worth its coverage above (no flat extra for having one). A card that pays out money
  // (a profile) is worth what it will still pay, its hosted credits inside the owner's payout
  const profiled = !!profileOf(card.cardCode);
  value += isIcebreaker(card) ? 0 : RATES.rigCardScale * runnerCardValue(card.cardCode, state, card, profiled ? counters(card, 'credit') : undefined);
  // Counters by what they do on this card, or the flat rates; of those a breaker runs on, the ones its cover doesn't pay for (counterUse)
  const counted = (type: 'virus' | 'power') => {
    if (viewer === 'corp' && firstCounterPriced(card.cardCode, type)) return 0;
    const worth = countersWorth(state, card, type);
    return worth && runsOnCounters(card) === type ? (worth * Math.min(counters(card, type), counterUse(state, card).spare)) / counters(card, type) : worth;
  };
  value += (profiled ? 0 : countersWorth(state, card, 'credit')) + counted('virus') + counted('power');
  // Bling, Madani (playsHosted): cards to play later, worth what they would be in the grip; Madani's install
  // takes no click, so its programs keep the click they will save. Matryoshka's copies of itself (hostsCopies): each a
  // later break, worth what it was in the grip (hosting is not a loss). Another host's (Read-Write Share's
  // facedown cards) are worth nothing here, nor Corp cards hosted on Detente (Detente's own value covers them)
  const entry = CARDS[card.cardCode];
  const hosted = (card.hostedCards ?? []).filter(h => (entry?.playsHosted && cardDef(h).side_code === 'runner') || (entry?.hostsCopies && h.cardCode === card.cardCode));
  const freeInstall = !!CARDS[card.cardCode]?.freeInstallHosted;
  value += hosted.reduce((n, h) => n + heldWorth(state, h, 'runner', freeInstall), 0);
  return value;
}

/**
 * Worth of an installed Corp root card (assets and upgrades). `left` (the Runner's trash-or-leave reader only, breachWorth.ts
 * serverWorth): what the card still pays the Corp if it is left alone, its payouts not discounted by the chance the
 * Runner trashes it (the hold count reads the default, the expected worth). Owner of a Corp card's
 * worth on the board (docs/ai-priced-quantities.md, valuation table).
 */
export function corpCardValue(card: CardInstance, state?: GameState, viewer: SideCode = 'corp', left = false): number {
  const flat = () => logValue('boardCard', 'corpCardValue flat (loop)', state, corpKeepValue(card.cardCode), card, viewer, left);
  return logValue('boardCard', 'corpCardValue', state, guardLoop(state, `corp card ${cardDef(card).title} ${card.instanceId}${left ? ' left' : ''}`, flat, () => corpCardWorth(card, state, viewer, left)), card, viewer, left);
}

/**
 * An installed card of the Corp a run costs it, at the Runner's worth of it: an ice (trashed by LEO, ZATO, an ice trasher)
 * at its iceWorth in the Runner's view, a stopper ice trashed to end the run at its later stops too (K.stopCardKept, the
 * Corp's stopCost), any other card at corpCardValue's `left` (the owner of an installed trash).
 */
export function runCardLoss(state: GameState, card: CardInstance): number {
  const isIce = Object.values(state.corp.servers).some(v => v.ice.some(c => c.instanceId === card.instanceId));
  if (!isIce) return corpCardValue(card, state, 'runner', true);
  return iceWorth(state, card, 'runner') + (CARDS[card.cardCode]?.stopper?.cost.kind === 'trashSelf' ? P(K.stopCardKept) : 0);
}

/**
 * What an agenda installed in a remote root gives up: the root's assets, each at its price on this board in the Corp's
 * view (corpCardValue: a spent card's remainder, a rezzed load asset's credits left, an unrezzed profiled one's payouts
 * less its rez), trashed by the install (rule 8.5.6a), so the order's key, the held agenda's hand price and the leaf price
 * an overwrite alike. Upgrades stay (8.5.6a trashes only an agenda or asset). Inside the deck's average card (pricing
 * `averaging`: a draw's worth, which a spent asset's own price reads through hiddenCardOdds) the listed keep, as a
 * conditional operation's plan is left out there (handValues.ts playedWorth): the board price would loop.
 */
export const rootAssetKeep = (root: readonly CardInstance[], state: GameState): number =>
  root.reduce((n, c) => n + (cardDef(c).type_code === 'asset' ? Math.max(0, averagedCardValue(c, state, 'corp')) : 0), 0);

/**
 * A Corp root card's worth as `viewer` judges it (corpCardValue), but inside a draw's average (pricing `averaging`) its
 * listed keep (corpKeepValue): a card whose own worth reads a draw prices the cards drawn into its server, and their
 * prices read this card again (an agenda's steal odds price the Runner's breach trashing it), so the board price would
 * loop there. A valuation rule, not a loop guard: it holds inside every draw's average, where a loop would fire or not.
 * Read by rootAssetKeep and accessPrices.ts trashNetNoPurse.
 */
export function averagedCardValue(card: CardInstance, state: GameState, viewer: SideCode, left = false): number {
  return pricing().averaging ? corpKeepValue(card.cardCode) : corpCardValue(card, state, viewer, left);
}

function corpCardWorth(card: CardInstance, state: GameState | undefined, viewer: SideCode, left = false): number {
  const spent = state && card.isRezzed ? CARDS[card.cardCode]?.spent : undefined;
  if (spent) return spent(state!, viewer, card); // a rezzed card whose rez effect is done (Spin Doctor), as `viewer` knows it
  const hosted = counters(card, 'credit');
  // An open card's damage on the Corp's next turn is the damage clock's (certainHit) on this board; as `left` (the
  // Runner's trash price) the card leaves with its clock, so the whole of it stays there: its keep and its damage counters
  const clockReads = !left && openInstalled(card);
  const power = state && card.isRezzed ? countersWorth(state, card, 'power', clockReads) : 0;
  const profile = state ? profileOf(card.cardCode) : undefined;
  const at = state ? rootPlace(state, card, viewer, left) : undefined;
  // A card that pays out over turns (a profile), rezzed: what the credits left on it will pay, at the risk where it sits
  // (V10, the owner of an effect over turns); any other card's hosted credits are the counter owner's, below
  if (state && profile) return card.isRezzed ? payoutWorth(profile, turnsLeft(state), hosted, payoutWait(state, profile, 'corp', inIcedServer(state, card), left), cardRate(state, 'corp', 'later')) : corpKeepValue(card.cardCode, state, false, at);
  if (card.isRezzed && hosted > 0) {
    return 1 + (state ? countersWorth(state, card, 'credit') : hosted * P(K.hostedCreditCounter)) + power;
  }
  const keep = corpKeepValue(card.cardCode, state, card.isRezzed, at, clockReads) + power;
  // A turn-start placer in the Corp's view: at least the counters it would place on its
  // root's card, less the rez still to pay. The Corp's only: it reads which card its root holds (an agenda or not), which
  // a facedown card hides from the Runner
  if (at && viewer === 'corp' && !left && turnStartPlacesOf(card.cardCode)) return Math.max(keep, turnStartPlacerWorth(state!, card) - (card.isRezzed ? 0 : rezCost(state!, card)));
  return keep;
}

/**
 * Where an installed root card sits, as its worth reads it (cardValues.ts corpKeepValue): ice in front of its server
 * (an asset's trash risk) and its server's slot (an upgrade's value: central or remote, its server's runs). The server
 * is public (rule 4.6.2: the location of each card in the play area is open information; a server's ice count is open
 * too). Ice in front is read in the Runner's frames only (pricing.ts runnerFrame: its leaf, Chain Reaction and `left`,
 * the Runner's trash-or-leave), so the frozen Runner's run, trash and asset price agree; the Corp's frames read it as
 * bare. The slot is the Corp's view only: the Runner's reads of an upgrade stay place-blind. It reads no facedown card's
 * identity. `left` goes with the place, so an unrezzed profiled card and a formula card are priced as a rezzed profiled one.
 */
function rootPlace(state: GameState, card: CardInstance, viewer: SideCode, left: boolean): RootPlace | undefined {
  const corpView = viewer === 'corp' && !left;
  const runner = runnerFrame();
  if (!corpView && !runner) return undefined;
  const at = findInstalledCorpCard(state, card.instanceId);
  if (!at || at.location !== 'root') return undefined;
  return { iced: runner && at.server.ice.length > 0, slot: corpView ? rootSlot(state, card) : undefined, left };
}

/**
 * What `viewer` can expect of a facedown installed Corp card, worked out from the cards it can't place: its hidden-card
 * pool (hiddenPool.ts; the Runner's: the decklist less everything public and what the engine's marks hold
 * certain; the Corp's: its R&D). It never looks at the card itself (the chance it is an agenda: hiddenPool.ts
 * rootAgendaChance). `agendaCost` the typical advancement the pool's agendas need, `agendaPoints` their mean points, and
 * `other` the average worth of the assets and upgrades it could be instead.
 */
export function hiddenCardOdds(state: GameState, viewer: SideCode = 'runner'): { agendaCost: number; agendaPoints: number; other: number } {
  // Memoised per position, viewer and pricing context (+18% time per decision unmemoised)
  return memo(state, `hiddenCardOdds:${viewer}`, () => rootCardOdds(onePool(state, viewer), code => corpKeepValue(code, state)));
}

// valueModel.ts boardNeed (the Runner's estimate of the Corp's need) reads where the Corp's agendas
// are (hiddenPool.ts rootAgendaBelief) for a facedown root card through this port
setRunnerAgendaBelief((state, _server, card) => rootAgendaBelief(state, onePool(state, 'runner'), card));

/*
 * What a Corp click spent advancing could have built instead: the entry agendaClick (owner of a Corp click spent
 * advancing, registry V16; scripts/human-agreement.ts sweeps it through a table, pricing.ts withParams).
 */

/**
 * An installed agenda (Jeff's rule): its points on
 * the clock, if it survives the Runner's turns until it can be scored, less
 * the clicks and credits still needed to advance it. Safe only once it can
 * be scored on the Corp's own turn (a free action, rule 7.1); otherwise each
 * Runner turn it waits is a run on its server that may get through (run
 * openness: the ice there against the rig). Owner of an installed agenda (registry, valuation table).
 */
export function agendaWorth(
  state: GameState,
  counters: number,
  cost: number,
  points: number,
  serverId?: string,
  success?: number,
  inHand = false,
  /** The Corp's clicks and credits left for this agenda this turn, once others on the board have theirs (agendaBudgets). */
  budget: { clicks: number; credits: number } = state.corp,
  /** The Runner's chance a turn to steal it, when known otherwise (an agenda to go into a new, bare remote: 1). */
  stealChance?: number
): number {
  const at = progress(state, 'corp');
  const scale = corpPointScale();
  const gain = pointValue(at + points, scale) - pointValue(at, scale);
  const need = Math.max(0, cost - counters);
  // Jeff's open-remote rule: an agenda going into a new remote with no ice (no server yet,
  // success 1: handValues' hand price) sits in an open remote the Runner can see, as good as stolen; the same rule for a
  // remote that exists is in stealOdds
  const openNew = !serverId && success === 1 ? 1 : undefined;
  const steal = stealChance ?? openNew ?? (
    success === undefined && serverId
      ? oracleSteal(state, serverId) ?? breachChance(state, serverId) // plan.oracle.safestRemote: told the Runner's next turn
      : runRate(serverId) * (success ?? (serverId ? runSuccess(state, serverId) : pace().success)));
  // Agenda tempo (Jeff's rule): the Runner turns until the Corp has the clicks to finish it (installing from hand is one more),
  // each a run that may get in and a turn closer to the end of the game (about 1 in turnsLeft)
  // Each advancement costs a credit (rule 5.2.6 basic actions: [click], 1[credit]: advance), so a Corp short of
  // credits needs a click to gain each missing one first ([click]: gain 1[credit]); at 0 credits an agenda can't be finished "this turn" on clicks alone
  const tempo = advanceTempo(state, need, inHand, budget);
  const standing = (1 - steal) ** tempo.turns;
  // The advances are the Corp's to make or not: an agenda it would not finish is worth no less than leaving it unadvanced (0)
  return logValue('agenda', 'agendaWorth', state, Math.max(0, gain * standing * tempo.waited - tempo.price), counters, cost, points, serverId, success, inHand, budget, stealChance);
}

/**
 * Finishing `need` more advances from this board (agendaWorth's tempo; the ice counter owner, iceValues.ts counteredCost):
 * `turns` the Runner turns before the Corp has the clicks and credits (agendaRunnerTurns), `waited` the share of the game
 * still going after them (about 1 turn in turnsLeft ends it), and `price` the advances themselves, a click and a credit each
 * (rule 5.2.6). The clicks still needed are clicks a later turn can't spend building; priced at the flat click rate,
 * building now and scoring next turn would always beat scoring now and building next (agendaClick).
 */
export function advanceTempo(state: GameState, need: number, inHand = false, budget: { clicks: number; credits: number } = state.corp): { turns: number; waited: number; price: number } {
  const turns = agendaRunnerTurns(state, need, inHand, budget);
  return { turns, waited: (1 - 1 / turnsLeft(state)) ** turns, price: need * (P(K.agendaClick) + 1) };
}

/**
 * The Runner turns an agenda waits before the Corp has the clicks (and the credits, a click each short)
 * to finish it: on the Runner's turn it is exposed now, then each Corp turn has its allotted clicks.
 */
function agendaRunnerTurns(state: GameState, need: number, inHand: boolean, budget: { clicks: number; credits: number }): number {
  return runnerTurnsUntil(state, advanceClicks(need, budget.credits) + (inHand ? 1 : 0), budget.clicks);
}

/**
 * The Runner turns that pass before the Corp has spent `clicks` more clicks, from `budget` clicks left this turn (its
 * allotted clicks a later turn, rule 5.6.1a; allottedClicks, the one-turn bonus left out): on the Corp's turn none if
 * this turn's clicks cover them; on the Runner's turn the one under way first. One statement for an agenda's wait
 * (agendaRunnerTurns) and an HQ agenda's wait to be installed (heldShare).
 */
function runnerTurnsUntil(state: GameState, clicks: number, budget: number): number {
  const perTurn = memo(state, 'allottedClicks:corp', () => Math.max(1, allottedClicks(state, 'corp')));
  // A Corp turn about to begin with no clicks yet (the engine gains them before its corp_turn_start window, so only a
  // board handed on before that, corp/rez.ts next): its allotted clicks are still to come
  const left = state.turnStep?.kind === 'corp_turn_start' && state.corp.clicks === 0 ? budget + perTurn : budget;
  return state.activePlayer === 'corp' ? Math.ceil(Math.max(0, clicks - left) / perTurn) : 1 + Math.ceil(Math.max(0, clicks - perTurn) / perTurn);
}

/**
 * An agenda in Archives (Jeff's rule): a breach of Archives turns its
 * facedown cards faceup and the Runner accesses them all (rules 7.3.2,
 * 7.4), so a discarded agenda is a likely steal: its points to the Runner,
 * by the odds of a successful Archives run (as often as the Runner breaches
 * an Archives that holds facedown cards, scripts/pace.ts) on one of the turns left.
 * Found (Jeff's rule: a person checks Archives): the Runner's points, read off the leaf's board. In the Runner's frames
 * (pricing.ts runnerFrame) the measured breach rate below, as the frozen Runner reads it.
 */
export function archivedAgendaLoss(state: GameState, points: number): number {
  // Found, the Runner's points on the clock (the Corp's own are gone with the card); no chance read
  if (!runnerFrame()) return stolenAgendaCost(state, points, 'runner');
  const at = progress(state, 'runner');
  const gain = pointValue(at + points) - pointValue(at);
  // The breach rate measured on turns that start with facedown cards in Archives (effectValues.ts facedownBreach, by the pile),
  // not the Runner's scorer: the Runner's scorer reads a facedown card at a share for a Corp that may choose
  // (hiddenPool.ts archivesChosenShare), not at what this Corp knows is there
  const perTurn = breachChance(state, 'archives');
  return gain * (1 - (1 - perTurn) ** turnsLeft(state));
}

/** Agendas in Archives as `viewer` can see them: the Corp knows its facedown cards, the Runner only the faceup ones. */
function archivedAgendasValue(state: GameState, viewer: SideCode): number {
  const archives = viewer === 'corp' ? [...state.corp.archives.faceUp, ...state.corp.archives.faceDown] : state.corp.archives.faceUp;
  return -archives.filter(c => cardDef(c).type_code === 'agenda').reduce((n, c) => n + archivedAgendaLoss(state, cardDef(c).agenda_points ?? 1), 0);
}

/**
 * One run on HQ on the Runner's next turn: the chance it gets in (runSuccess) and the HQ cards its breach accesses (1 +
 * the rig's breachAccesses entries, each a random card, rules 7.3.4a, 7.3.5a-b), at most all of HQ. Read by
 * hqAgendasExposure.
 */
export function hqRunBreach(state: GameState): { success: number; accesses: number } {
  return { success: runSuccess(state, 'hq'), accesses: Math.min(1 + breachAccessesTaken(state, 'hq', { nextTurn: true }), state.corp.hq.length) };
}

/**
 * Agendas held in HQ (Jeff's rule; Corp view only, the Runner can't see HQ; never in the Runner's frames, pricing.ts
 * runnerFrame): each access to HQ is a
 * random card of it (rules 7.3.4a, 7.3.5a), so the Runner's next turn takes HQ's breaches (accessRisk.ts breachChance:
 * PACE's runs there times the chance a run gets in) times one HQ access (centralAccess 'held': the Runner's points plus the
 * card's worth in the hand, heldWorth, which nothing else discounts for HQ; look-ahead draws at R&D's density) times the accesses a breach makes (1 + the rig's breachAccess entries, 7.3.5b; k random accesses take
 * k / |HQ| of HQ's agendas). Charged only for the agendas still in HQ on that turn (heldShare), and on the Runner's own
 * turn by the runs its clicks left can make. Owner of an agenda lost to an HQ access (registry).
 */
export function hqAgendasExposure(state: GameState, viewer: SideCode): number {
  if (viewer !== 'corp' || runnerFrame() || state.corp.hq.length === 0) return 0;
  const held = heldShare(state);
  if (held <= 0) return 0;
  const { success, accesses } = hqRunBreach(state);
  // On the Runner's turn the agendas wait out the rest of it, then the Corp's turn installs them: the runs PACE counts a
  // turn, at most one a click left (a run costs a click, rules 5.2.7e-f). Not the clicks' share of the turn: a branch that
  // costs the Runner clicks (a paid bypass) leaves it the runs of a turn while it keeps clicks for them
  const turnLeft = state.activePlayer === 'runner' ? Math.min(1, state.runner.clicks / pace().runs) : 1;
  // HQ's stake (iceValues hqRunStake: runRate times one access) times the run's success: breachChance('hq')'s parts in
  // this order (another order differs in the last bits and reorders the planner's ties)
  return logValue('agenda', 'hqAgendasExposure', state, hqRunStake(state, 'held') * success * accesses * held * turnLeft, viewer);
}

/**
 * Agendas installed in remotes (Corp view only, as the HQ exposure; never in the Runner's frames): the Runner's next turn
 * gets into a remote at accessRisk.ts breachChance (the remote's run rate times its ice's pass odds, an open remote 1) and
 * a breach takes every agenda in its root (breachPool's fixed part, rules 7.3.2, 7.4). Each is priced at the Runner's
 * points (stolenAgendaCost 'runner'): the Corp's own loss stays in agendaWorth's standing odds, and the Runner's gain is
 * what the floor took off it, so a steal next turn never costs more than one now. Charged only for the agendas still there
 * on that turn (one the Corp finishes this turn on the turn's shared budget is scored first: agendaRunnerTurns), on the
 * Runner's own turn by the runs its clicks left can make, and not on a board whose Corp turn has not begun (the
 * corp_turn_start step: that turn's installs and scores come first). The turns after are agendaWorth's (its standing
 * odds); this is the next turn's loss, which the floor on agendaWorth no longer carries. Owner of an agenda lost from a
 * remote (registry).
 */
export function remoteAgendasExposure(state: GameState, viewer: SideCode, budgets?: Map<string, { clicks: number; credits: number }>): number {
  if (viewer !== 'corp' || runnerFrame() || state.turnStep?.kind === 'corp_turn_start') return 0;
  const turnLeft = state.activePlayer === 'runner' ? Math.min(1, state.runner.clicks / pace().runs) : 1;
  if (turnLeft <= 0) return 0;
  let loss = 0;
  for (const server of Object.values(state.corp.servers)) {
    if (!server.isRemote) continue;
    const held = fixedAgendas(state, server.id).filter(c => agendaRunnerTurns(state, Math.max(0, advancementRequirement(state, c) - c.advancementCounters), false, budgets?.get(c.instanceId) ?? state.corp) >= 1);
    if (held.length === 0) continue;
    loss += breachChance(state, server.id) * held.reduce((n, c) => n + stolenAgendaCost(state, cardDef(c).agenda_points ?? 1, 'runner'), 0);
  }
  return logValue('agenda', 'remoteAgendasExposure', state, loss * turnLeft, viewer);
}

/**
 * The share of HQ's agendas still in HQ on the Runner's next turn, as the hand price assumes them installed (handValues
 * playedWorth, agendaRunnerTurns): one click each (rule 5.2.6), the Corp's clicks left taken by them in turn, so on the
 * Corp's turn max(0, a - clicks) of a known agendas; on the Runner's turn all. With no agenda the Corp knows of (HQ's
 * look-ahead draws only), the wait of one.
 */
function heldShare(state: GameState): number {
  const unseen = new Set(unseenInHand(state, 'corp').map(c => c.instanceId));
  const known = state.corp.hq.filter(c => !unseen.has(c.instanceId) && cardDef(c).type_code === 'agenda').length;
  const waits = (i: number) => runnerTurnsUntil(state, 1, state.corp.clicks - i) >= 1;
  if (known === 0) return waits(0) ? 1 : 0;
  let held = 0;
  for (let i = 0; i < known; i++) if (waits(i)) held++;
  return held / known;
}

/**
 * One turn's clicks and credits are shared by the agendas on the board: on the Corp's turn, the agendas it can finish are given the clicks and credits
 * they need, nearest to scored first, and the rest get what is left (else two agendas both look scored
 * this turn and every other play, Petty Cash first, looks like it throws a score away).
 */
function agendaBudgets(state: GameState, viewer: SideCode): Map<string, { clicks: number; credits: number }> | undefined {
  if (viewer !== 'corp' || state.activePlayer !== 'corp') return undefined;
  const agendas = Object.values(state.corp.servers)
    .flatMap(s => s.root)
    .filter(c => cardDef(c).type_code === 'agenda')
    .map(c => ({ id: c.instanceId, need: Math.max(0, advancementRequirement(state, c) - c.advancementCounters) }))
    .sort((a, b) => a.need - b.need);
  if (agendas.length < 2) return undefined;
  const budgets = new Map<string, { clicks: number; credits: number }>();
  let clicks = state.corp.clicks;
  let credits = state.corp.credits;
  for (const { id, need } of agendas) {
    budgets.set(id, { clicks, credits });
    // Clicks to finish it now: an advance each, and a click for each credit it is short
    const short = Math.max(0, need - credits);
    if (need + short <= clicks) {
      clicks -= need + short;
      credits = Math.max(0, credits - need);
    }
  }
  return budgets;
}

/**
 * The part of the Runner's access cards' entries (CardAI accessTurn: Docklands Pass, Manuel Lattes de Moura) that
 * hqAgendasExposure charges already: their extra HQ accesses on the Runner's next turn, by the agendas the Corp holds. That
 * turn is worth the larger of the two, the turns after it the entry's. 0 where the exposure is (the Runner's view and
 * frames, no agenda in HQ).
 */
export function hqAccessPaid(state: GameState, viewer: SideCode): number {
  const rig = state.runner.rig;
  const cards = [...rig.programs, ...rig.hardware, ...rig.resources].filter(c => CARDS[c.cardCode]?.accessTurn?.hq);
  if (!cards.length) return 0;
  const charged = hqAgendasExposure(state, viewer);
  if (charged <= 0) return 0;
  const stays = (c: CardInstance) => !cards.includes(c);
  const without: GameState = { ...state, runner: { ...state.runner, rig: { ...rig, programs: rig.programs.filter(stays), hardware: rig.hardware.filter(stays), resources: rig.resources.filter(stays) } } };
  const entries = cards.reduce((n, c) => n + perTurn(state, CARDS[c.cardCode].accessTurn!.hq!(state), 'runner', 0, 1), 0);
  return Math.min(entries, Math.max(0, charged - hqAgendasExposure(without, viewer)));
}

/** The Corp's installed cards, as `viewer` can judge them: the Runner values facedown cards by the odds, not by what they are. */
export function corpBoardValue(state: GameState, viewer: SideCode): number {
  let value = 0;
  const priced = new Map<string, number>();
  let odds: ReturnType<typeof hiddenCardOdds> | undefined;
  const budgets = agendaBudgets(state, viewer);
  for (const server of Object.values(state.corp.servers)) {
    for (const ice of server.ice) {
      const worth = iceWorth(state, ice, viewer);
      priced.set(ice.instanceId, worth);
      value += worth;
    }
    for (const card of server.root) {
      if (viewer === 'runner' && hiddenFromRunner(card)) {
        odds ??= hiddenCardOdds(state);
        // The price of checking this card (serverOdds.ts remoteAgendaOdds, the check view: by slot, none where the root allows
        // none, 3.6.1, 3.2.1, 3.3.1); what it is worth if an agenda or not reads the pool (hiddenCardOdds)
        const agenda = remoteAgendaOdds(state, server, card);
        value += agenda * agendaWorth(state, card.advancementCounters, odds.agendaCost, odds.agendaPoints, server.id) + (1 - agenda) * odds.other;
        continue;
      }
      const def = cardDef(card);
      if (def.type_code === 'agenda') value += agendaWorth(state, card.advancementCounters, advancementRequirement(state, card), def.agenda_points ?? 1, server.id, undefined, false, budgets?.get(card.instanceId));
      else value += corpCardValue(card, state, viewer);
    }
  }
  return value + paidOnIce(state, viewer, priced) + archivedAgendasValue(state, viewer) - hqAgendasExposure(state, viewer) + hqAccessPaid(state, viewer) - remoteAgendasExposure(state, viewer, budgets);
}

/**
 * The tag clock (Jeff's rule): what tags on the Runner
 * are worth, to the Corp and against the Runner. Each Corp turn a tagged
 * Runner can lose its best resource (the Corp's basic trash action: a click
 * and 2 credits, rule 4.4.1) or a card to a tag punisher (Retribution) the
 * Corp holds, as far as `viewer` knows. The Runner clears a tag for a click
 * and 2 credits when keeping it costs more, so tags are worth the cheaper. Owner of a tag, both views (registry).
 * Enters evaluate once (the Runner's strength); no other reader discounts a Runner card for a tag.
 */
export function tagsWorth(state: GameState, viewer: SideCode, count?: number, memoHome?: GameState): number {
  // Tags the Runner has now, or a count priced as if given (an ice subroutine, an operation)
  const actual = count === undefined;
  const tags = count ?? state.runner.tags;
  if (tags <= 0) return 0;
  // Inside the tag clock's own pricing of the rig, a tag is the flat rate (a resource's worth can depend on tags)
  if (pricing().pricingTagLoss) return logValue('tag', 'tagsWorth flat (tag clock)', state, tags * P(K.tagAgainstRunner), viewer, count);
  const flat = () => logValue('tag', 'tagsWorth flat (loop)', state, tags * P(K.tagAgainstRunner), viewer, count);
  return logValue('tag', 'tagsWorth', state, guardLoop(state, `tags ${viewer}`, flat, () => tagClock(state, viewer, tags, actual, memoHome)), viewer, count, memoHome);
}

/**
 * The damage clock (Jeff's rule): a small grip against the Corp's damage is a step toward a flatline. evaluate's board
 * clock, and tagDamage's read of the same clock on a board with more tags. The Corp, deciding, reads its own HQ
 * (ownHandRead); every other read is what the Runner can know. Registry V18.
 */
export function damageClock(state: GameState, viewer: SideCode): number {
  return flatlineWorth(state) * flatlineOdds(state, lifeGrip(state), true, { ownHand: ownHandRead(viewer) });
}

/**
 * What `tags` tags priced as if given (the count the tag clock prices as held) add to the damage clock: its read with
 * that many tags held less its read on the board as it is (a Runner already tagged gains no Orbital Superiority hit). Only where the Corp's live cards hold a tag use whose damage the damage clock carries
 * (damageClockUse: Orbital Superiority, End of the Line, Hypoxia); every other board is 0 without a read. The clock is
 * `viewer`'s, as damageClock's: the Corp's own hand counts only while the Corp decides (ownHandRead). Inside its own read (pricingTagDamage) a tag has no damage part: a
 * re-entry is counted as a value loop (valueModel valueLoops). Exported for tests/rd388OrbitalTagClock.test.ts.
 */
export function tagDamage(state: GameState, tags: number, viewer: SideCode): number {
  if (tags <= 0 || !tagDamagePossible(state)) return 0;
  if (pricing().pricingTagDamage) {
    valueLoops.set('tagDamage > tagDamage', (valueLoops.get('tagDamage > tagDamage') ?? 0) + 1);
    return 0;
  }
  // The tag clock prices `tags` as the tags held; the board clock already reads the ones the Runner has, so only a count
  // above those adds (tagTaken's difference of two counts is then the clock's own step)
  const held = Math.max(state.runner.tags, tags);
  if (held === state.runner.tags) return 0;
  // Memoized by board and count held (memo keys carry the pricing frame): a tag's price reads it on every tag subroutine.
  // The clock's own read with the tags held (ClockAt.tags): only the threats' damage reads them, the rest of the board's
  // reads (the pool, HQ, the money) are this board's, already worked out for its own clock
  const ownHand = ownHandRead(viewer);
  return memo(state, `tagDamage:${held}${ownHand ? ':own' : ''}`, () => withPricing({ pricingTagDamage: true }, () => {
    // No tag-use card's hit and no certain use moves with the tags held: the clock reads the same, a step of 0
    if (!tagsMoveClock(state, held, ownHand)) return 0;
    const grip = lifeGrip(state);
    return flatlineWorth(state) * (flatlineOdds(state, grip, true, { tags: held, ownHand }) - flatlineOdds(state, grip, true, { ownHand }));
  }));
}

/**
 * By the Corp's state object: its live cards (the decklist less what is scored or trashed faceup, as damageThreat) hold a
 * tag use on a card that states its own-turn damage (corpTurnDamage): a use that is all damage (Orbital Superiority) or
 * one with damage among other effects (Unleash's resolved subroutine, beside its free rez).
 */
const tagDamageDecks = new WeakMap<GameState['corp'], boolean>();
function tagDamagePossible(state: GameState): boolean {
  const known = tagDamageDecks.get(state.corp);
  if (known !== undefined) return known;
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const possible = sideCards(state, 'corp').some(c => {
    const entry = CARDS[c.cardCode];
    return !gone.has(c.instanceId) && entry?.tagUse !== undefined && entry.corpTurnDamage !== undefined && entry.corpTurnDamage !== 0;
  });
  tagDamageDecks.set(state.corp, possible);
  return possible;
}
/** One tag the Runner takes (`n` tags at once), and one it removes, as the Runner sees it: the owner's own difference (tagCost's). */
export const tagTaken = (state: GameState, home?: GameState, n = 1): number => tagsWorth(state, 'runner', state.runner.tags + n, home) - tagsWorth(state, 'runner', state.runner.tags, home);
export const tagRemoved = (state: GameState): number => tagsWorth(state, 'runner', state.runner.tags) - tagsWorth(state, 'runner', state.runner.tags - 1);
/** On the board: this instance in the rig; with no instance, or counterWorthOf's 'probe', any copy of the code. */
export const onBoard = (state: GameState, code: string, card?: CardInstance): boolean =>
  [state.runner.rig.programs, state.runner.rig.hardware, state.runner.rig.resources].some(cs => cs.some(c => (card && card.instanceId !== 'probe' ? c.instanceId === card.instanceId : c.cardCode === code)));
/** A card's own tag: the owner's difference for a card on the board; drawn, in the deck's average or in the hand, the flat rate (as Vic's drawn card). */
export const cardTag = (state: GameState, code: string, removed = false, card?: CardInstance): number =>
  pricing().averaging || !onBoard(state, code, card) ? P(K.tagAgainstRunner) : removed ? tagRemoved(state) : tagTaken(state);

/**
 * `memoHome`: the state `state` was copied from with only the Runner's clicks changed (tagCost's
 * one-click-fewer copy). The clock's per-turn loss is then kept on that original, keyed with the copy's clicks, so it
 * is worked out once per original board and not once per copy; the work still runs on the copy.
 */
function tagClock(state: GameState, viewer: SideCode, tags: number, actual: boolean, memoHome?: GameState): number {
  // plan.tagTrashNow: on the Corp's turn, with the Runner tagged and a click and 2 credits to trash, the Corp takes the
  // best resource now (the trash action is scored by it), so the clock after this turn runs on the next best
  const corp = state.corp;
  const trashNow = plan().tagTrashNow && state.activePlayer === 'corp' && !state.activeRun && state.runner.tags > 0 && corp.clicks >= 1 && corp.credits >= 2;
  const skip = trashNow ? 1 : 0;
  const keep = <T>(key: string, work: () => T): T =>
    memoHome ? memo(memoHome, `${key}:c${state.runner.clicks}`, work) : memo(state, key, work);
  const parts = keep(`tagLoss:${viewer}:${skip}`, () => tagLossParts(state, viewer, skip));
  // A punisher whose use grows with the tags held adds what `tags` buy over the fewest it needs (tagScaleWorth), on top
  // of the flat per-punisher price in the per-turn loss; and the tags add to the Runner's runs on its later turns
  // against ice whose damage grows with them (tagRunWorth). Both are a later turn's price, read on the decision's root
  // board (the anchor's, as iceServers and rootDeckAverage read) at this board's tag count: a stated approximation (the
  // root's grip, ice and HQ, not the line's), as the tag clock is read on every board a decision prices
  const home = pricing().anchor?.root;
  const later = (key: string, work: (at: GameState) => number) =>
    tags <= 1 ? 0 : home ? memo(home, `${key}:${viewer}:${tags}`, () => work(home)) : memoHome ? memo(memoHome, `${key}:${viewer}:${tags}:c${state.runner.clicks}`, () => work(state)) : memo(state, `${key}:${viewer}:${tags}`, () => work(state));
  const scale = later('tagScale', at => tagScaleWorth(at, viewer, tags));
  const runs = later('tagRun', at => tagRunWorth(at, viewer, tags));
  // Tags priced as if given also carry the damage they let the Corp deal on its turn (tagDamage), a loss the Runner keeps
  // with the tag and clears with it as the rest; tags the Runner has are on the board, where evaluate's board clock reads it
  const damage = actual ? 0 : tagDamage(state, tags, viewer);
  const clear = P(K.click) + 2;
  // A Runner that can't clear before the Corp's next turn (the Corp's turn
  // now, or its last click or 2 credits spent) sits through that turn first
  const runner = state.runner;
  const stuck = !(state.activePlayer === 'runner' && runner.clicks >= 1 && runner.credits >= 2);
  const corpTurn = plan().tagTrashNow && actual && state.activePlayer === 'corp' && !state.activeRun;
  const clearing = CARDS[state.runner.identity.cardCode]?.tagClear;
  // The punishers' part (plan.tagUseWorth's priced uses) is worked out only when it can change the answer: it is never
  // below 0, so when the loss without it already makes keeping cost more than clearing (an unstuck Runner, or the Corp's
  // trash turn), the answer is the clearing cost, the same number to the last bit (the sums keep their order; adding a
  // part at least 0 never makes a sum smaller). A stuck Runner off the Corp's trash turn, or an identity's own clearing
  // (tagClear), reads the loss whole
  if (parts.punisher !== undefined && (corpTurn || !stuck) && !clearing) {
    const floor = parts.rig + 0 + parts.identity + scale + runs + damage;
    const keepCost = corpTurn ? P(K.tagClockTaggedShare) * floor + P(K.tagClockTaggedExtra) * (tags - 1) : P(K.tagClockShare) * floor + P(K.tagClockExtra) * (tags - 1);
    if (keepCost >= tags * clear) return tags * clear;
  }
  const perTurn = tagLossPerTurn(state, viewer, skip, parts, () => keep(`tagPunisher:${viewer}`, () => punisherPart(state, viewer)));
  const loss = perTurn + scale + runs + damage;
  // Kept, a tag costs this turn's loss and maybe the next; the Runner clears the ones that cost more than clearing
  // plan.tagTrashNow (Jeff's rule): on the Corp's turn, this turn's loss is what its trash action takes, and the action is scored by
  // that (counted in the tag as well, keeping the tag would look as good as using it). Only the turns after count (the Runner may keep the tag through its turn). Tags priced as if
  // given (by ice during a run, by an operation) keep the full clock: the Corp trashes with them on a later turn.
  const worth = corpTurn
    ? Math.min(tags * clear, P(K.tagClockTaggedShare) * loss + P(K.tagClockTaggedExtra) * (tags - 1))
    : Math.min((stuck ? loss : 0) + tags * clear, P(K.tagClockShare) * loss + P(K.tagClockExtra) * (tags - 1));
  return clearing ? Math.min(worth, clearing(state, tags, loss)) : worth;
}

/**
 * What a tagged Runner stands to lose each Corp turn, as `viewer` sees it: the one sum of its parts (tagLossParts), read by
 * tagClock with its kept parts and punishers' read, and by tests/tagLossTime.test.ts whole.
 */
export function tagLossPerTurn(
  state: GameState,
  viewer: SideCode,
  skip = 0,
  parts: TagLossParts = tagLossParts(state, viewer, skip),
  punish: () => number = () => punisherPart(state, viewer),
): number {
  // The tag clock is pricing the rig: tags are the flat rate in there (a copy of the position, so it is not a value loop).
  // The trash's cost is read in here too, inside the frame: read outside it, its need (creditNeed -> the keep
  // -> the hold walk -> tagCost -> tagsWorth) re-entered the clock on new boards without end (NRDB deal
  // 1281; tests/tagClockInput.test.ts). Inside, tagsWorth is the flat rate and the walk ends
  return parts.rig + (parts.punisher === undefined ? parts.flat : punish()) + parts.identity;
}

/**
 * The per-turn loss in its parts, summed as rig + punishers + identity (tagLossPerTurn, tagClock): `rig`, the best
 * resource's trash net of its cost (at least 0); `identity`, a punishing identity's 1; the punishers' part either `flat`
 * (the flat read) or, with plan.tagUseWorth, left to punisherPart (`punisher` set), which tagClock reads only when it
 * can change the clock.
 */
type TagLossParts = { rig: number; identity: number; flat: number; punisher?: true };
function tagLossParts(state: GameState, viewer: SideCode, skip: number): TagLossParts {
  return withPricing({ pricingTagLoss: true }, () => tagLoss({ ...state }, viewer, skip));
}
/** plan.tagUseWorth's punishers' part of the per-turn loss (punisherWorth), inside the tag clock's frame as the rest. */
function punisherPart(state: GameState, viewer: SideCode): number {
  return withPricing({ pricingTagLoss: true }, () => {
    const copy = { ...state };
    return punisherWorth(copy, viewer, c => tagPunisher(c, viewer, copy));
  });
}

function tagLoss(state: GameState, viewer: SideCode, skip: number): TagLossParts {
  const corp = state.corp;
  const owned = state.runner.rig.resources;
  // The best resource the Corp would trash, net of what trashing costs it (the basic action "[click], 2[credit]: Trash 1
  // resource", rule 5.2.6g). No rig is priced when no resource could be the answer (exact: the
  // loss is the same number): the Runner has none; none is left past `skip` (the one tagTrashNow takes this turn); or
  // the Corp has under the 2 credits the action costs. The trash part is then 0, as max(trash, 0) below made it
  let trash = 0;
  if (owned.length > skip && corp.credits >= 2) {
    // A resource is priced by its own term in the rig (addRigCard, no new board) plus its share of the combo plans (only the
    // plans priced without it). Left out, as a stated approximation (registry V7): what its leaving does
    // to the other cards' terms (the deck average, credit sources, breaker coverage); 0.23% of clocks, measured
    const plans = hasBoardPlan(state, 'runner') ? boardPlansWorth(state, 'runner') : undefined;
    const share = (r: CardInstance) => (plans === undefined ? 0 : plans - boardPlansWorth({ ...state, runner: { ...state.runner, rig: { ...state.runner.rig, resources: owned.filter(c => c !== r) } } }, 'runner'));
    const resources = owned.map(r => addRigCard(state, r, 0) + heldRelief(state, r, 0) + share(r));
    // plan.hqTrashCost: a resource that also costs cards from HQ to trash is worth that much less to trash
    const extra = (r: CardInstance) => (plan().hqTrashCost ? hqTrashCardsLoss(state, r) : 0);
    const nets = resources.map((v, i) => v - extra(owned[i])).sort((a, b) => b - a);
    // plan.tagTrashNow: a Corp that can trash now takes the best one this turn; the turns after lose the next best.
    // The basic action's cost is its owners' price as `viewer` prices it (rule 5.2.6g): the click's owner
    // and the 2 credits on the credit's owner's slide, read on this board (a stated approximation: the board's own
    // change for the click and the credits is not read; registry). Inside an
    // open hold count the cost is the flat P(K.click) + 2, so the credit's need (the keep's own hold count) is not asked there
    const cost = pricing().countingHold ? P(K.click) + 2 : clickPrice(state, 'corp', viewer) + creditsLessCost(state, 'corp', viewer, 2);
    trash = Math.max(0, nets[skip] ?? 0) - cost;
  }
  // A tag punisher in HQ: known to the Corp, the decklist's odds to the Runner (tagPunisher, by view)
  const punishes = (c: CardInstance) => tagPunisher(c, viewer, state);
  const identity = punishes(corp.identity) ? 1 : 0;
  if (plan().tagUseWorth) return { rig: Math.max(trash, 0), identity, flat: 0, punisher: true };
  let held: number;
  if (viewer === 'corp') held = corp.hq.some(punishes) ? 1 : 0;
  else {
    // The Runner's one hidden-card pool (hiddenPool.ts),
    // facedown Archives included, so the share doesn't tell where an unseen punisher went
    const share = centralShare(onePool(state, 'runner'), code => punishes({ instanceId: '', cardCode: code } as CardInstance));
    held = 1 - (1 - share) ** corp.hq.length;
  }
  return { rig: Math.max(trash, 0), identity, flat: held * trashedCardCost(state) };
}

/**
 * A tag punisher for the tag clock, as `viewer` sees it. Which card is one, by view, the one place the two
 * views differ. A punisher is a card whose entry states a tag use the clock counts
 * (CardAI tagUse; never the ifTagged synergy flag). Today's set is in the entries (the flag's set:
 * tests/tagUse.test.ts pins it), so a new set's punisher is one by its entry. The Corp's view: one the Corp plays from HQ
 * on its own turn (`from` 'hq', an operation); an ice, an agenda, an asset or an identity is no card to play. The
 * Runner's view counts every entry the clock counts. In both views a use whose whole effect is damage the damage clock
 * already carries on the Corp's turn (its corpTurnDamage entry: Orbital Superiority, End of the Line, Hypoxia) is the
 * damage clock's (damageClock.ts ownTurnDamage), not a punisher: one owner prices that damage, in both views.
 * Exported for tests/tagUse.test.ts.
 */
export function tagPunisher(card: CardInstance, viewer: SideCode, state: GameState): boolean {
  const entry = CARDS[card.cardCode];
  const use = entry?.tagUse;
  if (use === undefined || use.clock === false) return false;
  if (damageClockUse(state, entry!.corpTurnDamage, use)) return false;
  return viewer === 'runner' || use.from === 'hq';
}

/** A tag use whose whole effect is damage, on a card whose corpTurnDamage entry puts that damage on the damage clock. */
function damageClockUse(state: GameState, corpTurnDamage: CardAI['corpTurnDamage'], use: TagUse): boolean {
  if (corpTurnDamage === undefined || corpTurnDamage === 0) return false;
  const effect = use.does(state, Math.max(1, use.needs, state.runner.tags));
  const keys = Object.entries(effect).filter(([, v]) => v !== undefined && v !== 0).map(([k]) => k);
  return keys.length > 0 && keys.every(k => k === 'damage' || k === 'coreDamage');
}

/** A side's clicks left and its hand, each on its own. */
export function handAndClicks(state: GameState, side: SideCode, viewer: SideCode): number {
  const player = side === 'corp' ? state.corp : state.runner;
  const own = side === viewer && handByCard(side) ? ownHandValue(state, side) : handCount(state, side, viewer);
  logValue('hand', 'handAndClicks', state, own, side, viewer);
  return clickPrice(state, side, viewer) * player.clicks + own;
}

/**
 * A side's hand priced by count, as `viewer` prices it where the hand is not priced card by card (handAndClicks' count
 * line; the line frame reads it on a board and on the same board without the seen arrivals).
 */
export function handCount(state: GameState, side: SideCode, viewer: SideCode): number {
  const player = side === 'corp' ? state.corp : state.runner;
  const hand = side === 'corp' ? state.corp.hq : state.runner.grip;
  // The money operation moneyReach puts on the Corp's credit slide is worth its credits there, not
  // a card in HQ as well (held, Hedge Fund was counted twice and playing it scored below a click for a credit)
  const reached = side === 'corp' && viewer === 'corp' && reachCard(state) ? 1 : 0;
  // A held tag punisher keeps its place here beside its threat on the tag clock (threatSteps): the count is the same for any
  // card kept, and an end-of-turn discard weighs the cards by it, their keep and the clocks
  return handValue(hand.length - reached, player.handSizeLimit, viewer);
}

/**
 * What each tag punisher in HQ adds to the Corp's own tag clock (tagsWorth) while the Runner is tagged, by instance: the
 * largest alone first, each next one on top of those before it (a second Retribution adds less than the first), so the steps
 * add up to what the clock pays for them all. The use it is priced by there is the one its own price is made of, so
 * ownHandValue gives the smaller of the two back. A damage operation is no such double: the damage clock pays the kill
 * alone, not the cards the Runner loses. Only in the Corp's own decisions: the Runner doesn't see HQ.
 */
export function threatSteps(state: GameState): ReadonlyMap<string, number> {
  const punishes = (c: CardInstance) => tagPunisher(c, 'corp', state);
  if (runnerFrame() || state.runner.tags <= 0 || !state.corp.hq.some(punishes)) return new Map();
  return memo(state, 'threatSteps', () => {
    const held = state.corp.hq.filter(punishes), rest = state.corp.hq.filter(c => !punishes(c));
    const clock = (cards: readonly CardInstance[]) => tagsWorth({ ...state, corp: { ...state.corp, hq: [...rest, ...cards] } }, 'corp');
    const none = clock([]);
    const order = held.map(card => ({ card, alone: clock([card]) })).sort((a, b) => b.alone - a.alone);
    const steps = new Map<string, number>();
    let was = none;
    order.forEach(({ card, alone }, i) => {
      const now = i === 0 ? alone : clock(order.slice(0, i + 1).map(o => o.card));
      steps.set(card.instanceId, Math.max(0, now - was));
      was = now;
    });
    return steps;
  });
}

/**
 * plan.hqTrashCost: what the Corp gives up in the cards from HQ that trashing this resource
 * also costs (Sebastião Souza Pessoa, Manuel Lattes de Moura): its least useful cards, not the
 * flat worth of a card in hand. Zero when nothing extra is due.
 */
export function hqTrashCardsLoss(state: GameState, resource: CardInstance): number {
  const k = resourceTrashHqCost(state, resource);
  if (k <= 0) return 0;
  const losses = state.corp.hq.map(c => Math.max(P(K.handFloor), keepValue(state, c) - P(K.click))).sort((a, b) => a - b);
  return logValue('hand', 'hqTrashCardsLoss', state, losses.length < k ? Infinity : losses.slice(0, k).reduce((n, v) => n + v, 0), resource);
}

/** The flat worth of the first cards in hand as life against damage, which the damage clock replaces. */
const lifeCards = (size: number): number => logValue('hand', 'lifeCards', undefined, Math.min(size, RATES.handCoreCards) * (P(K.handCore) - P(K.drawnCard)), size);

export function sideStrength(state: GameState, side: SideCode, viewer: SideCode = side): number {
  if (side === 'corp') {
    const corp = state.corp;
    return (
      sideCreditValue(state, 'corp', viewer) +
      handAndClicks(state, 'corp', viewer) +
      pointValue(progress(state, 'corp'), corpPointScale(viewer)) +
      corpBoardValue(state, viewer) +
      // No tag line: the Runner's side holds the clock, once
      // Dividends and Next Big Thing counters, AU Co. power counters
      corp.scoreArea.reduce((n, a) => n + countersWorth(state, a, 'agenda'), 0) +
      countersWorth(state, corp.identity, 'power')
    );
  }
  const runner = state.runner;
  return (
    sideCreditValue(state, 'runner', viewer) +
    handAndClicks(state, 'runner', viewer) +
    pointValue(progress(state, 'runner')) -
    tagsWorth(state, viewer) -
    coreSlotWorth(state) * runner.coreDamage -
    // The damage clock: a small grip against the Corp's damage is a step toward a flatline
    logValue('damage', 'board clock', state, damageClock(state, viewer) + lifeCards(runner.grip.length)) +
    runnerRigValue(state, viewer)
  );
}

// Evaluate's entries, counted in the work meter's file (workMeter.ts evalCalls); re-exported for the scripts that read it here
export { evalCalls };

/** How good the position is for `side` (mine minus theirs; a win is decisive). */
export function evaluate(state: GameState, side: SideCode): number {
  evalCalls.n++;
  if (state.winner) return logValue('gameEnd', 'evaluate', state, state.winner === side ? 1000 : -1000, side);
  // R&D below the Corp's floor: the Runner wins at the Corp's next draw (valueModel.ts corpDecksOut)
  if (corpDecksOut(state)) return logValue('gameEnd', 'evaluate deck-out', state, side === 'runner' ? 1000 : -1000, side);
  // Maximum hand size below 0: the Corp wins at the Runner's discard step (valueModel.ts runnerFlatlinesAtDiscard, 1.7.2b)
  if (runnerFlatlinesAtDiscard(state)) return logValue('gameEnd', 'evaluate hand size', state, side === 'corp' ? 1000 : -1000, side);
  const other: SideCode = side === 'corp' ? 'runner' : 'corp';
  return sideStrength(state, side, side) - sideStrength(state, other, side);
}

/**
 * How much a side would like to keep each card in hand (for discards and
 * for effects that trash, shuffle away or fetch cards).
 */
export function keepValue(state: GameState, card: CardInstance): number {
  // Jeff's rule: what the card adds once played, before its click (at least the hand floor); an agenda let go goes to Archives, where
  // the Runner likely steals it
  const loss = cardDef(card).type_code === 'agenda' ? archivedAgendaLoss(state, cardDef(card).agenda_points ?? 1) : 0;
  return logValue('hand', 'keepValue', state, Math.max(P(K.handFloor), playedWorth(state, card) + P(K.click)) + loss, card);
}

