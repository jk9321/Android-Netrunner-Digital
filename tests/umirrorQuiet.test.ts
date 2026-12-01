import { describe, expect, it } from 'vitest';
import '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { activePrompt, createCardInstance, executeAction, GameState, isLegalAction } from '../src/core';
import { answer, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, rezForTest, run, scoreForTest, startRunnerTurn, toCorp, useAbility } from './helpers';

/**
 * Untangle U-M commit 1 (brief untangle/briefs/u-mirror-count.md rev 1 item 1): the quiet prompt blocks of todayAnswer
 * (src/ai/prompts.ts) are deleted, and the chain's scoredAnswer answers. Each fired too rarely in the fire count to
 * judge (C8, D3, D4, D11, D16 never in the pools' decks), and a person's custom deck reaches these cards, so each gets one
 * board: the AI's answer is one the engine takes. No answer is judged here: the look-ahead prices it.
 */
const OFFWORLD = '30067';
const PALISADE = '30072';
const GRUBBER = '36050';

const source = (s: GameState) => {
  const p = activePrompt(s);
  return p && 'source' in p ? p.source : undefined;
};
/** The Corp's answer to the prompt on top, checked legal; the prompt's card and step are the ones the block named. */
function legalAnswer(s: GameState, code: string, step?: string): void {
  expect(source(s)?.cardCode).toBe(code);
  if (step) expect(source(s)?.step).toBe(step);
  const action = answerPrompt(structuredClone(s), 'corp');
  expect(action.type).toBe('RESOLVE_PROMPT');
  expect(isLegalAction(s, action)).toBe(true);
}
function corpTurn(s: GameState): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s.corp.clicks = 3;
}
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
/** Declines prompts until one from this card is first. */
function skipTo(s: GameState, code: string): GameState {
  for (let i = 0; i < 20 && s.pendingPrompts.length > 0 && source(s)?.cardCode !== code; i++) {
    const p = activePrompt(s)!;
    if (p.kind === 'effect_choice') s = keepGoing(answer(s, { kind: 'effect_choice', optionId: p.options.find(o => /^(no|leave|stay|none|end)$/.test(o.id))?.id ?? p.options[p.options.length - 1].id }));
    else if (p.kind === 'effect_cards') s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: p.candidateIds.slice(0, p.min) }));
    else break;
  }
  return s;
}

describe('untangle U-M commit 1: a deleted prompt block leaves a legal answer', () => {
  it("Salvo Testing's optional core damage (D3)", () => {
    legalAnswer(scoreForTest(newGame(), '34031'), '34031', 'damage');
  });

  it("Lycian Multi-Munition's subtypes as it is rezzed (D4)", () => {
    let s = newGame(3);
    const lycian = installIceForTest(s, '34100', 'remote1', false);
    s.corp.credits = 20;
    s = toCorp(run(s, 'remote1'));
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: lycian });
    legalAnswer(s, '34100', 'subtypes');
  });

  it("Warm Reception's install from HQ as the turn begins (D8)", () => {
    let s = newGame();
    emptyHQ(s);
    installCorpForTest(s, '34098', 'remote-w', true);
    giveCard(s, 'corp', OFFWORLD);
    giveCard(s, 'corp', PALISADE);
    startRunnerTurn(s);
    s = passTurn(s);
    if (s.turnStep?.kind === 'corp_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'corp' }));
    legalAnswer(skipTo(s, '34098'), '34098', 'pick');
  });

  it("Janaína's install from HQ as it returns to HQ (D8)", () => {
    let s = newGame();
    emptyHQ(s);
    const jk = installCorpForTest(s, '34115', 'remote-1', true);
    giveCard(s, 'corp', PALISADE);
    corpTurn(s);
    s = useAbility(s, 'corp', jk);
    legalAnswer(skipTo(s, '34115'), '34115', 'pick');
  });

  it("an agenda placed by a Liberation install effect, Greasing the Palm (D9)", () => {
    let s = newGame();
    emptyHQ(s);
    const off = giveCard(s, 'corp', OFFWORLD);
    installIceForTest(s, PALISADE, 'remote-1');
    corpTurn(s);
    s.corp.credits += 15;
    s = play(s, 'corp', giveCard(s, 'corp', '34037'));
    s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: [off] }));
    const p = activePrompt(s);
    expect(p?.kind === 'effect_choice' && p.source.data?.install).toBeTruthy();
    legalAnswer(s, '34037');
  });

  it("Lightning Laboratory's free rez as a run begins (D11)", () => {
    let s = scoreForTest(newGame(), '34097');
    installIceForTest(s, GRUBBER, 'hq', false);
    s = run(s, 'hq');
    legalAnswer(s, '34097', 'rez');
  });

  it("Caveat Emptor's mode (D15)", () => {
    let s = newGame();
    corpTurn(s);
    s.corp.credits += 15;
    s = play(s, 'corp', giveCard(s, 'corp', '36032'));
    legalAnswer(s, '36032', 'mode');
  });

  it("Perfect Recall's reveal from HQ (D16)", () => {
    let s = newGame();
    emptyHQ(s);
    const pr = installCorpForTest(s, '36035', 'remote-1');
    s = rezForTest(s, pr);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    s.corp.hq.push(createCardInstance(s, OFFWORLD), createCardInstance(s, PALISADE));
    s = run(s, 'remote-1');
    s = useAbility(s, 'corp', pr);
    legalAnswer(s, '36035', 'reveal');
  });
});
