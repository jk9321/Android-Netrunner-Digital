import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { answerPrompt, chainStats } from '../src/ai/prompts';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Issue #92 (Poétrï with two Cohort Guidance Programs against Hiram, beta c334644): the Corp drew R&D 13 -> 0 over turns
 * 14-16 and lost to the mandatory draw (rules 5.6.1d-e, 1.7.2c). F237: Cohort's mode is priced past its HQ pick (the 2
 * credits, the draw, R&D after). On turns 14-16 the priced mode never draws: 'flip' (an advancement counter) beats the
 * swap, whose own HQ pick was trashing agendas there. And no ask runs past the chain's budget, whose one-step rescore ties
 * the options and took 'trash' by list order (the flip pick is not followed into its placement: followChain's `uses`).
 */
const cohortAsks = (): { turn: number; rd: number; answer: string | undefined; capped: number }[] => {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-92.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const out: { turn: number; rd: number; answer: string | undefined; capped: number }[] = [];
  for (const m of report.moves as GameAction[]) {
    const p = s.pendingPrompts[0];
    if (s.turnNumber >= 14 && p?.kind === 'effect_choice' && p.source.cardCode === '34108' && p.source.step === 'mode') {
      chainStats.capped.clear();
      chainStats.on = true;
      try {
        const a = answerPrompt(structuredClone(s), 'corp', undefined);
        const capped = [...chainStats.capped.values()].reduce((x, y) => x + y, 0);
        out.push({ turn: s.turnNumber, rd: s.corp.rd.length, answer: a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined, capped });
      } finally {
        chainStats.on = false;
      }
    }
    s = executeAction(s, m);
  }
  return out;
};

describe('Cohort Guidance stops drawing as R&D runs out (issue #92, F237)', () => {
  it('turns 14-16: no draw, no capped chain', () => {
    const asks = cohortAsks();
    expect(asks.length).toBe(6);
    expect(asks.filter(x => x.answer === 'trash')).toEqual([]);
    expect(asks.filter(x => x.capped > 0)).toEqual([]);
  });
});
