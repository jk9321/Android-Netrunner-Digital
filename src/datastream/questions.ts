/**
 * A question a card asks, as our own engine asks it. Datastream sends the options; what the answer does is only known to
 * the card's script, so the question must be one our engine raises itself: after our own move, or from a card on this
 * board for something the other player just did. It counts as the same question only when every option pairs with one of
 * ours (moves.ts paired).
 */
import { activePrompt, cardDef, encounteredIce, executeAction, findCardAnywhere, getCardDefinition, getCardScript, getLegalActions, iceScript, iceSubroutines, locateCorpCard, type CardInstance, type GameState, type Prompt, type SideCode } from '../core';
import { dealDamage, giveTags } from '../core/engine/damage';
import { finishAccess, STEAL_COST_STEP } from '../core/engine/actions/run';
import { TurnFlag } from '../core/engine/cardEffects';
import { ABILITY_ORDER_STEP, fireTrigger } from '../core/engine/triggers';
import { isPsiStep } from '../core/scripts/effects';
import type { TriggerEvent } from '../core/scripts/types';
import { CannotTranslate, type Board } from './board';
import { ourCard } from './cards';
import { paired, triggerOf } from './moves';
import { declines, isReaction, WORDS, type DsLogLine, type DsPage, type DsPrompt } from './page';

/** What a question brings with it onto the board. */
type Asked = Pick<GameState, 'pendingPrompts' | 'whenSettled' | 'turnStep' | 'setAside' | 'setAsideFrom'>;

/** `board` with the page's question on it. `since`: the last log line before our last move. Throws CannotTranslate when our engine asks no such question. */
export function withQuestion(board: Board, shadow: GameState | null, page: DsPage, prompt: DsPrompt, side: SideCode, since: number): GameState {
  // The page may name the card that asks
  const title = prompt.asked_by?.title;
  const asker = title ? ourCard({ title })?.code : undefined;
  // A window names each card that may act instead
  const reacts = isReaction(prompt);
  const stealing = prompt.kind === WORDS.stealing;
  const accessing = page.view.run?.accessing;
  const met = accessing && (accessing.card_id || accessing.title) ? ourCard(accessing)?.code : undefined;
  // The agenda is named by the page's access, else in the option's words
  const agenda = (p: Prompt) => 'source' in p && (met ? p.source.cardCode === met : prompt.options.some(o => o.label.includes(getCardDefinition(p.source.cardCode).title)));
  const asks = (p: Prompt) => reacts || !asker || !(p.kind === 'effect_choice' || p.kind === 'effect_cards') || p.source.cardCode === asker;
  const fromIt = (p: Prompt) => (stealing ? 'source' in p && p.source.step === STEAL_COST_STEP && agenda(p) : asks(p));
  // Where a card is installed, asked before which one (our engine asks them the other way round, Bridge.ask)
  const before = (p: Prompt) => prompt.kind === WORDS.server && !!asker && p.kind === 'effect_cards' && !!p.source.step;
  const fits = (s: GameState) => fromIt(s.pendingPrompts[0]) && (before(s.pendingPrompts[0]) || !!paired(s, s.pendingPrompts[0], prompt, board.ids));
  // Of the answers the other player could have given, first the ones that leave the credits the page shows
  const { corp, runner } = page.view;
  const spent = (s: GameState) => Number(s.corp.credits !== corp.credits) + Number(s.runner.credits !== runner.credits);
  // A card already used in this window is no longer in it: its question was answered with a yes
  // (which of several goes first is asked by our engine alone, once the page has settled it; and the
  // bids of a Psi Game are over, and a cost paid, when the page asks what they led to)
  const further = (s: GameState, depth = THEIR_QUESTIONS): GameState[] => {
    const p = s.pendingPrompts[0];
    if (depth === 0 || !(p.kind === 'effect_choice' || p.kind === 'effect_cards')) return [s];
    const past = p.source.step === ABILITY_ORDER_STEP || p.source.step === COST_STEP || isPsiStep(p.source.step);
    if (past ? !!paired(s, p, prompt, board.ids) : !reacts || !!triggerOf(prompt.options, getCardDefinition(p.source.cardCode).title)) return [s];
    return getLegalActions(s, side)
      .slice(0, THEIR_ANSWERS)
      .flatMap(a => askedOf(executeAction(s, a), side))
      .flatMap(next => further(next, depth - 1));
  };
  // Two subroutines of one piece of ice may offer the same answers: the page's question is the last one's that fired
  const firing = asker !== undefined && asker === encounteredIce(board.state)?.cardCode && !reacts ? lastFired(page) : -1;
  const ofThatSubroutine = (s: GameState) => {
    const resolving = s.activeRun?.encounter?.resolvingIndex ?? null;
    return firing < 0 || resolving === null || resolving === firing + 1;
  };
  const own = shadow ? askedOf(shadow, side).flatMap(s => further(s)).filter(ofThatSubroutine).sort((a, b) => spent(a) - spent(b)).map(s => put(board.state, s, prompt, board.ids)) : [];
  const followed = own.find(fits);
  if (followed) return followed;
  const shown = withNamedOnTop(board.state, prompt, page.log.filter(l => l.seq > since), side);
  const raise = (from: GameState) => raisedBy(from, side, page, board.ids).flatMap(s => further(s.asked).filter(ofThatSubroutine).map(asked => put(s.board, asked, prompt, board.ids))).filter(fits);
  let raised = raise(shown);
  // The page's window also lists cards with nothing to use them on: our engine says so when a player's stops are on FULL
  if (!raised.length && reacts) raised = raise({ ...shown, stops: { ...shown.stops, [side]: 'full' } });
  const sources = new Set(raised.map(s => sourceOf(s.pendingPrompts[0])));
  if (sources.size === 1) return raised[0];
  // Two abilities of one card that ask the same (the traces of one piece of ice): the same card and the same answers
  const cards = new Set(raised.map(s => cardOf(s.pendingPrompts[0])));
  if (cards.size === 1) {
    board.notes.push(`which of its abilities asks is not known: ${sourceOf(raised[0].pendingPrompts[0])}`);
    return raised[0];
  }
  if (sources.size > 1) throw new CannotTranslate('a question more than one of our cards could be asking');
  if (reacts && !own.length) throw new CannotTranslate(`nothing to use here by our rules: ${prompt.options.filter(o => !declines(o)).map(o => o.label.split(': ')[0]).join(', ')}`);
  throw new CannotTranslate(own.length ? `our engine asks something else here (${sourceOf(own[0].pendingPrompts[0])})` : 'a question our engine does not ask here');
}

/** The last subroutine of the current encounter that resolved or is resolving, or -1. */
const lastFired = (page: DsPage): number => page.view.run?.encounter?.subs?.map(s => !!s.fired).lastIndexOf(true) ?? -1;

const sourceOf = (p: Prompt): string => (p.kind === 'effect_choice' || p.kind === 'effect_cards' ? `${p.source.cardCode} ${p.source.step}` : p.kind);

const cardOf = (p: Prompt): string => (p.kind === 'effect_choice' || p.kind === 'effect_cards' ? p.source.instanceId : p.kind);

/** The step of the questions about how an ability's additional cost is paid. */
const COST_STEP = 'cost';

/** How many questions of the other player's are answered for them on the way to ours, and how many answers of each are tried. */
const THEIR_QUESTIONS = 2;
const THEIR_ANSWERS = 24;

/**
 * The boards on which `state` asks `side` its next question: itself, or, where the other player is asked first (a
 * trace, "the Runner may"), one for each answer they could have given.
 */
function askedOf(state: GameState, side: SideCode, depth = THEIR_QUESTIONS): GameState[] {
  const asked = activePrompt(state);
  if (!asked) return [];
  if (asked.side === side) return [state];
  if (depth === 0) return [];
  return getLegalActions(state, asked.side)
    .slice(0, THEIR_ANSWERS)
    .flatMap(a => askedOf(executeAction(state, a), side, depth - 1));
}

/** The cards of `deck`, one copy each, that the question names in its words, or that the log says we just looked at. */
export function namedInDeck(deck: CardInstance[], prompt: DsPrompt | null | undefined, lines: DsLogLine[]): CardInstance[] {
  const text = (prompt?.options ?? []).map(o => `${o.label} ${o.card_title ?? ''}`).join(' ');
  const looked = lines.flatMap(l => l.looked?.cards ?? []).flatMap(card_id => ourCard({ card_id })?.code ?? []);
  const place = (c: CardInstance) => (looked.includes(c.cardCode) ? looked.indexOf(c.cardCode) : looked.length);
  return deck
    .filter((c, i) => (looked.includes(c.cardCode) || text.includes(cardDef(c).title)) && deck.findIndex(x => x.cardCode === c.cardCode) === i)
    .sort((a, b) => place(a) - place(b));
}

/** The board with the cards of our deck that the question names on top: what a look at the top card met. */
function withNamedOnTop(state: GameState, prompt: DsPrompt, lines: DsLogLine[], side: SideCode): GameState {
  const deck = side === 'corp' ? state.corp.rd : state.runner.stack;
  const first = namedInDeck(deck, prompt, lines);
  if (!first.length) return state;
  const ordered = [...first, ...deck.filter(c => !first.includes(c))];
  return side === 'corp' ? { ...state, corp: { ...state.corp, rd: ordered } } : { ...state, runner: { ...state.runner, stack: ordered } };
}

/**
 * `state` with the question `from` asks, over the cards the page names. Which hidden cards an effect met is chance, so
 * our engine's own are stand-ins: each one the page doesn't offer changes places with a hidden card that it does.
 */
function put(state: GameState, from: GameState, prompt: DsPrompt, ids: Record<string, string>): GameState {
  const known = new Set(Object.values(ids));
  const asked = from.pendingPrompts[0];
  const offers = new Set(prompt.options.flatMap(o => (o.card_oid && ids[o.card_oid]) || []));
  let text = JSON.stringify({ pendingPrompts: from.pendingPrompts, whenSettled: from.whenSettled, turnStep: from.turnStep, setAside: from.setAside, setAsideFrom: from.setAsideFrom });
  const out: GameState = structuredClone({ ...state, priority: null });
  const zones = [out.corp.hq, out.corp.rd, out.runner.grip, out.runner.stack];
  if (asked.kind === 'effect_cards') {
    const aside = (from.setAside ?? []).map(c => c.instanceId);
    const hidden = [...new Set([...asked.candidateIds.filter(id => !known.has(id)), ...aside])];
    const offered = prompt.options.filter(o => (o.card_id || o.card_title) && !(o.card_oid && ids[o.card_oid])).flatMap(o => ourCard({ card_id: o.card_id, title: o.card_title })?.code ?? []);
    const metCard = (id: string) => findCardAnywhere(from, id);
    const left = [...offered];
    const met = hidden.filter(id => left.includes(metCard(id)?.cardCode ?? '') && left.splice(left.indexOf(metCard(id)!.cardCode), 1).length > 0);
    // Candidates the page doesn't offer change places first, then the cards that were only looked at
    const spare = hidden.filter(id => !met.includes(id)).sort((a, b) => Number(asked.candidateIds.includes(b)) - Number(asked.candidateIds.includes(a)));
    const named = new Set(met);
    for (const code of left) {
      const outId = spare.shift();
      const side = cardDef({ cardCode: code } as CardInstance).side_code;
      const inCard = zones.flat().find(c => c.cardCode === code && cardDef(c).side_code === side && !known.has(c.instanceId) && !hidden.includes(c.instanceId) && !named.has(c.instanceId));
      if (!outId || !inCard) break;
      named.add(inCard.instanceId);
      const swap = (id: string) => (id === outId ? inCard.instanceId : id === inCard.instanceId ? outId : id);
      text = text.replace(/"(inst-\d+)"/g, (_, id: string) => `"${swap(id)}"`);
      // The two cards change places on the board as well
      const place = (id: string) => zones.flatMap(z => z.map((c, i) => ({ z, i, c }))).find(p => p.c.instanceId === id);
      const [p, q] = [place(outId), place(inCard.instanceId)];
      if (p && q) [p.z[p.i], q.z[q.i]] = [q.c, p.c];
    }
    const moved = JSON.parse(text) as Asked;
    const first = moved.pendingPrompts[0] as Extract<Prompt, { kind: 'effect_cards' }>;
    first.candidateIds = [...first.candidateIds.filter(id => (offers.size ? offers.has(id) : known.has(id)) || named.has(id)), ...[...named].filter(id => !first.candidateIds.includes(id))];
    text = JSON.stringify(moved);
  }
  const brought = JSON.parse(text) as Asked;
  // The set-aside cards are the board's own, out of the deck they were dealt into
  const aside = new Set((brought.setAside ?? []).map(c => c.instanceId));
  const takeOut = (zone: CardInstance[]) => zone.filter(c => !aside.has(c.instanceId));
  const held = zones.flat().filter(c => aside.has(c.instanceId));
  return {
    ...out,
    pendingPrompts: brought.pendingPrompts,
    ...(brought.whenSettled && { whenSettled: brought.whenSettled }),
    ...(brought.turnStep && { turnStep: brought.turnStep }),
    ...(aside.size > 0 && { setAside: held, setAsideFrom: brought.setAsideFrom }),
    ...(aside.size > 0 && { corp: { ...out.corp, hq: takeOut(out.corp.hq), rd: takeOut(out.corp.rd) }, runner: { ...out.runner, grip: takeOut(out.runner.grip), stack: takeOut(out.runner.stack) } }),
  };
}

/**
 * The questions cards on this board would ask `side` for what may just have happened, one board each: every event our
 * engine knows that this moment could be, tried on a copy. Only the question is taken from the copy.
 */
function raisedBy(state: GameState, side: SideCode, page: DsPage, ids: Record<string, string>): { board: GameState; asked: GameState }[] {
  const accessing = ids[page.view.run?.accessing?.oid ?? ''];
  const out: { board: GameState; asked: GameState }[] = [];
  const attempt = (happens: (s: GameState) => void) => {
    const copy = structuredClone({ ...state, priority: null });
    try {
      happens(copy);
    } catch {
      return; // not something that can happen here
    }
    const resolving = copy.activeRun?.encounter?.resolvingIndex ?? null;
    const run = state.activeRun;
    const board = run?.encounter && resolving !== null ? { ...state, activeRun: { ...run, encounter: { ...run.encounter, resolvingIndex: resolving } } } : state;
    for (const asked of askedOf(copy, side)) out.push({ board: { ...board, stops: { corp: 'ai', runner: 'ai' } }, asked });
  };
  const happened = (event: TriggerEvent, extra: string[] = []) => attempt(s => fireTrigger(s, onCopy(s, event), extra.flatMap(id => findCardAnywhere(s, id) ?? [])));
  const active = state.activePlayer;
  const run = state.activeRun;
  if (run) {
    const server = run.server;
    const ice = state.corp.servers[server]?.ice ?? [];
    happened({ type: 'run_begins', server });
    happened({ type: 'approach_server', server });
    happened({ type: 'successful_run', server });
    happened({ type: 'breach_server', server });
    // The ice in the Runner's position, and the one just outside it
    for (const at of run.icePosition === null ? [0] : [run.icePosition, run.icePosition + 1]) {
      const met = ice[at];
      if (!met) continue;
      happened({ type: 'approach_ice', ice: met, server });
      happened({ type: 'encounter_ice', ice: met });
      for (const fullyBroken of [false, true]) happened({ type: 'ice_passed', ice: met, server, fullyBroken, outermost: at === ice.length - 1 });
      const script = iceScript(met);
      if (!met.isRezzed) continue;
      attempt(s => script?.onPass?.({ state: s, card: findCardAnywhere(s, met.instanceId)!, side: 'corp' }, s.activeRun!.encounter));
      attempt(s => script?.onEncounterEnds?.({ state: s, card: findCardAnywhere(s, met.instanceId)!, side: 'corp' }));
    }
    const met = encounteredIce(state);
    if (met) {
      attempt(s => iceScript(met)?.onEncounter?.({ state: s, card: encounteredIce(s)!, side: 'corp' }));
      // Subroutines resolve in order (rules 6.5.9): the one that asks is the last that fired or the next that will
      const last = lastFired(page);
      const next = page.view.run?.encounter?.subs?.findIndex((s, i) => i > last && !s.broken_by) ?? -1;
      iceSubroutines(state, met).forEach((sub, i) => {
        if (i !== last && i !== next) return;
        attempt(s => {
          s.activeRun!.encounter!.resolvingIndex = i + 1;
          sub.resolve({ state: s, card: encounteredIce(s)!, side: 'corp' });
        });
      });
    }
    const where = accessing ? locateCorpCard(state, accessing) : undefined;
    if (accessing && where) {
      const zone = where.inArchives ? 'archives' : state.corp.hq.includes(where.card) ? 'hq' : state.corp.rd.includes(where.card) ? 'rd' : 'installed';
      attempt(s => getCardScript(where.card.cardCode)?.onAccessed?.({ state: s, card: findCardAnywhere(s, accessing)!, side: 'corp' }, zone));
      happened({ type: 'card_accessed', card: where.card, where: zone });
      if (page.view.prompt?.kind === WORDS.stealing) attempt(s => finishAccess(s, locateCorpCard(s, accessing)!.card, locateCorpCard(s, accessing)!.zone));
    }
    // An ambush of ours: the page may not say which card the Runner met
    if (side === 'corp' && !where) {
      const met = new Set<string>();
      for (const [zone, cards] of [['hq', state.corp.hq], ['rd', state.corp.rd], ['archives', state.corp.archives.faceUp], ['installed', state.corp.servers[server]?.root ?? []]] as const) {
        for (const card of cards) {
          const script = getCardScript(card.cardCode);
          if (!script?.onAccessed || met.has(zone + card.cardCode)) continue;
          met.add(zone + card.cardCode);
          attempt(s => script.onAccessed!({ state: s, card: findCardAnywhere(s, card.instanceId)!, side: 'corp' }, zone));
        }
      }
    }
    happened({ type: 'run_ends', server, successful: run.isSuccessful, accessedCount: run.accessedCount, stoleAgenda: false, breachedServer: run.breached });
  }
  const over = run ? undefined : state.runsThisTurn.at(-1);
  if (over) {
    const began = page.log.map(l => !!l.run_start).lastIndexOf(true);
    const accessedCount = Math.max(state.turnFlags[TurnFlag.cardsAccessed] ?? 0, page.log.slice(began + 1).filter(l => l.accessed).length);
    happened({ type: 'run_ends', server: over.server, successful: over.successful, accessedCount, stoleAgenda: false, breachedServer: accessedCount > 0 });
  }
  // A breaker of the Runner's that asks once it has broken
  for (const breaker of run?.encounter ? state.runner.rig.programs : []) {
    attempt(s => getCardScript(breaker.cardCode)?.breaker?.onBreakUsed?.(s, findCardAnywhere(s, breaker.instanceId)!));
  }
  // The card the active player just played
  const pile = active === 'corp' ? state.corp.archives.faceUp : state.runner.heap;
  for (const card of [...(state.corp.lockdown ? [state.corp.lockdown] : []), ...pile.slice(-1)]) {
    attempt(s => getCardScript(card.cardCode)?.onPlay?.({ state: s, card: findCardAnywhere(s, card.instanceId)!, side: active }));
    happened({ type: active === 'corp' ? 'operation_played' : 'event_played', card });
    if (active === 'corp') for (const type of ['operation_finished', 'expendable_action_finished'] as const) happened({ type, card });
  }
  for (const end of ['turn_begins', 'action_phase_ends', 'discard_phase_ends'] as const) happened({ type: end, side: active });
  const stolen = state.runner.scoreArea.at(-1);
  if (stolen && cardDef(stolen).side_code === 'corp') happened({ type: 'agenda_stolen', card: stolen, ...(run && { serverId: run.server }) }, [stolen.instanceId]);
  const scored = state.corp.scoreArea.at(-1);
  for (const serverId of scored ? Object.keys(state.corp.servers) : []) happened({ type: 'agenda_scored', card: scored!, serverId, advancementCounters: scored!.advancementCounters }, [scored!.instanceId]);
  const trashed = state.corp.archives.faceUp.at(-1);
  if (trashed) {
    happened({ type: 'corp_card_trashed', card: trashed, serverId: run?.server ?? 'hq', wasRezzed: true, byRunner: true }, [trashed.instanceId]);
    happened({ type: 'runner_trashed_corp_card', card: trashed, wasInstalled: true, wasRezzed: true, serverId: run?.server ?? 'hq' }, [trashed.instanceId]);
  }
  // A card of the Runner's that just went to the heap, from the grip or the table
  const heap = state.runner.heap.slice(-LAST_LOST);
  for (const lost of heap) {
    attempt(s => getCardScript(lost.cardCode)?.onTrashedFromHand?.({ state: s, card: findCardAnywhere(s, lost.instanceId)!, side: 'runner' }));
    for (const byCorp of [true, false]) happened({ type: 'runner_card_trashed', card: lost, byCorp });
  }
  const discarded = state.runner.heap.filter(c => (page.view.prompt?.options ?? []).some(o => o.card_oid && ids[o.card_oid] === c.instanceId));
  if (discarded.length) attempt(s => fireTrigger(s, { type: 'discarded_to_hand_size', side: 'runner', cards: discarded.map(c => findCardAnywhere(s, c.instanceId)!) }));
  for (const byCorp of [true, false]) for (const damage of ['net', 'meat', 'core'] as const) attempt(s => void dealDamage(s, damage, 1, byCorp));
  // The page shows the tags already taken: all of them now, or the last one
  for (const n of new Set([state.runner.tags, 1])) {
    attempt(s => {
      s.runner.tags = Math.max(0, s.runner.tags - n);
      giveTags(s, n);
    });
  }
  for (const card of active === 'runner' ? Object.values(state.runner.rig).flat() : Object.values(state.corp.servers).flatMap(v => v.root)) happened({ type: 'installed', card });
  return out;
}

/** How many of the last cards of the heap may have gone there at once. */
const LAST_LOST = 5;

/** The event with its cards as the ones of this copy. */
function onCopy(s: GameState, event: TriggerEvent): TriggerEvent {
  const own = (c: CardInstance) => findCardAnywhere(s, c.instanceId) ?? c;
  return { ...event, ...('card' in event && { card: own(event.card) }), ...('ice' in event && { ice: own(event.ice) }) } as TriggerEvent;
}
