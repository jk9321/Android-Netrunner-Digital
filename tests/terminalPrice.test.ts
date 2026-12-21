import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { pointValue, pointsTerm, sampleWinner, sampledEndWorth } from '../src/ai/valueModel';
import { guessHidden, replySampled, runnerReply } from '../src/ai/runnerReply';
import { withDiagnostics } from '../src/ai/diagnostics';

/**
 * Audit Step 1 (spec-step1-terminal-price.md, bars/terminal-price.md): a game end inside a SAMPLED Runner reply is one deal of
 * hidden cards, priced on the point clock (winner 7, loser 0; 1.7.2a-c) from the reply root's board, not evaluate's ±1000.
 */
describe('sampledEndWorth: winner 7, loser 0 on the points term, from the reply root\'s board', () => {
  it('is ±pointValue(7) on top of the root board, whatever the board the game ended on', () => {
    for (const board of [-40, 0, 102]) {
      expect(sampledEndWorth('corp', board)).toBeCloseTo(board + pointValue(7));
      expect(sampledEndWorth('runner', board)).toBeCloseTo(board - pointValue(7));
    }
  });

  it('runnerReply prices a sampled end from the root, not the leaf\'s ±1000', () => {
    const root = { ...report(51, 33), winner: null };
    const leaf = (s: GameState) => (s.winner ? 1000 : 60 + pointsTerm(s) + s.runner.credits);
    const ended = (winner: 'corp' | 'runner', credit: number) => ({ ...root, winner, runner: { ...root.runner, credits: credit } }) as GameState;
    // A game already over at the root ends every sample on the spot: two different end boards, one price
    const rootBoard = (s: GameState) => leaf({ ...s, winner: null }) - pointsTerm(s);
    for (const credit of [0, 9]) {
      expect(runnerReply(ended('runner', credit), leaf)).toBeCloseTo(rootBoard(ended('runner', credit)) - pointValue(7));
      expect(runnerReply(ended('corp', credit), leaf)).toBeCloseTo(rootBoard(ended('corp', credit)) + pointValue(7));
    }
  });
});

/**
 * SimpleCorp's second turn (simpleCorp.ts secondTurnLeaf, SIMPLE.depth2) replies with `dealt`: the board is one sample's
 * deal already, played as dealt (no second deal with sample 0's seed), and a Corp win in its second turn is a sampled end.
 */
describe('a reply on a board already dealt (ReplyCall.dealt)', () => {
  it('plays the board as given: the same value as the sample that dealt it', () => {
    const root = report(51, 33);
    const leaf = (s: GameState) => (s.winner ? 1000 : 60 + pointsTerm(s) + s.runner.credits);
    const one = { range: { from: 2, count: 1 } };
    expect(replySampled(guessHidden(root, 2), leaf, { range: { from: 0, count: 1 }, dealt: true }).mean).toBeCloseTo(replySampled(root, leaf, one).mean);
  }, 60_000);

  it('prices a game already won on the dealt board as a sampled end, not the leaf\'s ±1000', () => {
    const won = { ...report(51, 33), winner: 'corp' } as GameState;
    const leaf = (s: GameState) => (s.winner ? 1000 : 60 + pointsTerm(s) + s.runner.credits);
    const rootBoard = leaf({ ...won, winner: null }) - pointsTerm(won);
    expect(replySampled(won, leaf, { range: { from: 0, count: 1 }, dealt: true }).mean).toBeCloseTo(rootBoard + pointValue(7));
  });
});

/** The planner's candidate values at a decision (the diagnostics' onCandidates), by the action's card title or type. */
function candidates(s: GameState): { name: string; value: number }[] {
  const out: { name: string; value: number }[] = [];
  const all = [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])];
  withDiagnostics(d => {
    d.onCandidates = (side, values, acts) => {
      if (side !== 'corp' || out.length) return;
      acts.forEach((a, i) => {
        const x = a as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
        const c = all.find(y => y.instanceId === x.cardInstanceId);
        out.push({ name: `${x.type}${c ? ' ' + cardDef(c).title : ''}${x.targetServerId ? ' ' + x.targetServerId : x.asNewRemote ? ' new' : ''}`, value: values[i] });
      });
    };
    new SimpleCorpAI().chooseAction(structuredClone(s));
  });
  return out;
}
const report = (n: number, move: number): GameState => {
  const r = JSON.parse(readFileSync(new URL(`./fixtures/human-games/report-${n}.json`, import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  for (const m of (r.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  return s;
};

// F247: a sample that leaves R&D empty with no winner yet is the Corp's loss at its next draw (1.7.2c), priced like any
// sampled end; before, evaluate's corpDecksOut read it at -1000 for the Corp, ten times a sampled steal-win
describe('sampleWinner: a sampled reply that decks the Corp is the Runner\'s win', () => {
  const root = { ...report(51, 33), winner: null } as GameState;
  const decked = (s: GameState) => ({ ...s, corp: { ...s.corp, rd: [] } }) as GameState;
  it('R&D emptied in the sample: the Runner; already empty at the line end: no sampled end (the leaf keeps it)', () => {
    expect(root.corp.rd.length).toBeGreaterThan(0);
    expect(sampleWinner(root, root)).toBeNull();
    expect(sampleWinner(decked(root), root)).toBe('runner');
    expect(sampleWinner(decked(root), decked(root))).toBeNull();
    expect(sampleWinner({ ...decked(root), winner: 'corp' } as GameState, root)).toBe('corp');
  });
});

describe('planner lines with a sampled game end', () => {
  // Jeff's #51 #33: Tithe to a new remote read 501.4 (one sampled Corp win at +1000 in a two-sample mean)
  it('#51 #33: no line is near 500', { timeout: 30_000 }, () => {
    const values = candidates(report(51, 33));
    expect(values.length).toBeGreaterThan(1);
    expect(Math.max(...values.map(v => v.value))).toBeLessThan(100);
  });
});
