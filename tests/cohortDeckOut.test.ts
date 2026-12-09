import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { HeuristicCorpAI } from '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { answerPrompt, chainStats, simulate } from '../src/ai/prompts';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Issue #92 (Poétrï with two Cohort Guidance Programs against Hiram, beta c334644): the Corp drew R&D 13 -> 0 over turns
 * 14-16 and lost to the mandatory draw (rules 5.6.1d-e, 1.7.2c). F237: Cohort's mode is priced past its HQ pick (the 2
 * credits, the draw, R&D after). On turns 14-16 the priced mode never draws: 'flip' (an advancement counter) beats the
 * swap, whose own HQ pick was trashing agendas there. And no ask runs past the chain's budget, whose one-step rescore ties
 * the options and took 'trash' by list order (the flip pick is not followed into its placement: followChain's `uses`).
 */
/** The boards of the Cohort mode asks on turns 14-16 of #92, as the game reached them. */
const cohortBoards = (): GameState[] => {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-92.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const out: GameState[] = [];
  for (const m of report.moves as GameAction[]) {
    const p = s.pendingPrompts[0];
    if (s.turnNumber >= 14 && p?.kind === 'effect_choice' && p.source.cardCode === '34108' && p.source.step === 'mode') out.push(structuredClone(s));
    s = executeAction(s, m);
  }
  return out;
};
const boards = cohortBoards();
const optionOf = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined);
const cohortAsks = (): { turn: number; rd: number; answer: string | undefined; capped: number }[] =>
  boards.map(s => {
    chainStats.capped.clear();
    chainStats.on = true;
    try {
      const a = answerPrompt(structuredClone(s), 'corp', undefined);
      const capped = [...chainStats.capped.values()].reduce((x, y) => x + y, 0);
      return { turn: s.turnNumber, rd: s.corp.rd.length, answer: optionOf(a), capped };
    } finally {
      chainStats.on = false;
    }
  });
const agenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
/** The board with facedown Archives' first agenda moved to the front (the flip pick's first candidate). */
const agendaFirst = (s: GameState): GameState => {
  const v = structuredClone(s);
  const i = v.corp.archives.faceDown.findIndex(agenda);
  v.corp.archives.faceDown.unshift(...v.corp.archives.faceDown.splice(i, 1));
  return v;
};
/** Cohort's whole answer on `s`: the mode and the questions it opens (the HQ or Archives card, the counter). */
const cohortLine = (s: GameState): GameState => {
  let v = s;
  for (let k = 0; k < 4 && v.pendingPrompts[0]?.side === 'corp' && 'source' in v.pendingPrompts[0] && v.pendingPrompts[0].source.cardCode === '34108'; k++) {
    const at = v;
    v = simulate(at, inDecision(at, 'corp', () => answerPrompt(at, 'corp')))!;
  }
  return v;
};

describe('Cohort Guidance stops drawing as R&D runs out (issue #92, F237)', () => {
  it('turns 14-16: no draw, no capped chain', () => {
    const asks = cohortAsks();
    expect(asks.length).toBe(6);
    expect(asks.filter(x => x.answer === 'trash')).toEqual([]);
    expect(asks.filter(x => x.capped > 0)).toEqual([]);
  });

  it('the agent on its own dealt view (corpDecisionView, rule 10.2.2a): no draw', () => {
    const picks = boards.map(s => optionOf(new HeuristicCorpAI().chooseAction(structuredClone(s))));
    expect(picks.length).toBe(6);
    expect(picks.filter(x => x === 'trash')).toEqual([]);
  });

  it('an agenda first in facedown Archives stays facedown (Jeff\'s Archives rule; F239 owns its price)', () => {
    const asks = boards.filter(s => s.corp.archives.faceDown.some(agenda));
    expect(asks.length).toBeGreaterThan(0);
    for (const s of asks) expect(cohortLine(agendaFirst(s)).corp.archives.faceUp.filter(agenda).map(c => c.cardCode)).toEqual([]);
  });

  it('only agendas facedown in Archives: no flip', () => {
    for (const s of boards.filter(b => b.corp.archives.faceDown.some(agenda))) {
      const v = structuredClone(s);
      v.corp.archives.faceUp.push(...v.corp.archives.faceDown.filter(c => !agenda(c)));
      v.corp.archives.faceDown = v.corp.archives.faceDown.filter(agenda);
      expect(optionOf(answerPrompt(v, 'corp'))).not.toBe('flip');
    }
  });

  it("a flip worth no more than 'no' answers 'no' (R&D 0: every answer loses at the draw)", () => {
    const empty = boards.filter(s => s.corp.rd.length === 0);
    expect(empty.length).toBe(1);
    expect(optionOf(answerPrompt(structuredClone(empty[0]), 'corp'))).toBe('no');
  });
});
