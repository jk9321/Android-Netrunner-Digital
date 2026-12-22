/**
 * The per-card answers of the prompt answers (prompts.ts todayAnswer dispatches to them): the mulligan, a trace's
 * credits, a Psi Game bid, Méliès U's secret side, the sabotage pick, PT Untaian's counter, the Corp's turn-start draw
 * option, the Archives shuffle, and the picks of Balanced Coverage, The Holo Man, Peer Review and IP Enforcement.
 */
import { CardInstance, GameState, Prompt, SideCode, activePrompt, advancementRequirement, cardDef, findCardAnywhere } from '../core';
import { certainHandCards } from '../core/engine/helpers';
import { evaluate } from './evaluate';
import { CARDS } from './cards';
import { PACE, placedCounterWorth } from './effectValues';
import { RunnerMemory } from './runs';
import { corpPorts } from './corpPorts';
import { availableCredits } from '../core/engine/cardEffects';
import { TRACE_FLIP_STEP, isTraceStep, linkValue } from '../core/scripts/effects';
import { runnerFrame } from './pricing';
import { heldWorth } from './handValues';
import { cardRate, corpDecksOut } from './valueModel';
import { hand, keep, scoreOutcome, simulate } from './promptOutcome';
import { answerPrompt } from './prompts';
/** Card codes the answers below and the tie rules (prompts.ts) name. */
export const PEER_REVIEW = '35055';
export const SYNAPSE = '35058';
export const COHORT = '34108';

/** Agendas first (most points first), then keep: Peer Review's hidden card and the Archives shuffles. */
const agendaFirst = (state: GameState, c: CardInstance) => (cardDef(c).type_code === 'agenda' ? 100 + (cardDef(c).agenda_points ?? 0) : keep(state, c));

export function mulligan(state: GameState, prompt: Prompt): boolean {
  const cards = hand(state, prompt.side);
  // Jeff's rule: a Corp hand needs ice it can rez early (on 5 credits, with a credit to spare), not just any ice
  if (prompt.side === 'corp') return !cards.some(c => cardDef(c).type_code === 'ice' && (cardDef(c).cost ?? 0) <= 4);
  const useful = cards.some(c => /icebreaker/i.test(cardDef(c).keywords ?? '') || !!CARDS[c.cardCode]?.mulliganKeep);
  return !useful;
}

/**
 * A trace's answer (10.8.6): the Runner's Flip Switch interrupt (its base strength to 0, 10.8.6b), the Corp's credits
 * (10.8.6c, spent openly first), the Runner's (10.8.6d). Few answers make sense, each played to the trace's end with the
 * other side's later answers its own (traceEnd): the Runner spends 0 or the least that beats the trace (10.8.6e: it fails
 * at a link strength equal to the trace strength); the Corp 0 or the least the Runner cannot beat with all it holds. Each
 * side keeps the answer whose end it prices best, the first on a tie: the Runner by scoreOutcome (its run term reads the
 * trace's run flag), the Corp by the let-in owner during a run (corpPorts.letIn: a trace that stops steals and trashes),
 * else its board.
 */
export function traceAnswer(state: GameState, side: SideCode, prompt: Extract<Prompt, { kind: 'effect_choice' }>, memory: RunnerMemory | undefined): string {
  const ids = prompt.options.map(o => o.id);
  const data = prompt.source.data ?? {};
  const link = linkValue(state);
  const tried = prompt.source.step.startsWith(TRACE_FLIP_STEP)
    ? ['no', ...ids.filter(id => id !== 'no')]
    : side === 'corp'
      ? ['0', String(Math.max(0, link + availableCredits(state, 'runner') + 1 - Number(data.traceBase ?? 0)))]
      : ['0', String(Math.max(0, Number(data.traceCorp ?? 0) - link))];
  const candidates = [...new Set(tried)].filter(id => ids.includes(id));
  if (candidates.length <= 1) return candidates[0] ?? ids[0];
  let best = candidates[0];
  let bestValue = -Infinity;
  for (const id of candidates) {
    const end = traceEnd(simulate(state, { type: 'RESOLVE_PROMPT', player: side, promptId: prompt.id, choice: { kind: 'effect_choice', optionId: id } }), memory);
    if (!end) continue;
    const value = side === 'runner' ? scoreOutcome(state, end, 'runner', memory) : ((end.activeRun ? corpPorts.letIn(end) : undefined) ?? evaluate(end, 'corp'));
    if (value > bestValue) {
      bestValue = value;
      best = id;
    }
  }
  return best;
}

/** The board once the trace under way has resolved: its later trace prompts answered by each side's own rule (at most 3). */
function traceEnd(after: GameState | null, memory: RunnerMemory | undefined): GameState | null {
  for (let i = 0; after && i < 3; i++) {
    const next = activePrompt(after);
    if (!next || next.kind !== 'effect_choice' || !isTraceStep(next.source.step)) break;
    after = simulate(after, answerPrompt(after, next.side, next.side === 'runner' ? memory : undefined));
  }
  return after;
}

/**
 * Psi Game bid (rules 10.14): neither side may see the
 * other's bid, so the AI mixes. The Corp wants the bids to differ and the
 * Runner wants them to match; with both paying their bid, cheap bids come up
 * more often (0: 45%, 1: 35%, 2: 20%), spread by the game, turn and side so
 * a human can't read it, and never more than the side can pay.
 */
export function psiBid(state: GameState, side: SideCode, options: string[]): string {
  const weights: [string, number][] = (
    [['0', 0.45], ['1', 0.35], ['2', 0.2]] as [string, number][]
  ).filter(([id]) => options.includes(id));
  if (weights.length === 0) return options[0];
  const total = weights.reduce((n, [, w]) => n + w, 0);
  let h = 2166136261;
  for (const ch of `${state.id}:${state.turnNumber}:${side}:${state.log.length}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let roll = (((h >>> 0) % 10000) / 10000) * total;
  for (const [id, w] of weights) {
    if (roll < w) return id;
    roll -= w;
  }
  return weights[0][0];
}

/**
 * Méliès U's secret side, picked in proportion to the share of runs each
 * central gets in self-play (PACE), from a hash of the game and turn: a
 * fixed pick would let a human read it.
 */
export function meliesSide(state: GameState): 'hq' | 'rd' | 'archives' {
  const shares: ['hq' | 'rd' | 'archives', number][] = [['hq', PACE.hqShare], ['rd', PACE.rdShare], ['archives', PACE.archivesShare]];
  const total = shares.reduce((n, [, w]) => n + w, 0);
  let h = 2166136261;
  for (const ch of `${state.id}:${state.turnNumber}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let roll = ((h >>> 0) % 10000) / 10000 * total;
  for (const [id, w] of shares) {
    if (roll < w) return id;
    roll -= w;
  }
  return 'hq';
}

/**
 * The Corp's sabotage answer: never takes R&D below the Corp's floor, counted after its next draw, while HQ can cover
 * (valueModel.ts corpDecksOut: a mandatory draw from an empty R&D loses the game, rule 1.7.2c); beyond that, cheapest
 * first: an HQ card
 * (heldWorth) goes before an unknown R&D card (the deck's card rate) only when it is worth less, and an agenda only when the
 * floor needs it (Jeff's Archives rule).
 */
export function sabotagePick(state: GameState, candidateIds: string[], x: number, min: number, max: number): string[] {
  // The fewest HQ cards that keep R&D above the Corp's floor (corpDecksOut) after its next draw too, where HQ can cover:
  // R&D 1 after a sabotage leaves the Corp one turn before it loses at the draw after (rule 1.7.2c)
  const rd = state.corp.rd.length;
  let must = Math.max(min, 0);
  while (must < max && corpDecksOut(state, rd - (x - must) - 1)) must++;
  const deckCard = cardRate(state, 'corp', 'now');
  // Jeff's Archives rule: an agenda never goes to Archives while another card can: agendas only to meet the floor's
  // count, after every non-agenda
  const hq = candidateIds
    .map(id => state.corp.hq.find(c => c.instanceId === id))
    .filter((c): c is CardInstance => !!c)
    .map(c => ({ id: c.instanceId, agenda: cardDef(c).type_code === 'agenda', worth: heldWorth(state, c, 'corp') }))
    .sort((a, b) => Number(a.agenda) - Number(b.agenda) || a.worth - b.worth);
  const picked = hq.slice(0, must);
  for (const c of hq.slice(must)) if (picked.length < max && !c.agenda && c.worth < deckCard) picked.push(c);
  return picked.map(c => c.id);
}

/**
 * PT Untaian: 1 credit for an advancement counter on an unrezzed card. An
 * agenda behind ice gets closer to scoring, a trap hits harder (Urtica
 * Cipher) or reads as an agenda; nothing worth it, or no spare credit: skip.
 */
export function untaianPick(state: GameState, candidateIds: string[]): string[] {
  if (state.corp.credits < 2) return [];
  let best: { id: string; value: number } | null = null;
  for (const server of Object.values(state.corp.servers)) {
    for (const card of [...server.root, ...server.ice]) {
      if (!candidateIds.includes(card.instanceId)) continue;
      const def = cardDef(card);
      // What the counter adds on this card (placedCounterWorth; ice: its owner's step). In the Runner's frames (pricing.ts
      // runnerFrame) ice by card code, as the frozen Runner reads it
      const value =
        def.type_code !== 'ice' || !runnerFrame() ? placedCounterWorth(state, card) : card.cardCode === '30063' || card.cardCode === '35076' ? 0.5 : 0.3;
      if (!best || value > best.value) best = { id: card.instanceId, value };
    }
  }
  return best && best.value >= 1 ? [best.id] : [];
}

/** The Corp's optional turn-start draws the chain answers: the option that draws (Cohort Guidance Program's 'trash'). */
export function turnStartDraw(prompt: Extract<Prompt, { kind: 'effect_choice' }>): { option: string } | undefined {
  if (prompt.source.cardCode === COHORT && prompt.source.step === 'mode') return { option: 'trash' };
  return undefined;
}

/** A Corp shuffle of Archives cards only into R&D: the card says so (EffectSource.shuffle) and every candidate is in Archives (not Descent or Sleipnir with an HQ candidate). */
export function shufflesArchivesIntoRD(state: GameState, prompt: Extract<Prompt, { kind: 'effect_cards' }>): boolean {
  const archived = new Set([...state.corp.archives.faceUp, ...state.corp.archives.faceDown].map(c => c.instanceId));
  return prompt.side === 'corp' && prompt.source.shuffle?.to === 'rd' && prompt.source.shuffle.from.endsWith('archives') && prompt.candidateIds.length > 0 && prompt.candidateIds.every(id => archived.has(id));
}

/** Balanced Coverage's named type: the commonest non-agenda type left in R&D (the Corp knows its deck, not the order), else 'no'. */
export function balancedCoverageType(state: GameState, prompt: Extract<Prompt, { kind: 'effect_choice' }>): string {
  const counts = new Map<string, number>();
  for (const c of state.corp.rd) {
    const t = cardDef(c).type_code;
    if (t !== 'agenda') counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best && prompt.options.some(o => o.id === best) ? best : 'no';
}

/**
 * The Holo Man's move: the server with the agenda its 3 counters bring closest to scored (one they finish counts its
 * points); 'no' (stay) when no server beats where it is.
 */
export function holoManMove(state: GameState, prompt: Extract<Prompt, { kind: 'effect_choice' }>): string {
  const holo = findCardAnywhere(state, prompt.source.instanceId);
  const here = holo ? Object.values(state.corp.servers).find(v => v.root.some(c => c.instanceId === holo.instanceId))?.id : undefined;
  const pull = (serverId: string) =>
    Math.max(
      0,
      ...(state.corp.servers[serverId]?.root ?? [])
        .filter(c => cardDef(c).type_code === 'agenda')
        .map(c => {
          const cost = advancementRequirement(state, c);
          const points = cardDef(c).agenda_points ?? 1;
          return c.advancementCounters + 3 >= cost ? points : (0.5 * points * (c.advancementCounters + 3)) / cost;
        })
    );
  let best = { id: 'no', pull: here ? pull(here) : 0 };
  for (const o of prompt.options) if (o.id !== 'no' && pull(o.id) > best.pull) best = { id: o.id, pull: pull(o.id) };
  return best.id;
}

/** Peer Review's hidden card: the best agenda the Runner does not surely know of, else the card the Corp most wants to keep (agendaFirst). */
export function peerReviewHide(state: GameState, prompt: Extract<Prompt, { kind: 'effect_cards' }>): string {
  const known = new Set(certainHandCards(state, 'corp').map(c => c.instanceId));
  const cards = prompt.candidateIds.map(id => state.corp.hq.find(c => c.instanceId === id)!).filter(Boolean);
  const unknown = cards.filter(c => !known.has(c.instanceId));
  const pool = unknown.length > 0 ? unknown : cards;
  return [...pool].sort((a, b) => agendaFirst(state, b) - agendaFirst(state, a))[0]?.instanceId ?? prompt.candidateIds[0];
}

/** IP Enforcement's agenda to take back: the most points, then the quickest to score again. */
export function ipEnforcementAgenda(state: GameState, prompt: Extract<Prompt, { kind: 'effect_choice' }>): string {
  const worth = (id: string) => {
    const def = cardDef(state.runner.scoreArea.find(a => a.instanceId === id)!);
    return (def.agenda_points ?? 0) * 10 - (def.advancement_cost ?? 0);
  };
  return [...prompt.options].sort((a, b) => worth(b.id) - worth(a.id))[0].id;
}

/** The Corp's own Archives cards shuffled into R&D: up to the most it may, agendas first (most points), then by keep. */
export function archivesShufflePick(state: GameState, prompt: Extract<Prompt, { kind: 'effect_cards' }>): string[] {
  const cards = prompt.candidateIds.map(id => findCardAnywhere(state, id)!).sort((a, b) => agendaFirst(state, b) - agendaFirst(state, a));
  return cards.slice(0, prompt.max).map(c => c.instanceId);
}
