/**
 * R-C1 W1 commit 3 (brief rc1-w1-runner-question.md rev 1, commit 3; plan r-c1/plan-draft-1.md 4.3, "One translator"):
 * a step of the walk's line to the next legal engine action. Read in play by W2's decision inside a run and its
 * prompt step (runner/inRun.ts), and by the engine judge (tests/helpers/walkJudge.ts; tests/codeHealth.test.ts).
 *
 * Written once from tryBreaking (runner/run.ts:108-125), re-pointed from bestBreakPlan to the walk's plan: the line names
 * the plan by its identity (its list key and index on the question's board, WalkBoard.plans), whose breaker (a rig index)
 * and Pressure Spike mark pick the plan of breakPlans on the board as it stands, the plan the translator reads for
 * `boostsNeeded`, `boostByAbility` and `breakByAbility` (S5: breakPlans' BreakPlan, not a copy). The walk is asked again
 * at every decision (4.3), so a step of several actions (boosts, then breaks) gives only its next one: breakPlans already
 * counts the boosts bought this encounter (3.9.5b).
 *
 * A prompt (a toll's answer, an "unless" answer, a bypass offer, Botulus's pick, Knickknack's card) is answered by what
 * each legal answer does to the board (`simulate`, the engine's own resolution): the answer whose board fits the step,
 * or, with no step for it on the line, the answer that pays, loses and skips nothing (the walk let the effect happen).
 * Nothing here reads a card the Runner cannot see: the encountered ice is rezzed, the rest are the Runner's own cards.
 */
import { GameAction, GameState, activePrompt, cardDef } from '../../core';
import { availableCredits, counters } from '../../core/engine/cardEffects';
import { encounteredIce, iceScript, iceSubroutines } from '../../core/engine/ice';
import { CARDS } from '../cards';
import type { TollFacts } from '../cards/types';
import { simulate } from '../prompts';
import { breakPlans, onlyEndsTheRun, subroutineFacts } from '../runs';
import type { LineStep, WalkPlan } from '../walk/traversal';
import { EncounterFlag, encounterFlag } from '../../core/engine/flags';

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
  uses?: { botulus?: number; clicks?: number; self?: number };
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
  broke: number[];
  passed: boolean;
}

function did(before: GameState, after: GameState): Did {
  const run = before.activeRun;
  const now = after.activeRun;
  const ids = new Set(rigOf(after).map(c => c.instanceId));
  const log = after.log.slice(before.log.length).map(l => l.message);
  const enc = run?.encounter;
  const broke = enc && now?.encounter?.iceId === enc.iceId ? now.encounter.broken.flatMap((b, i) => (b && !enc.broken[i] ? [i] : [])) : [];
  return {
    ended: !now,
    failed: !now && !after.runsThisTurn[after.runsThisTurn.length - 1]?.successful,
    jacked: log.some(m => /jacked out/i.test(m)),
    // Credits paid: from the pool or a card's credits, or (the run going on) the run's own; the run's credits that go back
    // as it ends (10.6.3a) are not paid
    paid: after.runner.credits < before.runner.credits || hostedCredits(after) < hostedCredits(before) || (!!now && availableCredits(after, 'runner') < availableCredits(before, 'runner')),
    flatline: !!after.winner && !before.winner,
    clicks: after.runner.clicks < before.runner.clicks,
    tags: after.runner.tags > before.runner.tags,
    grip: after.runner.grip.length < before.runner.grip.length,
    gone: rigOf(before).flatMap(c => (ids.has(c.instanceId) ? [] : [c.instanceId])),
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
    return after ? [{ a, d: did(state, after) }] : [];
  });
}

/**
 * With no step on the line, the walk let the effect happen: an answer that pays nothing the prompt offers instead. Inside
 * a subroutine's resolution its facts name what the Runner may pay instead (`unless`: credits, net damage, a card, a
 * jack-out); elsewhere, nothing paid, lost or skipped (a bypass: the encounter over before its subroutines resolve).
 */
function lets(state: GameState, d: Did): boolean {
  const enc = state.activeRun?.encounter;
  const ice = encounteredIce(state);
  if (enc && ice && enc.resolvingIndex !== null) {
    const label = iceSubroutines(state, ice)[enc.resolvingIndex - 1]?.label;
    const u = label ? subroutineFacts(label).unless : undefined;
    if (u?.credits !== undefined && d.paid) return false;
    if (u?.netDamage !== undefined && d.grip) return false;
    if (u?.trashInstalled && d.gone.length) return false;
    if (u?.jackOut && d.jacked) return false;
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
  return ice ? CARDS[ice.cardCode]?.holdFacts?.encounter?.toll : undefined;
}

/**
 * The toll taken as itself fits exactly what the card's toll does (R-C1 CP1 fix round F1, audit AI-W2-TOLL-STEP-PAYS;
 * brief Rev 1 S1, S2), nothing broader: a toll that ends the run, an answer that ends it unsuccessfully (6.9.6c; a paid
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

/** The answer whose board fits the step, if one does. */
function fits(state: GameState, s: LineStep, d: Did, rig: string[]): boolean {
  switch (s.kind) {
    case 'unless':
      // (what resolves after the answer may end the run all the same: Event Horizon's second subroutine)
      if (s.answer === 'pay') return d.paid;
      if (s.answer === 'trash') return s.idx !== undefined && d.gone.includes(rig[s.idx]);
      if (s.answer === 'net') return d.grip && !d.paid;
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
      return d.passed;
    case 'break':
      return d.broke.length > 0 && d.broke.every(i => s.broken.includes(i));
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
  // The subroutine resolving: the engine moves its index on before it resolves one (continueSubroutines)
  const index = run?.encounter?.resolvingIndex ?? null;
  const resolving = index === null ? null : index - 1;
  const here = (s: LineStep): boolean => {
    switch (s.kind) {
      case 'unless':
        return s.ice === ice && s.sub === resolving;
      case 'jack':
        return s.after === `${ice}#${resolving}`;
      case 'toll':
        return s.ice === ice || s.ice === source || (!!run && s.ice.startsWith(`${run.server}^`) && !ice);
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
  for (const s of at.line) {
    if (!here(s)) continue;
    const hit = list.find(x => fits(state, s, x.d, at.rig));
    if (hit) return { action: hit.a, step: s };
  }
  return undefined;
}

/** The plan a break step names, on the board as it stands (breakPlans' BreakPlan), by its breaker and Spike mark. */
function planOf(state: GameState, at: LineAt, s: Extract<LineStep, { kind: 'break' }>) {
  if (!s.plan) return undefined;
  const wp = at.plans[s.plan.key]?.[s.plan.i];
  const ice = encounteredIce(state);
  if (!wp || !ice) return undefined;
  const z = Number(s.plan.key.split('|')[1]);
  const breaker = at.rig[wp.breaker];
  // The walk's plans bound a plan's discards by the grip and the stack (PlanView, hold.ts planFor)
  const view = { gripCards: state.runner.grip.length + state.runner.stack.length };
  return breakPlans(state, ice, z, view).find(p => p.plan.breaker.instanceId === breaker && !!p.spends.oncePerRun === wp.spike)?.plan;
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
    const own = iceScript(ice)?.clickBreak;
    const n = Math.min(open.length, own ? own.max : 1, s.clicks || s.self);
    const targets = open.slice(0, n);
    const click =
      (targets.length > 1 &&
        legal.find(a => a.type === 'BIOROID_BREAK' && a.subroutineIndices?.length === targets.length && targets.every(i => a.subroutineIndices!.includes(i)))) ||
      legal.find(a => a.type === 'BIOROID_BREAK' && !a.subroutineIndices && a.subroutineIndex === targets[0]);
    const k = click ? (click.type === 'BIOROID_BREAK' && click.subroutineIndices ? click.subroutineIndices.length : 1) : 0;
    if (click) return { action: click, uses: s.clicks > 0 ? { clicks: k } : { self: k } };
  }
  const plan = planOf(state, at, s);
  if (!plan) return undefined;
  const breakerId = plan.breaker.instanceId;
  if (plan.boostsNeeded > 0) {
    if (plan.boostByAbility) return only(legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === breakerId));
    return only(legal.find(a => a.type === 'BOOST_BREAKER' && a.breakerInstanceId === breakerId));
  }
  // Lobisomem on barriers, Banner: the card's own ability
  if (plan.breakByAbility) return only(legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === breakerId));
  const wanted = new Set(open);
  const breaks = legal.filter((a): a is Extract<GameAction, { type: 'BREAK_SUBROUTINE' }> => a.type === 'BREAK_SUBROUTINE' && a.breakerInstanceId === breakerId);
  const fitting = breaks.filter(a => a.subroutineIndices.every(i => wanted.has(i)));
  const pool = fitting.length > 0 ? fitting : breaks;
  return only(pool.sort((a, b) => b.subroutineIndices.length - a.subroutineIndices.length)[0]);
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
    // No step for it: the walk let the effect happen
    // (an encounter cost may follow a declined bypass, so a decline can look paid: skip nothing before paying)
    const none = list.find(x => !x.d.flatline && lets(state, x.d))
      ?? list.find(x => !x.d.flatline && !x.d.passed && !x.d.gone.length)
      ?? list.find(x => !x.d.flatline) ?? list[0];
    return none ? { action: none.a, step: null } : undefined;
  }
  const ice = encounteredIce(state);
  if (run.phase === 'encounter_ice' && ice && run.encounter && run.encounter.resolvingIndex === null) {
    const s = at.line.find(x => (x.kind === 'break' || x.kind === 'bypass') && x.ice === ice.instanceId);
    if (!s) return cont && { action: cont, step: null };
    if (s.kind === 'bypass') {
      const card = s.card === 'run' ? undefined : at.rig[s.card];
      const use = card && legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === card);
      return use ? { action: use, step: s } : undefined;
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
    const s = at.line.find(x => x.kind === 'jack' || (x.kind !== 'trashForCost' && x.kind !== 'corp' && (inward.has(x.ice) || x.ice.startsWith(`${run.server}^`))));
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
