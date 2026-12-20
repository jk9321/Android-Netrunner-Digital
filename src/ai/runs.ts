import { CardInstance, GameState, ServerState, activePrompt, cardDef, findCardAnywhere, getCardDefinition, getCardScript, locateCorpCard, type RdKnownCard } from '../core';
import { runDestination } from '../core/engine/priority';
import type { PromptChoice } from '../core/types/prompts';
import { boostCostOf, breakableTogether, breakBlocker, breakerScript, breakerStrength, grantedBefore, iceScript, iceStrength, iceSubroutines, iceSubtypes, installedIcebreakers, isBioroid, isIcebreaker, encounteredIce, onlyIcebreakersBlocker } from '../core/engine/ice';
import { activeIceScript, iceHushed } from '../core/engine/lostAbilities';
import { BIOROID_PAID_LOCKED, encounterFlag, EncounterFlag, RunFlag, runFlagOf } from '../core/engine/flags';
import { availableCredits, counters, currentMark, stealthCredits, threatLevel, trashCost, turnFlag } from '../core/engine/cardEffects';
import { STEAL_COST_STEP, additionalRunCost, cannotStealOrTrash, stealCost } from '../core/engine/actions/run';
import { linkValue } from '../core/scripts/effects';
import { certainInArchives, findInstalledCorpCard, forgetInHand, hiddenFromRunner, iceAtPosition, isAdvanceable, isAdvanceableCode, runnerRootKinds, seenInHand, sureInHand } from '../core/engine/helpers';
import { rdOddsMarks } from '../core/engine/rdKnowledge';
import { firstsThisTurn } from '../core/engine/triggers';
import { HiddenPool, anyPlacerSeen, archivesAgendaShare, hqMix, onePool, poolAgendas, poolIce, poolTraps, rootAgendaBelief, rootAgendaChance, rootCounts, sureHqCodes, zoneAgendaOdds } from './hiddenPool';
import { advancesFrom, corpNextTurn } from './nextTurnMoney';
import { averagedCardValue, corpCardValue, coverageLost, coverageWorth, tagTaken } from './evaluate';
import { AccessZone, accessDamage, accessHit, agendaOdds, coreDamageWorth, counterWorthOf, damageWorth, drawBackClicks, flatlineOdds, lifeGrip, payableHit, placedBeforeAccess, runnerEffect, stealDamage } from './effectValues';
import { clickPrice, heldWorth } from './handValues';
import { cardRate, clickRate, corpDrawRoom, creditNeed, creditSlide, creditsLessCost, flatlineWorth, memo, pointValue, progress, stealWinWorth, stealWins } from './valueModel';
import { modelling, P, plan, pricing, withPricing } from './pricing';
import { actingSide } from './synergy';
import { CARDS, abilityBreachOf, arrangeInsteadOf, breachAccessOf, countersOneUsePlaces, runnerTurnStartCountersOf, stolenPointsOf } from './cards';
import { counterWorth, countersWorth } from './counterValues';
import type { Subroutine } from '../core/scripts/types';
import type { AccessToll, BoardWhen, FirstIceBypass, HoldFacts, IceFits, RedirectFacts, TollFacts, UseCost } from './cards/types';
import { serverApproachTolls } from './walk/tolls';
import { traceMatch } from './walk/traversal';
import { DRAWS_2, corpDraws, hqEndsRun } from './walk/hq';
import { isCentral, isStealthCard, runCreditKind, successCredits } from './walk/runCredits';
import { K } from './params';

/**
 * What the Runner AI knows about runs. It only reads public information:
 * rezzed ice, rezzed cards and advancement counters. Unrezzed ice and
 * unrezzed root cards are guesses.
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
  // R-261b: Tsakhia's swap on the encounter under way (the engine's encounter switch, rules 9.8.9): each resolves as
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
 * itself as it is rezzed (IceScript.countersOnRez, by the state now: Logjam), none while it has lost its abilities (Hush).
 */
export function asRezzed(state: GameState, ice: CardInstance, counters?: number): CardInstance {
  if (ice.isRezzed && counters === undefined) return ice;
  const onRez = ice.isRezzed ? 0 : (activeIceScript(state, ice)?.countersOnRez?.(state, ice) ?? 0);
  return { ...ice, isRezzed: true, advancementCounters: (counters ?? ice.advancementCounters) + onRez };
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
const runFactsOf = (code: string | null | undefined) => (code ? CARDS[code]?.runFacts : undefined);
const keywordRes = new WeakMap<string[], RegExp>();
/** The ice fits the card's ability (IceFits): `types` its subtypes when the caller has them. */
function fitsIce(state: GameState, ice: CardInstance, fits: IceFits | undefined, types?: string[]): boolean {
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
const meets = (state: GameState, when: BoardWhen | undefined): boolean =>
  !when || ((when.threatAtLeast === undefined || threatLevel(state) >= when.threatAtLeast) && (when.corpCreditsAtLeast === undefined || state.corp.credits >= when.corpCreditsAtLeast));
/** The engine's flag name of a once-a-run or once-a-turn use (UseCost.once) for this card. */
const onceFlag = (flag: string, card: CardInstance): string => flag.replace('<instance>', card.instanceId);
/** The use's once-a-run or once-a-turn flag is not set yet. */
const onceFree = (state: GameState, card: CardInstance, once: UseCost['once']): boolean =>
  !once || (once.per === 'run' ? !state.activeRun?.runFlags?.[onceFlag(once.flag, card)] : turnFlag(state, onceFlag(once.flag, card)) === 0);

/** The Runner's trojans of one kind (Botulus, Tranquilizer) hosted on this ice. */
export function hostedTrojans(state: GameState, ice: CardInstance, code: string): CardInstance[] {
  return state.runner.rig.programs.filter(c => c.cardCode === code && c.hostedOnId === ice.instanceId);
}

/** A server the Runner has a reason to run now: a central, or a remote with a card in its root (where a trojan meets its host again). */
export const runTargetNow = (server: ServerState): boolean => !server.isRemote || server.root.length > 0;

/** The Runner's next turn has not formally begun (5.7.1d): the Corp's turn, or the window before the Runner's (5.7.1b). */
export const runnerTurnToBegin = (state: GameState): boolean => state.activePlayer === 'corp' || state.turnStep?.kind === 'runner_turn_start';

/**
 * Subroutines hosted counters break on this ice for free (Botulus): the counters its entry's holdFacts.breaksHostSubroutine
 * names (the walk reads it too), none on ice only a fracter may break (Semak-samun; rules 1.2.2, 9.8.5; R-11). On the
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
 * is on, so Mycoweb's "another rezzed code gate" leaves its own host out (R-10c; without it, every rezzed
 * ice of the type lends).
 */
export function subroutineCost(state: GameState, label: string, host?: CardInstance): number {
  return knownSubroutineCost(state, label, host) ?? P(K.subUnknown);
}

/**
 * Damage the Runner takes in its own run, priced by the Runner on its own turn (RUNNER-DAMAGE-NO-DRAWBACK,
 * RM-DRAWBACK-RUN-START): damageWorth's draw-back input, whether the run is under way or being chosen (the clicks it
 * will have left after the run's own click; drawBackClicks). The Corp's view of the same subroutine leaves it off.
 */
const ownRun = (state: GameState): boolean => state.activePlayer === 'runner' && actingSide() === 'runner';

/** The prices' damage test (`n > grip`, 10.4.4): below it damageWorth is finite (a flatline is flatlineWorth, not BLOCK). */
const lethal = (state: GameState, n: number) => n > state.runner.grip.length;
const never = () => false;
const always = () => true;

/**
 * A subroutine's price, chosen from its facts (subroutineFacts, the one reader of a subroutine's text; tracker
 * R-10b). A row prices the facts its `fits` accepts, with the price's own condition for BLOCK (`blocks` is true exactly
 * when the price is BLOCK on the same board, so "does it end the run" is asked without a worth; tests/subroutineFacts).
 * The rows are keyed by the facts, not ordered: every pool label fits exactly one row, the one whose `for` names it
 * (tests/subroutinePrices.test.ts), so a new card's label fails there instead of landing on a row written for another;
 * a label no row fits is priced 2 and never blocks. A "kept" row keeps a price known to be wrong, with its tracker row.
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
const damageOf = (state: GameState, n: number) => (n > state.runner.grip.length ? BLOCK : damageWorth(state, n, ownRun(state), undefined, true));
const innerPrice = (state: GameState, sel: SubSelection) => (sel.inner ? sel.inner.row.price(state, sel.inner) : undefined);
const innerBlocks = (state: GameState, sel: SubSelection) => !!sel.inner && sel.inner.row.blocks(state, sel.inner);
/** "If this ice is a ..." is not read (kept: tracker R-126, Lycian Multi-Munition). */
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
/** An install's price, and row trashType's with no card of the type (the old chain's NEXT to its "install" pattern, which "installed" met; kept: R-125). */
const install = (): number => P(K.subInstall);
// The Corp's own effects the rows price, by their text (the facts' corpSide). kept (R-125): a rez and an advancement counter priced as installs.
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
  // it can survive it (else the run ends): priced as that damage (RM-SUBDAMAGE-TEXT)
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
  // per subroutine can't see; tankDamage, which walks them in order, can (kept: tracker R-127)
  coreDamage: {
    for: ['Do 1 core damage.', 'If the Runner is tagged, do 1 core damage.', 'Do 2 core damage.'],
    fits: f => (!f.when || f.when.kind === 'runnerTagsAtLeast') && !f.unless && !f.orEndRun && f.does.length === 1 && f.does[0].kind === 'damage' && f.does[0].type === 'core' && numeric(f.does[0].n),
    price: (state, sel) => {
      const n = nOf(sel.facts, 'damage') as number;
      return n > state.runner.grip.length ? BLOCK : n * coreDamageWorth(state) + damageWorth(state, n, false, undefined, true);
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
  // Ballista, Biawak: the Corp's choice (kept: priced on the programs count whatever the card trashes, tracker R-128)
  orEndRun: { for: ['Trash 1 installed program or end the run.', 'Trash 1 installed resource or end the run.'], fits: f => !!f.orEndRun && !f.when && !f.unless && f.does.length === 1 && f.does[0].kind === 'trashInstalled', price: state => (state.runner.rig.programs.length > 0 ? P(K.subOrEndRun) : BLOCK), blocks: state => state.runner.rig.programs.length === 0 },
  // Diviner: half the time it ends the run (kept: its damage not priced, tracker R-10g)
  diviner: { for: ['Do 1 net damage. If the trashed card has an odd cost, end the run.'], fits: f => plain(f, 'damage', 'endRun') && first(f, 'endRun').if?.kind === 'trashedOddCost', price: state => (state.runner.grip.length <= 1 ? BLOCK : P(K.subDiviner)), blocks: state => state.runner.grip.length <= 1 },
  // Whitespace: the price's look-ahead (the 3 credits its first subroutine takes) against the card's "n or less"
  endRunIfPoor: { for: ['If the Runner has 6 credits or less, end the run.'], fits: f => endRunIf(f, 'runnerCreditsAtMost'), price: (state, sel) => (state.runner.credits - 3 <= condOf<'runnerCreditsAtMost'>(sel).n ? BLOCK : 0), blocks: (state, sel) => state.runner.credits - 3 <= condOf<'runnerCreditsAtMost'>(sel).n },
  // Liberation conditions
  endRunIfCorpRicher: { for: ['End the run if you have more credits than the Runner.'], fits: f => endRunIf(f, 'corpCreditsMoreThanRunner'), price: state => (state.corp.credits > state.runner.credits ? BLOCK : 1), blocks: state => state.corp.credits > state.runner.credits }, // Valentão
  endRunIfHqBigger: { for: ['End the run if there are more cards in HQ than in the grip.'], fits: f => endRunIf(f, 'hqMoreThanGrip'), price: (state, sel, host) => (hqBigger(state, sel, host) ? BLOCK : 0), blocks: (state, sel, host) => hqBigger(state, sel, host) }, // Piranhas
  boto: { for: ['You may trash 1 card from HQ to end the run.'], fits: f => plain(f, 'corpMayTrashHqToEndRun'), price: state => (state.corp.hq.length > 0 ? BLOCK : 0), blocks: state => state.corp.hq.length > 0 },
  endRun: { for: ['End the run.', 'End the run', 'Gain 1 [credit]. End the run.', 'Gain 2 [credit]. End the run.', 'If this ice is a barrier, gain 1 [credit] and end the run.'], fits: f => iceWhen(f) && f.does.some(e => e.kind === 'endRun' && !e.if) && f.does.every(e => (e.kind === 'endRun' && !e.if) || e.kind === 'corpGainsCredits'), price: () => BLOCK, blocks: always },
  // Thunderbolt Armaments' granted subroutine (kept: the Runner's trash not read, tracker R-132)
  endRunUnlessTrash: { for: ['End the run unless the Runner trashes 1 of their installed cards.'], fits: f => !!f.unless?.trashInstalled && !f.when && plain({ does: f.does }, 'endRun'), price: () => BLOCK, blocks: always },
  // Net or meat damage; Karunā's jack out, Empiricist's tag (kept: not priced, tracker R-133) and Stick and Poke's draw ride along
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
  // kept: "Gain 1 credit." 0.3 and Flywheel's "Gain 1 [credit]. You may draw 1 card." 0.8 (a credit and maybe a card) differ by wording alone (tracker R-135)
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
const gainWorth = (state: GameState, credits: number): number => creditCost({ ...state, runner: { ...state.runner, credits: state.runner.credits + credits } }, credits);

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

/** A tag taken (Jeff's rule): the cheaper of clearing it (a click and 2 credits) and what it costs to keep it; `n` tags given at once (the owner's difference for n). */
export function tagCost(state: GameState, n = 1): number {
  // A run still to start takes its click first (what's left to clear the tag with)
  const s = !state.activeRun ? { ...state, runner: { ...state.runner, clicks: state.runner.clicks - 1 } } : state;
  // The clock's loss is kept on the original board (keyed with the copy's clicks), so a copy per call costs no re-pricing
  const home = s === state ? undefined : state;
  return tagTaken(s, home, n); // both priced as given (plan.tagTrashNow)
}

/** One installed Runner card trashed by a subroutine: its install cost and the time to replace it, at most 8 (read by trashedCardCost and cheapestRigCard). */
const rigCardTrashCost = (card: CardInstance): number => Math.min(P(K.trashedCardCap), (cardDef(card).cost ?? 0) + clickRate() + P(K.trashedCardReplace));

/**
 * An installed Runner card added to the grip (Lethe): a reinstall, not a loss, a share of the card the Corp would trash
 * (entry subToGrip, round-0 0.5) and its click at clickRate (R-254 rev 2). The one price of a bounced card (R-253 item 7):
 * SUB_ROWS' toGrip row and the walk's end board (walkWorth.ts endParts) both read it. Kept: the rig-wide card, not the
 * known one, until R-257 (coverage delta).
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

export interface BreakPlan {
  breaker: CardInstance;
  /** Credits paid to break every subroutine in `indices`, boosts included: real credits, the only part checked against the Runner's credits. */
  credits: number;
  /**
   * What the plan costs besides credits, in credits' worth (RUNNER-BUDGET-UNITS): counters spent (Lobisomem's power
   * counter, Audrey's and Hantu's virus counters), cards discarded (Audrey) and the breaker trashed (Mayfly). Priced
   * once, never compared with the credits the Runner has.
   */
  value: number;
  boostsNeeded: number;
  /** Boost with the breaker's card ability (Hantu's virus counters) instead of BOOST_BREAKER. */
  boostByAbility?: boolean;
  /** Break with the card's ability instead of BREAK_SUBROUTINE (Lobisomem on barriers, Banner). */
  breakByAbility?: boolean;
  /** R-261a: which of the card's abilities breaks, when it has another (Matryoshka's second; its first hosts a copy). */
  abilityIndex?: number;
}

/**
 * A plan whose value reads an owner (counterWorth, damageWorth), priced on its first read and kept: the walk's plans
 * (corp/hold.ts planFor) spend the plan's quantities and never read its value, and damageWorth's card (cardRate) is
 * dear on every board the walk asks (R-253, co-read C3: the Corp's time on hold-heavy deals). It is priced as if
 * read when the plan was made: on that board (boards are not changed after: RULE-NO-MUTATE-AFTER-LEGALITY) and in
 * that pricing frame (the asker's view of the Runner's cards: a read outside the frame would price another view). The
 * spends are the Runner's choice (R-253 C1), so their worth reads the Runner's table as that frame's decision sees it
 * (modelling: a Corp frame's plan choice reads published.runner, learned round 1 part 1 review R1); the credits stay the
 * asker's.
 */
const valueOnRead = (made: Omit<BreakPlan, 'value'>, worth: () => number): BreakPlan => {
  const frame = pricing();
  let v: number | undefined;
  const runners = (): number => modelling('runner', worth);
  const read = (): number => (v ??= pricing() === frame ? runners() : withPricing(frame, runners));
  return Object.defineProperty(made, 'value', { get: read, enumerable: true }) as BreakPlan;
};

/** A break plan's whole price: its credits and the rest of what it spends, in credits' worth. */
export const planCost = (plan: BreakPlan): number => plan.credits + plan.value;

/**
 * R-253: a plan's spends are the Runner's choice, so each is priced as the Runner prices it, in every frame (brief rev 2
 * C1): a counter at counterWorth (the walk's end price of a spent counter, walkWorth.ts endParts), Audrey's discards at
 * damageWorth on their number (the walk's damageMark: discards and damage are one quantity, cards lost). The draw-back:
 * in a run, the Runner's own turn (damageMark's flag); with none, the plan stands for the Runner's run on its own turn
 * (the Corp co-read). On the Corp's turn the flag is inert: drawBackClicks is 0 when the Runner is not the active player
 * (effectValues.ts), so a discard reads about the flatline clock's step there (tests/rd253CountFirst, C1 follow-up 1).
 */
const discardDrawBack = (state: GameState): boolean => (state.activeRun ? state.activePlayer === 'runner' : true);

/**
 * Credits for `boosts` strength boosts: none cost nothing, also for a breaker that cannot boost (Slap Vandal, Umbrella:
 * boostCost Infinity, where 0 * Infinity was NaN and made the Corp's whole board value NaN, issue #47).
 */
function boostCredits(state: GameState, breaker: CardInstance, boosts: number): number {
  return boosts > 0 ? boosts * boostCostOf(state, breaker) : 0;
}

/**
 * Credits the Runner can spend on a run it is planning, on its ice: what it can spend
 * now, plus, before the run starts, the credits on cards that pay only
 * during runs (Methuselah, Touchstone), which availableCredits leaves out then: on a run on `server` (when given) not
 * a central, not those that pay only during runs on central servers (Cezve; runCreditKind's rule), and not those that
 * pay only once the run is successful (Fencer Fueno, runCreditKind's `success`: no ice is met after 6.9.5a; the access's
 * money adds them, accessCredits). Not read here (a named approximation): the bad publicity
 * fund (6.9.1b) and the money a run brings as it begins (Side Hustle; hold.ts runBegins owns it), which the walk reads.
 */
export function runBudget(state: GameState, server?: string): number {
  const now = availableCredits(state, 'runner');
  if (state.activeRun) return now;
  const rig = [...state.runner.rig.hardware, ...state.runner.rig.programs, ...state.runner.rig.resources];
  const central = server === undefined || isCentral(server);
  return now + rig.filter(c => {
    const script = getCardScript(c.cardCode);
    return script?.paysDuringRuns && (central || !script.paysDuringCentralRunsOnly) && runCreditKind(c, central) !== 'success';
  }).reduce((n, c) => n + counters(c, 'credit'), 0);
}

/**
 * Credits from stealth cards the Runner can spend on a run: during one, those that pay `card`'s stealth-only ability (the
 * engine's abilityPurpose for it, so a program's take the program-only stealth payers too: Trickster Taka, Mantle, rules
 * 1.10.4b), or with no card those that pay any stealth cost; before it starts, what its stealth cards hold.
 */
export function runStealthCredits(state: GameState, card?: CardInstance): number {
  if (state.activeRun) return stealthCredits(state, card);
  const rig = [...state.runner.rig.hardware, ...state.runner.rig.programs, ...state.runner.rig.resources];
  return rig.filter(isStealthCard).reduce((n, c) => n + counters(c, 'credit'), 0);
}

/**
 * What a break plan spends besides credits, as quantities (the hold count's walk shares them along a server;
 * their worth stays in BreakPlan.value): the counters of which card, grip cards, Mayfly's trash, a once
 * per run use, stealth credits.
 */
export interface PlanSpends {
  counters?: { cardId: string; kind: 'virus' | 'power'; n: number };
  gripCards?: number;
  /** The breaker is trashed when the run ends (Mayfly). */
  trashesBreaker?: true;
  /** A run flag the plan sets (Pressure Spike's +9, once per run). */
  oncePerRun?: string;
  /** Credits that must come from stealth cards (Corsair's strength lowering). */
  stealthCredits?: number;
  /**
   * R-232: `n` counters of the lowering cards (`cards`, rig order, pooled) spent to lower the ice before the plan
   * (Leech); only under PlanView.lowers. Apart from `counters` (the breaker's own).
   */
  lowers?: { cards: string[]; n: number };
}

/**
 * The cheapest installed icebreaker that can break the given subroutines of
 * this ice, counting strength boosts already bought this encounter: the first of
 * breakPlans' list with the least planCost.
 */
export function bestBreakPlan(state: GameState, ice: CardInstance, subCount: number): BreakPlan | null {
  let best: BreakPlan | null = null;
  for (const { plan } of breakPlans(state, ice, subCount)) if (!best || planCost(plan) < planCost(best)) best = plan;
  return best;
}

/**
 * The asker's view for breakPlans (one owner, two views: the Runner's prices and the hold count read the same plans).
 * `gripCards`: the cards the asker assumes the Runner can come to hold this turn, which bounds a plan's discards
 * (Audrey v2); left out, the grip now. The hold count's walk passes the grip's and the stack's sizes (two public counts,
 * rule 10.2.2a: no card of either is read) and checks the grip itself as it spends (Walk.usable), so a draw before the
 * run (5.2.7c) can pay for the discard.
 */
export interface PlanView {
  gripCards?: number;
  /**
   * R-232: the lowering cards (runFacts.lowerPerCounter: Leech) the asker lets a plan spend,
   * by instance id in rig order, the counters they could spend together and the strength one counter takes off. Only the
   * walk's askers pass it (hold.ts planFor, runner/walkTranslate.ts planOf): the walk carries the counters as quantities
   * and the Runner's end board prices them at counterWorth; bestBreakPlan passes none, so the live
   * prices do not move. With it, each breaker's plans are also worked out at the ice lowered by k counters, k up to the
   * counters and the breaker's shortfall, each variant kept unless another of the same breaker and kind dominates it.
   */
  lowers?: { cards: string[]; counters: number; strength: number };
  /**
   * R-261a: the faceup hosted copies each copy-breaker holds (BreakerFacts.breakByHostedCopy: Matryoshka), by instance
   * id, as the asker counts them: the walk's start (a fresh turn turns them all faceup, rules 5.7.1). Left out, the board's.
   */
  copies?: Map<string, number>;
  /**
   * R-261a: the plans are for a run not yet begun (the walk's next turn, or the rest of this one), so the run under way's
   * break limits (Hafrún's flag, Unsmiling Tsarevna's) are not read; left out, the board's run is.
   */
  nextRun?: true;
}

/**
 * R-261a: how many of the ice's open subroutines `breaker` may break in an encounter with it in this run (the engine's
 * breakableTogether: a blocker's 0, a limit's count), or Infinity where nothing stops it breaking them all.
 */
export function breakRoom(state: GameState, ice: CardInstance, breaker: CardInstance | null): number {
  // An ice with no break limit of its own: all of them, or none while the card is stopped (breakableTogether's own
  // answer, read without listing the subroutines: this is on breakPlans' hot path). Hush only takes abilities away, so
  // the printed script answers first; breakBlocker is asked only where it can stop the card (a printed fracters-only
  // ice, a breaker's run flag, which needs a run, or a Corp card's lock on a bioroid, which holds outside a run too:
  // Trieste Model Bioroids' chosen ice, or a lockdown's that only icebreakers break, which holds until the Corp's next
  // turn begins: NEXT Activation Command, rules 3.5.1c)
  const printed = iceScript(ice);
  if (!printed?.breakRestriction || !activeIceScript(state, ice)?.breakRestriction) {
    const asked = printed?.fracterOnly || (breaker && (state.activeRun || isBioroid(ice))) || (state.corp.lockdown && !(breaker && isIcebreaker(breaker)));
    return asked && breakBlocker(state, ice, breaker) ? 0 : Infinity;
  }
  const room = breakableTogether(state, ice, breaker).length;
  const enc = state.activeRun?.encounter?.iceId === ice.instanceId ? state.activeRun.encounter : null;
  const open = enc ? enc.broken.filter(b => !b).length : iceSubroutines(state, ice).length;
  return room < open ? room : Infinity;
}

/** A copy-breaker's faceup hosted copies on the board (the engine turns a used one facedown, its `facedown` token). */
const faceupCopies = (breaker: CardInstance): number => (breaker.hostedCards ?? []).filter(h => h.cardCode === breaker.cardCode && !h.tokens?.facedown).length;

/**
 * PlanView.lowers for a rig (in the walk's order: programs, hardware, resources) with each card's virus counters
 * as the asker counts them (the walk's start, or the board as it stands): the cards whose entry has
 * runFacts.lowerPerCounter, one strength (the first card's; Leech is the only one). Undefined with no such card.
 */
export function lowerView(rig: CardInstance[], virus: (c: CardInstance, i: number) => number): PlanView['lowers'] {
  const cards = rig.flatMap((c, i) => {
    const f = runFactsOf(c.cardCode)?.lowerPerCounter;
    return f ? [{ c, i, strength: f.strength }] : [];
  });
  if (!cards.length) return undefined;
  const strength = cards[0].strength;
  const same = cards.filter(x => x.strength === strength);
  return { cards: same.map(x => x.c.instanceId), counters: same.reduce((n, x) => n + virus(x.c, x.i), 0), strength };
}

/**
 * Every installed icebreaker's plan for breaking `subCount` subroutines of this ice (one per breaker, two for Pressure
 * Spike at threat 4: its +9 and its plain boosts), in rig order, each with what it spends besides credits. The owner of
 * "cost to get past one ice" by breaker; bestBreakPlan reads it (the walk picks among the plans,
 * as one plan per ice can spend a counter the ice further in needs).
 */
export function breakPlans(state: GameState, ice: CardInstance, subCount: number, view: PlanView = {}): { plan: BreakPlan; spends: PlanSpends }[] {
  if (subCount === 0) return [];
  const types = iceSubtypes(ice, state);
  const iceStr = iceStrength(state, ice);
  const plans: { plan: BreakPlan; spends: PlanSpends }[] = [];
  const low = view.lowers;
  // R-261a: the engine's break limits for an encounter with this ice in this run (breakableTogether: Hafrún's, Unsmiling
  // Tsarevna's, Hammer's), read ahead of the encounter; a run not yet begun has none of this run's
  const limits = view.nextRun && state.activeRun ? { ...state, activeRun: null } : state;
  for (const breaker of installedIcebreakers(state)) {
    // Banner's use breaks nothing (its subroutines cannot end the run), so no break limit applies to it
    if (subCount > breakRoom(limits, ice, breaker) && !runFactsOf(breaker.cardCode)?.breaker?.noEndRun) continue;
    const base = plansAt(state, ice, breaker, types, iceStr, subCount, view);
    const per = low && low.counters > 0 && low.strength > 0 ? low.strength : 0;
    const most = per ? Math.min(low!.counters, Math.ceil((iceStr - breakerStrength(state, breaker)) / per)) : 0;
    if (most <= 0) {
      plans.push(...base);
      continue;
    }
    // The variants at the ice lowered by k counters, kept unless dominated within their kind
    const all = base.map(p => ({ ...p, k: 0 }));
    for (let k = 1; k <= most; k++) {
      for (const p of plansAt(state, ice, breaker, types, iceStr - k * per, subCount, view)) all.push({ plan: p.plan, spends: { ...p.spends, lowers: { cards: low!.cards, n: k } }, k });
    }
    for (const v of all) if (v.k === 0 || !all.some(u => u !== v && dominates(u, v))) plans.push({ plan: v.plan, spends: v.spends });
  }
  // Gold Farmer: the credits lost for each printed subroutine broken (the plans break printed ones: plannedSubroutines'
  // gains come after them and are left to the ice's own facts)
  const loses = iceFacts(state, ice)?.breakLoses;
  return loses ? plans.map(p => ({ plan: { ...p.plan, credits: p.plan.credits + loses * Math.min(subCount, iceScript(ice)?.subroutines.length ?? subCount) }, spends: p.spends })) : plans;
}

/** A plan's spends besides the lowering, compared one by one (every one, Pressure Spike's once-per-run too). */
const planSpendList = (p: { plan: BreakPlan; spends: PlanSpends }): number[] => [
  p.plan.credits,
  p.spends.counters?.n ?? 0,
  p.spends.gripCards ?? 0,
  p.spends.stealthCredits ?? 0,
  p.spends.oncePerRun ? 1 : 0,
  p.spends.trashesBreaker ? 1 : 0,
];
/** `u` dominates `v`: the same kind (the branch: Pressure Spike's +9 or not), no worse in any spend nor in the lowering, and not the same. */
function dominates(u: { plan: BreakPlan; spends: PlanSpends; k: number }, v: { plan: BreakPlan; spends: PlanSpends; k: number }): boolean {
  if (!!u.spends.oncePerRun !== !!v.spends.oncePerRun || u.k > v.k) return false;
  const a = planSpendList(u);
  const b = planSpendList(v);
  return a.every((x, i) => x <= b[i]) && (u.k < v.k || a.some((x, i) => x < b[i]));
}

/** One breaker's plans for this ice at strength `iceStr` (breakPlans' branches, in their order; the ice lowered or not). */
function plansAt(state: GameState, ice: CardInstance, breaker: CardInstance, types: string[], iceStr: number, subCount: number, view: PlanView): { plan: BreakPlan; spends: PlanSpends }[] {
  const plans: { plan: BreakPlan; spends: PlanSpends }[] = [];
  const script = breakerScript(breaker);
  const strength = breakerStrength(state, breaker);
  // The breaker's own ways (its entry's runFacts.breaker): the branch order is part of the plan
  const facts = runFactsOf(breaker.cardCode)?.breaker;
  // Banner (no break ability): 2 credits and a barrier's subroutines can't end the run; only for barriers whose every subroutine just ends the run
  if (facts?.noEndRun) {
    if (strength >= iceStr && fitsIce(state, ice, facts.noEndRun.fits, types)) {
      plans.push({ plan: { breaker, credits: facts.noEndRun.credits, value: 0, boostsNeeded: 0, breakByAbility: true }, spends: {} });
    }
    return plans;
  }
  // Lobisomem on a barrier: X credits and a power counter break X subroutines (rules: its second interface ability)
  const byCounter = facts?.breakByCounter;
  if (byCounter?.creditsPerSubroutine !== undefined && script && fitsIce(state, ice, byCounter.fits, types) && counters(breaker, byCounter.kind) > 0) {
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / Math.max(1, script.boostAmount(state, breaker))));
    const credits = boostCredits(state, breaker, boosts) + subCount * byCounter.creditsPerSubroutine;
    const plan = valueOnRead({ breaker, credits, boostsNeeded: boosts, breakByAbility: true }, () => counterWorth(state, breaker, byCounter.kind));
    plans.push({ plan, spends: { counters: { cardId: breaker.instanceId, kind: byCounter.kind, n: 1 } } });
    return plans;
  }
  // Penrose: a second subtype it interfaces with now (alsoBreaks: barriers the turn it was installed)
  if (!script || (script.breaks !== 'any' && !types.includes(script.breaks) && !types.includes(script.alsoBreaks?.(state, breaker) ?? ''))) return plans;
  // R-261a: Matryoshka: X credits and a faceup hosted copy turned facedown break X subroutines, any X of them (the copy
  // a spend the walk carries in the card's power slot, priced 0: it turns faceup next turn); its +1 strength for 1 credit
  const byCopy = facts?.breakByHostedCopy;
  if (byCopy) {
    if ((view.copies?.get(breaker.instanceId) ?? faceupCopies(breaker)) < 1) return plans;
    const amount = script.boostAmount(state, breaker);
    if (strength < iceStr && amount <= 0) return plans;
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / Math.max(amount, 1)));
    const credits = boostCredits(state, breaker, boosts) + subCount * byCopy.creditsPerSubroutine;
    plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: boosts, breakByAbility: true, abilityIndex: byCopy.abilityIndex }, spends: { counters: { cardId: breaker.instanceId, kind: 'power', n: 1 } } });
    return plans;
  }
  // A breaker whose breaks are a card ability its entry does not state (breakMax 0): no plan (a ceil over 0 made every
  // plan NaN)
  if (script.breakMax <= 0) return plans;
  // (Semak-samun's fracters only, Hafrún's flag and the ice's own limits: breakableTogether in breakPlans)
  if (script.canInterface?.(state, breaker, ice)) return plans; // Slap Vandal, Living Mural, Umbrella
  // Slap Vandal: "Interface -> 1 credit: Break 1 subroutine on host ice. Use this ability only once per encounter." One
  // subroutine is all it breaks; a plan for more is another breaker's (the Runner tanks the rest, iceCreditNeed BLOCKs)
  if (facts?.breaksPerEncounter !== undefined && subCount > facts.breaksPerEncounter) return plans;
  if (byCounter && byCounter.creditsPerSubroutine === undefined) {
    // Audrey v2: a virus counter breaks up to 2; a card from the grip is +3 strength. Revolver: a power counter breaks 1;
    // its boost is the script's, in credits
    const uses = Math.ceil(subCount / script.breakMax);
    // R-17: an entry with no per-card boost raises its strength by its script's credit boost, or not at all (no
    // assertion: the plan is left out)
    const perCard = facts?.boostPerGripCard?.strength;
    const amount = perCard ? 0 : script.boostAmount(state, breaker);
    const boosts = iceStr <= strength ? 0 : perCard ? Math.ceil((iceStr - strength) / perCard) : amount > 0 ? Math.ceil((iceStr - strength) / amount) : Infinity;
    const discards = perCard ? boosts : 0;
    if (uses > counters(breaker, byCounter.kind) || discards > (view.gripCards ?? state.runner.grip.length)) return plans;
    // Counters and discards (or the script's boost credits)
    const plan = valueOnRead({ breaker, credits: perCard ? 0 : boostCredits(state, breaker, boosts), boostsNeeded: boosts }, () => uses * counterWorth(state, breaker, byCounter.kind) + (discards > 0 ? damageWorth(state, discards, discardDrawBack(state), undefined, true) : 0));
    plans.push({ plan, spends: { counters: { cardId: breaker.instanceId, kind: byCounter.kind, n: uses }, gripCards: discards } });
    return plans;
  }
  const boostOnce = facts?.boostOnce;
  if (boostOnce && strength < iceStr && meets(state, boostOnce.when) && onceFree(state, breaker, boostOnce.once)) {
    // Pressure Spike at threat 4: +9 for 2 credits once a run (then on to its plain plan below: no continue)
    const boosts = Math.ceil((iceStr - strength) / boostOnce.strength);
    if (boosts === 1) {
      const credits = boostOnce.credits + Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
      plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: 1, boostByAbility: true }, spends: { oncePerRun: onceFlag(boostOnce.once.flag, breaker) } });
    }
  }
  const perCounter = facts?.boostPerCounter;
  if (perCounter) {
    // Hantu, Propeller: boosts by spending hosted counters (+2 each), not credits
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / perCounter.strength));
    if (boosts > counters(breaker, perCounter.kind)) return plans;
    // Its boosts spend counters (each at counterWorth), its breaks credits. The boost is a card ability (USE_ABILITY:
    // Hantu) unless the engine script boosts by a hosted counter itself (boostCounter: Propeller, played as BOOST_BREAKER)
    const credits = Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
    const byAbility = !script.boostCounter;
    const plan = valueOnRead({ breaker, credits, boostsNeeded: boosts, ...(byAbility && { boostByAbility: true }) }, () => (boosts > 0 ? boosts * counterWorth(state, breaker, perCounter.kind) : 0));
    plans.push({ plan, spends: { counters: { cardId: breaker.instanceId, kind: perCounter.kind, n: boosts } } });
    return plans;
  }
  const ownBoost = facts?.boostByOwnAbility;
  if (ownBoost) {
    // Hyperbaric: its own ability buys strength (2 credits a power counter, +1 each, kept), its breaks credits
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / ownBoost.strength));
    const credits = boosts * ownBoost.credits + Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
    plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: boosts, boostByAbility: true }, spends: {} });
    return plans;
  }
  if (facts?.lowerPerStealthCredit) {
    // Corsair: -3 strength on the barrier per stealth credit (its own ability), then 1 credit a subroutine
    const lowers = Math.max(0, Math.ceil((iceStr - strength) / facts.lowerPerStealthCredit.strength));
    if (lowers > runStealthCredits(state, breaker)) return plans;
    const credits = lowers + Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
    plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: lowers, boostByAbility: true }, spends: { stealthCredits: lowers } });
    return plans;
  }
  const amount = script.boostAmount(state, breaker);
  if (strength < iceStr && amount <= 0) return plans;
  const boostsNeeded = Math.max(0, Math.ceil((iceStr - strength) / Math.max(amount, 1)));
  const boost = boostCredits(state, breaker, boostsNeeded);
  // Afterimage, Penrose: strength bought only with stealth credits (boostStealthOnly), a spend the walk shares
  if (script.boostStealthOnly && boost > runStealthCredits(state, breaker)) return plans;
  const credits = boost + breakCredits(state, script, breaker, subCount);
  const value = facts?.trashedWhenRunEnds ? 2 : 0; // Mayfly is trashed after the run (2: a price; a named split until R-257 prices the known card, R-253 item 4)
  const spends: PlanSpends = { ...(facts?.trashedWhenRunEnds && { trashesBreaker: true as const }), ...(script.boostStealthOnly && boost > 0 && { stealthCredits: boost }) };
  plans.push({ plan: { breaker, credits, value, boostsNeeded }, spends });
  return plans;
}

/**
 * Credits a breaker's break abilities take for `subCount` subroutines: its printed ability's uses, or its cheaper second
 * ability where the script offers one now (altBreak: Euler's 0 the turn it is installed, Odore's 0 with 3 virtual
 * resources), whichever costs less.
 */
function breakCredits(state: GameState, script: NonNullable<ReturnType<typeof breakerScript>>, breaker: CardInstance, subCount: number): number {
  const printed = Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
  const alt = script.altBreak?.(state, breaker);
  return alt && alt.max > 0 ? Math.min(printed, Math.ceil(subCount / alt.max) * alt.cost) : printed;
}

/**
 * What getting past one piece of ice costs the Runner, as two numbers (RUNNER-BUDGET-UNITS; the owner of "cost to get
 * past one ice", docs/ai-priced-quantities.md): `credits`, the credits it pays (the only part a budget compares with its
 * credits), and `value`, the rest in credits' worth (subroutines let through, a bioroid's clicks, counters and cards a
 * break spends), priced once. The way past is the cheapest in total. BLOCK in both: no way past.
 */
export interface IcePrice {
  credits: number;
  value: number;
  /** Cards the Runner loses to the damage it lets resolve on the way past (for what a steal's damage meets after it); 0 when broken. */
  damage?: number;
  /** When the tank is the cheaper way past: the cheapest way that lets no damage through (break it), for a run whose tanks together are more damage than the grip. */
  noDamage?: IcePrice;
}
const BLOCKED: IcePrice = { credits: BLOCK, value: BLOCK };
const total = (p: IcePrice): number => p.credits + p.value;
const cheaper = (a: IcePrice, b: IcePrice): IcePrice => (total(b) < total(a) ? b : a);

/**
 * The one "can the Corp rez it" read for a card the Corp has not rezzed, as the Runner's prices and the Corp's steal odds
 * ask it: the Corp's credits (and `income` it gains first) cover `cost`. An unknown ice's default is the measured
 * rich/broke split (K.unknownIceRichAt: the odds re-count measured the pass rates there, effectValues.ts ICE_PASS). Readers
 * whose number differs on purpose pass it in: a known card's own rez cost (unrezzedDamageRisk's pool cards, an Archives
 * grid the Runner knows, the Corp's ice in HQ for digValue), the walk's "the least it can pay" (corpCanRez: 1 + rezTax).
 * The credit slide's broke point (valueModel.ts K.brokeCredits) is not this read: a learned point on a slope, for both sides.
 */
export const corpRezzes = (state: GameState, cost: number = P(K.unknownIceRichAt), income = 0): boolean => state.corp.credits + income >= cost;

export function icePrice(state: GameState, ice: CardInstance): IcePrice {
  // Unrezzed: a guess at the credits it will take (rezzed on approach, 6.9.2c); its damage risk is the run's (unrezzedDamageRisk)
  if (!ice.isRezzed) return { credits: corpRezzes(state) ? P(K.unknownIceCreditsRich) : P(K.unknownIceCreditsBroke), value: 0 };
  const plain = plainIcePrice(state, ice);
  const physarum = physarumCost(state, ice);
  return physarum !== undefined ? cheaper(plain, { credits: physarum, value: 0 }) : plain;
}

/**
 * The ice cards of the Corp's decklist the Runner has not seen: HQ, R&D, facedown Archives and the installed ice it
 * doesn't know (no hand or order read; rule 10.2.2a). The pool an unknown facedown ice is drawn from, read by
 * unrezzedDamageRisk and by a trojan's facedown host (counterValues.ts trojanHostWorth).
 */
export function unseenIcePool(state: GameState): CardInstance[] {
  return poolIce(onePool(state, 'runner'));
}

/**
 * The damage an unrezzed ice may do: each ice still unseen in the Corp's decklist (HQ, R&D, facedown Archives and
 * installed ice the Runner hasn't seen; no hand or order read), as if it were this one rezzed on approach (6.9.2c) by a
 * Corp that can pay its rez cost, does the damage its subroutines let through in order (tankDamage) when the Runner
 * can't pay to break them; priced by damageWorth at the grip, averaged over the pool. Rules 9.8.7b, 10.4.4. Replaces
 * the 0 the flat guess gave (RUNNER-UNREZZED-FLAT: Karunā's 2 net on 1 card, Empiricist and Doomscroll on 2). Read by
 * the Runner's run prices (runRestWorth, and unknownIcePrice for the walk's outside price and the Corp's steal gate), not by
 * icePrice, which the Corp's own ice valuations also read.
 * Priced once per state: the first unrezzed ice asked about stands for the position (strength bonuses by server aside).
 */
export function unrezzedDamageRisk(state: GameState, ice: CardInstance): number {
  const damages = memo(state, 'unrezzedIceDamage', () => {
    const pool = unseenIcePool(state);
    const byCode = new Map<string, number>();
    return pool.map(c => {
      const known = byCode.get(c.cardCode);
      if (known !== undefined) return known;
      // its own id: the subroutine and strength caches are keyed by instance, and this card is not the installed one
      const as: CardInstance = { ...ice, instanceId: `${ice.instanceId}~${c.cardCode}`, cardCode: c.cardCode, isRezzed: true };
      const subs = plannedSubroutines(state, as).map((sub, i) => ({ label: sub.label, i }));
      const plan = bestBreakPlan(state, as, subs.length);
      const rezzable = corpRezzes(state, getCardDefinition(c.cardCode).cost ?? 0);
      const damage = !rezzable || (plan && plan.credits <= state.runner.credits) ? 0 : tankDamage(state, subs).damage;
      byCode.set(c.cardCode, damage);
      return damage;
    });
  });
  if (damages.length === 0) return 0;
  return damages.reduce((n, d) => n + (d > 0 ? damageWorth(state, d, false, undefined, true) : 0), 0) / damages.length;
}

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
 * The Runner's price of an unknown unrezzed ice: icePrice's credit guess, and in its value the run's damage risk
 * (unrezzedDamageRisk). Read by the walk's outside price (walkWorth.ts outsidePrice) and the Corp's stealOdds gate
 * (effectValues.ts seenWayIn, the Runner's view).
 */
export function unknownIcePrice(state: GameState, ice: CardInstance): IcePrice {
  const price = icePrice(state, ice);
  return { credits: price.credits, value: price.value + unrezzedDamageRisk(state, ice) };
}

/** Estimated cost to get past one piece of ice, as the Runner sees it: icePrice's credits and value together. */
export function iceCost(state: GameState, ice: CardInstance): number {
  return total(icePrice(state, ice));
}

/**
 * Physarum Entangler on this ice: a credit a subroutine bypasses it on every
 * encounter (rules 6.5.8a), unless it is a barrier: its entry's holdFacts.hostBypass, which the walk reads too.
 * Undefined when none is hosted or the Runner can't pay (its budget: the Runner's policy).
 */
export function physarumCost(state: GameState, ice: CardInstance): number | undefined {
  if (!ice.isRezzed) return undefined;
  const bypass = state.runner.rig.programs.map(p => (p.hostedOnId === ice.instanceId ? CARDS[p.cardCode]?.holdFacts?.hostBypass : undefined)).find(b => b);
  if (!bypass || iceSubtypes(ice, state).includes(bypass.unlessSubtype)) return undefined;
  const credits = plannedSubroutines(state, ice).length * bypass.creditsPerSubroutine;
  return credits <= runBudget(state, findInstalledCorpCard(state, ice.instanceId)?.server.id) ? credits : undefined;
}

/**
 * Cards a subroutine's damage takes from the grip when it resolves (net, meat or core; Vicsek's X is the Runner's tags),
 * with `tags` the Runner's tags by then (Doomscroll: "Do 2 net damage if the Runner has at least 2 tags", after its own
 * tag; Jaguarundi's "if the Runner is tagged"). Read from the facts. "End the run unless the Runner suffers N net
 * damage": a tank takes the damage (the run going on is why it tanks). A nested cost (rule 1.16.11b: the instructions
 * resolve unless the cost is paid): "unless the Runner pays M" is counted only when the Runner's
 * `credits` are below M (the test its price uses), "unless the Runner jacks out" always (to get in, it must be taken;
 * tankDamage reads it as chosen); any other "unless" (Thunderbolt's trash) reads 0.
 */
function subroutineDamage(f: SubFacts, tags: number, credits: number): number {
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

/** The ice's subroutines with what letting each resolve costs (subroutineCost), dearest first: the order hosted counters break them in. */
export function subroutinesDearestFirst(state: GameState, ice: CardInstance): { cost: number; label: string; i: number }[] {
  return plannedSubroutines(state, ice).map((s, i) => ({ cost: subroutineCost(state, s.label, ice), label: s.label, i })).sort((a, b) => b.cost - a.cost);
}

/** The subroutines an ice's encounter is priced on (Botulus breaks the worst for free) and Funhouse's encounter toll. */
function encounterSubs(state: GameState, ice: CardInstance): { kept: { cost: number; label: string; i: number }[]; funhouse: number } {
  const priced = subroutinesDearestFirst(state, ice);
  const kept = priced.slice(botulusBreaks(state, ice));
  // Funhouse: take a tag or the run ends. Its entry's holdFacts.encounter (the walk reads it too), in this shape only: the run ends unless N tags, no threat line
  const toll = iceFacts(state, ice)?.encounter;
  const funhouse = toll?.toll?.endRun && toll.unless?.tags && toll.threatAtLeast === undefined ? toll.unless.tags * tagCost(state) : 0;
  return { kept, funhouse };
}

/**
 * Letting an ice's subroutines resolve (no credits; what they do is value lost): the damage the tank lets through,
 * subroutine by subroutine in printed order (rule 9.8.7b: they resolve 1 at a time in order), with the tags given on the
 * way. Each subroutine's own price tests its damage against the grip as it stands, so Empiricist's 1 net then 2 net on 2
 * cards passed both tests; together they are more damage than the grip, a flatline (10.4.4), and the tank is no way past.
 * BLOCKED where one ends the run or the damage flatlines.
 */
function tankOf(state: GameState, kept: { cost: number; label: string; i: number }[], funhouse: number): IcePrice {
  const { damage, lethal, tagEnd } = tankDamage(state, kept);
  const tankValue = kept.reduce((sum, p) => sum + p.cost, 0) + funhouse;
  return tankValue === BLOCK || lethal !== undefined || tagEnd !== undefined ? BLOCKED : { credits: 0, value: tankValue, damage };
}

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

function plainIcePrice(state: GameState, ice: CardInstance): IcePrice {
  // Botulus breaks the worst subroutines for free; the rest are tanked or broken
  const { kept, funhouse } = encounterSubs(state, ice);
  const subs = kept.map(p => p.cost);
  if (subs.length === 0) return { credits: 0, value: funhouse };
  const tank = tankOf(state, kept, funhouse);
  const ways = breakWays(state, ice, subs.length, funhouse);
  const plan = ways.some(w => w.plan);
  const noDamage = ways.map((w): IcePrice => ({ credits: w.credits, value: w.value })).reduce(cheaper, BLOCKED);
  // R-261a: under a break limit, part broken and the rest let through is a tank of the rest (its damage the rest's)
  const through = plan ? tank : cheaper(tank, limitedBreak(state, ice, kept, funhouse));
  const best = cheaper(through, noDamage);
  return best === through && (through.damage ?? 0) > 0 && total(noDamage) < BLOCK ? { ...through, noDamage } : best;
}

/**
 * R-261a: the way past an ice whose break limit (breakableTogether: Unsmiling Tsarevna's 1, Hammer's 1 but for killers)
 * stops every breaker short of all of `kept` (dearest first): the dearest the best breaker may break, broken, and the rest
 * let through at their subroutine price, in printed order (tankDamage; BLOCK where one ends the run or the damage is more
 * than the grip). BLOCKED where no limit is the reason (no breaker at all, or one that breaks none).
 */
function limitedBreak(state: GameState, ice: CardInstance, kept: { cost: number; label: string; i: number }[], funhouse: number): IcePrice {
  const room = Math.max(0, ...installedIcebreakers(state).map(b => breakRoom(state, ice, b)));
  if (room <= 0 || room >= kept.length) return BLOCKED;
  const plan = bestBreakPlan(state, ice, room);
  if (!plan) return BLOCKED;
  const rest = kept.slice(room);
  const value = rest.reduce((n, p) => n + p.cost, 0);
  const { damage, lethal, tagEnd } = tankDamage(state, rest);
  return value === BLOCK || lethal !== undefined || tagEnd !== undefined ? BLOCKED : { credits: plan.credits, value: plan.value + value + funhouse, damage };
}

/**
 * Can the Corp rez this installed card on this board, money aside: the engine's own extra rez requirement
 * (`CardScript.rezBlocker`, which the rez action reads in place of "enough credits") asked at a cost of 0. Bloop's
 * additional cost, derezzing another rezzed piece of harmonic ice (rules 1.16.10), is the one such ice requirement
 * today. A rez "ignoring all costs" waives additional costs too (rules 1.16.5c), so free rezzes (freeRez.ts) do not
 * read this. The one owner of the question for the AI's counts (docs/ai-priced-quantities.md): the hold walk's rez
 * sets, the Runner's reading of a known ice's rez, the priced rez's inner ice, the rez budget, placement's bare and
 * thin centrals and evaluate's iced centrals. The board, not a rez set: a set that rezzes an outer harmonic ice first
 * and then derezzes it to pay for Bloop is not seen.
 */
export function rezzableAside(state: GameState, card: CardInstance): boolean {
  return !getCardScript(card.cardCode)?.rezBlocker?.(state, card, 0);
}

/**
 * Credits the Runner must spend to get past this rezzed ice without the
 * run ending: breaking its run-ending subroutines (0 when it has none, or
 * when a bioroid can be broken with the clicks left). Subroutines already
 * broken in `broken` don't count. BLOCK when it can't be got past.
 */
export function iceCreditNeed(state: GameState, ice: CardInstance, broken: boolean[] = []): number {
  const need = plainCreditNeed(state, ice, broken);
  // Physarum Entangler: bypassing costs its credits, before any subroutine is broken
  const physarum = need > 0 && !broken.some(Boolean) ? physarumCost(state, ice) : undefined;
  return physarum !== undefined ? Math.min(need, physarum) : need;
}

// Which subroutines end the run is read from the price rules' own condition (subroutineBlocks), not from the price: a
// tag's worth would be asked here only to learn it. Same answers by construction (tests/subroutineFacts.test.ts)
function plainCreditNeed(state: GameState, ice: CardInstance, broken: boolean[] = []): number {
  const blocking = runEndingSubs(state, ice, broken);
  if (blocking === 0) return 0;
  return breakWays(state, ice, blocking).reduce((n, w) => Math.min(n, w.credits), BLOCK);
}

/**
 * Credits to keep for the rezzed ice the Runner still has to pass further
 * in on this run, from the position it is at now (BLOCK: some of it can't
 * be got past). Breaker boosts bought for the current encounter don't
 * carry over, so the ice ahead is costed without them.
 */
export function creditsAhead(state: GameState): number {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server || run.icePosition === null) return 0;
  const ice = iceCreditsAhead(state);
  // Manegarm Skunkworks: 5 credits on approach unless the clicks cover it. R-211: the server the run will
  // approach (runDestination: HQ's tolls on a Maintenance Access run, not Archives', 6.9.4g)
  // A toll is paid from what is left once the ice is paid for (runBudget, 1.16.1: a cost that can't be paid in full is not
  // paid); one the Runner can pay neither way ends the run there, so the ice ahead can't be got past
  const approach = approachCost(state, runDestination(run), state.runner.clicks - bioroidClicks(state, server.ice.slice(0, run.icePosition)), runBudget(state) - ice, true);
  return approach ? ice + approach.credits : BLOCK;
}

/** creditsAhead without the server's approach costs: just the rezzed ice further in. */
export function iceCreditsAhead(state: GameState): number {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server || run.icePosition === null) return 0;
  const outside: GameState = { ...state, activeRun: { ...run, encounter: null } };
  const inner = server.ice.slice(0, run.icePosition);
  const skip = bypassesAhead(outside, inner, !!run.encounter);
  return inner.reduce((sum, ice) => sum + (ice.isRezzed && !skip.has(ice.instanceId) ? iceCreditNeed(outside, ice) : 0), 0);
}

/** The entry that declares a first-ice option (exactly one each; tests/runnerFacts.test.ts), read when first asked (load order). */
const firstIceByOption = new Map<FirstIceBypass['option'], FirstIceBypass>();
function firstIceOf(option: FirstIceBypass['option']): FirstIceBypass | undefined {
  if (!firstIceByOption.size) for (const e of Object.values(CARDS)) if (e.runFacts?.firstIce) firstIceByOption.set(e.runFacts.firstIce.option, e.runFacts.firstIce);
  return firstIceByOption.get(option);
}

/**
 * During a run, the ice further in that the Runner's bypasses will skip
 * (rules 6.5.8a): the run's S-Dobrado or Alarm Clock while their encounter is still to
 * come, and rig bypasses not used yet. The current ice, if rezzed and not yet
 * encountered, counts as the next encounter (it is approached first, 6.9.2c).
 */
export function bypassesAhead(state: GameState, inner: CardInstance[], encountering: boolean): Set<string> {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return new Set();
  const current = state.corp.servers[run.server]?.ice[run.icePosition];
  // Approaching (or just past) rezzed ice not being encountered: counted as encountered, to be safe
  const encounters = (run.runFlags?.encounters ?? 0) + (current?.isRezzed && !encountering ? 1 : 0);
  const options: RunOptions = {
    // The run's card (its event, its run effect's card) declares the option in its entry's runFacts.firstIce
    bypassFirst: runFactsOf(run.eventCode)?.firstIce?.option === 'bypassFirst',
    alarmClock: run.runEffects.some(r => runFactsOf(r.cardCode)?.firstIce?.option === 'alarmClock'), // outlives the card (9.6.13, 9.10.1)
  };
  return runBypasses(state, run.server, options, { ice: [...inner].reverse(), encounters }).ids;
}

/**
 * The run under way's first-ice uses, for the walk, where bypassesAhead reads them: the
 * run's event declares bypassFirst (S-Dobrado: "The first time you encounter a piece of ice during that run, bypass it",
 * a rule of the run, `forced`; at threat 4 the second encounter for a click, an option), or its run effects include an
 * Alarm Clock (the first encounter for 2 clicks, an option). `at`: the run's encounter count with that encounter counted
 * (the engine's RunFlag.encounters, bumped as each encounter begins). `begun`: a run not under way, read in its place (the
 * run a rig card begins at turn start, a planned run event's: R-237, R-158), by the two fields that declare the uses.
 */
export interface RunBegun {
  eventCode: string | null;
  runEffects: readonly { cardCode: string }[];
}
export function runFirstIceUses(state: GameState, begun?: RunBegun): { at: number; clicks: number; forced: boolean }[] {
  const run = begun ?? state.activeRun;
  if (!run) return [];
  const out: { at: number; clicks: number; forced: boolean }[] = [];
  const first = runFactsOf(run.eventCode)?.firstIce;
  if (first?.option === 'bypassFirst') {
    out.push({ at: 1, clicks: first.clicks, forced: true });
    if (first.next && meets(state, first.next.when)) out.push({ at: 2, clicks: first.next.clicks, forced: false });
  }
  for (const r of run.runEffects) {
    const f = runFactsOf(r.cardCode)?.firstIce;
    // The use is a delayed conditional ability the run created: it stays if the card is trashed during the run (9.6.13, 9.10.1)
    if (f?.option === 'alarmClock') out.push({ at: 1, clicks: f.clicks, forced: false });
  }
  return out;
}


/** A card's approach toll entry (HoldFacts.approach): what the one collector (walk/tolls.ts) reads, for both sides. */
export const approachFacts = (card: CardInstance): TollFacts | undefined => CARDS[card.cardCode]?.holdFacts?.approach;

/**
 * R-261a (the Hush gate): the AI entry's facts about an ice's own abilities (holdFacts: its encounter toll, its rez
 * effects, its turn's-end derez, the subtypes chosen as it is rezzed, its threat lines), or none while the ice has lost
 * its abilities but its printed subroutines (Hush; rules 9.1.9a: a lost ability is ignored). Every AI read of an ice's
 * entry facts goes through this one guard, as the engine's reads go through activeIceScript.
 */
export const iceFacts = (state: GameState, ice: CardInstance): HoldFacts | undefined => {
  const facts = CARDS[ice.cardCode]?.holdFacts;
  return facts && !iceHushed(state, ice) ? facts : undefined;
};

/**
 * R-261a (the Hush gate): a bioroid's "[Lose click]: Break 1 subroutine" is its ability too, gone while it is hushed, and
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

/**
 * The approach tolls of this server's rezzed root cards (rules 6.9.4g), from the one collector (walk/tolls.ts
 * serverApproachTolls, R-139: `thisRun`, the run under way, drops a toll already paid), as the clicks and credits of each
 * `unless` (alternatives, the Runner's choice, 1.16.11b). The shape these readers can express (the run ends unless the
 * Runner spends `clicks` or pays `credits`) is pinned over CARDS by tests/approachFacts.test.ts.
 */
export function approachTolls(state: GameState, serverId: string, thisRun = false): { clicks: number; credits: number }[] {
  return serverApproachTolls(state, serverId, thisRun, approachFacts).map(a => ({ clicks: a.unless?.clicks ?? Infinity, credits: a.unless?.credits ?? Infinity }));
}

/**
 * What the rezzed cards in this server's root charge the Runner on
 * approaching it (rules 6.9.4g; approachTolls). Manegarm Skunkworks: "end the run unless
 * they either spend 2 clicks or pay 5 credits", a nested cost (rules
 * 1.16.11b) the Runner pays to keep the run going. `clicks` and `credits`
 * are what the Runner will have left by then. The cheaper way in, in
 * the run prices' units (a click 1, a credit 0.6), and the credits it takes;
 * null when the Runner can pay neither. Greedy a copy (one of three toll formulas, R-10d). Read by the access's purse
 * when serverValue gets none (accessCredits, R-157), directly and, during a run on the server, through creditsAhead; and
 * by runRestWorth as a gate only (a way in the Runner can't pay is none); the walk prices the toll elsewhere.
 */
export function approachCost(state: GameState, serverId: string, clicks: number, credits: number, thisRun = false): { cost: number; credits: number } | null {
  let cost = 0;
  let paid = 0;
  for (const toll of approachTolls(state, serverId, thisRun)) {
    const byClicks = clicks >= toll.clicks ? toll.clicks * runClick(state) : Infinity;
    const byCredits = credits - paid >= toll.credits ? spendCost(state, paid + toll.credits) - spendCost(state, paid) : Infinity;
    if (byClicks === Infinity && byCredits === Infinity) return null;
    if (byClicks <= byCredits) clicks -= toll.clicks;
    else paid += toll.credits;
    cost += Math.min(byClicks, byCredits);
  }
  return { cost, credits: paid };
}

/** Clicks the Runner must spend on these rezzed bioroids' run-ending subroutines, having no breaker for them. */
export function bioroidClicks(state: GameState, ice: CardInstance[]): number {
  let clicks = 0;
  for (const card of ice) {
    if (!card.isRezzed || !clickBreaks(state, card)) continue;
    const blocking = runEndingSubs(state, card);
    if (blocking > 0 && !bestBreakPlan(state, card, blocking)) clicks += bioroidBreakClicks(card, blocking);
  }
  return clicks;
}

/** Clicks a bioroid's own ability takes to break `subCount` subroutines: one each, or the ice's own rate (Ansel 2.0: 2 clicks for up to 2). */
export function bioroidBreakClicks(ice: CardInstance, subCount: number): number {
  const own = iceScript(ice)?.clickBreak;
  return own ? Math.ceil(subCount / own.max) * own.clicks : subCount;
}

/**
 * Breaking the ice with its own ability: credits (N-Pot), or a click per subroutine (bioroids) at clickRate, the flat
 * CLICK, in every frame (R-253 item 5, R-D ruling rev 3). Not runClick: its worth reads the grip's cards, whose run
 * worths read this price (a value loop, met by guardLoop on a Corp-frame board, tests/rd253CountFirst), and in the
 * Corp's frame it reads the grip's cards (a dealt guess in play, corpDecisionView; RULE-HIDDEN-INFO). The flat click where clickPrice owns, in the Runner's
 * own frame, is tracker R-256. A cost that can't be paid in full can't be used (rule 1.16.1): on the Runner's
 * own turn the bioroid's clicks must be clicks it still has (after the run's own click, before a run), so with the last
 * click gone there is no click-break. On the Corp's turn the Runner's
 * next turn is priced, so its clicks are not counted.
 */
/** One way to break `subCount` of an ice's subroutines (breakWays): its credits and value; `plan` on the breaker plan's. */
interface BreakWay extends IcePrice {
  plan?: true;
}

/**
 * The one owner of "how can the Runner break this many of an ice's subroutines" (the ways past one ice; its two views are
 * icePrice, the cheapest total of all its kept subroutines broken or let through, and iceCreditNeed, the fewest credits
 * for its run-ending ones): the best breaker plan (bestBreakPlan), then the ice's own break, by credits (N-Pot,
 * selfBreakCredits) or else by clicks (a bioroid, while clickBreaks and within breakClicksLeft), a click at clickRate,
 * the flat CLICK, in every frame. Not runClick: its worth reads the grip's cards, whose run worths read this price (a
 * value loop, met by guardLoop on a Corp-frame board, tests/rd253CountFirst), and in the Corp's frame the grip is a dealt
 * guess. `toll`, Funhouse's encounter toll (encounterSubs), is paid on every way that breaks.
 */
function breakWays(state: GameState, ice: CardInstance, subCount: number, toll = 0): BreakWay[] {
  const ways: BreakWay[] = [];
  const plan = bestBreakPlan(state, ice, subCount);
  if (plan) ways.push({ credits: plan.credits, value: plan.value + toll, plan: true });
  const credits = selfBreakCredits(state, ice);
  if (credits !== undefined) ways.push({ credits: subCount * credits, value: toll });
  else if (clickBreaks(state, ice)) {
    const clicks = bioroidBreakClicks(ice, subCount);
    if (clicks > breakClicksLeft(state)) return ways;
    // The break clicks are the Runner's spend, at the Runner's table as this decision sees it (as a plan's value: valueOnRead)
    ways.push({ credits: 0, value: modelling('runner', () => clicks * clickRate()) + toll });
  }
  return ways;
}

/**
 * The clicks the Runner has for an ice's click break (breakWays): on its turn the clicks left, less the run's own click
 * when no run is under way yet; on the Corp's turn its next turn's, not tested.
 */
const breakClicksLeft = (state: GameState): number => (state.activePlayer !== 'runner' ? Infinity : state.activeRun ? state.runner.clicks : state.runner.clicks - 1);

/**
 * The run-ending subroutines of an ice not yet broken (`broken`), less those Botulus breaks for free: the subroutines
 * iceCreditNeed and bioroidClicks must break (the price rules' own condition, subroutineBlocks).
 */
function runEndingSubs(state: GameState, ice: CardInstance, broken: boolean[] = []): number {
  const subs = plannedSubroutines(state, ice);
  return Math.max(0, subs.filter((s, i) => !broken[i] && subroutineBlocks(state, s.label, ice)).length - botulusBreaks(state, ice));
}

/** Cards the Runner has already accessed (instance id -> card code), so it doesn't keep checking them. */
export type RunnerMemory = Map<string, string>;

/** Corp assets that punish the Runner for accessing or leaving them (the cards an empty-looking remote bluffs with). */
export function isTrap(code: string): boolean {
  const def = getCardDefinition(code);
  return def.type_code === 'asset' && /ambush|hostile/i.test(def.keywords ?? '') && !runFactsOf(code)?.hostileNotTrap; // Idiosyncresis isn't sprung by access
}

/**
 * A trap that springs when the Runner accesses it (Urtica Cipher, Byte!, Esca), not one that fires on the Corp's turn
 * (Clearinghouse): once seen, never worth coming back to access.
 */
export const accessTrap = (code: string): boolean => isTrap(code) && /when the runner accesses this/i.test(getCardDefinition(code).stripped_text ?? '');

/**
 * How likely an unknown installed Corp card is a trap rather than an
 * agenda, counted from the Corp's decklist: the traps still unaccounted for
 * against the traps and agendas still unaccounted for. Unaccounted for
 * means in HQ, R&D, facedown in Archives or installed facedown, and not
 * known to the Runner: a card seen in a hidden zone counts by the marks while
 * it is surely still there, an installed one by what the Runner saw of it.
 */
export function trapOdds(state: GameState): number {
  const { traps, agendas } = unseenTraps(state);
  return traps.length + agendas > 0 ? traps.length / (traps.length + agendas) : 0;
}

/**
 * The traps that spring on access (accessTrap; codes) and agendas (count) still unaccounted for, as trapOdds counts them: the Runner's hidden-card pool
 * (hiddenPool.ts: the decklist less what is public or surely known by the engine's marks; an installed card
 * the Runner accessed is known by its runnerKnows mark, run.ts, so the Runner AI's own map adds nothing).
 */
const unseenTraps = (state: GameState): { traps: string[]; agendas: number } => poolTraps(onePool(state, 'runner'), accessTrap);

/**
 * What accessing an unknown installed card costs the Runner if it is a trap: the cost of each trap still unseen in the
 * decklist (trapCost: its access damage, tags and credits lost), averaged. With advancement counters on it, only the traps
 * that can be advanced fit. Rules 10.4.4 (more damage than the grip flatlines). Replaces the flat 2 + advancements guess
 * (Byte! does 3, ai-runner-fixes round 2).
 */
export function trapHit(state: GameState, advancements: number, grip: number, purse?: BreachPurse, placed = 0): number {
  const pool = fittingTraps(state, advancements);
  if (pool.length === 0) return 0;
  return pool.reduce((n, c) => n + trapCost(state, c, advancements + (placed > 0 && isAdvanceableCode(c) ? placed : 0), 'remote', grip, purse), 0) / pool.length;
}

/**
 * R-181: the one price of what accessing a card does to the Runner (accessHit: card text, the zone it is accessed in): the
 * damage by damageWorth at the grip at the access, a tag by accessTag on the walk's purse (tagCost without one, as BANGUN's
 * tag), credits lost on the purse's pool (the engine's loseCredits takes them from the pool only) on the credit slide.
 * Damage over the grip flatlines (10.4.4): then the game's end is the whole price. Read by trapHit (an unknown remote root
 * card), centralTraps (HQ and R&D) and serverWorth's rezzed root cards (Angelique Garza Correa).
 */
function trapCost(state: GameState, code: string, advancements: number, zone: AccessZone, grip: number, purse?: BreachPurse): number {
  const hit = accessHit(state, code, advancements, zone);
  if (hit.damage === 0 && hit.tags === 0 && hit.credits === 0) return 0;
  const damage = hit.damage > 0 ? damageWorth(state, hit.damage, false, grip, true) : 0;
  if (hit.damage > grip) return damage;
  const tags = hit.tags > 0 ? hit.tags * (purse ? accessTag(state, purse, purse.pool) : tagCost(state)) : 0;
  const credits = hit.credits > 0 ? (purse ? creditCost(spentBoard(state, purse), Math.min(hit.credits, purse.pool)) : creditCost(state, Math.min(hit.credits, state.runner.credits))) : 0;
  return damage + tags + credits;
}

/**
 * R-181: what one access in HQ or R&D costs the Runner in traps, worked out once per serverWorth call.
 * `unseen`: an access to a place the Runner knows nothing of: each trap still unaccounted for (unseenTraps, the same hidden
 * pool as the agenda odds) that springs in the zone, at its cost (trapCost), over the unseen count agendaOdds divides by,
 * so the agenda share and the trap share of one access come from one pool (a trap that does nothing in the zone, Urtica
 * in a central, still counts in that pool, at 0). Deck-aware (as the remote root's trap share). `known`: a card the Runner knows is there (an R&D mark, a sure HQ trap), at
 * its own cost, as a remembered remote trap is. `hq`: one random HQ access, the sure traps at their share of the hand and the
 * rest at the unseen price, as hqAgendaOdds counts agendas (hqKnown; the sure traps are inside its sure non-agendas, so
 * they are not counted twice). Named approximations: under a breach a trap already accessed is
 * still in the sure part, priced on the whole hand; an R&D share whose card may have left is priced by its mark and is
 * also in the pool; each access is priced on the same Corp credits and grip, so a second Byte! is charged as if the
 * Corp could pay 4 again and as if the first had not cut the grip.
 */
interface CentralTraps {
  unseen: number;
  known: (code: string) => number;
  hq: () => number;
}

function centralTraps(state: GameState, zone: 'hq' | 'rd', grip: number, purse?: BreachPurse): CentralTraps {
  const costs = new Map<string, number>();
  const known = (code: string): number => {
    let c = costs.get(code);
    if (c === undefined) costs.set(code, (c = isTrap(code) ? trapCost(state, code, 0, zone, grip, purse) : 0));
    return c;
  };
  const { unseen: count } = agendaOdds(state);
  const unseen = count > 0 ? unseenTraps(state).traps.reduce((n, c) => n + known(c), 0) / count : 0;
  const hq = (): number => hqMix(state, () => sureHqTraps(state).reduce((n, c) => n + known(c), 0), rest => rest * unseen);
  return { unseen, known, hq };
}

/**
 * The traps the Runner surely knows are in HQ, by code: sureInHand's count of the seen ones, the least damaging in HQ first
 * (the sure part prices the mildest copy, a worse one stays in the shared pool). Read by the HQ access price
 * (centralTraps). The pool (hiddenPool.ts sureHqCodes) takes the sure HQ cards out by class, in seen order; where the two
 * pick different seen traps of one class, a trap can be in both (named approximation).
 */
const sureHqTraps = (state: GameState): string[] =>
  seenInHand(state, 'corp')
    .map(e => e.code)
    .filter(isTrap)
    .sort((a, b) => accessDamage(state, a, 0, 'hq') - accessDamage(state, b, 0, 'hq'))
    .slice(0, sureInHand(state, 'corp', isTrap));

const fittingTraps = (state: GameState, advancements: number): string[] =>
  unseenTraps(state).traps.filter(c => advancements === 0 || isAdvanceableCode(c));


/**
 * Run scoring in the model's units (Jeff's rule): stealing p points is
 * worth what they add to the Runner's score on the point clock, plus a share
 * of what they would have added to the Corp's (an agenda stolen is one the
 * Corp doesn't score). The share is larger in a remote, where the Corp is
 * about to score it. The shares: the entries denyRemote and denyCentral. `taken`: the points the steal adds to the
 * Runner's score now (stolenPointsOf: Project Vacheron's 0), `points` the printed ones the Corp is denied.
 */

function stealWorth(state: GameState, points: number, deny: number, taken = points): number {
  if (stealWins(state, taken)) return stealWinWorth(state, 'runner');
  const runnerAt = progress(state, 'runner');
  const corpAt = progress(state, 'corp');
  const runner = pointValue(runnerAt + taken) - pointValue(runnerAt);
  const corp = pointValue(corpAt + points) - pointValue(corpAt);
  return runner + deny * corp;
}

/** One steal of a set (stealSet): the card, whether it wins, its worth (stealWorth, or the winning one's marginal worth) and its net through the steal's owner (accessSteal). */
export interface StealStep { card: CardInstance; wins: boolean; worth: number; net: number }
/** A steal set's answer: `taken` the points, `purse` and `grip` what its steps leave, `value` the nets' sum. */
export interface StealSet { won: boolean; taken: number; steps: StealStep[]; purse: BreachPurse; grip: number; flatlined: boolean; value: number }
/** Known agendas stealSet searches the orders of (5: 326 ordered picks); over it, the caller's order only. */
const STEAL_SET_SEARCH = 5;

/**
 * R-209: the one owner of the steals of one breach as a set,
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
  // R-246: a step's purse after its additional cost and the `unless` toll it pays (stealHit's spend)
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
 * The Runner's deny share for a steal from a facedown remote root card, by what it can see: an advanced card is read as
 * an agenda the Corp is about to score (K.denyRemote), an unadvanced one at the central share (K.denyCentral). Read by
 * serverValue's root loop and the Corp's run gate (effectValues.ts runnerBreachWorth, through serverValue).
 */
export const rootDeny = (card: Pick<CardInstance, 'advancementCounters'>): number => (card.advancementCounters > 0 ? P(K.denyRemote) : P(K.denyCentral));

/**
 * Chance an unseen card in a remote's root is an agenda, as the price of a run on it: hiddenPool.ts rootAgendaChance's
 * check view, with this file's live-threat test (bareLiveThreat) for a remote with no ice. Read by the Runner's own
 * decisions (serverWorth, corpBoardValue's Runner leaf) and the Corp's run gate. An unadvanced card behind ice reads the
 * pool's share, times the measured iced-remote factor behind 2 or more ice (hiddenPool.ts ICED_REMOTE_AGENDA_FACTOR).
 */
export function remoteAgendaOdds(state: GameState, server: { ice: CardInstance[] }, card: CardInstance): number {
  const p = onePool(state, 'runner');
  return rootAgendaChance(state, p, card, 'check', server.ice.length === 0 && bareLiveThreat(state, p));
}

/**
 * An advanced unseen root card's shares, as the price of checking it: only agendas and the cards whose text says they
 * can be advanced can carry advancement counters (rule 1.18.3), so the card is one of the pool's agendas (A) or its
 * advanceable non-agenda root codes, assets and upgrades, never ice (N): an agenda at A / (A + N) (hiddenPool.ts
 * rootCounts' check view), a trap at the advanceable traps over A + N (rootTrapShare's split). With neither in the pool
 * the card is an agenda. Counters an any-card placer put on a card that cannot be advanced (rule 1.18.2) move the BELIEF
 * only (rootCounts): the check keeps A / (A + N), so an advanced card stays worth checking. The engine's isAdvanceable is
 * the one owner of "can be advanced".
 */
export function advancedShares(state: GameState): { agenda: number; trap: number } {
  const agenda = rootCounts(state, onePool(state, 'runner')).advanced.check;
  return { agenda, trap: (1 - agenda) * trapSplit(state).advanced };
}

/**
 * The share of a facedown root card's non-agenda chance that is a trap that springs on access (accessTrap, an asset; a
 * hostile asset whose effect comes at another time, Clearinghouse's or Reaper Function's turn start, is in the rest, an
 * asset to trash, as trapHit prices only the access), one
 * denominator with its agenda share (rootCounts): an unadvanced card is any asset or upgrade of the pool, so traps over
 * the pool's assets and upgrades; an advanced one in the check view (and in the belief while no any-card placer is
 * seen) only an advanceable one, so the advanceable traps over the advanceable assets and upgrades. Memoised per position.
 */
function trapSplit(state: GameState): { all: number; advanced: number } {
  return memo(state, 'trapSplit', () => {
    const p = onePool(state, 'runner');
    const { assets, upgrades, advAssets, advUpgrades } = rootCounts(state, p).pool;
    const traps = p.codes.filter(accessTrap);
    const advTraps = traps.filter(isAdvanceableCode).length;
    return { all: assets + upgrades > 0 ? traps.length / (assets + upgrades) : 0, advanced: advAssets + advUpgrades > 0 ? advTraps / (advAssets + advUpgrades) : 0 };
  });
}

/**
 * A facedown remote root card's trap share, given its agenda share in `view` (the check: remoteAgendaOdds; the belief:
 * hiddenPool.ts rootAgendaBelief): the rest (1 - agenda) split by the kinds the card can be (trapSplit), so agenda,
 * trap and the rest come from one denominator. None where the root allows only an upgrade (runnerRootKinds).
 */
export function rootTrapShare(state: GameState, card: CardInstance, agenda: number, view: 'check' | 'belief'): number {
  if (runnerRootKinds(state, card)?.upgradeOnly) return 0;
  const split = trapSplit(state);
  const advanceable = card.advancementCounters > 0 && !(view === 'belief' && anyPlacerSeen(state));
  return (1 - agenda) * (advanceable ? split.advanced : split.all);
}

/**
 * Whether the Corp could score an agenda from an unadvanced card on its next turn: the advances its next turn pays for
 * (nextTurnMoney.ts corpNextTurn, bonus clicks and known turn-start income included; advancesFrom, 5.2.6a, f), or one click spent on the
 * operation in the Runner's unseen pool that places counters (Seamless Launch: 2, its printed cost paid first), reach the
 * lowest printed advancement requirement among the pool's agendas. The requirement is the printed one and the
 * operation's own play conditions are not read, so it errs toward a threat. A function of the board alone.
 */
export function bareLiveThreat(state: GameState, p: HiddenPool): boolean {
  return memo(state, 'bareLiveThreat', () => liveThreat(state, p));
}
function liveThreat(state: GameState, p: HiddenPool): boolean {
  const needs = poolAgendas(p).map(code => getCardDefinition(code).advancement_cost ?? Infinity);
  if (!needs.length) return false;
  return advanceReach(state, p, corpNextTurn(state)) >= Math.min(...needs);
}

/**
 * The most advancement counters a Corp turn of `clicks` and `credits` can put on one card already installed: its
 * advances (advancesFrom, 5.2.6a, f), or one click spent on an operation in the Runner's unseen pool that places
 * counters (Seamless Launch: 2, its printed cost paid first) and the rest on advances. The operation's own play
 * conditions are not read, so it errs toward a threat. Read by liveThreat and the damage clock's scorable test
 * (effectValues.ts agendaScorable).
 */
export function advanceReach(state: GameState, p: HiddenPool, { clicks, credits }: { clicks: number; credits: number }): number {
  let reach = advancesFrom(clicks, credits);
  for (const code of p.codes) {
    const def = getCardDefinition(code);
    const places = def.type_code === 'operation' ? countersOneUsePlaces(code, state) : 0;
    const rest = places > 1 && clicks > 0 ? advancesFrom(clicks - 1, credits - (def.cost ?? 0)) : -1;
    if (rest >= 0) reach = Math.max(reach, rest + places);
  }
  return reach;
}

/**
 * The R&D accesses priced card by card from what the Runner remembers (rules
 * 7.4.7a: R&D is accessed from the top down): a remembered card counts by
 * the share of its possible places this position is, the rest of each place
 * by the odds for an unseen card. Remembered non-agendas are worth nothing
 * here, so a second run on the same top cards is not worth making; a remembered
 * trap costs what it does there, and an unseen place costs the unseen trap
 * price (`traps`: centralTraps, R-181).
 */
function rdWorth(state: GameState, accesses: number, odds: number, central: number | ((k: number) => number), from = 0, grip = state.runner.grip.length, traps?: CentralTraps, purse?: BreachPurse, noSteal = false, tolled?: ReadonlySet<string>): number {
  let value = 0;
  eachRdPlace(
    state,
    from,
    accesses,
    (e, share, i) => {
      const def = getCardDefinition(e.code);
      // R-205: a marked agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b); one
      // that wins pays it at no price and takes no 'when stolen' damage (10.3.1a, c)
      // R-246 (red team F2): an access after others of this breach reads a steal toll on what they may have spent (prior)
      const agenda = { instanceId: e.id ?? '', cardCode: e.code } as CardInstance;
      if (def.type_code === 'agenda') value += noSteal ? 0 : share * accessSteal(state, 'rd', agenda, stealWorth(state, def.agenda_points ?? 1, P(K.denyCentral), stolenPointsOf(e.code, 'rd')), stealHit(state, 'rd', agenda, grip, purse, { tolled, prior: i - from }), purse, stealWins(state, stolenPointsOf(e.code, 'rd'))).net;
      // R-181: a remembered trap at this place costs its share of what it does here (Byte! seen on top)
      else if (traps) value -= share * traps.known(e.code);
    },
    (i, seen) => {
      value += Math.max(0, 1 - seen) * (odds * (typeof central === 'number' ? central : central(i - from)) - (traps?.unseen ?? 0));
    },
  );
  return value;
}

/**
 * The chance an R&D breach's accesses steal a winning agenda, place by place as rdWorth prices them: 1 less
 * the chance no place does. A known agenda counts only where its additional cost is payable (1.16.10b). `counts`: which
 * known agendas count (bestOfRdWorth counts every agenda, unseenWin then the unseen agenda odds).
 */
function rdWin(state: GameState, accesses: number, unseenWin: number, from = 0, purse?: BreachPurse, counts = (code: string) => knownWins(state, 'rd', code, purse)): number {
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
 * R&D's places `from` .. `from + accesses - 1` (rules 7.4.7a: top down), read against the Runner's marks for R&D's odds
 * (rdOddsMarks: a card seen before a shuffle is in R&D at 1 / n0 a place, not where an exact mark is; a placed mark that
 * may have left prices as unseen, a share keeps its odds). For each place, `onMark` for every mark that can hold it with
 * its share there, then `onPlace` with the place's seen share (the sum of those shares). The one place loop of rdWorth
 * and rdWin.
 */
export function eachRdPlace(state: GameState, from: number, accesses: number, onMark: (e: RdKnownCard, share: number, i: number) => void, onPlace: (i: number, seen: number) => void): void {
  const marks = rdOddsMarks(state);
  const exact = new Set(marks.filter(e => !e.n0 && e.lo === e.hi).map(e => e.lo));
  for (let i = from; i < Math.min(from + accesses, state.corp.rd.length); i++) {
    let seen = 0;
    for (const e of marks) {
      if (i < e.lo || i > e.hi || (e.n0 && exact.has(i))) continue;
      const share = 1 / (e.n0 ?? e.hi - e.lo + 1);
      seen += share;
      onMark(e, share, i);
    }
    onPlace(i, seen);
  }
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

/**
 * A rig card's breach ability used now (CardAI.abilityBreach: Cataloguer's "[click], hosted power counter: Breach R&D"):
 * a breach with no run, so no ice is passed and no run ability applies (rule 6.9.5; the engine's breachOutsideRun), priced
 * by the breach owner (serverValueWin, with the breach-time accesses of breachAccesses) on `paid`, the board with the
 * ability's cost paid. An earlier successful run there this turn is the repeat serverValue reads (the same top card, unless
 * it changed); a top card the Runner has seen is priced as what it is (R&D marks).
 */
export function abilityBreachWorth(paid: GameState, server: string, memory?: RunnerMemory): { value: number; win: number } {
  const extra = breachAccesses(paid, server);
  const priced = serverValueWin(paid, server, extra.accesses, memory);
  return { value: priced.value - extra.cost, win: priced.win };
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
    const need = getCardScript(card.cardCode)?.abilities?.[breach.ability]?.clicks ?? 0;
    const paid = arrange.counter === breach.counter ? counters(card, arrange.counter) >= 2 : counters(card, arrange.counter) >= 1 && counters(card, breach.counter) >= 1;
    if (clicks < need || !paid) continue;
    const worth = bestOfRdWorth(state, arrange.seen) - need * runClick(state) - counterWorth(state, card, arrange.counter) - counterWorth(state, card, breach.counter);
    best = best === undefined ? worth : Math.max(best, worth);
  }
  return best;
}

/** serverValue in credits. */
/** Stands in for an agenda the Runner can't see: only other cards' additional costs to steal count (Magistrate Revontulet). */
const UNSEEN_AGENDA = { instanceId: '', cardCode: '' } as CardInstance;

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
  return state.activeRun ? state.runner.clicks : state.runner.clicks - 1 - additionalRunCost(state, serverId).clicks - bioroidClicks(state, state.corp.servers[serverId]?.ice ?? []);
}

/**
 * The credits the Runner has left at the access of a run on this
 * server, for a trash of `trash` (else for a steal's additional costs), and the credit pool's part of them. The one owner
 * of "the credits left at the access": stealTax and trashNet read it. A stopgap: R-14l (the walk's end board) replaces it.
 *  - The spend. Before the run (or at its initiation): icePrice's credits over the server's rezzed ice, plus the approach
 *    toll (approachCost) at the clicks then. The tank is priced 0 credits there though the encounter may break
 *    (encounterAction breaks every subroutine priced 1 or more; the Tithe board is pinned under R-14l).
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
  // R-211: the run that breaches this server (breachedServer: Maintenance Access's HQ on its
  // Archives run, Eru's R&D), its ice ahead the attacked server's (creditsAhead)
  if (run && breachedServer(run) === serverId && run.phase !== 'initiation') {
    const at = iceAtPosition(state);
    const now = encounteredIce(state);
    const current = run.encounter && now ? iceCreditNeed(state, now, run.encounter.broken) : run.phase === 'approach_ice' && at?.isRezzed ? iceCreditNeed(state, at) : 0;
    spend = creditsAhead(state) + current;
  } else if (server) {
    const ice = server.ice.reduce((n, c) => n + (c.isRezzed ? icePrice(state, c).credits : 0), 0);
    // Before the run, its additional credits to run the server too (6.9.1a: Cold Site Server, Reduced Service)
    spend = ice + additionalRunCost(state, serverId).credits + (approachCost(state, serverId, accessClicks(state, serverId), runBudget(state, serverId) - ice)?.credits ?? 0);
  }
  const budget = runBudget(state, serverId);
  const only = trash ? availableCredits(state, 'runner', { kind: 'trash', card: trash }) - availableCredits(state, 'runner') : 0;
  const pool = state.runner.credits - Math.max(0, spend - Math.max(0, budget - state.runner.credits));
  return { left: Math.max(0, budget - spend) + only + successCredits(state, isCentral(serverId)), pool: Math.max(0, pool) };
}

/**
 * The chance a random HQ access is an agenda, counting the cards the Runner knows are in HQ (accessed there,
 * or revealed) at what they are and only the rest at `odds`, an unseen HQ card's (hiddenPool.ts zoneAgendaOdds).
 */
export function hqAgendaOdds(state: GameState, odds: number): number {
  // The seen cards surely still there, agendas and the rest (hiddenPool.ts hqKnown; 10.2.2b, 1.12.3)
  return hqMix(state, k => Math.min(k.agendas, k.known), unseen => unseen * odds, odds);
}
const isAgendaCode = (code: string) => getCardDefinition(code).type_code === 'agenda';

/**
 * What is still to come in a breach under way (rules 7.3.4: candidates are chosen one at a time until none is left),
 * as counts and the cards the Runner has seen, never which unseen card comes next: the root cards not chosen yet, how
 * many more cards the zone gives (7.3.5: the random access limit is set when the breach begins; 7.3.5c: a chosen
 * candidate counts toward it) and, for R&D, how far down the next one is (7.4.1c, 7.4.7: top down).
 */
export interface BreachRest {
  /** The breach under way (breachRest): its root cards not chosen yet, its zone's accesses left, the cards chosen. */
  under?: { root: Set<string>; zoneLeft: number; chosen: Set<string> };
  /** The walk's end board's purse at the access, read in place of accessCredits and accessClicks. */
  purse?: BreachPurse;
  /**
   * R-204: the walk's end that cannot steal or trash (its row 19, "the Runner cannot
   * steal or trash"): every steal and trash worth 0, an unseen root card's asset term 0, a known trap priced by what it does
   * (the access still happens), the rezzed cards' hits and BANGUN's kept (runner/walkWorth.ts endParts: min(0, that)).
   */
  noSteal?: boolean;
  /** R-246 (red team F3): the first-each-turn tolls (by card code) this breach has already used: none charged again. */
  tolled?: ReadonlySet<string>;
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
   * R-146 (S5): the worth of each kept credit of `runOnly` (not the fund's), in the order they pay (cardCredits.ts: the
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

function breachRest(state: GameState): BreachRest | undefined {
  const run = state.activeRun;
  if (!run?.breached || !run.breach) return undefined;
  // The card a prompt is about is being accessed now: not still to come
  const prompt = activePrompt(state);
  const current = prompt && 'cardInstanceId' in prompt ? prompt.cardInstanceId : undefined;
  return {
    under: {
      root: new Set(run.breach.root.filter(id => id !== current)),
      zoneLeft: run.breach.zoneLeft,
      chosen: new Set([...run.breach.chosen, ...(current ? [current] : [])]),
    },
  };
}

/**
 * R-246: what a steal does to the Runner: `price`, in the model's units; `damage`, the damage it takes (the flatline test
 * and the grip a steal set's next step holds); `spend`, the clicks and credits an `unless` toll is paid with (spent from
 * the purse with the steal); `used`, the first-each-turn tolls it uses (a breach's `tolled`).
 */
export interface StealHit { price: number; damage: number; spend?: { clicks: number; credits: number }; used?: string[] }
const NO_STEAL_HIT: StealHit = { price: 0, damage: 0 };
/** Where a steal is priced: the breach's used tolls; `prior`, the accesses of this breach before this one, each counted as a steal that paid an `unless` toll where it could (red team F2, the cautious side). */
export interface StealAt { tolled?: ReadonlySet<string>; prior?: number }

/** The steal tolls a steal to come fires (tollCards less the first-each-turn ones already used). */
const freshStealTolls = (state: GameState, tolled?: ReadonlySet<string>): TollCard[] => tollCards(state, 'stealToll').filter(t => tollFresh(state, t, tolled));
/** Red team F3: the breach's used first-each-turn tolls after a steal (Phật fires on the turn's first steal only). */
const useTolls = (tolled: ReadonlySet<string> | undefined, hit: StealHit): ReadonlySet<string> | undefined => (hit.used?.length ? new Set([...(tolled ?? []), ...hit.used]) : tolled);
/** A purse for a no-purse steal read that spends a toll: the access's clicks and credits (stealTax's no-purse read). */
const accessPurseOf = (state: GameState, serverId: string): BreachPurse => ({ pool: accessCredits(state, serverId).left, runOnly: 0, fund: 0, clicks: accessClicks(state, serverId), keptRates: [] });
const spendOn = (purse: BreachPurse, spend: { clicks: number; credits: number }): BreachPurse => {
  const { after } = purseSpend(purse, spend.credits);
  return { ...after, clicks: after.clicks - spend.clicks };
};

/**
 * R-246: the one owner of what stealing `agenda` does to the Runner (registry "What a steal does to the Runner"): the
 * agenda's own damage (stealDamage: Fujii Asset Retrieval's "When this agenda is scored or stolen, do 2 net damage") plus
 * the active steal tolls (cards/types.ts AccessToll: Thule Subsea's 1 core damage unless the Runner spends [click] and
 * 2[credit], rules 1.16.11b; Phật Gioan Baotixita's 1 net plus up to 2 counters, the first steal each turn), at the grip
 * it holds then. An accessed agenda must be stolen (1.17.3d), and damage more than the grip flatlines (10.4.4): priced by
 * hurtPrice (damageWorth, no draw-back: no click comes between the ice and the access; coreDamageWorth). An `unless`
 * toll is paid or taken, whichever is cheaper; paid only where its cost and the steal's own can all be paid (1.16.1;
 * stealTax on the purse, or the access's clicks and credits with none). A steal that wins takes none of it
 * (accessSteal's `wins`: 10.3.1a, c). `cost`: the steal's own additional cost (stealCost; the stand-in's for an unseen one).
 */
export function stealHit(state: GameState, serverId: string, agenda: CardInstance, grip: number, purse?: BreachPurse, at: StealAt = {}, cost0?: ReturnType<typeof stealCost>): StealHit {
  const own = agenda.cardCode ? stealDamage(agenda.cardCode, state) : 0;
  const tolls = freshStealTolls(state, at.tolled);
  if (!tolls.length) return own > 0 ? { price: damageWorth(state, own, false, grip, true), damage: own } : NO_STEAL_HIT;
  fire('toll');
  const cost = cost0 ?? stealCost(state, agenda);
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
    const price = pay + hurtPrice(state, dn, dc, tags, g, () => tagCost(state));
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
const knownWins = (state: GameState, serverId: string, code: string, purse?: BreachPurse): boolean =>
  stealWins(state, stolenPointsOf(code, serverId)) && stealTax(state, serverId, { instanceId: '', cardCode: code } as CardInstance, purse) !== null;
/**
 * The agendas still in the Runner's hidden-card pool (hiddenPool.ts; the decklist less
 * what is public and what the engine's marks hold certain): their mean points (the decklist's mean, agendaOdds' `points`,
 * with none left), each one's code and points. The Runner view's central reads (serverWorth's unseen central and
 * Archives card, unseenStealHit) price an unseen agenda by these, so a scored or known agenda is not in its average.
 */
function unseenAgendas(state: GameState): { points: number; codes: string[]; each: number[] } {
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
 * One random HQ access to an agenda, in the steal's worth: the agendas the Runner surely knows are there each at its own
 * points and steal damage (as rdWorth prices a marked R&D agenda), the cards it doesn't know at the
 * unseen odds times `central` (hqKnown's counts, 10.2.2b, 1.12.3).
 */
function hqAgendaWorth(state: GameState, odds: number, central: number, grip: number, purse?: BreachPurse, at: StealAt = {}): number {
  // R-205: each sure agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b)
  const sure = (k: { agendas: number }) =>
    sureHqCodes(state).filter(isAgendaCode).slice(0, k.agendas).reduce((n, c) => {
      const agenda = { instanceId: '', cardCode: c } as CardInstance;
      return n + accessSteal(state, 'hq', agenda, stealWorth(state, getCardDefinition(c).agenda_points ?? 1, P(K.denyCentral), stolenPointsOf(c, 'hq')), stealHit(state, 'hq', agenda, grip, purse, at), purse, stealWins(state, stolenPointsOf(c, 'hq'))).net;
    }, 0);
  return hqMix(state, sure, unseen => unseen * odds * central);
}

/**
 * R-205, R-155: the one owner of a steal at an access, read by
 * the walk (serverWorth, rdWorth, hqAgendaWorth) and by the access decision (the steal-cost prompt). `worth` is the
 * steal's worth, an input (stealWorth, or a set's marginal worth); `hit` its damage. With no additional cost the steal is
 * forced (rule 1.17.3d): worth less the hit, below 0 if the damage costs more. With one (stealCost: clicks or credits;
 * Daniela's grip cost is tracker R-213) the Runner pays all of it at once or none (1.16.10b) and may decline it
 * (1.16.10a): none where it can't be paid (stealTax null) or where the steal is not worth its cost and its damage
 * (declining saves both). `after`: the purse the steal leaves (spent only when the steal is taken). `wins` (the caller's
 * stealWins on the agenda's points): the steal ends the game, so no damage and its payable cost at no price.
 */
export function accessSteal(state: GameState, serverId: string, agenda: CardInstance, worth: number, hit: StealHit, purse?: BreachPurse, wins = false, cost: ReturnType<typeof stealCost> = stealCost(state, agenda)): { net: number; after?: BreachPurse } {
  // A steal that wins ends the game at the checkpoint (10.3.1c) before its 'when stolen' damage and tolls
  // resolve (10.3.1a), and its additional cost, payable, buys the game: priced 0 (an unpayable one stays unpayable)
  if (wins) fire('winSteal'); // the lockstep's `winSteal` tag: a winning steal through the owner
  const damage = wins ? 0 : hit.price;
  // R-246: an `unless` toll paid (Thule's click and 2 credits) leaves the purse with the steal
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

/** F173: can the Runner pay every additional cost to steal `agenda` here (rules 1.16.10b)? From a plain state with no purse. */
export const canPaySteal = (state: GameState, serverId: string, agenda: CardInstance = UNSEEN_AGENDA, purse?: BreachPurse): boolean => stealTax(state, serverId, agenda, purse) !== null;

/**
 * R-154: an unseen agenda's steal. The cost, the decline and the damage are each agenda's own, averaged
 * over the agendas still in the Runner's hidden-card pool (unseenAgendas' codes): Méliès City Luxury Line's click counts for
 * Méliès's share. The worth: the pool's mean points for every agenda (today's price), or each agenda's own points where one
 * of them wins (unseenStealWorth: 1.17.1, 10.3.1c), each winning share through accessSteal's `wins`. Where no agenda there wins or adds a cost of its own, every agenda
 * pays the same (the stand-in's: Magistrate Revontulet's), so it is the stand-in's steal at the pool's mean damage
 * (stealHit).
 */
function unseenSteal(state: GameState, serverId: string, deny: number, purse: BreachPurse | undefined, grip: number, at: StealAt = {}): number {
  const { codes, each, points: mean } = unseenAgendas(state);
  const anyWins = each.some(p => stealWins(state, p));
  const own = codes.map(c => ({ instanceId: '', cardCode: c }) as CardInstance);
  if (!codes.length || (!anyWins && !memo(state, 'ownStealCost', () => own.some(c => ownStealCost(state, c))))) {
    return accessSteal(state, serverId, UNSEEN_AGENDA, unseenStealWorth(state, deny, mean), unseenStealHit(state, serverId, grip, purse, at), purse, !codes.length && stealWins(state, mean)).net;
  }
  // The board's part once (every card's but the agenda's own, stealCost's sum), each agenda's own part added
  const board = stealCost(state, UNSEEN_AGENDA);
  const costOf = (c: CardInstance) => {
    const mine = getCardScript(c.cardCode)?.stealCost?.(state, c, c);
    return { clicks: board.clicks + (mine?.clicks ?? 0), credits: board.credits + (mine?.credits ?? 0), gripToBottom: board.gripToBottom + (mine?.gripToBottom ?? 0), programs: (board.programs ?? 0) + (mine?.programs ?? 0) };
  };
  const flat = stealWorth(state, mean, deny);
  return own.reduce((n, c, i) => n + accessSteal(state, serverId, c, anyWins ? stealWorth(state, each[i], deny) : flat, stealHit(state, serverId, c, grip, purse, at, costOf(c)), purse, anyWins && stealWins(state, each[i]), costOf(c)).net, 0) / own.length;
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
 * R-246/R-247: the active Corp cards with a steal or trash toll (cards/types.ts AccessToll): the identity, and the
 * installed cards (rezzed where the fact says) while the board meets `when`; memoised per board. The trashed card's own
 * `self` toll is read by trashHit from the card itself.
 */
type TollCard = { code: string; card: CardInstance; toll: AccessToll };
function tollCards(state: GameState, kind: 'stealToll' | 'trashToll'): TollCard[] {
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
const tollDamage = (t: { card: CardInstance; toll: AccessToll }): number =>
  (t.toll.damage?.n ?? 0) + (t.toll.damage?.plusCounters ? Math.min(t.toll.damage.plusCounters.max, counters(t.card, t.toll.damage.plusCounters.kind)) : 0);
/**
 * What `n` damage (`core` of it core damage) and `tags` tags cost the Runner at `grip`: damageWorth (a flatline past the
 * grip, rule 10.4.4), each core damage's hand slot (coreDamageWorth), each tag at `tag`.
 */
function hurtPrice(state: GameState, n: number, core: number, tags: number, grip: number, tag: () => number): number {
  return (n > 0 ? damageWorth(state, n, false, grip, true) : 0) + (core > 0 ? core * coreDamageWorth(state) : 0) + (tags > 0 ? tags * tag() : 0);
}

/** R-247: what a trash does to the Runner: its price and the first-each-turn tolls it uses (a breach's `tolled`). */
export interface TrashHit { price: number; used: string[] }
/**
 * R-247: the one owner of what trashing `card` does to the Runner (registry "What a trash does to the Runner"): the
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

/**
 * A trash of this accessed root card: its worth as left (RUNNER-ASSET-TRASH, corpCardValue's `left`) less the engine's
 * trash cost on the Runner's slide, less what the trash does to the Runner (trashHit: a tag priced by tagCost after the
 * trash is paid, a toll's damage at `grip`); never below 0, and 0 where the engine offers no trash (offerMidAccess: the
 * cost, the credits that can pay it, cannotStealOrTrash, the grip cost): a trash is the Runner's choice (rules 1.19.2, 7.1.5).
 */
function trashNet(state: GameState, card: CardInstance, serverId: string, at: BreachPurse | undefined, grip: number, tolled?: ReadonlySet<string>): number {
  return at ? accessTrash(state, card, at, grip, tolled)?.net ?? 0 : trashNetNoPurse(state, card, serverId, grip, tolled);
}

/** trashNet without a purse (runRestWorth and accessCredits: no purse). */
function trashNetNoPurse(state: GameState, card: CardInstance, serverId: string, grip: number, tolled?: ReadonlySet<string>): number {
  const cost = trashCost(state, card);
  if (cost == null || cannotStealOrTrash(state, card)) return 0;
  // The credits left at the access, after the run's ice (accessCredits), not the purse before the run
  const { left: purse, pool } = accessCredits(state, serverId, card);
  if (purse < cost || state.runner.grip.length < (getCardScript(card.cardCode)?.trashGripCost ?? 0)) return 0;
  fire('trash');
  // Inside a draw's average the trashed card at its listed keep (averagedCardValue: the board price would loop there)
  const net = averagedCardValue(card, state, 'runner', true) - creditCost(state, cost);
  // The pool pays what the other credits that can pay a trash do not (spendCredits pays those first); the ice took its part first
  const left = pool - Math.max(0, cost - Math.max(0, purse - pool));
  const tag = () => memo(state, `tagAfterTrash:${left}`, () => tagCost({ ...state, runner: { ...state.runner, credits: left } }));
  return Math.max(0, net - trashHit(state, card, grip, tag, tolled).price);
}

/**
 * R-225: the Corp's loss when the Runner trashes this accessed card, read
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
 * The damage clock's step (registry V18: flatlineOdds x flatlineWorth) of trashing `card` from HQ: the clock as it stands
 * less the clock with the card gone from HQ and from the Runner's knowledge of it (the engine's forgetInHand), read as
 * creditClock reads it (corpTurn off, lifeGrip without draws at `grip`). Only an operation whose entry states its own-turn
 * damage moves it (Measured Response, Complete Image), as certainHit counts it from HQ: a hand card's worth (heldWorth)
 * does not price the hit. An installed card's worth is its entry's (corpCardValue; Reaper Function, Clearinghouse price
 * their damage with damageWorth), so it takes no step here; an R&D card is no certain hit. The walk's end board keeps
 * the accessed card (runner/read.ts runOutcome), so the playout's leaf does not read the drop a second time.
 */
export function trashClockStep(state: GameState, card: CardInstance, grip = state.runner.grip.length): number {
  if (cardDef(card).type_code !== 'operation' || CARDS[card.cardCode]?.corpTurnDamage === undefined) return 0;
  if (!state.corp.hq.some(c => c.instanceId === card.instanceId)) return 0;
  const gone: GameState = { ...state, corp: { ...state.corp, hq: state.corp.hq.filter(c => c.instanceId !== card.instanceId) } };
  forgetInHand(gone, 'corp', [card]);
  const odds = (b: GameState) => flatlineOdds(b, lifeGrip(b, grip, false), false);
  return flatlineWorth(state) * Math.max(0, odds(state) - odds(gone));
}

/**
 * trashNet on the walk's purse: the net, never below 0, and the purse the trash leaves; undefined where the engine offers
 * no trash or the purse can't pay it. Only the part of the cost that is not the fund's is priced on the slide (purseSpend).
 * The tag after the trash is priced at the access's clicks (accessTag). The one owner of a trash at an access, read by the
 * walk (purseTrashes) and by the access decision (accessAnswer); the card's worth by its zone (trashedWorth, R-225).
 */
export function accessTrash(state: GameState, card: CardInstance, at: BreachPurse, grip = state.runner.grip.length, tolled?: ReadonlySet<string>): { net: number; after: BreachPurse; used: string[] } | undefined {
  const cost = trashCost(state, card);
  if (cost == null || cannotStealOrTrash(state, card)) return undefined;
  const { left: purse, only } = purseCredits(state, at, card);
  if (purse < cost || state.runner.grip.length < (getCardScript(card.cardCode)?.trashGripCost ?? 0)) return undefined;
  fire('trash');
  const { slide, cards, after } = purseSpend(at, cost, only);
  const net = trashedWorth(state, card) + trashClockStep(state, card, grip) - creditCost(state, slide) - cards;
  const hit = trashHit(state, card, grip, () => accessTag(state, at, after.pool), tolled);
  return { net: Math.max(0, net - hit.price), after, used: hit.used };
}

/** The walk's end board after the access spent part of its purse: the pool's credits are the board's. */
const spentBoard = (state: GameState, purse: BreachPurse): GameState => (purse.pool === state.runner.credits ? state : { ...state, runner: { ...state.runner, credits: purse.pool } });

/**
 * The trashes of one breach on one purse, spent once. The best net trash first (each priced
 * on the board its purse leaves), then the best of the rest on what that one leaves, until none is worth a credit or none
 * can be paid. The steal taxes were spent before (serverWorth: a steal is forced, rule 1.17.3d). The credits only a trash
 * of one card can use are read for each card as the engine has them (purseCredits), not spent from the purse.
 */
function purseTrashes(state: GameState, cards: CardInstance[], purse: BreachPurse, grip: number, tolled0?: ReadonlySet<string>): number {
  let value = 0;
  let left = cards;
  let board = spentBoard(state, purse);
  let at = purse;
  // R-247: a first-each-turn toll (Hostile Architecture) is charged on the first trash taken, not on every one after
  let tolled = tolled0;
  while (left.length) {
    let best: { card: CardInstance; net: number; after: BreachPurse; used: string[] } | undefined;
    for (const card of left) {
      const t = accessTrash(board, card, at, grip, tolled);
      if (t && t.net > 0 && (!best || t.net > best.net)) best = { card, ...t };
    }
    if (!best) break;
    value += best.net;
    if (best.used.length) tolled = new Set([...(tolled ?? []), ...best.used]);
    at = best.after;
    board = spentBoard(state, at);
    left = left.filter(c => c !== best.card);
  }
  return value;
}

/** The share of the Runner's unseen agendas (its pool, whole points: 1.17.1) whose steal wins; the mean's when the pool is empty. */
const winFrac = (state: GameState, points: number): number => {
  const { each } = unseenAgendas(state);
  if (!each.length) return stealWins(state, points) ? 1 : 0;
  return each.filter(p => stealWins(state, p)).length / each.length;
};
/** Where serverWorth writes the chance its breach steals the game (10.3.1c), for serverValueWin. */
interface BreachWin {
  win: number;
}
function serverWorth(state: GameState, serverId: string, extraAccesses: number, memory: RunnerMemory | undefined, repeat: number, rest?: BreachRest, grip = state.runner.grip.length, out?: BreachWin): number {
  const server = state.corp.servers[serverId];
  const odds = serverId === 'hq' ? zoneAgendaOdds(state).hq : serverId === 'rd' ? zoneAgendaOdds(state).rd : agendaOdds(state).odds; // by zone (hiddenPool.ts zoneAgendaOdds); facedown Archives the pool's
  const { points } = unseenAgendas(state);
  const under = rest?.under;
  const purse = rest?.purse;
  const tolled = rest?.tolled;
  const noSteal = !!rest?.noSteal;
  if (noSteal) fire('noSteal');
  // The chance the breach steals the game, 1 less the chance no steal does; `fw` the share of
  // the unseen agendas whose steal wins where the stand-in's additional cost can be paid (none on an end that cannot steal)
  const fw = noSteal || !canPaySteal(state, serverId, UNSEEN_AGENDA, purse) ? 0 : winFrac(state, points);
  let miss = 1;
  const central = noSteal ? 0 : unseenSteal(state, serverId, P(K.denyCentral), purse, grip, { tolled });
  // R-246 (red team F2): with a steal toll on the board, a central's k-th access reads it after k earlier steals (StealAt.prior)
  const tolls = !noSteal && freshStealTolls(state, tolled).length > 0;
  const centralAt = (k: number) => (k === 0 ? central : unseenSteal(state, serverId, P(K.denyCentral), purse, grip, { tolled, prior: k }));
  let value = 0;
  if (serverId === 'rd') {
    // In a breach: the cards left to the random access limit, from below the ones already chosen (a count only)
    const traps = centralTraps(state, 'rd', grip, purse);
    const c = tolls ? centralAt : central;
    value = under ? rdWorth(state, under.zoneLeft, odds, c, state.corp.rd.filter(c => under.chosen.has(c.instanceId)).length, grip, traps, purse, noSteal, tolled) : rdWorth(state, 1 + extraAccesses, odds, c, 0, grip, traps, purse, noSteal, tolled);
    if (!noSteal) miss = 1 - rdWin(state, under ? under.zoneLeft : 1 + extraAccesses, odds * fw, under ? state.corp.rd.filter(c => under.chosen.has(c.instanceId)).length : 0, purse);
  }
  else if (serverId === 'hq') {
    const unchosen = under ? state.corp.hq.filter(c => !under.chosen.has(c.instanceId)).length : state.corp.hq.length;
    const accesses = under ? under.zoneLeft : 1 + extraAccesses;
    // R-181: each access less what a trap there would do (centralTraps), outside the hqRepeat debt's factor
    const traps = unchosen === 0 ? 0 : centralTraps(state, 'hq', grip, purse).hq();
    const repeatFactor = plan().runnerDebts.hqRepeat ? 0.5 ** repeat : 1;
    if (tolls && unchosen > 0) {
      // R-246 (red team F2): each access priced after the ones before it (StealAt.prior)
      value = 0;
      for (let k = 0; k < Math.min(accesses, unchosen); k++) value += hqAgendaWorth(state, odds, centralAt(k), grip, purse, { tolled, prior: k }) * repeatFactor - traps;
    } else {
      const steals = noSteal ? 0 : hqAgendaWorth(state, odds, central, grip, purse, { tolled });
      value = unchosen === 0 ? 0 : Math.min(accesses, unchosen) * (steals * repeatFactor - traps);
    }
    if (unchosen > 0 && !noSteal) {
      const win = hqMix(state, k => sureHqCodes(state).filter(isAgendaCode).slice(0, k.agendas).filter(c => knownWins(state, 'hq', c, purse)).length, rest => rest * odds * fw);
      miss = (1 - Math.min(1, win)) ** Math.min(accesses, unchosen);
    }
  }
  else if (serverId === 'archives') {
    if (repeat > 0 || noSteal) return 0;
    const faceUp = state.corp.archives.faceUp.filter(c => cardDef(c).type_code === 'agenda' && !under?.chosen.has(c.instanceId));
    // Facedown cards are ones the Corp chose to put there (discards,
    // Hansei Review); a Corp rarely chooses an agenda, with or without ice there
    const share = archivesAgendaShare(state);
    // A facedown card the Runner surely knows is what it is (a known agenda a sure steal), the rest unseen
    const known = certainInArchives(state).map(([code, n]) => ({ n, def: getCardDefinition(code), c: { instanceId: '', cardCode: code } as CardInstance }));
    const unseen = state.corp.archives.faceDown.length - known.reduce((n, k) => n + k.n, 0);
    // R-209: the agendas it surely steals here are one set (Archives is accessed whole, 7.3.2), priced by the
    // set's owner (stealSet): each step on the purse and grip the steps before it left; where some order reaches 7
    // (10.3.1c) the unseen ones add nothing, else they add their odds
    const knownAgendas = known.filter(k => k.def.type_code === 'agenda');
    // M4: the order stealSet tries first: the cheapest additional costs first, then the most points (an unpayable one last)
    const sureCards = [...faceUp, ...knownAgendas.flatMap(k => Array<CardInstance>(k.n).fill(k.c))]
      .map(c => ({ c, tax: stealTax(state, serverId, c, purse) ?? Infinity }))
      .sort((x, y) => x.tax - y.tax || (cardDef(y.c).agenda_points ?? 1) - (cardDef(x.c).agenda_points ?? 1))
      .map(x => x.c);
    const set = stealSet(state, serverId, sureCards, purse, grip, 0, tolled);
    miss = set.won ? 0 : (1 - Math.min(1, share * fw)) ** Math.min(P(K.archivesUnseenCap), unseen);
    value = set.value + (set.won ? 0 : Math.min(P(K.archivesUnseenCap), unseen) * share * unseenSteal(state, serverId, 0, purse, grip, { tolled }));
  }
  if (repeat > 0 && server.isRemote) return 0;
  // Counters the Corp may still place on an advanceable root card before the access (Pravdivost, Vasilisa, Syailendra,
  // Akhet); a placing subroutine is broken where the Runner has a plan for one subroutine of that ice
  const placed = placedBeforeAccess(state, serverId, ice => bestBreakPlan(state, ice, 1) !== null);
  const placedOn = (card: CardInstance) => card.advancementCounters + (placed > 0 && isAdvanceable(card) ? placed : 0);
  // On the walk's purse, one purse spent once over the root. A known steal's additional cost is paid
  // first, because the steal is forced unless the Runner declines that cost (rules 1.17.3d, 1.16.10a); the trashes are
  // priced after the loop on what the steals leave (purseTrashes). `at` and `board`: the purse left and its board.
  // R-155: the purse is spent only by a steal the Runner takes (accessSteal: a declined one leaves it)
  let at = purse;
  let board = state;
  const trashes: CardInstance[] = [];
  // A steal that wins (10.3.1c) is the game: its cost paid at no price where payable, no damage (accessSteal's
  // `wins`), and the breach's win chance is 1 where it is taken
  // R-246: the root's steals read the tolls this breach has not used (red team F3)
  let rootTolled = tolled;
  const steal = (card: CardInstance, worth: number): { net: number } => {
    if (noSteal) return { net: 0 };
    const wins = stealWins(state, stolenPointsOf(card.cardCode, serverId));
    const hit = stealHit(state, serverId, card, grip, at, { tolled: rootTolled });
    const taken = accessSteal(at ? board : state, serverId, card, worth, hit, at, wins);
    if (!wins && hit.used?.length) {
      const cost = stealCost(state, card);
      if (taken.net > 0 || (!cost.clicks && !cost.credits)) rootTolled = useTolls(rootTolled, hit);
    }
    if (wins && taken.net > 0) miss = 0;
    if (at && taken.after && taken.after !== at) {
      at = taken.after;
      board = spentBoard(board, at);
    }
    return taken;
  };
  for (const card of server.root) {
    if (under && !under.root.has(card.instanceId)) continue;
    if (card.faceUp && cardDef(card).type_code === 'agenda') {
      // A faceup agenda: a sure steal, public to both sides. Under BANGUN it costs 2 meat damage and a tag;
      // installed faceup by its own text (Sacrifice Zone Expansion, rules 3.2.3a) it costs nothing extra
      const bangun = runFactsOf(state.corp.identity.cardCode)?.faceupAgendaAccess;
      if (bangun && grip < bangun.meatDamage) return 0; // the grip after the ice's damage, as below (rule 10.4.4)
      const stolen = steal(card, stealWorth(state, cardDef(card).agenda_points ?? 1, P(K.denyRemote), stolenPointsOf(card.cardCode, serverId)));
      // On the purse, BANGUN's tag is priced at the access's clicks and the credits the steal left. BANGUN hits on the access, so whether the steal is taken, declined or can't be paid
      const tag = bangun ? (at ? accessTag(board, at, at.pool) : tagCost(state)) : 0;
      value += stolen.net - (bangun ? damageWorth(state, bangun.meatDamage, false, grip, true) + bangun.tags * tag : 0);
      continue;
    }
    // Seen by the engine's mark too (hiddenFromRunner: runnerKnows, set on access), as the one hidden-card
    // pool counts it, so a reader without the Runner AI's map (a Corp model of the Runner, a test) never prices a known
    // card as unknown while the pool has taken it out
    if (!card.isRezzed && (memory?.has(card.instanceId) || !hiddenFromRunner(card))) {
      // Seen it: only worth coming back to trash it, and never into a known trap. On an end that cannot steal
      // or trash the access is already made, so the trap is priced by what it does
      if (accessTrap(card.cardCode)) {
        if (!noSteal) return 0;
        value -= trapCost(state, card.cardCode, placedOn(card), 'remote', grip, purse);
        continue;
      }
      // An agenda left behind (its additional cost to steal unpaid, Méliès City Luxury Line): back for it when it can pay
      if (cardDef(card).type_code === 'agenda') {
        value += steal(card, stealWorth(state, cardDef(card).agenda_points ?? 1, P(K.denyRemote), stolenPointsOf(card.cardCode, serverId))).net;
        continue;
      }
      if (noSteal) continue;
      if (purse) trashes.push(card);
      else value += trashNet(state, card, serverId, undefined, grip, tolled);
    } else if (!card.isRezzed) {
      const agenda = remoteAgendaOdds(state, server, card);
      // Not an agenda: a trap (Urtica: 2 net damage plus its counters) or an asset to trash; none where the root
      // holds only an upgrade (runnerRootKinds; a trap is an asset, isTrap)
      const trapShare = rootTrapShare(state, card, agenda, 'check');
      if (!noSteal) miss *= 1 - Math.min(1, agenda * fw);
      const steal = noSteal ? 0 : unseenSteal(state, serverId, rootDeny(card), purse, grip, { tolled: rootTolled });
      value += agenda * steal - trapShare * trapHit(state, card.advancementCounters, grip, purse, placed) + (noSteal ? 0 : 1 - agenda - trapShare);
    } else {
      // R-181: a rezzed card that hurts on access (Angelique Garza Correa: 2 meat if the Corp pays 2) costs
      // what it does (trapCost; it is public). Its trash is offered only after its damage (7.3.4), so none after a flatline
      // (10.4.4)
      value -= trapCost(state, card.cardCode, placedOn(card), 'rezzed', grip, purse);
      if (accessDamage(state, card.cardCode, placedOn(card), 'rezzed') > grip || noSteal) continue;
      if (purse) trashes.push(card);
      else value += trashNet(state, card, serverId, undefined, grip, tolled);
    }
  }
  if (out) out.win = Math.min(1, Math.max(0, 1 - miss));
  return at ? value + purseTrashes(board, trashes, at, grip, tolled) : value;
}

/** What accessing this server is worth to the Runner right now. */
export function serverValue(state: GameState, serverId: string, extraAccesses = 0, memory?: RunnerMemory, rest?: BreachRest, grip?: number): number {
  return priceServer(state, serverId, extraAccesses, memory, rest, grip);
}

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
    return accessDamage(state, card.cardCode, card.advancementCounters, 'rezzed') > grip ? -hit : trashNet(state, card, runServer, undefined, grip) - hit;
  }
  if (!hiddenFromRunner(card)) {
    return accessTrap(card.cardCode) ? -trapCost(state, card.cardCode, card.advancementCounters, 'remote', grip) : trashNet(state, card, runServer, undefined, grip);
  }
  // Where the agendas are (the belief): an agenda here is neither stolen nor trashed, so its chance only thins the trash
  const agenda = rootAgendaBelief(state, onePool(state, 'runner'), card);
  const trapShare = rootTrapShare(state, card, agenda, 'belief');
  return 1 - agenda - trapShare - trapShare * trapHit(state, card.advancementCounters, grip);
}

function priceServer(state: GameState, serverId: string, extraAccesses: number, memory: RunnerMemory | undefined, rest: BreachRest | undefined, grip: number | undefined, out?: BreachWin): number {
  const server = state.corp.servers[serverId];
  if (!server) return 0;
  // The run in progress is already listed (as not yet successful): only earlier runs count
  const earlier = state.activeRun ? state.runsThisTurn.slice(0, -1) : state.runsThisTurn;
  // RULE-REPLACE-DONT-STACK: a run that failed here earlier this turn does not zero the server: the walk prices what ended it on the board it left (the ice it rezzed, a stopper
  // spent). A repeat is an earlier successful run only: a failed run accessed nothing
  const repeat = earlier.filter(r => r.server === serverId && r.successful).length;
  if (earlier.some(r => r.server === serverId && !r.successful)) fire('failed');
  // Priced in credits on the point clock
  return serverWorth(state, serverId, extraAccesses, memory, repeat, rest, grip, out);
}

/**
 * serverValue and the chance its breach wins the game (1 less the chance no steal wins, each access and root card taken
 * apart, so in [0, 1]). Read by the walk's end worth (walkWorth.ts endParts), which charges a line's
 * spends only in the share that does not win.
 */
export function serverValueWin(state: GameState, serverId: string, extraAccesses = 0, memory?: RunnerMemory, rest?: BreachRest, grip?: number): { value: number; win: number } {
  const out: BreachWin = { win: 0 };
  const value = priceServer(state, serverId, extraAccesses, memory, rest, grip, out);
  return { value, win: out.win };
}

/** The lockstep scripts' tags (scripts/runner-rework/rd2a/lockstep.ts, rd2g/lockstep.ts): what fired in one decision; counted only while a script turns it on. `instead`, an access answer on a run that breaches another server; `zone`, an accessed HQ or R&D card's trash priced by its zone (trashedWorth). */
export const accessFires = { on: false, trash: 0, tax: 0, noSteal: 0, answer: 0, winSteal: 0, instead: 0, zone: 0, stopper: 0, failed: 0, rerun: 0, tao: 0, toll: 0, walkCoarse: 0, walkJack: 0 };
const fire = (k: 'trash' | 'tax' | 'noSteal' | 'answer' | 'winSteal' | 'instead' | 'zone' | 'stopper' | 'failed' | 'rerun' | 'tao' | 'toll' | 'walkCoarse' | 'walkJack') => void (accessFires.on && accessFires[k]++);
/**
 * The run-stopper branches, for the lockstep: `stopper`, a Runner question gathered with a Corp run stopper
 * (runner/walkView.ts); `failed`, a server priced after a failed run there this turn (priceServer);
 * `rerun`, a line that ran the server again after a stopper's end (the walk's rerun, traversal.ts `ended`; runner/runLine.ts);
 * `tao`, Tāo Salonga's swap read (cards/systemGateway.ts taoSwap: the swap reads the walk's worth);
 * R-264: `walkCoarse`, a Runner question over its memo budget answered with no rerun after a stop, `walkJack` by the
 * jack-out line after that (runner/runLine.ts WALK_BUDGET).
 */
export const runFire = (k: 'stopper' | 'failed' | 'rerun' | 'tao' | 'walkCoarse' | 'walkJack') => fire(k);

/**
 * R-188, R-153: the Runner's answer at an access,
 * from the owners the walk prices the breach with, on the access board's purse (`purseOf`: runner/walkWorth.ts accessPurse,
 * through runnerPorts; asked only at those two prompts). The trash (an access_trash prompt with a trash cost and no
 * alternatives; rules 1.19.2, 7.1.5) or the additional cost to steal (the engine's STEAL_COST_STEP prompt; 1.16.10a-b, 1.17.3d) is taken iff its net plus the
 * rest of the breach on the purse it leaves beats the rest of the breach on the purse as it is: `rest` is breachRest, the
 * card answered already chosen, so a spend that leaves a better card unpaid is declined. Undefined for any
 * other prompt (a trash with alternatives, Carnivore's or Gourmand's, stays on the generic chain).
 */
export function accessAnswer(state: GameState, purseOf: (state: GameState) => BreachPurse, memory?: RunnerMemory): PromptChoice | undefined {
  const prompt = activePrompt(state);
  const run = state.activeRun;
  if (!prompt || !run) return undefined;
  const trash = prompt.kind === 'access_trash' && prompt.trashCost !== null && !prompt.alternatives?.length;
  // R-246: a steal toll's own prompt (Thule Subsea: spend [click] and 2[credit], or take 1 core damage), ids pay and no
  const toll = prompt.kind === 'effect_choice' && prompt.source.step !== STEAL_COST_STEP ? runFactsOf(prompt.source.cardCode)?.stealToll : undefined;
  const tollAsk = !!toll?.unless && prompt.kind === 'effect_choice' && TOLL_OPTIONS.every(id => prompt.options.some(o => o.id === id));
  // R-335: a rig card's "arrange instead of breaching" ask (CardAI.arrangeInstead), yes or no
  const arrangeAsk = prompt.kind === 'effect_choice' && !!arrangeInsteadOf(prompt.source.cardCode) && prompt.options.some(o => o.id === 'yes') && prompt.options.some(o => o.id === 'no');
  if (!trash && !tollAsk && !arrangeAsk && !(prompt.kind === 'effect_choice' && prompt.source.step === STEAL_COST_STEP)) return undefined;
  const purse = purseOf(state);
  fire('answer');
  const rest = breachRest(state);
  const breached = breachedServer(run);
  if (breached !== run.server) fire('instead');
  const restWorth = (p: BreachPurse, tolled?: ReadonlySet<string>) => serverValue(state, breached, run.extraAccesses, memory, { ...rest, purse: p, ...(tolled?.size ? { tolled } : {}) });
  const takes = (net: number, after: BreachPurse, used?: string[]) => net > 0 && net + restWorth(after, used?.length ? new Set(used) : undefined) > restWorth(purse);
  if (arrangeAsk) {
    // The walk's breach end (walkWorth.ts endParts) against the same line: the breach as it prices it, on this purse
    const extra = breachAccesses(state, breached);
    const breach = serverValueWin(state, breached, run.extraAccesses + extra.accesses, memory, { ...rest, purse }).value - extra.cost;
    const line = arrangeLineWorth(state, breached, purse.clicks);
    return { kind: 'effect_choice', optionId: line !== undefined && line > breach ? 'yes' : 'no' };
  }
  if (prompt.kind === 'access_trash' && prompt.trashCost !== null && !prompt.alternatives?.length) {
    const card = findCardAnywhere(state, prompt.cardInstanceId);
    const trash = card && accessTrash(state, card, purse);
    return { kind: 'access_trash', trash: !!trash && takes(trash.net, trash.after, trash.used) };
  }
  if (prompt.kind === 'effect_choice' && prompt.source.step === STEAL_COST_STEP) {
    const agenda = findCardAnywhere(state, prompt.source.instanceId);
    if (!agenda) return undefined;
    const deny = serverDeny(state, breached);
    const points = cardDef(agenda).agenda_points ?? 1;
    const taken = stolenPointsOf(agenda.cardCode, breached);
    const hit = stealHit(state, run.server, agenda, state.runner.grip.length, purse);
    const steal = accessSteal(state, run.server, agenda, stealWorth(state, points, deny, taken), hit, purse, stealWins(state, taken));
    return { kind: 'effect_choice', optionId: takes(steal.net, steal.after ?? purse, hit.used) ? 'steal' : 'no' };
  }
  if (tollAsk && toll?.unless && prompt.kind === 'effect_choice') {
    const source = findCardAnywhere(state, prompt.source.instanceId);
    if (!source) return undefined;
    return { kind: 'effect_choice', optionId: tollPays(state, run.server, source, toll, purse, (p, g) => (g < 0 ? 0 : serverValue(state, breached, run.extraAccesses, memory, { ...rest, purse: p }, g))) ? 'pay' : 'no' };
  }
  return undefined;
}

/** R-246: a steal toll's prompt ids (the engine's Thule Subsea flow, parhelion/corp/identities.ts): pay its `unless`, or take its hit. tests/rd246StealToll.test.ts pins them. */
export const TOLL_OPTIONS = ['pay', 'no'] as const;

/**
 * R-246 (red team F1): pay an `unless` steal toll (Thule) or take it, at its prompt. The prompt comes before the rest of
 * this steal's hit resolves: the engine resolves the identity's ability first, then the installed cards', then the
 * agenda's own "when stolen" (rules 9.2.8d: the Corp's order; the engine's activeCards order), and has already counted
 * this steal for every first-each-turn condition. So both answers are priced on the whole pending hit: the stolen agenda's
 * own damage (the last card the Runner scored) and every other active steal toll, a first-each-turn one pending iff this
 * steal is the turn's first (its count exactly 1). Pay: the click and credits (stealTax on the purse; 1.16.1, the engine
 * asks only when all of it can be paid) and the pending hit; take: the pending hit and the toll's own, each with the rest
 * of the breach at the grip it leaves (`rest`). Pays on a tie.
 */
function tollPays(state: GameState, serverId: string, source: CardInstance, toll: AccessToll, purse: BreachPurse, rest: (p: BreachPurse, grip: number) => number): boolean {
  const unless = toll.unless!;
  const grip = state.runner.grip.length;
  const stolen = state.runner.scoreArea[state.runner.scoreArea.length - 1];
  let n = stolen ? stealDamage(stolen.cardCode, state) : 0;
  let core = 0;
  let tags = 0;
  for (const t of tollCards(state, 'stealToll')) {
    if (t.card.instanceId === source.instanceId || (t.toll.firstEachTurn && firstsThisTurn(state, t.code) !== 1)) continue;
    const d = tollDamage(t);
    n += d;
    if (t.toll.damage?.kind === 'core') core += d;
    tags += t.toll.tags ?? 0;
  }
  const own = tollDamage({ card: source, toll });
  const ownCore = toll.damage?.kind === 'core' ? own : 0;
  const tag = () => tagCost(state);
  fire('toll');
  const take = -hurtPrice(state, n + own, core + ownCore, tags + (toll.tags ?? 0), grip, tag) + rest(purse, grip - n - own);
  const tax = stealTax(state, serverId, UNSEEN_AGENDA, purse, { clicks: unless.clicks, credits: unless.credits, gripToBottom: 0 });
  if (tax === null) return false;
  // Lethal either way at the Corp's most (Phật's counters are its choice): pay, the least damage, so it needs its most
  if (n > grip) return true;
  const pay = -tax - hurtPrice(state, n, core, tags, grip, tag) + rest(spendOn(purse, unless), grip - n);
  return pay >= take;
}

/**
 * The server a run breaches, as the walk reads it (inRun.ts inRunOptions' breachAs): Eru's and
 * Beatriz's run on Archives or HQ breaches R&D instead (`breachInstead`; 'none', no breach, never reaches an access).
 * R-211: else the server the run will approach (the engine's runDestination: HQ while
 * Maintenance Access's redirect is still ahead; the attacked server once it is made, rules 6.9.4d-g). The in-run owner;
 * the planned one is the walk's (Traversal.arrive, EndBoard.dest), and they agree once the redirect is made.
 */
export const breachedServer = (run: NonNullable<GameState['activeRun']>): string => (run.breachInstead && run.breachInstead !== 'none' ? run.breachInstead : runDestination(run));

/**
 * R-181: what one more access in this server's zone is worth on this board: serverWorth with the access
 * limit one higher, less at the limit (rules 7.3.5b: an additional access applies as the breach begins). In a breach the
 * limit is the breach's own (`zoneLeft`), so an R&D access is the next position down (7.4.7a) and HQ's is capped by the
 * cards not yet chosen; before it, the run's extra accesses. The one price the extra-access answers read (Mary, Rotary),
 * the same the generic breach chain reads through runRestWorth (Mercury, Devadatta Drone, Cupellation).
 */
export function extraAccessWorth(state: GameState, serverId: string, memory?: RunnerMemory): number {
  const extra = state.activeRun?.extraAccesses ?? 0;
  const rest = breachRest(state);
  if (rest?.under) return serverValue(state, serverId, extra, memory, { ...rest, under: { ...rest.under, zoneLeft: rest.under.zoneLeft + 1 } }) - serverValue(state, serverId, extra, memory, rest);
  return serverValue(state, serverId, extra + 1, memory) - serverValue(state, serverId, extra, memory);
}

/** A run's worth at most this over the click's price is no gain (rounding in the walk's sums): reader 1's rule (runner/read.ts), and the run an answer begins (prompts.ts scoreOutcome). */
export const NOTHING = 1e-9;

export interface RunOptions {
  /**
   * The question gathers no Corp run stoppers (runner/walkView.ts gatherRun): the Corp's rez model's port
   * (runner/inRun.ts rezLine) reads the Runner's line without them, so the Corp's stop decision keeps its one owner
   * (corp/rez.ts STOPPER_POLICY).
   */
  noStoppers?: boolean;
  bonusCredits?: number;
  extraAccesses?: number;
  /** Tread Lightly: what each unrezzed ice's rez cost is increased by (the card's entry holds the amount, 30012), so it's less likely to be rezzed. */
  rezTax?: number;
  /** Worth (in credits) the run's card adds if the run is successful, beyond the breach. */
  successBonus?: number;
  /** Cards the run's card draws if the run is successful (Jailbreak): a success rider, priced by walkWorth.ts successRiders at cardRate. */
  successDraws?: number;
  /**
   * Credits the Runner gains if the run is successful (Clean Getaway; Red Team's `take`). R-193: the gain is
   * one number, walkWorth.ts successGain (with `successTake`), priced by the walk on the credit owner's slide at the
   * success end's pool (EndParts.payoff) and carried on the success end board by runOutcome and the ranking's row.
   */
  successCredits?: number;
  /**
   * R-261a: credits the Runner gains when the run ends, successful or not (Raindrops Cut Stone: "When that run ends ... gain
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
  /** R-211: the run card's redirect at the approach (its entry's runFacts.redirect, runEventOptions; the walk's redirect node). */
  redirect?: RedirectFacts;
  /** S-Dobrado: the first ice encountered is bypassed. */
  bypassFirst?: boolean;
  /** Alarm Clock's run under way (bypassesAhead, from the run's effects): the first ice encountered can be bypassed for 2 clicks. Never planned. */
  alarmClock?: boolean;
  /** Shred (R-180): the first time the Corp would end the run, it goes on unless the Corp trashes X cards from HQ (X: the server's root); the walk's WalkBoard.firstEnd. */
  firstEndUnless?: 'hqTrashRoot';
  /** Window of Opportunity: a rezzed ice is derezzed as the run begins. */
  derezOne?: boolean;
  /** Privileged Access, Burner: a successful run breaches nothing (its worth is successBonus). */
  noBreach?: boolean;
  memory?: RunnerMemory;
}


/** The ice on a run the Runner bypasses (rules 6.5.8a: no subroutines resolve), and what the bypasses cost it in credits' worth. */
export interface Bypasses {
  ids: Set<string>;
  price: number;
}

/**
 * The bypasses the Runner would use on a run on this server:
 * S-Dobrado's on the first ice encountered, which is the outermost rezzed
 * ice (unrezzed ice is only encountered if rezzed on approach, 6.9.2c), and
 * at threat 4 a click for the next; then each bypass card in the rig on the
 * rezzed ice it fits where it saves more than it costs, greediest first.
 * Rig bypasses fit only rezzed ice: the Runner can't see what unrezzed ice is.
 * Physarum Entangler is in iceCost (it bypasses its host on every encounter).
 */
export function runBypasses(state: GameState, serverId: string, options: RunOptions = {}, ahead?: { ice: CardInstance[]; encounters: number }): Bypasses {
  const out: Bypasses = { ids: new Set(), price: 0 };
  const server = state.corp.servers[serverId];
  if (!server) return out;
  // Before the run: all of its ice; during it, the ice still ahead (outermost first) after the encounters so far
  const outward = ahead?.ice ?? [...server.ice].reverse();
  const done = ahead?.encounters ?? 0;
  const rezzed = outward.filter(ice => ice.isRezzed);
  // The click S-Dobrado or Alarm Clock spends; before the run the play's click is spent too
  const clicks = state.runner.clicks - (ahead ? 0 : 1);
  // S-Dobrado's run (its policy: the first ice is taken free, even unrezzed before the run, with no saving test), the
  // numbers from the entry that declares the option (runFacts.firstIce; its first-ice clicks are 0)
  const sDobrado = options.bypassFirst ? firstIceOf('bypassFirst') : undefined;
  if (options.bypassFirst) {
    if (done === 0) {
      const first = rezzed[0] ?? (ahead ? undefined : outward[0]);
      if (first) out.ids.add(first.instanceId);
    }
    // Threat 4: the second ice encountered, for a click
    const next = sDobrado?.next;
    const second = done === 0 ? rezzed[1] : done === 1 ? rezzed[0] : undefined;
    if (next && second && (done === 1 || rezzed[0]) && meets(state, next.when) && clicks >= next.clicks && iceCost(state, second) > next.clicks * runClick(state)) {
      out.ids.add(second.instanceId);
      out.price += next.clicks * runClick(state);
    }
  }
  // Alarm Clock's run (its policy: a rezzed first ice, the clicks, and the saving test): the first ice encountered, for 2 clicks
  const alarm = options.alarmClock ? firstIceOf('alarmClock') : undefined;
  if (alarm && done === 0 && rezzed[0] && clicks >= alarm.clicks && iceCost(state, rezzed[0]) > alarm.clicks * runClick(state)) {
    out.ids.add(rezzed[0].instanceId);
    out.price += alarm.clicks * runClick(state);
  }
  // Rig bypasses (bypassModes): rig order, programs then resources; of a card's modes the first whose condition and cost
  // apply on this board and that fits an ice of the run (R-24, rules 1.17.1a, 6.5.8a: Malandragem at threat
  // 4 holding a counter, with no ice of strength 3 or less, removes itself to bypass)
  const uses: { fits: (ice: CardInstance) => boolean; price: number; uses: number }[] = [];
  const modes = bypassModes(state, rezzed);
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.resources]) {
    const mode = modes.find(m => m.id === card.instanceId && m.met && (!m.cost.counter || m.held >= m.cost.counter.n) && m.free && m.fits.length > 0);
    if (!mode) continue;
    const counter = mode.cost.counter;
    // A counter use is priced at its counters' worth (counterWorthOf); a trashed or removed card at its rig worth (runnerEffect:
    // every such entry has a runner formula, tests/runnerFacts.test.ts; without one the use is not taken), with the counters it
    // holds (countersWorth, as addRigCard sums; R-143)
    const fx = counter ? undefined : runnerEffect(state, card.cardCode, card);
    const price = counter ? counter.n * counterWorthOf(state, card.cardCode, counter.kind) : fx === undefined ? BLOCK : fx + countersWorth(state, card, 'credit') + countersWorth(state, card, 'virus') + countersWorth(state, card, 'power');
    // Once a run or turn, or used up on use: one use; else as many as the counters pay for (Curupira: 3 a use)
    const n = counter && !mode.cost.once ? Math.floor(mode.held / counter.n) : 1;
    const fit = new Set(mode.fits);
    uses.push({ fits: ice => fit.has(ice.instanceId), price, uses: n });
  }
  for (const use of uses) {
    for (let n = 0; n < use.uses; n++) {
      let best: { ice: CardInstance; saving: number } | undefined;
      for (const ice of outward) {
        if (!ice.isRezzed || out.ids.has(ice.instanceId) || !use.fits(ice)) continue;
        const cost = iceCost(state, ice);
        const saving = (cost === BLOCK ? 100 : cost) - use.price;
        if (saving > 0 && (!best || saving > best.saving)) best = { ice, saving };
      }
      if (!best) break;
      out.ids.add(best.ice.instanceId);
      out.price += use.price;
    }
  }
  return out;
}

/**
 * One mode of a rig bypass card (its entry's runFacts.bypass) as facts (the one mode-and-fit function):
 * its card and place in the entry, its condition and whether the board meets it (`met`), its cost, the counters of the
 * cost's kind the card holds (`held`), whether its once flag is free on the board, and the asked ice it fits (by id).
 */
export interface BypassMode { id: string; code: string; mode: number; when?: BoardWhen; met: boolean; cost: UseCost; held: number; free: boolean; fits: string[] }

/**
 * Every mode of every rig bypass card, in order (rig order, programs then resources; a card's modes in its entry's
 * order), each with its fit over `ice`. It chooses nothing: the reader picks (runBypasses the first mode whose condition
 * and cost apply on its board and that fits an ice of the run; the walk, every mode that applies on the state it carries
 * and fits the ice, each its own option). Fit with mode on both sides (R-24; rules 1.17.1a, 6.5.8a, 9.3.6f).
 */
export function bypassModes(state: GameState, ice: CardInstance[]): BypassMode[] {
  return [...state.runner.rig.programs, ...state.runner.rig.resources].flatMap(card =>
    (runFactsOf(card.cardCode)?.bypass ?? []).map((m, mode) => ({
      id: card.instanceId,
      code: card.cardCode,
      mode,
      when: m.when,
      met: meets(state, m.when),
      cost: m.cost,
      held: m.cost.counter ? counters(card, m.cost.counter.kind) : 0,
      free: onceFree(state, card, m.cost.once),
      fits: ice.filter(i => fitsIce(state, i, m.fits)).map(i => i.instanceId),
    }))
  );
}

/**
 * The accesses the Runner's rig can add when it breaches `serverId`, and what they spend: one per counter spent (up to the
 * entry's `most`, else 1) on each card whose entry has a breachAccess for that server (rules 7.3.5b: an ability that lets the Runner access
 * additional cards raises the breach's access limit; R&D is accessed from the top down, 7.4.7), the counter priced at its worth.
 */
export function breachAccesses(state: GameState, serverId: string): { accesses: number; cost: number } {
  let accesses = 0;
  let cost = 0;
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources]) {
    const use = breachAccessOf(card.cardCode);
    const n = use && use.server === serverId ? Math.min(use.most ?? 1, counters(card, use.counter)) : 0;
    if (!use || n <= 0) continue;
    accesses += n;
    cost += n * counterWorth(state, card, use.counter);
  }
  return { accesses, cost };
}

/**
 * Each ice's way past on one run, with the tanks together survived (rules 9.8.7b, 10.4.4): icePrice, and while the
 * rezzed ice's tank damage adds up to more than the grip, the tank whose break costs least more per card saved is
 * broken instead (its `noDamage` price). Null when no choice leaves the damage within the grip.
 */
export function runPrices(state: GameState, ices: CardInstance[]): Map<string, IcePrice> | null {
  const prices = new Map(ices.map(ice => [ice.instanceId, icePrice(state, ice)] as const));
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
  if (run.breachInstead === 'none') return 0; // R-204 (R-207's 'none' case): no breach follows, so no server worth
  const server = state.corp.servers[run.server];
  if (!server) return 0;
  const pos = run.icePosition;
  // Ice not yet passed: further in, and the one being approached (an encounter in progress is priced by its own answer).
  // With the Runner's position empty, server.ice[pos] is the ice just outward of it, already passed (rules 6.2.4, 6.2.6b)
  const ahead = server.ice.filter((_, i) => pos === null || i < pos || (i === pos && run.phase === 'approach_ice' && !run.positionEmpty));
  let credits = 0;
  let lost = 0;
  let damage = 0;
  const prices = runPrices(state, ahead);
  if (!prices) return 0; // a flatline on the way in whatever is broken (10.4.4)
  for (const ice of ahead) {
    const price = prices.get(ice.instanceId)!;
    if (total(price) === BLOCK) return 0;
    credits += price.credits;
    lost += price.value + (ice.isRezzed ? 0 : unrezzedDamageRisk(state, ice));
    if (ice.isRezzed) damage += price.damage ?? 0;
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
  const skip = ahead.some(ice => ice.isRezzed) ? bypassesAhead({ ...state, activeRun: { ...run, encounter: null } }, ahead, !!run.encounter) : new Set<string>();
  const rezzed = ahead.filter(ice => ice.isRezzed && !skip.has(ice.instanceId));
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
  if (!approachCost(state, runDestination(run), state.runner.clicks - bioroidClicks(state, rezzed), left, true)) return 0;
  // R-211: the server the run breaches (breachedServer), not the attacked one
  return Math.max(0, serverValue(state, breachedServer(run), run.extraAccesses, memory, breachRest(state), state.runner.grip.length - damage) - spendCost(state, credits) - lost);
}

/** Rezzed ice the Runner gets through for this much or less is worth trashing to make room. */
const weakIce = (): number => P(K.weakIce);

/** The rezzed ice on a server that is cheapest for the Runner to get through, if it is weak enough to trash. */
export function weakestIce(state: GameState, serverId: string): CardInstance | undefined {
  const rezzed = (state.corp.servers[serverId]?.ice ?? []).filter(ice => ice.isRezzed).map(ice => ({ ice, cost: iceCost(state, ice) }));
  rezzed.sort((a, b) => a.cost - b.cost);
  return rezzed[0] && rezzed[0].cost <= weakIce() ? rezzed[0].ice : undefined;
}
