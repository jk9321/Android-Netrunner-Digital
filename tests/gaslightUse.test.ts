/**
 * Gaslight (33114): "When your turn begins, you may trash this asset. If you do, search R&D for an operation and reveal
 * it. (Shuffle R&D after searching it.) Add that operation to HQ." Brief netrunner-ai/fixes/parhelion-corp/brief.md rev 1
 * item 5 (red team 2026-12-04 #11; 2026-12-05 #6): the "use" yes/no names no card but opens the search, so followChain
 * follows it (CardAI.chainUse, the Dividends predicate widened) and "use" is judged after the search answer, its seen
 * arrival priced on the same footing as "no". Rules 8.7.2 (searching), 4.2.2 with 4.4.6c (the Corp knows its R&D's
 * contents as its deck list less its known zones; the search prompt lists them).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import '../src/ai';
import { activePrompt, cardDef, createCardInstance, executeAction, GameState, PromptChoice } from '../src/core';
import { installCorpForTest, newGame, passTurn } from './helpers';

const GASLIGHT = '33114', HEDGE_FUND = '30075', HYPOXIA = '33101';

/** The Corp's answer to Gaslight's "use" at its next turn start, with R&D's operations set by `ops` (codes; [] = none). */
function gaslightAnswer(ops: string[]): { use?: PromptChoice; search?: string[] } {
  let s: GameState = newGame(3);
  installCorpForTest(s, GASLIGHT, 'remote1', true);
  s.corp.rd = s.corp.rd.filter(c => cardDef(c).type_code !== 'operation');
  for (const code of ops) s.corp.rd.push(createCardInstance(s, code));
  s = passTurn(passTurn(s)); // the Corp's next turn begins
  const corp = new SimpleCorpAI();
  const out: { use?: PromptChoice; search?: string[] } = {};
  for (let i = 0; i < 12; i++) {
    const p = activePrompt(s);
    const source = p && 'source' in p ? p.source : undefined;
    if (!p && s.activePlayer === 'corp' && s.turnStep === null) break;
    const a = corp.chooseAction(structuredClone(s));
    if (source?.cardCode === GASLIGHT && a.type === 'RESOLVE_PROMPT') {
      if (source.step === 'use') out.use = a.choice;
      if (source.step === 'search' && a.choice.kind === 'effect_cards') out.search = a.choice.cardInstanceIds.map(id => cardDef(s.corp.rd.find(c => c.instanceId === id)!).title);
    }
    s = executeAction(s, a);
  }
  return out;
}

describe('Gaslight: the use is judged after its search', () => {
  it('R&D with Hedge Fund (and 7 ice): no, the draws the deck already brings are worth more than the fetch', () => {
    // Triage V (value-caused): the Corp prices an ice in R&D installed where its order would put it, with its share of the
    // money (handValues.ts deckPlayedWorth), so a draw from this R&D is worth about 2.01 (1.19 when R&D ice sat at the
    // floor). Hedge Fund fetched to HQ (held 2.80) then adds less than trashing Gaslight costs, and the use is declined.
    // The use is still judged after its search (the no-operation case below)
    const got = gaslightAnswer([HEDGE_FUND]);
    expect(got.use).toEqual({ kind: 'effect_choice', optionId: 'no' });
    expect(got.search).toBeUndefined();
  });

  it('R&D with no operation: no', () => {
    expect(gaslightAnswer([]).use).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });

  it("R&D's only operation is worth less held than the asset kept (Hypoxia, the Runner untagged): no", () => {
    expect(gaslightAnswer([HYPOXIA]).use).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });
});
