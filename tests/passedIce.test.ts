/**
 * The ice a run has passed costs the rest of the run nothing (src/ai/runs.ts runRestWorth). The engine leaves the Runner's
 * position empty in the Initiation Phase, with every ice ahead (rules 6.9.1f), and again past the innermost ice (6.2.5c,
 * 6.2.5d), through the approach (6.9.4g), the success (6.9.5a) and the breach (6.9.5b).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { activePrompt, copyBoard, createInitialGameState, executeAction, type GameAction, type GameState, type RunPhase } from '../src/core';
import { isPsiStep } from '../src/core/scripts/effects';
import { createAgent } from '../src/ai';
import { modelling } from '../src/ai/pricing';
import { runRestWorth } from '../src/ai/runs';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, installIceForTest, newGame, run } from './helpers';
import { inDecision } from './helpers/pricing';

const PALISADE = '30072'; // barrier: end the run
const FUNDRAISING = '34052'; // Federal Fundraising: asset, trash cost 2
const OFFWORLD = '30067'; // agenda

const rest = (s: GameState): number => inDecision(s, 'runner', () => runRestWorth(s));

/** A run on a remote with Federal Fundraising and an agenda, `palisades` rezzed on it that the Runner has no way to break. */
function board(palisades: number, credits: number): GameState {
  const s = newGame(1);
  installCorpForTest(s, FUNDRAISING, 'remote-1', true);
  installCorpForTest(s, OFFWORLD, 'remote-1');
  const begun = copyBoard(run(s, 'remote-1'));
  for (let i = 0; i < palisades; i++) installIceForTest(begun, PALISADE, 'remote-1', true);
  begun.runner.credits = credits;
  return begun;
}
const at = (s: GameState, phase: RunPhase, icePosition: number | null = null): GameState => ({ ...s, activeRun: { ...s.activeRun!, phase, icePosition } });

describe('the ice a run has passed', () => {
  it('is ahead in the Initiation Phase and nowhere else without a position', () => {
    const [open, iced] = [board(0, 5), board(1, 5)];
    expect(rest(at(open, 'initiation'))).toBeGreaterThan(0);
    expect(rest(at(iced, 'initiation'))).toBe(0);
    // The Movement Phase at the innermost ice, just passed (6.9.4a): nothing ahead
    const passed = rest(at(iced, 'movement', 0));
    expect(passed).toBeGreaterThan(0);
    for (const phase of ['movement', 'approach_server', 'access'] as const) expect(rest(at(iced, phase)), phase).toBeCloseTo(passed, 6);
  });

  // Whole decisions on recorded boards (tests/fixtures/passed-ice), the ice behind the Runner rezzed
  const picked = (name: string): string | undefined => {
    const s: GameState = JSON.parse(readFileSync(`tests/fixtures/passed-ice/${name}.json`, 'utf8'));
    expect(s.activeRun).toMatchObject({ phase: 'access', isSuccessful: true, icePosition: null });
    const a = createAgent('runner', 'normal').chooseAction(s);
    return a.type === 'RESOLVE_PROMPT' && (a.choice.kind === 'effect_choice' || a.choice.kind === 'access_order') ? a.choice.optionId : undefined;
  };

  it('spends The Twinning\'s counters on R&D behind a passed Bumi 1.0: 2 more cards', () => {
    expect(picked('twinning-rd')).toBe('2');
  });

  it('accesses Tranquility Home Grid first, the facedown card beside it still to come, behind three passed ice', () => {
    expect(picked('order-remote')).toBe('root:inst-6');
  });

  // Report 28's remote 2 holds a fresh facedown card with no counters, which denies the remote share (serverDeny)
  // The Runner's Psi Game bids behind passed ice in recorded games, with what is still to come
  it.each([[105, 5, 6.02], [105, 7, 5.37], [28, 15, 38.1], [43, 12, 22.5], [144, 5, 17.1]])('report %i, turn %i: the breach alone, %f', (report, turn, worth) => {
    const game = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${report}.json`, 'utf8'));
    let s: GameState = { ...createInitialGameState(deckGameSetup(game.config.seed, game.config.corpDeck, game.config.runnerDeck)), stops: game.startStops };
    const found = (game.moves as GameAction[]).some(move => {
      const p = activePrompt(s);
      if (p?.kind === 'effect_choice' && p.side === 'runner' && isPsiStep(p.source.step) && s.turnNumber === turn) return true;
      s = executeAction(s, move);
      return false;
    });
    expect(found).toBe(true);
    expect(s.activeRun!.icePosition).toBeNull();
    expect(modelling('runner', () => runRestWorth(s))).toBeCloseTo(worth, 1);
  });
});
