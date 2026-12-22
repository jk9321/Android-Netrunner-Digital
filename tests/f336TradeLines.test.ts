import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, cardDef, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { installsFromHqOf } from '../src/ai/cards';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { inDecision } from './helpers/pricing';
import { scoreNowPlan, winNowAction } from '../src/ai/winNow';

/*
 * The score-this-turn search on lines that shuffle cards into R&D (Moon Pool: trade up to 2 agendas from HQ for advancement
 * counters) or draw (Top-Down Solutions, Sudden Commandment), the drawn cards left out of the line. Rules: 1.17.3a (an agenda whose counters reach its requirement may be scored), 1.17.2 (7 points win), 10.2.2a and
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

describe('the score-this-turn search plays operations that draw', () => {
  it('Top-Down Solutions installs the Hub, no other agenda, and it is scored (700123 T2)', { timeout: 60_000 }, () => {
    const s = board('700123-11');
    const { end } = playTurn(s);
    expect(end.corp.score).toBe(1);
    // Kingmaking is not left installed beside it
    expect(Object.values(end.corp.servers).flatMap(v => v.root).some(c => cardDef(c).type_code === 'agenda')).toBe(false);
  });

  it('Sudden Commandment buys the click that scores Embedded Reporting (700127 T11)', { timeout: 60_000 }, () => {
    const s = board('700127-188');
    expect(playTurn(s).end.corp.score - s.corp.score).toBe(2);
  });

  it('what R&D holds changes no answer: neither its order nor the cards drawn (10.2.2a)', { timeout: 60_000 }, () => {
    for (const id of ['700123-11', '700127-188']) {
      const s = board(id);
      const want = inDecision(s, 'corp', () => scoreNowPlan(s));
      expect(want?.first).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT' });
      const turned = structuredClone(s);
      turned.corp.rd.reverse();
      expect(inDecision(turned, 'corp', () => scoreNowPlan(turned))).toEqual(want);
      for (const code of ['30075', '35043', '30070']) { // Hedge Fund, Nanomanagement, Superconducting Hub on top
        const swapped = structuredClone(s);
        for (const c of swapped.corp.rd) c.cardCode = code;
        expect(inDecision(swapped, 'corp', () => scoreNowPlan(swapped))).toEqual(want);
      }
    }
  });

  it("the installsFromHq fact is the script's count: Top-Down Solutions asks for that many installs", () => {
    const s = board('700123-11');
    const card = s.corp.hq.find(c => title(s, c.instanceId) === 'Top-Down Solutions')!;
    let b = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: card.instanceId });
    let asked = 0;
    for (let i = 0; i < 10 && activePrompt(b); i++) {
      const p = activePrompt(b)!;
      if (p.kind === 'effect_cards') asked++;
      b = executeAction(b, getLegalActions(b, 'corp').find(a => a.type === 'RESOLVE_PROMPT' && (a.choice.kind !== 'effect_cards' || a.choice.cardInstanceIds.length > 0))!);
    }
    expect(asked).toBe(installsFromHqOf(card.cardCode));
  });
});
