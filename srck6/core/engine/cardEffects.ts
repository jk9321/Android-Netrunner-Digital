import { CardInstance, SideCode } from '../types/card';
import type { GameAction, PaymentPlan } from '../types/actions';
import { GameState, SettledEvent } from '../types/state';
import type { ChoiceOption } from '../types/prompts';
import { cardDef, hasKeyword } from '../cards';
import { getCardScript } from '../scripts';
import { CounterType, PaymentPurpose } from '../scripts/types';
import { nextInt } from '../rng';
import { addLog } from './log';
import { beforeCorpCardUninstalled, drawCards, findCardAnywhere, findInstalledCorpCard, removeCard, noteArchived } from './helpers';
import { activeCards, fireTrigger, resumeTrigger } from './triggers';
import { IllegalActionError } from './errors';
import { installedRunnerCards, trashInstalledCorpCard, trashInstalledRunnerCard, uninstallRunnerCard, type TrashedBy } from './damage';

/**
 * Shared building blocks for card abilities: turn flags, counters, hosted
 * credits, paying credits, derived stats (hand size, memory), and moving
 * installed cards (trash, derez, remove from game).
 */

// --- Turn flags -------------------------------------------------------------

/** Keys of GameState.turnFlags. All reset when the turn passes. */
export const TurnFlag = {
  programsInstalled: 'programs_installed',
  basicDraws: 'basic_draws',
  hqBreaches: 'hq_breaches',
  agendaPointsScored: 'agenda_points_scored',
  cannotScore: 'cannot_score',
  /** Click actions the active player has finished this turn (Petty Cash). */
  actionsFinished: 'actions_finished',
  operationsPlayed: 'operations_played',
  runnerTrashedCorpCards: 'runner_trashed_corp_cards',
  /** Double operations played this turn (Synchrocyclotron). */
  doublesPlayed: 'doubles_played',
  /** Pieces of ice rezzed this turn (Underdome Irregulars). */
  iceRezzed: 'ice_rezzed',
  /** Agendas scored or stolen this turn (Hype Machine). */
  agendasScoredOrStolen: 'agendas_scored_or_stolen',
  /** Agendas scored this turn that were not installed this turn (Myōshu). */
  scoredNotInstalledThisTurn: 'scored_not_installed_this_turn',
  /** Agendas the Runner stole this turn (Oppo Research and other cards that ask about the Runner's last turn). */
  agendasStolen: 'agendas_stolen',
  /** Installed Runner cards the Runner trashed this turn (Boi-tatá): not the Corp's trashes or the game rules' (TrashedBy). */
  runnerTrashedOwnInstalled: 'runner_trashed_own_installed',
  /** Cards the Corp installed from HQ this turn (The Holo Man). */
  installedFromHQ: 'installed_from_hq',
  /** Mandate operations played this turn (Sudden Commandment). */
  mandatesPlayed: 'mandates_played',
  /** Switch: the active player skips their discard step this turn (Midnight-3 Arcology). */
  skipDiscard: 'skip_discard',
  /** Extra accesses the first time this turn the Runner breaches HQ or R&D, then gone (Climactic Showdown). */
  firstCentralBreachBonus: 'first_central_breach_bonus',
  /** Corp cards added to Archives this turn, from anywhere (Regenesis; bumped by noteArchived in helpers.ts). */
  corpCardsArchived: CORP_CARDS_ARCHIVED,
  /** Cards the Runner accessed this turn (Hoshiko Shiro). */
  cardsAccessed: 'cards_accessed',
  /** Installed programs trashed this turn, by anyone or by the game rules (Simulchip). */
  programsTrashed: 'programs_trashed',
} as const;

/** Turn flag: the Corp cannot rez this card this turn (Mitosis). */
export const cannotRezKey = (instanceId: string) => `cannot_rez:${instanceId}`;
/** Whether a card may be rezzed now, by the rez action or by an effect that rezzes it (Mitosis: "cannot rez", rules 1.2.2). */
export const mayRez = (state: GameState, card: CardInstance): boolean => !state.turnFlags[cannotRezKey(card.instanceId)];

// --- Run flags: see flags.ts (re-exported for existing importers) ----------------

export { RunFlag, runFlag, runFlagOf, bumpRunFlag, withoutRunFlag, EncounterFlag, encounterFlag } from './flags';
import { bumpRunFlag, CORP_CARDS_ARCHIVED, RunFlag, runFlagOf } from './flags';
import { abilitiesLost, iceHushed } from './lostAbilities';
import { currentSource, emitSignal, pushRemovedFromGame } from './signals';

// --- Events fired once settled ---------------------------------------------------------

/**
 * Queues an event for when nothing is pending: "whenever you finish
 * resolving" waits until the decisions the operation or action asked for are made.
 */
export function whenSettled(state: GameState, event: SettledEvent): void {
  (state.whenSettled ??= []).push(event);
}

/**
 * actions/corp.ts hands over completeScore for 'complete_score' (it imports this module, so no import back). Kept on a
 * function declaration, which exists before either module runs, so the import loop order does not matter.
 */
export function registerSettledScore(fn: SettledScore): void {
  (registerSettledScore as { score?: SettledScore }).score = fn;
}
type SettledScore = (state: GameState, cardId: string) => void;

/** Fires queued events while no decision is pending (called after every action). */
export function fireSettled(state: GameState): void {
  while (state.whenSettled?.length && state.pendingPrompts.length === 0 && !state.winner) {
    const event = state.whenSettled.shift()!;
    if (event.type === 'action_finished') {
      fireTrigger(state, event);
      continue;
    }
    if (event.type === 'trigger_rest') {
      resumeTrigger(state, event);
      continue;
    }
    if (event.type === 'event_finished') {
      // A run event stays in the play area until its run ends (rules 8.6.5); then it is trashed (8.6.7g) if it is
      // still there: not if it removed itself from the game or was hosted (8.6.6)
      const run = state.activeRun;
      if (run && event.outsideRun && !run.finishesEvent) run.finishesEvent = event.cardId;
      else {
        const played = state.runner.heap.find(c => c.instanceId === event.cardId);
        if (played) fireTrigger(state, { type: 'event_trashed', card: played });
      }
      continue;
    }
    if (event.type === 'complete_score') {
      (registerSettledScore as { score?: SettledScore }).score?.(state, event.cardId);
      continue;
    }
    const card = findCardAnywhere(state, event.cardId);
    // The operation has resolved and is trashed (rules 8.6.1, 8.6.7g): added to Archives now, if it is still there
    if (event.type === 'operation_finished' && card && state.corp.archives.faceUp.includes(card)) noteArchived(state);
    if (card) fireTrigger(state, { type: event.type, card });
  }
  if (state.whenSettled?.length === 0) delete state.whenSettled;
}

export function turnFlag(state: GameState, key: string): number {
  return state.turnFlags[key] ?? 0;
}

export function bumpTurnFlag(state: GameState, key: string, by = 1): number {
  state.turnFlags[key] = turnFlag(state, key) + by;
  return state.turnFlags[key];
}

/** The turnFlags key of a card's "once per turn" ability; `n` tells apart several on one card (the AI reads this format: corp/hold.ts). */
export const onceKey = (card: Pick<CardInstance, 'instanceId'>, n = 0): string => `once:${card.instanceId}:${n}`;

/** For "once per turn" abilities: true (and marks it used) the first time this turn. */
export function useOncePerTurn(state: GameState, key: string): boolean {
  if (turnFlag(state, key) > 0) return false;
  state.turnFlags[key] = 1;
  return true;
}

// --- Counters ---------------------------------------------------------------

export function counters(card: CardInstance, type: CounterType): number {
  return card.tokens[type] ?? 0;
}

/**
 * An agenda's advancement requirement now (rules 1.17.3a, 2.4): its printed one plus its own modifier
 * (CardScript.advancementRequirement, active even while inactive, rules 9.1.8e), never below 0.
 */
export function advancementRequirement(state: GameState, card: CardInstance): number {
  const printed = cardDef(card).advancement_cost ?? 0;
  const change = getCardScript(card.cardCode)?.advancementRequirement?.(state, card) ?? 0;
  return Math.max(0, printed + change);
}

/** "Dividends N": when scored, N agenda counters for each advancement counter beyond the requirement. */
export function placeDividends(state: GameState, agenda: CardInstance, perExcess: number, advanced = agenda.advancementCounters): void {
  const excess = advanced - advancementRequirement(state, agenda); // the requirement now (rules 10.13.2)
  if (excess <= 0) return;
  addCounters(agenda, 'agenda', excess * perExcess);
  addLog(state, 'corp', `${cardDef(agenda).title}: dividends, ${excess * perExcess} agenda counter(s).`);
}

export function addCounters(card: CardInstance, type: CounterType, count: number): void {
  card.tokens[type] = counters(card, type) + count;
}

export function removeCounters(card: CardInstance, type: CounterType, count: number): void {
  card.tokens[type] = Math.max(0, counters(card, type) - count);
}

/** "Load X credits onto this card". */
export function loadCredits(state: GameState, card: CardInstance, amount: number): void {
  addCounters(card, 'credit', amount);
  addLog(state, cardDef(card).side_code, `${cardDef(card).title} was loaded with ${amount} [credit].`);
}

/**
 * Moves up to `amount` hosted credits from a card to its controller's pool.
 * If the card is now empty and says "when it is empty, trash it", it is
 * trashed (and onEmptied runs). Returns the credits taken.
 */
export function takeHostedCredits(state: GameState, card: CardInstance, amount: number): number {
  const side = cardDef(card).side_code;
  const taken = Math.min(amount, counters(card, 'credit'));
  removeCounters(card, 'credit', taken);
  state[side].credits += taken;
  addLog(state, side, `${side === 'corp' ? 'Corp' : 'Runner'} took ${taken} [credit] from ${cardDef(card).title}.`);
  const script = getCardScript(card.cardCode);
  if (counters(card, 'credit') === 0 && script?.trashWhenEmpty) {
    trashInstalledCard(state, card, side);
    addLog(state, side, `${cardDef(card).title} is empty and was trashed.`);
    script.onEmptied?.({ state, card, side });
  }
  return taken;
}

/** Virus counters on all installed cards: what a purge would remove (rule 10.1.2). */
export function virusCountersInPlay(state: GameState): number {
  return allInstalledCards(state).reduce((n, card) => n + counters(card, 'virus'), 0);
}

/** Removes every virus counter from every card. */
export function purgeVirusCounters(state: GameState): number {
  let removed = 0;
  for (const card of allInstalledCards(state)) {
    removed += counters(card, 'virus');
    if (card.tokens.virus) card.tokens.virus = 0;
  }
  // Signalled even when nothing was removed, so every purge animates (Flyswatter)
  emitSignal(state, { type: 'purge', removed });
  // "When the Corp purges virus counters" (Heliamphora, Physarum Entangler)
  fireTrigger(state, { type: 'virus_purged' });
  return removed;
}

// --- Credits ----------------------------------------------------------------

/** A Stealth card by its keyword: the engine's test of what pays a stealth cost, read by the AI too (walk/runCredits.ts). */
export const isStealth = (card: CardInstance): boolean => hasKeyword(card, 'stealth');

/** The run in progress, for the Runner's run-only credits (not Detente's access outside a run). */
const runnerRun = (state: GameState, side: SideCode) => (side === 'runner' && state.activeRun && !state.activeRun.accessOnly ? state.activeRun : null);

/** Cards whose hosted credits the Runner can spend on anything during this run (Aircheck, Methuselah, Touchstone). */
function runPayers(state: GameState, side: SideCode): CardInstance[] {
  const run = runnerRun(state, side);
  if (!run) return [];
  const hosts = (run.creditHosts ?? []).flatMap(id => findCardAnywhere(state, id) ?? []);
  const central = ['hq', 'rd', 'archives'].includes(run.server);
  const during = activeCards(state, 'runner').filter(c => {
    const script = getCardScript(c.cardCode);
    return script?.paysDuringRuns && (central || !script.paysDuringCentralRunsOnly) && (run.isSuccessful || !script.paysAfterSuccessOnly);
  });
  return [...hosts, ...during].filter(c => counters(c, 'credit') > 0);
}

/**
 * Cards whose hosted credits can pay for this: recurring credits (Azimat,
 * Mahkota Langit Grid), restricted loaded credits (Open Market) and, during
 * a run, credits the Runner can spend during runs (Methuselah, Aircheck).
 * For 'stealth' only credits hosted on stealth cards count.
 */
export function creditSources(state: GameState, side: SideCode, purpose: PaymentPurpose): CardInstance[] {
  if (purpose.kind === 'stealth') {
    const forThis = purpose.for;
    const restrictedStealth = forThis ? activeCards(state, side).filter(c => isStealth(c) && counters(c, 'credit') > 0 && getCardScript(c.cardCode)?.paysFor?.(state, c, forThis)) : [];
    const seen = new Set<string>();
    return [...restrictedStealth, ...runPayers(state, side).filter(isStealth)].filter(c => !seen.has(c.instanceId) && seen.add(c.instanceId));
  }
  const restricted =
    purpose.kind === 'other' ? [] : activeCards(state, side).filter(c => counters(c, 'credit') > 0 && getCardScript(c.cardCode)?.paysFor?.(state, c, purpose));
  // Inactive cards whose credits pay trash costs during this run (Bahia Bands)
  const run = runnerRun(state, side);
  const forTrash = purpose.kind === 'trash' && run ? (run.trashCreditHosts ?? []).flatMap(id => findCardAnywhere(state, id) ?? []).filter(c => counters(c, 'credit') > 0) : [];
  const seen = new Set<string>();
  return [...restricted, ...forTrash, ...runPayers(state, side)].filter(c => !seen.has(c.instanceId) && seen.add(c.instanceId));
}

/**
 * What paying a cost of a Runner card's own ability is for. Paying it uses that card (rules 1.10.4d, 9.1.6), so
 * credits that may be spent to use programs or hardware (Trickster Taka, Mantle; rules 1.10.4b) can help.
 * `stealthOnly`: "Spend credits only from stealth cards to use this" (Afterimage, Baker, Lampades, Mu Safecracker).
 */
export function abilityPurpose(card: CardInstance, stealthOnly = false): PaymentPurpose | undefined {
  const def = cardDef(card);
  const kind = def.side_code === 'runner' ? def.type_code : undefined;
  const own: PaymentPurpose | undefined = kind === 'program' ? { kind: 'program', card } : kind === 'hardware' ? { kind: 'hardware', card } : undefined;
  return stealthOnly ? { kind: 'stealth', for: own } : own;
}

/** Credits from stealth cards the Runner can spend right now, to use `card` when given ("Spend credits only from stealth cards"). */
export function stealthCredits(state: GameState, card?: CardInstance): number {
  return availableCredits(state, 'runner', card ? abilityPurpose(card, true) : { kind: 'stealth' });
}

/** Run-only credits: Overclock's and the bad publicity fund (rules 10.6.2). */
function runOnlyCredits(state: GameState, side: SideCode): number {
  const run = runnerRun(state, side);
  return run ? run.bonusCredits + (run.badPublicityCredits ?? 0) : 0;
}

/** The Runner's credit pool, unless they can't spend from it this run (Aircheck). */
function spendablePool(state: GameState, side: SideCode): number {
  return side === 'runner' && runFlagOf(runnerRun(state, side), RunFlag.poolLocked) > 0 ? 0 : state[side].credits;
}

/**
 * Credits a side can spend right now: its pool, run-only credits (Overclock,
 * bad publicity) and hosted credits that may pay for `purpose`.
 */
/** Whether a choice option's nested cost can be paid in full right now (rules 1.16.1, 1.16.11). */
export function optionPayable(state: GameState, side: SideCode, option: ChoiceOption): boolean {
  const needs = option.needs;
  if (!needs) return true;
  const clicks = side === 'corp' ? state.corp.clicks : state.runner.clicks;
  return clicks >= (needs.clicks ?? 0) && availableCredits(state, side) >= (needs.credits ?? 0);
}

export function availableCredits(state: GameState, side: SideCode, purpose: PaymentPurpose = { kind: 'other' }): number {
  const hosted = creditSources(state, side, purpose).reduce((n, c) => n + counters(c, 'credit'), 0);
  if (purpose.kind === 'stealth') return hosted;
  return spendablePool(state, side) + runOnlyCredits(state, side) + hosted;
}

/**
 * A rezzed card in the attacked server's root punishes spending credits from
 * outside the pool (Shackleton Grid): then the pool is spent first.
 */
function outsidePoolPunished(state: GameState): boolean {
  const run = state.activeRun;
  const server = run && state.corp.servers[run.server];
  return !!server && server.root.some(c => c.isRezzed && getCardScript(c.cardCode)?.triggers?.credits_spent_outside_pool);
}

/** Takes up to `amount` hosted credits from `source` to pay, trashing it if it empties ("when it is empty, trash it"). */
function payFromCard(state: GameState, side: SideCode, source: CardInstance, amount: number): number {
  const used = Math.min(amount, counters(source, 'credit'));
  if (used === 0) return 0;
  removeCounters(source, 'credit', used);
  addLog(state, side, `${used} [credit] paid from ${cardDef(source).title}.`);
  // "Spend credits from an installed card" (The Twinning): hosted credits on an event (Trick Shot) do not count
  const installed = installedRunnerCards(state).includes(source) || !!findInstalledCorpCard(state, source.instanceId);
  if (installed) fireTrigger(state, { type: 'credits_spent_from_card', side, card: source });
  const script = getCardScript(source.cardCode);
  if (counters(source, 'credit') === 0 && script?.trashWhenEmpty) {
    trashInstalledCard(state, source, side);
    addLog(state, side, `${cardDef(source).title} is empty and was trashed.`);
    script.onEmptied?.({ state, card: source, side });
  }
  return used;
}

/**
 * Pays credits: restricted hosted credits first, then credits that only last
 * for this run (Aircheck's, the bad publicity fund, Overclock's), then
 * credits the Runner keeps after the run (Methuselah), then the credit pool.
 * With Shackleton Grid in the attacked server the pool goes before anything
 * outside it. Cards whose credits the player keeps for last (holdCredits)
 * pay after the pool. Callers check availableCredits beforehand.
 */
export function spendCredits(state: GameState, side: SideCode, amount: number, purpose: PaymentPurpose = { kind: 'other' }): void {
  if (side === 'runner') noteRunnerCreditsTaken(state, amount);
  // The player's own split, for the action's first payment of theirs (manual payment, rules 1.10.3c)
  const ctx = planContext;
  if (ctx && !ctx.done && ctx.side === side && amount > 0) {
    ctx.done = true;
    if (payByPlan(state, side, amount, purpose, ctx.plan)) return;
    addLog(state, side, 'The chosen payment no longer fits this cost: paid in the usual order instead.');
  }
  const recording = quoteRecorder && handlerDepth > 0 && !quoteRecorder.quote && quoteRecorder.side === side && amount > 0 ? quoteRecorder : null;
  const before = recording ? paymentSourcesNow(state, side, purpose) : null;
  autoSpendCredits(state, side, amount, purpose);
  if (recording && before) {
    const after = new Map(paymentSourcesNow(state, side, purpose, before).map(s => [s.key, s.max]));
    recording.quote = {
      side,
      amount,
      sources: before.map(s => ({ ...s, auto: Math.min(s.max, Math.max(0, s.max - (after.get(s.key) ?? 0))) })),
    };
  }
}

/** The default order (see spendCredits). */
function autoSpendCredits(state: GameState, side: SideCode, amount: number, purpose: PaymentPurpose): void {
  let remaining = amount;
  let fromPoolTotal = 0;
  const run = runnerRun(state, side);
  const sources = creditSources(state, side, purpose);
  const lasting = (c: CardInstance) => !!getCardScript(c.cardCode)?.paysDuringRuns && !(run?.creditHosts ?? []).includes(c.instanceId);
  const pool = () => {
    const fromPool = Math.min(remaining, spendablePool(state, side));
    state[side].credits -= fromPool;
    remaining -= fromPool;
    fromPoolTotal += fromPool;
  };
  if (purpose.kind !== 'stealth' && run && outsidePoolPunished(state)) pool();
  // Credits the player keeps for last (SET_CREDIT_HOLD, rules 1.10.3c) pay only what the pool and the rest can't
  const held = sources.filter(c => c.holdCredits);
  for (const source of sources.filter(c => !c.holdCredits && !lasting(c))) remaining -= payFromCard(state, side, source, remaining);
  if (run && purpose.kind !== 'stealth') {
    const fromFund = Math.min(run.badPublicityCredits ?? 0, remaining);
    run.badPublicityCredits = (run.badPublicityCredits ?? 0) - fromFund;
    remaining -= fromFund;
    const fromBonus = Math.min(run.bonusCredits, remaining);
    run.bonusCredits -= fromBonus;
    remaining -= fromBonus;
  }
  for (const source of sources.filter(c => !c.holdCredits && lasting(c))) remaining -= payFromCard(state, side, source, remaining);
  if (purpose.kind !== 'stealth') pool();
  for (const source of held) remaining -= payFromCard(state, side, source, remaining);
  // Whatever is left is a caller that didn't check (old behaviour: the pool goes negative)
  state[side].credits -= remaining;
  const outside = amount - remaining - fromPoolTotal;
  if (run && outside > 0) fireTrigger(state, { type: 'credits_spent_outside_pool', amount: outside });
}

// --- Manual payment (rules 1.10.3c) ------------------------------------------------

/** One place a payment can take credits from, with how many it holds and how many the default order takes. */
export interface PaymentSource {
  /** 'pool', 'run', 'badPublicity', or a card's instance id. */
  key: string;
  cardInstanceId?: string;
  max: number;
  auto: number;
}

/** A payment an action is about to make, and where its credits may come from (manual payment). */
export interface PaymentQuote {
  side: SideCode;
  amount: number;
  sources: PaymentSource[];
}

/** The plan of the action being carried out (withPaymentPlan), until its player's first payment uses it. */
let planContext: { side: SideCode; plan: PaymentPlan; done: boolean } | null = null;

/** Set while paymentQuote() watches an action: its player's first payment is written down here. */
let quoteRecorder: { side: SideCode; quote: PaymentQuote | null } | null = null;

/** How many action handlers are running: a quote records only payments inside one, where a plan would apply too. */
let handlerDepth = 0;

/** Carries out an action's handler with its payment plan, if it has one (the plan never outlives the handler). */
export function withPaymentPlan(action: GameAction, run: () => void): void {
  const prev = planContext;
  planContext = action.payment ? { side: action.player, plan: action.payment, done: false } : null;
  handlerDepth++;
  try {
    run();
  } finally {
    handlerDepth--;
    planContext = prev;
  }
}

/** Runs `run` (a legality check inside an action) with no quote watching it: its payments are not the action's. */
export function unrecorded<T>(run: () => T): T {
  const prev = quoteRecorder;
  quoteRecorder = null;
  try {
    return run();
  } finally {
    quoteRecorder = prev;
  }
}

/** Whether a payment quote is watching (recordPayment): a board built now is read for its payment. */
export function quoteRecording(): boolean {
  return quoteRecorder !== null;
}

/** Watches `run` (a trial of an action on a copy) and returns the first payment `side` makes in it. */
export function recordPayment(side: SideCode, run: () => void): PaymentQuote | null {
  const prev = quoteRecorder;
  const rec: { side: SideCode; quote: PaymentQuote | null } = { side, quote: null };
  quoteRecorder = rec;
  try {
    run();
  } finally {
    quoteRecorder = prev;
  }
  return rec.quote;
}

/**
 * Where a payment for `purpose` may take credits from right now (rules 1.10.3c, 1.10.4b-c):
 * the pool (not for stealth-only costs, not while Aircheck locks it), the run's own credits,
 * and each card whose hosted credits may pay. `keep` lists sources to report even if empty now.
 */
function paymentSourcesNow(state: GameState, side: SideCode, purpose: PaymentPurpose, keep: PaymentSource[] = []): PaymentSource[] {
  const run = runnerRun(state, side);
  const stealth = purpose.kind === 'stealth';
  const out: PaymentSource[] = [];
  if (!stealth) {
    out.push({ key: 'pool', max: Math.max(0, spendablePool(state, side)), auto: 0 });
    if (run) {
      out.push({ key: 'run', max: run.bonusCredits, auto: 0 });
      out.push({ key: 'badPublicity', max: run.badPublicityCredits ?? 0, auto: 0 });
    }
  }
  for (const c of creditSources(state, side, purpose)) out.push({ key: c.instanceId, cardInstanceId: c.instanceId, max: counters(c, 'credit'), auto: 0 });
  // A card emptied (and trashed) by the payment is no longer a source, but it was one
  for (const k of keep) if (k.cardInstanceId && !out.some(o => o.key === k.key)) out.push({ ...k, max: 0 });
  return keep.length > 0 ? out : out.filter(s => s.max > 0);
}

/**
 * Pays `amount` the way the player divided it (rules 1.10.3c), if the plan fits: whole
 * numbers adding up to the cost, each from a location allowed for this payment, none more
 * than it holds. Returns false (nothing paid) if it doesn't fit.
 */
function payByPlan(state: GameState, side: SideCode, amount: number, purpose: PaymentPurpose, plan: PaymentPlan): boolean {
  const run = runnerRun(state, side);
  const cards = plan.cards ?? [];
  const fromRun = plan.run ?? 0;
  const fromFund = plan.badPublicity ?? 0;
  const parts = [plan.pool, fromRun, fromFund, ...cards.map(c => c.credits)];
  if (!parts.every(n => Number.isInteger(n) && n >= 0)) return false;
  if (parts.reduce((a, b) => a + b, 0) !== amount) return false;
  // The allowed locations are the ones the quote offers (one definition: paymentSourcesNow)
  const allowed = new Map(paymentSourcesNow(state, side, purpose).map(s => [s.key, s.max]));
  const asked: [string, number][] = [['pool', plan.pool], ['run', fromRun], ['badPublicity', fromFund], ...cards.map(c => [c.cardInstanceId, c.credits] as [string, number])];
  const seen = new Set<string>();
  for (const [key, n] of asked) {
    if (seen.has(key)) return false;
    seen.add(key);
    if (n > (allowed.get(key) ?? 0)) return false;
  }
  const sources = creditSources(state, side, purpose);
  for (const part of cards) {
    const source = sources.find(c => c.instanceId === part.cardInstanceId);
    if (source) payFromCard(state, side, source, part.credits);
  }
  if (run) {
    if (fromFund > 0) run.badPublicityCredits = (run.badPublicityCredits ?? 0) - fromFund;
    run.bonusCredits -= fromRun;
  }
  state[side].credits -= plan.pool;
  const outside = amount - plan.pool;
  if (run && outside > 0) fireTrigger(state, { type: 'credits_spent_outside_pool', amount: outside });
  return true;
}

/**
 * A player keeps the credits hosted on one of their active cards for last, or stops doing so
 * (SET_CREDIT_HOLD). Rules 1.10.3c: when hosted credits may pay, the player chooses how to divide
 * the payment among the allowed locations. Holding only changes the order, never what can be paid.
 */
export function setCreditHold(state: GameState, action: { player: SideCode; cardInstanceId: string; hold: boolean }): void {
  const card = activeCards(state, action.player, true).find(c => c.instanceId === action.cardInstanceId);
  if (!card) throw new IllegalActionError('Not one of your active cards.');
  if (action.hold) card.holdCredits = true;
  else delete card.holdCredits;
}

/**
 * A player loses credits from their pool (as many as they have). During
 * Aircheck's run the Runner cannot lose credits from their pool. Hosted
 * credits are never lost this way (rules 1.13.3). Returns the credits lost.
 */
export function loseCredits(state: GameState, side: SideCode, amount: number): number {
  if (side === 'runner' && runFlagOf(runnerRun(state, side), RunFlag.poolLocked) > 0) return 0;
  const lost = Math.max(0, Math.min(amount, state[side].credits));
  state[side].credits -= lost;
  if (side === 'runner') noteRunnerCreditsTaken(state, lost);
  return lost;
}

/** "Whenever a Corp card ability causes the Runner to spend or lose credits during a run" (GameNET): fired as it happens. */
function noteRunnerCreditsTaken(state: GameState, amount: number): void {
  const source = currentSource();
  if (amount > 0 && state.activeRun && source && cardDef(source).side_code === 'corp') fireTrigger(state, { type: 'runner_credits_taken_by_corp', amount });
}

// --- Bad publicity ----------------------------------------------------------------

/** The Corp takes bad publicity (rules 10.6) and "whenever you take bad publicity" abilities fire (Editorial Division). */
export function takeBadPublicity(state: GameState, count: number): void {
  if (count <= 0) return;
  state.corp.badPublicity += count;
  addLog(state, 'corp', `The Corp took ${count} bad publicity (now ${state.corp.badPublicity}).`);
  fireTrigger(state, { type: 'bad_publicity_taken', count });
}

/** Removes bad publicity from the Corp. Returns how many were removed. */
export function removeBadPublicity(state: GameState, count: number): number {
  const removed = Math.max(0, Math.min(count, state.corp.badPublicity));
  if (removed === 0) return 0;
  state.corp.badPublicity -= removed;
  addLog(state, 'corp', `${removed} bad publicity removed from the Corp (now ${state.corp.badPublicity}).`);
  return removed;
}

/** The agenda points a card in a score area is worth (Myōshu, Word on the Street, Let Them Dream). */
export function agendaPoints(card: CardInstance): number {
  return card.asAgendaPoints ?? cardDef(card).agenda_points ?? 0;
}

/**
 * A stolen agenda leaving the Runner's score area for another zone (Oracle Thinktank, Divested Trust, IP Enforcement):
 * the Runner loses its points and it becomes a new object, without counters or point changes (rules 1.12.1).
 * The caller moves it.
 */
export function leaveRunnerScoreArea(state: GameState, card: CardInstance): void {
  state.runner.score -= agendaPoints(card);
  delete card.asAgendaPoints;
  card.isRezzed = false;
  card.tokens = {};
  card.advancementCounters = 0;
}

/** Refills recurring credits on a side's active cards ("before your turn begins"). */
export function refillRecurringCredits(state: GameState, side: SideCode): void {
  for (const card of activeCards(state, side)) refillRecurring(card);
}

/** Refills one card's recurring credits (also when it is installed or rezzed). */
export function refillRecurring(card: CardInstance): void {
  const amount = getCardScript(card.cardCode)?.recurringCredits;
  if (amount !== undefined) card.tokens.credit = Math.max(counters(card, 'credit'), amount);
}

/**
 * A player gains credits through an ability on `source` (an agenda,
 * operation, asset...). Fires "credits_gained" for The Zwicky Group.
 */
export function gainFromCard(state: GameState, side: SideCode, amount: number, source: CardInstance): void {
  if (amount <= 0) return;
  state[side].credits += amount;
  fireTrigger(state, { type: 'credits_gained', side, amount, source }, [source]);
}

/** The rez cost of a Corp card right now (Tread Lightly, Fransofia Ward). */
export function rezCost(state: GameState, card: CardInstance): number {
  const def = cardDef(card);
  let cost = def.cost || 0;
  if (def.type_code === 'ice') cost += runFlagOf(state.activeRun, RunFlag.iceRezCostIncrease);
  for (const c of activeCards(state)) cost += getCardScript(c.cardCode)?.modifiers?.rezCost?.(state, c, card) ?? 0;
  // Active while unrezzed (9.1.8d), but not once Hush took it away (9.1.9a)
  if (!iceHushed(state, card)) cost += getCardScript(card.cardCode)?.ownRezCostModifier?.(state, card) ?? 0;
  return Math.max(0, cost);
}

/** The trash cost of a Corp card right now (Mahkota Langit Grid; Demolisher), or null if it has none. */
export function trashCost(state: GameState, card: CardInstance): number | null {
  const printed = cardDef(card).trash_cost;
  if (printed == null) return null;
  const serverId = findInstalledCorpCard(state, card.instanceId)?.server.id;
  const run = state.activeRun;
  const persistent = (run?.persistentIds ?? []).flatMap(id => findCardAnywhere(state, id) ?? []);
  let cost = printed;
  for (const c of [...activeCards(state), ...persistent]) {
    const mod = getCardScript(c.cardCode)?.modifiers?.trashCost;
    if (!mod) continue;
    // A persistent card trashed this run still counts for the server it was in
    const where = run?.persistentServers[c.instanceId];
    if (where !== undefined && where !== serverId) continue;
    cost += mod(state, c, card, serverId);
  }
  return Math.max(0, cost);
}

// --- Threat, flipping, forfeiting -----------------------------------------------

/** The threat level: the highest number of agenda points either player has. */
export function threatLevel(state: GameState): number {
  return Math.max(state.corp.score, state.runner.score);
}

/** Turns an identity to its other side. */
export function flipIdentity(state: GameState, side: SideCode): void {
  const identity = state[side].identity;
  identity.flipped = !identity.flipped;
  addLog(state, side, `${cardDef(identity).title} flipped.`);
}

/** Forfeits an agenda from the Corp's score area: it is removed from the game and its points are lost. */
export function forfeitAgenda(state: GameState, card: CardInstance): void {
  if (!removeCard(state.corp.scoreArea, card)) return;
  state.corp.score -= agendaPoints(card);
  pushRemovedFromGame(state, 'score', card);
  addLog(state, 'corp', `Corp forfeited ${cardDef(card).title}.`);
  fireTrigger(state, { type: 'agenda_forfeited', card }, [card]);
}

/** Removes tags from the Runner and fires "whenever a tag is removed" (Synapse Global). */
export function removeTags(state: GameState, count: number): number {
  const removed = Math.min(count, state.runner.tags);
  if (removed <= 0) return 0;
  state.runner.tags -= removed;
  fireTrigger(state, { type: 'tags_removed', count: removed });
  return removed;
}

/**
 * The Corp trashes cards from HQ and fires "hq_trashed" (AU Co.). They go
 * into Archives facedown, or faceup when they were revealed first (Shred,
 * Plutus): a card the Runner could see when it was trashed is faceup (rules 4.4.6b).
 */
export function corpTrashFromHQ(state: GameState, ids: string[], revealed = false): CardInstance[] {
  const trashed: CardInstance[] = [];
  for (const id of ids) {
    const card = state.corp.hq.find(c => c.instanceId === id);
    if (!card) continue;
    removeCard(state.corp.hq, card);
    (revealed ? state.corp.archives.faceUp : state.corp.archives.faceDown).push(card);
    noteArchived(state);
    trashed.push(card);
  }
  if (revealed) noteRevealed(state, 'corp', trashed);
  if (trashed.length > 0) fireTrigger(state, { type: 'hq_trashed', count: trashed.length });
  return trashed;
}

/**
 * The Corp trashes these cards from R&D, facedown into Archives, and fires "rd_trashed" (Nuvem SA). Cards an effect looks at
 * and trashes one of (Cultivate) are trashed from R&D too, although set aside meanwhile (rules 4.8.3, 8.3.3b).
 */
export function corpTrashFromRD(state: GameState, cards: CardInstance[]): number {
  if (cards.length === 0) return 0;
  for (const card of cards) removeCard(state.corp.rd, card);
  state.corp.archives.faceDown.push(...cards);
  noteArchived(state, cards.length);
  fireTrigger(state, { type: 'rd_trashed', count: cards.length });
  return cards.length;
}

// --- Derived stats ----------------------------------------------------------

const BASE_HAND_SIZE = 5;
const BASE_MEMORY = 4;

/** Maximum hand size: 5, plus card modifiers, minus the Runner's core damage. */
export function maxHandSize(state: GameState, side: SideCode): number {
  const bonus = activeCards(state, side).reduce((n, c) => {
    const mod = getCardScript(c.cardCode)?.modifiers?.handSize ?? 0;
    return n + (typeof mod === 'function' ? mod(state, c) : mod);
  }, 0);
  if (side === 'corp') return BASE_HAND_SIZE + bonus;
  // Corp cards that change the Runner's hand size (Dr. Vientiane Keeling)
  const corpChange = activeCards(state, 'corp').reduce((n, c) => n + (getCardScript(c.cardCode)?.modifiers?.runnerHandSize?.(state, c) ?? 0), 0);
  return BASE_HAND_SIZE + bonus + corpChange - state.runner.coreDamage;
}

/** The Runner's memory units: 4 plus hardware bonuses. */
export function memoryLimit(state: GameState): number {
  return BASE_MEMORY + activeCards(state, 'runner').reduce((n, c) => n + (getCardScript(c.cardCode)?.modifiers?.memory ?? 0), 0);
}

/** Copies derived stats into the state fields the UI reads. Called after every action. */
export function syncDerivedStats(state: GameState): void {
  state.corp.handSizeLimit = maxHandSize(state, 'corp');
  state.runner.handSizeLimit = maxHandSize(state, 'runner');
  state.runner.memoryUnitsTotal = memoryLimit(state);
}

// --- Installed cards --------------------------------------------------------

export function allInstalledCards(state: GameState): CardInstance[] {
  const { programs, hardware, resources } = state.runner.rig;
  const corp = Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root]);
  return [...corp, ...programs, ...hardware, ...resources];
}

export function installedIce(state: GameState): CardInstance[] {
  return Object.values(state.corp.servers).flatMap(s => s.ice);
}

/**
 * The trashed card itself, to react to its own trash from Archives (rules 9.1.8g), unless it had lost its abilities
 * while installed (Light the Fire!, Hush: 9.1.9a). Call before the card moves.
 */
export function ownTrashReactors(state: GameState, card: CardInstance): CardInstance[] {
  return abilitiesLost(state, card) ? [] : [card];
}

/**
 * Trashes any installed card (Corp cards go to Archives, Runner cards to the heap). `by` as in trashInstalledRunnerCard;
 * a Corp card is trashed by the Corp here unless the game rules do it.
 */
export function trashInstalledCard(state: GameState, card: CardInstance, by?: TrashedBy): void {
  const corp = findInstalledCorpCard(state, card.instanceId);
  if (corp) {
    const wasRezzed = card.isRezzed;
    const reacting = ownTrashReactors(state, card);
    trashInstalledCorpCard(state, corp.server, card);
    if (!state.winner && by !== 'game') fireTrigger(state, { type: 'corp_card_trashed', card, serverId: corp.server.id, wasRezzed }, reacting);
  } else {
    trashInstalledRunnerCard(state, card, by);
  }
}

/** Turns a rezzed Corp card facedown (Tranquilizer). */
export function derez(state: GameState, card: CardInstance): void {
  if (!card.isRezzed) return;
  card.isRezzed = false;
  // Subtypes it gained when rezzed last only while it stays rezzed (Lycian Multi-Munition)
  delete card.chosenSubtypes;
  delete card.chosenCardId;
  addLog(state, 'runner', `${cardDef(card).title} was derezzed.`);
  if (cardDef(card).type_code === 'ice') bumpRunFlag(state, RunFlag.iceDerezzed);
  fireTrigger(state, { type: 'derezzed', card });
}

/** Removes an installed card from the game (Spin Doctor). */
export function removeFromGame(state: GameState, card: CardInstance): void {
  const corp = findInstalledCorpCard(state, card.instanceId);
  if (corp) {
    beforeCorpCardUninstalled(state, card);
    removeCard(corp.server.root, card) || removeCard(corp.server.ice, card);
  } else {
    // An installed Runner card leaves play like any other: its memory is freed (rules 3.9.3a: Malandragem) and
    // what it hosts is trashed (1.13)
    uninstallRunnerCard(state, card, 'removed');
    card.advancementCounters = 0;
    return;
  }
  card.tokens = {};
  card.advancementCounters = 0;
  pushRemovedFromGame(state, 'installed', card);
}

/** Draws cards and fires cards_drawn ("whenever you draw": The Class Act). Returns how many were drawn. */
export function drawCardsAndNotify(state: GameState, side: SideCode, count: number): number {
  const before = side === 'runner' ? state.runner.grip.length : state.corp.hq.length;
  const drawn = drawCards(state, side, count);
  if (drawn > 0 && !state.winner) {
    const hand = side === 'runner' ? state.runner.grip : state.corp.hq;
    fireTrigger(state, { type: 'cards_drawn', side, ids: hand.slice(before, before + drawn).map(c => c.instanceId) });
  }
  return drawn;
}

/** Draws cards and logs it (for card effects). */
export function drawForEffect(state: GameState, side: SideCode, count: number, sourceTitle: string): void {
  const drawn = drawCardsAndNotify(state, side, count);
  // Name the source first: "Runner drew 1 card (Stick and Poke)" read as the card drawn (issue #62)
  addLog(state, side, `${sourceTitle}: ${side === 'corp' ? 'Corp' : 'Runner'} drew ${drawn} ${drawn === 1 ? 'card' : 'cards'}.`);
}

/**
 * The active cards of `card`'s side that share its name when it is unique: the cards it trashes once it becomes active
 * (rule 10.1.1). Empty for a card that is not unique. Uniqueness is not an ability, so cards that lost theirs count.
 */
export function sameNameUniques(state: GameState, card: CardInstance): CardInstance[] {
  const def = cardDef(card);
  if (!def.uniqueness) return [];
  return activeCards(state, def.side_code, true).filter(c => c.instanceId !== card.instanceId && cardDef(c).title === def.title);
}

/**
 * "Limit 1 console per player" and unique cards: if a newly active card shares
 * the restriction with an older active card, the game rules trash the older one (rules 10.3.1d).
 */
export function enforceInstallLimits(state: GameState, newCard: CardInstance): void {
  const def = cardDef(newCard);
  const isConsole = (c: CardInstance) => hasKeyword(c, 'console');
  const others = activeCards(state, def.side_code, true).filter(c => c.instanceId !== newCard.instanceId); // uniqueness is not an ability
  const uniques = new Set(sameNameUniques(state, newCard));
  for (const old of others) {
    const sameUnique = uniques.has(old);
    const twoConsoles = def.type_code === 'hardware' && isConsole(newCard) && isConsole(old);
    if (sameUnique || twoConsoles) {
      trashInstalledCard(state, old, 'game');
      addLog(state, def.side_code, `${cardDef(old).title} was trashed (${sameUnique ? 'unique' : 'limit 1 console'}).`);
    }
  }
}

// --- Moving installed Corp cards ------------------------------------------------

/**
 * Swaps two installed pieces of ice (rules 8.8.3): each takes the other's
 * position, keeping what is hosted on it (8.8.3a). A Runner outside an
 * encounter stays in their position (6.2.7b, 6.2.7e).
 */
export function swapIce(state: GameState, aId: string, bId: string): boolean {
  const a = findInstalledCorpCard(state, aId);
  const b = findInstalledCorpCard(state, bId);
  if (!a || !b || a.location !== 'ice' || b.location !== 'ice' || aId === bId) return false;
  const ai = a.server.ice.indexOf(a.card);
  const bi = b.server.ice.indexOf(b.card);
  a.server.ice[ai] = b.card;
  b.server.ice[bi] = a.card;
  const name = (c: CardInstance) => (c.isRezzed ? cardDef(c).title : 'unrezzed ice');
  addLog(state, 'corp', `${name(a.card)} (${a.server.name}) and ${name(b.card)} (${b.server.name}) swapped positions.`);
  return true;
}

/** Can this upgrade be in the root of that server (rules 8.5.12; 3.6.5e: 1 region per server)? */
export function upgradeAllowedIn(state: GameState, upgrade: CardInstance, serverId: string, leaving?: CardInstance): boolean {
  const server = state.corp.servers[serverId];
  if (!server) return false;
  const only = getCardScript(upgrade.cardCode)?.installOnly;
  if (only === 'central' && server.isRemote) return false;
  if (only === 'remote' && !server.isRemote) return false;
  if (only === 'hq-rd' && serverId !== 'hq' && serverId !== 'rd') return false;
  const isRegion = (c: CardInstance) => hasKeyword(c, 'region');
  // `leaving`: a card swapped out of that root as this one comes in (Project Yagi-Uda) does not count
  return !(isRegion(upgrade) && server.root.some(c => c.instanceId !== upgrade.instanceId && c !== leaving && isRegion(c)));
}

/** Moves an installed upgrade to the root of another server (Lotus Haze). It stays installed and rezzed. */
export function moveUpgrade(state: GameState, upgrade: CardInstance, serverId: string): boolean {
  const from = findInstalledCorpCard(state, upgrade.instanceId);
  const to = state.corp.servers[serverId];
  if (!from || from.location !== 'root' || !to || from.server.id === serverId || !upgradeAllowedIn(state, upgrade, serverId)) return false;
  removeCard(from.server.root, upgrade);
  to.root.push(upgrade);
  addLog(state, 'corp', `${cardDef(upgrade).title} moved from ${from.server.name} to ${to.name}.`);
  return true;
}

/** Agendas in the Corp's score area that can be forfeited ("You cannot forfeit this agenda": Word on the Street). */
export function forfeitable(state: GameState): CardInstance[] {
  return state.corp.scoreArea.filter(c => cardDef(c).side_code === 'corp');
}


// --- Mark and charge (rules 10.11, 10.10) -------------------------------------------------------

const MARK_PREFIX = 'mark:';
const CENTRALS = ['hq', 'rd', 'archives'] as const;

/** The server designated as the mark this turn (rules 10.11.1), or null. Kept as a turn flag, so it ends with the turn (10.11.4). */
export function currentMark(state: GameState): string | null {
  for (const key of Object.keys(state.turnFlags)) if (key.startsWith(MARK_PREFIX)) return key.slice(MARK_PREFIX.length);
  return null;
}

/**
 * "Identify your mark" (rules 10.11.2-3): with no mark, a random central server becomes the mark for the rest of the
 * turn; with one already, nothing happens. Returns the mark.
 */
export function identifyMark(state: GameState, sourceTitle: string): string {
  const existing = currentMark(state);
  if (existing) return existing;
  const mark = CENTRALS[nextInt(state.rng, CENTRALS.length)];
  state.turnFlags[MARK_PREFIX + mark] = 1;
  addLog(state, 'runner', `${sourceTitle}: the Runner's mark this turn is ${mark === 'hq' ? 'HQ' : mark === 'rd' ? 'R&D' : 'Archives'}.`);
  return mark;
}

/** The Runner's installed cards that can be charged: those with at least 1 hosted power counter (rules 10.10.1-2). */
export function chargeableCards(state: GameState): CardInstance[] {
  const { programs, hardware, resources } = state.runner.rig;
  return [...programs, ...hardware, ...resources].filter(c => counters(c, 'power') > 0);
}

/** Charges a card: 1 more power counter, only if it already has one (rules 10.10.1, 10.10.3). */
export function charge(state: GameState, card: CardInstance, sourceTitle: string): boolean {
  if (counters(card, 'power') === 0) return false;
  addCounters(card, 'power', 1);
  addLog(state, 'runner', `${sourceTitle}: Runner charged ${cardDef(card).title}.`);
  getCardScript(card.cardCode)?.onCharged?.({ state, card, side: 'runner' });
  return true;
}

/** A player revealed cards (rules 1.21.3): fires cards_revealed, which Hyoubu Institute counts. */
export function noteRevealed(state: GameState, side: SideCode, cards: CardInstance[]): void {
  if (cards.length > 0) fireTrigger(state, { type: 'cards_revealed', side, count: cards.length });
}
