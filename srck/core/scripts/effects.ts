import { signalReveal } from '../engine/signals';
import { CardInstance, SideCode } from '../types/card';
import { ChoiceOption, EffectSource, ShuffleIntent } from '../types/prompts';
import { GameState } from '../types/state';
import { ALL_CARDS, cardDef } from '../cards';
import type { CardDefinition } from '../types/card';
import { corpLosesRd, corpSeesRd, noteRdPrivate, runnerSeesRd, shuffleRD } from '../engine/rdKnowledge';
import { pushPrompt } from '../engine/prompts';
import { addLog } from '../engine/log';
import { findCardAnywhere, illegal, isAdvanceable, removeCard } from '../engine/helpers';
import { availableCredits, corpTrashFromHQ, gainFromCard, corpTrashFromRD, installedIce, noteRevealed, spendCredits } from '../engine/cardEffects';
import {
  canInstallMakingRoom,
  chosenToTrashFirst,
  corpInstallBlocker,
  corpInstallCost,
  iceTrashedDiscount,
  installCorpCardFrom,
  installRunnerCardFrom,
  makeRoomSets,
  runnerInstallBlockerTrashing,
  trashFirst,
  trashableFirst,
} from '../engine/actions/install';
import { getCardScript } from './index';
import { activeCards } from '../engine/triggers';
import { trashInstalledRunnerCard } from '../engine/damage';
import { currentSource, emitSignal } from '../engine/signals';
import type { CardsQuestion, ChoiceQuestion } from './steps';
import { EffectAnswer, EffectContext, NOTHING_QUALIFIES_STEP } from './types';

/** Helpers shared by card scripts. */

/**
 * A player gains credits. With `source`, the gain is through an ability on that card ("gain credits through an ability
 * on an agenda or operation": The Zwicky Group): it goes through gainFromCard, which fires credits_gained. Every gain a
 * card gives its player passes its card.
 */
export function gainCredits(state: GameState, side: SideCode, amount: number, source?: CardInstance): void {
  if (source) return gainFromCard(state, side, amount, source);
  state[side].credits += amount;
}

/** "If you have any [click] remaining, lose [click]." */
export function loseClickIfAny(state: GameState, side: SideCode): void {
  if (state[side].clicks > 0) state[side].clicks -= 1;
}

export function source(ctx: EffectContext, step: string, data?: EffectSource['data'], shuffle?: ShuffleIntent): EffectSource {
  return { cardCode: ctx.card.cardCode, instanceId: ctx.card.instanceId, step, data, ...(shuffle && { shuffle }) };
}

export function askChoice(
  ctx: EffectContext,
  side: SideCode,
  message: string,
  options: ChoiceOption[],
  step: string,
  data?: EffectSource['data']
): void {
  pushPrompt(ctx.state, { kind: 'effect_choice', side, message, options, source: source(ctx, step, data) });
}

/**
 * A "you may" follow-up that is offered only when a card hidden from the opponent qualifies (the top of R&D has the
 * named type, an installed card is advanceable). Asking only then would let the opponent read the hidden card from
 * who the game waits on (rules 4.2.2, 4.6.3). Jeff's policy (2026-11-08, as for paid windows and the R&D access
 * step): the side the tell would hurt, the asked side, chooses with its stops. At 'full' the question is always
 * asked, with only `declineLabel` when nothing qualifies; at every other level nothing changes.
 * `then`: when the card goes on after the decline (Sudden Commandment, Window of Opportunity), the one answer comes
 * back to the card at that step (an effect_choice 'no'), so it takes the same path as declining the real question.
 * Without it the answer resolves nothing. Returns whether a prompt was pushed.
 */
export function askEvenIfNone(
  ctx: EffectContext,
  side: SideCode,
  qualifies: boolean,
  ask: () => void,
  noneMessage: string,
  declineLabel = 'OK',
  then?: { step: string; data?: EffectSource['data'] }
): boolean {
  if (qualifies) {
    ask();
    return true;
  }
  // stopLevel() from engine/priority.ts, read directly: importing priority.ts here closes an import cycle
  if ((ctx.state.stops?.[side] ?? 'ai') !== 'full') return false;
  askChoice(ctx, side, noneMessage, [{ id: 'no', label: declineLabel }], then?.step ?? NOTHING_QUALIFIES_STEP, then?.data);
  return true;
}

export function askCards(
  ctx: EffectContext,
  side: SideCode,
  message: string,
  candidateIds: string[],
  min: number,
  max: number,
  step: string,
  data?: EffectSource['data'],
  shuffle?: ShuffleIntent,
  differentNames?: boolean
): void {
  pushPrompt(ctx.state, { kind: 'effect_cards', side, message, candidateIds, min, max, ...(differentNames && { differentNames }), source: source(ctx, step, data, shuffle) });
}

// --- Installing chosen cards --------------------------------------------------

export interface CorpInstallChoice {
  /** Install ignoring all costs. */
  ignoreCosts?: boolean;
  /** Credits off the install cost (Mercia B4LL4RD). */
  discount?: number;
  /** Only the root of a remote server (Peer Review, IP Enforcement). */
  remoteRootOnly?: boolean;
  /** Not in the root of this server (Vaporframe Fabricator). */
  notRootOf?: string;
  /** The card was revealed to the Runner just before, so they know it once installed (Synapse Global, Off the Books). */
  revealed?: boolean;
}

/** The zone a Corp card is in, among those effects install from (HQ, R&D, Archives, the Runner's score area). */
export function corpZoneOf(state: GameState, instanceId: string): CardInstance[] | undefined {
  const { hq, rd, archives } = state.corp;
  return [hq, rd, archives.faceUp, archives.faceDown, state.runner.scoreArea, state.setAside ?? []].find(z => z.some(c => c.instanceId === instanceId));
}

/** Where the Corp could install this card: 'new' (a new remote) and server ids. */
export function corpInstallOptions(state: GameState, card: CardInstance, opts: CorpInstallChoice = {}): { id: string; label: string }[] {
  const ignore = !!opts.ignoreCosts;
  const options: { id: string; label: string }[] = [];
  if (!corpInstallBlocker(state, card, null, ignore, opts.discount)) options.push({ id: 'new', label: 'New remote server' });
  for (const server of Object.values(state.corp.servers)) {
    if (opts.remoteRootOnly && !server.isRemote) continue;
    if (opts.notRootOf === server.id && cardDef(card).type_code !== 'ice') continue;
    const cost = corpInstallCost(state, card, server.id, ignore, opts.discount);
    if (corpInstallBlocker(state, card, server.id, ignore, opts.discount)) {
      // Trashing ice there first (rules 8.5.6b) may bring the cost within reach
      const all = iceTrashedDiscount(card, trashableFirst(state, card, server.id));
      if (all === 0 || corpInstallBlocker(state, card, server.id, ignore, (opts.discount ?? 0) + all)) continue;
      options.push({ id: server.id, label: `${server.name} (${cost}c, or trash ice there first)` });
      continue;
    }
    options.push({ id: server.id, label: cost > 0 ? `${server.name} (${cost}c)` : server.name });
  }
  return options;
}

/**
 * Asks the Corp where to install a card an effect chose. The script's
 * onPromptAnswer then calls installCorpChoice() for `step`. Returns false if
 * the card can't be installed anywhere.
 */
export function askCorpInstall(ctx: EffectContext, cardId: string, step: string, opts: CorpInstallChoice = {}, data: EffectSource['data'] = {}): boolean {
  const card = findCardAnywhere(ctx.state, cardId);
  if (!card) return false;
  const options = corpInstallOptions(ctx.state, card, opts);
  if (options.length === 0) {
    addLog(ctx.state, 'corp', 'Corp could not install the card: there is nowhere to put it.');
    return false;
  }
  askChoice(ctx, 'corp', `Install ${cardDef(card).title} where?`, options, step, { ...data, cardId, install: true });
  return true;
}

/** Installs the card from askCorpInstall() in the chosen server. Returns the server id, or null if it failed. */
export function installCorpChoice(state: GameState, source: EffectSource, answer: EffectAnswer, opts: CorpInstallChoice = {}): string | null {
  if (answer.kind !== 'effect_choice') return null;
  const cardId = source.data?.cardId as string;
  const card = findCardAnywhere(state, cardId);
  const zone = corpZoneOf(state, cardId);
  if (!card || !zone) return null;
  const serverId = answer.optionId === 'new' ? null : answer.optionId;
  const trash = chosenToTrashFirst(state, card, serverId, answer.trashFirst ?? []);
  const discount = (opts.discount ?? 0) + iceTrashedDiscount(card, trash);
  if (corpInstallBlocker(state, card, serverId, !!opts.ignoreCosts, discount)) return null;
  trashFirst(state, trash);
  const before = new Set(Object.keys(state.corp.servers));
  card.advancementCounters = 0;
  card.tokens = {};
  card.isRezzed = false;
  installCorpCardFrom(state, card, zone, serverId, !!opts.ignoreCosts, { discount, revealed: opts.revealed });
  return serverId ?? Object.keys(state.corp.servers).find(id => !before.has(id)) ?? null;
}

/** The zone a Runner card is in, among those effects install from (grip, heap, stack, cards hosted faceup, set aside). */
function runnerZoneOf(state: GameState, instanceId: string): CardInstance[] | undefined {
  const { grip, heap, stack, rig } = state.runner;
  const hosted = [...rig.programs, ...rig.hardware, ...rig.resources].flatMap(c => (c.hostedCards ? [c.hostedCards] : []));
  return [grip, heap, stack, ...hosted, state.setAside ?? []].find(z => z.some(c => c.instanceId === instanceId));
}

/**
 * Runner cards in `cards` that could be installed now (with a discount), trashing installed programs first if one
 * doesn't fit (rules 8.5.6c; makeRoomSets: only if the install is then affordable too). Trojans need some ice.
 * `hostId`: a non-trojan card is installed on that card (Muse), so it can't be trashed to make room.
 */
export function installableRunnerCards(state: GameState, cards: CardInstance[], discount = 0, hostId?: string): CardInstance[] {
  return cards.filter(c => {
    if (!['program', 'hardware', 'resource'].includes(cardDef(c).type_code)) return false;
    return canInstallMakingRoom(state, c, undefined, discount, effectTrashableFirst(state, c, hostId ? { hostId } : {}));
  });
}

/**
 * The installed cards the Runner may trash to install `card` for an effect (rules 8.5.6c). An effect
 * that installs the card on one of their programs (Muse, data.hostId) can't trash that host, unless
 * the card is a trojan going on ice instead (NSG ruling on Muse).
 */
export function effectTrashableFirst(state: GameState, card: CardInstance, data: EffectSource['data'] = {}): CardInstance[] {
  const keep = getCardScript(card.cardCode)?.installsOnIce ? undefined : data?.hostId;
  return trashableFirst(state, card, null).filter(c => c.instanceId !== keep);
}

/** askCards() for a Runner card to install: the answer may name programs to trash first (rules 8.5.6c). */
export function askRunnerInstall(
  ctx: EffectContext,
  message: string,
  candidateIds: string[],
  min: number,
  max: number,
  step: string,
  data: EffectSource['data'] = {}
): void {
  askCards(ctx, 'runner', message, candidateIds, min, max, step, { ...data, install: true });
}

/**
 * Installs a Runner card from `zone` for an effect, first trashing the installed programs the player chose (rules
 * 8.5.6c). Returns false, doing nothing, if the install isn't possible at all, even making room: an instruction that
 * can't be carried out is ignored (rules 1.2.4). Throws if the answer names programs that don't make it possible, or
 * names none while some set of them would (`data`: the effect's, for what it may trash; see effectTrashableFirst).
 */
export function installRunnerTrashing(
  state: GameState,
  card: CardInstance,
  zone: CardInstance[],
  hostInstanceId: string | undefined,
  discount: number,
  trashIds: string[],
  data: EffectSource['data'] = {}
): boolean {
  const trash = chosenToTrashFirst(state, card, null, trashIds);
  if (runnerInstallBlockerTrashing(state, card, hostInstanceId, discount, trash)) {
    mustMakeRoom(state, card, hostInstanceId, discount, trash, data);
    return false;
  }
  trashFirst(state, trash);
  installRunnerCardFrom(state, card, zone, hostInstanceId, discount);
  return true;
}

/**
 * The chosen trash doesn't make the install possible. The Runner must trash programs first when that would (rules
 * 8.5.6c, 3.9.3b), so an answer that names too few, or the wrong ones, is not an answer (it would spend the effect and
 * install nothing). When no set would, the install can't be done and is skipped (rules 1.2.4), with nothing trashed.
 */
function mustMakeRoom(
  state: GameState,
  card: CardInstance,
  hostInstanceId: string | undefined,
  discount: number,
  chosen: CardInstance[],
  data: EffectSource['data'] = {}
): void {
  const title = cardDef(card).title;
  if (!makeRoomSets(state, card, hostInstanceId, discount, effectTrashableFirst(state, card, data)).next().done) {
    illegal(`Trash installed programs first to make room for ${title}`);
  }
  if (chosen.length > 0) illegal(`Trashing those programs doesn't let you install ${title}`);
}

/**
 * Installs a Runner card an effect chose (paying its cost less `discount`).
 * Programs that install on ice first ask which ice, under `hostStep`; the
 * script's onPromptAnswer then calls installRunnerHostChoice(). Returns true
 * if the card was installed now.
 */
export function installRunnerChoice(
  ctx: EffectContext,
  cardId: string,
  hostStep: string | null,
  discount = 0,
  data: EffectSource['data'] = {},
  trashIds: string[] = []
): boolean {
  const { state } = ctx;
  const card = findCardAnywhere(state, cardId);
  const zone = runnerZoneOf(state, cardId);
  if (!card || !zone) return false;
  if (getCardScript(card.cardCode)?.installsOnIce) {
    if (hostStep === null) throw new Error(`${cardDef(card).title} installs on ice, but the effect installing it declared no host step`);
    const trash = chosenToTrashFirst(state, card, null, trashIds);
    const hosts = installedIce(state).filter(i => !runnerInstallBlockerTrashing(state, card, i.instanceId, discount, trash));
    if (hosts.length === 0) {
      mustMakeRoom(state, card, undefined, discount, trash, data);
      return false;
    }
    askChoice(ctx, 'runner', `Install ${cardDef(card).title} on which ice?`, hosts.map(i => ({ id: i.instanceId, label: iceLabel(state, i) })), hostStep, {
      ...data,
      cardId,
      discount,
      trashIds,
    });
    return false;
  }
  return installRunnerTrashing(state, card, zone, undefined, discount, trashIds, data);
}

/** Finishes installRunnerChoice() once the host ice is chosen. */
export function installRunnerHostChoice(state: GameState, source: EffectSource, answer: EffectAnswer): boolean {
  if (answer.kind !== 'effect_choice') return false;
  const cardId = source.data?.cardId as string;
  const card = findCardAnywhere(state, cardId);
  const zone = runnerZoneOf(state, cardId);
  const discount = Number(source.data?.discount ?? 0);
  if (!card || !zone) return false;
  return installRunnerTrashing(state, card, zone, answer.optionId, discount, (source.data?.trashIds as string[] | undefined) ?? [], source.data);
}

/** "Rezzed Ice in Remote Server 1" style label for a piece of ice the other player may not see. */
export function iceLabel(state: GameState, ice: CardInstance): string {
  const server = Object.values(state.corp.servers).find(s => s.ice.includes(ice));
  const name = ice.isRezzed ? cardDef(ice).title : 'Unrezzed ice';
  return server ? `${name} (${server.name}, position ${server.ice.indexOf(ice) + 1})` : name;
}

/** Installed Corp cards that can be advanced. */
export function advanceableInstalled(state: GameState): CardInstance[] {
  return Object.values(state.corp.servers)
    .flatMap(s => [...s.ice, ...s.root])
    .filter(isAdvanceable);
}

// --- Ice that asks the Runner to pay ---------------------------------------------

/**
 * A subroutine "X unless the Runner pays N credits": the Runner's question, asked under the ice's own step, or
 * null when they can't (or, with canPay false, may not) pay; then X happens now.
 */
export function unlessPaysQuestion(ctx: EffectContext, amount: number, what: string, canPay = true): ChoiceQuestion | null {
  if (!canPay || availableCredits(ctx.state, 'runner') < amount) return null;
  return {
    side: 'runner',
    message: `${cardDef(ctx.card).title}: pay ${amount} [credit], or ${what}?`,
    options: [
      { id: 'pay', label: `Pay ${amount} [credit]` },
      { id: 'no', label: what[0].toUpperCase() + what.slice(1) },
    ],
  };
}

/** Answers an unlessPaysQuestion(): pays, or runs the consequence. */
export function answerUnlessPays(state: GameState, amount: number, optionId: string, otherwise: () => void, source?: string): void {
  if (optionId === 'pay' && availableCredits(state, 'runner') >= amount) {
    spendCredits(state, 'runner', amount);
    addLog(state, 'runner', `Runner paid ${amount} [credit]${source ? ` (${source})` : ''}.`);
  } else otherwise();
}

// --- Sabotage ---------------------------------------------------------------------

/** Sabotage X's data: X, for resolveSabotage. */
export type SabotageData = { x: number };

/**
 * "Sabotage X": the Corp trashes X cards of their choice from HQ and/or the top of R&D. The Corp's question
 * (cards from HQ; the rest come from the top of R&D), to ask under a cards
 * step whose data is SabotageData. With HQ empty there is nothing to choose: it resolves now and returns null.
 */
export function sabotageQuestion(state: GameState, x: number): CardsQuestion | null {
  const hq = state.corp.hq;
  const max = Math.min(x, hq.length);
  // Too few cards in R&D: enough from HQ that R&D covers the rest (rules 10.12.3a); fewer than X in both, all of them (10.12.3b)
  const min = Math.min(max, Math.max(0, x - state.corp.rd.length));
  addLog(state, 'runner', `Sabotage ${x}: the Corp trashes ${x} card(s) from HQ and/or the top of R&D.`);
  if (max === 0) {
    resolveSabotage(state, x, []);
    return null;
  }
  return { side: 'corp', message: `Sabotage ${x}: choose cards from HQ to trash (the rest come from the top of R&D).`, candidateIds: hq.map(c => c.instanceId), min, max };
}

export function resolveSabotage(state: GameState, x: number, hqIds: string[]): void {
  const fromHq = corpTrashFromHQ(state, hqIds).length;
  const fromRd = corpTrashFromRD(state, state.corp.rd.slice(0, x - fromHq));
  addLog(state, 'corp', `Corp trashed ${fromHq} card(s) from HQ and ${fromRd} from the top of R&D.`);
  const source = currentSource();
  if (fromHq + fromRd > 0) emitSignal(state, { type: 'sabotage', fromHq, fromRd, ...(source && { sourceId: source.instanceId, sourceCode: source.cardCode }) });
}

// --- Searching ----------------------------------------------------------------------

/** Takes a card out of R&D after a search, reveals it and shuffles R&D. */
export function takeFromRD(state: GameState, instanceId: string): CardInstance | undefined {
  const card = state.corp.rd.find(c => c.instanceId === instanceId);
  if (!card) return undefined;
  removeCard(state.corp.rd, card);
  shuffleRD(state);
  addLog(state, 'corp', `Corp revealed ${cardDef(card).title} and shuffled R&D.`);
  signalReveal(state, 'corp', [card]);
  noteRevealed(state, 'corp', [card]);
  return card;
}

// --- Arranging R&D -------------------------------------------------------------------

/**
 * Arranges cards on top of R&D in the order a player picks: one prompt per
 * position, top first (rules 8.3.3). The cards must already be the top
 * `ids.length` cards of R&D. The script's onPromptAnswer calls arrangeNext() for `step`.
 * The Corp arranges in secret; when the Runner arranges (Cataloguer) they know where each card is.
 */
export function arrangeTop(ctx: EffectContext, cardIds: string[], step: string, placed: string[] = [], side: SideCode = 'corp'): void {
  const { state } = ctx;
  const left = cardIds.filter(id => !placed.includes(id));
  if (left.length <= 1) {
    const order = [...placed, ...left];
    const cards = order.flatMap(id => state.corp.rd.find(c => c.instanceId === id) ?? []);
    for (const card of cards) removeCard(state.corp.rd, card);
    state.corp.rd.unshift(...cards);
    if (side === 'corp') {
      // Arranged in secret: the Runner only knows the cards are among these (rules 8.3.3)
      noteRdPrivate(state, cards.length);
      corpSeesRd(state, cards); // the Corp put each one where it is (8.3.3)
    } else {
      for (const card of cards) runnerSeesRd(state, card);
      corpLosesRd(state, cards); // the Corp may not look at the set-aside cards (8.3.3a)
    }
    if (cards.length > 1) addLog(state, side, `${side === 'corp' ? 'Corp' : 'Runner'} arranged the top ${cards.length} cards of R&D.`);
    return;
  }
  const title = cardDef(ctx.card).title;
  askCards(ctx, side, `${title}: choose the card to put ${placed.length === 0 ? 'on top of R&D' : `in position ${placed.length + 1}`}.`, left, 1, 1, step, {
    ids: cardIds,
    placed,
    side,
  });
}
export const arrangeNext = (ctx: EffectContext, data: Record<string, unknown> | undefined, picked: string, step: string) =>
  arrangeTop(ctx, (data?.ids as string[]) ?? [], step, [...((data?.placed as string[]) ?? []), picked], (data?.side as SideCode | undefined) ?? 'corp');

// --- Psi games ---------------------------------------------------------------------

/** Steps of the two bidding prompts of a Psi Game; the card's own step follows the colon. */
const PSI_CORP = 'psi-corp:';
const PSI_RUNNER = 'psi-runner:';

/** The bids `side` can pay (10.14.3), as its prompt's options. */
export const psiBidOptions = (state: GameState, side: SideCode) =>
  [0, 1, 2].filter(n => n === 0 || availableCredits(state, side) >= n).map(n => ({ id: String(n), label: `Bid ${n} [credit]` }));

/**
 * Plays a Psi Game (rules 10.14.6): both players secretly bid 0, 1 or 2
 * credits (no more than they can spend, 10.14.3), then reveal and spend their
 * bids. The Corp bids first, unseen by the Runner; the Runner then bids. The
 * script's onPromptAnswer passes both answers to answerPsiGame(), which calls
 * back with whether the bids matched.
 */
export function playPsiGame(ctx: EffectContext, step: string, data: EffectSource['data'] = {}): void {
  emitSignal(ctx.state, { type: 'psi', stage: 'start', sourceCode: ctx.card.cardCode, sourceId: ctx.card.instanceId });
  askChoice(ctx, 'corp', `${cardDef(ctx.card).title}: Psi Game. Secretly bid 0, 1 or 2 [credit].`, psiBidOptions(ctx.state, 'corp'), PSI_CORP + step, data);
}

/** Is this prompt one of a Psi Game's bids? */
export const isPsiStep = (step: string) => step.startsWith(PSI_CORP) || step.startsWith(PSI_RUNNER);

/**
 * Handles a Psi Game bid. After the Runner's bid, both bids are revealed and
 * spent, and `done` runs with the outcome and the card's own step. Returns
 * false if the answer wasn't a Psi Game bid.
 */
export function answerPsiGame(
  ctx: EffectContext,
  source: EffectSource,
  answer: EffectAnswer,
  done: (match: boolean, step: string, data: EffectSource['data']) => void
): boolean {
  if (answer.kind !== 'effect_choice' || !isPsiStep(source.step)) return false;
  const { state } = ctx;
  if (source.step.startsWith(PSI_CORP)) {
    const step = source.step.slice(PSI_CORP.length);
    askChoice(ctx, 'runner', `${cardDef(ctx.card).title}: Psi Game. The Corp has bid in secret. Secretly bid 0, 1 or 2 [credit].`, psiBidOptions(state, 'runner'), PSI_RUNNER + step, {
      ...(source.data ?? {}),
      corpBid: Number(answer.optionId),
    });
    return true;
  }
  const step = source.step.slice(PSI_RUNNER.length);
  const { corpBid, ...data } = source.data ?? {};
  const corp = Math.min(Number(corpBid ?? 0), availableCredits(state, 'corp'));
  const runner = Math.min(Number(answer.optionId), availableCredits(state, 'runner'));
  spendCredits(state, 'corp', corp);
  spendCredits(state, 'runner', runner);
  const match = corp === runner;
  addLog(state, 'corp', `Psi Game (${cardDef(ctx.card).title}): the Corp bid ${corp} [credit], the Runner bid ${runner} [credit]. The bids ${match ? 'match' : 'differ'}.`);
  emitSignal(state, { type: 'psi', stage: 'resolve', sourceCode: ctx.card.cardCode, sourceId: ctx.card.instanceId, corpBid: corp, runnerBid: runner, match });
  done(match, step, data);
  return true;
}

// --- Traces --------------------------------------------------------------------------

/** Steps of a trace's prompts (rules 10.8.6); the card's own step follows the colon. */
const TRACE_FLIP = 'trace-flip:';
/** The step prefix of the Runner's Flip Switch question (read by the AI's trace answer). */
export const TRACE_FLIP_STEP = TRACE_FLIP;
const TRACE_CORP = 'trace-corp:';
const TRACE_RUNNER = 'trace-runner:';

/** Is this prompt one of a trace's? */
export const isTraceStep = (step: string) => step.startsWith(TRACE_FLIP) || step.startsWith(TRACE_CORP) || step.startsWith(TRACE_RUNNER);

/** The Runner's link value (rules 10.7.1): the base link on their identity plus link from active cards (Cybertrooper Talut). */
export function linkValue(state: GameState): number {
  const base = cardDef(state.runner.identity).base_link ?? 0;
  return base + activeCards(state, 'runner').reduce((n, c) => n + (getCardScript(c.cardCode)?.modifiers?.link ?? 0), 0);
}

const spendOptions = (state: GameState, side: SideCode, what: string) =>
  Array.from({ length: Math.max(0, availableCredits(state, side)) + 1 }, (_, n) => ({ id: String(n), label: n === 0 ? `Spend nothing` : `Spend ${n} [credit] (${what})` }));

/** A Runner card that can reduce the base trace strength of this trace to 0 now (Flip Switch), or undefined. */
const traceReducer = (state: GameState) =>
  state.activePlayer === 'runner' ? state.runner.rig.hardware.find(c => getCardScript(c.cardCode)?.reducesTraceBase) : undefined;

/** Asks the Corp to spend credits for the trace (rules 10.8.6c). */
function askTraceCorp(ctx: EffectContext, step: string, base: number, data: EffectSource['data']): void {
  addLog(ctx.state, 'corp', `${cardDef(ctx.card).title}: Trace[${base}].`);
  emitSignal(ctx.state, { type: 'trace', stage: 'start', sourceCode: ctx.card.cardCode, sourceId: ctx.card.instanceId, base });
  askChoice(ctx, 'corp', `${cardDef(ctx.card).title}: Trace[${base}]. Spend credits to increase the trace strength (Runner's link: ${linkValue(ctx.state)}).`, spendOptions(ctx.state, 'corp', 'trace'), TRACE_CORP + step, {
    ...(data ?? {}),
    traceBase: base,
  });
}

/**
 * Initiates a trace (rules 10.8.6): an interrupt that reduces its base strength first (Flip Switch), then the Corp
 * spends credits openly, then the Runner; the script's onPromptAnswer passes the answers to answerTrace(), which calls
 * back with whether it was successful.
 */
export function playTrace(ctx: EffectContext, step: string, base: number, data: EffectSource['data'] = {}): void {
  const reducer = traceReducer(ctx.state);
  if (reducer && base > 0) {
    askChoice(
      ctx,
      'runner',
      `${cardDef(ctx.card).title}: Trace[${base}]. Trash ${cardDef(reducer).title} to reduce the base trace strength to 0?`,
      [
        { id: reducer.instanceId, label: `Trash ${cardDef(reducer).title}` },
        { id: 'no', label: 'No' },
      ],
      TRACE_FLIP + step,
      { ...data, traceBase: base },
    );
    return;
  }
  askTraceCorp(ctx, step, base, data);
}

/** Handles a trace prompt's answer; after the Runner's, `done` runs with the result and the card's own step. */
export function answerTrace(
  ctx: EffectContext,
  source: EffectSource,
  answer: EffectAnswer,
  done: (success: boolean, step: string, data: EffectSource['data']) => void
): boolean {
  if (answer.kind !== 'effect_choice' || !isTraceStep(source.step)) return false;
  const { state } = ctx;
  const { traceBase, traceCorp, ...data } = source.data ?? {};
  if (source.step.startsWith(TRACE_FLIP)) {
    const step = source.step.slice(TRACE_FLIP.length);
    const reducer = state.runner.rig.hardware.find(c => c.instanceId === answer.optionId);
    let base = Number(traceBase ?? 0);
    if (reducer) {
      trashInstalledRunnerCard(state, reducer, 'runner');
      addLog(state, 'runner', `Runner trashed ${cardDef(reducer).title} to reduce the base trace strength to 0.`);
      base = 0;
    }
    askTraceCorp(ctx, step, base, data);
    return true;
  }
  if (source.step.startsWith(TRACE_CORP)) {
    const step = source.step.slice(TRACE_CORP.length);
    const spent = Math.min(Number(answer.optionId), availableCredits(state, 'corp'));
    spendCredits(state, 'corp', spent);
    const strength = Number(traceBase ?? 0) + spent;
    addLog(state, 'corp', `Corp spent ${spent} [credit]: trace strength ${strength}.`);
    emitSignal(state, { type: 'trace', stage: 'boost', sourceCode: ctx.card.cardCode, sourceId: ctx.card.instanceId, base: Number(traceBase ?? 0), strength });
    askChoice(ctx, 'runner', `${cardDef(ctx.card).title}: trace strength ${strength}. Your link is ${linkValue(state)}. Spend credits to increase your link strength.`, spendOptions(state, 'runner', 'link'), TRACE_RUNNER + step, {
      ...data,
      traceBase: Number(traceBase ?? 0),
      traceCorp: strength,
    });
    return true;
  }
  const step = source.step.slice(TRACE_RUNNER.length);
  const spent = Math.min(Number(answer.optionId), availableCredits(state, 'runner'));
  spendCredits(state, 'runner', spent);
  const link = linkValue(state) + spent;
  const strength = Number(traceCorp ?? 0);
  const success = strength > link;
  addLog(state, 'runner', `Runner spent ${spent} [credit]: link strength ${link}. The trace is ${success ? 'successful' : 'unsuccessful'}.`);
  emitSignal(state, { type: 'trace', stage: 'resolve', sourceCode: ctx.card.cardCode, sourceId: ctx.card.instanceId, base: Number(traceBase ?? 0), strength, link, success });
  done(success, step, data);
  return true;
}

// --- Card names ----------------------------------------------------------------------

/** "Choose a card name" (Complete Image, Whistleblower): the titles in the card pool that pass `filter`, sorted, as options. */
export function cardNameOptions(filter: (def: CardDefinition) => boolean): ChoiceOption[] {
  const titles = [...new Set(ALL_CARDS.filter(filter).map(d => d.title))].sort((a, b) => a.localeCompare(b));
  return titles.map(title => ({ id: title, label: title }));
}
