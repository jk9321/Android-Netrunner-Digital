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
import { createAgent } from '../src/ai';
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
  const corp = createAgent('corp');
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
  it('R&D with Hedge Fund: use, and the search finds an operation', () => {
    const got = gaslightAnswer([HEDGE_FUND]);
    expect(got.use).toEqual({ kind: 'effect_choice', optionId: 'yes' });
    expect(got.search).toEqual(['Hedge Fund']);
  });

  it('R&D with no operation: no', () => {
    expect(gaslightAnswer([]).use).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });

  it("R&D's only operation is worth less held than the asset kept (Hypoxia, the Runner untagged): no", () => {
    expect(gaslightAnswer([HYPOXIA]).use).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });
});
