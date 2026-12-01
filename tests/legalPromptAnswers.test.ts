import { describe, expect, it, vi } from 'vitest';

// X-04c: isLegalAction throws a non-illegal error while `stub.throwing` is set (the pin at the end of this file)
const stub = vi.hoisted(() => ({ throwing: false }));
vi.mock('../src/core', async importOriginal => {
  const real = await importOriginal<typeof import('../src/core')>();
  return {
    ...real,
    isLegalAction: (state: Parameters<typeof real.isLegalAction>[0], action: Parameters<typeof real.isLegalAction>[1]) => {
      if (stub.throwing) throw new TypeError('stub legality check');
      return real.isLegalAction(state, action);
    },
  };
});
import { GameAction, GameState, activePrompt, actingSide, createInitialGameState, executeAction, getLegalActions, isLegalAction } from '../src/core';
import { answerPrompt, illegalAnswerStats } from '../src/ai/prompts';
import { swallowed } from '../src/ai/stepCounts';
import { deckGameSetup } from '../src/data/decks';
import { FUZZ_CORPS, FUZZ_RUNNERS, pairing } from '../scripts/engine-fuzz-check';
import { markSubroutinesBroken } from '../src/core/engine/ice';
import { cont, installCorpForTest, installIceForTest, newGame, run, scoreForTest, startRunnerTurn } from './helpers';

/**
 * X-04b (2026-11-29): the AI never answers a prompt with an option it cannot pay.
 * Rules 1.16.1 (v26.03): "If a player cannot pay the full cost of an action or ability all at once with cards and counters
 * they control, they cannot use the effect associated with that cost." Rules 1.16.11 (nested costs), 6.9.4g (Manegarm triggers on approach).
 * Since X-04 (main 51173bd) a choice option carries its cost (`needs`) and the engine refuses one that can no longer be
 * paid, but `prompt.options` still lists it: two Manegarm Skunkworks ask together, and paying the first toll can leave
 * too little for the second. The Runner's Manegarm answer picked from `prompt.options` by cost only, so the live game
 * stopped at "Computer stuck" (src/ui/table.ts returns 'illegal'). Each pin below failed on main 04467f4.
 */
const MANEGARM = '30042';
const OFFWORLD = '30067'; // Offworld Office, an agenda: the server is worth a toll

const effect = (s: GameState, optionId: string): GameAction => {
  const p = activePrompt(s)!;
  return { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'effect_choice', optionId } };
};
const optionOf = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : undefined);

/** Manegarm Skunkworks (one or two copies, rezzed) and an agenda in remote-1; the Runner approaches it. */
function manegarmBoard(copies: number, clicks: number, credits: number): GameState {
  let s = newGame();
  for (let i = 0; i < copies; i++) installCorpForTest(s, MANEGARM, 'remote-1', true);
  const office = installCorpForTest(s, OFFWORLD, 'remote-1');
  // R-C1 W2: the Runner knows the agenda (the server is worth a toll to it; the walk prices an unknown root card by its
  // guess, under 5 credits here)
  s.corp.servers['remote-1'].root.find(c => c.instanceId === office)!.runnerKnows = true;
  startRunnerTurn(s);
  s.runner.clicks = clicks;
  s.runner.credits = credits;
  s = cont(run(s, 'remote-1'));
  const p = activePrompt(s);
  expect(p?.kind === 'effect_choice' && p.source.cardCode).toBe(MANEGARM);
  return s;
}

/**
 * The probe's board: two copies, 3 clicks (2 after the run's), the first toll paid with clicks. R-C1 W2: the first toll
 * is paid with clicks by the test, not by the agent's answer (the pins are the second toll's; the walk, which sees both
 * tolls, may end at the first or pay it in credits: the probe's board is kept, not the agent's first answer)
 */
function secondToll(credits: number): GameState {
  const s = manegarmBoard(2, 3, credits);
  const after = executeAction(s, effect(s, 'clicks'));
  expect(after.runner.clicks).toBe(0);
  const p = activePrompt(after);
  expect(p?.kind === 'effect_choice' && p.source.cardCode).toBe(MANEGARM);
  return after;
}

describe('X-04b: the Runner answers a Manegarm toll only with a way it can pay (rules 1.16.1)', () => {
  for (const credits of [5, 10]) {
    it(`two copies, first toll paid with clicks, $${credits}: the second is paid in credits and the run goes on`, () => {
      const s = secondToll(credits);
      // The second copy still lists "Spend 2 clicks" (asked before the first was paid); the Runner has 0 clicks
      expect(activePrompt(s)!.kind === 'effect_choice' && (activePrompt(s) as { options: { id: string }[] }).options.map(o => o.id)).toEqual(['clicks', 'pay', 'end']);
      const a = answerPrompt(s, 'runner');
      expect(isLegalAction(s, a)).toBe(true);
      // R-C1 W2 (ruling asked): at $5 the walk prices the last 5 credits (8.4 on the board) above the known 2-point steal
      // (7.2) and ends; the pin's legality half is kept, "pay" stands at $10 (untangle U5 V1-1: the agenda now read as known
      // with no memory map, the walk pays at $5 too)
      if (credits === 5) {
        expect(optionOf(a)).not.toBe('clicks');
        return;
      }
      expect(optionOf(a)).toBe('pay');
      const after = executeAction(s, a);
      expect(after.runner.credits).toBe(credits - 5);
      expect(after.activeRun).not.toBeNull();
    });
  }

  it('two copies, first toll paid with clicks, $0: the second can only end the run', () => {
    const s = secondToll(0);
    const a = answerPrompt(s, 'runner');
    expect(isLegalAction(s, a)).toBe(true);
    expect(optionOf(a)).toBe('end');
    expect(executeAction(s, a).activeRun).toBeNull();
  });

  it('one copy, clicks way cheaper but only 1 click left when answered: pays in credits', () => {
    // One copy lists "Spend 2 clicks" only with 2 clicks at the ask; a click spent between the ask and the answer (a
    // second approach prompt) leaves 1: edited on a copy here, as nothing in the card pool spends one there today
    const asked = manegarmBoard(1, 3, 10);
    expect(optionOf(answerPrompt(asked, 'runner'))).toBe('clicks');
    const s = structuredClone(asked);
    s.runner.clicks = 1;
    const a = answerPrompt(s, 'runner');
    expect(isLegalAction(s, a)).toBe(true);
    expect(optionOf(a)).toBe('pay');
  });

  it('every clicks and credits on one and two copies: both tolls are answered legally', () => {
    for (const copies of [1, 2])
      for (let clicks = 1; clicks <= 4; clicks++)
        for (let credits = 0; credits <= 11; credits++) {
          let s = manegarmBoard(copies, clicks, credits);
          for (let i = 0; i < copies && activePrompt(s)?.side === 'runner'; i++) {
            const a = answerPrompt(s, 'runner');
            expect(isLegalAction(s, a), `${copies} copies, ${clicks} clicks, $${credits}, toll ${i + 1}: ${optionOf(a)}`).toBe(true);
            s = executeAction(s, a);
          }
        }
  });
});

/**
 * The answer chain on every prompt of a seeded set of games (both sides): random legal play on every fuzzer deck (so
 * every prompt kind comes up), and at each prompt `answerPrompt` for the side that answers it must be legal. The safety
 * net (prompts.ts legalAnswer) is counted: how often a per-card answer was illegal and replaced.
 */
describe('X-04b: answerPrompt returns a legal action on every prompt of seeded games', () => {
  // X-04c (red team 4): with synergy off and on (the Hard and synergy answers read other blocks); the net is not reached
  // on this set (replaced and noLegal both 0), so the bar pins that today's answers stay legal
  for (const synergy of [false, true]) {
    it(`both sides, every fuzzer deck, synergy ${synergy ? 'on' : 'off'}`, () => {
      const GAMES = Math.max(FUZZ_CORPS.length, FUZZ_RUNNERS.length);
      const illegal: string[] = [];
      let asked = 0;
      illegalAnswerStats.on = true;
      illegalAnswerStats.replaced = 0;
      illegalAnswerStats.noLegal = 0;
      try {
        for (let g = 0; g < GAMES; g++) {
          const { corp, runner } = pairing(g);
          let state = createInitialGameState(deckGameSetup(500 + g, corp, runner));
          let rand = 500 + g;
          const next = () => (rand = (rand * 1103515245 + 12345) % 2147483648) / 2147483648;
          for (let step = 0; step < 60 && !state.winner; step++) {
            const side = actingSide(state);
            if (!side) break;
            const prompt = activePrompt(state);
            if (prompt?.side === side) {
              asked++;
              const a = answerPrompt(state, side, undefined, synergy);
              if (!isLegalAction(state, a)) illegal.push(`game ${g} step ${step}: ${side} ${prompt.kind} ${JSON.stringify(a.type === 'RESOLVE_PROMPT' ? a.choice : a)}`);
            }
            const actions = getLegalActions(state, side);
            if (actions.length === 0) break;
            state = executeAction(state, actions[Math.floor(next() * actions.length)]);
          }
        }
      } finally {
        illegalAnswerStats.on = false;
      }
      expect(illegal).toEqual([]);
      expect(asked).toBeGreaterThan(100);
      expect(illegalAnswerStats).toMatchObject({ replaced: 0, noLegal: 0 });
    }, 120_000);
  }
});

/**
 * X-04c (red team 2): a throw from the legality check that is not an illegal action (a script bug) is noted as simulate
 * notes it (noteSwallowed) and keeps today's answer, in the net (the Manegarm filter went with the fenced path, untangle
 * U1c). A stub isLegalAction throws.
 */
describe('X-04c: a throwing legality check keeps today\'s answer and is noted', () => {
  it('two Manegarms, second toll at $5: the stub throws, the walk\'s answer is kept, the throw is noted', () => {
    const s = secondToll(5);
    // Untangle U5 V1-1: the walk's own answer, read first (the known agenda is now read as known with no memory map passed,
    // so at $5 the walk pays the second toll; it ended while the agenda was priced as an unknown card)
    const walk = optionOf(answerPrompt(s, 'runner'));
    expect(walk).toBe('pay');
    stub.throwing = true;
    let a: GameAction;
    try {
      // Untangle U1c (named, M4): the Manegarm block and its filter's catch ('Manegarm way') were the fenced path's (tracker
      // R-140) and go with it; the walk prices each answer's board, so the net's catch ('legal answer') is the one reached
      a = answerPrompt(s, 'runner');
    } finally {
      stub.throwing = false;
    }
    // The walk's answer at $5, kept: the check could not say it is illegal
    expect(optionOf(a)).toBe(walk);
    const noted = swallowed.failures.splice(0);
    expect(noted).toContain('legal answer: TypeError: stub legality check');
  });
});

/**
 * The Corp side's two X-04 cards (review R1): two copies trigger together and the first payment leaves too little for the
 * second. Every Corp answer from there is legal (rules 1.16.1). The first answers are forced so that the board is reached.
 */
describe('X-04b: the Corp answers a second paid trigger legally after the first payment (rules 1.16.1)', () => {
  /** Answers every Corp prompt in a row with answerPrompt, each checked legal; returns the end board and what was seen. */
  const corpAnswers = (start: GameState) => {
    let s = start;
    const seen: { options: string[]; answer: string | undefined; credits: number }[] = [];
    for (let i = 0; i < 10 && activePrompt(s)?.side === 'corp'; i++) {
      const p = activePrompt(s)!;
      const a = answerPrompt(s, 'corp');
      expect(isLegalAction(s, a), `${p.kind} at ${s.corp.credits} credits: ${JSON.stringify(a.type === 'RESOLVE_PROMPT' ? a.choice : a)}`).toBe(true);
      seen.push({ options: p.kind === 'effect_choice' ? p.options.map(o => o.id) : [], answer: optionOf(a), credits: s.corp.credits });
      s = executeAction(s, a);
    }
    return { s, seen };
  };

  it('two Sisyphus Protocols, 1 credit, the first pays: the second still lists pay, and the Corp answers legally', () => {
    let s = newGame();
    s = scoreForTest(s, '34106', 'remote-score-1');
    s = scoreForTest(s, '34106', 'remote-score-2');
    installIceForTest(s, '30073', 'archives'); // Tithe, a sentry
    s.corp.hq = []; // no HQ trash way: pay or no
    s.corp.credits = 1;
    s = cont(run(s, 'archives'));
    markSubroutinesBroken(s, [0, 1], null);
    s = cont(s);
    const first = activePrompt(s);
    expect(first?.kind === 'effect_choice' && first.source.cardCode).toBe('34106');
    s = executeAction(s, effect(s, 'pay'));
    expect(s.corp.credits).toBe(0);
    const second = activePrompt(s);
    expect(second?.kind === 'effect_choice' && second.source.cardCode).toBe('34106');
    expect(second?.kind === 'effect_choice' && second.options.map(o => o.id)).toContain('pay'); // asked before the first was paid
    const { seen } = corpAnswers(s);
    expect(seen[0]).toMatchObject({ credits: 0, answer: 'no' });
  });

  it('two Anoetic Voids, 3 credits, both say yes, the first pays: the Corp answers the second HQ trash legally', () => {
    let s = newGame();
    installCorpForTest(s, '30050', 'remote-1', true);
    installCorpForTest(s, '30050', 'remote-1', true);
    s.corp.credits = 3;
    s = cont(run(s, 'remote-1'));
    s = executeAction(s, effect(s, 'yes'));
    s = executeAction(s, effect(s, 'yes')); // both asked at the approach, before either is paid
    const p = activePrompt(s)!;
    expect(p.kind).toBe('effect_cards');
    const ids = p.kind === 'effect_cards' ? p.candidateIds.slice(0, 2) : [];
    s = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: ids } });
    expect(s.corp.credits).toBe(1);
    expect(s.activeRun).toBeNull();
    const after = corpAnswers(s); // the second copy's HQ trash at 1 credit: the answer is legal and nothing is paid
    expect(after.seen.length).toBeGreaterThan(0);
    expect(after.s.corp.credits).toBe(1);
  });
});
