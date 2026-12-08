import { describe, expect, it } from 'vitest';
import { FUZZ_CORPS, FUZZ_DECKS, FUZZ_RUNNERS, checkInvariants, cardsByZone, fuzzEngineGame, pairing, summaryLine } from '../scripts/engine-fuzz-check';
import { actingSide, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { rdShuffleProbe } from '../src/core/engine/rdKnowledge';
import { handUpkeepCheck } from '../src/core/engine/helpers';
import { deckGameSetup } from '../src/data/decks';
import { newGame, startRunnerTurn } from './helpers';
import { createCardInstance } from '../src/core/engine/gameState';
import { turnKey } from '../src/core/engine/helpers';
import { discardStepCheck } from '../src/core/engine/actions/turn';

// Engine-invariant fuzzer, tier 1 (tiers 2 and 3 are scripts/engine-fuzz.ts on GitHub Actions: nightly, and the deep
// run before each new set and before beta merges to main). Fixed seeds, so it is deterministic and gates CI. Random
// legal moves on every deck we have, every Comprehensive Rules v26.03 invariant in scripts/engine-fuzz-check.ts
// checked after every action. A failure here prints the seed: reproduce it with scripts/engine-fuzz-replay.ts.
const GAMES = Math.max(FUZZ_CORPS.length, FUZZ_RUNNERS.length);
const SEED0 = 1;
const STEPS = 250;

describe('Engine fuzzer (tier 1, fixed seeds)', () => {
  it(`${GAMES} random games, every deck on its side: no broken invariant`, () => {
    const lines: string[] = [];
    const corps = new Set<string>();
    const runners = new Set<string>();
    // R-105 (brief rev 1 ruling 1): the upkeep skip's checked walk is on in every game (fuzzEngineGame turns it on); it
    // must have compared skips of all three walks and found no difference
    const checked0 = { ...handUpkeepCheck.checked };
    const failed0 = handUpkeepCheck.failures.length;
    for (let g = 0; g < GAMES; g++) {
      const { corp, runner } = pairing(g);
      corps.add(corp.id);
      runners.add(runner.id);
      const res = fuzzEngineGame(SEED0 + g, corp, runner, { maxSteps: STEPS });
      if (res.failures.length) lines.push(summaryLine(res));
    }
    expect(lines).toEqual([]);
    expect(handUpkeepCheck.failures.slice(failed0)).toEqual([]);
    for (const walk of ['archives', 'arrivals', 'main'] as const) expect(handUpkeepCheck.checked[walk] - checked0[walk], walk).toBeGreaterThan(0);
    expect(corps.size).toBe(FUZZ_CORPS.length);
    expect(runners.size).toBe(FUZZ_RUNNERS.length);
  }, 90_000);

  it('a game is decided by its seed and decks: the same seed takes the same actions', () => {
    const { corp, runner } = pairing(3);
    const a = fuzzEngineGame(77, corp, runner, { maxSteps: 150 });
    const b = fuzzEngineGame(77, corp, runner, { maxSteps: 150 });
    expect(b.actions).toEqual(a.actions);
    const c = fuzzEngineGame(77, corp, runner, { maxSteps: 150, actions: a.actions });
    expect(c.steps).toBe(a.steps);
  });
});

// Seeds the deep run (Actions run 43567426403, beta 92f5c96) failed on, one per kind: memory over the limit (3.9.3c),
// a sabotage with no legal answer (10.12.3b), Tucana offering a new remote under A Teia (1.2.2), Detente's access on the
// Corp's turn (a legal state the check flagged), two Cupellations paid with 1 credit (1.16.1)
const DEEP_SEEDS: [number, string, string][] = [
  [1000072681, 'hb-precision-design', 'nrdb-rising-tide'],
  [1000074432, 'nrdb-wage-working', 'core-bowel-movements'],
  [1000024823, 'lib-a-teia-startup', 'vp-sourdough-starter'],
  [1000003900, 'vp-zwift-deth', 'core-dashing-mad'],
  [1000022624, 'lib-built-to-launch', 'lib-trick-shot-zahya'],
];

describe('Engine fuzzer, seeds the deep run failed on', () => {
  it.each(DEEP_SEEDS)('seed %i, %s vs %s', (seed, corp, runner) => {
    const deck = (id: string) => FUZZ_DECKS.find(d => d.id === id)!;
    const res = fuzzEngineGame(seed, deck(corp), deck(runner), { maxSteps: 500 });
    expect(res.failures.length ? summaryLine(res) : '').toBe('');
  }, 30_000);
});

// Seeds the deep run of 2026-11-20 (Actions run 44736659830, beta 062dd0f0) failed on, each played a few steps past
// its failing step: a make-room prompt with no answer, the trash pricing Principia out of reach (1.14.5, 8.5.6c; Madani,
// Arissana), a program hosted on Muse trashed twice with its host (4.1.1c, 1.13.13), and Scrounge's second question
// listing a program Muse's search had just installed (9.6.5a). Unit tests: tests/makeRoom.test.ts.
const DEEP_SEEDS_1120: [number, string, string, number][] = [
  [1120134654, 'core-brick-stack', 'nrdb-rising-tide', 190],
  [1120109228, 'nrdb-big-hands', 'nrdb-tadpole-of-wealth', 270],
  [1120169013, 'core-gimbatul', 'lib-bright-eyes', 85],
  [1120113068, 'nrdb-big-hands', 'nrdb-tadpole-of-wealth', 245],
  [1120075505, 'lib-response-rush-nuvem', 'lib-tao-s-angels', 185],
  // The other eleven failing games of that run, each to its failing step + 8
  [1120063798, 'nrdb-startup-regards', 'lib-bright-eyes', 131],
  [1120084984, 'lib-built-to-launch', 'lib-bright-eyes', 114],
  [1120097790, 'nrdb-advanced-yomi', 'nrdb-tadpole-of-wealth', 102],
  [1120017805, 'core-brutal-efficiency', 'nrdb-rising-tide', 231],
  [1120019771, 'core-fine-print', 'core-enthusiasm', 565],
  [1120038235, 'nrdb-big-brain-thinking', 'nrdb-rising-tide', 268],
  [1120054178, 'vp-totes-undefeated-leo', 'nrdb-rising-tide', 853],
  [1120060455, 'core-pork-chops', 'nrdb-rising-tide', 327],
  [1120077915, 'nrdb-big-brain-thinking', 'nrdb-rising-tide', 315],
  [1120092619, 'vp-de-profundis', 'nrdb-rising-tide', 368],
  [1120092432, 'nrdb-wage-working', 'lib-tao-s-angels', 492],
  // Found by a local fuzz of the fix itself: make-room answers listed at full price, none left for Topan's discount
  [1120003674, 'nrdb-warpdrive-nebula', 'vp-they-are-huge-with-it', 90],
];

describe('Engine fuzzer, seeds the 2026-11-20 deep run failed on', () => {
  it.each(DEEP_SEEDS_1120)('seed %i, %s vs %s', (seed, corp, runner, steps) => {
    const deck = (id: string) => FUZZ_DECKS.find(d => d.id === id)!;
    const res = fuzzEngineGame(seed, deck(corp), deck(runner), { maxSteps: steps });
    expect(res.failures.length ? summaryLine(res) : '').toBe('');
  }, 30_000);
});

// R-109 (B4a follow-up): random games that reach an R&D card drawn unseen (its mark left 'hq'), installed facedown from
// HQ before the mark resolves, then joining HQ as certain (known-hidden-certain; rules 1.12.3, 4.6.6d). Found by a local
// search of 3,000 seeds of 3,000 steps on beta 609c4c3: 26 games hit it, 3 of them by step 250, so tier 1's 40 games of
// 250 steps had about a 4% chance to. Unit tests: tests/rdDrawnMark.test.ts.
const R109_SEEDS: [number, string, string, number][] = [
  [1348, 'nrdb-big-hands', 'rene-arcemont', 110],
  [1810, 'core-glyph-of-warding', 'vp-sourdough-starter', 260],
  [443, 'nbn-reality-plus', 'core-enthusiasm', 300],
];

describe('Engine fuzzer, seeds that reach a drawn R&D card installed unseen (R-109)', () => {
  it.each(R109_SEEDS)('seed %i, %s vs %s', (seed, corp, runner, steps) => {
    const deck = (id: string) => FUZZ_DECKS.find(d => d.id === id)!;
    const res = fuzzEngineGame(seed, deck(corp), deck(runner), { maxSteps: steps });
    expect(res.failures.length ? summaryLine(res) : '').toBe('');
  }, 30_000);
});

// Rules 5.7.2: the Runner's discard step (a) comes before the paid ability window (b) and the turn's formal end (d), where
// "conditions related to the turn or discard phase ending are met". The Class Act draws 4 there ("When a discard phase
// ends, if you installed this resource this turn"), so the Runner may legally end its turn over its hand size. Found by
// tier 1 when the beta picker's Standard lists moved the pairings (core-fashion-lab v nrdb-real-reg-crim, seed 8).
describe('Engine fuzzer: the hand is checked at the discard step, not after the discard phase ends (5.5.4, 5.7.2)', () => {
  it('The Class Act draws 4 as the discard phase ends: the Runner ends its turn with 6, and no check fails', () => {
    const s = newGame();
    startRunnerTurn(s);
    s.runner.grip.splice(2);
    s.runner.clicks = 0;
    const ca = createCardInstance(s, '26018');
    ca.installedTurn = turnKey(s);
    s.runner.rig.resources.push(ca);
    const ids = new Set(cardsByZone(s).map(x => x.card.instanceId));
    discardStepCheck.on = true;
    try {
      let next = executeAction(s, { type: 'END_TURN', player: 'runner' });
      // The window after discarding, then the draw of 4 (its first-draw look puts 1 card at the bottom: a draw still of 4)
      for (let i = 0; i < 10 && next.turnStep?.kind === 'end_turn'; i++) {
        const legal = getLegalActions(next, actingSide(next)!);
        next = executeAction(next, legal.find(a => a.type === 'PASS') ?? legal.find(a => a.type === 'RESOLVE_PROMPT')!);
      }
      expect(discardStepCheck.last).toEqual({ side: 'runner', hand: 2, limit: 5, skipped: false });
      expect(next.runner.grip).toHaveLength(6);
      expect(checkInvariants(next, s, ids).failures.map(f => f.check)).not.toContain('hand-size-at-discard-step');
    } finally {
      discardStepCheck.on = false;
      discardStepCheck.last = null;
    }
  });
});

// The checks must be able to fail: break a copy of a real state and each one fires.
describe('Engine fuzzer checks catch broken states', () => {
  const base = newGame(3);
  const ids = new Set(cardsByZone(base).map(x => x.card.instanceId));
  const broken = (edit: (s: typeof base) => void) => {
    const s = structuredClone(base);
    edit(s);
    return checkInvariants(s, base, ids).failures.map(f => f.check);
  };

  it('the starting state passes', () => {
    expect(checkInvariants(base, null, ids).failures).toEqual([]);
  });

  it('a card in two zones, or lost (4.1.1c, 4.1.2b)', () => {
    expect(broken(s => s.corp.hq.push(s.corp.rd[0]))).toContain('card-in-one-zone');
    expect(broken(s => s.corp.rd.pop())).toContain('card-lost');
  });

  it('negative credits, runaway clicks (1.10.2, 1.11.2)', () => {
    expect(broken(s => (s.runner.credits = -1))).toContain('credits-nonnegative');
    expect(broken(s => (s.corp.clicks = 20))).toContain('clicks-in-range');
  });

  it('score that is not the agenda sum, 7 points with no winner (1.17.1, 1.17.2)', () => {
    expect(broken(s => (s.corp.score = 2))).toContain('score-is-agenda-sum');
    expect(
      broken(s => {
        const agenda = s.corp.rd.shift()!;
        agenda.asAgendaPoints = 7;
        s.corp.scoreArea.push(agenda);
        s.corp.score = 7;
      })
    ).toContain('seven-points-wins');
  });

  it('memory over the limit (3.9.3c)', () => {
    expect(broken(s => (s.runner.memoryUnitsUsed = 9))).toEqual(expect.arrayContaining(['mu-used-is-program-cost', 'mu-within-limit']));
  });

  it('a run with no run phase, a run left open across turns (6.1.1, 6.8)', () => {
    const s0 = executeAction(structuredClone(base), { type: 'GAIN_CREDIT', player: 'corp' });
    const s = structuredClone(s0);
    s.activeRun = { server: 'hq', phase: 'approach_server', accessOnly: false } as typeof s.activeRun;
    s.activePlayer = 'runner';
    s.corp.clicks = 0;
    expect(checkInvariants(s, s0, ids).failures.map(f => f.check)).toEqual(expect.arrayContaining(['run-phase-matches', 'run-closed-at-turn-end']));
  });

  it('a hand over its size as the turn passes (5.5.4)', () => {
    const s = structuredClone(base);
    s.corp.hq.push(...s.corp.rd.splice(0, 3));
    s.activePlayer = 'runner';
    s.corp.clicks = 0;
    expect(checkInvariants(s, base, ids).failures.map(f => f.check)).toContain('hand-size-at-discard-step');
  });

  it('a parked ability with no question pending (9.2.8d, X-05)', () => {
    expect(broken(s => (s.whenSettled = [{ type: 'trigger_rest', event: { type: 'turn_begins', side: 'corp' }, cardIds: [s.corp.identity.instanceId], forced: [], heap: false }]))).toContain('no-parked-abilities');
  });
});

// Nightly run 43914434290 (2026-11-16): 37 games failed corp-rd-memory-forgets-shuffle because the probe counted
// shuffles made only while checking legality (isLegalAction runs each candidate move on the state). The Corp kept
// its memory rightly: R&D was never shuffled in the game (rules 4.2.2, 8.7.3 apply to a shuffle that happened).
describe('Engine fuzzer R&D shuffle probe', () => {
  it('a shuffle tried only in a legality check is not counted', () => {
    const corp = FUZZ_DECKS.find(d => d.id === 'nrdb-big-hands')!;
    const runner = FUZZ_DECKS.find(d => d.id === 'nrdb-bypass-orris-bypass')!;
    const s = createInitialGameState(deckGameSetup(2077302628, corp, runner));
    const shuffles = rdShuffleProbe.shuffles;
    const legal = getLegalActions(s, 'corp'); // the Corp's mulligan, offered here, shuffles R&D
    expect(legal.length).toBeGreaterThan(0);
    expect(rdShuffleProbe.shuffles).toBe(shuffles);
    expect(rdShuffleProbe.trial).toBe(0);
  });

  it('nightly seed 2077302628 (Big Hands, Corp keeps its R&D memory) passes', () => {
    const corp = FUZZ_DECKS.find(d => d.id === 'nrdb-big-hands')!;
    const runner = FUZZ_DECKS.find(d => d.id === 'nrdb-bypass-orris-bypass')!;
    const res = fuzzEngineGame(2077302628, corp, runner, { maxSteps: 130 });
    expect(res.failures).toEqual([]);
  });

  it('seed 2077300668: Oracle Thinktank declared while the Runner holds priority is checked on a copy, not counted', () => {
    const corp = FUZZ_DECKS.find(d => d.id === 'nrdb-big-hands')!;
    const runner = FUZZ_DECKS.find(d => d.id === 'lib-bright-eyes')!;
    const res = fuzzEngineGame(2077300668, corp, runner, { maxSteps: 230 });
    expect(res.failures).toEqual([]);
  });
});
