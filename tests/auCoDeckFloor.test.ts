import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Issue #93 (AU Co. against Az McCaffrey, beta 84ae43b): on Corp turn 12 with 1 card in R&D, AU Co.'s turn-start look
 * took the last card and the mandatory draw lost the game (rules 5.6.1d-e, 1.7.2c). The look must leave R&D a card.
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

describe('AU Co. keeps the R&D floor of the mandatory draw (issue #93)', () => {
  it('looks while R&D holds 4 or more, declines at R&D 1', () => {
    const asks = auCoAsks();
    expect(asks.at(-1)).toMatchObject({ rd: 1, answer: 'no' });
    expect(asks.filter(x => x.rd >= 4).every(x => x.answer === 'use')).toBe(true);
    expect(asks.filter(x => x.rd >= 4).length).toBeGreaterThan(2);
  });
  // Known-failing (F236, F237 part B parked): from turn 9 HQ sat at the hand size limit (5) and the look's 2 extra cards
  // were discarded every turn, 3 R&D cards a look. The look still answers 'use' there; it should wait. Priced by the chain
  // the look switched off in self-play (part B: 1.07 -> 0.14 looks a game), so it waits for the value model's clock
  it.fails('waits with HQ at the hand limit (turns 9-11)', () => {
    expect(auCoAsks().filter(x => x.turn >= 9 && x.turn <= 11).map(x => [x.hq, x.answer])).toEqual([
      [5, 'no'],
      [5, 'no'],
      [5, 'no'],
    ]);
  });
});
