import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance, createInitialGameState, executeAction, getCardDefinition } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { onePool, poolAgendas } from '../src/ai/hiddenPool';
import { serverValue, setSteals, unseenStealWorth } from '../src/ai/runs';
import { pointValue, stealWinWorth, stealWins } from '../src/ai/valueModel';
import { inDecision } from './helpers/pricing';

/**
 * R-D 2b (brief netrunner-ai/runner-rework/briefs/rd-2b-winning-steal.md, R-209 and R-216). Rule 10.3.1c: "If the agendas
 * in either player's score area total 7 or more agenda points, that player wins the game"; 1.17.1: a score is the sum of
 * the whole agenda points in the score area. A steal that reaches 7 is the game, priced by the game-end owner
 * (stealWinWorth: what sampledEndWorth settles a Runner win to), not the point clock's step past 7.
 */
const scores = (runner: number, corp: number) => ({ runner: { score: runner }, corp: { score: corp } }) as unknown as GameState;
const fixture = (path: string): GameState => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as GameState;
const n633 = (T: 12 | 13) => fixture(`./fixtures/f171/av-n633-T${T}.json`);
const value = (s: GameState, id: string) => inDecision(s, 'runner', () => serverValue(s, id, 0, undefined, true));
/** report-83 (issue #83) at move 182, the Runner's T10 with Pharos on R&D. */
const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-83.json', 'utf8'));
let report83: GameState | undefined;
const board = (): GameState => {
  if (!report83) {
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    for (const m of report.moves.slice(0, 182)) s = executeAction(s, m);
    report83 = s;
  }
  return structuredClone(report83);
};

describe('R-209: a game-winning steal is priced as the game (10.3.1c)', () => {
  it('stealWins: the Runner score plus the points reaches 7', () => {
    expect(stealWins(scores(6, 0), 1)).toBe(true);
    expect(stealWins(scores(5, 0), 1)).toBe(false);
    expect(stealWins(scores(4, 0), 3)).toBe(true);
    expect(stealWins(scores(5, 0), 2)).toBe(true);
  });

  it("stealWinWorth: 7 less the Runner's points plus the Corp's (50 at 6-4, 15 at 6-0), the same for both viewers at KNOBS 1", () => {
    expect(stealWinWorth(scores(6, 4), 'runner')).toBe(50);
    expect(stealWinWorth(scores(6, 0), 'runner')).toBe(15);
    expect(stealWinWorth(scores(6, 4), 'corp')).toBe(50);
    expect(stealWinWorth(scores(6, 4), 'runner')).toBe(pointValue(7) - pointValue(6) + pointValue(4));
  });

  it('a board where no steal can win prices every server as beta did (n633 T12 as recorded, Runner 0, beta 84e894d2)', () => {
    const s = n633(12);
    expect(s.runner.score).toBe(0);
    const beta: Record<string, number> = { hq: 7.055695275787623, rd: 5.2, archives: 1.6, 'remote-1': 1.0757522123893812, 'remote-2': 0 };
    for (const [id, v] of Object.entries(beta)) expect(value(structuredClone(s), id), id).toBe(v);
  });

  it('a known 2-point agenda in a remote (deny 0.6) is the game once it wins: n633 T13 remote-2 at 6-4 reads 50, at 6-0 15', () => {
    const at = (r: number, c: number) => {
      const s = n633(13);
      s.runner.score = r;
      s.corp.score = c;
      return value(s, 'remote-2');
    };
    expect(at(6, 4)).toBeCloseTo(50, 9);
    expect(at(6, 0)).toBeCloseTo(15, 9);
  });

  it('setSteals: a set short of 7 is each steal at its own worth; the steal that reaches 7 carries the game less the set before it; later ones are not taken', () => {
    const s = scores(4, 2);
    const short = setSteals(s, [1, 1], 0);
    expect(short.won).toBe(false);
    expect(short.worths).toEqual([pointValue(5) - pointValue(4), pointValue(5) - pointValue(4)]);
    const won = setSteals(s, [2, 2, 1], 0);
    expect(won.won).toBe(true);
    expect(won.taken).toBe(2);
    expect(won.worths[0] + won.worths[1]).toBeCloseTo(stealWinWorth(s, 'runner'), 9);
  });

  it("Archives: two faceup 2-point agendas from Runner 4 are one win, not two steals' sum", () => {
    const s = n633(12);
    s.runner.score = 4;
    s.corp.score = 2;
    const a = createCardInstance(s, '30067');
    const b = createCardInstance(s, '30067');
    for (const c of [a, b]) c.faceUp = true;
    // Archives holds only the two (no facedown card, no upgrade in its root): the breach is the set alone
    s.corp.archives.faceUp = [a, b];
    s.corp.archives.faceDown = [];
    s.corp.servers.archives.root = [];
    expect(value(s, 'archives')).toBeCloseTo(stealWinWorth(s, 'runner'), 9);
  });

  it("unseen agendas by whole points (1.17.1): from 4, the pool's 3s win and its 2s don't", () => {
    const s = n633(12);
    s.runner.score = 4;
    s.corp.score = 4;
    const got = inDecision(s, 'runner', () => {
      const each = poolAgendas(onePool(s, 'runner')).map(c => getCardDefinition(c).agenda_points ?? 0);
      expect(new Set(each.map(p => p >= 3)).size).toBe(2); // the pool holds both kinds
      const want = each.reduce((n, p) => n + (p >= 3 ? stealWinWorth(s, 'runner') : pointValue(4 + p) - pointValue(4) + 0.3 * (pointValue(4 + p) - pointValue(4))), 0) / each.length;
      return { got: unseenStealWorth(s, 0.3), want };
    });
    expect(got.got).toBeCloseTo(got.want, 9);
  });
});

describe('R-D 2b rev 1 S2 (red team): a winning steal takes no "when stolen" damage', () => {
  // S2: Fujii Asset Retrieval (34040, 3 points, "When this agenda is stolen, do 2 net damage") known in an open remote at
  // 6-0. The steal wins (10.3.1c) as the Runner steals it, before its damage could flatline (the game is over), so the
  // server is worth the win at every grip size, not the damage's flatline
  it.each([5, 2, 1])('S2: Fujii in an open remote at 6-0 is worth the win with %i cards in grip', grip => {
    const s = board();
    s.runner.score = 6;
    s.corp.score = 0;
    s.runner.grip = s.runner.grip.slice(0, grip);
    const ag = createCardInstance(s, '34040');
    ag.runnerKnows = true;
    s.corp.servers['remote-99'] = { id: 'remote-99', name: 'Server 99', isRemote: true, ice: [], root: [ag] };
    expect(value(s, 'remote-99')).toBeCloseTo(stealWinWorth(s, 'runner'), 9);
  });
});
