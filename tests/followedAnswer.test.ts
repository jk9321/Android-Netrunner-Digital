import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameAction, GameState, activePrompt, executeAction, findCardAnywhere } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai';
import * as prompts from '../src/ai/prompts';
import { followedAnswer } from '../src/ai/prompts';
import { keepValue } from '../src/ai/evaluate';
import { keepBonus } from '../src/ai/synergy';
import { withPricing } from '../src/ai/pricing';
import { giveCard, newGame, play, startRunnerTurn } from './helpers';

// R-272 (brief runner-rework/briefs/rd-272-ranking-prompt-cost.md, red team rulings S1-S3): a prompt the Runner's ranking
// follows inside a look-ahead takes the keep owner's answer for the Runner's own one-card picks; everything else, and
// every ranking outside a look-ahead, keeps the answer chain.

const READ_WRITE_SHARE = '36022';
const SCROUNGE = '35004';
const BLING = '35006';
const CLEAVER = '30006';
const keep = (s: GameState, id: string) => {
  const c = findCardAnywhere(s, id)!;
  return keepValue(s, c) + keepBonus(s, c);
};

/** A Runner turn with Read-Write Share and a few other cards in the grip. */
function rwsBoard(): { s: GameState; install: GameAction } {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.credits = 10;
  const rws = giveCard(s, 'runner', READ_WRITE_SHARE);
  for (const code of [CLEAVER, BLING, SCROUNGE]) giveCard(s, 'runner', code);
  return { s, install: { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: rws } };
}

describe('followedAnswer (R-272)', () => {
  afterEach(() => vi.restoreAllMocks());

  it("Read-Write Share's host (an own-grip pick of one card) gives the card the Runner least wants to keep", () => {
    const { s, install } = rwsBoard();
    const after = executeAction(s, install);
    const p = activePrompt(after)!;
    expect(p.kind === 'effect_cards' && p.source.cardCode === READ_WRITE_SHARE && p.min === 0 && p.max === 1).toBe(true);
    const a = followedAnswer(after, 'runner')!;
    expect(a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards').toBe(true);
    const ids = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : [];
    // Never the empty pick the listing puts first (S1)
    expect(ids).toHaveLength(1);
    const least = Math.min(...after.runner.grip.map(c => keep(after, c.instanceId)));
    expect(keep(after, ids[0])).toBe(least);
  });

  it('an install pick (source.data.install) installs the candidate the Runner most wants', () => {
    const s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 10;
    const scrounge = giveCard(s, 'runner', SCROUNGE);
    // Two programs in the heap for Scrounge's install
    for (const code of [CLEAVER, READ_WRITE_SHARE]) {
      const id = giveCard(s, 'runner', code);
      const card = s.runner.grip.find(c => c.instanceId === id)!;
      s.runner.grip = s.runner.grip.filter(c => c !== card);
      s.runner.heap.push(card);
    }
    let after = play(s, 'runner', scrounge);
    // Scrounge may ask first about a program to the bottom of the stack: decline it
    for (let i = 0; i < 3 && activePrompt(after) && !(activePrompt(after) as { source?: { data?: { install?: boolean } } }).source?.data?.install; i++) {
      const p = activePrompt(after)!;
      after = executeAction(after, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: [] } });
    }
    const p = activePrompt(after)!;
    expect(p.kind === 'effect_cards' && p.source.cardCode === SCROUNGE && !!p.source.data?.install).toBe(true);
    const candidates = p.kind === 'effect_cards' ? p.candidateIds : [];
    const a = followedAnswer(after, 'runner')!;
    const ids = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : [];
    expect(ids).toHaveLength(1);
    expect(keep(after, ids[0])).toBe(Math.max(...candidates.map(id => keep(after, id))));
  });

  it('answers nothing else: a yes/no choice (Bling), the other side, nothing pending', () => {
    const { s } = rwsBoard();
    expect(followedAnswer(s, 'runner')).toBeUndefined();
    const after = executeAction(s, rwsBoard().install);
    // The Runner's own pick, asked as the Corp's: not the Corp's to answer cheaply
    expect(followedAnswer(after, 'corp')).toBeUndefined();
    // Bling's host choice is an effect_choice: the chain answers it (no class rule)
    const b = newGame();
    startRunnerTurn(b);
    b.runner.credits = 10;
    const bling = giveCard(b, 'runner', BLING);
    let board = executeAction(b, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: bling });
    const free = giveCard(board, 'runner', '30033'); // Smartware Distributor: costs 0, installed without spending credits
    board = executeAction(board, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: free });
    const p = activePrompt(board)!;
    expect(p.kind === 'effect_choice' && p.source.cardCode === BLING).toBe(true);
    expect(followedAnswer(board, 'runner')).toBeUndefined();
  });

  it("scoreMain's follow loop takes it only inside a look-ahead (a frozen frame); the root ranking keeps the chain (S3)", () => {
    const { s, install } = rwsBoard();
    const ai = new HeuristicRunnerAI({ planner: false });
    const cheap = vi.spyOn(prompts, 'followedAnswer');
    const full = vi.spyOn(prompts, 'answerPrompt');
    const isRws = (st: GameState) => {
      const p = activePrompt(st);
      return !!p && 'source' in p && p.source.cardCode === READ_WRITE_SHARE;
    };
    const rwsAsks = () => full.mock.calls.filter(([st]) => isRws(st)).length;
    // Root: the chain answers Read-Write Share's host, and the cheap answer is never asked
    const root = ai.rankMainActions(s).find(r => JSON.stringify(r.action) === JSON.stringify(install));
    expect(root).toBeDefined();
    expect(cheap).not.toHaveBeenCalled();
    expect(rwsAsks()).toBeGreaterThan(0);
    cheap.mockClear();
    full.mockClear();
    // Inside a look-ahead: the cheap answer, and the chain is not asked for that prompt
    withPricing({ frozen: true }, () => ai.rankMainActions(s));
    expect(cheap).toHaveBeenCalled();
    expect(rwsAsks()).toBe(0);
  });
});
