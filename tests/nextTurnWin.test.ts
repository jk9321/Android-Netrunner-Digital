import { beforeAll, describe, expect, it } from 'vitest';
import '../src/ai';
import { killSetups, keepKill, winsFromStart } from '../src/ai/nextTurnWin';
import { risksTheGame, winFromStartAction } from '../src/ai/winNow';
import { GameAction, GameState, actingSide, activePrompt, cardDef, executeAction, getLegalActions } from '../src/core';
import { answerPrompt } from '../src/ai/prompts';
import { Position, ask, boardsOf, loadPositions } from '../scripts/deck-positions/gate';
import { giveCard } from './helpers';

/**
 * A kill set up for the Corp's next turn (nextTurnWin.ts): Neurospike with an agenda scored next turn (net damage equal to
 * the points scored this turn), and Reaper Function, "When your turn begins, you may trash this asset. If you do, do 2 net
 * damage" (5.6.1d: conditional abilities on the turn beginning come after the first paid ability window, 5.6.1b, and before
 * the mandatory draw, 5.6.1e). More damage than there are cards in the grip flatlines the Runner (10.4.4).
 * The boards are stored test positions of real games.
 */
const NEUROSPIKE = '30049';
const REAPER = '33107';
const positions = loadPositions('corp');
const position = (id: string): Position => positions.find(p => p.id === id)!;
const board = (id: string): GameState => structuredClone(boardsOf(position(id)).at(-1)!);
const pool = (left = 8000) => ({ left });

/** Both sides take credits and end their turns until the Corp's next turn begins. */
function toNextTurn(s: GameState): GameState {
  const turn = s.turnNumber;
  for (let i = 0; i < 60 && s.turnNumber === turn; i++) {
    const side = actingSide(s)!;
    const legal = getLegalActions(s, side);
    const of = (type: GameAction['type']) => legal.find(a => a.type === type);
    s = executeAction(s, activePrompt(s) ? answerPrompt(s, side) : (of('GAIN_CREDIT') ?? of('END_TURN') ?? of('PASS') ?? of('START_TURN') ?? legal[0]));
  }
  return s;
}

const titles = (s: GameState, ids: string[]) => ids.map(id => cardDef(s.corp.hq.find(c => c.instanceId === id)!).title);

describe('a kill set up for next turn (nextTurnWin.ts)', () => {
  for (const [id, timeout] of [
    ['flower-pattern-hold-the-score-701577', 60_000],
    // One Corp decision here takes about 45 s in Node: the look-ahead's Runner replies follow long chains of install questions
    ['flower-pattern-hold-the-score-700461', 120_000],
  ] as const) {
    it(`waits on a ready agenda with Neurospike in hand where the remote holds (Jeff: "Wait if the remote is strong"): ${id}`, { timeout }, () => {
      expect(killSetups(board(id), pool())).toEqual({ wait: true });
      expect(['GAIN_CREDIT', 'DRAW_CARD']).toContain(ask(position(id), 0).type);
    });
  }

  it('does not wait where a steal through ice that does not hold wins the Runner the game', () => {
    const weak = board('flower-pattern-score-now-weak-remote-700454');
    expect(risksTheGame(weak)).toBe(true);
    expect(killSetups(weak, pool()).wait).toBe(false);
    // The board it waits on, with the ice gone from its remote: only the Runner's score makes the difference
    const bare = board('flower-pattern-hold-the-score-701577');
    for (const [id, v] of Object.entries(bare.corp.servers)) if (id.startsWith('remote')) v.ice = [];
    expect(killSetups(structuredClone(bare), pool()).wait).toBe(false);
    const early = structuredClone(bare);
    early.runner.score = 0;
    expect(killSetups(early, pool()).wait).toBe(true);
  });

  it('installs the assets that deal damage as its turn begins, each in a new remote', () => {
    const s = board('reapality-three-reapers-700545');
    const { wait, install } = killSetups(s, pool());
    expect(wait).toBe(false);
    expect(install).toMatchObject({ type: 'INSTALL_CARD', asNewRemote: true });
    expect(titles(s, [(install as { cardInstanceId: string }).cardInstanceId])).toEqual(['Reaper Function']);
  });

  it('asks nothing once the decision has spent its positions, and stops soon after it runs out', () => {
    const s = board('reapality-three-reapers-700545');
    expect(killSetups(s, pool(0))).toEqual({ wait: false });
    const budget = pool(3);
    killSetups(s, budget);
    // A line's few steps before the draw may run past the end; the search itself does not
    expect(budget.left).toBeGreaterThan(-20);
  });
});

describe('a win from the start of the turn (winNow.ts winFromStartAction, 5.6.1b to e)', () => {
  const RUNNER_CARD = '30030'; // Sure Gamble
  let end: GameState;
  let start: GameState;
  beforeAll(() => {
    // Three Reaper Functions in remotes, 10 credits, the Runner on five cards: 6 net damage
    end = board('reapality-three-reapers-700545');
    for (const c of end.corp.hq.filter(x => x.cardCode === REAPER).slice(0, end.corp.clicks)) {
      end = executeAction(end, getLegalActions(end, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === c.instanceId && a.asNewRemote)!);
    }
    end = structuredClone(end);
    end.runner.grip = [];
    for (let i = 0; i < 5; i++) giveCard(end, 'runner', RUNNER_CARD);
    start = toNextTurn(end);
  });

  it('rezzes the assets in the window before the draw', () => {
    expect(start.turnStep?.kind).toBe('corp_turn_start');
    expect(winFromStartAction(start)).toMatchObject({ type: 'REZ_CARD' });
    expect(winsFromStart(start, end, pool())).toBe(true);
  });

  it('finds none where the grip holds the damage', () => {
    const s = structuredClone(start);
    s.corp.hq = [];
    s.runner.tags = 0;
    while (s.runner.grip.length < 6) giveCard(s, 'runner', RUNNER_CARD);
    expect(winFromStartAction(s)).toBeNull();
  });

  it('leaves out a card that came to HQ after the last turn ended (10.2.2b)', () => {
    const last = board('flower-pattern-hold-the-score-701577');
    const next = toNextTurn(last);
    expect(winsFromStart(next, last, pool())).toBe(true);
    const without = structuredClone(last);
    without.corp.hq = without.corp.hq.filter(c => c.cardCode !== NEUROSPIKE);
    expect(winsFromStart(next, without, pool())).toBe(false);
  });
});

describe('the discard to hand size keeps the kill (nextTurnWin.ts keepKill)', () => {
  /** 701577's board at the end of its turn, two cards over the hand limit. */
  function discarding(): GameState {
    let s = board('flower-pattern-hold-the-score-701577');
    for (let i = 0; i < 2; i++) giveCard(s, 'corp', '30075'); // Hedge Fund
    for (let i = 0; i < 20 && activePrompt(s)?.kind !== 'discard'; i++) {
      const legal = getLegalActions(s, actingSide(s)!);
      s = executeAction(s, legal.find(a => a.type === 'GAIN_CREDIT') ?? legal.find(a => a.type === 'END_TURN') ?? legal.find(a => a.type === 'PASS')!);
    }
    return s;
  }
  const discard = (s: GameState, codes: (code: string) => boolean): GameAction => {
    const p = activePrompt(s) as Extract<ReturnType<typeof activePrompt>, { kind: 'discard' }>;
    const ids = s.corp.hq.filter(c => codes(c.cardCode)).slice(0, p.count).map(c => c.instanceId);
    return { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'discard', cardInstanceIds: ids } };
  };

  it('throws other cards away than the Neurospikes it needs, and no agenda', () => {
    const s = discarding();
    const kept = keepKill(s, discard(s, c => c === NEUROSPIKE), pool()) as { choice: { cardInstanceIds: string[] } };
    const out = kept.choice.cardInstanceIds.map(id => s.corp.hq.find(c => c.instanceId === id)!);
    expect(out).toHaveLength(2);
    expect(out.map(c => c.cardCode)).not.toContain(NEUROSPIKE);
    expect(out.map(c => cardDef(c).type_code)).not.toContain('agenda');
  });

  it('leaves an answer alone that keeps the kill', () => {
    const s = discarding();
    const answer = discard(s, c => c === '30075');
    expect(keepKill(s, answer, pool())).toBe(answer);
  });
});
