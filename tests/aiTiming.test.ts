import { beforeEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { clearAiTiming, exportAiTiming, recordAiTiming, timingStats } from '../src/beta/aiTiming';

// Only the fields the readout reads
const board = (turn: number, prompts = 0): GameState =>
  ({ turnNumber: turn, pendingPrompts: Array(prompts).fill({}), corp: { clicks: 3 }, runner: { clicks: 4 } }) as unknown as GameState;
const deal = { seed: 7, aiSide: 'corp' as const, corp: 'Corp deck', runner: 'Runner deck', difficulty: 'normal' };

describe('beta AI timing readout', () => {
  beforeEach(() => clearAiTiming());

  it('records each answer under its game, a main ask with a prompt pending as a prompt, and exports header + tab rows', () => {
    recordAiTiming(deal, board(1), 'corp', 'main', 812.4);
    recordAiTiming(deal, board(1, 1), 'corp', 'main', 40);
    recordAiTiming(deal, board(2), 'corp', 'rez', 15);
    recordAiTiming({ ...deal, seed: 8 }, board(1), 'corp', 'main', 100);
    const [head, cols, ...rows] = exportAiTiming().split('\n');
    const header = JSON.parse(head);
    expect(header.kind).toBe('ai-timing');
    expect(header.games.map((g: { seed: number }) => g.seed)).toEqual([7, 8]);
    expect(cols).toBe('game\tside\tq\tturn\tclicks\tms');
    expect(rows).toEqual(['0\tcorp\tmain\t1\t3\t812', '0\tcorp\tprompt\t1\t3\t40', '0\tcorp\trez\t2\t3\t15', '1\tcorp\tmain\t1\t3\t100']);
  });

  it('summarises ms: mean, median, p90, max and the count over 5 s', () => {
    const st = timingStats([100, 200, 300, 6000, 400]);
    expect(st).toMatchObject({ n: 5, total: 7000, mean: 1400, median: 300, max: 6000, over5s: 1 });
    expect(timingStats([]).n).toBe(0);
  });
});
