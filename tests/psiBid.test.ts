import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { activePrompt, copyBoard, createInitialGameState, executeAction, GameAction, GameState, Prompt, SideCode } from '../src/core';
import { isPsiStep } from '../src/core/scripts/effects';
import { deckGameSetup } from '../src/data/decks';
import { answerPrompt } from '../src/ai/prompts';
import { modelling } from '../src/ai/pricing';
import { bestMix, psiMix } from '../src/ai/psiBid';
import { runRestWorth } from '../src/ai/runs';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, newGame, play, run, scoreForTest, startRunnerTurn } from './helpers';

const CARD = { adrian: '34046', seeHow: '34105', letheia: '26046', konjin: '26109', precog: '26110', offworld: '30067', nico: '30037', palisade: '30072' };

type Bid = Extract<Prompt, { kind: 'effect_choice' }>;
const asked = (s: GameState) => activePrompt(s) as Bid;
const mixOf = (s: GameState, side: SideCode) => modelling(side, () => psiMix(s, side, asked(s)))!;
const bidOf = (s: GameState, side: SideCode) => {
  const a = answerPrompt(s, side);
  return a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined;
};
const corpBids = (s: GameState, bid: number) => answer(s, { kind: 'effect_choice', optionId: String(bid) });
const purses = (s: GameState, corp: number, runner: number) => {
  s.corp.credits = corp;
  s.runner.credits = runner;
};

/** The Runner's run on a remote with Adrian Seis rezzed beside `root`, at the Corp's bid. */
function adrian(corp: number, runner: number, root = CARD.offworld, seed = 1): GameState {
  const s = newGame(seed);
  s.corp.rd.push(...s.corp.hq.splice(0));
  installCorpForTest(s, CARD.adrian, 'remote-1', true);
  installCorpForTest(s, root, 'remote-1');
  purses(s, corp, runner);
  return cont(run(s, 'remote-1'));
}
/** The first Psi Game bid of `side` in a recorded game (tests/fixtures/human-games). */
function recordedBid(report: number, side: SideCode): { state: GameState; prompt: Bid } {
  const game = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${report}.json`, 'utf8'));
  let s: GameState = { ...createInitialGameState(deckGameSetup(game.config.seed, game.config.corpDeck, game.config.runnerDeck)), stops: game.startStops };
  for (const move of game.moves as GameAction[]) {
    const p = activePrompt(s);
    if (p?.kind === 'effect_choice' && p.side === side && isPsiStep(p.source.step)) return { state: s, prompt: p };
    s = executeAction(s, move);
  }
  throw new Error(`report ${report}: no Psi Game bid of the ${side}`);
}
/** A run on Archives, Adrian Seis in its root, with nothing in it: nothing at stake. */
function idle(corp: number, runner: number): GameState {
  const s = newGame();
  s.corp.rd.push(...s.corp.hq.splice(0));
  installCorpForTest(s, CARD.adrian, 'archives', true);
  purses(s, corp, runner);
  return cont(run(s, 'archives'));
}

describe('Psi Game bids (rules 10.14)', () => {
  it('a Corp guarding an agenda from a Runner with no credits bids 1: the Runner can only bid 0 (10.14.3)', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const s = adrian(5, 0, CARD.offworld, seed);
      expect(mixOf(s, 'corp')).toEqual([0, 1, 0]);
      expect(bidOf(s, 'corp')).toBe('1');
    }
  });

  it("Jeff's game #144, T5: Corp 1 credit, Runner 0, Proprionegation advanced twice beside Adrian Seis: the Corp bid 0 and lost it", () => {
    const { state, prompt } = recordedBid(144, 'corp');
    expect([state.corp.credits, state.runner.credits, prompt.options.length]).toEqual([1, 0, 2]);
    expect(mixOf(state, 'corp')).toEqual([0, 1]);
    expect(bidOf(state, 'corp')).toBe('1');
  });

  it('a Runner facing a Corp with no credits bids 0, and so does each side with one bid', () => {
    const s = corpBids(adrian(0, 5), 0);
    expect(mixOf(s, 'runner')).toEqual([1, 0, 0]);
    expect(bidOf(s, 'runner')).toBe('0');
    expect(bidOf(adrian(0, 5), 'corp')).toBe('0');
    expect(bidOf(corpBids(adrian(5, 0), 1), 'runner')).toBe('0');
  });

  it('with nothing at stake both sides keep their credits', () => {
    for (const [corp, runner] of [[5, 5], [5, 1], [1, 5]]) {
      const s = idle(corp, runner);
      expect(bidOf(s, 'corp')).toBe('0');
      expect(bidOf(corpBids(s, 0), 'runner')).toBe('0');
    }
  });

  it('with an agenda at stake and credits on both sides, both spread their bids', () => {
    const s = adrian(5, 5);
    for (const p of mixOf(s, 'corp')) expect(p).toBeGreaterThan(0.1);
    for (const p of mixOf(corpBids(s, 0), 'runner')) expect(p).toBeGreaterThan(0.1);
    const seen = { corp: new Set<string | undefined>(), runner: new Set<string | undefined>() };
    for (let seed = 1; seed <= 25; seed++) {
      const t = adrian(9, 9, CARD.offworld, seed);
      seen.corp.add(bidOf(t, 'corp'));
      seen.runner.add(bidOf(corpBids(t, 0), 'runner'));
    }
    expect([...seen.corp].sort()).toEqual(['0', '1', '2']);
    expect([...seen.runner].sort()).toEqual(['0', '1', '2']);
  });

  it("the Runner bids for what is behind the ice it has already passed: the ice is not charged again (6.9.5)", () => {
    const open = corpBids(adrian(9, 9), 0);
    const iced = copyBoard(open);
    installIceForTest(iced, CARD.palisade, 'remote-1', true);
    const mix = mixOf(iced, 'runner');
    expect(mix[0]).toBeLessThan(0.6);
    mixOf(open, 'runner').forEach((p, i) => expect(mix[i]).toBeCloseTo(p, 1));
  });

  it('so too on the approach to the server, before success (Letheia Nisei)', () => {
    const s = newGame();
    installCorpForTest(s, CARD.letheia, 'remote-1', true);
    installCorpForTest(s, CARD.offworld, 'remote-1');
    purses(s, 9, 9);
    const open = cont(run(s, 'remote-1'));
    expect(open.activeRun).toMatchObject({ phase: 'approach_server', isSuccessful: false });
    const iced = copyBoard(open);
    installIceForTest(iced, CARD.palisade, 'remote-1', true);
    expect(Math.max(...mixOf(open, 'corp'))).toBeLessThan(1);
    mixOf(open, 'corp').forEach((p, i) => expect(mixOf(iced, 'corp')[i]).toBeCloseTo(p, 1));
    mixOf(corpBids(open, 0), 'runner').forEach((p, i) => expect(mixOf(corpBids(iced, 0), 'runner')[i]).toBeCloseTo(p, 1));
  });

  it("the Runner's bid never reads the Corp's sealed bid (10.14.2) or the hidden cards", () => {
    // The agent's own answer: on its view of the board, the hidden cards dealt again (runnerAI.ts promptAnswer)
    const played = (t: GameState) => JSON.stringify(createAgent('runner', 'normal').chooseAction(t));
    for (let seed = 1; seed <= 6; seed++) {
      const s = adrian(5, 5, CARD.offworld, seed);
      const sealed = [0, 1, 2].map(bid => corpBids(s, bid));
      expect(new Set(sealed.map(t => JSON.stringify(mixOf(t, 'runner')))).size).toBe(1);
      expect(new Set(sealed.map(played)).size).toBe(1);
      // The unrezzed root card an agenda or an asset: the same deck and the same board to the Runner
      const other = copyBoard(sealed[0]);
      const root = other.corp.servers['remote-1'].root.find(c => c.cardCode === CARD.offworld)!;
      const deep = other.corp.rd.find(c => c.cardCode === CARD.nico)!;
      [root.cardCode, deep.cardCode] = [deep.cardCode, root.cardCode];
      expect(played(other)).toBe(played(sealed[0]));
    }
  });

  it('the bid moves with the question asked, not with the log', () => {
    const s = adrian(9, 9);
    const logged = copyBoard(s);
    logged.log.push({ ...logged.log[0] });
    expect(bidOf(logged, 'corp')).toBe(bidOf(s, 'corp'));
    // Later questions of the same turn, on the same board: new rolls
    const bids = Array.from({ length: 20 }, (_, i) => {
      const later = copyBoard(s);
      later.pendingPrompts[0].id = `prompt-${100 + i}`;
      return bidOf(later, 'corp');
    });
    expect(new Set(bids).size).toBeGreaterThan(1);
  });

  it('a run on HQ is priced by the odds, never by the card the engine would turn up', () => {
    const board = (rng: number) => {
      const s = newGame();
      s.corp.hq.length = 0;
      giveCard(s, 'corp', CARD.offworld);
      giveCard(s, 'corp', CARD.palisade);
      installCorpForTest(s, CARD.adrian, 'hq', true);
      purses(s, 9, 9);
      const t = copyBoard(cont(run(s, 'hq')));
      t.rng.state = rng;
      return mixOf(t, 'corp');
    };
    const first = board(1);
    expect(first[0]).toBeLessThan(1);
    for (let rng = 2; rng <= 10; rng++) expect(board(rng)).toEqual(first);
  });

  it('every other Psi Game: a Corp that can win for sure does (Letheia Nisei, Konjin), and each side answers legally', () => {
    let s = newGame();
    installCorpForTest(s, CARD.letheia, 'remote-1', true);
    installCorpForTest(s, CARD.offworld, 'remote-1');
    purses(s, 9, 0);
    s = cont(run(s, 'remote-1'));
    expect(asked(s).source.cardCode).toBe(CARD.letheia);
    expect(bidOf(s, 'corp')).toBe('1');

    s = newGame();
    installIceForTest(s, CARD.konjin, 'hq');
    installIceForTest(s, CARD.palisade, 'rd');
    purses(s, 9, 0);
    s = cont(run(s, 'hq'));
    expect(asked(s).source.cardCode).toBe(CARD.konjin);
    expect(bidOf(s, 'corp')).toBe('1');

    s = newGame();
    s.corp.credits += 20;
    s = play(s, 'corp', giveCard(s, 'corp', CARD.precog));
    s = answer(s, { kind: 'effect_choice', optionId: 'rd' });
    startRunnerTurn(s);
    s = cont(run(s, 'rd'));
    expect(asked(s).source.cardCode).toBe(CARD.precog);
    expect(['0', '1', '2']).toContain(bidOf(s, 'corp'));

    s = scoreForTest(newGame(), CARD.seeHow);
    expect(asked(s).source.cardCode).toBe(CARD.seeHow);
    expect(['0', '1', '2']).toContain(bidOf(s, 'corp'));
    expect(['0', '1', '2']).toContain(bidOf(corpBids(s, 0), 'runner'));
  });
});

describe('the cards a run may not access (Adrian Seis) in the breach prices', () => {
  it('after bids that differ the agenda beside it is worth nothing to the Runner; after a match it is still there', () => {
    const s = corpBids(adrian(5, 5), 1);
    const at = (bid: number) => {
      const t = copyBoard(s);
      const own = t.corp.servers['remote-1'].root.find(c => c.cardCode === CARD.adrian)!.instanceId;
      t.pendingPrompts = [];
      if (bid === 1) t.activeRun!.noAccessIds = [own];
      else t.activeRun!.accessOnlyIds = [own];
      return runRestWorth(t);
    };
    expect(at(1)).toBeGreaterThan(at(0) + 3);
  });
});

describe('bestMix', () => {
  const worst = (table: number[][], mix: number[]) => Math.min(...table[0].map((_, j) => mix.reduce((n, p, i) => n + p * table[i][j], 0)));

  it('solves known games', () => {
    expect(bestMix([[1, -1], [-1, 1]])).toEqual([0.5, 0.5]);
    bestMix([[0, -1, 1], [1, 0, -1], [-1, 1, 0]]).forEach(p => expect(p).toBeCloseTo(1 / 3));
    // One bid better whatever the other side does; one column: the best row; all alike: the cheapest bid
    expect(bestMix([[3, 4], [1, 2]])).toEqual([1, 0]);
    expect(bestMix([[0], [4], [3]])).toEqual([0, 1, 0]);
    expect(bestMix([[2, 2], [2, 2], [2, 2]])).toEqual([1, 0, 0]);
  });

  it('no mix on a fine grid does better against its worst reply', () => {
    let h = 7;
    const next = () => ((h = (Math.imul(h, 1103515245) + 12345) >>> 0) / 4294967296) * 20 - 10;
    for (let game = 0; game < 60; game++) {
      const table = Array.from({ length: 1 + (game % 3) }, () => Array.from({ length: 1 + (Math.floor(game / 3) % 3) }, next));
      const mix = bestMix(table);
      expect(mix.reduce((a, b) => a + b)).toBeCloseTo(1);
      const value = worst(table, mix);
      for (let a = 0; a <= 20; a++) for (let b = 0; a + b <= 20; b++) {
        const grid = [a / 20, b / 20, (20 - a - b) / 20].slice(0, table.length);
        if (Math.abs(grid.reduce((x, y) => x + y) - 1) < 1e-9) expect(value).toBeGreaterThanOrEqual(worst(table, grid) - 1e-6);
      }
    }
  });
});
