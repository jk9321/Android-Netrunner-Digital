import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, actingSide, createInitialGameState, executeAction, getLegalActions, isLegalAction } from '../src/core';
import { answerPrompt, illegalAnswerStats } from '../src/ai/prompts';
import { deckGameSetup } from '../src/data/decks';
import { FUZZ_CORPS, FUZZ_RUNNERS, pairing } from '../scripts/engine-fuzz-check';
import { cont, installCorpForTest, newGame, run, startRunnerTurn } from './helpers';

/**
 * X-04b (2026-11-29): the AI never answers a prompt with an option it cannot pay.
 * Rules 1.16.1 (v26.03): "If a player cannot pay the full cost of an action or ability all at once with cards and counters
 * they control, they cannot use the effect associated with that cost." Rules 1.16.11 (nested costs), 6.9.4g (Manegarm triggers on approach).
 * Since X-04 (main 51173bd) a choice option carries its cost (`needs`) and the engine refuses one that can no longer be
 * paid, but `prompt.options` still lists it: two Manegarm Skunkworks ask together, and paying the first toll can leave
 * too little for the second. The Runner's Manegarm answer picked from `prompt.options` by cost only, so the live game
 * stopped at "Computer stuck" (src/ui/table.ts returns 'illegal'). Each pin below failed on main 04467f4.
 */
const MANEGARM = '30042';
const OFFWORLD = '30067'; // Offworld Office, an agenda: the server is worth a toll

const effect = (s: GameState, optionId: string): GameAction => {
  const p = activePrompt(s)!;
  return { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'effect_choice', optionId } };
};
const optionOf = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined);

/** Manegarm Skunkworks (one or two copies, rezzed) and an agenda in remote-1; the Runner approaches it. */
function manegarmBoard(copies: number, clicks: number, credits: number): GameState {
  let s = newGame();
  for (let i = 0; i < copies; i++) installCorpForTest(s, MANEGARM, 'remote-1', true);
  installCorpForTest(s, OFFWORLD, 'remote-1');
  startRunnerTurn(s);
  s.runner.clicks = clicks;
  s.runner.credits = credits;
  s = cont(run(s, 'remote-1'));
  const p = activePrompt(s);
  expect(p?.kind === 'effect_choice' && p.source.cardCode).toBe(MANEGARM);
  return s;
}

/** The probe's board: two copies, 3 clicks (2 after the run's), the first toll paid with clicks. */
function secondToll(credits: number): GameState {
  const s = manegarmBoard(2, 3, credits);
  expect(optionOf(answerPrompt(s, 'runner'))).toBe('clicks');
  const after = executeAction(s, effect(s, 'clicks'));
  expect(after.runner.clicks).toBe(0);
  const p = activePrompt(after);
  expect(p?.kind === 'effect_choice' && p.source.cardCode).toBe(MANEGARM);
  return after;
}

describe('X-04b: the Runner answers a Manegarm toll only with a way it can pay (rules 1.16.1)', () => {
  for (const credits of [5, 10]) {
    it(`two copies, first toll paid with clicks, $${credits}: the second is paid in credits and the run goes on`, () => {
      const s = secondToll(credits);
      // The second copy still lists "Spend 2 clicks" (asked before the first was paid); the Runner has 0 clicks
      expect(activePrompt(s)!.kind === 'effect_choice' && (activePrompt(s) as { options: { id: string }[] }).options.map(o => o.id)).toEqual(['clicks', 'pay', 'end']);
      const a = answerPrompt(s, 'runner');
      expect(isLegalAction(s, a)).toBe(true);
      expect(optionOf(a)).toBe('pay');
      const after = executeAction(s, a);
      expect(after.runner.credits).toBe(credits - 5);
      expect(after.activeRun).not.toBeNull();
    });
  }

  it('two copies, first toll paid with clicks, $0: the second can only end the run', () => {
    const s = secondToll(0);
    const a = answerPrompt(s, 'runner');
    expect(isLegalAction(s, a)).toBe(true);
    expect(optionOf(a)).toBe('end');
    expect(executeAction(s, a).activeRun).toBeNull();
  });

  it('one copy, clicks way cheaper but only 1 click left when answered: pays in credits', () => {
    // One copy lists "Spend 2 clicks" only with 2 clicks at the ask; a click spent between the ask and the answer (a
    // second approach prompt) leaves 1: edited on a copy here, as nothing in the card pool spends one there today
    const asked = manegarmBoard(1, 3, 10);
    expect(optionOf(answerPrompt(asked, 'runner'))).toBe('clicks');
    const s = structuredClone(asked);
    s.runner.clicks = 1;
    const a = answerPrompt(s, 'runner');
    expect(isLegalAction(s, a)).toBe(true);
    expect(optionOf(a)).toBe('pay');
  });

  it('every clicks and credits on one and two copies: both tolls are answered legally', () => {
    for (const copies of [1, 2])
      for (let clicks = 1; clicks <= 4; clicks++)
        for (let credits = 0; credits <= 11; credits++) {
          let s = manegarmBoard(copies, clicks, credits);
          for (let i = 0; i < copies && activePrompt(s)?.side === 'runner'; i++) {
            const a = answerPrompt(s, 'runner');
            expect(isLegalAction(s, a), `${copies} copies, ${clicks} clicks, $${credits}, toll ${i + 1}: ${optionOf(a)}`).toBe(true);
            s = executeAction(s, a);
          }
        }
  });
});

/**
 * The answer chain on every prompt of a seeded set of games (both sides): random legal play on every fuzzer deck (so
 * every prompt kind comes up), and at each prompt `answerPrompt` for the side that answers it must be legal. The safety
 * net (prompts.ts legalAnswer) is counted: how often a per-card answer was illegal and replaced.
 */
describe('X-04b: answerPrompt returns a legal action on every prompt of seeded games', () => {
  it('both sides, every fuzzer deck', () => {
    const GAMES = Math.max(FUZZ_CORPS.length, FUZZ_RUNNERS.length);
    const illegal: string[] = [];
    let asked = 0;
    illegalAnswerStats.on = true;
    illegalAnswerStats.replaced = 0;
    try {
      for (let g = 0; g < GAMES; g++) {
        const { corp, runner } = pairing(g);
        let state = createInitialGameState(deckGameSetup(500 + g, corp, runner));
        let rand = 500 + g;
        const next = () => (rand = (rand * 1103515245 + 12345) % 2147483648) / 2147483648;
        for (let step = 0; step < 90 && !state.winner; step++) {
          const side = actingSide(state);
          if (!side) break;
          const prompt = activePrompt(state);
          if (prompt?.side === side) {
            asked++;
            const a = answerPrompt(state, side);
            if (!isLegalAction(state, a)) illegal.push(`game ${g} step ${step}: ${side} ${prompt.kind} ${JSON.stringify(a.type === 'RESOLVE_PROMPT' ? a.choice : a)}`);
          }
          const actions = getLegalActions(state, side);
          if (actions.length === 0) break;
          state = executeAction(state, actions[Math.floor(next() * actions.length)]);
        }
      }
    } finally {
      illegalAnswerStats.on = false;
    }
    expect(illegal).toEqual([]);
    expect(asked).toBeGreaterThan(100);
    console.log(`X-04b seeded games: ${asked} prompts answered, ${illegalAnswerStats.replaced} illegal answers replaced by the safety net`);
  }, 120_000);
});
