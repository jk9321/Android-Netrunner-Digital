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
const corpAnswer = (s: GameState) => answerPrompt(structuredClone(s), 'corp', undefined);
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

describe('U-M D6 / F237: Cohort Guidance Program, its mode priced past the HQ pick (CardAI.chainUse)', () => {
  // NRDB deal 1681 turn 8 (umirror/d6-trace.md): HQ B-1001 and Proprionegation, 16 credits. The chain once stopped at the HQ
  // pick, before the 2 credits and the draw (the cohortTrash debt covered it); followed, 'trash' beats 'no'
  const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/umirror/cohort-1681-t8.json', import.meta.url), 'utf8'));
  it('full R&D: trash', () => {
    expect(choiceOf(corpAnswer(board()))).toEqual({ kind: 'effect_choice', optionId: 'trash' });
  });
  it('the debt is gone: naming it throws', () => {
    expect(() => offWith('corpDebts.cohortTrash', () => 0)).toThrow();
  });
  // Issue #92 (Corp turn 16, R&D 1, two Cohort Guidance Programs): the first draw took the last card and the second
  // drew from an empty R&D. A draw that leaves R&D empty before the mandatory draw is never taken (rules 5.6.1d-e, 1.7.2c)
  const withRd = (n: number) => {
    const s = board();
    s.corp.archives.faceUp.push(...s.corp.rd.splice(n));
    return s;
  };
  const trashes = (s: GameState) => choiceOf(corpAnswer(s)) as { optionId: string };
  it('R&D 1 and 0: no draw', () => {
    expect(trashes(withRd(1)).optionId).not.toBe('trash');
    expect(trashes(withRd(0)).optionId).not.toBe('trash');
  });
  // R&D 2 (F237, was 'trash' under the debt's floor): the draw leaves 1, the turn's mandatory draw takes it, and the next
  // turn's mandatory draw loses (rules 1.7.2c), so the priced chain keeps the card (evaluate's deck-out floor on the board
  // after the turn's draw)
  it('R&D 2: no draw', () => {
    expect(trashes(withRd(2)).optionId).not.toBe('trash');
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
