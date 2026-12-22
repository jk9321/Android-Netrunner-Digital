import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, cardDef, executeAction, findCardAnywhere } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { inDecision } from './helpers/pricing';
import { scoreNowPlan, winNowAction } from '../src/ai/winNow';

/*
 * The score-this-turn search on lines that shuffle cards into R&D (Moon Pool: trade up to 2 agendas from HQ for advancement
 * counters). Rules: 1.17.3a (an agenda whose counters reach its requirement may be scored), 1.17.2 (7 points win), 10.2.2a and
 * 4.2.2 (R&D's cards and their order are hidden from both players).
 */

const board = (id: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f336-${id}.json`, import.meta.url), 'utf8'));
const title = (s: GameState, id: string) => cardDef(findCardAnywhere(s, id)!).title;
const isAgenda = (s: GameState, id: string) => cardDef(findCardAnywhere(s, id)!).type_code === 'agenda';

/** The rules' own play (no look-ahead: a win or score line is a reflex) to the end of the Corp's turn, with the agendas it traded. */
function playTurn(start: GameState): { end: GameState; traded: number } {
  const ai = new SimpleCorpAI({ search: false });
  let s = start;
  let traded = 0;
  for (let i = 0; i < 40 && !s.winner && s.activePlayer === 'corp' && s.turnNumber === start.turnNumber; i++) {
    const prompt = activePrompt(s);
    if (prompt && prompt.side !== 'corp') break;
    const a = ai.chooseAction(s);
    if (a.type === 'END_TURN') break;
    if (prompt?.kind === 'effect_cards' && prompt.source.step === 'reveal' && a.type === 'RESOLVE_PROMPT') {
      const ids = (a.choice as { cardInstanceIds: string[] }).cardInstanceIds;
      traded += ids.filter(id => isAgenda(s, id)).length;
    }
    s = executeAction(s, a);
  }
  return { end: s, traded };
}

describe('the score-this-turn search trades agendas for counters (Moon Pool)', () => {
  // Seed, turn and move of recorded Standard games. `agendas`: in HQ at the start, none installed or in Archives.
  it.each([
    ['700782-221', 'T11: the Hub with one agenda traded is the 7th point', 2, 1, true],
    ['702582-202', "T9: Kingmaking and the 1-point agenda it adds from 4 points", 5, 3, true],
    ['702357-216', 'T10: Moon Pool still in HQ', 3, 1, true],
    ['700109-68', 'T4: three agendas, one scored and two back in R&D', 3, 2, false],
    ['701024-102', 'T7: exactly two agendas', 2, 2, false],
    ['702599-109', 'T7: exactly two agendas', 2, 1, false],
    ['700357-74', 'T5: Kingmaking and the Hub it adds', 5, 3, false],
  ])('%s %s', { timeout: 60_000 }, (id, _what, agendas, points, wins) => {
    const s = board(id);
    expect(s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length).toBe(agendas);
    const { end } = playTurn(s);
    expect(end.corp.score - s.corp.score).toBeGreaterThanOrEqual(points);
    expect(end.winner === 'corp').toBe(wins);
  });

  it('trades one agenda where one counter is enough', { timeout: 60_000 }, () => {
    expect(playTurn(board('701024-102')).traded).toBe(1);
    expect(playTurn(board('700782-221')).traded).toBe(1);
  });

  it('leaves one point more for one agenda traded alone, unless it wins', { timeout: 60_000 }, () => {
    // T5: Moon Pool, its rez and 5 credits for Oracle Thinktank's point, Superconducting Hub back into R&D
    const s = board('700338-94');
    expect(inDecision(s, 'corp', () => scoreNowPlan(s))).toBeNull();
    // The same trade for the 7th point
    const last = board('700782-221');
    expect(inDecision(last, 'corp', () => scoreNowPlan(last))).toBeNull();
    expect(inDecision(last, 'corp', () => winNowAction(last))).toBeTruthy();
  });

  it("R&D's order and its cards change no answer (10.2.2a): the search sees neither", { timeout: 60_000 }, () => {
    const answers = (s: GameState): (GameAction | null | undefined)[] => [inDecision(s, 'corp', () => winNowAction(s)), inDecision(s, 'corp', () => scoreNowPlan(s))?.first];
    for (const id of ['700782-221', '701024-102', '700357-74']) {
      const s = board(id);
      const want = answers(s);
      expect(want[0] ?? want[1]).toBeTruthy();
      const turned = structuredClone(s);
      turned.corp.rd.reverse();
      expect(answers(turned)).toEqual(want);
      const swapped = structuredClone(s);
      for (const c of swapped.corp.rd) c.cardCode = '30075'; // Hedge Fund
      expect(answers(swapped)).toEqual(want);
    }
  });

  it('leaves the card alone on a turn with one agenda in all', () => {
    const s = board('701024-102');
    const agenda = s.corp.hq.find(c => cardDef(c).type_code === 'agenda')!;
    s.corp.hq = s.corp.hq.filter(c => c === agenda || cardDef(c).type_code !== 'agenda');
    const first = inDecision(s, 'corp', () => scoreNowPlan(s))?.first;
    expect(first?.type === 'REZ_CARD' && title(s, first.cardInstanceId)).not.toBe('Moon Pool');
  });
});
