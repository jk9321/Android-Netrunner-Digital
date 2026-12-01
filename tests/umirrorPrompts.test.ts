import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { activePrompt, cardDef, GameState, isLegalAction } from '../src/core';
import { giveCard, installCorpForTest, newGame, passTurn, setIdentity } from './helpers';

/**
 * Untangle U-M commit 5 (brief untangle/briefs/u-mirror-count.md rev 2 item 5): the Corp's prompt blocks D6, D7, D10,
 * D12 and D20. D7 (Synapse Global) is pinned in tests/synapseFreeInstall.test.ts; D10 (Epiphany Analytica) went with
 * no pin (the chain answers, as for the quiet blocks: tests/umirrorQuiet.test.ts).
 */
const corpAnswer = (s: GameState) => answerPrompt(structuredClone(s), 'corp', undefined, true);
const offWith = <X>(name: string, f: () => X): X => {
  const was = tuning.plan;
  try {
    applyPlanOff(name);
    return f();
  } finally {
    tuning.plan = was;
  }
};
const choiceOf = (a: ReturnType<typeof answerPrompt>) => (a.type === 'RESOLVE_PROMPT' ? a.choice : null);

describe('U-M D12: the Corp discards down to hand size through the chain (rules 4.3.6)', () => {
  // A 10-card HQ down to 5 has 252 answers, over the chain's cap: built one card at a time (greedyDiscard), either side's
  it('ten cards down to five keeps the agendas', () => {
    const s = newGame(7);
    s.corp.rd.push(...s.corp.hq.splice(0));
    const agendas = ['30069', '30067'].map(code => giveCard(s, 'corp', code));
    while (s.corp.hq.length < 10) s.corp.hq.push(s.corp.rd.splice(s.corp.rd.findIndex(c => cardDef(c).type_code !== 'agenda'), 1)[0]);
    s.pendingPrompts = [{ id: 'prompt-900', kind: 'discard', side: 'corp', message: 'Discard down to hand size.', cards: [], count: 5 }] as never;
    const a = corpAnswer(s);
    expect(isLegalAction(s, a)).toBe(true);
    const ids = choiceOf(a)?.kind === 'discard' ? (choiceOf(a) as { cardInstanceIds: string[] }).cardInstanceIds : [];
    expect(ids).toHaveLength(5);
    expect(ids.filter(id => agendas.includes(id))).toEqual([]);
  });
});

describe('U-M D6: Cohort Guidance Program, an L-48 debt (plan.corpDebts.cohortTrash)', () => {
  // NRDB deal 1681 turn 8 (step 0's first fire; umirror/d6-trace.md): HQ B-1001 and Proprionegation, 16 credits. The
  // chain stops at the HQ pick, before the 2 credits and the draw, and scores 'trash' -2.97 against 'no' -1.17; the
  // followed 'trash' is +0.90
  const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/umirror/cohort-1681-t8.json', import.meta.url), 'utf8'));
  it('on: trash', () => {
    expect(choiceOf(corpAnswer(board()))).toEqual({ kind: 'effect_choice', optionId: 'trash' });
  });
  it('off, the chain answers: no (the misprice the debt covers)', () => {
    expect(offWith('corpDebts.cohortTrash', () => choiceOf(corpAnswer(board())))).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });
});

describe('U-M D20: PT Untaian, an L-48 debt (plan.corpDebts.untaianPick)', () => {
  // The trap's counter is worth its placed counter (placedCounterWorth), which the board value does not hold
  const board = () => {
    let s = newGame();
    setIdentity(s, 'corp', '35047');
    s.corp.rd.push(...s.corp.hq.splice(0));
    const trap = installCorpForTest(s, '30045', 'remote1'); // Urtica Cipher
    s.corp.credits = 5;
    s = passTurn(s);
    const p = activePrompt(s);
    expect(p?.kind === 'effect_cards' && p.source.cardCode === '35047').toBe(true);
    return { s, trap };
  };
  it('on: the counter goes on the trap', () => {
    const { s, trap } = board();
    expect(choiceOf(corpAnswer(s))).toEqual({ kind: 'effect_cards', cardInstanceIds: [trap] });
  });
  it('off, the chain answers with a legal answer', () => {
    const { s } = board();
    const a = offWith('corpDebts.untaianPick', () => corpAnswer(s));
    expect(isLegalAction(s, a)).toBe(true);
  });
});
