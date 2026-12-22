import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { answerPrompt, chainStats } from '../src/ai/prompts';
import { simulate } from '../src/ai/promptOutcome';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Issue #92 (Poétrï with two Cohort Guidance Programs against Hiram, beta c334644): the Corp drew R&D 13 -> 0 over turns
 * 14-16 and lost to the mandatory draw (rules 5.6.1d-e, 1.7.2c). F237: Cohort's mode is priced past its HQ pick (the 2
 * credits, the draw, R&D after). On turns 14-16 the priced mode never draws: 'flip' (an advancement counter) beats the
 * swap, whose own HQ pick was trashing agendas there. And no ask runs past the chain's budget, whose one-step rescore ties
 * the options and took 'trash' by list order (the flip pick is not followed into its placement: followChain's `uses`).
 */
/** The boards of a report's Cohort asks at `step` from turn `from` on (default: #92's mode on turns 14-16), as the game reached them. */
const cohortBoards = (from = 14, step = 'mode', game = 92): GameState[] => {
  // #92's moves past 209 no longer replay: the Runner discarded Steelskin Scarring with Aniccam installed and the engine
  // of the day drew from both, which a discard doesn't trigger (rules 1.19.3). Its Cohort asks from turn 12 on (mode and
  // hq) are kept as that engine reached them.
  if (game === 92 && from >= 12) {
    const kept: GameState[] = JSON.parse(readFileSync(new URL('./fixtures/cohort-report-92-boards.json', import.meta.url), 'utf8'));
    return kept.filter(s => {
      const p = s.pendingPrompts[0];
      return s.turnNumber >= from && p && 'source' in p && p.source.step === step;
    });
  }
  const report = JSON.parse(readFileSync(new URL(`./fixtures/human-games/report-${game}.json`, import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const out: GameState[] = [];
  for (const m of report.moves as GameAction[]) {
    const p = s.pendingPrompts[0];
    if (s.turnNumber >= from && p && 'source' in p && p.source.cardCode === '34108' && p.source.step === step) out.push(structuredClone(s));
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

  // Six full Corp decisions on late deck-out boards (board 3 alone ~10 s): 12-13 s alone on beta 44daf5d6, 16-17 s on the
  // Corp gameplan branch (the same 105k steal reads over the same 36k boards, each ~3.7x the work since the run gate reads
  // the Runner's view of the ice, plus the order's offered installs), so 20 s timed out under full-suite load
  // About 24 s alone (beta 77bc949c and 1d2cd902 alike); 51 s on a busy CI runner (run 50538775666): the limit leaves room for that
  it('the agent on its own dealt view (corpDecisionView, rule 10.2.2a): no draw', { timeout: 90_000 }, () => {
    const picks = boards.map(s => optionOf(new SimpleCorpAI().chooseAction(structuredClone(s))));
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

  it("HQ of agendas only: no 'trash' (Jeff's Archives rule)", () => {
    // HQ cut to its agendas, the other cards to the bottom of R&D: #23 T11 (one agenda left) swapped it for the draw
    // before the rule; #92 T12-T13, where the priced mode swaps
    const asks = [...cohortBoards(11, 'mode', 23).filter(s => s.turnNumber === 11), ...cohortBoards(12).filter(s => s.turnNumber < 14)].filter(s => s.corp.hq.some(agenda));
    expect(asks.length).toBe(4);
    for (const s of asks) {
      const v = structuredClone(s);
      v.corp.rd.push(...v.corp.hq.filter(c => !agenda(c)));
      v.corp.hq = v.corp.hq.filter(agenda);
      expect(optionOf(answerPrompt(v, 'corp'))).not.toBe('trash');
    }
  });

  // A guard: the score already keeps agendas here (40 picks over #23, #25, #92, #93 kept them, listed first or not)
  it('the HQ pick trashes no agenda while another card can go, agendas listed first (Jeff\'s Archives rule)', () => {
    const asks = cohortBoards(12, 'hq').filter(s => s.corp.hq.some(agenda) && s.corp.hq.some(c => !agenda(c)));
    expect(asks.length).toBeGreaterThan(0);
    for (const s of asks) {
      const v = structuredClone(s);
      v.corp.hq.sort((a, b) => Number(agenda(b)) - Number(agenda(a)));
      const p = v.pendingPrompts[0];
      if (p.kind === 'effect_cards') p.candidateIds = v.corp.hq.map(c => c.instanceId);
      const a = answerPrompt(v, 'corp');
      const ids = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : [];
      expect(ids.map(id => v.corp.hq.find(c => c.instanceId === id)!).filter(agenda).map(c => c.cardCode)).toEqual([]);
    }
  });
});
