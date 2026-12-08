import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Issue #93 (AU Co. against Az McCaffrey, beta 84ae43b): on Corp turn 12 with 1 card in R&D, AU Co.'s turn-start look
 * took the last card and the mandatory draw lost the game (rules 5.6.1d-e, 1.7.2c). The look must leave R&D a card.
 * (The R&D floor stays as an allowed filter on the chain's answer: prompts.ts turnStartDraw.)
 */
const auCoAsks = (): { turn: number; rd: number; hq: number; answer: string | undefined }[] => {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-93.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const out: { turn: number; rd: number; hq: number; answer: string | undefined }[] = [];
  for (const m of report.moves as GameAction[]) {
    const p = s.pendingPrompts[0];
    if (p?.kind === 'effect_choice' && p.source.cardCode === '35046' && p.source.step === 'use') {
      const a = answerPrompt(structuredClone(s), 'corp', undefined);
      out.push({ turn: s.turnNumber, rd: s.corp.rd.length, hq: s.corp.hq.length, answer: a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined });
    }
    s = executeAction(s, m);
  }
  return out;
};

/**
 * F237 part B: the look is the chain's, its 2 counters priced as the 2 cards they bring later (cards/elevation.ts auCoPower).
 * In #93 HQ sat at the hand limit from turn 9 and the extra cards were discarded each turn; priced, the look waits there.
 */
describe('AU Co. keeps the R&D floor of the mandatory draw (issue #93)', () => {
  it('declines at R&D 1', () => {
    expect(auCoAsks().at(-1)).toMatchObject({ rd: 1, answer: 'no' });
  });
  it('declines with HQ at the hand limit (turns 9-11), looks with 1 card in HQ (turn 7, a near tie)', () => {
    const asks = auCoAsks();
    expect(asks.filter(x => x.turn >= 9 && x.turn <= 11).map(x => [x.hq, x.answer])).toEqual([
      [5, 'no'],
      [5, 'no'],
      [5, 'no'],
    ]);
    expect(asks.find(x => x.turn === 7)).toMatchObject({ hq: 1, answer: 'use' });
  });
});
