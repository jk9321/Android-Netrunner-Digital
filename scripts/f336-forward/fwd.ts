/** Plays two answers on one board forward: hidden cards redealt per sample, then both sides by their rules (no search) to the end. */
import { GameAction, GameState, activePrompt, executeAction, isLegalAction } from '../../src/core';
import { GameRunner } from '../../src/ai/playout';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { guessHidden } from '../../src/ai/runnerReply';
import { start } from './common';
export const boardAt = (r: any, at: number) => { let s = start(r); for (let i = 0; i < at; i++) s = executeAction(s, r.moves[i]); return s; };
const fresh = () => ({ corp: new SimpleCorpAI({ search: false }), runner: new HeuristicRunnerAI({ planner: false }) });
/** Win (1/0) for the Corp and points swing after `line` from the redealt board k; line steps no longer legal end the forcing. */
export function playOn(s0: GameState, k: number, line: GameAction[], maxTurns = 40): { win: number; diff: number } {
  let s = guessHidden(s0, k);
  for (const a of line) {
    let b: any = a; const p = activePrompt(s);
    if (a.type === 'RESOLVE_PROMPT' && p) b = { ...a, promptId: p.id };
    if (!isLegalAction(s, b)) break; s = executeAction(s, b);
  }
  const g = new GameRunner(s, fresh() as never, true);
  let n = 0; while (!g.state.winner && n++ < 6000 && g.state.turnNumber < s0.turnNumber + maxTurns) if (!g.step()) break;
  const e = g.state;
  return { win: e.winner === 'corp' ? 1 : e.winner ? 0 : 0.5, diff: e.corp.score - ((e.runner as any).score ?? 0) };
}
export function compare(s0: GameState, A: GameAction[], B: GameAction[], n: number) {
  const d: number[] = []; let a = 0, b = 0;
  for (let k = 0; k < n; k++) { const x = playOn(s0, k, A), y = playOn(s0, k, B); a += x.win; b += y.win; d.push(x.win - y.win); }
  const m = d.reduce((q, x) => q + x, 0) / n; const v = d.reduce((q, x) => q + (x - m) ** 2, 0) / Math.max(1, n - 1);
  return { a: a / n, b: b / n, d: m, se: Math.sqrt(v / n) };
}
