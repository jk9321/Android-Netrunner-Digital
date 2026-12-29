import { CardInstance, GameState, cardDef, getCardDefinition } from '../core';
import { breakBlocker, grantedBefore, iceScript, iceStrength, iceSubroutines, iceSubtypes, isBioroid, onlyIcebreakersBlocker } from '../core/engine/ice';
import { activeIceScript, iceHushed } from '../core/engine/lostAbilities';
import { BIOROID_PAID_LOCKED, encounterFlag, EncounterFlag } from '../core/engine/flags';
import { availableCredits, counters, currentMark, threatLevel, turnFlag } from '../core/engine/cardEffects';
import { linkValue } from '../core/scripts/effects';
import { findInstalledCorpCard, sureInHand } from '../core/engine/helpers';
import { coverageLost, coverageWorth, tagTaken } from './evaluate';
import { coreStep, damageWorth, drawBackClicks, flatlineOdds, lifeGrip, payableHit } from './damageClock';
import { clickPrice } from './handValues';
import { cardRate, clickRate, corpDrawRoom, creditNeed, creditSlide, creditsLessCost, flatlineWorth, memo } from './valueModel';
import { P, pricing } from './pricing';
import { actingSide } from './synergy';
import { CARDS, runnerTurnStartCountersOf } from './cards';
import type { Subroutine } from '../core/scripts/types';
import type { BoardWhen, HoldFacts, IceFits, TollFacts, UseCost } from './cards/types';
import { traceMatch } from './walk/traversal';
import { DRAWS_2, corpDraws, hqEndsRun } from './walk/hq';
import { K } from './params';

/**
 * What an ice's subroutines, tolls and encounters cost the Runner: the subroutines it plans against
 * (plannedSubroutines, asRezzed), each subroutine's facts and price row (subroutineFacts, SUB_ROWS), the toll prices
 * (creditCost, tagCost, spendCost, trashedCardCost, paysOrPrice), the tank-or-pay choice (tankDamage, payOrTank) and
 * the ice entry facts behind the Hush gate (iceFacts, approachFacts, clickBreaks). It reads no value from
 * runs.ts: the run owner reads this file, never the other way.
 */

export const BLOCK = Infinity;
/**
 * The subroutines the Runner plans a run against: the ones the ice has now, plus any it would gain when the
 * encounter begins by the state now (CardAI gainsOnEncounter: Starlit Knight's X "End the run." at threat 4,
 * rules 9.8.3e after its other subroutines). The engine adds those only once the encounter starts, so without
 * this the Runner chose the run and its price against the printed subroutines alone.
 */
export function plannedSubroutines(state: GameState, ice: CardInstance): Subroutine[] {
  const subs = atCounters(state, ice, iceSubroutines(state, ice));
  if (!ice.isRezzed) return subs;
  const gains = CARDS[ice.cardCode]?.gainsOnEncounter?.(state, ice) ?? [];
  const all = gains.length ? [...subs, ...gains] : subs;
  // Tsakhia's swap on the encounter under way (the engine's encounter switch, rules 9.8.9): each resolves as
  // "Do 1 net damage"; an encounter ahead reads it through the walk (WalkBoard.swapFirst)
  const enc = state.activeRun?.encounter;
  const met = enc?.iceId === ice.instanceId && encounterFlag(enc, EncounterFlag.subroutinesAsNetDamage) > 0 ? all.map(() => SWAPPED_SUB) : all;
  return runFactsOf(ice.cardCode)?.damageByGripType ? typedDamage(met, gripTypeMost(state)) : met;
}
/**
 * The printed subroutines as the ice's hosted advancement counters make them (CardAI subroutinesAtCounters: Colossus at 3),
 * on the printed range only (grantedBefore: subroutines granted or gained before the printed ones keep their own text).
 */
function atCounters(state: GameState, ice: CardInstance, subs: Subroutine[]): Subroutine[] {
  const at = CARDS[ice.cardCode]?.subroutinesAtCounters;
  if (!at || ice.advancementCounters < at.atLeast) return subs;
  const first = grantedBefore(state, ice);
  return subs.map((sub, i) => (i >= first && i - first < at.labels.length ? { ...sub, label: at.labels[i - first] } : sub));
}
/**
 * This ice as it will be once rezzed: the one place an unrezzed ice is read as rezzed (the Corp's rez and its ice worth,
 * the walk's rez sets, the Runner's known unrezzed ice). A rezzed ice is itself; `counters` reads it at that many hosted
 * advancement counters instead of its own (an advance asked about ahead). An unrezzed ice gains the counters it places on
 * itself as it is rezzed (IceScript.countersOnRez, by the state now: Logjam's advancement counters, Envelopment's and Echo's
 * power counters, each its "End the run."), none while it has lost its abilities (Hush).
 */
export function asRezzed(state: GameState, ice: CardInstance, counters?: number): CardInstance {
  if (ice.isRezzed && counters === undefined) return ice;
  const onRez = ice.isRezzed ? undefined : activeIceScript(state, ice)?.countersOnRez?.(state, ice);
  const up = { ...ice, isRezzed: true, advancementCounters: (counters ?? ice.advancementCounters) + (onRez?.kind === 'advancement' ? onRez.count : 0) };
  return onRez?.kind === 'power' ? { ...up, tokens: { ...ice.tokens, power: (ice.tokens.power ?? 0) + onRez.count } } : up;
}
const NET_DAMAGE = /^Do (\d+) net damage\.$/;
/**
 * RunFacts.damageByGripType (Saisentan): each "Do N net damage" does up to N more, one for each card of the chosen type it
 * trashes, while `left` such cards remain in the grip (the worst case: every card trashed is of that type; 10.4.4).
 */
function typedDamage(subs: Subroutine[], left: number): Subroutine[] {
  return subs.map(sub => {
    const n = Number(NET_DAMAGE.exec(sub.label)?.[1] ?? 0);
    const extra = Math.min(n, left);
    if (extra === 0) return sub;
    left -= extra;
    return { ...sub, label: `Do ${n + extra} net damage.` };
  });
}
const GRIP_TYPES = ['event', 'hardware', 'program', 'resource'];
/**
 * The most cards of one type in the Runner's grip, as the asker knows it: the Runner its own grip; the Corp only the
 * cards it surely knows are there (sureInHand; RULE-HIDDEN-INFO).
 */
function gripTypeMost(state: GameState): number {
  const counts = actingSide() === 'corp'
    ? GRIP_TYPES.map(t => sureInHand(state, 'runner', code => getCardDefinition(code).type_code === t))
    : GRIP_TYPES.map(t => state.runner.grip.filter(c => cardDef(c).type_code === t).length);
  return Math.max(0, ...counts);
}
/** The subroutine Tsakhia "Bankhar" Gantulga's swap resolves instead ("instead they resolve "[subroutine] Do 1 net damage.""). */
export const SWAP_LABEL = 'Do 1 net damage.';
const SWAPPED_SUB: Subroutine = { label: SWAP_LABEL, resolve: () => undefined };
// The run model reads a card's facts from its entry (cards/types.ts RunFacts), never by its number; these
// read the vocabulary's conditions, and every price stays where its reader is
export const runFactsOf = (code: string | null | undefined) => (code ? CARDS[code]?.runFacts : undefined);
const keywordRes = new WeakMap<string[], RegExp>();
/** The ice fits the card's ability (IceFits): `types` its subtypes when the caller has them. */
export function fitsIce(state: GameState, ice: CardInstance, fits: IceFits | undefined, types?: string[]): boolean {
  if (!fits) return true;
  if (fits.subtype && !(types ?? iceSubtypes(ice, state)).includes(fits.subtype)) return false;
  if (fits.strengthAtMost !== undefined && iceStrength(state, ice) > fits.strengthAtMost) return false;
  if (fits.keywordAny) {
    let re = keywordRes.get(fits.keywordAny);
    if (!re) keywordRes.set(fits.keywordAny, (re = new RegExp(`\\b(${fits.keywordAny.join('|')})\\b`, 'i')));
    if (!re.test(cardDef(ice).keywords ?? '')) return false;
  }
  if (fits.allSubsEndTheRun) {
    const subs = plannedSubroutines(state, ice);
    if (!(subs.length > 0 && subs.every(sub => onlyEndsTheRun(sub.label)))) return false;
  }
  if (fits.onMark) {
    // The mark is a turn flag (10.11.1); a turn with none yet identifies a random central (10.11.2): not counted on
    const mark = currentMark(state);
    if (!mark || findInstalledCorpCard(state, ice.instanceId)?.server.id !== mark) return false;
  }
  return true;
}
/** The board meets the card's condition (BoardWhen). */
export const meets = (state: GameState, when: BoardWhen | undefined): boolean =>
  !when || ((when.threatAtLeast === undefined || threatLevel(state) >= when.threatAtLeast) && (when.corpCreditsAtLeast === undefined || state.corp.credits >= when.corpCreditsAtLeast));
/** The engine's flag name of a once-a-run or once-a-turn use (UseCost.once) for this card. */
export const onceFlag = (flag: string, card: CardInstance): string => flag.replace('<instance>', card.instanceId);
/** The use's once-a-run or once-a-turn flag is not set yet. */
export const onceFree = (state: GameState, card: CardInstance, once: UseCost['once']): boolean =>
  !once || (once.per === 'run' ? !state.activeRun?.runFlags?.[onceFlag(once.flag, card)] : turnFlag(state, onceFlag(once.flag, card)) === 0);
/** The Runner's trojans of one kind (Botulus, Tranquilizer) hosted on this ice. */
export function hostedTrojans(state: GameState, ice: CardInstance, code: string): CardInstance[] {
  return state.runner.rig.programs.filter(c => c.cardCode === code && c.hostedOnId === ice.instanceId);
}
/** The Runner's next turn has not formally begun (5.7.1d): the Corp's turn, or the window before the Runner's (5.7.1b). */
export const runnerTurnToBegin = (state: GameState): boolean => state.activePlayer === 'corp' || state.turnStep?.kind === 'runner_turn_start';
/**
 * Subroutines hosted counters break on this ice for free (Botulus): the counters its entry's holdFacts.breaksHostSubroutine
 * names (the walk reads it too), none on ice only a fracter may break (Semak-samun; rules 1.2.2, 9.8.5). On the
 * Corp's turn the Runner meets the ice only after its own turn has begun (5.7.1d, before any action 5.7.1f), so the counter
 * the trojan places then is counted too (also in the window before the turn formally begins, 5.7.1b), as the Corp's hold
 * walk counts it (runnerTurnStartCountersOf).
 */
export function botulusBreaks(state: GameState, ice: CardInstance): number {
  const startToCome = runnerTurnToBegin(state);
  return state.runner.rig.programs.reduce((n, c) => {
    const breaks = c.hostedOnId === ice.instanceId && !breakBlocker(state, ice, c) ? CARDS[c.cardCode]?.holdFacts?.breaksHostSubroutine : undefined;
    if (!breaks) return n;
    return n + counters(c, breaks.counter) + (startToCome ? runnerTurnStartCountersOf(c.cardCode, breaks.counter) : 0);
  }, 0);
}
/**
 * Credits-equivalent cost of letting one subroutine resolve (Infinity: it ends the run). `host`: the ice the subroutine
 * is on, so Mycoweb's "another rezzed code gate" leaves its own host out (without it, every rezzed
 * ice of the type lends).
 */
export function subroutineCost(state: GameState, label: string, host?: CardInstance): number {
  return knownSubroutineCost(state, label, host) ?? P(K.subUnknown);
}
/**
 * Damage the Runner takes in its own run, priced by the Runner on its own turn:
 * damageWorth's draw-back input, whether the run is under way or being chosen (the clicks it
 * will have left after the run's own click; drawBackClicks). The Corp's view of the same subroutine leaves it off.
 */
export const ownRun = (state: GameState): boolean => state.activePlayer === 'runner' && actingSide() === 'runner';
/** The prices' damage test (`n > grip`, 10.4.4): below it damageWorth is finite (a flatline is flatlineWorth, not BLOCK). */
const lethal = (state: GameState, n: number) => n > state.runner.grip.length;
const never = () => false;
const always = () => true;
/**
 * A subroutine's price, chosen from its facts (subroutineFacts, the one reader of a subroutine's text).
 * A row prices the facts its `fits` accepts, with the price's own condition for BLOCK (`blocks` is true exactly
 * when the price is BLOCK on the same board, so "does it end the run" is asked without a worth; tests/subroutineFacts).
 * The rows are keyed by the facts, not ordered: every pool label fits exactly one row, the one whose `for` names it
 * (tests/subroutinePrices.test.ts), so a new card's label fails there instead of landing on a row written for another;
 * a label no row fits is priced 2 and never blocks. A "kept" row keeps a price known to be wrong, and says why.
 * Two keys read the number itself (gain1/gainN, iceStrength1/2).
 */
interface SubRow { for: string[]; fits: (f: SubFacts) => boolean; price: (state: GameState, sel: SubSelection, host?: CardInstance) => number | undefined; blocks: (state: GameState, sel: SubSelection, host?: CardInstance) => boolean }
/** A label's row and facts; `inner`, a nested cost's ("X unless the Runner pays N"): the row of X's facts. */
interface SubSelection { row: SubRow; facts: SubFacts; inner?: SubSelection }
type Effect<K extends SubEffect['kind']> = Extract<SubEffect, { kind: K }>;
/** No condition, nested cost or "or end the run". */
const bare = (f: SubFacts) => !f.when && !f.unless && !f.orEndRun && !f.trace;
/** The facts do exactly these effects, in order, bare. */
const plain = (f: SubFacts, ...kinds: SubEffect['kind'][]) => bare(f) && f.does.length === kinds.length && f.does.every((e, i) => e.kind === kinds[i]);
const first = <K extends SubEffect['kind']>(f: SubFacts, kind: K) => f.does.find(e => e.kind === kind) as Effect<K>;
const nOf = (f: SubFacts, kind: 'damage' | 'tags' | 'corpGainsCredits' | 'iceStrengthThisRun' | 'runnerLosesCredits') => first(f, kind).n;
const numeric = (n: number | string): n is number => typeof n === 'number';
/** The facts are the Corp's own effects only, the first one's text in the set. */
const corpSide = (f: SubFacts, texts: Set<string>) => bare(f) && f.does.every(e => e.kind === 'corpSide') && texts.has(first(f, 'corpSide').text);
const endRunIf = (f: SubFacts, kind: SubCondition['kind']) => plain(f, 'endRun') && first(f, 'endRun').if?.kind === kind;
const condOf = <K extends SubCondition['kind']>(sel: SubSelection) => first(sel.facts, 'endRun').if as Extract<SubCondition, { kind: K }>;
/** Damage taken in a run at its price, once a board: every ice's subroutines and the ice the Runner can't see ask the same few numbers. */
const damageOf = (state: GameState, n: number): number => {
  if (n > state.runner.grip.length) return BLOCK;
  const own = ownRun(state);
  return memo(state, `subDamage:${n}|${own}`, () => damageWorth(state, n, own, undefined, true));
};
const innerPrice = (state: GameState, sel: SubSelection) => (sel.inner ? sel.inner.row.price(state, sel.inner) : undefined);
const innerBlocks = (state: GameState, sel: SubSelection) => !!sel.inner && sel.inner.row.blocks(state, sel.inner);
/** "If this ice is a ..." is not read (Lycian Multi-Munition). */
const iceWhen = (f: SubFacts) => (!f.when || f.when.kind === 'iceIs') && !f.unless && !f.orEndRun && !f.trace;
const tagsWhen = (state: GameState, sel: SubSelection) => sel.facts.when?.kind === 'runnerTagsAtLeast' && state.runner.tags >= sel.facts.when.n;
/** The decoders, fracters and killers (SubFacts' nonBreakerProgram: "a program that is not a decoder, fracter, or killer"). */
const BREAKER_TYPES = /\b(decoder|fracter|killer)\b/i;
/** Whether "Trash 1 installed <what>" can hit this installed Runner card (read by trashedCardCost and the walk's targets, walkView.ts). */
export function trashHits(card: CardInstance, what: Effect<'trashInstalled'>['what']): boolean {
  const type = cardDef(card).type_code;
  if (what === 'card') return true;
  if (what === 'resourceOrHardware') return type === 'resource' || type === 'hardware';
  if (what === 'nonBreakerProgram') return type === 'program' && !BREAKER_TYPES.test(cardDef(card).keywords ?? '');
  return type === what;
}
/** An install's price, and row trashType's with no card of the type (the old chain's NEXT to its "install" pattern, which "installed" met). */
const install = (): number => P(K.subInstall);
// The Corp's own effects the rows price, by their text (the facts' corpSide). kept: a rez and an advancement counter priced as installs.
// Akhet's "place 1 advancement counter on an installed card" is here too, so the walk's label for that part (walkWorth
// labelPrice) and row gainAdvance price it alike
const INSTALLS = new Set(['you may install 1 card from hq or archives', 'you may install 1 card from archives or hq, ignoring all costs', 'you may install 1 piece of ice from hq or archives directly inward from this ice, ignoring all costs', 'you may install 1 card from hq', 'you may install 1 piece of ice from archives, ignoring all costs', 'you may rez 1 installed piece of ice, paying 2 credits less', 'you may place 1 advancement counter on an installed card you can advance', 'place 1 advancement counter on an installed card']);
const DRAWS = new Set(['draw 1 card', 'you may draw 1 card', 'you may add 1 card from archives to hq']);
/**
 * HQ and the grip as `facts` resolves on `host` (endRunIfHqBigger's row): its subroutines before it all fire, so the Corp's
 * draws (no more than it may draw before its next turn's draw, corpDrawRoom) add to HQ and their net damage takes from the grip (6.9.3c, 9.8.2: in order).
 */
function hqAndGripAt(state: GameState, facts: SubFacts, host?: CardInstance): { hq: number; grip: number } {
  let hq = state.corp.hq.length;
  let grip = state.runner.grip.length;
  let rd = corpDrawRoom(state);
  for (const sub of host ? iceSubroutines(state, host) : []) {
    const f = subroutineFacts(sub.label);
    if (f === facts || f.does.some(e => e.kind === 'endRun' && e.if?.kind === 'hqMoreThanGrip')) break;
    for (const e of f.does) {
      const d = corpDraws(e);
      if (d) {
        const n = d.may ? Math.min(d.n, rd) : d.n;
        hq += n;
        rd -= n;
      }
      if (e.kind === 'damage' && typeof e.n === 'number') grip = Math.max(0, grip - e.n);
    }
  }
  return { hq, grip };
}
const hqBigger = (state: GameState, sel: SubSelection, host?: CardInstance): boolean => {
  const at = hqAndGripAt(state, sel.facts, host);
  return hqEndsRun(at.hq, at.grip);
};
const LOOT_BOX = new Set(['reveal the top 3 cards of the stack', 'add 1 to the grip and gain its cost', 'the runner shuffles the stack']);
const SELECTIONS = new Set(['look at the top card of r&d', 'look at the top 4 cards of r&d and arrange them in any order', 'you may add 1 card from archives to the top or bottom of r&d', 'you may shuffle 1 card from hq or archives into r&d']);
const SUB_ROWS: Record<string, SubRow> = {
  // Trebuchet, Winchester: the "if successful" effects unless the Runner beats the trace (traceNeed: the Corp spending all it has)
  trace: {
    for: [
      'Trace[6]. If successful, the Runner cannot steal or trash Corp cards for the remainder of this run.',
      'Trace[4]. If successful, trash 1 installed program.',
      'Trace[3]. If successful, trash 1 installed piece of hardware.',
    ],
    fits: f => !!f.trace && !f.when && !f.unless && !f.orEndRun,
    price: (state, sel) => {
      const rest = innerPrice(state, sel) ?? P(K.subUnknown);
      const need = traceNeed(state, sel.facts.trace!.base);
      return availableCredits(state, 'runner') >= need ? Math.min(creditCost(state, need), rest) : rest;
    },
    blocks: (state, sel) => availableCredits(state, 'runner') < traceNeed(state, sel.facts.trace!.base) && innerBlocks(state, sel),
  },
  // Congratulations!: the Corp's credits (gainN's rate) less the Runner's own gain, never below 0
  gainGives: {
    for: ['Gain 2 [credit]. The Runner gains 1 [credit].'],
    fits: f => plain(f, 'corpGainsCredits', 'runnerGainsCredits') && numeric(nOf(f, 'corpGainsCredits')),
    price: (state, sel) => Math.max(0, corpGainPrice(state, nOf(sel.facts, 'corpGainsCredits') as number, P(K.subGainN)) - gainWorth(state, first(sel.facts, 'runnerGainsCredits').n)),
    blocks: never,
  },
  // Loot Box: a card from the Runner's stack to its grip, the Corp gaining its cost, the ice trashed: about even, priced 0
  lootBox: {
    for: ['Reveal the top 3 cards of the stack. Add 1 to the grip and gain its cost. The Runner shuffles the stack. Trash this ice.'],
    fits: f => bare(f) && f.does.some(e => e.kind === 'corpSide' && LOOT_BOX.has(e.text)) && f.does.every(e => (e.kind === 'corpSide' && LOOT_BOX.has(e.text)) || e.kind === 'trashThisIce'),
    price: () => 0,
    blocks: never,
  },
  cannotStealOrTrash: { for: ['The Runner cannot steal or trash Corp cards for the remainder of this run.'], fits: f => plain(f, 'cannotStealOrTrash'), price: () => BLOCK, blocks: always },
  // Mycoweb: as bad as the worst subroutine on a rezzed ice of that type
  borrow: {
    for: ['Resolve 1 subroutine on a rezzed sentry.', 'Resolve 1 subroutine on another rezzed code gate.'],
    fits: f => plain(f, 'borrow'),
    price: (state, sel, host) => {
      const costs = borrowedSubroutines(state, first(sel.facts, 'borrow').subtype, host).map(sub => subroutineCost(state, sub.label));
      return costs.length > 0 ? Math.max(...costs) : 0;
    },
    blocks: (state, sel, host) => borrowedSubroutines(state, first(sel.facts, 'borrow').subtype, host).some(sub => subroutineBlocks(state, sub.label)),
  },
  // Elevation conditions. Damage that only equals the grip is survived: the Runner is flatlined by more damage than the
  // cards in its grip (rule 10.4.4), so each lethal test is `>`, as in damageWorth. The Runner chooses the damage when
  // it can survive it (else the run ends): priced as that damage
  endRunUnlessDamage: { for: ['End the run unless the Runner suffers 3 net damage.'], fits: f => f.unless?.netDamage !== undefined && !f.when && plain({ does: f.does }, 'endRun'), price: (state, sel) => damageOf(state, sel.facts.unless!.netDamage!), blocks: (state, sel) => lethal(state, sel.facts.unless!.netDamage!) },
  endRunIfThreat: { for: ['If the threat level is 2 or greater, end the run.', 'If the threat level is 4 or greater, end the run.'], fits: f => endRunIf(f, 'threatAtLeast'), price: (state, sel) => (threatOver(state, sel) ? BLOCK : 0), blocks: (state, sel) => threatOver(state, sel) },
  endRunIfTagged: { for: ['End the run if the Runner is tagged.'], fits: f => endRunIf(f, 'runnerTagsAtLeast'), price: (state, sel) => (state.runner.tags >= condOf<'runnerTagsAtLeast'>(sel).n ? BLOCK : 1), blocks: (state, sel) => state.runner.tags >= condOf<'runnerTagsAtLeast'>(sel).n },
  // Doomscroll: its condition read (Jaguarundi's is not: coreDamage)
  damageIfTags: { for: ['Do 2 net damage if the Runner has at least 2 tags.'], fits: f => f.when?.kind === 'runnerTagsAtLeast' && !f.unless && f.does.length === 1 && f.does[0].kind === 'damage' && f.does[0].type === 'net' && numeric(f.does[0].n), price: (state, sel) => (tagsWhen(state, sel) ? damageOf(state, nOf(sel.facts, 'damage') as number) : 0), blocks: (state, sel) => tagsWhen(state, sel) && lethal(state, nOf(sel.facts, 'damage') as number) },
  // "... unless the Runner pays N credits" (Vantage Point; Lamplighter's and Funhouse's tag): the cheaper of paying and letting the rest resolve, the rest when it can't pay (a nested "End the run": BLOCK, row endRun)
  paysOr: {
    for: ['Do 2 net damage unless the Runner pays 3 [credit].', 'End the run unless the Runner pays 3 [credit].', 'End the run unless the Runner pays 1 [credit].', 'Trash 1 installed program unless the Runner pays 3 [credit].', 'Do 1 net damage unless the Runner pays 2 [credit].', 'End the run unless the Runner pays 2 [credit].', 'Give the Runner 1 tag unless they pay 3 credits.', 'Give the Runner 1 tag unless they pay 4 credits.'],
    fits: f => f.unless?.credits !== undefined && !f.when && f.does.length === 1 && (plain({ does: f.does }, 'endRun') || f.does[0].kind === 'damage' || f.does[0].kind === 'trashInstalled' || f.does[0].kind === 'tags'),
    price: (state, sel) => paysOrPrice(state, sel.facts.unless!.credits!, innerPrice(state, sel) ?? P(K.subUnknown)),
    blocks: (state, sel) => state.runner.credits < sel.facts.unless!.credits! && innerBlocks(state, sel),
  },
  jacksOr: { for: ['Do 2 net damage unless the Runner jacks out.'], fits: f => !!f.unless?.jackOut && !f.when, price: innerPrice, blocks: innerBlocks },
  // Vicsek: X is the Runner's tags
  vicsek: {
    for: ["Do X net damage and give the Runner X tags (X = the Runner's tags)."],
    fits: f => plain(f, 'damage', 'tags') && nOf(f, 'damage') === 'runnerTags',
    price: state => {
      const x = state.runner.tags;
      if (x === 0) return 0;
      return x > state.runner.grip.length ? BLOCK : damageWorth(state, x, ownRun(state), undefined, true) + tagCost(state) * x;
    },
    blocks: state => state.runner.tags > 0 && lethal(state, state.runner.tags),
  },
  losesClick: { for: ['The Runner loses [click].', 'If this ice is a code gate, the Runner loses [click] and 1 [credit].'], fits: f => iceWhen(f) && f.does[0]?.kind === 'runnerLosesClicks' && f.does.slice(1).every(e => e.kind === 'runnerLosesCredits'), price: () => clickRate(), blocks: never },
  iceStrength1: { for: ['Each piece of ice gets +1 strength for the remainder of this run.'], fits: f => plain(f, 'iceStrengthThisRun') && nOf(f, 'iceStrengthThisRun') === 1, price: () => P(K.subIceStrength1), blocks: never }, // ezaM: every ice after it costs more to break
  iceStrength2: { for: ['Each piece of ice gets +2 strength for the remainder of this run.'], fits: f => plain(f, 'iceStrengthThisRun') && nOf(f, 'iceStrengthThisRun') === 2, price: () => P(K.subIceStrength2), blocks: never }, // Tributary: every ice costs more to break
  toGrip: { for: ['Add 1 installed Runner card to the grip.'], fits: f => plain(f, 'toGrip'), price: state => bouncedCardPrice(state), blocks: never }, // Lethe: a reinstall, not a loss
  removeFromHeap: { for: ['Remove 1 card in the heap from the game.'], fits: f => corpSide(f, new Set(['remove 1 card in the heap from the game'])), price: () => P(K.subRemoveFromHeap), blocks: never },
  virusCounter: { for: ['Place 1 virus counter on this ice.'], fits: f => corpSide(f, new Set(['place 1 virus counter on this ice'])), price: () => 0, blocks: never }, // Knowledge Seeker: counts down to its own derez
  selection: { for: ['You may shuffle 1 card from HQ or Archives into R&D.', 'Look at the top card of R&D. You may add that card to the bottom of R&D.', 'Look at the top 4 cards of R&D and arrange them in any order.', 'You may add 1 card from Archives to the top or bottom of R&D.'], fits: f => corpSide(f, SELECTIONS), price: () => P(K.subSelection), blocks: never }, // Corp card selection
  // Each point of core damage trashes a card and takes a hand size (rule 10.4.2b): "do 2 core damage" is 2 of each.
  // "If the Runner is tagged" is priced as if tagged: an earlier subroutine may tag it first (Jaguarundi), which a price
  // per subroutine can't see; tankDamage, which walks them in order, can
  coreDamage: {
    for: ['Do 1 core damage.', 'If the Runner is tagged, do 1 core damage.', 'Do 2 core damage.'],
    fits: f => (!f.when || f.when.kind === 'runnerTagsAtLeast') && !f.unless && !f.orEndRun && f.does.length === 1 && f.does[0].kind === 'damage' && f.does[0].type === 'core' && numeric(f.does[0].n),
    price: (state, sel) => {
      const n = nOf(sel.facts, 'damage') as number;
      return n > state.runner.grip.length ? BLOCK : memo(state, `subCore:${n}`, () => coreStep(state, n, state.runner.grip.length - n) + damageWorth(state, n, false, undefined, true));
    },
    blocks: (state, sel) => lethal(state, nOf(sel.facts, 'damage') as number),
  },
  losesCredits: { for: ['The Runner loses 3 credits.', 'The Runner loses 2 credits.', 'The Runner loses 2 [credit].', 'The Runner loses 1 [credit].', 'The Runner loses 3 [credit].'], fits: f => plain(f, 'runnerLosesCredits') && !first(f, 'runnerLosesCredits').per, price: (state, sel) => creditCost(state, Math.min(nOf(sel.facts, 'runnerLosesCredits') as number, state.runner.credits)), blocks: never },
  // Pulse: n for each rezzed harmonic ice, its host at least (it is rezzed when the subroutine resolves)
  losesPerHarmonic: {
    for: ['The Runner loses 1 [credit] for each rezzed piece of harmonic ice.'],
    fits: f => plain(f, 'runnerLosesCredits') && first(f, 'runnerLosesCredits').per === 'rezzedHarmonic',
    price: (state, sel) => creditCost(state, Math.min(nOf(sel.facts, 'runnerLosesCredits') as number * Math.max(1, rezzedOfSubtype(state, 'harmonic')), state.runner.credits)),
    blocks: never,
  },
  // Anvil: the Corp's credit (gain1's 0.3) and the Runner's
  gainLoses: { for: ['Gain 1 [credit]. The Runner loses 1 [credit].'], fits: f => plain(f, 'corpGainsCredits', 'runnerLosesCredits') && numeric(nOf(f, 'corpGainsCredits')) && !first(f, 'runnerLosesCredits').per, price: (state, sel) => corpGainPrice(state, nOf(sel.facts, 'corpGainsCredits') as number, P(K.subGainLoses)) + creditCost(state, Math.min(nOf(sel.facts, 'runnerLosesCredits') as number, state.runner.credits)), blocks: never },
  // Pulse: a click on the Runner's own turn while it has one (another turn's run is priced as if it has one), else the end
  endRunUnlessClick: { for: ['End the run unless the Runner spends [click].'], fits: f => f.unless?.clicks !== undefined && !f.when && plain({ does: f.does }, 'endRun'), price: (state, sel) => (clickShort(state, sel) ? BLOCK : clickRate() * sel.facts.unless!.clicks!), blocks: (state, sel) => clickShort(state, sel) },
  // Anvil: the Runner's choice, its cheapest card (trashedCardCost's measure), nothing with an empty rig
  ownTrash: { for: ['The Runner trashes 1 of their installed cards.'], fits: f => plain(f, 'runnerTrashesInstalled'), price: state => cheapestRigCard(state), blocks: never },
  // Ballista, Biawak: the Corp chooses (rule 1.14.5), so it can always end the run, whatever the Runner has installed
  orEndRun: { for: ['Trash 1 installed program or end the run.', 'Trash 1 installed resource or end the run.'], fits: f => !!f.orEndRun && !f.when && !f.unless && f.does.length === 1 && f.does[0].kind === 'trashInstalled', price: () => BLOCK, blocks: always },
  // Diviner: half the time it ends the run (kept: its damage not priced)
  diviner: { for: ['Do 1 net damage. If the trashed card has an odd cost, end the run.'], fits: f => plain(f, 'damage', 'endRun') && first(f, 'endRun').if?.kind === 'trashedOddCost', price: state => (state.runner.grip.length <= 1 ? BLOCK : P(K.subDiviner)), blocks: state => state.runner.grip.length <= 1 },
  // Whitespace: the price's look-ahead (the 3 credits its first subroutine takes) against the card's "n or less"
  endRunIfPoor: { for: ['If the Runner has 6 credits or less, end the run.'], fits: f => endRunIf(f, 'runnerCreditsAtMost'), price: (state, sel) => (state.runner.credits - 3 <= condOf<'runnerCreditsAtMost'>(sel).n ? BLOCK : 0), blocks: (state, sel) => state.runner.credits - 3 <= condOf<'runnerCreditsAtMost'>(sel).n },
  // Liberation conditions
  endRunIfCorpRicher: { for: ['End the run if you have more credits than the Runner.'], fits: f => endRunIf(f, 'corpCreditsMoreThanRunner'), price: state => (state.corp.credits > state.runner.credits ? BLOCK : 1), blocks: state => state.corp.credits > state.runner.credits }, // Valentão
  endRunIfHqBigger: { for: ['End the run if there are more cards in HQ than in the grip.'], fits: f => endRunIf(f, 'hqMoreThanGrip'), price: (state, sel, host) => (hqBigger(state, sel, host) ? BLOCK : 0), blocks: (state, sel, host) => hqBigger(state, sel, host) }, // Piranhas
  boto: { for: ['You may trash 1 card from HQ to end the run.'], fits: f => plain(f, 'corpMayTrashHqToEndRun'), price: state => (state.corp.hq.length > 0 ? BLOCK : 0), blocks: state => state.corp.hq.length > 0 },
  endRun: { for: ['End the run.', 'End the run', 'Gain 1 [credit]. End the run.', 'Gain 2 [credit]. End the run.', 'If this ice is a barrier, gain 1 [credit] and end the run.'], fits: f => iceWhen(f) && f.does.some(e => e.kind === 'endRun' && !e.if) && f.does.every(e => (e.kind === 'endRun' && !e.if) || e.kind === 'corpGainsCredits'), price: () => BLOCK, blocks: always },
  // Thunderbolt Armaments' granted subroutine (kept: the Runner's trash not read)
  endRunUnlessTrash: { for: ['End the run unless the Runner trashes 1 of their installed cards.'], fits: f => !!f.unless?.trashInstalled && !f.when && plain({ does: f.does }, 'endRun'), price: () => BLOCK, blocks: always },
  // Net or meat damage; Karunā's jack out, Empiricist's tag (kept: not priced) and Stick and Poke's draw ride along
  damage: {
    for: ['Do 2 net damage. The Runner may jack out.', 'Do 2 net damage.', 'Do 1 net damage.', 'Do 1 net damage. Give the Runner 1 tag.', 'Do 1 net damage. The Runner draws 1 card.', 'Do 3 net damage.', 'Do 2 net damage', 'Do 1 net damage'],
    fits: f => bare(f) && f.does[0]?.kind === 'damage' && f.does[0].type !== 'core' && numeric(f.does[0].n) && f.does.slice(1).every(e => e.kind === 'mayJackOut' || (e.kind === 'tags' && e.n === 1) || (e.kind === 'unknown' && e.text === 'the runner draws 1 card')),
    price: (state, sel) => damageOf(state, nOf(sel.facts, 'damage') as number),
    blocks: (state, sel) => lethal(state, nOf(sel.facts, 'damage') as number),
  },
  gainPerTag: { for: ['Gain 1 [credit] for each tag the Runner has.'], fits: f => plain(f, 'corpGainsCredits') && nOf(f, 'corpGainsCredits') === 'perRunnerTag', price: state => corpGainPrice(state, state.runner.tags, P(K.subGainPerTag)), blocks: never }, // Capacitor: Corp credits
  tags: { for: ['Give the Runner 1 tag.', 'Give the Runner 2 tags.', 'Give the Runner 1 tag. Trash this ice.', 'Give the Runner 1 tag (2 tags with 3 or more hosted advancement counters).'], fits: f => (plain(f, 'tags') || plain(f, 'tags', 'trashThisIce')) && numeric(nOf(f, 'tags')), price: (state, sel) => tagCost(state, nOf(sel.facts, 'tags') as number), blocks: never },
  trashCard: { for: ['Trash 1 installed Runner card.'], fits: f => plain(f, 'trashInstalled') && first(f, 'trashInstalled').what === 'card', price: state => trashedCardCost(state), blocks: never },
  // Týr: the trashed card and the Corp's credits (gainN's price a credit)
  trashCardGain: {
    for: ['Trash 1 installed Runner card. Gain 3 [credit].'],
    fits: f => plain(f, 'trashInstalled', 'corpGainsCredits') && first(f, 'trashInstalled').what === 'card' && numeric(nOf(f, 'corpGainsCredits')) && !first(f, 'corpGainsCredits').per,
    price: (state, sel) => trashedCardCost(state) + corpGainPrice(state, nOf(sel.facts, 'corpGainsCredits') as number, P(K.subGainN)),
    blocks: never,
  },
  // Engram Flush: the grip revealed, and the Corp may trash 1 revealed card of the type it chose as the ice was encountered:
  // at most a card, priced as 1 card's damage (a reveal never flatlines: never a block)
  revealGrip: { for: ['Reveal the grip.'], fits: f => plain(f, 'revealGrip'), price: state => (state.runner.grip.length > 0 ? damageWorth(state, 1, ownRun(state), undefined, true) : 0), blocks: never },
  // Akhet: a credit and an advancement counter on an installed card (gain1's and install's prices)
  gainAdvance: {
    for: ['Gain 1 [credit]. Place 1 advancement counter on an installed card.'],
    fits: f => plain(f, 'corpGainsCredits', 'corpSide') && nOf(f, 'corpGainsCredits') === 1 && first(f, 'corpSide').text === 'place 1 advancement counter on an installed card',
    price: state => corpGainPrice(state, 1, P(K.subGain1)) + install(),
    blocks: never,
  },
  // kept: "Gain 1 credit." 0.3 and Flywheel's "Gain 1 [credit]. You may draw 1 card." 0.8 (a credit and maybe a card) differ by wording alone
  gain1: { for: ['Gain 1 credit.'], fits: f => plain(f, 'corpGainsCredits') && nOf(f, 'corpGainsCredits') === 1 && !first(f, 'corpGainsCredits').per, price: state => corpGainPrice(state, 1, P(K.subGain1)), blocks: never },
  gain1Draw: { for: ['Gain 1 [credit]. You may draw 1 card.'], fits: f => plain(f, 'corpGainsCredits', 'corpSide') && nOf(f, 'corpGainsCredits') === 1 && DRAWS.has(first(f, 'corpSide').text), price: state => (subFlat() ? P(K.subGain1Draw) : corpGainPrice(state, 1, P(K.subGain1)) + corpDrawPrice(state, 1, P(K.subDraw))), blocks: never },
  gainN: { for: ['Gain 2 [credit].'], fits: f => plain(f, 'corpGainsCredits') && numeric(nOf(f, 'corpGainsCredits')) && nOf(f, 'corpGainsCredits') !== 1 && !first(f, 'corpGainsCredits').per, price: (state, sel) => corpGainPrice(state, nOf(sel.facts, 'corpGainsCredits') as number, P(K.subGainN)), blocks: never }, // Valentão: Corp credits
  // Wave: n for each rezzed harmonic ice, its host at least (it is rezzed when the subroutine resolves), at gainN's rate
  gainPerHarmonic: {
    for: ['Gain 1 [credit] for each rezzed piece of harmonic ice.'],
    fits: f => plain(f, 'corpGainsCredits') && first(f, 'corpGainsCredits').per === 'rezzedHarmonic',
    price: (state, sel) => corpGainPrice(state, (nOf(sel.facts, 'corpGainsCredits') as number) * Math.max(1, rezzedOfSubtype(state, 'harmonic')), P(K.subGainN)),
    blocks: never,
  },
  // Envelopment: the ice trashes itself; the Runner loses nothing
  trashSelf: { for: ['Trash this ice.'], fits: f => plain(f, 'trashThisIce'), price: () => 0, blocks: never },
  // Sorocaban Blade, Hammer, Lycian: a rig card lost, when there is one of that type
  trashType: {
    for: ['Trash 1 installed program.', 'Trash 1 installed program', 'Trash 1 installed program (and 1 installed resource with 3 or more hosted advancement counters).', 'Trash 1 installed resource.', 'Trash 1 installed piece of hardware.', 'Trash 1 installed resource or piece of hardware.', 'Trash 1 installed program that is not a decoder, fracter, or killer.', 'If this ice is a sentry, trash 1 installed program.', 'Trash 1 installed program. Trash 1 installed resource.'],
    // Every effect a trash of a known kind (Colossus at 3: a program and a resource), each priced as one: a card lost
    // when the rig has one it can hit, else install()'s price
    fits: f => iceWhen(f) && f.does.length > 0 && f.does.every(e => e.kind === 'trashInstalled' && e.what !== 'card'),
    // The proxy over the cards the effect can hit (trashHits), not the rig's dearest card; 0 there means none to hit
    price: (state, sel) => sel.facts.does.reduce((n, e) => n + (trashedCardCost(state, (e as Effect<'trashInstalled'>).what) || install()), 0),
    blocks: never,
  },
  draw2: { for: ['You may draw 1 or 2 cards.', 'You may draw 2 cards.'], fits: f => corpSide(f, DRAWS_2), price: state => corpDrawPrice(state, 2, 0.8), blocks: never }, // Vampyronassa, Unsmiling Tsarevna: two cards drawn (the flat 0.8 inside the hold count and the tag clock)
  draw: { for: ['Draw 1 card. You may add 1 card from HQ to the top of R&D.', 'You may draw 1 card.', 'You may add 1 card from Archives to HQ.', 'You may draw 1 card. You may install 1 piece of ice from HQ protecting another server, ignoring all costs.'], fits: f => corpSide(f, DRAWS), price: state => corpDrawPrice(state, 1, P(K.subDraw)), blocks: never }, // Empiricist: a Corp card drawn
  install: { for: ['You may install 1 card from HQ or Archives.', 'You may install 1 card from Archives or HQ, ignoring all costs.', 'You may install 1 piece of ice from HQ or Archives directly inward from this ice, ignoring all costs.', 'You may install 1 card from HQ.', 'You may install 1 piece of ice from Archives, ignoring all costs.', 'You may rez 1 installed piece of ice, paying 2 credits less.', 'You may place 1 advancement counter on an installed card you can advance.'], fits: f => corpSide(f, INSTALLS), price: () => install(), blocks: never },
};
/** Rezzed Corp ice with this printed subtype on the board (a keyword, as hold.ts reads an anyIce grant's: not iceSubtypes' three). */
const rezzedOfSubtype = (state: GameState, subtype: string) =>
  Object.values(state.corp.servers).flatMap(s => s.ice).filter(ice => ice.isRezzed && (cardDef(ice).keywords ?? '').toLowerCase().split(/\s*-\s*/).includes(subtype)).length;
/** Fewer clicks than the nested cost asks, on the Runner's own turn. */
const clickShort = (state: GameState, sel: SubSelection) => state.activePlayer === 'runner' && state.runner.clicks < sel.facts.unless!.clicks!;
/** The Runner's cheapest installed card (rigCardTrashCost; trashedCardCost takes the dearest), 0 with an empty rig. */
function cheapestRigCard(state: GameState): number {
  const rig = [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources];
  return rig.length === 0 ? 0 : Math.min(...rig.map(rigCardTrashCost));
}
const threatOver = (state: GameState, sel: SubSelection) => Math.max(state.corp.score, state.runner.score) >= condOf<'threatAtLeast'>(sel).n;
/** The row of these facts (the first that fits: the test holds every pool label to exactly one), with a nested cost's own. */
function selectRow(facts: SubFacts): SubSelection | undefined {
  const row = Object.values(SUB_ROWS).find(r => r.fits(facts));
  return row && { row, facts, inner: facts.unless?.credits !== undefined || facts.unless?.jackOut || facts.trace ? selectRow({ does: facts.does }) : undefined };
}
/** Each label's row, worked out once; the prices read the board each time. */
const labelRows = new Map<string, SubSelection | null>();
/** The price row of a label (null: none fits its facts). */
export function subroutineRow(label: string): SubSelection | null {
  let sel = labelRows.get(label);
  if (sel === undefined) labelRows.set(label, (sel = selectRow(subroutineFacts(label)) ?? null));
  return sel;
}
/** For tests/subroutinePrices.test.ts: each row id with its `for`, whether it fits the label's facts, and whether the label selects it. */
export const subroutineRowsFor = (label: string): { id: string; for: string[]; fits: boolean; selected: boolean }[] =>
  Object.entries(SUB_ROWS).map(([id, row]) => ({ id, for: row.for, fits: row.fits(subroutineFacts(label)), selected: subroutineRow(label)?.row === row }));
/** The cost of a subroutine whose facts a row prices, or undefined for facts no row knows (counted as 2). A test checks every pool label has its row. */
export function knownSubroutineCost(state: GameState, label: string, host?: CardInstance): number | undefined {
  const sel = subroutineRow(label);
  return sel ? sel.row.price(state, sel, host) : undefined;
}
/**
 * Does letting this subroutine resolve end the run, as its price says (subroutineCost(...) === BLOCK), without working
 * out the price (the hold count asks it without pricing a tag's worth): the row's own
 * condition; a label no row knows is priced 2, so it does not block.
 */
export function subroutineBlocks(state: GameState, label: string, host?: CardInstance): boolean {
  const sel = subroutineRow(label);
  return sel ? sel.row.blocks(state, sel, host) : false;
}
/** The subroutine only ends the run ("End the run."): Banner's barriers (fitsIce allSubsEndTheRun; the encounter's Banner use). */
export const onlyEndsTheRun = (label: string): boolean => {
  const f = subroutineFacts(label);
  return plain(f, 'endRun') && !first(f, 'endRun').if;
};
/** Mycoweb's borrowed subroutines: those of the other rezzed ice of that type (the host left out, as the walk does: hold.ts borrow), their borrowing ones left out. */
function borrowedSubroutines(state: GameState, type: string, host?: CardInstance): Subroutine[] {
  const t = type.toLowerCase();
  return Object.values(state.corp.servers)
    .flatMap(server => server.ice)
    .filter(ice => ice.isRezzed && ice.instanceId !== host?.instanceId && iceSubtypes(ice, state).some(x => x === t))
    .flatMap(ice => iceSubroutines(state, ice).filter(sub => !subroutineFacts(sub.label).does.some(e => e.kind === 'borrow')));
}
/**
 * The literal facts of a subroutine, from its card text: what it does, on what literal
 * condition, what paying through it costs. The hold count's walk reads them against the state it carries (the
 * Runner's credits, clicks, tags and grip, the Corp's credits) as the subroutine resolves (9.8.7b); no worth is here.
 * A condition is the card's own ("6 or less"), not a price's look-ahead ("credits - 3 <= 6": the walk applies the loss
 * of the subroutine before it itself). Parsed sentence by sentence, so a label the first-match price rules catch whole
 * (Tree Line's "Gain 1 [credit]. End the run." under "end the run") keeps every effect.
 * tests/subroutineFacts.test.ts checks every subroutine in the pool parses with no unknown sentence.
 */
export type SubCondition =
  | { kind: 'iceIs'; subtype: 'barrier' | 'code gate' | 'sentry' }
  | { kind: 'runnerTagsAtLeast'; n: number }
  | { kind: 'runnerCreditsAtMost'; n: number }
  | { kind: 'threatAtLeast'; n: number }
  | { kind: 'corpCreditsMoreThanRunner' }
  | { kind: 'hqMoreThanGrip' }
  /** Diviner: the card its damage trashed has an odd printed cost (a fact of the grip the walk can't read: unknown). */
  | { kind: 'trashedOddCost' };
export type SubEffect =
  | { kind: 'endRun'; if?: SubCondition }
  /** per: n for each rezzed ice of that subtype (Pulse; the walk loses n, its host only: a declared approximation). */
  | { kind: 'runnerLosesCredits'; n: number; per?: 'rezzedHarmonic' }
  | { kind: 'runnerLosesClicks'; n: number }
  /** n: a number, or 'runnerTags' (Vicsek's X). */
  | { kind: 'tags'; n: number | 'runnerTags' }
  | { kind: 'damage'; type: 'net' | 'meat' | 'core'; n: number | 'runnerTags' }
  /** per: n for each rezzed ice of that subtype (Wave; the walk gains n, its host only, as Pulse's loss). */
  | { kind: 'corpGainsCredits'; n: number | 'perRunnerTag'; per?: 'rezzedHarmonic' }
  /** Congratulations!: the Runner gains n credits as it resolves. */
  | { kind: 'runnerGainsCredits'; n: number }
  | { kind: 'trashInstalled'; what: 'card' | 'program' | 'resource' | 'hardware' | 'resourceOrHardware' | 'nonBreakerProgram' }
  | { kind: 'toGrip' }
  | { kind: 'cannotStealOrTrash' }
  | { kind: 'iceStrengthThisRun'; n: number }
  | { kind: 'trashThisIce' }
  /** The Runner may jack out (Karunā): its choice, never needed to get in. */
  | { kind: 'mayJackOut' }
  /** Boto: the Corp may trash a card from HQ to end the run. */
  | { kind: 'corpMayTrashHqToEndRun' }
  /** Mycoweb: resolves a subroutine of another rezzed ice of the subtype. */
  | { kind: 'borrow'; subtype: 'barrier' | 'code gate' | 'sentry' }
  /** What only the Corp's own cards feel (installs, draws, card selection, counters on the ice): nothing the walk reads. */
  | { kind: 'corpSide'; text: string }
  /** Anvil: the Runner trashes 1 of its installed cards, its own choice (the walk does not carry it: priced as a label). */
  | { kind: 'runnerTrashesInstalled' }
  /** Engram Flush: the grip revealed; the Corp may trash 1 revealed card of the type it chose. */
  | { kind: 'revealGrip' }
  | { kind: 'unknown'; text: string };
export interface SubFacts {
  /** The subroutine does anything only while this holds ("If this ice is a barrier, ..."; "If the Runner is tagged, ..."). */
  when?: SubCondition;
  /** What it does, in printed order. */
  does: SubEffect[];
  /** A nested cost the Runner may pay instead of `does` (1.16.11b: "... unless the Runner pays 3 [credit]"). */
  unless?: { credits?: number; netDamage?: number; jackOut?: true; trashInstalled?: true; clicks?: number };
  /** "X or end the run": the Corp chooses between `does` and ending the run (the walk takes the end). */
  orEndRun?: true;
  /**
   * "Trace[N]. If successful, ...": `does` resolves only if the trace succeeds (10.8.6): the Corp spends credits first,
   * then the Runner raises its link; read by traceNeed (the walk's and the price's one count of what beats it).
   */
  trace?: { base: number };
}
const ICE_TYPE = '(barrier|code gate|sentry)';
const TRASH_WHAT: Record<string, Extract<SubEffect, { kind: 'trashInstalled' }>['what']> = {
  'runner card': 'card',
  program: 'program',
  resource: 'resource',
  'piece of hardware': 'hardware',
  'resource or piece of hardware': 'resourceOrHardware',
  'program that is not a decoder, fracter, or killer': 'nonBreakerProgram',
};
const num = (x: string) => (x === 'x' ? 'runnerTags' : Number(x));
/** One clause's effects (lower case, no final period), or an unknown. */
function clauseEffects(c: string): SubEffect[] {
  let m: RegExpMatchArray | null;
  if ((m = c.match(/^(.*?) and (end the run|1 \[credit\])$/))) {
    // "gain 1 [credit] and end the run"; "the runner loses [click] and 1 [credit]"
    if (m[2] === 'end the run') return [...clauseEffects(m[1]), { kind: 'endRun' }];
    return [...clauseEffects(m[1]), { kind: 'runnerLosesCredits', n: 1 }];
  }
  if (c === 'end the run') return [{ kind: 'endRun' }];
  if ((m = c.match(/^if the threat level is (\d+) or greater, end the run$/))) return [{ kind: 'endRun', if: { kind: 'threatAtLeast', n: Number(m[1]) } }];
  if ((m = c.match(/^if the runner has (\d+) credits or less, end the run$/))) return [{ kind: 'endRun', if: { kind: 'runnerCreditsAtMost', n: Number(m[1]) } }];
  if (c === 'if the trashed card has an odd cost, end the run') return [{ kind: 'endRun', if: { kind: 'trashedOddCost' } }];
  if (c === 'end the run if the runner is tagged') return [{ kind: 'endRun', if: { kind: 'runnerTagsAtLeast', n: 1 } }];
  if (c === 'end the run if you have more credits than the runner') return [{ kind: 'endRun', if: { kind: 'corpCreditsMoreThanRunner' } }];
  if (c === 'end the run if there are more cards in hq than in the grip') return [{ kind: 'endRun', if: { kind: 'hqMoreThanGrip' } }];
  if (c === 'you may trash 1 card from hq to end the run') return [{ kind: 'corpMayTrashHqToEndRun' }];
  if ((m = c.match(/^do (\d+|x) (net|meat|core) damage$/))) return [{ kind: 'damage', type: m[2] as 'net', n: num(m[1]) }];
  if (c === "do x net damage and give the runner x tags (x = the runner's tags)") {
    return [{ kind: 'damage', type: 'net', n: 'runnerTags' }, { kind: 'tags', n: 'runnerTags' }];
  }
  if ((m = c.match(/^give the runner (\d+) tags?$/))) return [{ kind: 'tags', n: Number(m[1]) }];
  // Colossus: its printed count; the count with 3 or more hosted advancement counters is not read (the label is per card)
  if ((m = c.match(/^give the runner (\d+) tags? \(\d+ tags with 3 or more hosted advancement counters\)$/))) return [{ kind: 'tags', n: Number(m[1]) }];
  if ((m = c.match(/^trash 1 installed (\w+) \(and 1 installed \w+ with 3 or more hosted advancement counters\)$/)) && TRASH_WHAT[m[1]]) return [{ kind: 'trashInstalled', what: TRASH_WHAT[m[1]] }];
  if (c === 'reveal the grip') return [{ kind: 'revealGrip' }];
  if ((m = c.match(/^the runner loses (\d+) (?:credits?|\[credit\])$/))) return [{ kind: 'runnerLosesCredits', n: Number(m[1]) }];
  if ((m = c.match(/^the runner loses (\d+) \[credit\] for each rezzed piece of harmonic ice$/))) return [{ kind: 'runnerLosesCredits', n: Number(m[1]), per: 'rezzedHarmonic' }];
  if (c === 'the runner trashes 1 of their installed cards') return [{ kind: 'runnerTrashesInstalled' }];
  if (c === 'the runner loses [click]') return [{ kind: 'runnerLosesClicks', n: 1 }];
  if (c === 'gain 1 [credit] for each tag the runner has') return [{ kind: 'corpGainsCredits', n: 'perRunnerTag' }];
  if ((m = c.match(/^gain (\d+) \[credit\] for each rezzed piece of harmonic ice$/))) return [{ kind: 'corpGainsCredits', n: Number(m[1]), per: 'rezzedHarmonic' }];
  if ((m = c.match(/^gain (\d+) (?:credits?|\[credit\])$/))) return [{ kind: 'corpGainsCredits', n: Number(m[1]) }];
  if ((m = c.match(/^the runner gains (\d+) (?:credits?|\[credit\])$/))) return [{ kind: 'runnerGainsCredits', n: Number(m[1]) }];
  // Loot Box: the Runner's own stack shown and a card to its grip, the Corp gaining its cost (not carried by the walk)
  if (c === 'reveal the top 3 cards of the stack' || c === 'add 1 to the grip and gain its cost' || c === 'the runner shuffles the stack') return [{ kind: 'corpSide', text: c }];
  if ((m = c.match(/^trash 1 installed (.+)$/)) && TRASH_WHAT[m[1]]) return [{ kind: 'trashInstalled', what: TRASH_WHAT[m[1]] }];
  if (c === 'trash this ice') return [{ kind: 'trashThisIce' }];
  if (c === 'the runner may jack out') return [{ kind: 'mayJackOut' }];
  if (c === 'the runner cannot steal or trash corp cards for the remainder of this run') return [{ kind: 'cannotStealOrTrash' }];
  if ((m = c.match(/^each piece of ice gets \+(\d+) strength for the remainder of this run$/))) return [{ kind: 'iceStrengthThisRun', n: Number(m[1]) }];
  if (c === 'add 1 installed runner card to the grip') return [{ kind: 'toGrip' }];
  if ((m = c.match(new RegExp(`^resolve 1 subroutine on (?:a|another) rezzed ${ICE_TYPE}$`)))) return [{ kind: 'borrow', subtype: m[1] as 'barrier' }];
  if (/^(?:you may )?(?:install|draw|rez|look at|shuffle|place 1|add 1 card from|add that card|remove 1 card in the heap|arrange)/.test(c)) return [{ kind: 'corpSide', text: c }];
  return [{ kind: 'unknown', text: c }];
}
const factsCache = new Map<string, SubFacts>();
/** The literal facts of a subroutine label (see SubFacts). Worked out once per label. */
export function subroutineFacts(label: string): SubFacts {
  const hit = factsCache.get(label);
  if (hit) return hit;
  const facts: SubFacts = { does: [] };
  // Sentences; "(X = the Runner's tags)" and "1 [credit]." stay with theirs
  const sentences = label
    .trim()
    .replace(/\.$/, '')
    .split(/\.\s+(?=[A-Z])/)
    .map(x => x.trim().replace(/\.$/, '').toLowerCase());
  for (let c of sentences) {
    let m: RegExpMatchArray | null;
    // A trace (10.8.6): its "If successful, ..." sentence is what `does` holds
    if ((m = c.match(/^trace\[(\d+)\]$/))) {
      facts.trace = { base: Number(m[1]) };
      continue;
    }
    if (facts.trace && (m = c.match(/^if successful, (.*)$/))) c = m[1];
    if ((m = c.match(new RegExp(`^if this ice is an? ${ICE_TYPE}, (.*)$`)))) {
      facts.when = { kind: 'iceIs', subtype: m[1] as 'barrier' };
      c = m[2];
    } else if ((m = c.match(/^if the runner is tagged, (.*)$/))) {
      facts.when = { kind: 'runnerTagsAtLeast', n: 1 };
      c = m[1];
    }
    if ((m = c.match(/^do (\d+) net damage if the runner has at least (\d+) tags$/))) {
      facts.when = { kind: 'runnerTagsAtLeast', n: Number(m[2]) };
      facts.does.push({ kind: 'damage', type: 'net', n: Number(m[1]) });
      continue;
    }
    if ((m = c.match(/^end the run unless the runner suffers (\d+) net damage$/))) {
      facts.does.push({ kind: 'endRun' });
      facts.unless = { netDamage: Number(m[1]) };
      continue;
    }
    if ((m = c.match(/^(.*?) unless (?:the runner pays|they pay) (\d+) (?:credits?|\[credit\])$/))) {
      facts.does.push(...clauseEffects(m[1]));
      facts.unless = { credits: Number(m[2]) };
      continue;
    }
    // Thunderbolt Armaments' granted subroutine: "End the run unless the Runner trashes 1 of their installed cards."
    if ((m = c.match(/^(.*?) unless the runner trashes 1 of their installed cards$/))) {
      facts.does.push(...clauseEffects(m[1]));
      facts.unless = { trashInstalled: true };
      continue;
    }
    // Pulse: "End the run unless the Runner spends [click]."
    if ((m = c.match(/^(.*?) unless the runner spends \[click\]$/))) {
      facts.does.push(...clauseEffects(m[1]));
      facts.unless = { clicks: 1 };
      continue;
    }
    if ((m = c.match(/^(.*?) unless the runner jacks out$/))) {
      facts.does.push(...clauseEffects(m[1]));
      facts.unless = { jackOut: true };
      continue;
    }
    if ((m = c.match(/^(.*?) or end the run$/))) {
      facts.does.push(...clauseEffects(m[1]));
      facts.orEndRun = true;
      continue;
    }
    facts.does.push(...clauseEffects(c));
  }
  factsCache.set(label, facts);
  return facts;
}
/**
 * Worth to the Runner of spending `credits` now, on the credit slide its
 * board score uses, and the step the spend takes on the damage clock when a certain hit can be paid off (Measured
 * Response's 8: credits are then life). `grip`: the grip the Runner holds when the spend is done (the walk's end
 * grip), so the walk's damage step (damageWorth, at the question's credits) and this credit step add up to the clock's
 * whole move. A gain is priced on the board after it (creditCost on the shifted board, as walkWorth's payoff).
 */
export function creditCost(state: GameState, credits: number, grip = state.runner.grip.length): number {
  if (credits <= 0) return 0;
  const have = state.runner.credits;
  const need = creditNeed(state, 'runner', 'runner');
  return creditSlide(have, need) - creditSlide(have - credits, need) + creditClock(state, have - credits, have, grip);
}
/**
 * The damage clock's step between two credit counts (the V18 owner flatlineOdds read at both, as damageWorth reads it
 * across the grip: corpTurn off, lifeGrip without draws, the clicks left as credits for the pay-off), computed only when
 * a certain hit on the board can be paid off (payableHit); 0 on every other board.
 */
function creditClock(state: GameState, from: number, to: number, grip: number): number {
  if (!payableHit(state)) return 0;
  const back = drawBackClicks(state);
  const g = lifeGrip(state, grip, false);
  return flatlineWorth(state) * (flatlineOdds(state, g, false, { credits: from + back }) - flatlineOdds(state, g, false, { credits: to + back }));
}
/** Worth to the Runner of gaining `credits`: creditCost on the board after the gain (the slide and the clock read upward). */
export const gainWorth = (state: GameState, credits: number): number => creditCost({ ...state, runner: { ...state.runner, credits: state.runner.credits + credits } }, credits);
/**
 * Inside the Corp's hold count (its keep reads these rows through the walk's ice prices) and the tag clock, a subroutine's
 * Corp gain or draw is its flat entry: the credit owner's need is the Corp's keep there, which would ask the count again
 * (the shape of tagLoss's trash cost, evaluate.ts: read outside, the credits' need re-enters the keep's own hold count).
 */
const subFlat = (): boolean => pricing().countingHold || pricing().pricingTagLoss;
/**
 * What `n` credits a subroutine gives the Corp cost the Runner: the Corp's credit owner (V1, creditsLessCost read upward, as
 * the walk's end board prices the Corp's money moved, walkWorth.ts) in the pricing frame's view; `rate` a credit inside
 * the hold count and the tag clock (subFlat).
 */
function corpGainPrice(state: GameState, n: number, rate: number): number {
  if (n <= 0) return 0;
  return subFlat() ? rate * n : -creditsLessCost(state, 'corp', actingSide() ?? 'runner', -n);
}
/** `n` cards a subroutine lets the Corp draw: the card owner (V4, cardRate, drawn now); `flat` inside the hold count and the tag clock (subFlat). */
const corpDrawPrice = (state: GameState, n: number, flat: number): number => (subFlat() ? flat : n * corpDrawRate(state));
/**
 * The Corp's deck average card the draw rows read (cardRate, 'now'): once per decision, on the decision's own board (the
 * anchor's root) when this board is from its game, so the boards of a walk or a look-ahead don't each price the deck.
 */
function corpDrawRate(state: GameState): number {
  const root = pricing().anchor?.root;
  const at = root && root.id === state.id ? root : state;
  return memo(at, 'subDrawRate', () => cardRate(at, 'corp', 'now'));
}
/** traceMatch (walk/traversal.ts) on this board: the Corp's credits and the Runner's link now. */
export const traceNeed = (state: GameState, base: number): number => traceMatch(base, availableCredits(state, 'corp'), linkValue(state));
/** Credits spent on a run, in the run prices' units (the credit slide). */
export const spendCost = (state: GameState, credits: number, grip?: number): number => creditCost(state, credits, grip);
/** A click spent on a run, in the run prices' units. */
export const runClick = (state?: GameState): number => (state ? clickPrice(state, 'runner', 'runner') : clickRate());
/** A tag taken: the cheaper of clearing it (a click and 2 credits) and what it costs to keep it; `n` tags given at once (the owner's difference for n). */
export function tagCost(state: GameState, n = 1): number {
  return memo(state, `tagCost:${n}`, () => tagsCost(state, n));
}
function tagsCost(state: GameState, n: number): number {
  // A run still to start takes its click first (what's left to clear the tag with)
  const s = !state.activeRun ? { ...state, runner: { ...state.runner, clicks: state.runner.clicks - 1 } } : state;
  // The clock's loss is kept on the original board (keyed with the copy's clicks), so a copy per call costs no re-pricing
  const home = s === state ? undefined : state;
  return tagTaken(s, home, n); // both priced as given (plan.tagTrashNow)
}
/** One installed Runner card trashed by a subroutine: its install cost and the time to replace it, at most 8 (read by trashedCardCost and cheapestRigCard). */
export const rigCardTrashCost = (card: CardInstance): number => Math.min(P(K.trashedCardCap), (cardDef(card).cost ?? 0) + clickRate() + P(K.trashedCardReplace));
/**
 * An installed Runner card added to the grip (Lethe): a reinstall, not a loss, a share of the card the Corp would trash
 * (entry subToGrip, round-0 0.5) and its click at clickRate. The one price of a bounced card: SUB_ROWS' toGrip row and
 * the walk's end board (walkWorth.ts endParts) both read it. Kept: the rig-wide card, not the known one (a coverage
 * delta would price the known one).
 */
export const bouncedCardPrice = (state: GameState): number => P(K.subToGrip) * trashedCardCost(state) + clickRate();
/**
 * "... unless the Runner pays N": the Runner's choice, the cheaper of paying (creditCost) and letting `rest` resolve,
 * `rest` where it can't pay (rule 1.16.10). Read by the paysOr subroutine row and the Corp's card plans for the same
 * choice (cardPlans.ts Public Trail, Measured Response).
 */
export function paysOrPrice(state: GameState, n: number, rest: number): number {
  return state.runner.credits >= n ? Math.min(creditCost(state, n), rest) : rest;
}
/**
 * An installed card the Corp gets to trash: the Runner's best of the cards `what` can hit (trashHits; every card by
 * default), each at the more of its install proxy (rigCardTrashCost: install cost and the time to replace it) and the
 * breaker coverage the rig loses with it (evaluate.ts coverageLost); 0 with none to hit.
 * A named loop-cut copy of the rig owner's loss (evaluate.ts rigCardLost, which the Corp's Retribution and Trust
 * Operation read): it shares that owner's coverage part, but prices the card's own term and the board plans by the proxy,
 * since those read Botulus's formula, whose host ice's trash subroutine prices this, so the owner's full loss loops here.
 */
export function trashedCardCost(state: GameState, what: Effect<'trashInstalled'>['what'] = 'card'): number {
  const rig = [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources].filter(c => trashHits(c, what));
  if (rig.length === 0) return 0;
  // Once per board and `what`: every trash row, the tag clock's punisher and the walk's breaker ask it on the same board
  return memo(state, `trashedCardCost:${what}`, () => {
    const coverage = rig.some(c => state.runner.rig.programs.includes(c)) ? coverageWorth(state, state.runner.rig.programs) : 0;
    return Math.max(...rig.map(c => Math.max(rigCardTrashCost(c), coverageLost(state, c, coverage))));
  });
}
/**
 * What getting past one piece of ice costs the Runner, as two numbers (the owner of "cost to get
 * past one ice", docs/ai-priced-quantities.md): `credits`, the credits it pays (the only part a budget compares with its
 * credits), and `value`, the rest in credits' worth (subroutines let through, a bioroid's clicks, counters and cards a
 * break spends), priced once. The way past is the cheapest in total. BLOCK in both: no way past.
 */
export interface IcePrice {
  credits: number;
  value: number;
  /** Cards the Runner loses to the damage it lets resolve on the way past (for what a steal's damage meets after it); 0 when broken. */
  damage?: number;
  /** The part of `value` that is that damage's price, for a reader that prices all of a run's damage together (unseenIce.ts). */
  damageValue?: number;
  /** When the tank is the cheaper way past: the cheapest way that lets no damage through (break it), for a run whose tanks together are more damage than the grip. */
  noDamage?: IcePrice;
  /** The way past is a trasher's (iceCosts.ts iceTrashOn): no subroutine resolves, and a bioroid takes no clicks. */
  trash?: true;
}
export const BLOCKED: IcePrice = { credits: BLOCK, value: BLOCK };
export const total = (p: IcePrice): number => p.credits + p.value;
export const cheaper = (a: IcePrice, b: IcePrice): IcePrice => (total(b) < total(a) ? b : a);
/**
 * Cards a subroutine's damage takes from the grip when it resolves (net, meat or core; Vicsek's X is the Runner's tags),
 * with `tags` the Runner's tags by then (Doomscroll: "Do 2 net damage if the Runner has at least 2 tags", after its own
 * tag; Jaguarundi's "if the Runner is tagged"). Read from the facts. "End the run unless the Runner suffers N net
 * damage": a tank takes the damage (the run going on is why it tanks). A nested cost (rule 1.16.11b: the instructions
 * resolve unless the cost is paid): "unless the Runner pays M" is counted only when the Runner's
 * `credits` are below M (the test its price uses), "unless the Runner jacks out" always (to get in, it must be taken;
 * tankDamage reads it as chosen); any other "unless" (Thunderbolt's trash) reads 0.
 */
export function subroutineDamage(f: SubFacts, tags: number, credits: number): number {
  if (f.when?.kind === 'runnerTagsAtLeast' && tags < f.when.n) return 0;
  if (f.unless?.netDamage !== undefined) return f.unless.netDamage;
  if (f.unless?.credits !== undefined ? credits >= f.unless.credits : f.unless && !f.unless.jackOut) return 0;
  const d = f.does.find(e => e.kind === 'damage');
  return !d ? 0 : d.n === 'runnerTags' ? tags : d.n;
}
/**
 * The tags a subroutine gives, printed numbers only (kept: Vicsek's X gives 0 here); "unless the Runner pays M" read as
 * subroutineDamage reads it (none where the Runner's `credits` cover M), any other "unless" not read.
 */
const subroutineTags = (f: SubFacts, credits: number): number => {
  const t = f.does.find(e => e.kind === 'tags');
  if (f.unless?.credits !== undefined && credits >= f.unless.credits) return 0;
  return t && t.n !== 'runnerTags' ? t.n : 0;
};
/**
 * The damage letting these subroutines resolve does, one at a time in printed order (rule 9.8.7b) with the tags given on
 * the way, and the first one (by index `i`) at which the total is more than the grip: the tank can't get through
 * (10.4.4). The owner of "can the tank get through": the run's price (plainIcePrice) and the encounter's break choice
 * (runner/run.ts) both read it.
 *
 * `flatline`: the first subroutine at which the damage the Runner cannot refuse is more than
 * the grip, the Runner flatlined (rules 1.7.2b, 10.4.4). Not `lethal` where the damage is the Runner's choice: "end the
 * run unless the Runner suffers N net damage" (Semak-samun) or "N net damage unless the Runner jacks out" (Lionsmane)
 * more than the grip ends the run instead, and no subroutine after it resolves. Not from a BLOCK either: an end-the-run subroutine is no flatline.
 * `tagEnd`: the first "end the run if the Runner is tagged" whose condition the tags given earlier in the encounter meet
 * (Lamplighter: the tag the Runner can't pay off, then the end), so the tank is no way past. Known gap (none in the pool
 * today): a damage subroutine printed after an end-the-run one that will fire still counts, as the walk here does not
 * stop at an end-the-run subroutine.
 */
export function tankDamage(state: GameState, subs: readonly { label: string; i: number }[]): { damage: number; lethal?: number; flatline?: number; tagEnd?: number } {
  const grip = state.runner.grip.length;
  let tags = state.runner.tags;
  let damage = 0;
  let lethal: number | undefined;
  let forced = 0;
  let flatline: number | undefined;
  let tagEnd: number | undefined;
  let ended = false;
  for (const p of [...subs].sort((a, b) => a.i - b.i)) {
    const f = subroutineFacts(p.label);
    const d = subroutineDamage(f, tags, state.runner.credits);
    damage += d;
    // An "end the run if tagged" on the tags given earlier in this encounter (its price row reads only the tags now)
    if (tagEnd === undefined && endRunIf(f, 'runnerTagsAtLeast') && tags >= (first(f, 'endRun').if as { n: number }).n) tagEnd = p.i;
    tags += subroutineTags(f, state.runner.credits);
    if (lethal === undefined && damage > grip) lethal = p.i;
    if (ended || flatline !== undefined) continue;
    if ((f.unless?.netDamage !== undefined || f.unless?.jackOut) && forced + d > grip) ended = true;
    else if ((forced += d) > grip) flatline = p.i;
  }
  return { damage, lethal, flatline, tagEnd };
}
/**
 * The damage these subroutines do to a Runner they stop, one at a time in printed order (9.8.7b), until the run ends: at the
 * first that ends it, at one the Runner answers by ending it (Semak-samun: "end the run unless the Runner suffers N net
 * damage", Lionsmane: "unless the Runner jacks out"), or after one that lets it jack out (Karunā).
 */
export function stopDamage(state: GameState, subs: readonly { label: string; i: number }[]): number {
  let damage = 0;
  for (const p of [...subs].sort((a, b) => a.i - b.i)) {
    const f = subroutineFacts(p.label);
    if (f.unless?.netDamage !== undefined || f.unless?.jackOut || (f.does.some(e => e.kind === 'endRun') && subroutineBlocks(state, p.label))) break;
    damage += subroutineDamage(f, state.runner.tags, state.runner.credits);
    if (f.does.some(e => e.kind === 'mayJackOut')) break;
  }
  return damage;
}
/** The ice's subroutines with what letting each resolve costs (subroutineCost), dearest first: the order hosted counters break them in. */
export function subroutinesDearestFirst(state: GameState, ice: CardInstance): { cost: number; label: string; i: number }[] {
  return plannedSubroutines(state, ice).map((s, i) => ({ cost: subroutineCost(state, s.label, ice), label: s.label, i })).sort((a, b) => b.cost - a.cost);
}
/** The subroutines an ice's encounter is priced on (Botulus breaks the worst for free) and Funhouse's encounter toll. */
export function encounterSubs(state: GameState, ice: CardInstance): { kept: { cost: number; label: string; i: number }[]; funhouse: number } {
  return { kept: subroutinesDearestFirst(state, ice).slice(botulusBreaks(state, ice)), funhouse: encounterToll(state, ice) };
}
/** Funhouse: take a tag or the run ends. Its entry's holdFacts.encounter (the walk reads it too), in this shape only: the run ends unless N tags, no threat line. 0 for any other ice. */
export function encounterToll(state: GameState, ice: CardInstance): number {
  const toll = iceFacts(state, ice)?.encounter;
  return toll?.toll?.endRun && toll.unless?.tags && toll.threatAtLeast === undefined ? toll.unless.tags * tagCost(state) : 0;
}
/**
 * Letting an ice's subroutines resolve (no credits; what they do is value lost): the damage the tank lets through,
 * subroutine by subroutine in printed order (rule 9.8.7b: they resolve 1 at a time in order), with the tags given on the
 * way. Each subroutine's own price tests its damage against the grip as it stands, so Empiricist's 1 net then 2 net on 2
 * cards passed both tests; together they are more damage than the grip, a flatline (10.4.4), and the tank is no way past.
 * BLOCKED where one ends the run or the damage flatlines.
 */
export function tankOf(state: GameState, kept: { cost: number; label: string; i: number }[], funhouse: number): IcePrice {
  const { damage, lethal, tagEnd } = tankDamage(state, kept);
  const tankValue = kept.reduce((sum, p) => sum + p.cost, 0) + funhouse;
  return tankValue === BLOCK || lethal !== undefined || tagEnd !== undefined ? BLOCKED : { credits: 0, value: tankValue, damage, damageValue: damageValueOf(state, kept) };
}
/** What the damage of these subroutines is in their prices, each on its own as the price rules have it: never more than the subroutine's whole price. */
export const damageValueOf = (state: GameState, subs: readonly { cost: number; label: string }[]): number =>
  subs.reduce((sum, p) => {
    const d = subroutineDamage(subroutineFacts(p.label), state.runner.tags, state.runner.credits);
    return d > 0 ? sum + Math.min(p.cost, damageOf(state, d)) : sum;
  }, 0);
/**
 * The way past one rezzed ice with `left` credits to pay from (rule 1.16.1: a cost that can't be paid in full is not
 * paid): its price (runPrices') while the credits cover it, else its tank (tankPrice) where that is a way past and
 * the run's damage (`damage`, with this ice's priced damage in it) stays within the grip (10.4.4); null where neither.
 * The one owner of "pay or let it through", read by the Runner's rest of a run (runRestWorth) and, under the Runner's
 * model, the Corp's steal gate (effectValues.ts passOdds, seenWayIn).
 */
export function payOrTank(state: GameState, ice: CardInstance, price: IcePrice, left: number, damage: number): IcePrice | null {
  if (price.credits <= left) return price;
  const tank = tankPrice(state, ice);
  return total(tank) === BLOCK || damage + (tank.damage ?? 0) - (price.damage ?? 0) > state.runner.grip.length ? null : tank;
}
/** An ice's tank (tankOf on its encounter's subroutines): runRestWorth's way past when a break is more than the bank. */
export function tankPrice(state: GameState, ice: CardInstance): IcePrice {
  const { kept, funhouse } = encounterSubs(state, ice);
  return tankOf(state, kept, funhouse);
}
/** A card's approach toll entry (HoldFacts.approach): what the one collector (walk/tolls.ts) reads, for both sides. */
export const approachFacts = (card: CardInstance): TollFacts | undefined => CARDS[card.cardCode]?.holdFacts?.approach;
/**
 * The Hush gate: the AI entry's facts about an ice's own abilities (holdFacts: its encounter toll, its rez
 * effects, its turn's-end derez, the subtypes chosen as it is rezzed, its threat lines), or none while the ice has lost
 * its abilities but its printed subroutines (Hush; rules 9.1.9a: a lost ability is ignored). Every AI read of an ice's
 * entry facts goes through this one guard, as the engine's reads go through activeIceScript.
 */
export const iceFacts = (state: GameState, ice: CardInstance): HoldFacts | undefined => {
  const facts = CARDS[ice.cardCode]?.holdFacts;
  return facts && !iceHushed(state, ice) ? facts : undefined;
};
/**
 * The Hush gate: a bioroid's "[Lose click]: Break 1 subroutine" is its ability too, gone while it is hushed, and
 * not usable for the rest of a turn Hákarl 1.0 locked bioroid paid abilities (the engine's BIOROID_PAID_LOCKED turn flag).
 */
export const clickBreaks = (state: GameState, ice: CardInstance): boolean => isBioroid(ice) && !iceHushed(state, ice) && !state.turnFlags[BIOROID_PAID_LOCKED] && !ownBreakBlocked(state, ice);
/**
 * The ice's own break ability (the bioroid click break, runnerBreakCost) can't be used now, as the engine's bioroidBreak
 * asks it: the ice's own limit (F2P: only while untagged), or an active card that lets only icebreakers break (NEXT
 * Activation Command, a lockdown, so asked only while one is active: the ice's ability is not an icebreaker's).
 */
const ownBreakBlocked = (state: GameState, ice: CardInstance): boolean => !!activeIceScript(state, ice)?.ownBreakBlocked?.(state, ice) || (!!state.corp.lockdown && !!onlyIcebreakersBlocker(state));
/** Credits the Runner pays a subroutine through the ice's own break ability (F2P), or undefined: none, or blocked now. */
export const selfBreakCredits = (state: GameState, ice: CardInstance): number | undefined =>
  iceScript(ice)?.runnerBreakCost === undefined || ownBreakBlocked(state, ice) ? undefined : activeIceScript(state, ice)?.runnerBreakCost;
