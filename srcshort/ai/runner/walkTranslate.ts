/**
 * One translator: a step of the walk's line to the next legal engine action. Read in play by the Runner's decision inside
 * a run and its prompt step (runner/inRun.ts), and by the engine judge (tests/helpers/walkJudge.ts; tests/codeHealth.test.ts).
 *
 * Written once from tryBreaking (runner/run.ts:108-125), re-pointed from bestBreakPlan to the walk's plan: the line names
 * the plan by its identity (its list key and index on the question's board, WalkBoard.plans), whose breaker (a rig index)
 * and Pressure Spike mark pick the plan of breakPlans on the board as it stands, the plan the translator reads for
 * `boostsNeeded`, `boostByAbility` and `breakByAbility` (breakPlans' BreakPlan, not a copy). The walk is asked again
 * at every decision, so a step of several actions (boosts, then breaks) gives only its next one: breakPlans already
 * counts the boosts bought this encounter (3.9.5b).
 *
 * A prompt (a toll's answer, an "unless" answer, a trace's spend, a bypass offer, Botulus's pick, Knickknack's card) is answered by what
 * each legal answer does to the board (`simulate`, the engine's own resolution): the answer whose board fits the step,
 * or, with no step for it on the line, the answer that pays, loses and skips nothing (the walk let the effect happen).
 * Nothing here reads a card the Runner cannot see: the encountered ice is rezzed (and an ice it resolves a subroutine on,
 * the open prompt's card), the rest are the Runner's own cards.
 */
import { CardInstance, GameAction, GameState, activePrompt, cardDef, getCardScript, paymentQuote } from '../../core';
import { availableCredits, counters, EncounterFlag, encounterFlag, installedIce } from '../../core/engine/cardEffects';
import { breakUseCost, encounteredIce, iceSubroutines } from '../../core/engine/ice';
import { activeIceScript } from '../../core/engine/lostAbilities';
import { CARDS } from '../cards';
import type { TollFacts } from '../cards/types';
import { simulate } from '../promptOutcome';
import { TRACE_FLIP_STEP, isTraceStep, linkValue } from '../../core/scripts/effects';
import { breakPlans, lowerView } from '../breakPlans';
import { iceFacts, onlyEndsTheRun, subroutineFacts } from '../subroutineCosts';
import { breakCardSplit, type LineStep, type WalkPlan } from '../walk/traversal';

/** What the translator reads of one ask: the line from where the run stands, the rig by the walk's index, the plans. */
export interface LineAt {
  line: LineStep[];
  /** The rig's instance ids by the walk's rig index (walkStart's order: programs, hardware, resources). */
  rig: string[];
  /** The question's break plans (WalkBoard.plans), by the key a break step names. */
  plans: Record<string, WalkPlan[]>;
}

/**
 * The action, and the step of the line it acts on (null: none on the line, the engine's default); for a break step, the
 * subroutines this action breaks by Botulus's counters, the ice's clicks or its credits (a caller that plays one line
 * without asking again counts them off the step).
 */
export interface Translated {
  action: GameAction;
  step: LineStep | null;
  uses?: { botulus?: number; clicks?: number; self?: number; lowers?: number };
  /**
   * The step is not played by this action, so it stays on the line: a bypass offer declined at an ice where
   * the line bypasses with another card or breaks (6.5.8a: each card's bypass is its own "may").
   */
  keep?: boolean;
}

const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const hostedCredits = (s: GameState) => rigOf(s).reduce((n, c) => n + counters(c, 'credit'), 0);

/** What an answer does to the board, as the steps read it. */
interface Did {
  ended: boolean;
  /** The run ended unsuccessfully (6.9.6c: its record not successful): ended by the answer, not played through a breach. */
  failed: boolean;
  flatline: boolean;
  jacked: boolean;
  paid: boolean;
  clicks: boolean;
  tags: boolean;
  grip: boolean;
  gone: string[];
  /** Rig cards that stay with fewer virus or power counters (a counter-cost bypass mode: Malandragem's first). */
  fell: string[];
  broke: number[];
  passed: boolean;
}

function did(before: GameState, after: GameState, a: GameAction): Did {
  const run = before.activeRun;
  const now = after.activeRun;
  const ids = new Set(rigOf(after).map(c => c.instanceId));
  const kept = new Map(rigOf(after).map(c => [c.instanceId, counters(c, 'virus') + counters(c, 'power')]));
  const log = after.log.slice(before.log.length).map(l => l.message);
  const enc = run?.encounter;
  const broke = enc && now?.encounter?.iceId === enc.iceId ? now.encounter.broken.flatMap((b, i) => (b && !enc.broken[i] ? [i] : [])) : [];
  return {
    ended: !now,
    failed: !now && !after.runsThisTurn[after.runsThisTurn.length - 1]?.successful,
    jacked: log.some(m => /jacked out/i.test(m)),
    // The answer pays credits (identity, not a net fall): from the pool, a card's credits, or (the run going on)
    // credits only this run or an event can spend. As the run ends those go (10.6.3b), so the boards cannot show a payment
    // from them: there the engine's record of the answer's first payment says (1.10.3c's order: the run's credits first)
    paid:
      after.runner.credits < before.runner.credits ||
      hostedCredits(after) < hostedCredits(before) ||
      (!!now && availableCredits(after, 'runner') < availableCredits(before, 'runner')) ||
      (!now && availableCredits(before, 'runner') > before.runner.credits && (paymentQuote(before, a)?.amount ?? 0) > 0),
    flatline: !!after.winner && !before.winner,
    clicks: after.runner.clicks < before.runner.clicks,
    tags: after.runner.tags > before.runner.tags,
    grip: after.runner.grip.length < before.runner.grip.length,
    gone: rigOf(before).flatMap(c => (ids.has(c.instanceId) ? [] : [c.instanceId])),
    fell: rigOf(before).flatMap(c => ((kept.get(c.instanceId) ?? Infinity) < counters(c, 'virus') + counters(c, 'power') ? [c.instanceId] : [])),
    broke,
    // The encounter with this ice is over and the run goes on (a bypass, 6.9.3d's "passed")
    passed: (!!enc && !!now && (!now.encounter || now.encounter.iceId !== enc.iceId)) || log.some(m => /\bbypass/i.test(m)),
  };
}

/** The answers to the open prompt with what each does, in the engine's order. */
function answers(state: GameState, legal: GameAction[]): { a: GameAction; d: Did }[] {
  return legal.flatMap(a => {
    if (a.type !== 'RESOLVE_PROMPT') return [];
    const after = simulate(state, a);
    return after ? [{ a, d: did(state, after, a) }] : [];
  });
}

/**
 * The subroutine resolving, keyed as the walk keys it (its ice and index on that ice): the encountered ice's at the engine's
 * index (moved on before it resolves one, continueSubroutines), or, when the open prompt is another installed ice's, the
 * subroutine the encountered ice resolves on that ice (Mycoweb resolving a rezzed sentry's: the walk keys a lent
 * subroutine by its own ice, traversal.ts borrow) at the index the line's borrow step chose; `sub` null where the line no
 * longer holds that step (the Corp's answer took it off: the first step on that ice is the lent one, the line's order
 * being the walk's). Null between subroutines.
 */
function resolvingSub(state: GameState, line: LineStep[]): { ice: CardInstance; sub: number | null } | null {
  const enc = state.activeRun?.encounter;
  const ice = encounteredIce(state);
  if (!enc || !ice || enc.resolvingIndex === null) return null;
  const prompt = activePrompt(state);
  const src = prompt && 'source' in prompt ? prompt.source.instanceId : undefined;
  const lender = src !== undefined && src !== ice.instanceId ? installedIce(state).find(c => c.instanceId === src) : undefined;
  if (!lender) return { ice, sub: enc.resolvingIndex - 1 };
  const chose = line.find(x => x.kind === 'corp' && x.what === 'borrow' && x.ice === ice.instanceId && String(x.choice).startsWith(`${lender.instanceId}#`));
  return { ice: lender, sub: chose?.kind === 'corp' ? Number(String(chose.choice).split('#')[1]) : null };
}

/**
 * With no step on the line, the walk let the effect happen: an answer that pays nothing the prompt offers instead. Inside
 * a subroutine's resolution its facts name what the Runner may pay instead (`unless`: credits, net damage, a card, a
 * jack-out); elsewhere, nothing paid, lost or skipped (a bypass: the encounter over before its subroutines resolve).
 */
function lets(state: GameState, d: Did, line: LineStep[]): boolean {
  const r = resolvingSub(state, line);
  if (r) {
    const label = r.sub === null ? undefined : iceSubroutines(state, r.ice)[r.sub]?.label;
    const u = label ? subroutineFacts(label).unless : undefined;
    if (u?.credits !== undefined && d.paid) return false;
    if (u?.netDamage !== undefined && d.grip) return false;
    if (u?.trashInstalled && d.gone.length) return false;
    if (u?.jackOut && d.jacked) return false;
    if (u?.clicks !== undefined && d.clicks) return false;
    // Facts with no alternative: the walk saw none, so none is taken
    return u ? true : !d.paid && !d.jacked && !d.gone.length;
  }
  return !d.paid && !d.jacked && !d.gone.length && !d.clicks && !d.passed;
}

/**
 * The toll a toll step names, as its card's entry states it (TollFacts.toll): an approach toll (`${server}^${k}`) is the
 * open prompt's card's (6.9.4g; the engine asks each card's as it approaches), an encounter's the ice's (6.9.3a).
 */
function tollOf(state: GameState, s: Extract<LineStep, { kind: 'toll' }>): TollFacts['toll'] {
  const prompt = activePrompt(state);
  if (s.ice.includes('^')) return prompt && 'source' in prompt ? CARDS[prompt.source.cardCode]?.holdFacts?.approach?.toll : undefined;
  const run = state.activeRun;
  const ice = run ? state.corp.servers[run.server]?.ice.find(c => c.instanceId === s.ice) : undefined;
  return ice ? iceFacts(state, ice)?.encounter?.toll : undefined;
}

/**
 * The toll taken as itself fits exactly what the card's toll does (audit AI-W2-TOLL-STEP-PAYS), nothing broader: a
 * toll that ends the run, an answer that ends it unsuccessfully (6.9.6c; a paid
 * answer simulated through a quiet breach ends the run too, successfully: Manegarm Skunkworks' "pay 5", listed first); a
 * tag, the tag and no click (Jaguarundi); a loss, the loss (Seraph's 3, from the pool: credits paid, or none from an
 * empty pool) and nothing its alternatives take. A toll with no facts fits no answer (the translator's default then).
 */
function takesToll(t: TollFacts['toll'], d: Did): boolean {
  if (t?.endRun) return d.failed;
  if (t?.tags) return d.tags && !d.clicks && !d.paid && !d.grip && !d.ended;
  if (t?.loses) return !d.ended && !d.clicks && !d.tags && !d.grip;
  return false;
}

/** The open prompt's card. */
const sourceOf = (state: GameState) => {
  const prompt = activePrompt(state);
  return prompt && 'source' in prompt ? prompt.source : undefined;
};

/** The prompt's card is the run's own source: its event (S-Dobrado's run), or a card whose effect it carries (Alarm Clock's). */
function runSource(state: GameState, src: { cardCode: string; instanceId?: string }): boolean {
  const run = state.activeRun;
  return !!run && (src.cardCode === run.eventCode || run.runEffects.some(e => e.instanceId === src.instanceId));
}

/**
 * A bypass offer (6.5.8a): the open prompt is a Runner card's, or the run's own source's, with an answer that
 * passes the encountered ice. The ice's own prompts whose answer ends the encounter are not offers.
 */
function isOffer(state: GameState, list: { d: Did }[]): boolean {
  const src = sourceOf(state);
  if (!src || !encounteredIce(state) || !list.some(x => x.d.passed && !x.d.ended)) return false;
  return rigOf(state).some(c => c.instanceId === src.instanceId) || runSource(state, src);
}

/**
 * A bypass step's answer (6.5.8a: each card's bypass is its own): the open prompt is the step's own card's (the
 * rig card it names, or for 'run' the run's own source, whose mode is the encounter count), and the answer does what the
 * step's mode does, by its entry's cost (runFacts.bypass, the walk's mode order): the card gone (trashed, removed), or
 * its counters fallen (or the card gone with its last ones). Never an option index. A card with no modes there (Physarum Entangler's
 * hostBypass) is its paying answer: the one that passes.
 */
function bypassFits(state: GameState, s: Extract<LineStep, { kind: 'bypass' }>, d: Did, rig: string[]): boolean {
  const src = sourceOf(state);
  if (!d.passed || !src) return false;
  if (s.card === 'run') return runSource(state, src);
  const id = rig[s.card];
  const card = rigOf(state).find(c => c.instanceId === id);
  if (!card || src.instanceId !== id) return false;
  const cost = CARDS[card.cardCode]?.runFacts?.bypass?.[s.mode]?.cost;
  if (cost?.trashed || cost?.removed) return d.gone.includes(id);
  // (its last counter spent, Malandragem is removed: "When it is empty, remove it from the game")
  if (cost?.counter) return d.fell.includes(id) || (d.gone.includes(id) && counters(card, cost.counter.kind) <= cost.counter.n);
  return true;
}

/**
 * A trace step's answer (10.8.6d), by option id: what the Runner spends, the least that beats the trace strength the
 * Corp's spend set (10.8.6e: it fails at a link strength equal to it), or nothing. Only the Runner's spend question
 * (Flip Switch's interrupt is not on the line).
 */
function traceFits(state: GameState, s: Extract<LineStep, { kind: 'trace' }>, a: GameAction): boolean {
  const prompt = activePrompt(state);
  if (!prompt || prompt.kind !== 'effect_choice' || prompt.side !== 'runner' || !isTraceStep(prompt.source.step) || prompt.source.step.startsWith(TRACE_FLIP_STEP)) return false;
  if (a.type !== 'RESOLVE_PROMPT' || a.choice.kind !== 'effect_choice') return false;
  const spend = s.pay ? Math.max(0, Number(prompt.source.data?.traceCorp ?? 0) - linkValue(state)) : 0;
  return a.choice.optionId === String(spend);
}

/** The answer whose board fits the step, if one does. */
function fits(state: GameState, s: LineStep, d: Did, rig: string[], a: GameAction): boolean {
  switch (s.kind) {
    case 'trace':
      return traceFits(state, s, a);
    case 'unless':
      // (what resolves after the answer may end the run all the same: Event Horizon's second subroutine)
      if (s.answer === 'pay') return d.paid;
      if (s.answer === 'trash') return s.idx !== undefined && d.gone.includes(rig[s.idx]);
      if (s.answer === 'net') return d.grip && !d.paid;
      if (s.answer === 'click') return d.clicks;
      return d.jacked;
    case 'jack':
      return d.jacked;
    case 'toll':
      if (s.answer === 'credits') return d.paid;
      if (s.answer === 'clicks') return d.clicks;
      if (s.answer === 'tags') return d.tags;
      if (s.answer === 'net') return d.grip && !d.paid;
      // The toll itself: what the toll does, never an answer that pays an alternative (takesToll)
      return takesToll(tollOf(state, s), d);
    case 'bypass':
      return bypassFits(state, s, d, rig);
    case 'break':
      return d.broke.length > 0 && d.broke.every(i => s.broken.includes(i));
    case 'charm':
      return d.gone.includes(rig[s.card]);
    case 'trashForCost':
      return s.card === null ? !d.gone.length : d.gone.includes(rig[s.card]);
    default:
      return false;
  }
}

/** The line's step this prompt asks about: the first one on the ice (or the server's toll) that some answer fits. */
function promptStep(state: GameState, at: LineAt, list: { a: GameAction; d: Did }[]): Translated | undefined {
  const run = state.activeRun;
  const prompt = activePrompt(state);
  const ice = encounteredIce(state)?.instanceId;
  const source = prompt && 'source' in prompt ? prompt.source.instanceId : undefined;
  const r = resolvingSub(state, at.line);
  const here = (s: LineStep): boolean => {
    switch (s.kind) {
      case 'unless':
      case 'trace':
        return !!r && s.ice === r.ice.instanceId && (r.sub === null || s.sub === r.sub);
      case 'jack':
        return !!r && (r.sub === null ? s.after.startsWith(`${r.ice.instanceId}#`) : s.after === `${r.ice.instanceId}#${r.sub}`);
      case 'toll':
        return s.ice === ice || s.ice === source || (!!run && s.ice.startsWith(`${run.server}^`) && !ice);
      case 'charm':
      case 'bypass':
      case 'break':
        return s.ice === ice;
      case 'trashForCost':
        // The run-begin trash's own prompt (Knickknack O'Brian's), not another card's run-begin prompt (Methuselah's)
        return !ice && !!prompt && 'source' in prompt && !!CARDS[prompt.source.cardCode]?.holdFacts?.firstRunTrashForCost;
      default:
        return false;
    }
  };
  // A redirect's prompt (Baker's) is answered by the line's redirect step, by option id: the
  // destination's server, or the option that names no server (the Runner stays)
  if (prompt && 'source' in prompt && CARDS[prompt.source.cardCode]?.runFacts?.redirect) {
    const s = at.line.find(x => x.kind === 'redirect');
    const fit = (o: string) => (s?.kind === 'redirect' && s.server !== null ? o === s.server : !state.corp.servers[o]);
    const hit = s && list.find(x => x.a.type === 'RESOLVE_PROMPT' && x.a.choice.kind === 'effect_choice' && fit(x.a.choice.optionId));
    if (hit) return { action: hit.a, step: s };
  }
  // A bypass offer's passing answer is a bypass step's only (a toll paid in credits is not Physarum's credits)
  const offer = isOffer(state, list);
  for (const s of at.line) {
    if (!here(s)) continue;
    const hit = list.find(x => fits(state, s, x.d, at.rig, x.a) && (!offer || s.kind === 'bypass' || !x.d.passed));
    if (hit) return { action: hit.a, step: s };
  }
  return breakCount(state, at, list);
}

/**
 * A break ability's "break how many" (Matryoshka's X) whose answer asks next which subroutines (its targets step,
 * rules 1.15.1): no answer breaks yet, so none fits the break step; the answer is the count of the step's subroutines
 * still unbroken, whose next question the step's own set then fits (the step, not the card: Lobisomem's will ask the same).
 */
function breakCount(state: GameState, at: LineAt, list: { a: GameAction; d: Did }[]): Translated | undefined {
  const ice = encounteredIce(state);
  const enc = state.activeRun?.encounter;
  const s = ice && enc && at.line.find(x => x.kind === 'break' && x.ice === ice.instanceId);
  if (!s || s.kind !== 'break' || !s.plan) return undefined;
  // The question is the step's breaker's own
  const wp = at.plans[s.plan.key]?.[s.plan.i];
  if (!wp || sourceOf(state)?.instanceId !== at.rig[wp.breaker]) return undefined;
  const n = s.broken.filter(i => !enc!.broken[i]).length - (s.byCards ?? 0);
  const hit = list.find(x => x.a.type === 'RESOLVE_PROMPT' && x.a.choice.kind === 'effect_choice' && x.a.choice.optionId === String(n) && !x.d.broke.length && !x.d.ended);
  return hit && { action: hit.a, step: s };
}

/** The plan a break step names, on the board as it stands (breakPlans' BreakPlan), by its breaker and Spike mark. */
function planOf(state: GameState, at: LineAt, s: Extract<LineStep, { kind: 'break' }>) {
  if (!s.plan) return undefined;
  const wp = at.plans[s.plan.key]?.[s.plan.i];
  const ice = encounteredIce(state);
  if (!wp || !ice) return undefined;
  const z = Number(s.plan.key.split('|')[1]);
  const breaker = at.rig[wp.breaker];
  // The walk's plans bound a plan's discards by the grip and the stack, and lower by the lowering cards' counters (PlanView,
  // hold.ts planFor). The step's lowers still to spend pick the variant (breakAction spends them first, so this
  // is the plan at the ice as now lowered; the encounter's -1s are in iceStrength, 3.9.5b's duration)
  const view = { gripCards: state.runner.grip.length + state.runner.stack.length, lowers: lowerView(rigOf(state), c => counters(c, 'virus')) };
  return breakPlans(state, ice, z, view).find(p => p.plan.breaker.instanceId === breaker && !!p.spends.oncePerRun === wp.spike && (p.spends.lowers?.n ?? 0) === (s.lowers ?? 0))?.plan;
}

/** The line's ways past an encountered ice: a bypass, a break, the ice trashed. */
const passesIce = (s: LineStep): s is Extract<LineStep, { kind: 'bypass' | 'break' | 'trashIce' | 'fetch' }> => s.kind === 'bypass' || s.kind === 'break' || s.kind === 'trashIce' || s.kind === 'fetch';

/**
 * A trash step's next action: the tags its `lowers` cards take, then the lowering counters, then the trash. The line is
 * asked again after each, from the ice as it then stands, so the first of them is always the one to play.
 */
function trashAction(state: GameState, legal: GameAction[], at: LineAt, s: Extract<LineStep, { kind: 'trashIce' }>): GameAction | undefined {
  const rig = rigOf(state);
  // The card's abilities in printed order: its once-a-turn lowering, then the trash
  const uses = (id: string, once: boolean) => legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === id && !!getCardScript(rig.find(c => c.instanceId === id)!.cardCode)?.abilities?.[a.abilityIndex]?.oncePerTurn === once);
  if (s.lowers.length) return uses(at.rig[s.lowers[0]], true);
  if (s.counters > 0) {
    const lower = lowerView(rig, c => counters(c, 'virus'))?.cards.find(id => counters(rig.find(c => c.instanceId === id)!, 'virus') > 0);
    return lower === undefined ? undefined : uses(lower, false);
  }
  return uses(at.rig[s.card], false);
}

/** A break step's next action: Botulus's counters, the ice's own clicks or credits, then the plan (tryBreaking). */
function breakAction(state: GameState, legal: GameAction[], at: LineAt, s: Extract<LineStep, { kind: 'break' }>): Omit<Translated, 'step'> | undefined {
  const ice = encounteredIce(state)!;
  const encounter = state.activeRun!.encounter!;
  // Banner's use: this encounter's subroutines cannot end the run, so an "End the run." it was used for is dealt with
  const labels = iceSubroutines(state, ice).map(x => x.label.trim());
  const open = s.broken.filter(i => !encounter.broken[i] && !(encounterFlag(encounter, EncounterFlag.cannotEndRun) > 0 && onlyEndsTheRun(labels[i] ?? '')));
  const only = (action: GameAction | undefined) => action && { action };
  if (!open.length) return only(legal.find(a => a.type === 'CONTINUE_RUN'));
  if (s.botulus > 0) {
    // The hosted program whose entry's holdFacts.breaksHostSubroutine counter it holds (the walk reads the same field)
    const botulus = state.runner.rig.programs.find(c => {
      const breaks = c.hostedOnId === ice.instanceId ? CARDS[c.cardCode]?.holdFacts?.breaksHostSubroutine : undefined;
      return !!breaks && counters(c, breaks.counter) > 0;
    });
    const use = botulus && legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === botulus.instanceId);
    if (use) return { action: use, uses: { botulus: 1 } };
  }
  if (s.clicks > 0 || s.self > 0) {
    // Bioroids' clicks (Ansel 2.0's break up to `max` at once), N-Pot's credits: BIOROID_BREAK
    const own = activeIceScript(state, ice)?.clickBreak;
    const n = Math.min(open.length, own ? own.max : 1, s.clicks || s.self);
    const targets = open.slice(0, n);
    const click =
      (targets.length > 1 &&
        legal.find(a => a.type === 'BIOROID_BREAK' && a.subroutineIndices?.length === targets.length && targets.every(i => a.subroutineIndices!.includes(i)))) ||
      legal.find(a => a.type === 'BIOROID_BREAK' && !a.subroutineIndices && a.subroutineIndex === targets[0]);
    const k = click ? (click.type === 'BIOROID_BREAK' && click.subroutineIndices ? click.subroutineIndices.length : 1) : 0;
    if (click) return { action: click, uses: s.clicks > 0 ? { clicks: k } : { self: k } };
  }
  if ((s.lowers ?? 0) > 0) {
    // The plan's lowering first, one counter a use, from the lowering cards in rig
    // order (the walk's spend order, traversal.ts spendLower); Leech: "Hosted virus counter: the ice you are encountering
    // gets -1 strength for the remainder of this encounter", a paid ability of the encounter's window (6.9.3b)
    const ids = lowerView(rigOf(state), c => counters(c, 'virus'))?.cards ?? [];
    const card = ids.map(id => rigOf(state).find(c => c.instanceId === id)).find(c => !!c && counters(c, 'virus') > 0);
    const use = card && legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === card.instanceId);
    return use ? { action: use, uses: { lowers: 1 } } : undefined;
  }
  // The break cards' part once the other parts are done (the walk, asked again, names no plan then): the first card in
  // rig order of the part the walk's split spends first (breakCardSplit: a card that needs no first break, Boomerang on
  // its chosen ice, or one that does, Poison Vial, holding a counter); its question is answered by the step's set
  const byCards = s.byCards ?? 0;
  if (!s.plan && byCards > 0) {
    const cards = rigOf(state).flatMap(c => {
      const f = CARDS[c.cardCode]?.runFacts?.cardBreaks;
      const n = !f || (f.chosenIce && c.chosenCardId !== ice.instanceId) ? 0 : f.pay === 'trash' ? f.per : f.per * counters(c, 'power');
      return n > 0 ? [{ c, after: !!f!.afterFirst, n }] : [];
    });
    const held = (after: boolean) => cards.reduce((t, x) => t + (x.after === after ? x.n : 0), 0);
    const split = breakCardSplit(open.length, encounter.broken.some(Boolean), held(false), held(true));
    const card = split && cards.find(x => x.after === !split.free)?.c;
    const use = card && legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === card.instanceId);
    return use ? { action: use } : undefined;
  }
  const plan = planOf(state, at, s);
  if (!plan) return undefined;
  const breakerId = plan.breaker.instanceId;
  if (plan.boostsNeeded > 0) {
    if (plan.boostByAbility) return only(legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === breakerId));
    return only(legal.find(a => a.type === 'BOOST_BREAKER' && a.breakerInstanceId === breakerId));
  }
  // Lobisomem on barriers, Banner, Matryoshka: the card's own ability (the one its plan names, where it has two)
  if (plan.breakByAbility) return only(legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === breakerId && (plan.abilityIndex === undefined || a.abilityIndex === plan.abilityIndex)));
  const wanted = new Set(open);
  const breaks = legal.filter((a): a is Extract<GameAction, { type: 'BREAK_SUBROUTINE' }> => a.type === 'BREAK_SUBROUTINE' && a.breakerInstanceId === breakerId);
  // The breaker breaks its own part only, the break cards' left for them (the plan's count, not the most it can)
  const fitting = breaks.filter(a => a.subroutineIndices.every(i => wanted.has(i)) && a.subroutineIndices.length <= open.length - byCards);
  const pool = fitting.length > 0 ? fitting : breaks;
  // The use the plan priced (breakCredits takes the cheaper ability): least credits a subroutine by the engine's own
  // charge (breakUseCost: Euler's and Odore's 0-credit 1-sub use where it is usable), ties to more subroutines
  const perSub = (a: (typeof pool)[number]) => breakUseCost(state, plan.breaker, a.subroutineIndices.length) / a.subroutineIndices.length;
  return only(pool.sort((a, b) => perSub(a) - perSub(b) || b.subroutineIndices.length - a.subroutineIndices.length)[0]);
}

/**
 * The next legal action for the line `at` (asked from where the run stands, or the last line asked when the run stands
 * where the question is not asked: a prompt inside a resolution), the Runner's side; undefined when the step has no
 * legal action (a fact gap the judge names).
 */
export function translate(state: GameState, legal: GameAction[], at: LineAt): Translated | undefined {
  const run = state.activeRun;
  if (!run) return undefined;
  const cont = legal.find(a => a.type === 'CONTINUE_RUN');
  if (activePrompt(state)) {
    const list = answers(state, legal);
    if (list.length === 1) return { action: list[0].a, step: null };
    const hit = promptStep(state, at, list);
    if (hit) return hit;
    // A bypass or Devil Charm offer the line does not take (6.5.8a): where the line passes this ice another way (another
    // card's bypass, a break, the ice trashed) the line's answer is no; its step stays for the way it names
    const ice = encounteredIce(state)?.instanceId;
    const way = ice && isOffer(state, list) ? at.line.find(x => passesIce(x) && x.ice === ice) : undefined;
    const no = way && list.find(x => !x.d.flatline && lets(state, x.d, at.line));
    if (way && no) return { action: no.a, step: way, keep: true };
    // No step for it: the walk let the effect happen
    // (an encounter cost may follow a declined bypass, so a decline can look paid: skip nothing before paying)
    const none = list.find(x => !x.d.flatline && lets(state, x.d, at.line))
      ?? list.find(x => !x.d.flatline && !x.d.passed && !x.d.gone.length)
      ?? list.find(x => !x.d.flatline) ?? list[0];
    return none ? { action: none.a, step: null } : undefined;
  }
  const ice = encounteredIce(state);
  if (run.phase === 'encounter_ice' && ice && run.encounter && run.encounter.resolvingIndex === null) {
    const s = at.line.find(x => passesIce(x) && x.ice === ice.instanceId);
    if (!s) return cont && { action: cont, step: null };
    if (s.kind === 'bypass') {
      const card = s.card === 'run' ? undefined : at.rig[s.card];
      const use = card && legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === card);
      return use ? { action: use, step: s } : undefined;
    }
    if (s.kind === 'trashIce') {
      const action = trashAction(state, legal, at, s);
      return action && { action, step: s };
    }
    if (s.kind !== 'break') return undefined;
    const b = breakAction(state, legal, at, s);
    return b && { ...b, step: s };
  }
  if (run.phase === 'movement') {
    // The jack-out after the ice just passed (6.9.4c), or before the server with no ice (6.1.5b): the line's jack step
    // The line's next step that is still ahead: one on an ice inward of here, a server toll, or the jack-out (the steps
    // of the ice passed, or trashed, are behind)
    const sv = state.corp.servers[run.server];
    const inward = new Set((sv?.ice ?? []).slice(0, run.icePosition ?? 0).map(c => c.instanceId));
    const s = at.line.find(x => x.kind === 'jack' || (x.kind !== 'trashForCost' && x.kind !== 'corp' && x.kind !== 'redirect' && x.kind !== 'rerun' && (inward.has(x.ice) || x.ice.startsWith(`${run.server}^`))));
    const jack = s?.kind === 'jack' && legal.find(a => a.type === 'JACK_OUT');
    if (jack) return { action: jack, step: s };
  }
  return cont && { action: cont, step: null };
}

/** The card a step is about, by title, for a fact gap's name (the ice, or the rig card). */
export function stepCard(state: GameState, at: LineAt, s: LineStep | null): string {
  if (!s) return '';
  const id = 'ice' in s ? s.ice.split(/[#^]/)[0] : s.kind === 'trashForCost' && s.card !== null ? at.rig[s.card] : '';
  const all = [...Object.values(state.corp.servers).flatMap(sv => [...sv.ice, ...sv.root]), ...rigOf(state)];
  const c = all.find(x => x.instanceId === id);
  return c ? cardDef(c).title : id;
}
