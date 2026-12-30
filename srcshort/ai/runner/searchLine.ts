import { activePrompt, isLegalAction, type GameAction, type GameState, type Prompt } from '../../core';
import { cardDef, findCardAnywhere } from '../../core';
import { runnerPorts } from '../runnerPorts';
import { evaluate } from '../evaluate';
import { pricing, withPricing } from '../pricing';
import { answerNames, simulate } from '../promptOutcome';
import { answerPrompt, installPlays, promptAnswers } from '../prompts';
import type { RunnerMemory } from '../runs';
import { decisionSeedFor, decisionWork, overWorkCap, PLANNER, playout, positionKey, type PlanMemory, type PlannerAI } from '../turnPlanner';

/**
 * A search answered on the Runner's own turn, outside a run (Muse, Self-modifying Code, Simulchip), for the run it opens.
 * The prompt's own answer (prompts.ts) is scored on the board it leaves, which holds nothing for a run this turn. So the
 * rest of the turn is played out from it (turnPlanner.ts playout, which prices the end of the turn and the run on the
 * way); where that line makes no run, the answers that leave the best boards are played out as well, and the best end is
 * taken if its line makes a run. Nothing is priced here, and nothing is added to a board.
 *
 * An own line that runs keeps its answer, also where another answer's line would win the game at once: on 2,681 prompts
 * of played games no such line was found.
 *
 * The playout is the planner's greedy one: a turn that would draw first and then run on what it finds counts as no run.
 *
 * It reads the honest view of the prompt (runner/prompt.ts honestPromptView, rule 10.2.2a) only. The planner's work cap
 * holds for the prompt as for a click (overWorkCap): over it, the own answer stands.
 */

/** The answer to the next question of the same ability, chosen with the first: given at the position it was chosen for only. */
export interface HeldSearch {
  key: string;
  question: string;
  answer: GameAction;
}

type Sourced = Extract<Prompt, { source: unknown }>;
/** The Runner's question by a card, on its own turn with a click left for a run, outside a run. */
const asked = (s: GameState): Sourced | null => {
  const prompt = activePrompt(s);
  return prompt?.side === 'runner' && 'source' in prompt && s.activePlayer === 'runner' && !s.activeRun && !s.winner && s.runner.clicks > 0 ? prompt : null;
};
/** Where a held answer belongs: the position the planner tells apart (positionKey), and which question of which card. */
const placeOf = (s: GameState, p: Sourced) => ({ key: positionKey(s, 'runner'), question: `${p.source.instanceId}|${p.source.step}` });
const owned = ({ runner: { grip, rig } }: GameState) => new Set([...grip, ...rig.programs, ...rig.hardware, ...rig.resources].map(c => c.instanceId));

/** The answers that differ: a copy of a card, trashing the same, is one play (prompts.ts installPlays). */
function distinct(s: GameState, p: Prompt): GameAction[] {
  const answers = promptAnswers(s, 'runner');
  return installPlays(s, 'runner', p, answers)?.unique.map(i => answers[i]) ?? answers;
}

/** An answer, the answer to the same ability's next question where it asks one, and the board they leave. */
interface Pick {
  first: GameAction;
  next?: { answer: GameAction; key: string; question: string };
  board: GameState;
}

/** Every way to answer the search, or none where no answer brings the Runner a card it names. */
function picksOf(view: GameState, prompt: Sourced, memory: RunnerMemory | undefined, over: () => boolean): Pick[] {
  const had = owned(view);
  const out: Pick[] = [];
  let brings = false;
  const add = (first: GameAction, named: Set<string>, after: GameState | null, next?: Pick['next']) => {
    let board = after;
    for (let i = 0; i < PLANNER.maxSteps && board && !board.winner && !board.activeRun && activePrompt(board); i++) board = simulate(board, answerPrompt(board, activePrompt(board)!.side, memory));
    if (!board) return;
    const has = owned(board);
    brings ||= [...named].some(id => has.has(id) && !had.has(id));
    out.push({ first, next, board });
  };
  for (const first of distinct(view, prompt)) {
    if (over()) return [];
    const after = simulate(view, first);
    if (!after) continue;
    const named = answerNames(prompt, first);
    const then = asked(after);
    const answers = then?.source.instanceId === prompt.source.instanceId ? distinct(after, then) : [];
    if (!then || answers.length < 2) add(first, named, after);
    else for (const answer of answers) add(first, new Set([...named, ...answerNames(then, answer)]), simulate(after, answer), { answer, ...placeOf(after, then) });
  }
  return brings ? out : [];
}

/**
 * The Runner's answer to its search at `state`: `own` (the prompt's own), or another that opens a run the own answer's
 * line doesn't make this turn. `view`: the honest view of the prompt.
 */
export function searchAnswer(state: GameState, view: GameState, own: GameAction, ai: PlannerAI, memory: PlanMemory): GameAction {
  const prompt = asked(state);
  const held = memory.search;
  delete memory.search;
  if (!prompt || !asked(view) || pricing().rootSide !== 'runner') return own;
  const here = placeOf(state, prompt);
  if (held?.key === here.key && held.question === here.question) {
    const answer = { ...held.answer, promptId: prompt.id } as GameAction;
    if (isLegalAction(state, answer)) {
      memory.search = held; // asked twice, the same answer
      return answer;
    }
  }
  measure(state, view, prompt, own, ai);
  const work = decisionWork();
  let stopped = false;
  const over = () => (stopped ||= overWorkCap('runner', work()));
  const picks = picksOf(view, prompt, ai.known, over);
  if (picks.length < 2) return own;
  return withPricing({ frozen: true, decisionSeed: decisionSeedFor(state, 'runner') }, () => {
    /** The turn played out from an answer (and the next question's): how it ends, whether it makes a run, and the first answer it gave after `first`. */
    const play = (first: GameAction, next?: GameAction) => {
      const ends: { ran?: string } = {};
      let then: GameAction | undefined;
      const answer = (s: GameState): GameAction => {
        const given = !then && next ? ({ ...next, promptId: activePrompt(s)!.id } as GameAction) : ai.answer(s);
        then ??= given;
        return given;
      };
      const end = playout(view, 'runner', first, { ...ai, answer }, [], ends, 'rule', over);
      return { end, ran: !!ends.ran, then };
    };
    const today = play(own);
    if (today.ran || today.end === -Infinity) return own;
    // Which to play out: an answer is looked for that opens a run this turn, so a program's first turn counts (runAhead)
    const ranked = picks.map(pick => ({ pick, worth: over() ? -Infinity : withPricing({ runAhead: true }, () => evaluate(pick.board, 'runner')) })).sort((a, b) => b.worth - a.worth);
    const isOwn = ({ first, next }: Pick) => JSON.stringify(first) === JSON.stringify(own) && (!next || JSON.stringify(next.answer) === JSON.stringify(today.then));
    let best: { pick: Pick | null; end: number; ran: boolean } = { pick: null, ...today };
    for (const { pick } of ranked.slice(0, PLANNER.candidates)) {
      if (isOwn(pick)) continue;
      const line = play(pick.first, pick.next?.answer);
      if (line.end > best.end) best = { pick, ...line };
    }
    if (over() || !best.pick || !best.ran || !isLegalAction(state, best.pick.first)) return own;
    if (best.pick.next) memory.search = best.pick.next;
    return best.pick.first;
  });
}

/* R-533 measurement (never merges): every answer of the search played out, no work cap, and where each way of ordering them puts the best */
export const shortRows: unknown[] = [];
function measure(state: GameState, view: GameState, prompt: Sourced, own: GameAction, ai: PlannerAI): void {
  const cap = PLANNER.workCap.runner;
  PLANNER.workCap.runner = Infinity;
  const no = () => false;
  try {
    const t0 = performance.now();
    const picks = picksOf(view, prompt, ai.known, no);
    const row: Record<string, unknown> = { card: cardDef(findCardAnywhere(state, prompt.source.instanceId) ?? ({ cardCode: prompt.source.cardCode } as never))?.title, t: state.turnNumber, clicks: state.runner.clicks, picks: picks.length };
    if (picks.length < 2) return void (row.how = 'few');
    shortRows.push(row);
    withPricing({ frozen: true, decisionSeed: decisionSeedFor(state, 'runner') }, () => {
      const play = (first: GameAction, next?: GameAction) => {
        const ends: { ran?: string } = {};
        let then: GameAction | undefined;
        const answer = (s: GameState): GameAction => {
          const given = !then && next ? ({ ...next, promptId: activePrompt(s)!.id } as GameAction) : ai.answer(s);
          then ??= given;
          return given;
        };
        const end = playout(view, 'runner', first, { ...ai, answer }, [], ends, 'rule', no);
        return { end, ran: !!ends.ran, then };
      };
      const today = play(own);
      if (today.ran || today.end === -Infinity) return void (row.how = 'own runs');
      row.how = 'asked';
      row.own = today.end;
      const isOwn = ({ first, next }: Pick) => JSON.stringify(first) === JSON.stringify(own) && (!next || JSON.stringify(next.answer) === JSON.stringify(today.then));
      const name = (ids: readonly string[]) => ids.map(i => cardDef(findCardAnywhere(view, i)!)?.title).join('+');
      const ms: Record<string, number> = { gen: performance.now() - t0 };
      const timed = (key: string, f: (p: Pick) => number) => { const t = performance.now(), v = picks.map(f); ms[key] = performance.now() - t; return v; };
      const fix = timed('fix', p => evaluate(p.board, 'runner'));
      const field = timed('F', p => withPricing({ runAhead: true }, () => evaluate(p.board, 'runner')));
      const run = timed('A', p => (p.board.winner || p.board.runner.clicks <= 0 || activePrompt(p.board) || p.board.activeRun ? 0 : Math.max(0, ...Object.keys(p.board.corp.servers).map(id => runnerPorts.runWorth(p.board, id, { memory: ai.known })))));
      const by = (v: number[]) => picks.map((_, i) => i).sort((a, b) => v[b] - v[a]);
      const brought = (p: Pick) => [...answerNames(prompt, p.first)].map(i => findCardAnywhere(view, i)?.cardCode).join('+');
      const seen = new Set<string>(), first: number[] = [], rest: number[] = [];
      for (const i of by(fix)) (seen.has(brought(picks[i])) ? rest : (seen.add(brought(picks[i])), first)).push(i);
      const t1 = performance.now();
      const lines = picks.map(p => (isOwn(p) ? { end: today.end, ran: false } : play(p.first, p.next?.answer)));
      ms.play = performance.now() - t1;
      const orders: Record<string, number[]> = { fix: by(fix), F: by(field), A: by(fix.map((x, i) => x + run[i])), B: [...first, ...rest], all: picks.map((_, i) => i) };
      const what = (i: number) => (i < 0 ? 'own' : name([...answerNames(prompt, picks[i].first)]) + '/' + name([...((picks[i].first as { choice?: { trashFirst?: string[] } }).choice?.trashFirst ?? []), ...(((picks[i].next?.answer as { choice?: { cardInstanceIds?: string[] } })?.choice?.cardInstanceIds) ?? [])]));
      row.forms = Object.fromEntries(Object.entries(orders).map(([key, order]) => {
        let best = { i: -1, end: today.end, ran: false };
        for (const i of key === 'all' ? order : order.slice(0, PLANNER.candidates)) if (!isOwn(picks[i]) && lines[i].end > best.end) best = { i, ...lines[i] };
        const i = best.ran ? best.i : -1;
        return [key, { i, end: i < 0 ? today.end : best.end, what: what(i) }];
      }));
      const ran = picks.map((_, i) => i).filter(i => lines[i].ran && lines[i].end > today.end).sort((a, b) => lines[b].end - lines[a].end);
      row.bestRun = ran.length ? { end: lines[ran[0]].end, what: what(ran[0]), at: Object.fromEntries(Object.entries(orders).map(([k, o]) => [k, o.indexOf(ran[0])])) } : null;
      row.ms = Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v)]));
    });
  } finally {
    PLANNER.workCap.runner = cap;
  }
}
