/**
 * Curupira: "Whenever you encounter a barrier, you may spend 3 hosted power counters to bypass it. Whenever this program
 * fully breaks a piece of ice, place 1 power counter on this program." The counter a full break gains in the middle of a
 * run is one the run's later bypass can spend (rules 6.5.7a: fully broken; 6.5.8a: the bypass). One card fact
 * (RunFacts.fullBreakGains, Lobisomem's on code gates too), read by the walk where one breaker's plan breaks every
 * subroutine of the encounter (WalkBoard.fullBreakGains).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const CURUPIRA = '34015';
const LOBISOMEM = '34090'; // "whenever it fully breaks a code gate, place 1 power counter"; barriers: X credits + 1 hosted power counter
const PALISADE = '30072'; // barrier: End the run
const FLYSWATTER = '35079'; // code gate, strength 0: End the run

type Recorded = { seed: number; corp: string; runner: string; moves: GameAction[] };

describe('Curupira counts the counter it gains by a full break during the run', () => {
  const g = JSON.parse(readFileSync(new URL('./fixtures/r445/vic-700679.json', import.meta.url), 'utf8')) as Recorded;
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
  /** Move 365 of the recorded game: T18, 4 clicks, 11 credits, Curupira on 2; remote-1 behind Tatu-Bola and two Boto (all barriers). */
  const at365 = (power?: number): GameState => {
    let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
    for (const m of g.moves) s = executeAction(s, m);
    const c = s.runner.rig.programs.find(p => p.cardCode === CURUPIRA)!;
    if (power !== undefined) c.tokens = { ...c.tokens, power };
    return s;
  };
  const end = (s: GameState): string | undefined => {
    let kind: string | undefined;
    asSide('runner', () => {
      const w = runnerDecisionView(s);
      inDecision(w, 'runner', () => void (kind = runLine(w, 'remote-1', {}).end?.kind));
    });
    return kind;
  };

  it('on 2 counters: break the outer barrier (the third counter), bypass a Boto, break the other: the remote opens', () => {
    const s = at365();
    expect(s.runner.rig.programs.find(p => p.cardCode === CURUPIRA)?.tokens?.power).toBe(2);
    expect(end(s)).toBe('breach');
  });

  it('on 1 counter the gain reaches 2, no bypass: the run is not priced as a way in', () => {
    expect(end(at365(1))).not.toBe('breach');
  });
});

describe('Lobisomem gains its counter only by fully breaking a code gate', () => {
  /** A starter game on the Runner's turn (its own game id), 30 credits, Lobisomem on 1 power counter; HQ's ice listed innermost first. */
  const board = (ice: string[]): GameState => {
    const s = structuredClone(newGame(1));
    startRunnerTurn(s);
    s.id = `r445-lobisomem-${ice.join('-')}`;
    s.runner.credits = 30;
    const id = installProgramForTest(s, LOBISOMEM);
    const lob = s.runner.rig.programs.find(p => p.instanceId === id)!;
    lob.tokens = { ...lob.tokens, power: 1 };
    for (const code of ice) installIceForTest(s, code, 'hq', true);
    return s;
  };
  const end = (s: GameState): string | undefined => {
    let kind: string | undefined;
    asSide('runner', () => {
      const w = runnerDecisionView(s);
      inDecision(w, 'runner', () => void (kind = runLine(w, 'hq', {}).end?.kind));
    });
    return kind;
  };

  it('one counter, two barriers: the first barrier spends it and pays nothing back, the second shuts the run', () => {
    expect(end(board([PALISADE]))).toBe('breach');
    expect(end(board([PALISADE, PALISADE]))).toBe('out');
  });

  it('a code gate fully broken first gives the second counter: both barriers break, the remote opens', () => {
    expect(end(board([PALISADE, PALISADE, FLYSWATTER]))).toBe('breach');
  });
});
