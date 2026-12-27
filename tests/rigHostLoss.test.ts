import { describe, expect, it } from 'vitest';
import '../src/ai';
import { coverageLost, rigCardLost } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { trashedCardCost } from '../src/ai/subroutineCosts';
import { installFilter } from '../src/ai/prompts';
import type { CardInstance, GameAction, GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// Rules 1.13.13: a host card that leaves play takes the cards hosted on it with it (a breaker on Muse), so losing the host
// is losing both.
const C = { muse: '34091', revolver: '33018', propeller: '33027', palisade: '30072' };
function board(): { s: GameState; muse: CardInstance; bare: CardInstance; breaker: CardInstance } {
  const s = newGame(7);
  startRunnerTurn(s);
  installIceForTest(s, C.palisade, 'hq');
  s.corp.servers.hq.ice[0].isRezzed = true;
  s.runner.credits = 12;
  const get = (code: string) => { const id = installProgramForTest(s, code); return s.runner.rig.programs.find(c => c.instanceId === id)!; };
  const muse = get(C.muse), bare = get(C.muse), breaker = get(C.propeller);
  breaker.hostedOnId = muse.instanceId;
  return { s, muse, bare, breaker };
}

describe('losing a host is losing what sits on it', () => {
  it('the rig\'s price of the host holds the hosted breaker\'s; a bare copy keeps its own', () => {
    const { s, muse, bare, breaker } = board();
    inDecision(s, 'runner', () => {
      expect(coverageLost(s, muse)).toBeCloseTo(coverageLost(s, breaker), 9);
      expect(coverageLost(s, bare)).toBe(0);
      expect(rigCardLost(s, [muse])).toBeCloseTo(rigCardLost(s, [bare]) + rigCardLost(s, [breaker]), 6);
      expect(trashedCardCost(s)).toBeGreaterThanOrEqual(coverageLost(s, muse));
    });
  });

  it('a program trashed for memory: the host costs the hosted card too, and naming both costs it once', () => {
    const { s, muse, bare, breaker } = board();
    const card = createCardInstance(s, C.revolver);
    s.runner.grip = [card];
    const worth = (...trash: CardInstance[]) => inDecision(s, 'runner', () => installFilter(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: 'x', choice: { kind: 'effect_cards', cardInstanceIds: [card.instanceId], trashFirst: trash.map(c => c.instanceId) } } as GameAction));
    expect(worth(muse)).toBeLessThan(worth(bare));
    expect(worth(muse, breaker)).toBeCloseTo(worth(muse), 9);
  });
});
