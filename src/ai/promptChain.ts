/**
 * The chained work of the prompt answers (prompts.ts): one answer's score followed through the same card's next
 * questions (scoreAnswer, followChain) inside a bounded budget per answered prompt (ChainWork, CHAIN_BUDGET,
 * withChainWork), and the Corp's run term: where the run stands after each answer of a Corp prompt during a run
 * (settledStand, installChainAnswers) and each answer's price less what the access takes (runAnswer, runPrice), with the
 * run stopper's paid board (stopperPaidScore).
 */
import { CardInstance, GameAction, GameState, Prompt, SideCode, activePrompt, cardDef, findCardAnywhere, getCardDefinition, getCardScript } from '../core';
import { corpBoardValue } from './evaluate';
import { CARDS, dividendsOf } from './cards';
import { RunnerMemory } from './runs';
import { corpPorts } from './corpPorts';
import { RunFlag, runFlag } from '../core/engine/cardEffects';
import { pricing } from './pricing';
import { ownHandValue, withKnownCards } from './handValues';
import { SHRED_STEP } from '../core/engine/runEnd';
import { activeCards } from '../core/engine/triggers';
import { corpInstallCost } from '../core/engine/actions/install';
import { corpInstallOptions } from '../core/scripts/effects';
import { hasKeyword } from '../core/scripts/cardHelpers';
import { chainStats, installChainAudit, runTermStats, runnerOtherKinds } from './stepCounts';
import { ArrivalHow, answerNames, arrivalHow, discardQuestion, freeRezSaving, hand, scoreOutcome, seenArrivals, simulate, withHand } from './promptOutcome';
import { answerBoard, answerPrompt, optionOf, promptAnswers } from './prompts';

/**
 * The chained work under one answered prompt is a total, `left` scored answers shared by every chain
 * nested under it (each answer scored inside a chain counts 1), carried as an argument, never a module counter. Past it,
 * every answer of that prompt is scored at one step (`oneStep`), and a card one step leaves set aside is priced as held
 * (scoreAnswer): a bound on work never decides a pick between answers. `used`: what the prompt's chains scored.
 * A discard to hand size is first built card by card on a new budget (`byCard`, prompts.ts greedyDiscard), following the first
 * question each card opens and declining what that opens (Muse's search); past that too, every question is declined
 * (declinedEnd), so all its answers are still read at one point of the turn.
 */
export interface ChainWork {
  left: number;
  used: number;
  readonly oneStep: boolean;
  /** A discard whose answers' chains passed the budget together: built one card at a time, only the first question of each followed. */
  readonly byCard?: boolean;
  /** The answers to a discard's questions so far, by board and seen cards (askedOnce). */
  asked?: WeakMap<GameState, Map<string, GameAction>>;
  /** Set on refuseOverrun's own work: scoreAnswer only counts an answer, and a chain ends at its first question. */
  readonly counting?: boolean;
}
/** Where an answer is scored: the prompt's work, and how deep in its chain (0: the prompt itself). */
export interface ChainAt {
  readonly work: ChainWork;
  readonly depth: number;
}

/**
 * The budget of chained work per answered prompt: a bound on work, not a value (as the settle's SETTLE_DEPTH).
 * Its size, 150, was counted (the scored answers per answered prompt): most prompts fit; those past it (an install pick
 * whose trojans each ask which ice, Poétrï's and Off the Books's nested chains) are scored at one step, the Runner's from the start where the
 * count is sure (refuseOverrun). An object so a measurement script can lift it; play never
 * writes it.
 */
export const CHAIN_BUDGET = { size: 150 };
class ChainBudgetOut extends Error {}
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const sourceOf = (state: GameState) => {
  const p = activePrompt(state);
  return p && 'source' in p ? `${p.source.cardCode}:${p.source.step ?? ''}` : (p?.kind ?? '-');
};
/**
 * Runs `fn` as the scoring of one answered prompt on `state`, with a new budget; past it, a discard to hand size again card
 * by card with a new one, and then (any other prompt at once) again at one step (counted).
 */
export function withChainWork<T>(state: GameState, fn: (at: ChainAt) => T, byCard = false): T {
  const work: ChainWork = { left: CHAIN_BUDGET.size, used: 0, oneStep: false, byCard };
  try {
    const out = fn({ work, depth: 0 });
    if (chainStats.on && work.used > 0 && chainStats.used.length < 1e6) chainStats.used.push(work.used);
    return out;
  } catch (e) {
    if (!(e instanceof ChainBudgetOut)) throw e;
    if (!byCard && activePrompt(state)?.kind === 'discard') return withChainWork(state, fn, true);
    if (chainStats.on) bump(chainStats.capped, sourceOf(state));
    return fn({ work: { left: Infinity, used: 0, oneStep: true }, depth: 0 });
  }
}

/**
 * Throws, so that withChainWork scores the prompt at one step, when chaining the Runner prompt's `actions` (the answers
 * the caller is about to score) must pass the budget: the same end as scoring them until it is spent, without that work.
 * The count is meant as a lower bound on the scored answers. It takes the chains followChain follows, on the
 * boards the scoring reads (simulate serves them again), and of each only the first question (later ones only add), and
 * only a choice whose options are all payable as listed (no `needs`): each option is then one scored answer, whatever the
 * scores (a pick of cards can score fewer). That the answering code does score every option, with no card's own answer
 * ahead of it, is asked of that code once for each card's step (`counting`); a step that scores any other number counts 0.
 * So that no attempt that fits is refused is measured, not certain (none of 820 refusals in 285 games): another question
 * of the same step could score fewer. A wrong refusal costs that one prompt its chains: it is scored at one step.
 * Inside a chain (depth > 0) the budget is shared with the answers around it, and nothing is refused here.
 */
export function refuseOverrun(state: GameState, prompt: Prompt, actions: GameAction[], side: SideCode, memory: RunnerMemory | undefined, at: ChainAt): void {
  if (side !== 'runner' || at.depth > 0 || at.work.oneStep || at.work.counting || !('source' in prompt)) return;
  const asked: { action: GameAction; after: GameState; step: string; options: number }[] = [];
  for (const action of actions) {
    const after = simulate(state, action);
    const next = after && activePrompt(after);
    if (next?.kind !== 'effect_choice' || next.side !== side || next.source.instanceId !== prompt.source.instanceId || next.options.some(o => o.needs)) continue;
    asked.push({ action, after: after!, step: next.source.step, options: next.options.length });
  }
  if (sum(asked) <= at.work.left) return;
  const how = pricing().known[side] ? arrivalHow(state, side, true) : null;
  const scoresAll = new Map<string, boolean>();
  for (const { action, after, step, options } of asked) {
    if (scoresAll.has(step)) continue;
    const work: ChainWork = { left: Infinity, used: 0, oneStep: false, counting: true };
    followChain(prompt, state, action, after, side, memory, { work, depth: 0 }, how);
    scoresAll.set(step, work.used === options);
  }
  if (sum(asked.filter(a => scoresAll.get(a.step))) > at.work.left) throw new ChainBudgetOut();
}
const sum = (asked: { options: number }[]) => asked.reduce((n, a) => n + a.options, 0);

/**
 * One answer's score, the one-answer scorer every site that scores an answer calls (the fallback below,
 * greedyCards, the run term's runPrice, the Runner's 'again' path). It follows the answer's chain (followChain), and
 * makes ONE answer frame: the caller's known set and every seen arrival of the chain still in the hand
 * (handValues.ts withKnownCards; none where the slot is null), around everything that prices the end board: evaluate,
 * the hand terms (scoreOutcome's arrivalTerms) and the caller's own terms (`finish`: freeRezSaving, rigMove, the bypass
 * skip). An own card still set aside at the chain's end (any stop) is priced as held, a seen arrival, if the side's answers or its waiting prompt's install data named it (not all a search set aside). `finish` gets the score and the end board.
 */
export function scoreAnswer(
  state: GameState,
  prompt: Prompt,
  action: GameAction,
  after: GameState,
  side: SideCode,
  memory: RunnerMemory | undefined,
  at: ChainAt,
  finish?: (score: number, board: GameState) => number
): number {
  if (at.work.counting) {
    at.work.used++;
    return 0;
  }
  if (at.depth > 0) {
    at.work.used++;
    if (--at.work.left < 0) throw new ChainBudgetOut();
  }
  if (!pricing().known[side]) {
    // The null slot (the modelled other side): no frame, nothing added, today's hand term
    const board = followChain(prompt, state, action, after, side, memory, at, null).board;
    const score = scoreOutcome(state, board, side, memory);
    return finish ? finish(score, board) : score;
  }
  const chain = followChain(prompt, state, action, after, side, memory, at, arrivalHow(state, side, at.depth === 0));
  const waiting = activePrompt(chain.board), takes = waiting?.side === side ? new Set([...chain.named, ...answerNames(waiting, undefined)]) : chain.named;
  const kept = (chain.board.setAside ?? []).filter(c => takes.has(c.instanceId) && !(state.setAside ?? []).some(b => b.instanceId === c.instanceId) && cardDef(c).side_code === side);
  let board = chain.board;
  if (kept.length) {
    if (chainStats.on) bump(chainStats.aside, `${'source' in prompt ? prompt.source.cardCode : prompt.kind}:${chain.stop}`);
    const ids = new Set(kept.map(c => c.instanceId));
    board = withHand({ ...board, setAside: (board.setAside ?? []).filter(c => !ids.has(c.instanceId)) }, side, [...hand(board, side), ...kept]);
  }
  const frame = { first: after, named: chain.named };
  return withKnownCards(side, kept.length ? [...chain.seen, ...kept.map(c => c.instanceId)] : chain.seen, () => {
    const score = scoreOutcome(state, board, side, memory, frame);
    return finish ? finish(score, board) : score;
  });
}

/** A card whose yes/no "use" followChain follows into its own next question (Dividends agendas; CardAI.chainUse: Gaslight). */
const followsUse = (code: string): boolean => dividendsOf(code) > 0 || !!CARDS[code]?.chainUse;

/**
 * An answer that opens the same card's next choice (AU Co.: which card to trash; Poétrï and
 * Synapse Global: which server) is judged after the AI answers that too, so the first step of a
 * good ability doesn't look like a loss on its own.
 * An identity's prompts follow any next prompt of the same instance (following every card's chain would make AI games
 * about 4x slower). The narrow test: any other card's prompt is followed when the next prompt is for the
 * same side, of the same source instance, and its source data names a card the answer named (`data.cardId`: Eminent
 * Domain's and Mutual Favor's install of the card they found, Muse's host step). Up to 3 follow-ups, each answered
 * inside the chain's work (ChainAt) and in a frame with the seen arrivals so far (`how`; null: the null slot, none
 * kept). The seen set is cut to the cards still in the hand at each step (the stale rule for the chain's own marks).
 * A discard to hand size, and a question it opened (discardQuestion), are followed through every question of the side until
 * the turn has passed: an answer that opens one is then read at the same point of the turn as one that opens none.
 * `stop`: why the chain ended (for the set-aside count): 'other' a prompt of another source or side waits (a cut),
 * 'none' no prompt, 'depth' the limit, 'one' one step (past the budget), 'end' the next prompt names no answered card.
 */
function followChain(
  prompt: Prompt,
  before: GameState,
  action: GameAction,
  after: GameState,
  side: SideCode,
  memory: RunnerMemory | undefined,
  at: ChainAt,
  how: ArrivalHow | null
): { board: GameState; seen: string[]; named: Set<string>; stop: 'other' | 'none' | 'depth' | 'one' | 'end' } {
  let seen = how ? seenArrivals(before, action, after, side, how) : [];
  // The cards the side's own answers named, the first and each followed step's (byChance: a departure no answer named is chance; scoreAnswer's set-aside cards it can take)
  const named = answerNames(prompt, action);
  const out = (board: GameState, stop: 'other' | 'none' | 'depth' | 'one' | 'end') => ({ board, seen, named, stop });
  const discards = prompt.kind === 'discard' || !!discardQuestion(before, side);
  if (at.work.oneStep) return out(discards ? declinedEnd(after, side) : after, 'one');
  const identity = 'source' in prompt && getCardDefinition(prompt.source.cardCode).type_code === 'identity';
  // Followed from the card's own question only (its yes/no or mode, an effect_choice): a pick inside it (Cohort Guidance's
  // Archives card to flip) is scored by the narrow test, and the question's loop still follows that pick's next prompt
  const uses = 'source' in prompt && prompt.kind === 'effect_choice' && followsUse(prompt.source.cardCode);
  if (!discards && !('source' in prompt)) return out(after, 'end');
  let state = after;
  let last = action;
  for (let depth = 0; discards || depth < 3; depth++) {
    const next = activePrompt(state);
    if (!next) return out(state, 'none');
    if (discards) {
      if (!discardQuestion(state, side)) return out(state, 'other');
      if (at.work.byCard && (depth > 0 || prompt.kind !== 'discard')) return out(declinedEnd(state, side), 'other');
    } else if (next.side !== side || !('source' in next) || !('source' in prompt) || next.source.instanceId !== prompt.source.instanceId) return out(state, 'other');
    else if (!identity) {
      const id = next.source.data?.cardId;
      // A Dividends agenda's "use" (or a chainUse card's, Gaslight's) names no card but opens its own next question:
      // followed, so "use" is judged after that answer, on the same footing as "no" (the turn passed). A general yes/no is
      // not followed
      if (!uses && (typeof id !== 'string' || !answerNames(undefined, last).has(id))) return out(state, 'end');
      if (chainStats.on && !at.work.counting) bump(chainStats.widened, `${prompt.source.cardCode}:${next.source.step ?? ''}:${at.depth + depth + 1}`);
      if (chainStats.on && !at.work.counting && at.depth === 0 && depth === 0 && side === 'runner' && !pricing().frozen && pricing().anchor?.root === before) chainStats.rootRunner++;
    }
    const inner: ChainAt = { work: at.work, depth: at.depth + depth + 1 };
    const ask = () => withKnownCards(side, seen, () => answerPrompt(state, side, memory, inner));
    const answer = discards ? askedOnce(at.work, state, seen, ask) : ask();
    if (at.work.counting) return out(state, 'end');
    const resolved = simulate(state, answer);
    if (!resolved) return out(state, 'end');
    for (const id of answerNames(next, answer)) named.add(id);
    if (how) {
      const inHand = new Set(hand(resolved, side).map(c => c.instanceId));
      seen = [...new Set([...seen, ...seenArrivals(state, answer, resolved, side, { real: false, rootRd: how.rootRd })])].filter(id => inHand.has(id));
    }
    state = resolved;
    last = answer;
  }
  return out(state, 'depth');
}

/** The answer to a question a discard opened, asked once per prompt: scoring the answer before it and following that answer both need it. */
function askedOnce(work: ChainWork, state: GameState, seen: string[], ask: () => GameAction): GameAction {
  const key = [...seen].sort().join();
  work.asked ??= new WeakMap();
  const asked = work.asked.get(state) ?? new Map<string, GameAction>();
  work.asked.set(state, asked);
  const answer = asked.get(key) ?? ask();
  asked.set(key, answer);
  return answer;
}

/** The board once the turn has passed after a discard, every question it opened declined (one that can't be: its first answer). */
function declinedEnd(state: GameState, side: SideCode): GameState {
  while (discardQuestion(state, side)) {
    const answers = promptAnswers(state, side);
    const no = answers.find(a => a.type === 'RESOLVE_PROMPT' && (a.choice.kind === 'effect_cards' ? !a.choice.cardInstanceIds.length : a.choice.kind === 'effect_choice' && a.choice.optionId === 'no'));
    const next = simulate(state, no ?? answers[0]);
    if (!next) return state;
    state = next;
  }
  return state;
}

/** The one-step boards the run term simulated, by answer, for the fallback on the same state (the same simulate, not done twice). */
export const runAfters = new WeakMap<GameState, Map<string, GameState>>();

/**
 * The run under way (design: netrunner-ai/stage-d/item1-hold-count/followup3-run-answers/design-answer.md in project
 * files; the rulings cited by number below are its). A Corp
 * prompt answered during a run can decide whether the Runner gets in, and the outcome the fallback scores leaves the run
 * out (the Runner's branch has runRestWorth; the Corp's has no run term): Ballista's "trash 1 installed program or end
 * the run", Boto's and Anoetic Void's HQ trash, Shred's reveal, Lycian's subtypes and Lightning Laboratory's free rez
 * (the last two answered by per-card blocks that leave the run out the same way, ruling 8.1).
 * The hold owner says whether the Runner gets in after each answer (settledStand below: the 'thisRun' walk from where
 * the run stands, through the Corp's own choices still ahead), once per board it tells apart. When some answers let the
 * Runner in and some keep it out, each is priced: today's one-step score (scoreOutcome after followChain, and
 * freeRezSaving, as the fallback scores it; ruling 8.2) less what the access takes (runLoss, pools.ts) on the answers
 * that let it in. The best answers are returned (several on a tie: today's
 * answer among them wins). Null, and today's answer, when the run stakes nothing (runLoss 0: nothing to price), when the
 * walk cannot say for an answer, or when the answers do not separate.
 */
export function runAnswer(state: GameState, memory: RunnerMemory | undefined, at: ChainAt): GameAction[] | null {
  if (!installChainAudit.on) return runAnswerOf(state, memory, at, false);
  installChainAudit.asks++;
  const cut = installChainAudit.cut;
  const out = runAnswerOf(state, memory, at, false);
  if (installChainAudit.cut === cut) return out;
  installChainAudit.pruned++;
  const counts = { ...runTermStats };
  const chain = { used: chainStats.used.length, rootRunner: chainStats.rootRunner, widened: new Map(chainStats.widened), capped: new Map(chainStats.capped), aside: new Map(chainStats.aside) };
  const others = new Map(runnerOtherKinds);
  const afters = runAfters.get(state);
  const cutNow = installChainAudit.cut;
  const full = runAnswerOf(state, memory, { work: { ...at.work }, depth: at.depth }, true);
  Object.assign(runTermStats, counts);
  chainStats.used.length = chain.used;
  chainStats.rootRunner = chain.rootRunner;
  for (const k of ['widened', 'capped', 'aside'] as const) {
    chainStats[k].clear();
    for (const [x, n] of chain[k]) chainStats[k].set(x, n);
  }
  runnerOtherKinds.clear();
  for (const [x, n] of others) runnerOtherKinds.set(x, n);
  if (afters) runAfters.set(state, afters);
  installChainAudit.cut = cutNow;
  const key = (x: GameAction[] | null) => (x ? x.map(a => JSON.stringify(a)).join('|') : 'null');
  if (key(full) !== key(out)) {
    const p = activePrompt(state);
    installChainAudit.diffs.push(`${p && 'source' in p ? `${p.source.cardCode}:${p.source.step}` : p?.kind}: full ${key(full)} / A ${key(out)}`);
  }
  return out;
}
function runAnswerOf(state: GameState, memory: RunnerMemory | undefined, at: ChainAt, full: boolean): GameAction[] | null {
  const prompt = activePrompt(state);
  const run = state.activeRun;
  if (!prompt || prompt.side !== 'corp' || prompt.kind === 'mulligan' || !run || state.winner) return null;
  const loss = corpPorts.runLoss(state);
  if (!(loss > 0)) return null;
  const options = promptAnswers(state, 'corp');
  if (options.length < 2) return null;
  if (runTermStats.on) runTermStats.asked++;
  const outs: { action: GameAction; after: GameState; key: string; verdict: () => 'in' | 'out' }[] = [];
  const afters = new Map<string, GameState>();
  runAfters.set(state, afters);
  for (const action of options) {
    const after = answerBoard(state, action);
    if (!after) continue;
    afters.set(JSON.stringify(action), after);
    const stand = settledStand(after, run.server, 0, full);
    // Not known (past the cap, ruling 12): the rule is silent on this prompt and today's answer stands
    if (!stand || stand.key === NOT_KNOWN) return null;
    outs.push({ action, after, key: stand.key, verdict: stand.verdict as () => 'in' | 'out' });
  }
  // The walk is asked only of boards it tells apart (equal keys, equal verdicts)
  if (new Set(outs.map(o => o.key)).size < 2) return null;
  const verdicts = outs.map(o => o.verdict());
  if (!verdicts.includes('in') || !verdicts.includes('out')) return null;
  const priced = outs.map((o, k) => runPrice(state, prompt, o.action, o.after, memory, at) - (verdicts[k] === 'in' ? loss : 0));
  const best = Math.max(...priced);
  if (runTermStats.on) runTermStats.decided++;
  const picks = outs.filter((_, k) => priced[k] >= best - 1e-9);
  if (runTermStats.on && picks.some(o => verdicts[outs.indexOf(o)] === 'in')) runTermStats.inPick++;
  return picks.map(o => o.action);
}

/**
 * The Corp follow-ups a settle goes through (ruling 11.1): a bound on work, not a value. The recorded chains of run
 * choices are 1 to 2 deep (Boto's second subroutine, Shred's reveal after Ballista's end); 3 is one more. The chain
 * that reached the old cap of 8 is an install's prompts (Mycoweb's borrowed install in deal 2041: which ice, which
 * server, rez or not), which do not decide this run, and it cost single decisions up to 7.7x. Past it the verdict is
 * not known (ruling 12): a bound on work never decides a pick.
 */
const SETTLE_DEPTH = 3;
/** The settle's third verdict: the cap reached (ruling 12). Its key; no walk key is this string. */
const NOT_KNOWN = 'not known';
/** Where the run stands after an answer: "in", "out", or not known (the cap reached). */
export interface SettledStand {
  key: string;
  verdict(): 'in' | 'out' | typeof NOT_KNOWN;
}

/**
 * Where the run stands after an answer, by the walk's own model of the choices still ahead (ruling 10, option A; the
 * count models both sides so: the Runner takes its best line, the Corp's choices are the worst for the Runner):
 *  - a Corp prompt of the same run (Boto's second subroutine, Shred's reveal): the Corp chooses, so the stand is "out" if
 *    any legal answer leads to "out" (each answer simulated and stood again; an answer simulate refuses is no answer, and
 *    a prompt with none left is read as the board is). Its key is the set of its answers' keys;
 *  - a Runner prompt: the settle stops and the walk reads the board from there. Inside an encounter the subroutine being
 *    resolved is still ahead (runStands marks only the ones before it as resolved) and the walk prices the Runner's
 *    choice in it (the subroutines after it resolve too: the break window is over, 6.9.3c). A Runner prompt open while the
 *    ice's subroutines resolve is a subroutine's choice whatever card it names (a granted subroutine is the ice's own,
 *    9.8.3e; ruling 11.2); one open outside them (an ice's encounter ability, a trigger such as Botulus's break) the walk
 *    cannot read: runStands gives "in", the Runner's side (counted, `runnerOther`);
 *  - no prompt, or the run over or moved: the board as it is;
 *  - a Corp install chain (an install's card pick, then its server) is stood by the answers installChainAnswers keeps;
 *  - past the cap (counted, `capped`): not known (ruling 12). A Corp follow-up with an answer not known is not known
 *    (not "out" beside it: the Corp will not be deciding that follow-up by this rule), and its other answers are not
 *    walked; the run term does not decide a prompt with an answer not known, so today's answer stands there. Neither
 *    "in" nor the board as it is: at Mycoweb's rez step one answer ends the chain and another reaches the cap, so either
 *    reading would separate the answers by the chain's length, not by the board.
 * Known side (ruling 10.3): where an answer of a follow-up keeps the Runner out, the stand is "out" even if
 * the Corp's priced pick at that follow-up would let it in; the first answer is then not charged runLoss (counted,
 * `inPick`, at the follow-up when the game reaches it).
 */
export function settledStand(board: GameState, server: string, depth = 0, full = false): SettledStand | null {
  const p = activePrompt(board);
  const run = board.activeRun;
  if (p && p.side === 'corp' && run && run.server === server && !board.winner) {
    if (depth >= SETTLE_DEPTH) {
      if (runTermStats.on) runTermStats.capped++;
      return { key: NOT_KNOWN, verdict: () => NOT_KNOWN };
    }
    const subs: SettledStand[] = [];
    const answers = promptAnswers(board, 'corp');
    for (const a of full ? answers : installChainAnswers(board, p, server, answers)) {
      const next = simulate(board, a);
      if (!next) continue;
      const sub = settledStand(next, server, depth + 1, full);
      if (!sub || sub.key === NOT_KNOWN) return sub;
      subs.push(sub);
    }
    if (subs.length === 0) return corpPorts.runStands({ ...board, pendingPrompts: [] }, server);
    const key = JSON.stringify(['or', [...new Set(subs.map(x => x.key))].sort()]);
    return { key, verdict: () => (subs.some(x => x.verdict() === 'out') ? 'out' : 'in') };
  }
  const stand = corpPorts.runStands(board, server);
  if (runTermStats.on && p && p.side === 'runner' && run?.server === server && stand?.key === 'in' && !board.winner && !run.breached && !run.isSuccessful && run.phase !== 'access') {
    runTermStats.runnerOther++;
    const kind = `${'source' in p ? `${p.source.cardCode}:${p.source.step}` : p.kind} ${run.phase}`;
    runnerOtherKinds.set(kind, (runnerOtherKinds.get(kind) ?? 0) + 1);
  }
  return stand;
}

/**
 * The answers of a Corp install chain the settle stands (an install's card pick, then its server), read by the
 * engine's own prompts, never by card code. An install can meet this run only so: ice installed on the attacked server
 * goes outermost, outward of the Runner, and is not approached this run (rule 6.2.6a); ice or any card elsewhere is off
 * this run; trashing the attacked server's own ice first (8.5.6b) only helps the Runner, never the Corp's "out". So:
 *  - the server pick (`data.install`) keeps every answer into the attacked server's root where the stand reads that root
 *    (rootMeets) and every answer that trashes a card with run-time facts to make room (displaces), and stands the rest
 *    by ONE answer: the cheapest install (the most Corp money left for rezzing inner ice; a dearer one is never further
 *    "out"), a new remote first on a tie. What a root card adds to the access (an agenda, a trap) is the run term's
 *    price (runLoss, runPrice), not the stand. An answer that trashes ice first is stood by that cheapest install only
 *    when it costs 0: the trash-first answer then leaves no more money, and its trash is off this run or only helps the
 *    Runner; with no free install kept, the trash-first answers are kept;
 *  - an optional pick of a card to install (min 0, its answers each followed by the server pick of that card) keeps the
 *    pick of nothing (the board as is: the install skipped, as free as the cheapest one) and the picks of cards that
 *    can meet this run: a card with no free install, a card that can go into a root the stand reads;
 *  - every answer is kept where the install can act this run: the card fires on install, an active Corp card listens
 *    for installs (a credit gained can pay for an inner rez), or the card is not ice and its AI entry has a run-time fact
 *    (hold, run or stopper facts, a rez effect: the Corp could rez it this run; ice is normally rezzed only as it is
 *    approached, 6.4.3, so ice off the path cannot).
 * A Runner card listening for Corp installs (Lago Paranoá Shelter: a Corp root install) needs no exception: its prompt
 * stands "in" (the settle stops at a Runner prompt), and dropping an answer that stands "in" never changes the or-set's
 * "out"; where that prompt makes the kept answer "in", it opens on every answer alike (every non-ice install is into a
 * root, no ice install is).
 */
function installChainAnswers(board: GameState, p: Prompt, server: string, answers: GameAction[]): GameAction[] {
  if (p.side !== 'corp' || !('source' in p)) return answers;
  const cardIds = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : undefined);
  if (p.kind === 'effect_choice' && p.source.data?.install) {
    const card = findCardAnywhere(board, String(p.source.data.cardId));
    if (!card || installActs(board, card)) return answers;
    const ice = cardDef(card).type_code === 'ice';
    const keep: GameAction[] = [];
    const trashFirst: GameAction[] = [];
    let best: { a: GameAction; cost: number } | undefined;
    for (const a of answers) {
      const id = optionOf(a);
      const trashes = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && !!a.choice.trashFirst?.length;
      if (id === undefined) {
        keep.push(a);
        continue;
      }
      if (trashes) {
        trashFirst.push(a);
        continue;
      }
      if ((!ice && id === server && rootMeets(board)) || displaces(board, card, id)) {
        keep.push(a);
        continue;
      }
      const cost = corpInstallCost(board, card, id === 'new' ? null : id, false);
      if (!best || cost < best.cost || (cost === best.cost && id === 'new' && optionOf(best.a) !== 'new')) best = { a, cost };
    }
    const kept = best ? [...keep, best.a] : keep;
    if (!best || best.cost > 0) kept.push(...trashFirst);
    if (installChainAudit.on) installChainAudit.cut += answers.length - kept.length;
    return kept;
  }
  if (p.kind !== 'effect_cards' || p.min !== 0) return answers;
  const none = answers.find(a => cardIds(a)?.length === 0);
  const one = answers.find(a => cardIds(a)?.length === 1);
  if (!none || !one || answers.some(a => (cardIds(a)?.length ?? 2) > 1)) return answers;
  // An install pick: picking a card asks where to install that card
  const after = simulate(board, one);
  const next = after && activePrompt(after);
  if (!next || next.side !== 'corp' || next.kind !== 'effect_choice' || !next.source.data?.install || next.source.data.cardId !== cardIds(one)![0]) return answers;
  const kept = answers.filter(a => {
    const id = cardIds(a)![0];
    if (id === undefined) return true;
    const card = findCardAnywhere(board, id);
    if (!card || installActs(board, card)) return true;
    const where = corpInstallOptions(board, card, { ignoreCosts: true }).map(o => o.id);
    const free = where.some(w => corpInstallCost(board, card, w === 'new' ? null : w, false) === 0 && !displaces(board, card, w));
    return !free || (where.includes(server) && (displaces(board, card, server) || (cardDef(card).type_code !== 'ice' && rootMeets(board))));
  });
  if (installChainAudit.on) installChainAudit.cut += answers.length - kept.length;
  return kept;
}

/** An install of `card` that can act this run by its facts (installChainAnswers' last case). */
function installActs(board: GameState, card: CardInstance): boolean {
  const script = getCardScript(card.cardCode);
  if (script?.onCorpInstalled || script?.triggers?.installed) return true;
  if (activeCards(board, 'corp').some(c => getCardScript(c.cardCode)?.triggers?.installed)) return true;
  return runTimeFacts(card);
}

/**
 * A Corp card that can act on a run by its AI entry: hold, run or stopper facts, or a rez effect. Not ice: ice is
 * normally rezzed only as it is approached (6.4.3), so ice off this run's path cannot act this run.
 */
function runTimeFacts(card: CardInstance): boolean {
  if (cardDef(card).type_code === 'ice') return false;
  const ai = CARDS[card.cardCode];
  return !!(ai?.holdFacts || ai?.runFacts || ai?.stopper || ai?.rezEffect);
}

/**
 * A plain card (installActs false) put into the attacked server's root changes where the run stands only while Shred's
 * first end is armed: the stand reads that root's size then (hold.ts runQuestion, `shred`). Otherwise the stand reads the
 * root's rezzed cards' facts, which an unrezzed install has not; a card with run-time facts trashed there to make room
 * is `displaces`'.
 */
const rootMeets = (board: GameState): boolean => runFlag(board, RunFlag.shredArmed) > 0;

/**
 * An install of `card` into server `id`'s root trashes a card there with run-time facts to make room (an agenda or
 * asset; a region). A plain card trashed so is off this run.
 */
function displaces(board: GameState, card: CardInstance, id: string): boolean {
  const sv = board.corp.servers[id];
  const def = cardDef(card);
  if (!sv || def.type_code === 'ice') return false;
  const sole = def.type_code === 'agenda' || def.type_code === 'asset';
  const region = hasKeyword(card, 'region');
  return sv.root.some(c => runTimeFacts(c) && ((sole && ['agenda', 'asset'].includes(cardDef(c).type_code)) || (region && hasKeyword(c, 'region'))));
}

/**
 * An answer's price for the run term: today's score of its one-step board (the fallback's), less the ice's movement
 * when Runner programs left the rig (rigMove, the run term's correction). Shred's reveal ("reveals and
 * trashes X cards from HQ at random") is chance, never the simulated pick (ruling 3): the board with the trashed cards
 * still in HQ, less the expected loss of X random cards of the Corp's own hand by the hand's owner (ownHandValue, the
 * registry row "a card held in HQ"), every set of X cards alike.
 */
function runPrice(state: GameState, prompt: Prompt, action: GameAction, after: GameState, memory: RunnerMemory | undefined, at: ChainAt): number {
  const shredTrash = 'source' in prompt && prompt.source.step === SHRED_STEP && action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_choice' && action.choice.optionId === 'trash';
  if (!shredTrash) return scoreAnswer(state, prompt, action, after, 'corp', memory, at, (s, board) => s + freeRezSaving(state, after) - rigMove(state, board));
  const kept = new Set(after.corp.hq.map(c => c.instanceId));
  const gone = state.corp.hq.filter(c => !kept.has(c.instanceId));
  const ids = new Set(gone.map(c => c.instanceId));
  const archives = { ...after.corp.archives, faceUp: after.corp.archives.faceUp.filter(c => !ids.has(c.instanceId)), faceDown: after.corp.archives.faceDown.filter(c => !ids.has(c.instanceId)) };
  const board: GameState = { ...after, corp: { ...after.corp, hq: state.corp.hq, archives } };
  return scoreOutcome(state, board, 'corp', memory) + freeRezSaving(state, after) - hqChanceLoss(state, gone.length);
}

/**
 * A Corp prompt from a card with a `stopper` entry
 * (Anoetic Void) asks first and takes its cost in a later step of the same card, so the stopper answer's one-step board
 * waits with nothing paid, ties "no" and wins on list order. Where the run stakes nothing (runLoss 0) it
 * is scored on its paid board: simulate after the Corp's own answer to the cost step (which sees 4.4.6b), one step at
 * depth 0, the inner answer charged at depth 1 (not a wider followChain). Found by its board, never by
 * option id; scored with the cost step's prompt and answer so its cards are named. Undefined, today's score,
 * otherwise: runLoss > 0, past the budget, or the cost step refused (both counted).
 */
export const stopperStats = { on: false, paid: 0, refused: 0, oneStep: 0 };
export function stopperPaidScore(state: GameState, prompt: Prompt, after: GameState, memory: RunnerMemory | undefined, at: ChainAt): number | undefined {
  const cost = activePrompt(after);
  if (!cost || cost.side !== 'corp' || !('source' in cost) || !('source' in prompt) || cost.source.instanceId !== prompt.source.instanceId) return undefined;
  if (!state.activeRun || state.winner || corpPorts.runLoss(state) > 0) return undefined;
  if (at.work.oneStep) {
    if (stopperStats.on) stopperStats.oneStep++;
    return undefined;
  }
  const answer = answerPrompt(after, 'corp', memory, { work: at.work, depth: 1 });
  const paid = simulate(after, answer);
  if (!paid) {
    if (stopperStats.on) stopperStats.refused++;
    return undefined;
  }
  if (stopperStats.on) stopperStats.paid++;
  return scoreAnswer(state, cost, answer, paid, 'corp', memory, at, s => s + freeRezSaving(state, paid));
}

/**
 * The run term's correction (Jeff's rule; registry V5 and V22, DEBT): a board on which Runner programs
 * are gone is priced by the rig's movement alone. `evaluate` counts a breaker once (iceValues.ts paidOnIce: the larger of its
 * cover and what it takes off the ice), but where the ice gets back more than the cover, a program trash still reads that rest
 * as a Corp gain and outbids ending the run. This takes the Corp-view board's movement back out: the
 * board less the same board with the gone programs back in the rig (the objects from `state`, which keep their host and
 * counters; a copy only priced). 0 when no program left. Without it deals 1601 T6 and T7 trash a program at Ballista with an
 * agenda in the root (tests/runAnswers.test.ts).
 */
function rigMove(state: GameState, board: GameState): number {
  const left = new Set(board.runner.rig.programs.map(p => p.instanceId));
  const gone = state.runner.rig.programs.filter(p => !left.has(p.instanceId));
  if (gone.length === 0) return 0;
  const back: GameState = { ...board, runner: { ...board.runner, rig: { ...board.runner.rig, programs: [...board.runner.rig.programs, ...gone] } } };
  return corpBoardValue(board, 'corp') - corpBoardValue(back, 'corp');
}

/** The expected loss of `x` cards of HQ at random, by ownHandValue: every set of x alike (up to 70 sets; past that, x times a single card's mean). */
function hqChanceLoss(state: GameState, x: number): number {
  const hq = state.corp.hq;
  if (x <= 0 || hq.length === 0) return 0;
  const full = ownHandValue(state, 'corp');
  const without = (ids: Set<string>) => full - ownHandValue({ ...state, corp: { ...state.corp, hq: hq.filter(c => !ids.has(c.instanceId)) } }, 'corp');
  const sets: string[][] = [];
  const pick = (from: number, chosen: string[]) => {
    if (sets.length > 70) return;
    if (chosen.length === x) {
      sets.push(chosen);
      return;
    }
    for (let i = from; i < hq.length; i++) pick(i + 1, [...chosen, hq[i].instanceId]);
  };
  pick(0, []);
  if (sets.length <= 70) return sets.reduce((n, ids) => n + without(new Set(ids)), 0) / sets.length;
  return (x * hq.reduce((n, c) => n + without(new Set([c.instanceId])), 0)) / hq.length;
}
