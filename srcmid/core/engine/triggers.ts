import { CardInstance, SideCode } from '../types/card';
import { GameState, SettledEvent } from '../types/state';
import { cardDef } from '../cards';
import { getCardScript, scriptedCardCodes } from '../scripts';
import { TriggerEvent, TriggerHandlers, TriggerMatchers } from '../scripts/types';
import { findCardAnywhere } from './helpers';
import { pushPrompt } from './prompts';
import { abilitiesLost, hushedIce } from './lostAbilities';
import { resolveFrom, withSource } from './signals';
import { copyBoard } from './boardCopy';
import { addLog } from './log';

/**
 * Cards whose abilities are active: identities, rezzed Corp cards in
 * servers, agendas in the Corp's score area, and installed Runner cards.
 * (Agendas in the Runner's score area are inactive.)
 */
export function activeCards(state: GameState, side?: SideCode, withLost = false): CardInstance[] {
  const out: CardInstance[] = [];
  eachActiveCard(
    state,
    side,
    c => {
      out.push(c);
    },
    withLost
  );
  return out;
}

/**
 * Visits the active cards in activeCards' order (Corp first) without building a list: the strength helpers
 * (ice.ts) ask on every board the AI prices, and the lists were a few percent of its time (planner speed 2026-11-12).
 */
export function eachActiveCard(state: GameState, side: SideCode | undefined, see: (card: CardInstance) => void, withLost = false): void {
  // Cards that lost all their abilities (Hush, Klevetnik; rules 9.1.9a) are left out unless `withLost`: what they do is ignored
  const hushed = withLost ? null : hushedIce(state);
  const visit = withLost ? see : (c: CardInstance) => void (abilitiesLost(state, c, hushed) || see(c));
  if (side !== 'runner') {
    visit(state.corp.identity);
    for (const server of Object.values(state.corp.servers)) {
      // Agendas whose printed text installs them faceup are active while installed (rules 3.2.3a)
      for (const c of server.ice) if (c.isRezzed || (c.faceUp && getCardScript(c.cardCode)?.installFaceUpOnly)) visit(c);
      for (const c of server.root) if (c.isRezzed || (c.faceUp && getCardScript(c.cardCode)?.installFaceUpOnly)) visit(c);
    }
    // Runner cards added to the Corp's score area as agendas (Word on the Street) are not the Corp's to use
    for (const c of state.corp.scoreArea) if (cardDef(c).side_code === 'corp') visit(c);
    if (state.corp.lockdown) visit(state.corp.lockdown);
  }
  if (side !== 'corp') {
    const { programs, hardware, resources } = state.runner.rig;
    visit(state.runner.identity);
    for (const c of programs) visit(c);
    for (const c of hardware) visit(c);
    for (const c of resources) visit(c);
    for (const c of state.runner.scoreArea) if (getCardScript(c.cardCode)?.activeInRunnerScoreArea?.(state, c)) visit(c);
  }
}

/**
 * Lets every active card react to an event. `extra` adds cards whose ability applies although they are inactive (a
 * stolen agenda's "when stolen", a persistent card trashed during the run).
 *
 * Abilities that trigger together resolve in a reaction window that gives the active player priority first, and each
 * ability is fully resolved before another is chosen (rules 9.2.8b, 9.2.8d). So the active player's cards react first;
 * if one of them asks a question, the other player's abilities wait until every question is answered (Above the Law
 * may trash Word on the Street before it pays out). The other player's then resolve, cards reacting from the heap last.
 */
export function fireTrigger(state: GameState, event: TriggerEvent, extra: CardInstance[] = []): void {
  countFirsts(state, event);
  const seen = new Set<string>();
  // The run event whose run is in progress reacts to that run's events (S-Dobrado, Window of Opportunity)
  // A run's delayed conditional abilities react although their source left play (Alarm Clock; rules 9.6.13, 9.10.1)
  const runEvents = [...runEventCards(state), ...delayedRunSources(state, event.type)];
  const cards = [...activeCards(state), ...extra, ...runEvents].filter(c => !seen.has(c.instanceId) && seen.add(c.instanceId));
  const forced = new Set([...extra, ...runEvents].map(c => c.instanceId));
  const active = state.activePlayer;
  const mine = cards.filter(c => cardDef(c).side_code === active);
  const theirs = cards.filter(c => cardDef(c).side_code !== active);
  const firsts = firstsOf(state, cards);
  const window = windowOf(state, event.type);
  const park = (rest: CardInstance[], heap: boolean): SettledEvent => ({
    type: 'trigger_rest',
    event,
    cardIds: rest.map(c => c.instanceId),
    forced: [...forced],
    heap,
    ...(firsts ? { firsts } : {}),
    ...(window ? { window } : {}),
  });
  const asked = state.pendingPrompts.length;
  // One ability at a time: the first that asks a question is resolved fully before the next is triggered (9.2.8d)
  const restMine = runHandlers(state, event, mine, forced, firsts);
  if (!restMine && active === 'runner') runHeapHandlers(state, event);
  if (state.pendingPrompts.length > asked) {
    // The active player's abilities are still resolving: their rest, then the other player's, wait (rules 9.2.8b, 9.2.8d)
    (state.whenSettled ??= []).unshift(park(theirs, active !== 'runner'));
    if (restMine) state.whenSettled.unshift(park(restMine, active === 'runner'));
    return;
  }
  const restTheirs = runHandlers(state, event, theirs, forced, firsts);
  if (restTheirs) {
    (state.whenSettled ??= []).unshift(park(restTheirs, active !== 'runner'));
    return;
  }
  if (active !== 'runner') runHeapHandlers(state, event);
}

/** The "first time each turn" counts of these cards' codes as the event fires (rules 9.6.5b: counted at the event). */
function firstsOf(state: GameState, cards: CardInstance[]): Record<string, number> | undefined {
  let out: Record<string, number> | undefined;
  const codes = new Set(cards.map(c => c.cardCode));
  for (const [key, n] of Object.entries(state.turnFlags)) {
    if (!key.startsWith('first:')) continue;
    const code = key.slice(6).split('@')[0];
    if (codes.has(code)) (out ??= {})[key] = n;
  }
  return out;
}

/**
 * The timing structure a window that opened at this event belongs to: the encounter for "when you encounter", the run
 * for an approach. When it has ended by the time a parked ability would trigger, the window has closed (rules 9.2.8f).
 */
function windowOf(state: GameState, type: TriggerEvent['type']): string | undefined {
  const run = state.activeRun;
  if (!run) return undefined;
  const at = `${state.turnNumber}:${state.runsThisTurn.length}`;
  if (type === 'encounter_ice') return run.encounter ? `encounter:${at}:${run.encounter.iceId}:${run.icePosition}` : undefined;
  if (type === 'approach_ice' || type === 'approach_server') return `run:${at}`;
  return undefined;
}

/** The pending abilities' cards: those with a question waiting and those parked behind it (rules 9.2.8d). */
export function pendingAbilitySources(state: GameState): string[] {
  const ids: string[] = [];
  for (const p of state.pendingPrompts) if ('source' in p && !ids.includes(p.source.instanceId)) ids.push(p.source.instanceId);
  for (const { instanceId } of parkedAbilities(state)) if (!ids.includes(instanceId)) ids.push(instanceId);
  return ids;
}

/**
 * The abilities parked behind the one resolving (rules 9.2.8d): each parked card whose script handles the event, in
 * the order they will be resolved. A parked record holds every card still to be visited; a card with no handler for
 * the event has no ability waiting. Whether a listed ability will do anything is only known when it runs.
 */
export function parkedAbilities(state: GameState): { instanceId: string; event: TriggerEvent['type'] }[] {
  const out: { instanceId: string; event: TriggerEvent['type'] }[] = [];
  for (const r of state.whenSettled ?? []) {
    if (r.type !== 'trigger_rest') continue;
    for (const id of r.cardIds) {
      const card = findCardAnywhere(state, id);
      if (card && getCardScript(card.cardCode)?.triggers?.[r.event.type]) out.push({ instanceId: id, event: r.event.type });
    }
  }
  return out;
}

let firstWatchers: [string, TriggerMatchers][] | undefined;
/** The count's key: one per code, or one per code and bucket (a matcher that names its bucket: "this server"). */
const firstKey = (cardCode: string, bucket?: string) => (bucket === undefined ? `first:${cardCode}` : `first:${cardCode}@${bucket}`);

/**
 * Counts this turn's occurrences of every "first time each turn" condition (CardScript.firstEachTurn), in play or not:
 * the turn's first X is the first in the game, not the first the card saw (rules 9.3.2b, 9.6.5b, 10.11.5 example).
 */
function countFirsts(state: GameState, event: TriggerEvent): void {
  firstWatchers ??= scriptedCardCodes().flatMap(code => {
    const matchers = getCardScript(code)?.firstEachTurn;
    return matchers ? [[code, matchers] as [string, TriggerMatchers]] : [];
  });
  for (const [code, matchers] of firstWatchers) {
    const matches = matchers[event.type] as ((s: GameState, e: TriggerEvent) => boolean | string) | undefined;
    const hit = matches?.(state, event);
    if (hit === false || hit === undefined) continue;
    const key = firstKey(code, typeof hit === 'string' ? hit : undefined);
    state.turnFlags[key] = (state.turnFlags[key] ?? 0) + 1;
  }
}

/** How many times `code`'s "first time each turn" condition has happened this turn (countFirsts; read-only, for the AI). */
export function firstsThisTurn(state: GameState, code: string): number {
  return state.turnFlags[firstKey(code)] ?? 0;
}

/**
 * True while the event being handled is the turn's first occurrence of `card`'s "first time each turn" condition; with
 * `bucket`, of the occurrences its matcher put in that bucket ("the root of this server": the server's id).
 */
export function firstThisTurn(state: GameState, card: CardInstance, bucket?: string): boolean {
  // While a parked ability triggers, the count as its event fired (a resolution before it may have repeated the event)
  const key = firstKey(card.cardCode, bucket);
  const at = firstsAt ? firstsAt[key] : undefined;
  return (at ?? state.turnFlags[key]) === 1;
}

/** The event's first-each-turn counts while its handlers run (runHandlers), so later repeats don't hide a first. */
let firstsAt: Record<string, number> | undefined;

/** Resumes a fireTrigger the active player's questions paused (see above), with its cards looked up again. */
export function resumeTrigger(state: GameState, rest: Extract<SettledEvent, { type: 'trigger_rest' }>): void {
  const event = rehydrate(state, rest.event) as TriggerEvent;
  const cards = rest.cardIds.flatMap(id => {
    const card = findCardAnywhere(state, id);
    return card ? [card] : [];
  });
  // The timing structure the window belonged to has ended: the rest lose their pending status (rules 9.2.8f, 9.6.11)
  if (rest.window && windowOf(state, event.type) !== rest.window) return;
  const left = runHandlers(state, event, cards, new Set(rest.forced), rest.firsts, rest.picked);
  if (left) {
    const next = { ...rest, cardIds: left.map(c => c.instanceId) };
    delete next.picked; // the chosen card has been reached: the next asker is ordered afresh
    (state.whenSettled ??= []).unshift(next);
    return;
  }
  if (rest.heap) runHeapHandlers(state, event);
}

/**
 * Once the active player's questions are answered, the other player's paused abilities resolve before the game goes
 * on (rules 9.2.8d: every pending ability resolves before the window closes), not after the run or step they belong to.
 */
export function resumeTriggers(state: GameState): void {
  while (!state.pendingPrompts.length && !state.winner && state.whenSettled?.[0]?.type === 'trigger_rest') {
    resumeTrigger(state, state.whenSettled.shift() as Extract<SettledEvent, { type: 'trigger_rest' }>);
  }
}

/** The event's cards as they are now: a paused event was saved with copies (every action works on a copy of the state). */
function rehydrate(state: GameState, value: unknown): unknown {
  if (Array.isArray(value)) return value.map(v => rehydrate(state, v));
  if (value && typeof value === 'object') {
    const id = (value as { instanceId?: unknown }).instanceId;
    if (typeof id === 'string' && 'cardCode' in value) return findCardAnywhere(state, id) ?? value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rehydrate(state, v)]));
  }
  return value;
}

/**
 * Triggers the cards' abilities in order, one at a time. Once one asks a question it must be fully resolved before
 * another is triggered (rules 9.2.8d): the cards not reached yet are returned, for the caller to park.
 *
 * The player chooses the order (9.2.8d): when the first ability to ask has asked and another card's would ask too, the
 * order question goes in front of its question (askOrder). A card marked ordersWithAskers, whose ability resolves
 * without asking ahead of one that would ask, is ordered too, before either triggers (unaskedFirst: Chisel and Devil
 * Charm on one encounter). Other non-asking abilities are not ordered (the 9.6.10 Aesop's Pawnshop + Drug Dealer case,
 * a known gap). `picked`: the card the player chose, resolved before the rest are ordered again.
 */
function runHandlers(
  state: GameState,
  event: TriggerEvent,
  cards: CardInstance[],
  forced: Set<string>,
  firsts?: Record<string, number>,
  picked?: string
): CardInstance[] | undefined {
  const before = state.pendingPrompts.length;
  const outer = firstsAt;
  firstsAt = firsts;
  // The chosen card is not ordered again; once it is reached, the rest are
  let ordering = picked === undefined && !abilityOrderHook.off;
  try {
    for (const [i, card] of cards.entries()) {
      if (state.winner) return undefined;
      const handler = handlerOf(card, event);
      if (!handler) continue;
      const chosen = card.instanceId === picked;
      // Skip cards that left play while earlier abilities resolved, unless explicitly included (rules 9.6.10).
      if (!forced.has(card.instanceId) && !isStillActive(state, card)) {
        if (chosen) ordering = !abilityOrderHook.off;
        continue;
      }
      // A card whose ability would only change the game (no question) goes first in the engine's order; when a later
      // card's would ask, the player picks the order before either is triggered (9.2.8d: Devil Charm before Chisel)
      if (ordering && unaskedFirst(state, event, card, cards.slice(i + 1), forced)) return cards.slice(i);
      const mark = ordering ? fingerprint(state) : undefined;
      const snap = mark !== undefined && abilityOrderHook.audit ? copyBoard(state) : undefined;
      const logAt = state.log.length;
      const held = { ...card.tokens };
      resolveFrom(state, card, () => handler({ state, card, side: cardDef(card).side_code }, event));
      if (state.log.length === logAt) withSource(card, () => logCountersGained(state, card, held));
      if (chosen) ordering = !abilityOrderHook.off;
      if (state.pendingPrompts.length === before) continue;
      // It asked: the rest wait. If another card's ability would ask too, the player picks which resolves first
      const rest = cards.slice(i + 1);
      if (mark !== undefined && mark === fingerprint(state, before)) {
        const others = whoAsks(state, event, rest, forced, card);
        if (others.length && snap) abilityOrderHook.audit?.(snap, state, cardDef(card).title);
        if (others.length) askOrder(state, card, others, before, logAt);
      }
      return rest;
    }
    return undefined;
  } finally {
    firstsAt = outer;
  }
}

/** Logs the counters a triggered ability placed on its own card (`held`: those it had before) when the script wrote no line itself. */
function logCountersGained(state: GameState, card: CardInstance, held: CardInstance['tokens']): void {
  for (const [kind, now] of Object.entries(card.tokens)) {
    const gained = (now ?? 0) - (held[kind as keyof typeof held] ?? 0);
    if (gained <= 0) continue;
    const what = kind === 'credit' ? `${gained} [credit]` : `${gained} ${kind} counter${gained === 1 ? '' : 's'}`;
    addLog(state, cardDef(card).side_code, `${what} placed on ${cardDef(card).title} (now ${now}).`);
  }
}

/**
 * Whether `card`'s ability (a card marked ordersWithAskers), triggered now, would change the game without asking while a
 * later card's would ask; if so the order question is asked with neither triggered (askOrder, `unrun`). Tried on a copy
 * only for a marked card with a later card of another code handling the event.
 */
function unaskedFirst(state: GameState, event: TriggerEvent, card: CardInstance, rest: CardInstance[], forced: Set<string>): boolean {
  if (!getCardScript(card.cardCode)?.ordersWithAskers || !rest.some(c => c.cardCode !== card.cardCode && handlerOf(c, event))) return false;
  const copy = copyBoard(state);
  const mine = findCardAnywhere(copy, card.instanceId);
  if (!mine) return false;
  const n = copy.pendingPrompts.length;
  try {
    handlerOf(card, event)!({ state: copy, card: mine, side: cardDef(card).side_code }, rehydrate(copy, structuredClone(event)) as TriggerEvent);
  } catch {
    return false; // it throws when run: as today, it throws when it runs for real
  }
  if (copy.pendingPrompts.length > n || fingerprint(copy) === fingerprint(state)) return false;
  const others = whoAsks(state, event, rest, forced, card);
  if (!others.length) return false;
  askOrder(state, card, others, state.pendingPrompts.length, state.log.length, true);
  return true;
}

type Handler = (ctx: { state: GameState; card: CardInstance; side: SideCode }, e: TriggerEvent) => void;
const handlerOf = (card: CardInstance, event: TriggerEvent) =>
  (getCardScript(card.cardCode)?.triggers as TriggerHandlers | undefined)?.[event.type] as Handler | undefined;

/** Step of the order question (askOrder); prompt.ts resolves it (no card script owns it). */
export const ABILITY_ORDER_STEP = 'ability-order';

/**
 * The identical-games test's switch (tests/abilityOrderGames.test.ts): `off`, the order question is never asked, as before
 * X-05 part b. `audit` (the engine fuzzer's checked mode, X-09): given the game before the first ability ran and after it
 * asked, each time an order question is offered, to check the ability changed nothing but prompts and the log. An object
 * so tests and the fuzzer can set it; play never writes it.
 */
export const abilityOrderHook: { off: boolean; audit?: (before: GameState, after: GameState, card: string) => void } = { off: false };

/**
 * What a trigger's run can change before it asks, counted (`asked`: the prompts before it, so its own questions are
 * left out). An ability that changed none of it before asking has done nothing but ask (and log), so it can be put back
 * to resolve later; one that did (paid, moved a card, drew, put a counter, or looked: Poétrï's look at R&D teaches the
 * Corp the top cards, X-09) is resolved first, as the engine orders it (a known gap, tracker X-08).
 */
function fingerprint(state: GameState, asked = state.pendingPrompts.length): string {
  const { corp: c, runner: r } = state;
  return [
    asked, state.whenSettled?.length ?? 0, Object.keys(state.turnFlags).length, state.rng.state,
    c.credits, c.clicks, c.badPublicity, c.hq.length, c.rd.length, c.archives.faceUp.length, c.archives.faceDown.length, c.scoreArea.length,
    r.credits, r.clicks, r.tags, r.grip.length, r.stack.length, r.heap.length, r.scoreArea.length, state.removedFromGame.length, state.setAside?.length ?? 0,
    // X-09 (engine review E1): what a look learns (Poétrï's top 3 of R&D) and what an ability does to the board
    JSON.stringify([state.turnFlags, c.rdKnownToCorp, c.rdNotes, c.rdKnownToRunner]), boardMarks(state),
  ].join(',');
}

/** Each installed card's rez state, advancement and counters (the board an ability can change without moving a card). */
function boardMarks(state: GameState): string {
  const { programs, hardware, resources } = state.runner.rig;
  const cards = [...Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root]), ...programs, ...hardware, ...resources, state.corp.identity, state.runner.identity];
  let out = '';
  for (const k of cards) {
    out += `${k.instanceId}:${k.isRezzed ? 1 : 0}:${k.advancementCounters}`;
    for (const t in k.tokens) out += `:${t}=${k.tokens[t]}`;
    out += ';';
  }
  return out;
}

/**
 * The cards after the one that asked whose ability would ask too if triggered now, in order: each handler is run on a
 * copy of the game. Whether one asks is only known by running it (trigger conditions live in the handlers); it is done
 * only once an ability has asked. An ability that asks even with nothing to find (askEvenIfNone, stops on ALL) counts as
 * asking, so with the stops on ALL a hidden zone never decides it; on AUTO it is the accepted tell of the question
 * itself (twinCards). Copies of one card are not ordered: their abilities are the same (Manegarm Skunkworks).
 */
function whoAsks(state: GameState, event: TriggerEvent, cards: CardInstance[], forced: Set<string>, first: CardInstance): CardInstance[] {
  const out: CardInstance[] = [];
  for (const card of cards) {
    if (card.cardCode === first.cardCode || out.some(c => c.cardCode === card.cardCode) || !handlerOf(card, event)) continue;
    if (!forced.has(card.instanceId) && !isStillActive(state, card)) continue;
    const copy = copyBoard(state);
    const mine = findCardAnywhere(copy, card.instanceId);
    if (!mine) continue; // nothing of the real game may reach the copy's handler
    const n = copy.pendingPrompts.length;
    try {
      handlerOf(card, event)!({ state: copy, card: mine, side: cardDef(card).side_code }, rehydrate(copy, structuredClone(event)) as TriggerEvent);
    } catch {
      continue; // it throws when run: it is not ordered here, and throws as today when it runs
    }
    if (copy.pendingPrompts.length > n) out.push(card);
  }
  return out;
}

/**
 * Asks the cards' controller which of these abilities resolves first (rules 9.2.8d), in front of the first one's
 * questions (`asked`: the prompts before them). Option 0, the one that asked, is the engine's order.
 */
function askOrder(state: GameState, first: CardInstance, others: CardInstance[], asked: number, logAt: number, unrun = false): void {
  const askers = [first, ...others];
  const withdraw = state.pendingPrompts.slice(asked).map(p => p.id);
  const logged = state.log.length - logAt;
  pushPrompt(state, {
    kind: 'effect_choice',
    side: cardDef(first).side_code,
    message: 'These abilities triggered together: choose the one to resolve first.',
    options: askers.map(c => ({ id: c.instanceId, label: cardDef(c).title })),
    source: { cardCode: first.cardCode, instanceId: first.instanceId, step: ABILITY_ORDER_STEP, data: { ids: askers.map(c => c.instanceId), withdraw, logAt, logged, ...(unrun ? { unrun } : {}) } },
  });
  state.pendingPrompts.splice(asked, 0, state.pendingPrompts.pop()!);
}

/**
 * The answer to the order question. The first card (option 0): its questions stand, nothing moves. Another card: the
 * first card's questions and log lines are withdrawn (it had done nothing else, fingerprint) and it goes back into the parked record
 * behind the chosen card, which is marked as picked and resolves next. `unrun` (asked before any of them triggered,
 * unaskedFirst): whichever is chosen, it is marked as picked and goes first.
 */
export function answerAbilityOrder(state: GameState, ids: string[], withdraw: string[], log: { at: number; n: number }, chosen: string, unrun = false): void {
  const first = ids[0];
  if (!ids.includes(chosen) || (chosen === first && !unrun)) return;
  const rec = (state.whenSettled ?? []).find(
    (r): r is Extract<SettledEvent, { type: 'trigger_rest' }> => r.type === 'trigger_rest' && ids.slice(unrun ? 0 : 1).every(id => r.cardIds.includes(id))
  );
  if (!rec) return;
  // Asked before any of them triggered (unaskedFirst): the chosen card goes first, the rest keep their order
  if (unrun) {
    rec.cardIds = [chosen, ...rec.cardIds.filter(id => id !== chosen)];
    rec.picked = chosen;
    return;
  }
  state.pendingPrompts = state.pendingPrompts.filter(p => !withdraw.includes(p.id));
  // Its lines come again when it resolves; taken out only when nothing was logged after them (log ids are positions)
  if (state.log.length === log.at + log.n) state.log.splice(log.at, log.n);
  rec.cardIds = [chosen, first, ...rec.cardIds.filter(id => id !== chosen)];
  rec.picked = chosen;
}

/** Cards that react from the heap (Jeitinho). */
function runHeapHandlers(state: GameState, event: TriggerEvent): void {
  for (const card of [...state.runner.heap]) {
    if (state.winner) return;
    const handler = (getCardScript(card.cardCode)?.heapTriggers as TriggerHandlers | undefined)?.[event.type] as
      | ((ctx: { state: GameState; card: CardInstance; side: SideCode }, e: TriggerEvent) => void)
      | undefined;
    if (handler && state.runner.heap.includes(card)) withSource(card, () => handler({ state, card, side: 'runner' }, event));
  }
}

function isStillActive(state: GameState, card: CardInstance): boolean {
  return activeCards(state).some(c => c.instanceId === card.instanceId);
}

/** The run events whose run is in progress: their abilities apply during it (S-Dobrado, Eye for an Eye, Spree). */
export function runEventCards(state: GameState): CardInstance[] {
  const run = state.activeRun;
  if (!run || run.accessOnly || run.runEffects.length === 0) return [];
  return run.runEffects.flatMap(r => {
    const card = findCardAnywhere(state, r.instanceId);
    return card && cardDef(card).type_code === 'event' ? [card] : [];
  });
}

/** The run's effect sources whose delayed conditional ability reacts to this event, wherever the card is now. */
function delayedRunSources(state: GameState, type: TriggerEvent['type']): CardInstance[] {
  const run = state.activeRun;
  if (!run || run.accessOnly) return [];
  return run.runEffects.flatMap(r => {
    if (!getCardScript(r.cardCode)?.delayedRunTriggers?.includes(type as never)) return [];
    const card = findCardAnywhere(state, r.instanceId);
    return card ? [card] : [];
  });
}
