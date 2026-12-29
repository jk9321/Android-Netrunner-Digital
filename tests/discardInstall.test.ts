import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { CHAIN_BUDGET, scoreAnswer, withChainWork } from '../src/ai/promptChain';
import { simulate } from '../src/ai/promptOutcome';
import { answerPrompt, promptAnswers } from '../src/ai/prompts';
import { discardStep } from '../src/ai/turnPlanner';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';

/**
 * R-521: a discard to hand size that opens a question (Magdalene Keino-Chemutai, 35024: "Whenever you discard cards to
 * reach your maximum hand size, you may install 1 program or piece of hardware from among those cards"; rules 5.7.2a, the
 * cost still paid, 1.16.6). Every answer is read once the turn has passed, whatever it opens, and a planned line that
 * overdraws keeps the card it installs. Boards: Jeff's playtest #148, The Emerald Tablet.
 */
interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-148.json', import.meta.url), 'utf8'));
/** The board of #148 at the Runner's discard to hand size on `turn`. */
function atDiscard(turn: number): GameState {
  let s: GameState = { ...createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck)), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of saved.moves) {
    if (s.turnNumber === turn && activePrompt(s)?.kind === 'discard' && activePrompt(s)!.side === 'runner') return s;
    s = executeAction(s, m);
  }
  throw new Error(`no discard on turn ${turn}`);
}
const titles = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware].map(c => cardDef(c).title);
/** The board each answer of the active prompt is scored on. */
function readBoards(s: GameState, oneStep = false): { answer: GameAction; board: GameState }[] {
  const prompt = activePrompt(s)!;
  return inDecision(s, 'runner', () =>
    promptAnswers(s, 'runner').flatMap(answer => {
      const after = simulate(s, answer);
      let board: GameState | undefined;
      const read = (at: Parameters<typeof scoreAnswer>[6]) => scoreAnswer(s, prompt, answer, after!, 'runner', undefined, at, (score, end) => ((board = end), score));
      if (!after) return [];
      if (oneStep) read({ work: { left: Infinity, used: 0, oneStep: true }, depth: 0 });
      else withChainWork(s, read);
      return [{ answer, board: board! }];
    })
  );
}
const passed = (s: GameState) => s.activePlayer === 'corp' && !(activePrompt(s)?.side === 'runner');
const picks = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && 'cardInstanceIds' in a.choice ? a.choice.cardInstanceIds : []);
const size = CHAIN_BUDGET.size;

describe('a discard to hand size that opens a question', () => {
  afterEach(() => {
    CHAIN_BUDGET.size = size;
  });

  it('T6: a discard with an installable card is read at the same point as one without', () => {
    const boards = readBoards(atDiscard(6));
    expect(boards).toHaveLength(6);
    expect(boards.map(b => passed(b.board))).toEqual(boards.map(() => true));
  });

  it("T6: Muse's own question is followed too, on the discard and on the install question", () => {
    const s = atDiscard(6);
    const muse = s.runner.grip.find(c => cardDef(c).title === 'Muse')!;
    const discard = promptAnswers(s, 'runner').find(a => picks(a).includes(muse.instanceId))!;
    const asked = executeAction(s, discard);
    expect(activePrompt(asked)?.side).toBe('runner');
    const boards = readBoards(asked);
    expect(boards.some(b => picks(b.answer).includes(muse.instanceId))).toBe(true);
    expect(boards.every(b => passed(b.board))).toBe(true);
  });

  it('T3, 8 cards: past the budget every question is declined, so all answers are still read once the turn has passed', () => {
    const s = atDiscard(3);
    const rig = titles(s);
    const boards = readBoards(s, true);
    expect(boards).toHaveLength(56);
    expect(boards.every(b => passed(b.board) && titles(b.board).length === rig.length)).toBe(true);
    // The pick itself, with no budget at all: legal, and scored on those boards
    CHAIN_BUDGET.size = 1;
    const answer = answerPrompt(s, 'runner');
    expect(picks(answer)).toHaveLength(3);
    expect(() => executeAction(s, answer)).not.toThrow();
  });

  it('a planned line over the limit keeps the card it installs, before the turn passes', () => {
    const before = (() => {
      const s = atDiscard(11);
      // The end of the action phase: the discard prompt taken back
      return { ...s, pendingPrompts: [], turnStep: null } as GameState;
    })();
    const ai = { answer: (s: GameState) => createAgent('runner', 'normal').chooseAction(s) };
    const end = discardStep(before, 'runner', ai as never);
    expect(end.runner.grip).toHaveLength(5);
    let played = atDiscard(11);
    while (activePrompt(played)?.side === 'runner') played = executeAction(played, ai.answer(played));
    expect(titles(end)).not.toEqual(titles(before));
    expect(titles(end)).toEqual(titles(played));
    expect(end.runner.credits).toBe(played.runner.credits);
    expect([end.activePlayer, end.turnNumber, end.runner.clicks, end.priority ?? null, end.turnStep ?? null]).toEqual(['runner', before.turnNumber, 0, null, null]);
    expect(end.corp).toEqual(before.corp);
  });

  // Jeff (12-28): "draw to 6 and discard it, then install it to save the actual click of installing it". Self-play boards with
  // one click left, five cards and a program to install; before, the last click installed it
  const boards: { seed: number; corp: string; runner: string; moves: GameAction[] }[] = JSON.parse(readFileSync(new URL('./fixtures/overdraw-install.json', import.meta.url), 'utf8'));
  for (const [i, card] of [[0, 'DZMZ Optimizer'], [1, 'Revolver']] as const) {
    it(`draws over the limit with its last click and installs ${card} from the discard`, { timeout: 60_000 }, () => {
      const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
      const b = boards[i];
      let s: GameState = { ...createInitialGameState(deckGameSetup(b.seed, deck(b.corp), deck(b.runner))), stops: { corp: 'ai', runner: 'ai' } };
      for (const m of b.moves) s = executeAction(s, m);
      expect([s.runner.clicks, s.runner.grip.length]).toEqual([1, 5]);
      const before = titles(s);
      const played: string[] = [];
      while (s.activePlayer === 'runner') {
        const a = createAgent('runner', 'normal').chooseAction(s);
        played.push(a.type);
        s = executeAction(s, a);
      }
      expect(played[0]).toBe('DRAW_CARD');
      expect(titles(s)).toHaveLength(before.length + 1);
      expect(titles(s)).toContain(card);
      expect(s.runner.grip).toHaveLength(5);
    });
  }
});
