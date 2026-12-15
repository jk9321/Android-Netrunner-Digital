import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { applyPlanOff, tuning } from '../src/ai/synergy';

/**
 * Jeff's playtest #107 T8 (netrunner-ai/playtests/report-107-review.md finding 2; tracker F280): Anoetic Void and
 * Manegarm Skunkworks triggered together on the approach to remote-1 with the Runner at 0 credits and 3 clicks. The
 * Corp chooses which resolves first (rules 9.2.8d). Void first: the Corp pays 2 and trashes 2 cards from HQ to end the
 * run. Manegarm first: the Runner must spend 2 clicks or pay or the run ends, and Void is still there after. The Corp
 * prices each order on the board where both have resolved (src/ai/prompts.ts pricedOrder, answerBoard, plan.orderPriced).
 * Move numbers index the fixture's moves (the board before that move).
 */
interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-107.json', import.meta.url), 'utf8'));

function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

const picked = (s: GameState): string | undefined => {
  const a = createAgent('corp', 'normal').chooseAction(s);
  const p = activePrompt(s) as { options: { id: string; label: string }[] };
  return a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? p.options.find(o => o.id === (a.choice as { optionId: string }).optionId)?.label : undefined;
};

describe('F280: the Corp orders its abilities that triggered together (rules 9.2.8d)', () => {
  it('#107 move 158, the Runner at 0 credits and 3 clicks: Manegarm Skunkworks first', () => {
    const s = replayTo(158);
    expect(s.runner.credits).toBe(0);
    expect((activePrompt(s) as { options: { label: string }[] }).options.map(o => o.label)).toEqual(['Anoetic Void', 'Manegarm Skunkworks']);
    expect(picked(s)).toBe('Manegarm Skunkworks');
  });

  it('plan.orderPriced off: option 0, the engine\'s order (Anoetic Void), as X-05 shipped', () => {
    const s = replayTo(158);
    const was = tuning.plan;
    try {
      applyPlanOff('orderPriced');
      expect(picked(s)).toBe('Anoetic Void');
    } finally {
      tuning.plan = was;
    }
  });
});
