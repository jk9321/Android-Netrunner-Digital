import { beforeEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { clearAiTiming, exportAiTiming, lookAheadStats, recordAiTiming, timingStats } from '../src/beta/aiTiming';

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
    recordAiTiming({ ...deal, seed: 8 }, board(1), 'corp', 'main', 100, { thinkMs: 90.4, lookMs: 60.2, work: 1200.33, lines: 4, samples: 8, capped: true });
    const [head, cols, ...rows] = exportAiTiming().split('\n');
    const header = JSON.parse(head);
    expect(header.kind).toBe('ai-timing');
    expect(header.games.map((g: { seed: number }) => g.seed)).toEqual([7, 8]);
    expect(cols).toBe('game\tside\tq\tturn\tclicks\tms\tthinkMs\tlookMs\twork\tlines\tsamples\tcapped');
    expect(rows).toEqual(['0\tcorp\tmain\t1\t3\t812\t\t\t\t\t\t', '0\tcorp\tprompt\t1\t3\t40\t\t\t\t\t\t', '0\tcorp\trez\t2\t3\t15\t\t\t\t\t\t', '1\tcorp\tmain\t1\t3\t100\t90\t60\t1200\t4\t8\t1']);
  });

  it('reads look-ahead speed only from rows that carry the AI numbers', () => {
    const row = { game: 0, side: 'corp' as const, q: 'main' as const, turn: 1, clicks: 3 };
    const rows = [{ ...row, ms: 500 }, { ...row, ms: 300, thinkMs: 250, lookMs: 200, work: 400 }, { ...row, ms: 200, thinkMs: 150, lookMs: 0, work: 0 }];
    expect(lookAheadStats(rows)).toEqual({ measured: 2, msPer1kWork: 500, outsideMean: 100 });
    expect(lookAheadStats([])).toEqual({ measured: 0, msPer1kWork: null, outsideMean: null });
  });

  it('summarises ms: mean, median, p90, max and the count over 5 s', () => {
    const st = timingStats([100, 200, 300, 6000, 400]);
    expect(st).toMatchObject({ n: 5, total: 7000, mean: 1400, median: 300, max: 6000, over5s: 1 });
    expect(timingStats([]).n).toBe(0);
  });
});
