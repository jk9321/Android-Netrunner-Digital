/**
 * Counted scoring (spec /mnt/project-files/netrunner-ai/redesign/spec-counted-scoring.md; first written for stage 0b,
 * spec-stage0b.md): the per-game measures a corp-losses batch adds when its PLAN_OFF names plan.scoreNow in either form
 * ("scoreNow" off, "+scoreNow" on). plan.scoreInTwo and its two-turn lines went with the old Corp.
 * Measurement only: the moves are read from GameRunner.apply as plan-measure-record.ts reads them, and nothing the
 * agents see or decide changes.
 *
 * Each game gets `stage0b`: stage 0's turn labels (labelTurn) counted over the Corp's turns, the Corp turn of its first
 * score and scoreNow's own counts (the diagnostics' scoreNow, installed per game).
 */
import { GameAction } from '../src/core';
import { GameRunner } from '../src/ai/playout';
import { Diagnostics, installDiagnostics, newDiagnostics } from '../src/ai/diagnostics';
import { labelTurn, replayGame } from './plan-measure-lib';
import type { DeckList } from '../src/data/decks';

export const measuring = /(^|,)\+?scoreNow(,|$)/.test(process.env.PLAN_OFF ?? '');

let moves: GameAction[] = [];
let agents: object | null = null;
if (measuring) {
  const apply = GameRunner.prototype.apply;
  // Only the game's own runner records: the AI's look-ahead plays its own GameRunners with other agents
  GameRunner.prototype.apply = function (this: GameRunner, action: GameAction) {
    if ((this as unknown as { agents: object }).agents === agents) moves.push(action);
    apply.call(this, action);
  };
}

let diag: Diagnostics = newDiagnostics();
/** Before each game: the agents whose moves to keep, the layers' counts cleared. */
export function startMeasure(pair: object) {
  agents = pair;
  moves = [];
  diag = installDiagnostics();
}

export interface Stage0bGame {
  /** Corp turns replayed, and the stage 0 label of each, counted (score, kill, build, shore, money, mixed). */
  corpTurns: number;
  labels: Record<string, number>;
  /** The Corp turn (1 = its first) that ended with its first point scored, or null. */
  firstScore: number | null;
  /** plan.scoreNow: decisions where its search found a score this turn. */
  nowFound: number;
  /** Of those, decisions where more than one agenda could be scored. */
  nowChoices: number;
  /** False when the replay stopped short of the game's end (a move the engine refused). */
  replayed: boolean;
}

/** After each game: replays the recorded moves into Corp turns and counts the measures. */
export function stage0bMeasure(seed: number, corpDeck: DeckList, runnerDeck: DeckList): Stage0bGame | { error: string } {
  try {
    const found = diag.scoreNow.found;
    const choices = diag.scoreNow.choices;
    const game = replayGame({ config: { seed, corpDeck, runnerDeck, ai: 'both' }, moves });
    const labels: Record<string, number> = {};
    for (const t of game.turns) {
      const { shape } = labelTurn(t);
      labels[shape] = (labels[shape] ?? 0) + 1;
    }
    const first = game.turns.findIndex(t => t.end.corp.score > 0);
    return {
      corpTurns: game.turns.length,
      labels,
      firstScore: first >= 0 ? first + 1 : null,
      nowFound: found,
      nowChoices: choices,
      replayed: !!game.winner,
    };
  } catch (err) {
    return { error: `${err}`.slice(0, 200) };
  }
}
