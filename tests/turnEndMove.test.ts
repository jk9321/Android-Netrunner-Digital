import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { activePrompt, createInitialGameState, executeAction, GameAction, GameState, Prompt } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { answerPrompt } from '../src/ai/prompts';
import { installCorpForTest, newGame, passTurn } from './helpers';

const CARD = { vovo: '34038', adrian: '34046', isaac: '34129', offworld: '30067' };

type Move = Extract<Prompt, { kind: 'effect_choice' }>;
const moveAsked = (s: GameState): Move | undefined => {
  const p = activePrompt(s);
  return p?.kind === 'effect_choice' && p.source.step === 'move' ? p : undefined;
};
const home = (s: GameState, id: string) => Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id))!.id;
/** The server the upgrade is on once the Corp's own answer is played. */
const goes = (s: GameState) => home(executeAction(s, answerPrompt(s, 'corp')), moveAsked(s)!.source.instanceId);

describe('an upgrade that may move as the Corp turn ends', () => {
  // Jeff's game #144 (Honest PT): the turn, where Adrian Seis stood, what was in HQ, and where it goes
  const game = JSON.parse(readFileSync('tests/fixtures/human-games/report-144.json', 'utf8'));
  const turns = new Map<number, GameState>();
  let s: GameState = { ...createInitialGameState(deckGameSetup(game.config.seed, game.config.corpDeck, game.config.runnerDeck)), stops: game.startStops };
  for (const move of game.moves as GameAction[]) {
    if (moveAsked(s)?.source.cardCode === CARD.adrian) turns.set(s.turnNumber, s);
    s = executeAction(s, move);
  }
  it.each([
    [10, 'remote-1', 'remote-1', 'an advanced agenda beside it'],
    [12, 'rd', 'remote-1', 'an advanced agenda in the remote'],
    [14, 'remote-1', 'remote-1', 'an advanced agenda beside it'],
    [16, 'rd', 'hq', 'the one card in HQ a 3-point agenda, no agenda in a remote'],
    [15, 'hq', 'rd', 'no card in HQ'],
    [8, 'remote-1', 'rd', 'no agenda in HQ or a remote'],
  ])("Jeff's game #144, T%i: from %s to %s (%s)", (turn, from, to) => {
    const at = turns.get(turn)!;
    expect(home(at, moveAsked(at)!.source.instanceId)).toBe(from);
    expect(goes(at)).toBe(to);
  });
  it.each([['Adrian Seis', CARD.adrian], ['Vovô Ozetti', CARD.vovo], ['Isaac Liberdade', CARD.isaac]])('%s goes to the remote with the agenda, and stays there', (_name, code) => {
    const board = (at: string) => {
      const t = newGame();
      t.corp.rd.push(...t.corp.hq.splice(0));
      installCorpForTest(t, code, at, true);
      installCorpForTest(t, CARD.offworld, 'remote-1');
      return passTurn(t);
    };
    expect(goes(board('archives'))).toBe('remote-1');
    expect(goes(board('remote-1'))).toBe('remote-1');
  });

  it('stays where it is when no server is ahead of its own', () => {
    const t = newGame();
    t.corp.rd.push(...t.corp.hq.splice(0));
    installCorpForTest(t, CARD.adrian, 'rd', true);
    const asked = passTurn(t);
    expect(answerPrompt(asked, 'corp')).toMatchObject({ choice: { optionId: 'no' } });
  });
});
